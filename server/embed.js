// A small sentence-meaning model (all-MiniLM-L6-v2, Apache-2.0) run on the server with onnxruntime-web
// (WebAssembly, no native code). Turns text into 384 numbers so passages can be matched by meaning, not
// just by the words they share. The model is downloaded once from Hugging Face at a pinned revision and
// checked against its SHA-256 before it is used. Nothing typed is sent anywhere: it all runs here.
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const REV = "751bff37182d3f1213fa05d7196b954e230abad9";
const BASE = `https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/${REV}/`;
export const MODEL = {
  name: "all-MiniLM-L6-v2", dims: 384,
  files: {
    "model_quantized.onnx": { url: BASE + "onnx/model_quantized.onnx", sha: "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1", max: 40e6 },
    "vocab.txt": { url: BASE + "vocab.txt", sha: "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3", max: 1e6 },
  },
};
const okHost = h => h === "huggingface.co" || /\.hf\.co$/.test(h) || h === "cdn-lfs.huggingface.co" || /\.huggingface\.co$/.test(h);

async function download(url, max) { // https only, Hugging Face hosts only, every redirect checked
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url);
    if (u.protocol !== "https:" || !okHost(u.hostname)) throw new Error("model download went to an unexpected host");
    const r = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(300000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location"), u).href; continue; }
    if (!r.ok) throw new Error("model download failed: HTTP " + r.status);
    const parts = []; let n = 0;
    for await (const c of r.body) { n += c.length; if (n > max) throw new Error("model file too large"); parts.push(c); }
    return Buffer.concat(parts);
  }
  throw new Error("too many redirects");
}

// Fetches the model files into dir if they aren't there (or don't match), and returns their contents.
export async function ensureModel(dir, log = () => { }) {
  await fsp.mkdir(dir, { recursive: true });
  const out = {};
  for (const [name, f] of Object.entries(MODEL.files)) {
    const file = path.join(dir, name);
    let buf = null;
    try { buf = await fsp.readFile(file); if (crypto.createHash("sha256").update(buf).digest("hex") !== f.sha) buf = null; } catch { }
    if (!buf) {
      log(`meaning search: downloading ${name}`);
      buf = await download(f.url, f.max);
      if (crypto.createHash("sha256").update(buf).digest("hex") !== f.sha) throw new Error(`${name} didn't match its checksum`);
      await fsp.writeFile(file + ".tmp", buf); await fsp.rename(file + ".tmp", file);
    }
    out[name] = buf;
  }
  return out;
}

// ---- BERT WordPiece tokenizer (lower-cased, accents removed), as the model was trained ----
function makeTokenizer(vocabText) {
  const vocab = new Map(vocabText.split(/\r?\n/).map((w, i) => [w, i]));
  const id = w => vocab.get(w);
  const CLS = id("[CLS]"), SEP = id("[SEP]"), UNK = id("[UNK]");
  const basic = t => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u0000-\u001f\u007f\ufffd]/g, " ")
    .match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) || [];
  return (text, maxLen = 256) => {
    const ids = [CLS];
    for (const w of basic(text)) {
      if (ids.length >= maxLen - 1) break;
      if (w.length > 100) { ids.push(UNK); continue; }
      const pieces = []; let s = 0, bad = false;
      while (s < w.length) {
        let e = w.length, cur = null;
        while (s < e) { const sub = (s ? "##" : "") + w.slice(s, e); if (vocab.has(sub)) { cur = id(sub); break; } e--; }
        if (cur == null) { bad = true; break; }
        pieces.push(cur); s = e;
      }
      if (bad) ids.push(UNK); else for (const p of pieces) { if (ids.length >= maxLen - 1) break; ids.push(p); }
    }
    ids.push(SEP);
    return ids;
  };
}

// Loads the model; returns embed(texts) -> Float32Array[] (unit length, so a dot product is the cosine).
export async function openModel(files, { threads = 1 } = {}) {
  const ort = await import("onnxruntime-web");
  ort.env.wasm.numThreads = threads;
  try { // hand the runtime its WebAssembly file ourselves, so it loads the same way from a packaged app
    const dist = path.dirname(fileURLToPath(import.meta.resolve("onnxruntime-web")));
    ort.env.wasm.wasmBinary = await fsp.readFile(path.join(dist, "ort-wasm-simd-threaded.wasm"));
  } catch { }
  ort.env.logLevel = "error";
  const session = await ort.InferenceSession.create(new Uint8Array(files["model_quantized.onnx"]), { executionProviders: ["wasm"] });
  const tok = makeTokenizer(files["vocab.txt"].toString("utf8"));
  const D = MODEL.dims;
  async function embed(texts) {
    const seqs = texts.map(t => tok(String(t || "")));
    const L = Math.max(...seqs.map(s => s.length)), B = seqs.length;
    const ids = new BigInt64Array(B * L), mask = new BigInt64Array(B * L), types = new BigInt64Array(B * L);
    seqs.forEach((s, b) => s.forEach((v, i) => { ids[b * L + i] = BigInt(v); mask[b * L + i] = 1n; }));
    const feeds = { input_ids: new ort.Tensor("int64", ids, [B, L]), attention_mask: new ort.Tensor("int64", mask, [B, L]) };
    if (session.inputNames.includes("token_type_ids")) feeds.token_type_ids = new ort.Tensor("int64", types, [B, L]);
    const out = await session.run(feeds), h = out[session.outputNames[0]].data; // [B, L, D]
    return seqs.map((s, b) => { // mean of the real tokens, then normalised
      const v = new Float32Array(D);
      for (let i = 0; i < s.length; i++) for (let k = 0; k < D; k++) v[k] += h[(b * L + i) * D + k];
      let n = 0; for (let k = 0; k < D; k++) { v[k] /= s.length; n += v[k] * v[k]; }
      n = Math.sqrt(n) || 1; for (let k = 0; k < D; k++) v[k] /= n;
      return v;
    });
  }
  return { embed, dims: D };
}

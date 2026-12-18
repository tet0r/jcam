// Meaning search for the Research box: every passage of the shared library (the JCAM, the NALC MRS
// summaries and index, the steward resources and the grievance starters) gets a meaning vector from the
// small model in embed.js. A described situation is matched against them, so "made me work my day off"
// finds Article 8 text that never uses those words. Only shared content is indexed, never anyone's own
// grievances, LMOUs or forms. The vectors are kept in <data>/meaning, keyed by a hash of each text, so
// only new or changed passages are worked out again. The work runs in small batches so the server keeps
// answering while it builds (a few minutes the first time).
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { ensureModel, openModel, MODEL } from "./embed.js";

const hashOf = t => crypto.createHash("sha256").update(t).digest("base64url").slice(0, 22);

export function openResearch({ dataDir, log, getCorpus }) {
  const dir = path.join(dataDir, "meaning");
  const st = { state: "idle", done: 0, total: 0, error: "", at: 0 };
  let model = null, vecs = new Map(), items = [], loaded = false, building = null, prepared = null, lastCheck = 0, again = false;
  let mat = null; // all vectors in one array, rows in the order of `items`

  async function loadSaved() {
    if (loaded) return; loaded = true;
    try {
      const meta = JSON.parse(await fsp.readFile(path.join(dir, "index.json"), "utf8"));
      const buf = await fsp.readFile(path.join(dir, "index.bin"));
      if (meta.model !== MODEL.name || buf.length !== meta.hashes.length * MODEL.dims * 4) return;
      const all = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
      meta.hashes.forEach((h, i) => vecs.set(h, all.slice(i * MODEL.dims, (i + 1) * MODEL.dims)));
    } catch { }
  }
  async function save() {
    const hashes = [...new Set(items.map(x => x.h))].filter(h => vecs.has(h)), keep = new Set(hashes);
    const all = new Float32Array(hashes.length * MODEL.dims);
    hashes.forEach((h, i) => all.set(vecs.get(h), i * MODEL.dims));
    for (const h of [...vecs.keys()]) if (!keep.has(h)) vecs.delete(h);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, "index.bin.tmp"), Buffer.from(all.buffer)); await fsp.rename(path.join(dir, "index.bin.tmp"), path.join(dir, "index.bin"));
    await fsp.writeFile(path.join(dir, "index.json.tmp"), JSON.stringify({ model: MODEL.name, hashes })); await fsp.rename(path.join(dir, "index.json.tmp"), path.join(dir, "index.json"));
  }
  function rebuildMatrix() {
    const ok = items.filter(x => vecs.has(x.h));
    mat = { items: ok, m: new Float32Array(ok.length * MODEL.dims) };
    ok.forEach((x, i) => mat.m.set(vecs.get(x.h), i * MODEL.dims));
  }

  async function prepare() { // quick: what's saved, matched to today's library, is searchable at once
    await loadSaved();
    const corpus = await getCorpus();
    const next = corpus.filter(x => x.text && x.text.trim().length >= 12).map(x => ({ ...x, h: hashOf(x.text) }));
    items = next; rebuildMatrix();
    if (mat.items.length && st.state === "idle") st.state = "ready";
    return [...new Map(next.filter(x => !vecs.has(x.h)).map(x => [x.h, x])).values()];
  }
  async function build(todo) {
    const next = items;
    if (!todo.length) { st.state = "ready"; st.at = Date.now(); if (vecs.size > new Set(next.map(x => x.h)).size + 50) await save(); return; }
    if (!model) { st.state = mat.items.length ? "updating" : "downloading"; st.done = 0; st.total = todo.length; await getModel(); }
    st.state = mat.items.length ? "updating" : "indexing"; st.done = 0; st.total = todo.length;
    log(`meaning search: preparing ${todo.length} passage${todo.length === 1 ? "" : "s"}`);
    const t0 = Date.now();
    for (let i = 0; i < todo.length; i += 6) {
      const part = todo.slice(i, i + 6), out = await model.embed(part.map(x => x.text));
      part.forEach((x, k) => vecs.set(x.h, out[k]));
      st.done = Math.min(todo.length, i + 6);
      if (i % 600 === 0 && i) { rebuildMatrix(); await save(); } // usable (and kept) as it goes
      await new Promise(r => setImmediate(r)); // let requests in between batches
    }
    rebuildMatrix(); await save();
    st.state = "ready"; st.at = Date.now();
    log(`meaning search: ready (${mat.items.length} passages, ${Math.round((Date.now() - t0) / 1000)} s)`);
  }
  function refresh(force) { // start (or bring up to date) in the background
    if (building) { if (force) again = true; return building; } // the library changed mid-build: go round once more
    if (!force && Date.now() - lastCheck < 10 * 60 * 1000 && st.state === "ready") return null;
    lastCheck = Date.now();
    prepared = prepare();
    building = prepared.then(build).catch(err => { st.state = mat && mat.items.length ? "ready" : "error"; st.error = err.message; log("meaning search: " + err.message); })
      .finally(() => { building = null; if (again) { again = false; refresh(true); } });
    return building;
  }

  async function search(q, n = 80) {
    refresh(false);
    if (prepared) await prepared.catch(() => { });
    const status = { state: st.state, done: st.done, total: st.total };
    if (!mat || !mat.items.length) return { ...status, hits: [] };
    if (!model) try { await getModel(); } catch { return { ...status, hits: [] }; }
    const [v] = await model.embed([q]);
    const D = MODEL.dims, m = mat.m, scores = new Float32Array(mat.items.length);
    for (let i = 0; i < scores.length; i++) { let s = 0; const o = i * D; for (let k = 0; k < D; k++) s += m[o + k] * v[k]; scores[i] = s; }
    const order = [...scores.keys()].filter(i => scores[i] >= 0.2).sort((a, b) => scores[b] - scores[a]).slice(0, n);
    return { ...status, ready: true, hits: order.map(i => ({ ...mat.items[i].ref, s: Math.round(scores[i] * 1000) / 1000 })) };
  }
  let modelP = null; // one load (and at most one download) at a time
  const getModel = () => modelP ||= ensureModel(dir, log).then(f => openModel(f)).then(m => (model = m)).catch(err => { modelP = null; throw err; });

  return { search, refresh, status: () => ({ ...st, passages: mat ? mat.items.length : 0 }) };
}

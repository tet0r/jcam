// JCAM Reader self-hosted server: static web app + small document store, file store,
// and a Claude proxy. No framework; used by the Docker image and the desktop app.
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import Anthropic from "@anthropic-ai/sdk";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

export async function startServer({
  port = Number(process.env.PORT || 8080),
  host = process.env.HOST || "0.0.0.0",
  dataDir = process.env.JCAM_DATA || path.join(HERE, "..", "data"),
  webDir = process.env.JCAM_WEB || path.join(HERE, "..", "web"),
  password = process.env.JCAM_PASSWORD || "",
  model = process.env.JCAM_MODEL || "claude-opus-5-5",
  log = console.log,
} = {}) {
  await fsp.mkdir(path.join(dataDir, "blobs"), { recursive: true });
  const pdfjsDir = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const LIB = { "pdf.min.js": path.join(pdfjsDir, "build", "pdf.min.mjs"), "pdf.worker.min.js": path.join(pdfjsDir, "build", "pdf.worker.min.mjs") };

  // ---- settings (API key kept server-side; never sent to the browser) ----
  const settingsFile = path.join(dataDir, "settings.json");
  let settings = {};
  try { settings = JSON.parse(await fsp.readFile(settingsFile, "utf8")); } catch { }
  const saveSettings = () => fsp.writeFile(settingsFile, JSON.stringify(settings, null, 1));
  let anthropic = null;
  // Credentials: a key saved in Settings, or whatever the SDK finds itself
  // (ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN, an `ant auth login` profile, workload identity).
  const os = await import("node:os");
  const envCreds = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || process.env.ANTHROPIC_FEDERATION_RULE_ID
    || fs.existsSync(path.join(os.homedir(), ".config", "anthropic")));
  const makeClient = () => {
    try { anthropic = settings.apiKey ? new Anthropic({ apiKey: settings.apiKey }) : envCreds() ? new Anthropic() : null; }
    catch { anthropic = null; }
  };
  makeClient();

  // ---- document store: one JSON file, paths like "lmous/abc" or "data/users/local/lists/griev/x" ----
  const dbFile = path.join(dataDir, "db.json");
  let docs = {};
  try { docs = JSON.parse(await fsp.readFile(dbFile, "utf8")); } catch { }
  let saveT = null;
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(async () => { const tmp = dbFile + ".tmp"; await fsp.writeFile(tmp, JSON.stringify(docs)); await fsp.rename(tmp, dbFile); }, 150); };
  const SEG = /^[A-Za-z0-9_\-.~:@+]+$/;
  const validPath = (p, even) => { if (typeof p !== "string") return false; const s = p.split("/"); return s.length <= 16 && s.every(x => SEG.test(x) && x !== "." && x !== "..") && (s.length % 2 === 0) === even; };
  const clients = new Set(); // SSE listeners
  const changed = p => { for (const res of clients) res.write(`data: ${JSON.stringify({ path: p })}\n\n`); };

  // ---- blobs ----
  const blobDir = path.join(dataDir, "blobs");
  const blobId = id => /^[a-f0-9]{32}$/.test(id) ? id : null;

  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
  const send = (res, code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  const readBody = (req, limit = 64 * 1024 * 1024) => new Promise((ok, bad) => { const parts = []; let n = 0; req.on("data", c => { n += c.length; if (n > limit) { bad(new Error("too large")); req.destroy(); } else parts.push(c); }); req.on("end", () => ok(Buffer.concat(parts))); req.on("error", bad); });
  const authOk = req => {
    if (!password) return true;
    const h = req.headers.authorization || "";
    const [, b64] = h.split(" ");
    const pass = b64 ? Buffer.from(b64, "base64").toString().split(":").slice(1).join(":") : "";
    return pass.length === password.length && crypto.timingSafeEqual(Buffer.from(pass), Buffer.from(password));
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!authOk(req)) { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="JCAM Reader"' }); return res.end("Password required"); }
      const url = new URL(req.url, "http://x");
      const p = url.pathname;

      if (p === "/api/health") return send(res, 200, { selfhost: true, ai: !!anthropic, model, keySaved: !!settings.apiKey });

      if (p === "/api/settings" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)).toString() || "{}");
        if (typeof body.apiKey === "string") { settings.apiKey = body.apiKey.trim() || undefined; await saveSettings(); makeClient(); }
        return send(res, 200, { ai: !!anthropic, keySaved: !!settings.apiKey });
      }

      // document store
      if (p === "/api/db/doc") {
        const dp = url.searchParams.get("path");
        if (!validPath(dp, true)) return send(res, 400, { code: "invalid_argument" });
        if (req.method === "GET") return send(res, 200, dp in docs ? { exists: true, data: docs[dp] } : { exists: false });
        if (req.method === "PUT") { const data = JSON.parse((await readBody(req, 512 * 1024)).toString()); if (!data || typeof data !== "object" || Array.isArray(data)) return send(res, 400, { code: "invalid_argument" }); docs[dp] = data; persist(); changed(dp); return send(res, 200, { ok: true }); }
        if (req.method === "DELETE") { delete docs[dp]; persist(); changed(dp); return send(res, 200, { ok: true }); }
      }
      if (p === "/api/db/col" && req.method === "GET") {
        const cp = url.searchParams.get("path");
        if (!validPath(cp, false)) return send(res, 400, { code: "invalid_argument" });
        const pre = cp + "/", depth = cp.split("/").length + 1;
        const out = Object.keys(docs).filter(k => k.startsWith(pre) && k.split("/").length === depth).sort().map(k => ({ id: k.slice(pre.length), data: docs[k] }));
        return send(res, 200, out);
      }
      if (p === "/api/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write(": hi\n\n"); clients.add(res);
        const ka = setInterval(() => res.write(": ka\n\n"), 25000);
        req.on("close", () => { clearInterval(ka); clients.delete(res); });
        return;
      }

      // files
      if (p === "/api/assets" && req.method === "POST") {
        const buf = await readBody(req);
        const id = crypto.randomBytes(16).toString("hex");
        const contentType = (req.headers["content-type"] || "application/octet-stream").split(";")[0];
        await fsp.writeFile(path.join(blobDir, id), buf);
        await fsp.writeFile(path.join(blobDir, id + ".json"), JSON.stringify({ contentType, name: decodeURIComponent(req.headers["x-filename"] || ""), size: buf.length, created: Date.now() }));
        return send(res, 200, { id, url: "/_blob/" + id, sizeBytes: buf.length, contentType });
      }
      if (p.startsWith("/api/assets/") && req.method === "DELETE") {
        const id = blobId(p.slice(12)); if (!id) return send(res, 400, { code: "invalid_argument" });
        await fsp.rm(path.join(blobDir, id), { force: true }); await fsp.rm(path.join(blobDir, id + ".json"), { force: true });
        return send(res, 200, { ok: true });
      }
      if (p.startsWith("/_blob/")) {
        const id = blobId(p.slice(7)); if (!id) return send(res, 404, "not found", "text/plain");
        let meta = {}; try { meta = JSON.parse(await fsp.readFile(path.join(blobDir, id + ".json"), "utf8")); } catch { return send(res, 404, "not found", "text/plain"); }
        res.writeHead(200, { "Content-Type": meta.contentType || "application/octet-stream", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
        return fs.createReadStream(path.join(blobDir, id)).pipe(res);
      }

      // download the official JCAM PDF (only from the union's own site)
      if (p === "/api/fetch-pdf") {
        const u = new URL(url.searchParams.get("url") || "https://assets.cms.nalc.org/workplace-issues/body/2025-JCAM.pdf");
        if (u.protocol !== "https:" || !/(^|\.)nalc\.org$/.test(u.hostname)) return send(res, 400, { error: "Only https links on nalc.org are allowed." });
        const r = await fetch(u, { redirect: "follow" });
        if (!r.ok) return send(res, 502, { error: "Download failed: HTTP " + r.status });
        res.writeHead(200, { "Content-Type": "application/pdf" });
        for await (const chunk of r.body) res.write(chunk);
        return res.end();
      }

      // Claude proxy: the page runs the tool loop; the server adds credentials and model settings.
      if (p === "/api/claude" && req.method === "POST") {
        if (!anthropic) return send(res, 503, { code: "not_granted", message: "No Anthropic credentials configured." });
        const body = JSON.parse((await readBody(req, 30 * 1024 * 1024)).toString());
        try {
          const msg = await anthropic.beta.messages.create({
            model,
            max_tokens: 16000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: body.effort === "low" ? "low" : "medium" },
            ...(body.system ? { system: String(body.system) } : {}),
            ...(Array.isArray(body.tools) && body.tools.length ? { tools: body.tools } : {}),
            messages: body.messages,
          });
          return send(res, 200, msg);
        } catch (err) {
          if (err instanceof Anthropic.RateLimitError) return send(res, 429, { code: "rate_limited", message: "Rate limited — try again shortly." });
          if (err instanceof Anthropic.AuthenticationError) return send(res, 401, { code: "not_granted", message: "The Anthropic API key was rejected." });
          if (err instanceof Anthropic.BadRequestError) return send(res, 400, { code: "invalid_argument", message: err.message });
          if (err instanceof Anthropic.APIError) return send(res, 502, { code: "unavailable", message: `API error ${err.status}` });
          throw err;
        }
      }

      // static files
      if (p.startsWith("/lib/") && LIB[p.slice(5)]) { res.writeHead(200, { "Content-Type": MIME[".js"], "Cache-Control": "max-age=86400" }); return fs.createReadStream(LIB[p.slice(5)]).pipe(res); }
      const rel = decodeURIComponent(p === "/" ? "/index.html" : p);
      const file = path.normalize(path.join(webDir, rel));
      if (!file.startsWith(path.normalize(webDir + path.sep))) return send(res, 403, "forbidden", "text/plain");
      try {
        const st = await fsp.stat(file);
        if (!st.isFile()) throw 0;
        res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Content-Length": st.size, "Cache-Control": "no-cache" });
        return fs.createReadStream(file).pipe(res);
      } catch { return send(res, 404, "not found", "text/plain"); }
    } catch (err) {
      log("error", err && err.message);
      if (!res.headersSent) send(res, 500, { code: "unavailable", message: "Server error" });
      else res.end();
    }
  });
  await new Promise(ok => server.listen(port, host, ok));
  const addr = server.address();
  log(`JCAM Reader on http://${host === "0.0.0.0" ? "localhost" : host}:${addr.port}  (data: ${dataDir}, AI: ${anthropic ? model : "off"})`);
  return { server, port: addr.port };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();

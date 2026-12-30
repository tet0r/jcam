// Steward Helper self-hosted server: static web app + small document store, file store,
// backups, update checks and a proxy to the AI service each person connects. No framework; used by the Docker image and the desktop app.
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream";
import { createRequire } from "node:module";
import { openAi, PROVIDERS, isProvider, keyOwner, okKey, okModel } from "./ai.js";
import { COLLECTIONS, SOURCE, MRS, parseCollection, parseMrsIndex, mrsDocItems } from "./resources.js";
import zlib from "node:zlib";
import { readDocx, pickTitle, titleKey, titleMatch } from "./docx.js";
import { fill8190 } from "./form8190.js";
import { openResearch } from "./research.js";
import { Writable } from "node:stream";
import { pipeline as pipe } from "node:stream/promises";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, "package.json"), "utf8")); } catch { return {}; } })();
export const VERSION = process.env.JCAM_VERSION || PKG.version || "0.0.0";
const REPO = "tet0r/jcam";
const JCAM_PDF = y => `https://assets.cms.nalc.org/workplace-issues/body/${y}-JCAM.pdf`;

const MB = 1024 * 1024;
const LIMITS = { json: 2 * MB, doc: 512 * 1024, docx: 25 * MB, upload: 64 * MB, ai: 30 * MB, restore: 512 * MB, pdf: 200 * MB };

// Uploads are served back with these types only; anything else is served as a download.
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const INLINE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "application/json", "text/plain"]);

const CSP = [
  "default-src 'self'", "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:", "connect-src 'self'", "worker-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"
].join("; ");
const BASE_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
};

const httpError = (status, message) => Object.assign(new Error(message), { status });
const sha = x => crypto.createHash("sha256").update(String(x)).digest();
const isObj = d => !!d && typeof d === "object" && !Array.isArray(d);
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const cmpVer = (a, b) => { const p = v => String(v).split(/[.-]/).slice(0, 3).map(n => parseInt(n, 10) || 0); const x = p(a), y = p(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

export async function startServer({
  port = Number(process.env.PORT || 8080),
  host = process.env.HOST || "0.0.0.0",
  dataDir = process.env.JCAM_DATA || path.join(HERE, "..", "data"),
  webDir = process.env.JCAM_WEB || path.join(HERE, "..", "web"),
  startersDir = process.env.JCAM_STARTERS || path.join(HERE, "..", "starters"), // .docx starters added on first start
  formsDir = process.env.JCAM_FORMS || path.join(HERE, "..", "forms"), // PS forms (PDF) added to Forms on first start
  password = process.env.JCAM_PASSWORD || "",
  model = process.env.JCAM_MODEL || "", // the Claude model used unless a person chooses another
  allowedHosts = (process.env.JCAM_ALLOWED_HOSTS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
  updateCheck = !/^(off|false|0|no)$/i.test(process.env.JCAM_UPDATE_CHECK || ""),
  resources = !/^(off|false|0|no)$/i.test(process.env.JCAM_RESOURCES || ""),
  trustProxy = /^(on|true|1|yes)$/i.test(process.env.JCAM_TRUST_PROXY || ""), // behind a reverse proxy: visitors' addresses come from X-Forwarded-For
  meaning = !/^(off|false|0|no)$/i.test(process.env.JCAM_MEANING || ""), // meaning search for the Research box (a small model run here)
  aiUrls = { ...(process.env.OPENAI_BASE_URL ? { openai: process.env.OPENAI_BASE_URL } : {}), ...(process.env.GEMINI_BASE_URL ? { google: process.env.GEMINI_BASE_URL } : {}) }, // for a gateway or for testing
  token = "",          // desktop app: per-launch secret, required as a cookie on every request
  flavor = process.env.JCAM_FLAVOR || "docker", // docker | desktop | source: how updates are installed
  accounts = !/^(off|false|0|no)$/i.test(process.env.JCAM_ACCOUNTS || ""), // user accounts (never in the desktop app, which has one user)
  log = console.log,
} = {}) {
  await fsp.mkdir(path.join(dataDir, "blobs"), { recursive: true, mode: 0o700 });
  const pdfjsDir = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const LIB = { "pdf.min.js": path.join(pdfjsDir, "build", "pdf.min.mjs"), "pdf.worker.min.js": path.join(pdfjsDir, "build", "pdf.worker.min.mjs") };

  // Replace a file in one step (write a copy, then rename), so a crash never leaves it half written.
  // Writes to the same file take turns: two at once would share the copy and could damage the file.
  const writing = new Map();
  const writeAtomic = (file, data) => {
    const run = (writing.get(file) || Promise.resolve()).catch(() => { }).then(async () => { const tmp = file + ".tmp"; await fsp.writeFile(tmp, data, { mode: 0o600 }); await fsp.rename(tmp, file); });
    writing.set(file, run); const done = () => { if (writing.get(file) === run) writing.delete(file); }; run.then(done, done);
    return run;
  };

  // ---- encryption at rest (server only; see vault.js): each person's data with their own key ----
  const vault = flavor !== "desktop" && !token ? await (await import("./vault.js")).openVault({ dataDir, log }) : null;
  const sealDocs = d => vault ? vault.sealAll(d) : d;   // as stored on disk
  const openDocs = d => vault ? vault.openAll(d) : d;   // as used in memory

  // ---- settings (API keys kept server-side; never sent to the browser or put in backups) ----
  // On the server each person's API keys are locked with their own key, and the SMTP password with the shared one.
  const settingsFile = path.join(dataDir, "settings.json");
  let settings = {};
  try { settings = JSON.parse(await fsp.readFile(settingsFile, "utf8")); } catch { }
  const SECRET = { apiKey: "settings:apiKey", smtp: "settings:smtpPass" };
  let plainSecrets = false;
  if (vault) {
    if (isObj(settings.ai)) for (const [id, v] of Object.entries(settings.ai)) if (typeof v === "string") { let o = null; try { o = JSON.parse(vault.openText(id, "settings:ai:" + id, v)); } catch { } if (isObj(o)) settings.ai[id] = o; else delete settings.ai[id]; }
    if (typeof settings.apiKey === "string") { plainSecrets ||= !settings.apiKey.startsWith("enc:"); settings.apiKey = vault.openText(undefined, SECRET.apiKey, settings.apiKey) || undefined; }
    if (settings.smtp && typeof settings.smtp.pass === "string" && settings.smtp.pass) { plainSecrets ||= !settings.smtp.pass.startsWith("enc:"); settings.smtp.pass = vault.openText(undefined, SECRET.smtp, settings.smtp.pass); }
  }
  const saveSettings = async () => {
    let out = settings;
    if (vault) {
      out = { ...settings };
      if (out.apiKey) out.apiKey = vault.sealText(undefined, SECRET.apiKey, out.apiKey);
      if (out.ai) out.ai = Object.fromEntries(Object.entries(out.ai).map(([id, o]) => [id, vault.sealText(id, "settings:ai:" + id, JSON.stringify(o))]));
      if (out.smtp && out.smtp.pass) out.smtp = { ...out.smtp, pass: vault.sealText(undefined, SECRET.smtp, out.smtp.pass) };
    }
    await writeAtomic(settingsFile, JSON.stringify(out, null, 1));
  };
  if (plainSecrets) await saveSettings(); // stored before 1.5.2: encrypt them now
  // ---- AI: each person connects their own service with their own key (see ai.js) ----
  // settings.ai[<person>] = { use, keys: { anthropic, openai, google }, models: { … } }
  if (!isObj(settings.ai)) settings.ai = {};
  const ai = openAi({ urls: aiUrls, log });
  // Only where one person uses the app (the desktop app, or a server without accounts) does Claude also work with
  // the credentials in the environment: ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN, an `ant auth login` profile, workload identity.
  const envCreds = () => !acct && !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE || process.env.ANTHROPIC_FEDERATION_RULE_ID
    || fs.existsSync(path.join(os.homedir(), ".config", "anthropic")));
  const aiOwner = me => me ? me.id : "local";
  const aiModel = (a, p) => (a && isObj(a.models) && a.models[p]) || (p === "anthropic" && model) || PROVIDERS[p].model;
  const aiFor = me => { // the service this person uses, or null
    const id = aiOwner(me), a = Object.hasOwn(settings.ai, id) ? settings.ai[id] : null, p = a && isProvider(a.use) ? a.use : "anthropic", key = a && isObj(a.keys) ? a.keys[p] : "";
    if (!key && !(p === "anthropic" && envCreds())) return null;
    return { provider: p, key: key || "", model: aiModel(a, p) };
  };
  const aiStatus = me => { // what the page may know: never a key
    const id = aiOwner(me), a = Object.hasOwn(settings.ai, id) ? settings.ai[id] : null, on = aiFor(me);
    return { ai: !!on, ...(on ? { aiUse: { provider: on.provider, name: PROVIDERS[on.provider].name, company: PROVIDERS[on.provider].company, model: on.model, env: !on.key } } : {}),
      aiServices: Object.entries(PROVIDERS).map(([id, x]) => ({ id, name: x.name, company: x.company, models: x.models, standard: aiModel(null, id), model: (a && isObj(a.models) && a.models[id]) || "", saved: !!(a && isObj(a.keys) && a.keys[id]) })) };
  };

  // ---- document store: one JSON file, paths like "lmous/abc" or "data/users/local/lists/griev/x" ----
  const dbFile = path.join(dataDir, "db.json");
  let docs = {};
  try { docs = openDocs(JSON.parse(await fsp.readFile(dbFile, "utf8"))); } catch (e) { if (e.code !== "ENOENT") log("Couldn't read db.json:", e.message); }
  let saveT = null;
  const writeDb = () => writeAtomic(dbFile, JSON.stringify(sealDocs(docs)));
  if (vault) await writeDb(); // documents stored before encryption was added are locked now
  const locked = v => !!vault && vault.locked(v); // a document whose key is gone, or from another server: never served
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => writeDb().catch(e => log("save failed", e.message)), 150); };
  const SEG = /^[A-Za-z0-9_\-.~:@+]{1,128}$/;
  const validPath = (p, even) => { if (typeof p !== "string" || p.length > 1024) return false; const s = p.split("/"); return s.length <= 16 && s.every(x => SEG.test(x) && x !== "." && x !== "..") && (s.length % 2 === 0) === even; };
  const clients = new Map(); // SSE listeners → the account and session each belongs to
  // A person's own data (data/users/<id>/…) is announced only to that person.
  const changed = p => { const s = p.split("/"), owner = s[0] === "data" && s[1] === "users" ? s[2] : null; for (const [res, c] of clients) if (!owner || !acct || c.uid === owner) { if (acct && !acct.live(c.sid)) { hangUp(res); continue; } res.write(`data: ${JSON.stringify({ path: p })}\n\n`); } };
  const hangUp = res => { clients.delete(res); res.end(); }; // signed out, turned off or deleted: no more updates

  // ---- user accounts (see accounts.js) ----
  const acct = accounts && !token && flavor !== "desktop" ? await (await import("./accounts.js")).openAccounts({ // loaded only here, so the desktop app ships without it // the desktop and portable apps never have accounts
    dataDir, settings, saveSettings, log, vault,
    onUserRemoved: async id => { // their grievances, saved passages, LMOUs and forms, and the files they uploaded
      const pre = `data/users/${id}/`; for (const k of Object.keys(docs)) if (k.startsWith(pre)) delete docs[k]; persist();
      for (const f of await fsp.readdir(blobDir)) if (f.endsWith(".json")) { const m = await blobMeta(f.slice(0, -5)); if (m && m.owner === id) await dropBlob(f.slice(0, -5)); }
      if (stats) stats.forget(id);
      if (Object.hasOwn(settings.ai, id)) { delete settings.ai[id]; await saveSettings(); } // and their API keys
      if (vault) vault.forget(id); // copies of their data in older backups can't be opened any more
    },
  }) : null;
  // Before 1.10 one key, saved by the admin, served everyone. It becomes the first admin's own.
  if (settings.apiKey) {
    if (!acct || acct.needSetup() || acct.list()[1].some(u => u.id === "local")) {
      const a = settings.ai.local ||= { use: "anthropic", keys: {}, models: {} };
      if (!a.keys.anthropic) a.keys.anthropic = settings.apiKey;
      if (acct) log("The server-wide Anthropic API key is now the first admin's own. Everyone else adds their own key in Settings.");
    }
    delete settings.apiKey; await saveSettings();
  }
  if (acct && (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN)) log("ANTHROPIC_API_KEY is not used on a server with accounts: each person adds their own key in Settings.");
  // Usage counts for the admin's Statistics section (accounts only; see stats.js).
  const stats = acct ? await (await import("./stats.js")).openStats({ dataDir, log }) : null;
  // Email reminders before grievance deadlines, for those who turn them on (accounts and email only; see reminders.js)
  const reminders = acct ? await (await import("./reminders.js")).startReminders({ webDir, getDocs: () => docs, persist, acct, log, locked: v => locked(v) }).catch(e => { log("deadline reminders unavailable: " + e.message); return null; }) : null;
  // docker stop: save pending edits and counts before exiting (the desktop app handles its own shutdown)
  if (flavor !== "desktop" && !token) process.once("SIGTERM", async () => { clearTimeout(saveT); try { await writeDb(); } catch (e) { log("save failed", e.message); } if (stats) stats.flushSync(); process.exit(0); });

  // ---- blobs ----
  const blobDir = path.join(dataDir, "blobs");
  const blobId = id => /^[a-f0-9]{32}$/.test(id) ? id : null;
  const cleanType = t => { t = String(t || "").split(";")[0].trim().toLowerCase(); return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t) ? t : "application/octet-stream"; };
  const cleanName = n => { try { n = decodeURIComponent(String(n || "")); } catch { n = ""; } return n.replace(/[\u0000-\u001f\u007f"\\/]/g, "_").slice(0, 200); };
  // Files are stored locked with their owner's key (or the shared key), file names too.
  const putBlob = async (id, buf, meta) => {
    const owner = meta.owner;
    await writeAtomic(path.join(blobDir, id), vault ? vault.sealBlob(owner, id, buf) : buf);
    await writeAtomic(path.join(blobDir, id + ".json"), JSON.stringify({ ...meta, size: buf.length, ...(vault ? { name: vault.sealText(owner, id, meta.name), enc: 1 } : {}) }));
  };
  const blobReader = async (id, meta) => {
    const file = path.join(blobDir, id);
    if (vault) return vault.blobReader(meta.owner, id, file);
    return { size: (await fsp.stat(file)).size, streams: () => [fs.createReadStream(file)] };
  };
  const blobName = (id, meta) => vault ? vault.openText(meta.owner, id, meta.name) : meta.name || "";
  if (vault) { // files stored before encryption was added are locked now
    let n = 0;
    for (const f of await fsp.readdir(blobDir)) {
      if (!f.endsWith(".json") || !blobId(f.slice(0, -5))) continue;
      const id = f.slice(0, -5);
      try {
        const meta = JSON.parse(await fsp.readFile(path.join(blobDir, f), "utf8"));
        if (meta.enc) continue;
        const buf = await fsp.readFile(path.join(blobDir, id));
        if (vault.isSealed(buf)) continue;
        await putBlob(id, buf, meta); n++;
      } catch (e) { log("Couldn't lock file", id, e.message); }
    }
    if (n) log(`Encrypted ${n} stored file${n === 1 ? "" : "s"}.`);
  }

  // ---- grievance starters: duplicate check against those already stored ----
  // identical text, then the same title words, then a near-identical title
  const starterDup = (title, hash, exceptId) => {
    let best = null;
    const rank = { identical: 3, same: 2, similar: 1 };
    for (const [k, v] of Object.entries(docs)) {
      if (!k.startsWith("starters/") || k.split("/").length !== 2 || !isObj(v)) continue;
      const id = k.slice(9); if (id === exceptId) continue;
      const match = hash && v.hash === hash ? "identical" : titleMatch(title, v.title);
      if (match && (!best || rank[match] > rank[best.match])) best = { match, existing: { id, title: v.title, name: v.name || "" } };
    }
    return best;
  };

  // ---- bundled grievance starters: added to the Grievances tab on first start ----
  // Each file is added once. A starter that is deleted stays deleted; one that matches a starter
  // already stored (same text or same title) is skipped. When a release ships a changed file, the
  // copy is updated if it is still there, keeping any new title it was given.
  const SEED = "config/bundledStarters";
  const writeStarterBlob = async (buf, name, contentType = DOCX_TYPE) => {
    const file = crypto.randomBytes(16).toString("hex");
    await putBlob(file, buf, { contentType, name, created: Date.now() });
    return file;
  };
  const dropBlob = async id => { if (blobId(id || "")) { await fsp.rm(path.join(blobDir, id), { force: true }); await fsp.rm(path.join(blobDir, id + ".json"), { force: true }); } };
  const seedStarters = async () => {
    let names;
    try { names = (await fsp.readdir(startersDir)).filter(n => /\.docx$/i.test(n)).sort(); } catch { return; }
    const seen = isObj(docs[SEED]) && isObj(docs[SEED].files) ? { ...docs[SEED].files } : {};
    let added = 0, updated = 0, dirty = false;
    for (const name of names) {
      const buf = await fsp.readFile(path.join(startersDir, name));
      const fh = sha(buf).toString("hex"), prev = isObj(seen[name]) ? seen[name] : null;
      if (prev && prev.fh === fh) continue;
      let parsed; try { parsed = readDocx(buf); } catch (e) { log(`bundled starter ${name}: ${e.message}`); continue; }
      const text = parsed.paras.map(x => x.text).join("\n\n").slice(0, 400000);
      if (!text.trim()) continue;
      const hash = sha(text.replace(/\s+/g, " ").trim().toLowerCase()).toString("hex");
      dirty = true;
      if (prev) {
        const key = "starters/" + prev.id, cur = docs[key];
        if (isObj(cur) && cur.bundled === name) {
          const file = await writeStarterBlob(buf, name);
          docs[key] = { ...cur, hash, text, file, size: buf.length, updated: Date.now() };
          await dropBlob(cur.file); updated++;
        }
        seen[name] = { ...prev, fh }; continue;
      }
      const title = name.replace(/\.docx$/i, "").replace(/\s+/g, " ").trim().slice(0, 200);
      const dup = starterDup(title, hash, "");
      if (dup && dup.match !== "similar") { seen[name] = { id: dup.existing.id, fh, skipped: dup.match }; continue; }
      const id = crypto.randomBytes(8).toString("hex"), now = Date.now();
      docs["starters/" + id] = { title, key: titleKey(title), hash, text, name, file: await writeStarterBlob(buf, name), size: buf.length, bundled: name, created: now, updated: now };
      seen[name] = { id, fh }; added++;
    }
    if (!dirty) return;
    docs[SEED] = { files: seen, updated: Date.now() };
    await writeDb();
    if (added || updated) log(`grievance starters: ${added} added, ${updated} updated from ${startersDir}`);
  };
  await seedStarters().catch(e => log("bundled starters failed", e.message));

  // ---- bundled forms: added to the Forms tab on first start, the same way ----
  // Each file is added once; a form that is deleted stays deleted. A changed file in a later release
  // replaces the copy if it is still there, keeping any title or category it was given.
  let blank8190 = null; // the blank PS Form 8190, read once when first filled
  const FSEED = "config/bundledForms";
  const seedForms = async () => {
    let names;
    try { names = (await fsp.readdir(formsDir)).filter(n => /\.pdf$/i.test(n)).sort(); } catch { return; }
    const seen = isObj(docs[FSEED]) && isObj(docs[FSEED].files) ? { ...docs[FSEED].files } : {};
    let added = 0, updated = 0, dirty = false;
    for (const name of names) {
      const buf = await fsp.readFile(path.join(formsDir, name));
      if (buf.subarray(0, 5).toString() !== "%PDF-") { log(`bundled form ${name}: not a PDF`); continue; }
      const fh = sha(buf).toString("hex"), prev = isObj(seen[name]) ? seen[name] : null;
      if (prev && prev.fh === fh) continue;
      dirty = true;
      if (prev) {
        const key = "forms/" + prev.id, cur = docs[key];
        if (isObj(cur) && cur.bundled === name) {
          docs[key] = { ...cur, file: await writeStarterBlob(buf, name, "application/pdf"), size: buf.length, updated: Date.now() };
          await dropBlob(cur.file); updated++;
        }
        seen[name] = { ...prev, fh }; continue;
      }
      const title = name.replace(/\.pdf$/i, "").replace(/\s+-\s+/g, " – ").replace(/\s+/g, " ").trim().slice(0, 200);
      const id = "b" + crypto.randomBytes(8).toString("hex"), now = Date.now();
      docs["forms/" + id] = { title, name, file: await writeStarterBlob(buf, name, "application/pdf"), size: buf.length, cat: /^PS Form /i.test(name) ? "PS forms" : "Reference", bundled: name, created: now, updated: now };
      seen[name] = { id, fh }; added++;
    }
    if (!dirty) return;
    docs[FSEED] = { files: seen, updated: Date.now() };
    await writeDb();
    if (added || updated) log(`forms: ${added} added, ${updated} updated from ${formsDir}`);
  };
  await seedForms().catch(e => log("bundled forms failed", e.message));

  // ---- backups: automatic snapshots of the document store ----
  const backupDir = path.join(dataDir, "backups");
  await fsp.mkdir(backupDir, { recursive: true, mode: 0o700 });
  const KEEP = 30;
  const SNAP = /^db-[0-9TZ-]+(-[a-z]+)?\.json$/;
  const listSnapshots = async () => {
    const names = (await fsp.readdir(backupDir)).filter(n => SNAP.test(n)).sort().reverse();
    return Promise.all(names.map(async name => { const st = await fsp.stat(path.join(backupDir, name)); return { name, size: st.size, created: st.mtimeMs }; }));
  };
  let lastSnapHash = "";
  const readSnapshot = async name => openDocs(JSON.parse(await fsp.readFile(path.join(backupDir, name), "utf8")));
  if (vault) for (const { name } of await listSnapshots()) { // snapshots made before encryption was added are locked now
    try { const raw = JSON.parse(await fsp.readFile(path.join(backupDir, name), "utf8")); if (Object.values(raw).some(v => !vault.locked(v))) await writeAtomic(path.join(backupDir, name), JSON.stringify(sealDocs(openDocs(raw)))); }
    catch (e) { log("Couldn't lock snapshot", name, e.message); }
  }
  try { const [newest] = await listSnapshots(); if (newest) lastSnapHash = sha(JSON.stringify(await readSnapshot(newest.name))).toString("hex"); } catch { }
  const snapshot = async reason => {
    const name = `db-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}Z-${reason}.json`;
    await fsp.writeFile(path.join(backupDir, name), JSON.stringify(sealDocs(docs)), { mode: 0o600 });
    lastSnapHash = sha(JSON.stringify(docs)).toString("hex");
    const all = await listSnapshots();
    for (const old of all.slice(KEEP)) await fsp.rm(path.join(backupDir, old.name), { force: true });
    return name;
  };
  const autoSnapshot = async () => {
    try { const body = JSON.stringify(docs); if (!Object.keys(docs).length || sha(body).toString("hex") === lastSnapHash) return; await snapshot("auto"); }
    catch (e) { log("snapshot failed", e.message); }
  };
  setTimeout(autoSnapshot, 60 * 1000).unref();
  setInterval(autoSnapshot, 24 * 3600 * 1000).unref();
  const replaceDocs = async next => { clearTimeout(saveT); docs = next; await writeDb(); changed("*"); };

  // ---- update checks (new app release on GitHub, newer JCAM on nalc.org) ----
  const upd = { at: 0, year: 0, app: null, jcam: null };
  const checkUpdates = async year => {
    if (!updateCheck) return { disabled: true, current: VERSION };
    if (Date.now() - upd.at < 6 * 3600 * 1000 && upd.year === year) return upd;
    upd.app = null; upd.jcam = null;
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json", "user-agent": "steward-helper" }, signal: AbortSignal.timeout(10000) });
      if (r.ok) {
        const j = await r.json(), latest = String(j.tag_name || "").replace(/^v/, "");
        const url = /^https:\/\/github\.com\/tet0r\/jcam\//.test(j.html_url || "") ? j.html_url : `https://github.com/${REPO}/releases/latest`;
        if (/^\d+\.\d+\.\d+/.test(latest)) upd.app = { latest, newer: cmpVer(latest, VERSION) > 0, url };
      }
    } catch { }
    if (year) {
      for (let y = new Date().getFullYear() + 1; y > year; y--) {
        try { const r = await fetch(JCAM_PDF(y), { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(10000) }); if (r.ok) { upd.jcam = { year: y, url: JCAM_PDF(y) }; break; } } catch { }
      }
    }
    upd.at = Date.now(); upd.year = year;
    return upd;
  };

  // ---- steward resources: a daily link index of fromatoarbitration.com and NALC's Materials Reference System (text and links only) ----
  const resFile = path.join(dataDir, "resources.json");
  let resIndex = null, resBusy = null;
  try { resIndex = JSON.parse(await fsp.readFile(resFile, "utf8")); } catch { }
  let resGz = null; // the index, compressed once for sending

  // ---- the library the Research box's meaning search reads: shared content only ----
  const edCache = { key: "", ed: null };
  const readBlobBuf = async id => { const meta = await blobMeta(id); if (!meta || meta.owner) return null; const { streams } = await blobReader(id, meta); const parts = []; await pipe(...streams(), new Writable({ write(c, e, cb) { parts.push(c); cb(); } })); return Buffer.concat(parts); };
  async function currentEdition() { // the edition everyone reads: the one chosen in Settings, else the one built in
    const cur = isObj(docs["config/main"]) ? docs["config/main"].current : "", rec = cur && docs["editions/" + cur];
    const key = rec && rec.assetId ? "shared:" + rec.assetId : "builtin";
    if (edCache.key === key) return edCache.ed;
    let ed = null;
    try {
      if (rec && rec.assetId) { const buf = await readBlobBuf(rec.assetId); if (buf) ed = JSON.parse(buf.toString("utf8")); }
      else { const dir = path.join(webDir, "editions"), n = (await fsp.readdir(dir)).filter(f => /^jcam-.*\.json$/.test(f)).sort().pop(); if (n) ed = JSON.parse(await fsp.readFile(path.join(dir, n), "utf8")); }
    } catch { ed = null; }
    edCache.key = key; edCache.ed = ed; return ed;
  }
  const stripH = h => h.replace(/<(?!\/?b>)/g, "&lt;").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"); // as the page does
  async function researchCorpus() {
    const out = [];
    const ed = await currentEdition();
    if (ed && Array.isArray(ed.chapters)) ed.chapters.forEach((c, ci) => { if (c.kind === "index") return; (c.blocks || []).forEach((b, bi) => {
      if (b.k === "pg") return; const t = b.h ? stripH(b.h) : Array.isArray(b.cells) ? b.cells.join(" · ") : ""; if (!t) return;
      out.push({ key: `j|${ci}|${bi}`, text: (c.title ? c.title + ": " : "") + t, ref: { k: "j", ci, bi, p: t.slice(0, 40) } });
    }); });
    if (resIndex) for (const c of resIndex.collections || []) for (const x of c.items || []) {
      const text = [x.t, x.s, x.ss, x.g, x.d].filter(v => typeof v === "string" && v).join(". ");
      out.push({ key: `r|${c.id}|${x.u}|${(x.d || x.s || "").slice(0, 30)}`, text, ref: { k: "r", c: c.id, u: x.u, p: (x.d || "").slice(0, 40) } });
    }
    for (const [k, v] of Object.entries(docs)) if (/^starters\/[^/]+$/.test(k) && isObj(v) && !locked(v) && typeof v.text === "string")
      out.push({ key: k, text: (v.title || "") + ". " + v.text.slice(0, 1500), ref: { k: "s", id: k.slice(9) } });
    return out;
  }
  let researchUsed = false; // the model is fetched only once someone uses the Research box
  const research = meaning ? openResearch({ dataDir, log, getCorpus: researchCorpus }) : null;
  const RES_HOST = /(^|\.)(fromatoarbitration\.com|nalc\.org)$/i;
  const fetchPage = async (url, json = false, timeout = 30000) => {
    const r = await fetch(url, { headers: { "user-agent": "steward-helper", ...(json ? { accept: "application/json" } : {}) }, redirect: "follow", signal: AbortSignal.timeout(timeout) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    if (!RES_HOST.test(new URL(r.url).hostname)) throw new Error("unexpected redirect");
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 8 * MB) throw new Error("page too large");
    return json ? JSON.parse(buf.toString("utf8")) : buf.toString("utf8");
  };
  // MRS documents come 20 to a page, newest first: each day read until a page holds nothing new; once a week read them all.
  const WEEK = 7 * 24 * 3600 * 1000;
  const fetchMrsDocs = async prev => {
    const known = new Map(((prev && prev.items) || []).map(i => [i.t, i]));
    const full = !prev || !prev.full || Date.now() - prev.full > WEEK;
    const got = []; let pages = 1, total = 0;
    for (let page = 1; page <= pages && page <= 400; page++) {
      const j = await fetchPage(`${MRS.list}?q=&page=${page}`, true);
      pages = Math.max(1, +j.totalPages || 1); total = +j.total || 0;
      const items = mrsDocItems(j); got.push(...items);
      if (!full && items.length && items.every(i => known.has(i.t))) break;
      await new Promise(ok => setTimeout(ok, 150)); // go easy on NALC's site
    }
    const merged = full && got.length >= total * 0.9 ? new Map(got.map(i => [i.t, i])) : new Map([...known, ...got.map(i => [i.t, i])]);
    const items = [...merged.values()].sort((a, b) => b.t.localeCompare(a.t, "en", { numeric: true }));
    return { items, full: full ? Date.now() : prev.full };
  };
  // Anything that appears or changes after a collection's first download is stamped with when it was
  // first seen (n) and whether it was new or updated (nw), for the New section in Resources.
  const RES_PV = 1; // bump when a parser changes, so its different output isn't taken for new items
  const markNew = (prev, items, id, now) => {
    const keyOf = id === MRS.docs.id ? i => i.t : i => [i.u, i.s, i.ss, i.g].join("|");
    const sig = i => [i.t, i.u, i.d, i.dt].join("|");
    const old = new Map(); // a page can list the same thing more than once
    for (const o of (prev && prev.items) || []) { const k = keyOf(o); if (!old.has(k)) old.set(k, []); old.get(k).push(o); }
    const first = !prev || !(prev.items || []).length || prev.pv !== RES_PV;
    for (const i of items) {
      const same = old.get(keyOf(i)) || [], o = same.find(x => sig(x) === sig(i)) || (first && same.find(x => x.n));
      if (o) { if (o.n) { i.n = o.n; i.nw = o.nw; } continue; }
      if (first) continue;
      i.n = now; i.nw = same.length ? "updated" : "new";
    }
  };
  const refreshResources = () => resBusy || (resBusy = (async () => {
    const out = { source: SOURCE, fetched: Date.now(), collections: [] };
    const prevOf = id => resIndex && resIndex.collections && resIndex.collections.find(x => x.id === id);
    const one = async (c, get) => {
      const prev = prevOf(c.id);
      try { const got = await get(prev); markNew(prev, got.items, c.id, out.fetched); out.collections.push({ ...c, ...got, pv: RES_PV, since: (prev && prev.since) || out.fetched }); }
      catch (e) { log("resources:", c.id, e.message); out.collections.push({ ...(prev || {}), ...c, items: prev ? prev.items : [], stale: true }); }
    };
    for (const c of COLLECTIONS) await one(c, async () => ({ items: parseCollection(await fetchPage(c.url), c.url, c.title) }));
    await one(MRS.docs, fetchMrsDocs);
    await one(MRS.index, async () => { const items = parseMrsIndex(await fetchPage(MRS.page)); if (!items.length) throw new Error("no index entries found"); return { items }; });
    if (out.collections.some(c => c.items.length)) { resIndex = out; resGz = null; await writeAtomic(resFile, JSON.stringify(out)); if (research && researchUsed) research.refresh(true); }
    return resIndex;
  })().finally(() => { resBusy = null; }));
  // Live search inside the text of every M-document, through NALC's own search (results kept 10 minutes).
  const mrsCache = new Map();
  const mrsSearch = async q => {
    const hit = mrsCache.get(q); if (hit && Date.now() - hit.t < 10 * 60 * 1000) return hit.j;
    const j = await fetchPage(`${MRS.list}?${new URLSearchParams({ q, page: "1" })}`, true, 15000);
    const out = { total: +j.total || 0, documents: mrsDocItems(j).map((it, i) => { const d = j.documents.find(x => x.number === it.t) || {}; return { ...it, ...(typeof d.snippet === "string" && d.snippet ? { snip: d.snippet.slice(0, 600), pdf: !!d.fromPdf } : {}) }; }) };
    mrsCache.set(q, { t: Date.now(), j: out }); if (mrsCache.size > 300) mrsCache.delete(mrsCache.keys().next().value);
    return out;
  };

  // ---- request helpers ----
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };
  const send = (res, code, body, type = "application/json") => {
    const buf = Buffer.from(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    if (res.gz && buf.length > 8192) { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", "Content-Encoding": "gzip", Vary: "Accept-Encoding" }); return res.end(zlib.gzipSync(buf, { level: 6 })); }
    res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(buf);
  };
  // Shared content that rarely changes: tagged, so a browser that already has it gets "not modified" instead of the whole thing.
  // Never used for anyone's own data, which isn't kept in the browser at all.
  const sendShared = (req, res, body) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)), gz = !!res.gz && buf.length > 8192;
    const etag = `"${crypto.createHash("sha256").update(buf).digest("base64url").slice(0, 27)}${gz ? "-gz" : ""}"`, h = { "Cache-Control": "no-cache", ETag: etag, Vary: "Accept-Encoding" };
    if (req.headers["if-none-match"] === etag) { res.writeHead(304, h); return res.end(); }
    res.writeHead(200, { ...h, "Content-Type": "application/json", ...(gz ? { "Content-Encoding": "gzip" } : {}) }); res.end(gz ? zlib.gzipSync(buf, { level: 6 }) : buf);
  };
  const GZ_TYPES = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".txt"]), gzCache = new Map(); // app files, compressed once per version
  const gzFile = async (file, etag) => { const c = gzCache.get(file); if (c && c.etag === etag) return c.buf; const buf = zlib.gzipSync(await fsp.readFile(file), { level: 9 }); if (gzCache.size > 300) gzCache.clear(); gzCache.set(file, { etag, buf }); return buf; };
  const readBody = (req, limit) => new Promise((ok, bad) => {
    const len = +req.headers["content-length"] || 0;
    if (len > limit) { bad(httpError(413, "Too large")); req.resume(); return; }
    const parts = []; let n = 0;
    req.on("data", c => { n += c.length; if (n > limit) { bad(httpError(413, "Too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => ok(Buffer.concat(parts))); req.on("error", bad);
  });
  const readJson = async (req, limit = LIMITS.json) => { const buf = await readBody(req, limit); try { return JSON.parse(buf.toString() || "null"); } catch { throw httpError(400, "Invalid JSON"); } };

  // Sliding-window rate limiter.
  // take(key) records a hit and says whether it was allowed; take.blocked(key) only looks.
  const limiter = (max, windowMs) => {
    const hits = new Map();
    const recent = (key, now) => (hits.get(key) || []).filter(t => now - t < windowMs);
    const take = key => {
      const now = Date.now(), arr = recent(key, now);
      if (arr.length >= max) { hits.set(key, arr); return false; }
      arr.push(now); hits.set(key, arr);
      if (hits.size > 5000) { for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] >= windowMs) hits.delete(k); } // forget only expired addresses
      if (hits.size > 50000) hits.clear();
      return true;
    };
    take.blocked = key => recent(key, Date.now()).length >= max;
    return take;
  };
  const authFail = limiter(20, 15 * 60 * 1000);   // wrong passwords per address
  const aiRate = limiter(120, 10 * 60 * 1000);     // AI requests per account or address
  const aiBusy = new Map();                        // AI requests under way per account or address
  const aiKeyRate = limiter(30, 10 * 60 * 1000);   // API key changes per account or address
  // Behind a reverse proxy (JCAM_TRUST_PROXY=1) every visitor would share the proxy's address, so take the
  // address the proxy adds last to X-Forwarded-For. Only set it when nothing but the proxy can reach this port.
  const ipOf = req => {
    if (trustProxy) { const f = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean).pop(); if (f && f.length <= 64 && /^[0-9a-fA-F:.]+$/.test(f)) return f; }
    return req.socket.remoteAddress || "?";
  };
  const authRate = limiter(30, 15 * 60 * 1000);   // sign-in, signup and reset attempts per address
  const codeRate = limiter(30, 15 * 60 * 1000);   // two-step codes per address (see accounts.js for the limit per account)
  const emailFail = limiter(10, 15 * 60 * 1000);  // wrong passwords per account
  const mailRate = limiter(5, 60 * 60 * 1000);    // emails asked for, per address and per account
  const statsRate = limiter(60, 10 * 60 * 1000);  // usage reports per account
  const contactRate = limiter(5, 60 * 60 * 1000); // Contact us messages per account
  const mrsRate = limiter(120, 10 * 60 * 1000);    // MRS text searches per account or address
  const meaningRate = limiter(120, 10 * 60 * 1000); // Research box meaning searches per account or address

  const cookies = req => Object.fromEntries(String(req.headers.cookie || "").split(";").map(s => s.trim()).filter(Boolean).map(s => { const i = s.indexOf("="); return [s.slice(0, i), s.slice(i + 1)]; }));
  const checkAuth = req => {
    if (token && !safeEqual(cookies(req).jcam_t || "", token)) return "token";
    if (!password) return "";
    const ip = ipOf(req);
    const [scheme, b64] = String(req.headers.authorization || "").split(" ");
    const pass = scheme === "Basic" && b64 ? Buffer.from(b64, "base64").toString().split(":").slice(1).join(":") : null;
    if (pass === null) return "password";
    if (authFail.blocked(ip)) return "locked"; // once locked, no password is checked until the window passes
    if (safeEqual(pass, password)) return "";
    authFail(ip);
    return "password";
  };
  // Without a password or a host list, answer only to names a web page can't take over by DNS rebinding:
  // IP addresses, localhost, single-word names (nas, jcam) and local names (.local, .lan, .home.arpa …).
  const localHost = h => {
    h = String(h || "").toLowerCase();
    if (h.startsWith("[")) return /^\[[0-9a-f:.]+\](:\d{1,5})?$/.test(h);
    h = h.replace(/:\d{1,5}$/, "");
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
    return /^[a-z0-9-]+$/.test(h) || /^[a-z0-9.-]+\.(localhost|local|lan|home|home\.arpa|internal|intranet|corp|private)$/.test(h);
  };
  const hostOk = req => allowedHosts.length ? allowedHosts.includes(String(req.headers.host || "").toLowerCase()) : (password || token || acct ? true : localHost(req.headers.host));
  const isHttps = req => !!req.socket.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase() === "https";
  const sessionCookie = (req, res, t) => res.setHeader("Set-Cookie", `jcam_s=${t || ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${t ? 30 * 86400 : 0}${isHttps(req) ? "; Secure" : ""}`);
  const deviceCookie = (req, res, t) => res.appendHeader("Set-Cookie", `jcam_d=${t}; Path=/api/auth/; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}${isHttps(req) ? "; Secure" : ""}`); // "trust this device" for two-step sign-in
  const ADMIN_ONLY = /^\/api\/(starters|backup|backups|restore|fetch-pdf|admin)(\/|$)/;
  // With accounts, a file a member uploads (their own LMOUs and forms) is theirs alone: it records its owner,
  // only they can open or delete it, and each member's files are capped in total.
  const USER_QUOTA = (+process.env.JCAM_USER_QUOTA_MB || 1024) * MB;
  // Documents are held in memory, so what one person can store is capped too. Sizes are worked out once per document.
  const DOC_QUOTA = (+process.env.JCAM_USER_DOCS_MB || 64) * MB, docSize = new WeakMap();
  const sizeOf = d => { let n = docSize.get(d); if (n === undefined) docSize.set(d, n = JSON.stringify(d).length); return n; };
  const docsFull = (uid, dp, data) => { const pre = `data/users/${uid}/`, was = Object.hasOwn(docs, dp) ? sizeOf(docs[dp]) : 0, add = sizeOf(data) + 200; if (add <= was) return false; let n = add; for (const k of Object.keys(docs)) if (k !== dp && k.startsWith(pre)) n += sizeOf(docs[k]) + 200; return n > DOC_QUOTA; };
  const blobMeta = async id => { try { return JSON.parse(await fsp.readFile(path.join(blobDir, id + ".json"), "utf8")); } catch { return null; } };
  const ownedBytes = async uid => { let n = 0; for (const f of await fsp.readdir(blobDir)) if (f.endsWith(".json")) { const m = await blobMeta(f.slice(0, -5)); if (m && m.owner === uid) n += +m.size || 0; } return n; };
  // Every API call from the page carries X-JCAM: 1. Browsers won't send that header cross-site
  // without a CORS preflight, which this server never approves, so other sites can't drive the API.
  const sameOrigin = req => {
    const o = req.headers.origin; if (!o) return true;
    try { return new URL(o).host.toLowerCase() === String(req.headers.host || "").toLowerCase(); } catch { return false; }
  };

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(BASE_HEADERS)) res.setHeader(k, v);
    res.gz = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
    try {
      if (!hostOk(req)) return send(res, 421, allowedHosts.length ? "Unknown host" : "This server has no password, so it only answers to local addresses. Set JCAM_PASSWORD, or list this name in JCAM_ALLOWED_HOSTS.", "text/plain");
      const auth = checkAuth(req);
      if (auth === "token") return send(res, 403, "Forbidden", "text/plain");
      if (auth === "locked") return send(res, 429, "Too many wrong passwords. Try again in 15 minutes.", "text/plain");
      if (auth === "password") { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Steward Helper", charset="UTF-8"', "Content-Type": "text/plain" }); return res.end("Password required"); }

      const url = new URL(req.url, "http://x");
      const p = url.pathname;

      if (p.startsWith("/api/")) {
        if (!sameOrigin(req)) return send(res, 403, { code: "forbidden", message: "Cross-site request refused." });
        if (p !== "/api/events" && req.headers["x-jcam"] !== "1") return send(res, 403, { code: "forbidden", message: "Missing X-JCAM header." });
      }

      // Accounts: without a session only the app's own files and the sign-in API answer.
      const sid = acct ? cookies(req).jcam_s || "" : "";
      const me = acct ? acct.userFor(sid) : null;
      const admin = !acct || (me && me.role === "admin");
      if (p === "/api/health") return send(res, 200, {
        selfhost: true, ...(acct && !me ? { ai: false } : aiStatus(me)), version: VERSION, flavor, updateCheck, resources,
        ...(acct ? { accounts: true, setup: acct.needSetup(), signups: acct.signupsOpen(), mail: acct.mailReady(), user: acct.pub(me) } : {}),
        ...(vault && admin && (!acct || me) ? { encryption: vault.usingEnv ? "env" : "file" } : {}),
      });
      if (acct && p.startsWith("/api/auth/")) {
        if (req.method !== "POST") return send(res, 405, { code: "invalid_argument" });
        const what = p.slice(10), ip = ipOf(req);
        if (["setup", "login", "signup", "resend", "verify", "forgot", "reset", "code"].includes(what) && !(what === "code" ? codeRate : authRate)(ip)) return send(res, 429, { code: "rate_limited", message: "Too many tries. Wait 15 minutes." });
        const b = await readJson(req); if (!isObj(b)) return send(res, 400, { code: "invalid_argument" });
        const email = String(b.email || "").trim().toLowerCase(), dev = cookies(req).jcam_d || "";
        if (["signup", "resend", "forgot"].includes(what) && (!mailRate("ip:" + ip) || (email && !mailRate("e:" + email)))) return send(res, 429, { code: "rate_limited", message: "Too many emails asked for. Wait an hour." });
        let out;
        if (what === "setup") out = await acct.setup(b, req.headers.origin || `${isHttps(req) ? "https" : "http"}://${req.headers.host}`);
        else if (what === "login") {
          if (authFail.blocked(ip) || emailFail.blocked(email)) return send(res, 429, { code: "rate_limited", message: "Too many wrong passwords. Try again in 15 minutes." });
          out = await acct.login(b, dev);
          if (out[0] === 401) { authFail(ip); emailFail(email); }
          if (out[2] && stats) stats.hit(out[1].user.id, "signin");
        }
        else if (what === "code") { out = acct.code(b); if (out[2] && stats) stats.hit(out[1].user.id, "signin"); }
        else if (what === "logout") { acct.logout(sid); sessionCookie(req, res, ""); return send(res, 200, { ok: true }); }
        else if (what === "signup") out = await acct.signup(b);
        else if (what === "resend") out = acct.resend(b);
        else if (what === "verify") { out = acct.verify(b, dev); if (out[2] && stats) stats.hit(out[1].user.id, "signup"); }
        else if (what === "forgot") out = acct.forgot(b);
        else if (what === "reset") out = await acct.reset(b);
        else if (!me) return send(res, 401, { code: "signin", message: "Sign in first." });
        else if (what === "password" || what.startsWith("2fa-")) { // these check the password again, so guesses count here too
          if (emailFail.blocked(me.email)) return send(res, 429, { code: "rate_limited", message: "Too many wrong passwords. Try again in 15 minutes." });
          out = what === "password" ? await acct.changePassword(me, sid, b) : await acct.twofactor(me, sid, what.slice(4), b);
          if (out[1].code === "bad_login") emailFail(me.email);
        }
        else if (what === "profile") out = acct.profile(me, b);
        else return send(res, 404, { code: "not_found" });
        if (out[2]) sessionCookie(req, res, out[2]);
        if (out[3]) deviceCookie(req, res, out[3]);
        return send(res, out[0], out[1]);
      }
      if (acct && !me) {
        if (p.startsWith("/api/") || p.startsWith("/_blob/") || p.startsWith("/editions/")) return send(res, 401, { code: "signin", message: "Sign in first." });
      }
      if (!admin && ADMIN_ONLY.test(p)) return send(res, 403, { code: "forbidden", message: "Only an admin can do that." });

      // Contact us: the message goes by the server's email to the app's makers, with the sender's address to reply to.
      if (p === "/api/contact" && req.method === "POST") {
        if (!acct) return send(res, 503, { code: "no_mail", message: "Sending from the app needs a server with accounts and email." });
        if (!contactRate("u:" + me.id)) return send(res, 429, { code: "rate_limited", message: "You've sent several messages already. Try again in an hour." });
        const b = await readJson(req, 32768); if (!isObj(b)) return send(res, 400, { code: "invalid_argument" });
        const out = await acct.contact(me, b, VERSION);
        if (out[0] === 200 && stats) stats.hit(me.id, "contact");
        return send(res, out[0], out[1]);
      }
      // The page reports which features were used: names and counts only.
      if (p === "/api/stats" && req.method === "POST") {
        if (!stats) return send(res, 200, { ok: true });
        if (!statsRate("u:" + me.id)) return send(res, 429, { code: "rate_limited" });
        const b = await readJson(req, 8192);
        if (isObj(b) && isObj(b.e)) for (const [k, n] of Object.entries(b.e).slice(0, 40)) if (stats.PAGE_EVENTS.has(k)) stats.hit(me.id, k, n);
        return send(res, 200, { ok: true });
      }

      if (acct && p.startsWith("/api/admin/")) {
        const um = p.match(/^\/api\/admin\/users\/([a-z0-9]{1,32})(\/reset)?$/);
        let out;
        if (p === "/api/admin/users" && req.method === "GET") out = acct.list();
        else if (p === "/api/admin/users" && req.method === "POST") { const b = await readJson(req); if (!isObj(b)) return send(res, 400, { code: "invalid_argument" }); out = await acct.add(b); }
        else if (um && um[2] && req.method === "POST") out = await acct.sendReset(um[1]);
        else if (um && req.method === "POST") { const b = await readJson(req); if (!isObj(b)) return send(res, 400, { code: "invalid_argument" }); out = acct.edit(me, um[1], b); }
        else if (um && req.method === "DELETE") out = await acct.remove(me, um[1]);
        else if (p === "/api/admin/config" && req.method === "GET") out = acct.config();
        else if (p === "/api/admin/config" && req.method === "POST") { const b = await readJson(req); if (!isObj(b)) return send(res, 400, { code: "invalid_argument" }); out = await acct.setConfig(b); }
        else if (p === "/api/admin/test-email" && req.method === "POST") out = await acct.testEmail(me);
        else if (p === "/api/admin/stats" && req.method === "GET") { const d = +url.searchParams.get("days"); out = [200, stats.report([7, 30, 90, 365].includes(d) ? d : 0, acct.list()[1].length)]; }
        else return send(res, 404, { code: "not_found" });
        return send(res, out[0], out[1]);
      }

      // A person's own AI service: { provider, key?, model?, remove? }. The key is checked, saved locked with their key, and never sent back.
      if (p === "/api/ai" && req.method === "POST") {
        if (!aiKeyRate(me ? "u:" + me.id : "ip:" + ipOf(req))) return send(res, 429, { code: "rate_limited", message: "Too many changes. Wait a few minutes." });
        const b = await readJson(req, 8192), id = aiOwner(me);
        if (!isObj(b) || !isProvider(b.provider)) return send(res, 400, { code: "invalid_argument", message: "Choose an AI service." });
        const pr = b.provider, mine = () => { const was = Object.hasOwn(settings.ai, id) ? settings.ai[id] : {}; return { use: was.use, keys: { ...was.keys }, models: { ...was.models } }; };
        let a = mine(), note = "";
        if (b.remove === true) {
          delete a.keys[pr];
          if (a.use === pr) a.use = Object.keys(a.keys).find(isProvider);
        } else {
          const key = typeof b.key === "string" ? b.key.trim() : "", m = typeof b.model === "string" ? b.model.trim() : "";
          if (key && !okKey(key)) return send(res, 400, { code: "invalid_argument", message: "That doesn't look like an API key." });
          const other = key && keyOwner(key);
          if (other && other !== pr) return send(res, 400, { code: "invalid_argument", message: `That looks like ${PROVIDERS[other].company === "Anthropic" || PROVIDERS[other].company === "OpenAI" ? "an" : "a"} ${PROVIDERS[other].company} key. Choose ${PROVIDERS[other].name} first. It wasn't sent to ${PROVIDERS[pr].company}.` });
          if (m && !okModel(m)) return send(res, 400, { code: "invalid_argument", message: "That doesn't look like a model name." });
          const use = key || a.keys[pr] || "";
          if (!use && !(pr === "anthropic" && envCreds())) return send(res, 400, { code: "invalid_argument", message: "Paste your API key." });
          if (m) a.models[pr] = m; else delete a.models[pr];
          try { await ai.check(pr, use, aiModel(a, pr)); }
          catch (e) {
            if (["not_granted", "no_model"].includes(e.code)) return send(res, 400, { code: e.code, message: e.code === "no_model" ? e.message.replace(" in Settings", "") : `${PROVIDERS[pr].company} refused that API key. Check that you copied all of it.` });
            note = `Saved, but ${PROVIDERS[pr].company} couldn't be reached to check it.`;
          }
          a = mine(); // other changes may have been saved while the key was checked
          if (key) a.keys[pr] = key; else if (use && !a.keys[pr]) return send(res, 409, { code: "invalid_argument", message: "That key was just removed. Paste it again to use it." });
          if (m) a.models[pr] = m; else delete a.models[pr];
          a.use = pr;
        }
        if (acct && !acct.userFor(sid)) return send(res, 401, { code: "signin", message: "Sign in first." }); // removed while the key was checked
        if (Object.keys(a.keys).length || Object.keys(a.models).length) settings.ai[id] = a; else delete settings.ai[id];
        await saveSettings();
        return send(res, 200, { ...aiStatus(me), ...(note ? { note } : {}) });
      }

      // PS Form 8190 filled in from a grievance the page sends (nothing is kept)
      if (p === "/api/forms/8190" && req.method === "POST") {
        const g = await readJson(req, LIMITS.json); if (!isObj(g)) return send(res, 400, { code: "invalid_argument" });
        let blank = blank8190;
        if (!blank) { try { const n = (await fsp.readdir(formsDir)).find(x => /^PS Form 8190\b.*\.pdf$/i.test(x)); if (n) blank = blank8190 = await fsp.readFile(path.join(formsDir, n)); } catch { } }
        if (!blank) return send(res, 404, { code: "not_found", message: "The blank PS Form 8190 isn't on this server." });
        let pdf; try { pdf = await fill8190(blank, g); } catch (err) { log("PS Form 8190 failed: " + err.message); return send(res, 500, { code: "unavailable", message: "The form couldn't be filled." }); }
        res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": pdf.length, "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="PS Form 8190.pdf"' });
        return res.end(pdf);
      }

      // document store
      // With accounts, data/users/<id>/… belongs to that person alone; everything else is shared:
      // anyone signed in reads it, only admins change it.
      const mayRead = dp => { if (!acct) return true; const s = dp.split("/"); return s[0] !== "data" || (s[1] === "users" && s[2] === me.id); };
      const mayWrite = dp => !acct || (dp.split("/")[0] === "data" ? mayRead(dp) : admin);
      if (p === "/api/db/doc") {
        const dp = url.searchParams.get("path");
        if (!validPath(dp, true)) return send(res, 400, { code: "invalid_argument" });
        if (!(req.method === "GET" ? mayRead(dp) : mayWrite(dp))) return send(res, 403, { code: "forbidden", message: req.method === "GET" ? "That isn't yours." : "Only an admin can change shared content." });
        if (req.method === "GET") return send(res, 200, Object.hasOwn(docs, dp) && !locked(docs[dp]) ? { exists: true, data: docs[dp] } : { exists: false });
        if (req.method === "PUT") { const data = await readJson(req, LIMITS.doc); if (!isObj(data)) return send(res, 400, { code: "invalid_argument" }); if (acct && dp.startsWith("data/") && docsFull(me.id, dp, data)) return send(res, 413, { code: "quota_exceeded", message: "You've used all the space this server allows each person. Delete something you no longer need first." }); docs[dp] = data; persist(); changed(dp); return send(res, 200, { ok: true }); }
        if (req.method === "DELETE") { delete docs[dp]; persist(); changed(dp); return send(res, 200, { ok: true }); }
        return send(res, 405, { code: "invalid_argument" });
      }
      if (p === "/api/db/col" && req.method === "GET") {
        const cp = url.searchParams.get("path");
        if (!validPath(cp, false)) return send(res, 400, { code: "invalid_argument" });
        if (!mayRead(cp)) return send(res, 403, { code: "forbidden", message: "That isn't yours." });
        const pre = cp + "/", depth = cp.split("/").length + 1;
        const out = Object.keys(docs).filter(k => k.startsWith(pre) && k.split("/").length === depth && !locked(docs[k])).sort().map(k => ({ id: k.slice(pre.length), data: docs[k] }));
        return cp.split("/")[0] === "data" ? send(res, 200, out) : sendShared(req, res, out); // shared lists (starters, editions) can be reused
      }
      if (p === "/api/events") {
        if (me) { const own = [...clients].filter(([, c]) => c.uid === me.id); if (own.length >= 20) hangUp(own[0][0]); } // one person can't use up every connection: their oldest makes way
        if (clients.size >= 1000) return send(res, 503, { code: "unavailable" });
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write(": hi\n\n"); clients.set(res, { uid: me ? me.id : "", sid });
        const ka = setInterval(() => { if (acct && !acct.live(sid)) return hangUp(res); res.write(": ka\n\n"); }, 25000);
        req.on("close", () => { clearInterval(ka); clients.delete(res); });
        return;
      }

      // files
      if (p === "/api/assets" && req.method === "POST") {
        const owner = acct && me && (!admin || req.headers["x-jcam-private"] === "1") ? me.id : undefined; // an admin's uploads are shared, except their own files (grievance attachments)
        if (owner && (await ownedBytes(owner)) + (+req.headers["content-length"] || 0) > USER_QUOTA) return send(res, 413, { code: "quota_exceeded", message: "You've used all the upload space this server allows each person. Delete some of your uploads first." });
        const buf = await readBody(req, LIMITS.upload);
        const id = crypto.randomBytes(16).toString("hex");
        const contentType = cleanType(req.headers["content-type"]);
        await putBlob(id, buf, { contentType, name: cleanName(req.headers["x-filename"]), created: Date.now(), ...(owner ? { owner } : {}) });
        return send(res, 200, { id, url: "/_blob/" + id, sizeBytes: buf.length, contentType });
      }
      if (p.startsWith("/api/assets/") && req.method === "DELETE") {
        const id = blobId(p.slice(12)); if (!id) return send(res, 400, { code: "invalid_argument" });
        if (acct) { const m = await blobMeta(id); if (m && (m.owner ? m.owner !== me.id : !admin)) return send(res, 403, { code: "forbidden", message: m.owner ? "That isn't yours." : "Only an admin can delete shared files." }); }
        await fsp.rm(path.join(blobDir, id), { force: true }); await fsp.rm(path.join(blobDir, id + ".json"), { force: true });
        return send(res, 200, { ok: true });
      }
      if (p.startsWith("/_blob/") && (req.method === "GET" || req.method === "HEAD")) {
        const id = blobId(p.slice(7)); if (!id) return send(res, 404, "not found", "text/plain");
        let meta = {}; try { meta = JSON.parse(await fsp.readFile(path.join(blobDir, id + ".json"), "utf8")); } catch { return send(res, 404, "not found", "text/plain"); }
        if (acct && meta.owner && meta.owner !== me.id) return send(res, 404, "not found", "text/plain");
        let reader; try { reader = await blobReader(id, meta); } catch (e) { if (e && e.message !== "locked" && e.code !== "ENOENT") log("Stored file " + id + " failed its check:", e.message); return send(res, 404, "not found", "text/plain"); }
        const type = cleanType(meta.contentType), inline = INLINE_TYPES.has(type);
        const name = cleanName(blobName(id, meta)) || id;
        res.writeHead(200, {
          "Content-Type": inline ? type : "application/octet-stream",
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
          // Uploaded files can never run script in the app's origin. (Chrome won't show PDFs in a sandboxed page, so PDFs get a script-free policy instead.)
          "Content-Security-Policy": type === "application/pdf" ? "default-src 'none'; object-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'" : "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
          "Cache-Control": acct && meta.owner ? "no-store" : "private, max-age=3600", // a person's own files aren't left in a shared browser
          "Content-Length": reader.size,
        });
        if (req.method === "HEAD") return res.end();
        return pipeline(...reader.streams(), res, err => { if (err) res.destroy(); });
      }

      // grievance starters: .docx uploads, parsed here, refused when the title duplicates one already stored
      if (p === "/api/starters" && req.method === "POST") {
        const mode = url.searchParams.get("mode") || "new"; // new | force (add despite a similar title) | replace
        const replaceId = url.searchParams.get("id") || "";
        if (!["new", "force", "replace"].includes(mode) || (mode === "replace" && !SEG.test(replaceId))) return send(res, 400, { code: "invalid_argument" });
        if (mode === "replace" && !Object.hasOwn(docs, "starters/" + replaceId)) return send(res, 404, { code: "not_found", message: "The starter to replace is gone." });
        const buf = await readBody(req, LIMITS.docx);
        const name = cleanName(req.headers["x-filename"]);
        let parsed; try { parsed = readDocx(buf); } catch (e) { return send(res, 400, { code: "invalid_argument", message: e.message || "Couldn't read that file." }); }
        let title = cleanName(req.headers["x-title"]).trim() || pickTitle(parsed, name);
        title = title.slice(0, 200);
        const text = parsed.paras.map(x => x.text).join("\n\n").slice(0, 400000);
        if (!text.trim()) return send(res, 400, { code: "invalid_argument", message: "That document has no text." });
        const hash = sha(text.replace(/\s+/g, " ").trim().toLowerCase()).toString("hex");
        const dup = starterDup(title, hash, mode === "replace" ? replaceId : "");
        if (dup && !(mode === "force" && dup.match === "similar")) return send(res, 409, { code: "duplicate", title, ...dup });
        const id = mode === "replace" ? replaceId : crypto.randomBytes(8).toString("hex");
        const prev = docs["starters/" + id];
        const file = crypto.randomBytes(16).toString("hex");
        await putBlob(file, buf, { contentType: DOCX_TYPE, name: name || title + ".docx", created: Date.now() });
        docs["starters/" + id] = { title, key: titleKey(title), hash, text, name, file, size: buf.length, created: prev ? prev.created : Date.now(), updated: Date.now() };
        if (prev && prev.file && blobId(prev.file)) { await fsp.rm(path.join(blobDir, prev.file), { force: true }); await fsp.rm(path.join(blobDir, prev.file + ".json"), { force: true }); }
        persist(); changed("starters/" + id);
        return send(res, 200, { ok: true, id, title, replaced: !!prev });
      }
      const sm = p.match(/^\/api\/starters\/([a-f0-9]{16})$/);
      if (sm) {
        const key = "starters/" + sm[1], cur = docs[key];
        if (!cur) return send(res, 404, { code: "not_found" });
        if (req.method === "DELETE") {
          delete docs[key]; persist(); changed(key);
          if (blobId(cur.file || "")) { await fsp.rm(path.join(blobDir, cur.file), { force: true }); await fsp.rm(path.join(blobDir, cur.file + ".json"), { force: true }); }
          return send(res, 200, { ok: true });
        }
        return send(res, 405, { code: "invalid_argument" });
      }

      // backups
      if (p === "/api/backup" && req.method === "GET") { // everything except the API key, as one JSON file
        const ids = (await fsp.readdir(blobDir)).filter(n => blobId(n));
        res.writeHead(200, { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="jcam-backup-${new Date().toISOString().slice(0, 10)}.json"`, "Cache-Control": "no-store" });
        // Shared content is written out readable; each person's own data stays locked with their key,
        // so it can only be restored on this server (or a copy of its data folder and secret key).
        const outDocs = {};
        for (const [k, v] of Object.entries(docs)) outDocs[k] = vault && vault.ownerOfPath(k) !== "_shared" ? vault.sealDoc(k, v) : v;
        res.write(`{"format":"jcam-backup","version":1,"app":${JSON.stringify(VERSION)},"created":${Date.now()},"docs":${JSON.stringify(outDocs)},"blobs":{`);
        let first = true;
        for (const id of ids) {
          let meta; try { meta = JSON.parse(await fsp.readFile(path.join(blobDir, id + ".json"), "utf8")); } catch { continue; }
          let buf = await fsp.readFile(path.join(blobDir, id));
          if (vault && !meta.owner) { try { buf = vault.openBlob(undefined, id, buf); } catch { continue; } meta = { ...meta, name: blobName(id, meta) }; delete meta.enc; }
          const data = buf.toString("base64");
          if (!res.write(`${first ? "" : ","}${JSON.stringify(id)}:${JSON.stringify({ meta, data })}`)) await new Promise(ok => res.once("drain", ok));
          first = false;
        }
        return res.end("}}");
      }
      if (p === "/api/restore" && req.method === "POST") {
        const b = await readJson(req, LIMITS.restore);
        if (!isObj(b) || b.format !== "jcam-backup" || !isObj(b.docs)) return send(res, 400, { code: "invalid_argument", message: "That isn't a Steward Helper backup file." });
        const next = {};
        for (const [k, v] of Object.entries(b.docs)) if (validPath(k, true) && isObj(v) && (vault || typeof v.$enc !== "string")) next[k] = vault ? vault.openDoc(k, v) : v;
        const blobs = isObj(b.blobs) ? Object.entries(b.blobs).filter(([id, x]) => blobId(id) && isObj(x) && typeof x.data === "string") : [];
        await snapshot("prerestore");
        for (const [id, x] of blobs) {
          const meta = isObj(x.meta) ? x.meta : {}, buf = Buffer.from(x.data, "base64");
          const clean = { contentType: cleanType(meta.contentType), created: +meta.created || Date.now(), ...(typeof meta.owner === "string" && SEG.test(meta.owner) ? { owner: meta.owner } : {}) };
          if (!vault && buf.subarray(0, 4).toString() === "SHE1") continue; // locked on a server: can't be opened here
          if (vault && vault.isSealed(buf)) { // someone's own file, still locked with their key: kept as it is
            if (typeof meta.name === "string" && meta.name.startsWith("enc:")) clean.name = meta.name.slice(0, 2000);
            await writeAtomic(path.join(blobDir, id), buf);
            await writeAtomic(path.join(blobDir, id + ".json"), JSON.stringify({ ...clean, size: +meta.size || 0, enc: 1 }));
          } else await putBlob(id, buf, { ...clean, name: cleanName(meta.name) });
        }
        await replaceDocs(next);
        return send(res, 200, { ok: true, docs: Object.keys(next).length, files: blobs.length });
      }
      if (p === "/api/backups" && req.method === "GET") return send(res, 200, await listSnapshots());
      if (p === "/api/backups" && req.method === "POST") { const name = await snapshot("manual"); return send(res, 200, { ok: true, name }); }
      if (p === "/api/backups/restore" && req.method === "POST") {
        const name = url.searchParams.get("name") || "";
        if (!SNAP.test(name)) return send(res, 400, { code: "invalid_argument" });
        let next; try { next = await readSnapshot(name); } catch { return send(res, 404, { code: "not_found" }); }
        if (!isObj(next)) return send(res, 400, { code: "invalid_argument" });
        await snapshot("prerestore");
        await replaceDocs(next);
        return send(res, 200, { ok: true });
      }

      // steward resources index
      if (p === "/api/resources" && req.method === "GET") {
        if (!resources) return send(res, 200, { disabled: true });
        const old = !resIndex || Date.now() - resIndex.fetched > 24 * 3600 * 1000 || !resIndex.collections.some(c => c.id === MRS.docs.id); // (a copy from before the MRS was added: fetch it now)
        if (url.searchParams.get("refresh") === "1" || !resIndex) { try { await refreshResources(); } catch (e) { log("resources:", e.message); } }
        else if (old) refreshResources().catch(() => { }); // serve the cached copy, refresh in the background
        if (!resIndex) return send(res, 502, { code: "unavailable", message: "Couldn't reach the resource sites." });
        if (!resGz) resGz = Buffer.from(JSON.stringify(resIndex)); // (the index as sent, made once)
        return sendShared(req, res, resGz);
      }
      if (p === "/api/research/similar" && req.method === "POST") {
        if (!research) return send(res, 200, { state: "off", hits: [] }); researchUsed = true;
        const b = await readJson(req, 65536); const q = isObj(b) && typeof b.q === "string" ? b.q.replace(/\s+/g, " ").trim().slice(0, 4000) : "";
        if (q.length < 3) return send(res, 400, { code: "invalid_argument" });
        if (!meaningRate(me ? "u:" + me.id : "ip:" + ipOf(req))) return send(res, 429, { code: "rate_limited" });
        try { return send(res, 200, await research.search(q)); }
        catch (e) { log("meaning search:", e.message); return send(res, 200, { state: "error", hits: [] }); }
      }
      if (p === "/api/mrs/search" && req.method === "GET") {
        if (!resources) return send(res, 200, { disabled: true });
        const q = (url.searchParams.get("q") || "").replace(/\s+/g, " ").trim().slice(0, 100);
        if (q.length < 2) return send(res, 400, { code: "invalid_argument" });
        if (!mrsRate(me ? "u:" + me.id : "ip:" + ipOf(req))) return send(res, 429, { code: "rate_limited" });
        try { return send(res, 200, await mrsSearch(q.toLowerCase())); }
        catch (e) { log("MRS search:", e.message); return send(res, 502, { code: "unavailable", message: "Couldn't reach nalc.org." }); }
      }

      // updates
      if (p === "/api/updates" && req.method === "GET") {
        const y = +url.searchParams.get("jcam") || 0;
        const u = await checkUpdates(y >= 2000 && y <= 2100 ? y : 0);
        return send(res, 200, { current: VERSION, flavor, disabled: !!u.disabled, app: u.app || null, jcam: u.jcam || null });
      }

      // download a PDF: the JCAM from the union's own site, or a USPS manual PDF posted on fromatoarbitration.com (every redirect checked)
      if (p === "/api/fetch-pdf" && req.method === "GET") {
        let u; try { u = new URL(url.searchParams.get("url") || JCAM_PDF(2025)); } catch { return send(res, 400, { error: "That isn't a valid link." }); }
        const allowed = x => x.protocol === "https:" && !x.username && !x.password && (x.port === "" || x.port === "443") &&
          (/(^|\.)nalc\.org$/i.test(x.hostname) || (/^(www\.)?fromatoarbitration\.com$/i.test(x.hostname) && /^\/wp-content\/uploads\/[\w\-./]+\.pdf$/i.test(x.pathname) && !x.pathname.includes("..")));
        let r = null;
        for (let hop = 0; hop < 5; hop++) {
          if (!allowed(u)) return send(res, 400, { error: "Only https links on nalc.org, or PDF uploads on fromatoarbitration.com, are allowed." });
          r = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(120000) });
          const loc = r.status >= 300 && r.status < 400 && r.headers.get("location");
          if (!loc) break;
          u = new URL(loc, u); r = null;
        }
        if (!r) return send(res, 502, { error: "Too many redirects." });
        if (!r.ok) return send(res, 502, { error: "Download failed: HTTP " + r.status });
        if (+r.headers.get("content-length") > LIMITS.pdf) return send(res, 413, { error: "That file is too large." });
        res.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "no-store" });
        let n = 0;
        for await (const chunk of r.body) { n += chunk.length; if (n > LIMITS.pdf) { res.destroy(); return; } res.write(chunk); }
        return res.end();
      }

      // AI proxy: the page runs the tool loop; the server adds the person's own key and model.
      if (p === "/api/ai/chat" && req.method === "POST") {
        const use = aiFor(me);
        if (!use) return send(res, 503, { code: "not_granted", message: "Add your own API key in Settings first." });
        if (!aiRate(me ? "u:" + me.id : ipOf(req))) return send(res, 429, { code: "rate_limited", message: "Too many requests. Wait a few minutes." });
        const who = me ? me.id : ipOf(req), busy = aiBusy.get(who) || 0; // a few at a time: each can hold a large request for minutes
        if (busy >= 4) return send(res, 429, { code: "rate_limited", message: "Your earlier AI requests haven't finished. Wait for them, then try again." });
        aiBusy.set(who, busy + 1); res.once("close", () => { const n = aiBusy.get(who) - 1; if (n > 0) aiBusy.set(who, n); else aiBusy.delete(who); });
        if (stats && me) stats.hit(me.id, "ai");
        const body = await readJson(req, LIMITS.ai);
        const messages = isObj(body) && body.messages;
        if (!Array.isArray(messages) || !messages.length || messages.length > 60 || messages.some(m => !isObj(m) || !["user", "assistant"].includes(m.role))) return send(res, 400, { code: "invalid_argument", message: "Bad messages." });
        const tools = Array.isArray(body.tools) ? body.tools : [];
        // Only the page's own function tools: no server tools (web search, code execution, MCP) can be switched on through this proxy.
        if (tools.length > 16 || tools.some(t => !isObj(t) || ("type" in t && t.type !== "custom") || typeof t.name !== "string" || !isObj(t.input_schema))) return send(res, 400, { code: "invalid_argument", message: "Only custom tools are allowed." });
        const gone = new AbortController(); res.on("close", () => { if (!res.writableEnded) gone.abort(); }); // cancelled in the page: stop, so it isn't billed further
        try {
          const msg = await ai.chat(use.provider, { key: use.key, model: use.model, messages, effort: body.effort === "low" ? "low" : "medium", signal: gone.signal,
            tools: tools.map(t => ({ name: t.name.slice(0, 64), description: String(t.description || "").slice(0, 4000), input_schema: t.input_schema })) });
          return send(res, 200, msg);
        } catch (err) {
          if (gone.signal.aborted) return;
          if (err && err.ai) return send(res, err.status === 401 ? 400 : err.status, { code: err.code, message: err.message });
          throw err;
        }
      }
      if (p.startsWith("/api/")) return send(res, 404, { code: "not_found" });

      // static files
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", "text/plain");
      if (p.startsWith("/lib/") && LIB[p.slice(5)]) { // revalidated like the app's own files, so an upgrade never pairs a cached old pdf.js with new code
        const st = await fsp.stat(LIB[p.slice(5)]), etag = `"${st.size.toString(36)}-${st.mtimeMs.toString(36)}"`;
        if (req.headers["if-none-match"] === etag) { res.writeHead(304, { ETag: etag, "Cache-Control": "no-cache" }); return res.end(); }
        res.writeHead(200, { "Content-Type": MIME[".js"], "Cache-Control": "no-cache", ETag: etag, "Content-Length": st.size });
        return fs.createReadStream(LIB[p.slice(5)]).pipe(res);
      }
      let rel; try { rel = decodeURIComponent(p === "/" ? "/index.html" : p); } catch { return send(res, 400, "bad path", "text/plain"); }
      if (rel.includes("\0")) return send(res, 400, "bad path", "text/plain");
      const root = path.resolve(webDir), file = path.resolve(root, "." + rel);
      if (!file.startsWith(root + path.sep)) return send(res, 403, "forbidden", "text/plain");
      try {
        const st = await fsp.stat(file);
        if (!st.isFile()) throw 0;
        const ext = path.extname(file), gz = res.gz && GZ_TYPES.has(ext) && st.size > 1024 && st.size < 20 * MB;
        const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}${gz ? "-gz" : ""}"`, h = { "Cache-Control": "no-cache", ETag: etag, Vary: "Accept-Encoding" }; // checked on each visit, sent again only when it changed
        if (req.headers["if-none-match"] === etag) { res.writeHead(304, h); return res.end(); }
        const body = gz ? await gzFile(file, etag) : null;
        res.writeHead(200, { ...h, "Content-Type": MIME[ext] || "application/octet-stream", "Content-Length": body ? body.length : st.size, ...(body ? { "Content-Encoding": "gzip" } : {}) });
        if (req.method === "HEAD") return res.end();
        return body ? res.end(body) : fs.createReadStream(file).pipe(res);
      } catch { return send(res, 404, "not found", "text/plain"); }
    } catch (err) {
      const status = err && err.status;
      if (!status) log("error", err && err.message);
      if (!res.headersSent) send(res, status || 500, { code: status === 413 ? "too_large" : status === 400 ? "invalid_argument" : "unavailable", message: status ? err.message : "Server error" });
      else res.end();
    }
  });
  server.requestTimeout = 15 * 60 * 1000; // large backups and PDFs
  server.headersTimeout = 60 * 1000;
  await new Promise(ok => server.listen(port, host, ok));
  const addr = server.address();
  if (token) allowedHosts.push(`127.0.0.1:${addr.port}`, `localhost:${addr.port}`);
  log(`Steward Helper ${VERSION} on http://${host === "0.0.0.0" ? "localhost" : host}:${addr.port}  (data: ${dataDir}, AI: ${acct ? "each person's own key" : (x => x ? x.model : "off")(aiFor(null))})`);
  if (acct) acct.announceSetup();
  if (!password && !token && !acct && !["127.0.0.1", "localhost", "::1"].includes(host)) log("WARNING: no JCAM_PASSWORD set and the server accepts connections from other machines. Anyone who can reach it can read and change its data. Set JCAM_PASSWORD, or put it behind a reverse proxy that requires sign-in.");
  if (stats) server.on("close", stats.flushSync);
  return { server, port: addr.port };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();

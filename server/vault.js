// Encryption at rest for the self-hosted server (not the desktop app).
//
// Every person has their own random key, and so does the shared content (LMOUs, forms, starters the
// admin adds). A person's documents (data/users/<id>/…) and the files they upload are locked with their
// key; everything else with the shared key. Those keys are kept in keys.json, each locked with the
// master key, which comes from JCAM_SECRET_KEY or, without it, from secret.key in the data folder.
// Deleting a person deletes their key, so copies of their data left in old backups can't be read.
//
// AES-256-GCM with a fresh 12-byte nonce per item. The document's path (or the file's id) is bound in
// as associated data, so locked items can't be swapped between places.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("SHE1"); // marks an encrypted file
const CHECK = "steward-helper key check";
export const SHARED = "_shared";

const seal = (key, plain, aad) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
};
const open = (key, box, aad) => {
  const d = crypto.createDecipheriv("aes-256-gcm", key, box.subarray(0, 12));
  d.setAAD(Buffer.from(aad)); d.setAuthTag(box.subarray(12, 28));
  return Buffer.concat([d.update(box.subarray(28)), d.final()]);
};

// The master key: JCAM_SECRET_KEY, or a file named by JCAM_SECRET_KEY_FILE (e.g. a Docker secret).
const envSecret = () => {
  if (process.env.JCAM_SECRET_KEY) return process.env.JCAM_SECRET_KEY;
  if (process.env.JCAM_SECRET_KEY_FILE) {
    try { return fs.readFileSync(process.env.JCAM_SECRET_KEY_FILE, "utf8"); }
    catch (e) { throw new Error(`Couldn't read JCAM_SECRET_KEY_FILE (${process.env.JCAM_SECRET_KEY_FILE}): ${e.message}`); }
  }
  return "";
};

export async function openVault({ dataDir, log, secret = envSecret() }) {
  const keysFile = path.join(dataDir, "keys.json"), keyFile = path.join(dataDir, "secret.key");
  secret = String(secret).trim();
  if (secret && secret.length < 20) throw new Error("JCAM_SECRET_KEY is too short: use at least 20 characters (for example the output of: openssl rand -base64 32).");
  const envKey = secret ? crypto.scryptSync(secret, "steward-helper master key", 32) : null;
  let fileKey = null;
  try { const b = Buffer.from((await fsp.readFile(keyFile, "utf8")).trim(), "base64"); if (b.length === 32) fileKey = b; } catch { }

  let store = null;
  try { store = JSON.parse(await fsp.readFile(keysFile, "utf8")); } catch { }
  const opens = k => { try { return open(k, Buffer.from(store.check, "base64"), "check").toString() === CHECK; } catch { return false; } };
  let master;
  if (store && store.check) {
    master = [envKey, fileKey].find(k => k && opens(k));
    if (!master) throw new Error(envKey
      ? "JCAM_SECRET_KEY doesn't match the key this data was locked with. Put back the value you used before. Nothing has been changed."
      : "This data was locked with JCAM_SECRET_KEY, which isn't set. Set it to the value you used before. Nothing has been changed.");
  } else {
    if (!envKey && !fileKey) { fileKey = crypto.randomBytes(32); await fsp.writeFile(keyFile, fileKey.toString("base64") + "\n", { mode: 0o600 }); }
    master = envKey || fileKey;
    store = { v: 1, check: "", keys: {} };
  }

  // the keys, unlocked in memory
  const keys = new Map();
  for (const [id, w] of Object.entries(store.keys || {})) keys.set(id, open(master, Buffer.from(w, "base64"), "key:" + id));
  const saveKeys = () => {
    const out = { v: 1, check: seal(master, Buffer.from(CHECK), "check").toString("base64"), keys: {} };
    for (const [id, k] of keys) out.keys[id] = seal(master, k, "key:" + id).toString("base64");
    const tmp = keysFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 }); fs.renameSync(tmp, keysFile);
  };
  // Moving from the key file to JCAM_SECRET_KEY: lock the keys again with the new master key.
  if (envKey && master !== envKey) { master = envKey; saveKeys(); await fsp.rm(keyFile, { force: true }); log("Encryption keys are now locked with JCAM_SECRET_KEY; secret.key has been removed."); }
  else if (!store.check) saveKeys();
  if (envKey && fileKey && master === envKey && fs.existsSync(keyFile)) await fsp.rm(keyFile, { force: true });
  const usingEnv = master === envKey;
  if (!usingEnv) log("Encryption: the master key is in secret.key inside the data folder. Set JCAM_SECRET_KEY to keep it apart from the data (see README).");

  const keyFor = (owner, make = true) => {
    let k = keys.get(owner);
    if (!k && make) { k = crypto.randomBytes(32); keys.set(owner, k); saveKeys(); }
    return k || null;
  };
  const ownerOfPath = p => { const s = p.split("/"); return s[0] === "data" && s[1] === "users" && s[2] ? s[2] : SHARED; };

  // Encrypted values are cached per document object, so saving the store doesn't re-encrypt unchanged ones
// (and unchanged documents keep the same bytes, so snapshots only differ when something changed).
  const cache = new WeakMap();
  const sealDoc = (p, obj) => {
    if (obj && typeof obj.$enc === "string") return obj; // one we couldn't open: kept as it is
    const json = JSON.stringify(obj), hit = cache.get(obj);
    if (hit && hit.p === p && hit.json === json) return hit.v;
    const v = { $enc: seal(keyFor(ownerOfPath(p)), Buffer.from(json), "doc:" + p).toString("base64") };
    cache.set(obj, { p, json, v }); return v;
  };
  // returns the document, or the locked value unchanged when it can't be opened (key gone, other server)
  const openDoc = (p, v) => {
    if (!v || typeof v.$enc !== "string") return v;
    const k = keyFor(ownerOfPath(p), false); if (!k) return v;
    try { const json = open(k, Buffer.from(v.$enc, "base64"), "doc:" + p).toString(), obj = JSON.parse(json); cache.set(obj, { p, json, v }); return obj; } catch { return v; }
  };
  const locked = v => !!v && typeof v.$enc === "string";
  const sealAll = docs => { const out = {}; for (const [p, v] of Object.entries(docs)) out[p] = sealDoc(p, v); return out; };
  const openAll = docs => { const out = {}; for (const [p, v] of Object.entries(docs || {})) out[p] = openDoc(p, v); return out; };

  const isSealed = buf => buf.length >= 32 && buf.subarray(0, 4).equals(MAGIC);
  const sealBlob = (owner, id, buf) => Buffer.concat([MAGIC, seal(keyFor(owner || SHARED), buf, "blob:" + id)]);
  const openBlob = (owner, id, buf) => {
    if (!isSealed(buf)) return buf;
    const k = keyFor(owner || SHARED, false); if (!k) throw new Error("locked");
    return open(k, buf.subarray(4), "blob:" + id);
  };
  // A stored file as a stream, decrypted as it's sent, so big files aren't held in memory.
  // The file is checked in a first pass, so a tampered file is refused before anything is sent.
  const blobReader = async (owner, id, file) => {
    const fh = await fsp.open(file);
    let head, size;
    try { head = Buffer.alloc(32); const { bytesRead } = await fh.read(head, 0, 32, 0); size = (await fh.stat()).size; head = head.subarray(0, bytesRead); }
    finally { await fh.close(); }
    if (!isSealed(head)) return { size, streams: () => [fs.createReadStream(file)] };
    const k = keyFor(owner || SHARED, false); if (!k) throw new Error("locked");
    const streams = () => {
      const d = crypto.createDecipheriv("aes-256-gcm", k, head.subarray(4, 16));
      d.setAAD(Buffer.from("blob:" + id)); d.setAuthTag(head.subarray(16, 32));
      return [fs.createReadStream(file, { start: 32 }), d];
    };
    await pipeline(...streams(), new Writable({ write(_c, _e, cb) { cb(); } })); // throws if the file was changed
    return { size: size - 32, streams };
  };
  const sealText = (owner, id, s) => "enc:" + seal(keyFor(owner || SHARED), Buffer.from(String(s || "")), "name:" + id).toString("base64");
  const openText = (owner, id, s) => {
    if (typeof s !== "string" || !s.startsWith("enc:")) return s || "";
    const k = keyFor(owner || SHARED, false); if (!k) return "";
    try { return open(k, Buffer.from(s.slice(4), "base64"), "name:" + id).toString(); } catch { return ""; }
  };
  const forget = owner => { if (owner !== SHARED && keys.delete(owner)) saveKeys(); };

  return { usingEnv, sealDoc, openDoc, locked, sealAll, openAll, isSealed, sealBlob, openBlob, blobReader, sealText, openText, forget, ownerOfPath };
}

// Two-step sign-in codes: the standard 6-digit time-based kind (TOTP, RFC 6238) that authenticator apps make,
// and one-time backup codes. accounts.js decides when they are asked for and where they are kept.
import crypto from "node:crypto";

const A32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP = 30 * 1000;

const base32 = buf => {
  let bits = 0, v = 0, out = "";
  for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += A32[(v >>> (bits - 5)) & 31]; bits -= 5; } v &= (1 << bits) - 1; }
  return bits ? out + A32[(v << (5 - bits)) & 31] : out;
};
const unbase32 = s => {
  let bits = 0, v = 0; const out = [];
  for (const c of s) { v = (v << 5) | A32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } v &= (1 << bits) - 1; }
  return Buffer.from(out);
};

export const newSecret = () => base32(crypto.randomBytes(20));
export const codeAt = (secret, counter) => {
  const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", unbase32(secret)).update(n).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, "0");
};
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const isCode = s => /^\d{6}$/.test(s);
// The step the code belongs to, or 0. One step either side is allowed for slow typing and clocks that differ a little.
// Steps up to `last` are refused, so a code that was already used can't be used again.
export const matchCode = (secret, code, last = 0, now = Date.now(), reach = 1) => {
  const c = Math.floor(now / STEP); let hit = 0;
  for (let i = -reach; i <= reach; i++) if (same(codeAt(secret, c + i), code) && c + i > last && !hit) hit = c + i;
  return hit;
};
// While setting up: how many minutes apart the phone's clock and this server's are, if that is why a code fails.
export const clockGap = (secret, code, now = Date.now()) => {
  const at = matchCode(secret, code, 0, now, 130); // a little over an hour either way
  return at ? Math.round((at - Math.floor(now / STEP)) / 2) : 0;
};

const B = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0 or 1
export const cleanBackup = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const hashBackup = s => crypto.createHash("sha256").update("backup:" + cleanBackup(s)).digest("hex");
export const newBackupCodes = () => Array.from({ length: 10 }, () => [...crypto.randomBytes(10)].map(x => B[x % 32]).join("").replace(/^(.{5})/, "$1-"));

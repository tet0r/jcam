// User accounts for the self-hosted server: sign-in sessions, signup with email verification,
// password resets, and an admin's user list. Accounts live in their own file (users.json), never in
// the document store, so they are not in backups, exports or the page's data API.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { newSecret, matchCode, clockGap, isCode, newBackupCodes, hashBackup, cleanBackup } from "./twofactor.js";

const DAY = 24 * 3600 * 1000;
const SESSION_MS = 30 * DAY;
const DEVICE_MS = 30 * DAY;        // "trust this device"
const TICKET_MS = 10 * 60 * 1000;  // between the password and the code
const TOKEN_MS = { verify: 2 * DAY, reset: 3600 * 1000 };
const EMAIL = /^[^\s@<>()",;:\\]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const hashOf = t => crypto.createHash("sha256").update(String(t)).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");
const scrypt = (pw, salt) => new Promise((ok, bad) => crypto.scrypt(String(pw).normalize("NFKC"), salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? bad(e) : ok(k)));
const cleanEmail = e => String(e || "").trim().toLowerCase();
const cleanText = (s, n) => String(s || "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, n);
// Where the Contact us button sends messages.
const CONTACT_EMAIL = process.env.JCAM_CONTACT_EMAIL || "stewardhelper@gmail.com";
export const passwordProblem = pw => typeof pw !== "string" || pw.length < 10 ? "Use at least 10 characters." : pw.length > 200 ? "That password is too long." : "";
// A display name or email is put in plain-text emails and shown with textContent; this keeps them on one line.
const oneLine = s => String(s || "").replace(/[\r\n]+/g, " ");

export async function openAccounts({ dataDir, settings, saveSettings, log, onUserRemoved, vault }) {
  const file = path.join(dataDir, "users.json");
  let store = { users: {}, sessions: {}, tokens: {}, devices: {} };
  try { const s = JSON.parse(await fs.readFile(file, "utf8")); if (s && typeof s === "object") store = { users: s.users || {}, sessions: s.sessions || {}, tokens: s.tokens || {}, devices: s.devices || {} }; } catch { }
  let saveT = null;
  let writing = Promise.resolve(); // writes take turns, so two at once can't damage the file
  const write = () => writing = writing.catch(() => { }).then(async () => { const tmp = file + ".tmp"; await fs.writeFile(tmp, JSON.stringify(store), { mode: 0o600 }); await fs.rename(tmp, file); });
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => write().catch(e => log("saving accounts failed", e.message)), 100); };
  const saveNow = async () => { clearTimeout(saveT); await write(); };

  const users = () => Object.values(store.users);
  const byEmail = e => users().find(u => u.email === cleanEmail(e)) || null;
  const admins = () => users().filter(u => u.role === "admin" && !u.disabled);
  const pub = u => u && { id: u.id, email: u.email, name: u.name || "", role: u.role, verified: !!u.verified, disabled: !!u.disabled, created: u.created, lastSeen: u.lastSeen || 0, guideSeen: !!u.guideSeen, twofactor: !!u.tfa };

  // Until the first account exists, creating it needs this code from the server log, so whoever
  // reaches a fresh server first can't make themselves its admin.
  let setupCode = "";
  const needSetup = () => users().length === 0;
  const announceSetup = () => {
    if (!needSetup()) { setupCode = ""; return; }
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", b = crypto.randomBytes(8);
    setupCode = [...b].map(x => A[x % A.length]).join("").replace(/^(.{4})/, "$1-");
    log(`First-time setup: open the app and create the admin account with setup code ${setupCode}`);
  };

  // ---- sessions ----
  const tickets = new Map();  // password accepted, code still to come
  const starting = new Map(); // two-step sign-in being set up: the secret isn't saved until a code from it works
  const sweep = () => {
    const now = Date.now(); let dirty = false;
    for (const [k, s] of Object.entries(store.sessions)) if (s.exp < now || !store.users[s.uid]) { delete store.sessions[k]; dirty = true; }
    for (const [k, t] of Object.entries(store.tokens)) if (t.exp < now || !store.users[t.uid]) { delete store.tokens[k]; dirty = true; }
    for (const [k, d] of Object.entries(store.devices)) if (d.exp < now || !store.users[d.uid]) { delete store.devices[k]; dirty = true; }
    for (const [k, t] of tickets) if (t.exp < now) tickets.delete(k);
    for (const [k, t] of starting) if (t.exp < now) starting.delete(k);
    if (dirty) persist();
  };
  sweep(); setInterval(sweep, 3600 * 1000).unref();
  const startSession = uid => { const t = newToken(); store.sessions[hashOf(t)] = { uid, exp: Date.now() + SESSION_MS, created: Date.now() }; persist(); return t; };
  const endSessions = (uid, keep) => { for (const [k, s] of Object.entries(store.sessions)) if (s.uid === uid && k !== keep) delete store.sessions[k]; persist(); };
  const userFor = raw => {
    if (!raw) return null;
    const k = hashOf(raw), s = store.sessions[k];
    if (!s || s.exp < Date.now()) return null;
    const u = store.users[s.uid];
    if (!u || u.disabled) return null;
    const now = Date.now();
    if (now - (u.lastSeen || 0) > 3600 * 1000 || s.exp - now < SESSION_MS - DAY) { u.lastSeen = now; s.exp = now + SESSION_MS; persist(); } // sliding expiry, written at most hourly/daily
    return u;
  };

  // Whether a session still works, without counting as a visit (so an idle open page doesn't keep it alive).
  const live = raw => { const s = raw && store.sessions[hashOf(raw)], u = s && s.exp > Date.now() && store.users[s.uid]; return !!u && !u.disabled; };

  // ---- two-step sign-in ----
  // u.tfa = { at, s, last }: s holds the authenticator secret and the hashed backup codes, encrypted with the person's
  // own key; last is the newest code used. If s can't be opened, no code works (an admin can turn it off): never skipped.
  const tfaOpen = u => { try { const o = JSON.parse(vault.openText(u.id, "2fa:" + u.id, u.tfa.s)); return o && typeof o.secret === "string" && Array.isArray(o.codes) ? o : null; } catch { return null; } };
  const tfaSave = (u, o) => { u.tfa.s = vault.sealText(u.id, "2fa:" + u.id, JSON.stringify(o)); };
  const dropDevices = uid => { for (const [k, d] of Object.entries(store.devices)) if (d.uid === uid) delete store.devices[k]; persist(); };
  const trusted = (u, dev) => { const d = dev && store.devices[hashOf(dev)]; return !!d && d.uid === u.id && d.exp > Date.now(); };
  const tfaOff = (u, how) => {
    delete u.tfa; dropDevices(u.id); log(`two-step sign-in turned off for ${u.email} ${how}`);
    if (mailReady()) later(() => mail.notice(u, "Two-step sign-in was turned off", `Two-step sign-in was turned off for your Steward Helper account ${how}. You now sign in with only your password.`));
  };
  // Wrong codes: 10 in 15 minutes or 30 in a day stop authenticator codes for that account. Backup codes are far too
  // long to guess and keep working, so someone who knows the password can't use this to shut the owner out.
  const misses = new Map();
  const missed = uid => { const now = Date.now(), m = (misses.get(uid) || []).filter(t => now - t < DAY); misses.set(uid, m); return m; };
  const codeBlocked = uid => { const m = missed(uid); return m.length >= 30 || m.filter(t => Date.now() - t < 15 * 60 * 1000).length >= 10; };
  // Returns "" when the code is right (and uses it up), or what's wrong with it.
  const useCode = (u, raw) => {
    const code = String(raw || "").slice(0, 40).replace(/\s/g, ""), o = tfaOpen(u);
    if (!o) return "Codes can't be checked for this account right now. Ask an admin to turn off two-step sign-in for you.";
    if (isCode(code)) {
      if (codeBlocked(u.id)) return "Too many wrong codes. Wait a while, or use a backup code.";
      const at = matchCode(o.secret, code, u.tfa.last);
      if (at) { u.tfa.last = at; persist(); return ""; }
      missed(u.id).push(Date.now());
      return matchCode(o.secret, code) ? "That code was already used. Wait for the next one." : "That code isn't right. Use the newest one in your app.";
    }
    const i = cleanBackup(code).length === 10 ? o.codes.indexOf(hashBackup(code)) : -1;
    if (i < 0) return "That code isn't right. Use the 6 digits from your app, or a backup code you haven't used.";
    o.codes.splice(i, 1); tfaSave(u, o); persist();
    if (mailReady()) later(() => mail.notice(u, "A backup code was used", `A backup code was just used for your Steward Helper account. You have ${o.codes.length} left. You can make new ones under Settings, Your account.`));
    return "";
  };
  // Every way of signing in to an existing account ends here: a session, or a request for the code.
  const signIn = (u, dev) => {
    if (u.tfa && !trusted(u, dev)) {
      const t = newToken(); tickets.set(hashOf(t), { uid: u.id, pw: u.hash, exp: Date.now() + TICKET_MS });
      return [200, { ok: true, twofactor: true, ticket: t }];
    }
    u.lastSeen = Date.now();
    return [200, { ok: true, user: pub(u) }, startSession(u.id)];
  };

  // ---- one-time email links ----
  const issue = (uid, kind) => {
    for (const [k, t] of Object.entries(store.tokens)) if (t.uid === uid && t.kind === kind) delete store.tokens[k]; // only the newest link works
    const t = newToken(); store.tokens[hashOf(t)] = { uid, kind, exp: Date.now() + TOKEN_MS[kind] }; persist(); return t;
  };
  const redeem = (raw, kind) => {
    const k = hashOf(raw || ""), t = store.tokens[k];
    if (!t || t.kind !== kind || t.exp < Date.now() || !store.users[t.uid]) return null;
    delete store.tokens[k]; persist();
    return store.users[t.uid];
  };

  // ---- email ----
  const smtp = () => settings.smtp || {};
  const mailReady = () => !!(smtp().host && smtp().from && settings.siteUrl);
  const transport = () => nodemailer.createTransport({
    host: smtp().host, port: +smtp().port || (smtp().secure ? 465 : 587), secure: !!smtp().secure,
    auth: smtp().user ? { user: smtp().user, pass: smtp().pass || "" } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
  });
  const send = async (to, subject, text, replyTo) => {
    if (!mailReady()) throw Object.assign(new Error("Email isn't set up on this server."), { status: 503 });
    await transport().sendMail({ from: smtp().from, to, subject, text, ...(replyTo ? { replyTo } : {}) });
  };
  const link = (kind, t) => `${settings.siteUrl.replace(/\/+$/, "")}/#${kind}=${t}`;
  const hello = u => `Hello${u.name ? " " + oneLine(u.name) : ""},\n\n`;
  const mail = {
    verify: (u, t) => send(u.email, "Confirm your email for Steward Helper", `${hello(u)}Confirm your email address to finish setting up your Steward Helper account:\n\n${link("verify", t)}\n\nThe link works once and expires in 2 days. If you didn't sign up, you can ignore this email.\n`),
    reset: (u, t) => send(u.email, "Reset your Steward Helper password", `${hello(u)}Someone (hopefully you) asked to reset the password for your Steward Helper account. Choose a new password here:\n\n${link("reset", t)}\n\nThe link works once and expires in 1 hour. If you didn't ask for this, you can ignore this email; your password hasn't changed.\n`),
    notice: (u, subject, text) => send(u.email, subject, `${hello(u)}${text}\n\nIf this wasn't you, change your password and tell your admin.\n`),
    exists: u => send(u.email, "You already have a Steward Helper account", `${hello(u)}Someone tried to sign up for Steward Helper with this email address, but it already has an account. If you've forgotten your password, reset it here:\n\n${settings.siteUrl.replace(/\/+$/, "")}/#forgot\n\nIf this wasn't you, you can ignore this email.\n`),
  };
  // Mail goes out after the reply, so how long the reply takes doesn't tell anyone whether an address has an account.
  const later = p => { Promise.resolve().then(p).catch(e => log("email failed:", e.message)); };

  const create = async ({ email, name, password, role = "member", verified = false, id }) => {
    const salt = crypto.randomBytes(16);
    const u = { id: id || crypto.randomBytes(8).toString("hex"), email: cleanEmail(email), name: cleanText(name, 80), salt: salt.toString("base64"), hash: (await scrypt(password, salt)).toString("base64"), role, verified, disabled: false, created: Date.now() };
    store.users[u.id] = u; persist(); return u;
  };
  const setPassword = async (u, pw) => { const salt = crypto.randomBytes(16); u.salt = salt.toString("base64"); u.hash = (await scrypt(pw, salt)).toString("base64"); persist(); };
  const dummySalt = crypto.randomBytes(16);
  const checkPassword = async (u, pw) => {
    const got = await scrypt(pw, u ? Buffer.from(u.salt, "base64") : dummySalt); // same work whether or not the account exists
    return !!u && crypto.timingSafeEqual(got, Buffer.from(u.hash, "base64"));
  };

  return {
    needSetup, announceSetup, userFor, live, pub, mailReady,
    // Deadline reminders (see reminders.js): who can get one, and the email itself. It carries no grievance details.
    reminderIds: () => users().filter(u => u.verified && !u.disabled).map(u => u.id),
    async remind(id, dates) {
      const u = store.users[id]; if (!u || !u.verified || u.disabled) return false;
      const base = settings.siteUrl.replace(/\/+$/, ""), n = dates.length;
      await send(u.email, n === 1 ? "A grievance deadline is coming up" : `${n} grievance deadlines are coming up`,
        `${hello(u)}${n === 1 ? "One of your grievances has a deadline" : `${n} of your grievance deadlines are`} coming up:\n\n${dates.map(d => "- " + d).join("\n")}\n\nOpen Steward Helper to see which:\n\n${base}/#grievances\n\nYou get these because you turned on deadline reminders on the Grievances tab. Turn them off there.\n`);
      return true;
    },
    signupsOpen: () => !!settings.signups && mailReady(),
    cookieName: "jcam_s",

    // Each handler returns [status, body] and, when it signs someone in, a session token to set.
    async setup({ code, email, name, password }, origin) {
      if (!needSetup()) return [409, { code: "exists", message: "This server already has an admin account." }];
      if (!setupCode || typeof code !== "string" || !crypto.timingSafeEqual(Buffer.from(hashOf(code.trim().toUpperCase())), Buffer.from(hashOf(setupCode)))) return [403, { code: "bad_code", message: "That setup code isn't right. It's in the server's log." }];
      if (!EMAIL.test(cleanEmail(email))) return [400, { code: "invalid_argument", message: "Enter a valid email address." }];
      const bad = passwordProblem(password); if (bad) return [400, { code: "invalid_argument", message: bad }];
      // The first admin takes over the data kept so far for the single local user (grievances, saved passages).
      const u = await create({ email, name, password, role: "admin", verified: true, id: "local" });
      setupCode = "";
      if (!settings.siteUrl && origin) { settings.siteUrl = origin; await saveSettings(); }
      await saveNow();
      log(`admin account created for ${u.email}`);
      return [200, { ok: true, user: pub(u) }, startSession(u.id)];
    },
    async login({ email, password }, dev) {
      const u = byEmail(email);
      const ok = await checkPassword(u, typeof password === "string" ? password.slice(0, 400) : "");
      if (!ok) return [401, { code: "bad_login", message: "That email and password don't match." }];
      if (u.disabled) return [403, { code: "disabled", message: "This account has been turned off. Ask an admin." }];
      if (!u.verified) return [403, { code: "unverified", message: "Confirm your email first. We can send the link again." }];
      if (u.tfa) { // asked for with twofactor-off.js, by someone who can write to the data folder
        const note = path.join(dataDir, "twofactor-off.txt"), who = await fs.readFile(note, "utf8").catch(() => "");
        if (cleanEmail(who) === u.email && u.tfa) { await fs.rm(note, { force: true }); tfaOff(u, "from the server's command line"); await saveNow(); }
      }
      return signIn(u, dev);
    },
    // The second step. Returns a token for "trust this device" as a fourth item when it's asked for.
    code({ ticket, code, trust }) {
      const k = hashOf(ticket || ""), t = tickets.get(k), u = t && store.users[t.uid];
      if (!t || t.exp < Date.now() || !u || u.disabled || !u.tfa || t.pw !== u.hash) { tickets.delete(k); return [401, { code: "expired", message: "That took too long. Sign in again." }]; }
      const bad = useCode(u, code); if (bad) return [403, { code: "bad_code", message: bad }];
      tickets.delete(k); u.lastSeen = Date.now();
      let dev; if (trust === true) { dev = newToken(); store.devices[hashOf(dev)] = { uid: u.id, exp: Date.now() + DEVICE_MS }; }
      return [200, { ok: true, user: pub(u) }, startSession(u.id), dev];
    },
    async twofactor(u, raw, what, { password, code }) {
      if (what === "status") { const o = u.tfa && tfaOpen(u); return [200, { on: !!u.tfa, since: u.tfa ? u.tfa.at : 0, codes: o ? o.codes.length : 0, devices: Object.values(store.devices).filter(d => d.uid === u.id && d.exp > Date.now()).length }]; }
      if (what === "forget") { dropDevices(u.id); return [200, { ok: true }]; }
      if (what === "on") { // the first code proves the app was set up right
        const s = starting.get(u.id);
        if (u.tfa || !s || s.exp < Date.now()) return [409, { code: "expired", message: "Start again: that took too long." }];
        const c = String(code || "").replace(/\s/g, ""), at = isCode(c) ? matchCode(s.secret, c) : 0;
        if (!at) {
          if (++s.tries > 20) { starting.delete(u.id); return [409, { code: "expired", message: "Too many wrong codes. Start again." }]; }
          const gap = isCode(c) ? Math.abs(clockGap(s.secret, c)) : 0;
          return [403, { code: "bad_code", message: gap ? `Your phone's clock and this server's are about ${gap} minute${gap === 1 ? "" : "s"} apart. Set your phone's time automatically, or ask an admin to check the server's clock.` : "That code isn't right. Enter the 6 digits your app shows now." }];
        }
        starting.delete(u.id);
        const codes = newBackupCodes();
        u.tfa = { at: Date.now(), s: "", last: at }; tfaSave(u, { secret: s.secret, codes: codes.map(hashBackup) });
        dropDevices(u.id); endSessions(u.id, hashOf(raw)); await saveNow(); // other devices sign in again, with a code
        if (mailReady()) later(() => mail.notice(u, "Two-step sign-in is on", "Two-step sign-in was turned on for your Steward Helper account. Signing in now needs your password and a code."));
        return [200, { ok: true, codes }];
      }
      if (!["start", "off", "codes"].includes(what)) return [404, { code: "not_found" }];
      if (!(await checkPassword(u, typeof password === "string" ? password.slice(0, 400) : ""))) return [403, { code: "bad_login", message: "Your password isn't right." }];
      if (what === "start") {
        if (u.tfa) return [409, { code: "exists", message: "Two-step sign-in is already on." }];
        const secret = newSecret(); starting.set(u.id, { secret, exp: Date.now() + 30 * 60 * 1000, tries: 0 });
        return [200, { ok: true, secret, uri: `otpauth://totp/${encodeURIComponent("Steward Helper:" + u.email)}?secret=${secret}&issuer=${encodeURIComponent("Steward Helper")}` }];
      }
      if (!u.tfa) return [409, { code: "off", message: "Two-step sign-in is already off." }];
      const bad = useCode(u, code); if (bad) return [403, { code: "bad_code", message: bad }];
      if (what === "off") { tfaOff(u, "in Settings"); await saveNow(); return [200, { ok: true }]; }
      const o = tfaOpen(u), codes = newBackupCodes(); o.codes = codes.map(hashBackup); tfaSave(u, o); await saveNow();
      return [200, { ok: true, codes }];
    },
    logout(raw) { if (raw) { delete store.sessions[hashOf(raw)]; persist(); } return [200, { ok: true }]; },
    async signup({ email, name, password }) {
      if (!settings.signups || !mailReady()) return [403, { code: "closed", message: "Signups are turned off on this server." }];
      const e = cleanEmail(email);
      if (!EMAIL.test(e) || e.length > 254) return [400, { code: "invalid_argument", message: "Enter a valid email address." }];
      const bad = passwordProblem(password); if (bad) return [400, { code: "invalid_argument", message: bad }];
      const u = byEmail(e);
      if (u) { // the same answer either way, so signup can't be used to find out who has an account
        if (!u.disabled) later(() => u.verified ? mail.exists(u) : mail.verify(u, issue(u.id, "verify")));
        await checkPassword(null, "x");
        return [200, { ok: true, check: true }];
      }
      const nu = await create({ email: e, name, password });
      later(() => mail.verify(nu, issue(nu.id, "verify")));
      log(`signup: ${nu.email}`);
      return [200, { ok: true, check: true }];
    },
    resend({ email }) {
      const u = byEmail(email);
      if (u && !u.verified && !u.disabled && mailReady()) later(() => mail.verify(u, issue(u.id, "verify")));
      return [200, { ok: true }];
    },
    verify({ token }, dev) {
      const u = redeem(token, "verify");
      if (!u) return [400, { code: "expired", message: "That link has expired or was already used. Sign in, or ask for a new link." }];
      if (u.disabled) return [403, { code: "disabled", message: "This account has been turned off. Ask an admin." }];
      u.verified = true; persist();
      return signIn(u, dev);
    },
    forgot({ email }) {
      const u = byEmail(email);
      if (u && !u.disabled && mailReady()) later(() => mail.reset(u, issue(u.id, "reset")));
      return [200, { ok: true, mail: mailReady() }];
    },
    async reset({ token, password }) {
      const bad = passwordProblem(password); if (bad) return [400, { code: "invalid_argument", message: bad }];
      const u = redeem(token, "reset");
      if (!u) return [400, { code: "expired", message: "That link has expired or was already used. Ask for a new one." }];
      if (u.disabled) return [403, { code: "disabled", message: "This account has been turned off. Ask an admin." }];
      await setPassword(u, password); u.verified = true; // the link proves the address
      endSessions(u.id); dropDevices(u.id);
      return signIn(u); // a reset email alone doesn't get past two-step sign-in
    },
    async changePassword(u, raw, { current, password }) {
      if (!(await checkPassword(u, typeof current === "string" ? current.slice(0, 400) : ""))) return [403, { code: "bad_login", message: "Your current password isn't right." }];
      const bad = passwordProblem(password); if (bad) return [400, { code: "invalid_argument", message: bad }];
      await setPassword(u, password); endSessions(u.id, hashOf(raw)); dropDevices(u.id); // signs out every other device
      return [200, { ok: true }];
    },
    profile(u, { name, guideSeen }) { // their name, and whether they've seen the Help guide that opens at first sign-in
      if (name !== undefined) u.name = cleanText(name, 80);
      if (guideSeen === true) u.guideSeen = true;
      persist(); return [200, { ok: true, user: pub(u) }];
    },

    // ---- admin ----
    list() { return [200, users().sort((a, b) => a.created - b.created).map(pub)]; },
    async add({ email, name, password, role }) {
      const e = cleanEmail(email);
      if (!EMAIL.test(e) || e.length > 254) return [400, { code: "invalid_argument", message: "Enter a valid email address." }];
      if (byEmail(e)) return [409, { code: "exists", message: "There's already an account with that email." }];
      const invite = !password;
      if (invite && !mailReady()) return [400, { code: "invalid_argument", message: "Set a password for them, or set up email first so they can choose their own." }];
      const bad = invite ? "" : passwordProblem(password); if (bad) return [400, { code: "invalid_argument", message: bad }];
      const u = await create({ email: e, name, password: invite ? newToken() : password, role: role === "admin" ? "admin" : "member", verified: true });
      if (invite) { try { await mail.reset(u, issue(u.id, "reset")); } catch (err) { return [200, { ok: true, user: pub(u), warning: "The account was made, but the email didn't send: " + err.message }]; } }
      return [200, { ok: true, user: pub(u), invited: invite }];
    },
    edit(me, id, { role, disabled, verified, name, twofactor }) {
      const u = store.users[id]; if (!u) return [404, { code: "not_found" }];
      const losingAdmin = u.role === "admin" && !u.disabled && ((role !== undefined && role !== "admin") || disabled === true);
      if (losingAdmin && admins().length <= 1) return [409, { code: "last_admin", message: "There has to be at least one admin." }];
      if (u.id === me.id && disabled === true) return [409, { code: "self", message: "You can't turn off your own account." }];
      if (twofactor === false && u.id === me.id) return [409, { code: "self", message: "Turn off your own two-step sign-in under My settings." }];
      if (twofactor === false && u.tfa) tfaOff(u, "by an admin");
      if (role !== undefined) u.role = role === "admin" ? "admin" : "member";
      if (verified !== undefined) u.verified = !!verified;
      if (name !== undefined) u.name = cleanText(name, 80);
      if (disabled !== undefined) { u.disabled = !!disabled; if (u.disabled) { endSessions(u.id); dropDevices(u.id); } }
      persist(); return [200, { ok: true, user: pub(u) }];
    },
    async remove(me, id) {
      const u = store.users[id]; if (!u) return [404, { code: "not_found" }];
      if (u.id === me.id) return [409, { code: "self", message: "You can't delete your own account." }];
      if (u.role === "admin" && !u.disabled && admins().length <= 1) return [409, { code: "last_admin", message: "There has to be at least one admin." }];
      delete store.users[id]; endSessions(id); sweep(); await saveNow();
      await onUserRemoved(id);
      return [200, { ok: true }];
    },
    async sendReset(id) {
      const u = store.users[id]; if (!u) return [404, { code: "not_found" }];
      try { await mail.reset(u, issue(u.id, "reset")); } catch (err) { return [502, { code: "unavailable", message: "The email didn't send: " + err.message }]; }
      return [200, { ok: true }];
    },
    config() {
      const s = smtp();
      return [200, { signups: !!settings.signups, siteUrl: settings.siteUrl || "", mailReady: mailReady(), smtp: { host: s.host || "", port: s.port || "", secure: !!s.secure, user: s.user || "", from: s.from || "", passSaved: !!s.pass } }];
    },
    async setConfig(b) {
      if (b.siteUrl !== undefined) {
        let u = String(b.siteUrl || "").trim();
        if (u) { try { const x = new URL(u); if (!/^https?:$/.test(x.protocol) || x.username || x.password) throw 0; u = x.origin + x.pathname.replace(/\/+$/, ""); } catch { return [400, { code: "invalid_argument", message: "The site address should look like https://jcam.example.org" }]; } }
        settings.siteUrl = u || undefined;
      }
      if (b.signups !== undefined) settings.signups = !!b.signups;
      if (b.smtp && typeof b.smtp === "object") {
        const cur = smtp(), s = b.smtp;
        const port = s.port === "" || s.port == null ? "" : +s.port;
        if (port !== "" && !(Number.isInteger(port) && port > 0 && port < 65536)) return [400, { code: "invalid_argument", message: "The SMTP port should be a number like 587." }];
        const host = cleanText(s.host, 253);
        if (host && !/^[a-z0-9.-]+$/i.test(host)) return [400, { code: "invalid_argument", message: "The SMTP server should be a host name like smtp.gmail.com." }];
        const from = cleanText(s.from, 254).replace(/[\r\n]/g, "");
        settings.smtp = { host, port, secure: !!s.secure, user: cleanText(s.user, 254), from, pass: typeof s.pass === "string" && s.pass ? s.pass.slice(0, 400) : (s.clearPass ? "" : cur.pass || "") };
      }
      await saveSettings();
      return this.config();
    },
    // A message from the Contact us button, to the app's makers. Replies go straight to the sender.
    async contact(me, { topic, message }, version) {
      if (!mailReady()) return [503, { code: "no_mail", message: "Email isn't set up on this server." }];
      const t = ["Question", "Problem", "Idea", "Other"].includes(topic) ? topic : "Other";
      const text = String(message || "").replace(/\r\n?/g, "\n").trim();
      if (text.length < 2) return [400, { code: "invalid_argument", message: "Write a message first." }];
      if (text.length > 5000) return [400, { code: "invalid_argument", message: "That message is too long (5,000 characters at most)." }];
      const who = me.name ? `${oneLine(me.name)} <${me.email}>` : me.email;
      try {
        await send(CONTACT_EMAIL, `Steward Helper ${t.toLowerCase()} from ${oneLine(me.name || me.email)}`,
          `${t} from ${who}\nServer: ${settings.siteUrl || "(no site address set)"} · Steward Helper ${version}\n\n${text}\n`, me.email);
      } catch (err) { log("Contact us message didn't send: " + err.message); return [502, { code: "unavailable", message: "The message didn't send. Please try again later." }]; }
      return [200, { ok: true }];
    },
    async testEmail(me) {
      try { await send(me.email, "Steward Helper test email", `${hello(me)}Email from your Steward Helper server works.\n`); }
      catch (err) { return [502, { code: "unavailable", message: err.message }]; }
      return [200, { ok: true }];
    },
  };
}

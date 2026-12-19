// User accounts for the self-hosted server: sign-in sessions, signup with email verification,
// password resets, and an admin's user list. Accounts live in their own file (users.json), never in
// the document store, so they are not in backups, exports or the page's data API.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import nodemailer from "nodemailer";

const DAY = 24 * 3600 * 1000;
const SESSION_MS = 30 * DAY;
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

export async function openAccounts({ dataDir, settings, saveSettings, log, onUserRemoved }) {
  const file = path.join(dataDir, "users.json");
  let store = { users: {}, sessions: {}, tokens: {} };
  try { const s = JSON.parse(await fs.readFile(file, "utf8")); if (s && typeof s === "object") store = { users: s.users || {}, sessions: s.sessions || {}, tokens: s.tokens || {} }; } catch { }
  let saveT = null;
  let writing = Promise.resolve(); // writes take turns, so two at once can't damage the file
  const write = () => writing = writing.catch(() => { }).then(async () => { const tmp = file + ".tmp"; await fs.writeFile(tmp, JSON.stringify(store), { mode: 0o600 }); await fs.rename(tmp, file); });
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => write().catch(e => log("saving accounts failed", e.message)), 100); };
  const saveNow = async () => { clearTimeout(saveT); await write(); };

  const users = () => Object.values(store.users);
  const byEmail = e => users().find(u => u.email === cleanEmail(e)) || null;
  const admins = () => users().filter(u => u.role === "admin" && !u.disabled);
  const pub = u => u && { id: u.id, email: u.email, name: u.name || "", role: u.role, verified: !!u.verified, disabled: !!u.disabled, created: u.created, lastSeen: u.lastSeen || 0, guideSeen: !!u.guideSeen };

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
  const sweep = () => {
    const now = Date.now(); let dirty = false;
    for (const [k, s] of Object.entries(store.sessions)) if (s.exp < now || !store.users[s.uid]) { delete store.sessions[k]; dirty = true; }
    for (const [k, t] of Object.entries(store.tokens)) if (t.exp < now || !store.users[t.uid]) { delete store.tokens[k]; dirty = true; }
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
    needSetup, announceSetup, userFor, pub, mailReady,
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
    async login({ email, password }) {
      const u = byEmail(email);
      const ok = await checkPassword(u, typeof password === "string" ? password.slice(0, 400) : "");
      if (!ok) return [401, { code: "bad_login", message: "That email and password don't match." }];
      if (u.disabled) return [403, { code: "disabled", message: "This account has been turned off. Ask an admin." }];
      if (!u.verified) return [403, { code: "unverified", message: "Confirm your email first. We can send the link again." }];
      u.lastSeen = Date.now();
      return [200, { ok: true, user: pub(u) }, startSession(u.id)];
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
    verify({ token }) {
      const u = redeem(token, "verify");
      if (!u) return [400, { code: "expired", message: "That link has expired or was already used. Sign in, or ask for a new link." }];
      if (u.disabled) return [403, { code: "disabled", message: "This account has been turned off. Ask an admin." }];
      u.verified = true; persist();
      return [200, { ok: true, user: pub(u) }, startSession(u.id)];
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
      endSessions(u.id);
      return [200, { ok: true, user: pub(u) }, startSession(u.id)];
    },
    async changePassword(u, raw, { current, password }) {
      if (!(await checkPassword(u, typeof current === "string" ? current.slice(0, 400) : ""))) return [403, { code: "bad_login", message: "Your current password isn't right." }];
      const bad = passwordProblem(password); if (bad) return [400, { code: "invalid_argument", message: bad }];
      await setPassword(u, password); endSessions(u.id, hashOf(raw)); // signs out every other device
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
    edit(me, id, { role, disabled, verified, name }) {
      const u = store.users[id]; if (!u) return [404, { code: "not_found" }];
      const losingAdmin = u.role === "admin" && !u.disabled && ((role !== undefined && role !== "admin") || disabled === true);
      if (losingAdmin && admins().length <= 1) return [409, { code: "last_admin", message: "There has to be at least one admin." }];
      if (u.id === me.id && disabled === true) return [409, { code: "self", message: "You can't turn off your own account." }];
      if (role !== undefined) u.role = role === "admin" ? "admin" : "member";
      if (verified !== undefined) u.verified = !!verified;
      if (name !== undefined) u.name = cleanText(name, 80);
      if (disabled !== undefined) { u.disabled = !!disabled; if (u.disabled) endSessions(u.id); }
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

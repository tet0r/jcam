// Accounts on the self-hosted server: the sign-in screens (first-time setup, sign in, sign up,
// email confirmation, password reset) and the account and user-management parts of Settings.
import { shFetch } from "./selfhost.js";
import { qrSvg } from "./qr.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
async function call(url, body, method = "POST") {
  const r = await shFetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw { status: r.status, code: j.code || "", message: j.message || (r.status === 429 ? "Too many tries. Wait a few minutes." : "Something went wrong (HTTP " + r.status + ").") };
  return j;
}
const field = (label, name, type = "text", extra = "") => `<label>${label}<input type="${type}" name="${name}" ${extra}></label>`;
const PW_HINT = `<p class="small mute" style="margin:0">At least 10 characters. A few unrelated words make a good password.</p>`;

// ---------- sign-in screens ----------
// Links in emails open the app at #verify=… or #reset=…; #signin, #signup and #forgot open those screens.
export const hooks = { signOut: async () => true, signedOut() { } }; // app.js saves what's waiting (false: stay signed in), then clears this browser's copy
export function authLink() { return /^#(verify|reset)=|^#(signin|signup|forgot)$/.test(location.hash); }

export function authGate(health) {
  document.documentElement.classList.add("gated");
  const box = document.createElement("main"); box.className = "authgate"; box.id = "authgate";
  document.body.append(box);
  const done = () => { history.replaceState(null, "", location.pathname + location.search); location.reload(); };
  let screen = "signin", note = "", pendingEmail = "", ticket = "";
  // signed in, or the password was right and the code from the authenticator app comes next
  const next = r => { if (!r.twofactor) return done(); ticket = r.ticket; history.replaceState(null, "", location.pathname + location.search + "#signin"); go("code"); };
  const m = location.hash.match(/^#(verify|reset)=([A-Za-z0-9_-]{20,100})$/);
  const tok = m ? m[2] : "";
  if (health.setup) screen = "setup";
  else if (m) screen = m[1];
  else if (/^#(signup|forgot)$/.test(location.hash)) screen = location.hash.slice(1);
  if (screen === "signup" && !health.signups) screen = "signin";
  if (health.user && !m) { done(); return; }

  const show = () => {
    const back = `<p class="small"><a href="#signin" data-go="signin">Back to sign in</a></p>`;
    const notice = note ? `<p class="authnote" role="status">${note}</p>` : "";
    let h = "";
    if (screen === "setup") h = `<h1>Set up Steward Helper</h1><p class="mute">Create the admin account. The admin manages users and the shared content (LMOUs, forms, starters, the JCAM edition and settings). The grievances and saved passages already on this server become the admin's.</p>${notice}
      <form data-f="setup">${field("Setup code (printed in the server's log)", "code", "text", 'autocomplete="off" required autocapitalize="characters" spellcheck="false"')}${field("Your name", "name", "text", 'autocomplete="name"')}${field("Email", "email", "email", 'autocomplete="email" required')}${field("Password", "password", "password", 'autocomplete="new-password" required minlength="10"')}${field("Password again", "password2", "password", 'autocomplete="new-password" required')}${PW_HINT}<button class="btn pri">Create admin account</button></form>
      <p class="small mute">On Docker, run <code>docker compose logs jcam</code>, or open the container's Logs in Portainer.</p>`;
    else if (screen === "signin") h = `<h1>Sign in</h1>${notice}
      <form data-f="signin">${field("Email", "email", "email", `autocomplete="username" required value="${esc(pendingEmail)}"`)}${field("Password", "password", "password", 'autocomplete="current-password" required')}<button class="btn pri">Sign in</button></form>
      <p class="small"><a href="#forgot" data-go="forgot">Forgot your password?</a>${health.signups ? ` · <a href="#signup" data-go="signup">Create an account</a>` : ""}</p>`;
    else if (screen === "code") h = `<h1>Enter your code</h1><p class="mute">Open your authenticator app and enter the 6-digit code for Steward Helper.</p>${notice}
      <form data-f="code">${field("Code", "code", "text", 'autocomplete="one-time-code" inputmode="text" autocapitalize="characters" spellcheck="false" maxlength="20" required')}
        <label class="chk"><input type="checkbox" name="trust"><span>Trust this device for 30 days</span></label><button class="btn pri">Continue</button></form>
      <p class="small mute">No phone with you? Enter one of your backup codes instead. If you don't have those either, ask an admin to turn off two-step sign-in for you.</p>${back}`;
    else if (screen === "unverified") h = `<h1>Confirm your email</h1>${notice}<p>We sent a link to <b>${esc(pendingEmail)}</b>. Open it to finish setting up your account, then sign in.</p>
      <div class="row"><button class="btn" data-a="resend">Send the link again</button></div>${back}`;
    else if (screen === "signup") h = `<h1>Create an account</h1>${notice}
      <form data-f="signup">${field("Your name", "name", "text", 'autocomplete="name"')}${field("Email", "email", "email", 'autocomplete="email" required')}${field("Password", "password", "password", 'autocomplete="new-password" required minlength="10"')}${field("Password again", "password2", "password", 'autocomplete="new-password" required')}${PW_HINT}<button class="btn pri">Create account</button></form>${back}`;
    else if (screen === "checkmail") h = `<h1>Check your email</h1><p>We sent a link to <b>${esc(pendingEmail)}</b>. Open it to confirm your address and finish signing up. It may take a minute, and it may land in spam.</p>${back}`;
    else if (screen === "forgot") h = `<h1>Reset your password</h1>${notice}${health.mail ? `<p class="mute">Enter your email and we'll send a link to choose a new password.</p>
      <form data-f="forgot">${field("Email", "email", "email", 'autocomplete="email" required')}<button class="btn pri">Send reset link</button></form>` : `<p>This server can't send email yet, so ask an admin to reset your password for you.</p>`}${back}`;
    else if (screen === "sent") h = `<h1>Check your email</h1><p>If there's an account for <b>${esc(pendingEmail)}</b>, a link to reset its password is on its way. It works for one hour.</p>${back}`;
    else if (screen === "reset") h = `<h1>Choose a new password</h1>${notice}
      <form data-f="reset">${field("New password", "password", "password", 'autocomplete="new-password" required minlength="10"')}${field("New password again", "password2", "password", 'autocomplete="new-password" required')}${PW_HINT}<button class="btn pri">Save password</button></form><p class="small mute">This signs your account out on every other device.</p><p class="small"><a href="#forgot" data-go="forgot">Send me a new link</a> · <a href="#signin" data-go="signin">Sign in</a></p>`;
    else if (screen === "verify") h = `<h1>Confirming your email…</h1>${notice}${note ? back : ""}`;
    const tour = ["signin", "signup", "forgot"].includes(screen) ? `<p class="small authtour">New here? <a href="tour.html">Take a quick tour of the features</a></p>` : "";
    box.innerHTML = `<div class="authcard"><div class="authbrand"><img src="icon.svg" alt="">Steward Helper</div>${h}${tour}</div>`;
    const first = box.querySelector("input:not([value]), input[value='']") || box.querySelector("input");
    if (first) first.focus();
  };
  const go = s => { screen = s; note = ""; show(); };

  box.addEventListener("click", async e => {
    const g = e.target.closest("[data-go]");
    if (g) { e.preventDefault(); history.replaceState(null, "", "#" + g.dataset.go); go(g.dataset.go); return; }
    if (e.target.closest('[data-a="resend"]')) { try { await call("api/auth/resend", { email: pendingEmail }); note = "Sent. Check your inbox (and spam)."; } catch (err) { note = esc(err.message); } show(); }
  });
  box.addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target, v = Object.fromEntries(new FormData(f)), btn = f.querySelector("button");
    if (v.password2 !== undefined && v.password !== v.password2) { note = "The two passwords don't match."; show(); return; }
    btn.disabled = true;
    try {
      if (f.dataset.f === "setup") { await call("api/auth/setup", { code: v.code, name: v.name, email: v.email, password: v.password }); return done(); }
      if (f.dataset.f === "signin") {
        pendingEmail = v.email;
        try { return next(await call("api/auth/login", { email: v.email, password: v.password })); }
        catch (err) { if (err.code === "unverified") { screen = "unverified"; note = ""; show(); return; } throw err; }
      }
      if (f.dataset.f === "code") {
        try { await call("api/auth/code", { ticket, code: v.code, trust: !!v.trust }); return done(); }
        catch (err) { if (err.code === "expired") { screen = "signin"; note = esc(err.message); show(); return; } const t = !!v.trust; note = esc(err.message); show(); box.querySelector('[name="trust"]').checked = t; return; }
      }
      if (f.dataset.f === "signup") { pendingEmail = v.email; await call("api/auth/signup", { name: v.name, email: v.email, password: v.password }); go("checkmail"); return; }
      if (f.dataset.f === "forgot") { pendingEmail = v.email; await call("api/auth/forgot", { email: v.email }); go("sent"); return; }
      if (f.dataset.f === "reset") { return next(await call("api/auth/reset", { token: tok, password: v.password })); }
    } catch (err) { note = esc(err.message); show(); }
    finally { btn.disabled = false; }
  });

  show();
  if (screen === "verify") call("api/auth/verify", { token: tok }).then(next, err => { note = esc(err.message); show(); });
}

// ---------- Settings: your account, users, email and signups ----------
// part "me" is everyone's own account; "admin" is the Admin tab (the server refuses these calls from anyone else).
export function renderAccount(box, health, toast, part = "me") {
  const me = health.user, admin = me.role === "admin";
  if (part === "admin" && !admin) return;
  box.innerHTML = part === "me" ? `<h3>Your account</h3>
  <div class="card"><p class="small" style="margin-top:0">Signed in as <b>${esc(me.email)}</b>${admin ? " · admin" : ""}.</p>
    <form class="form" data-f="profile" style="margin-bottom:12px">${field("Name", "name", "text", `value="${esc(me.name)}" autocomplete="name"`)}<div style="align-self:end"><button class="btn">Save name</button></div></form>
    <details><summary class="small">Change password</summary><form class="form" data-f="password" style="margin-top:10px">${field("Current password", "current", "password", 'autocomplete="current-password" required')}${field("New password", "password", "password", 'autocomplete="new-password" required minlength="10"')}${field("New password again", "password2", "password", 'autocomplete="new-password" required')}<div style="align-self:end"><button class="btn">Change password</button></div></form><p class="small mute">Changing it signs you out on your other devices.</p></details>
    <div id="twostep"></div>
    <div class="row" style="margin-top:12px"><button class="btn" data-a="signout">Sign out</button></div></div>` : `<h3>Users</h3><div class="card"><div id="ulist" class="small mute">Loading…</div>
    <details style="margin-top:12px"><summary class="small">Add a user</summary><form class="form" data-f="adduser" style="margin-top:10px">${field("Email", "email", "email", "required")}${field("Name", "name")}<label>Role<select name="role"><option value="member">Member</option><option value="admin">Admin</option></select></label>${field("Password", "password", "password", 'autocomplete="new-password" placeholder="Leave blank to email an invite"')}<div style="align-self:end"><button class="btn pri">Add user</button></div></form>
    <p class="small mute">Members can read everything and keep their own grievances and saved passages. Admins can also change shared content, settings and users. Leave the password blank to email them a link to choose their own (needs email set up below).</p></details></div>
  <h3>Email and signups</h3><div class="card" id="mailcfg"><p class="small mute">Loading…</p></div>
  <h3>Statistics</h3><div class="card" id="statbox"><p class="small mute">Loading…</p></div>
  ${health.encryption ? `<h3>Encryption</h3><div class="card"><p class="small" style="margin:0">Each person's grievances, saved passages, LMOUs, forms and uploaded files are encrypted on this server with their own key, and shared content with a shared key. No one can read someone else's data through the app, and their data stays locked in backup files.</p>
    <p class="small" style="margin:8px 0 0">${health.encryption === "env"
      ? "✓ The master key comes from <code>JCAM_SECRET_KEY</code>, kept apart from the data. Keep a copy of it somewhere safe: without it, no one's data can be opened."
      : "<b>Tip:</b> the master key is in <code>secret.key</code> inside the data folder, so a copy of the whole folder includes it. Set <code>JCAM_SECRET_KEY</code> in the stack's environment (see the README) to keep it apart; the server switches over on its next start."}</p></div>` : ""}`;

  if (part === "me") twoStep(box.querySelector("#twostep"), me, toast);
  const users = async () => {
    const el = box.querySelector("#ulist"); if (!el) return;
    try {
      const list = await call("api/admin/users", null, "GET");
      el.className = "list";
      el.innerHTML = list.map(u => `<div class="gitem urow"><b>${esc(u.name || u.email)}${u.id === me.id ? " (you)" : ""}</b>
        <span class="row"><select data-role="${esc(u.id)}" aria-label="Role for ${esc(u.email)}"><option value="member"${u.role === "member" ? " selected" : ""}>Member</option><option value="admin"${u.role === "admin" ? " selected" : ""}>Admin</option></select>
        ${health.mail ? `<button class="btn sm" data-ureset="${esc(u.id)}">Send reset link</button>` : ""}
        ${u.id === me.id ? "" : `<button class="btn sm" data-udis="${esc(u.id)}">${u.disabled ? "Turn on" : "Turn off"}</button><button class="btn sm" data-udel="${esc(u.id)}">Delete</button>`}</span>
        <span class="mute small">${esc(u.email)} · ${u.disabled ? "<b>turned off</b>" : u.verified ? "active" : `email not confirmed <button class="linkbtn" data-uver="${esc(u.id)}">mark confirmed</button>`}${u.lastSeen ? " · last seen " + esc(new Date(u.lastSeen).toLocaleDateString()) : ""}${u.twofactor ? ` · two-step sign-in on${u.id === me.id ? "" : ` <button class="linkbtn" data-u2fa="${esc(u.id)}">turn off</button>`}` : ""}</span></div>`).join("");
      el._list = list;
    } catch (err) { el.textContent = err.message; }
  };
  const mailcfg = async () => {
    const el = box.querySelector("#mailcfg"); if (!el) return;
    try {
      const c = await call("api/admin/config", null, "GET"), s = c.smtp;
      health.mail = c.mailReady;
      el.innerHTML = `<p class="small" style="margin-top:0">Email is used for confirming signups and resetting passwords. ${c.mailReady ? "<b>It's set up.</b>" : "<b>It isn't set up yet.</b>"} Use your mail provider's SMTP details (for Gmail: smtp.gmail.com, port 465, SSL on, and an app password).</p>
        <form class="form" data-f="mailcfg">
          ${field("Site address, for links", "siteUrl", "url", `value="${esc(c.siteUrl)}" placeholder="https://jcam.example.org" required`)}
          ${field("SMTP server", "host", "text", `value="${esc(s.host)}" placeholder="smtp.gmail.com" spellcheck="false"`)}
          ${field("Port", "port", "number", `value="${esc(s.port)}" placeholder="587" min="1" max="65535"`)}
          ${field("Username", "user", "text", `value="${esc(s.user)}" autocomplete="off" spellcheck="false"`)}
          ${field("Password", "pass", "password", `autocomplete="new-password" placeholder="${s.passSaved ? "Saved — type to replace" : ""}"`)}
          ${field("From address", "from", "text", `value="${esc(s.from)}" placeholder="Steward Helper <you@example.org>"`)}
          <label class="chk" style="align-self:end"><input type="checkbox" name="secure"${s.secure ? " checked" : ""}><span>SSL/TLS (usually port 465)</span></label>
          <div style="grid-column:1/-1" class="row"><button class="btn pri">Save</button><button class="btn" type="button" data-a="testmail"${c.mailReady ? "" : " disabled"}>Send a test email</button></div>
        </form>
        <p class="small mute">The password stays on this server and is never sent back to the page or put in backups.</p>
        <label class="chk" style="margin-top:8px"><input type="checkbox" id="signups"${c.signups ? " checked" : ""}${c.mailReady ? "" : " disabled"}><span>Let people create their own accounts. They confirm their email, then they're in as members. ${c.mailReady ? "" : "(Set up email first.)"}</span></label>`;
    } catch (err) { el.textContent = err.message; }
  };
  const statsView = async () => {
    const el = box.querySelector("#statbox"); if (!el) return;
    const days = +(el.dataset.days || 30);
    try { renderStats(el, await call("api/admin/stats?days=" + days, null, "GET"), days); } catch (err) { el.textContent = err.message; }
  };
  if (part === "admin") { users(); mailcfg(); statsView(); }

  box.onclick = async e => {
    const b = e.target.closest("button"); if (!b) return;
    const act = async (fn, ok) => { b.disabled = true; try { await fn(); if (ok) toast(ok); } catch (err) { toast(err.message); } finally { b.disabled = false; } };
    if (b.dataset.a === "signout") return act(async () => { if (!await hooks.signOut()) return; await call("api/auth/logout", {}); hooks.signedOut(); location.reload(); });
    if (b.dataset.a === "testmail") return act(() => call("api/admin/test-email", {}), "Test email sent to " + me.email);
    if (b.dataset.ureset) return act(() => call(`api/admin/users/${b.dataset.ureset}/reset`, {}), "Reset link sent");
    if (b.dataset.uver) return act(async () => { await call("api/admin/users/" + b.dataset.uver, { verified: true }); users(); }, "Marked confirmed");
    if (b.dataset.udis) { const u = (box.querySelector("#ulist")._list || []).find(x => x.id === b.dataset.udis); return act(async () => { await call("api/admin/users/" + u.id, { disabled: !u.disabled }); users(); }, u.disabled ? "Turned on" : "Turned off; they've been signed out"); }
    if (b.dataset.u2fa) {
      const u = (box.querySelector("#ulist")._list || []).find(x => x.id === b.dataset.u2fa);
      if (!u || !confirm(`Turn off two-step sign-in for ${u.email}? Make sure it's really them asking. They'll sign in with only their password until they set it up again.${health.mail ? " They'll get an email about it." : ""}`)) return;
      return act(async () => { await call("api/admin/users/" + u.id, { twofactor: false }); users(); }, "Two-step sign-in turned off");
    }
    if (b.dataset.udel) {
      const u = (box.querySelector("#ulist")._list || []).find(x => x.id === b.dataset.udel);
      if (!u || !confirm(`Delete ${u.email}? Their grievances and saved passages are deleted too. This can't be undone.`)) return;
      return act(async () => { await call("api/admin/users/" + u.id, null, "DELETE"); users(); }, "Deleted");
    }
  };
  box.onchange = async e => {
    const t = e.target;
    if (t.dataset.role) { try { await call("api/admin/users/" + t.dataset.role, { role: t.value }); toast("Role changed"); } catch (err) { toast(err.message); } users(); }
    if (t.id === "strange") { box.querySelector("#statbox").dataset.days = t.value; statsView(); return; }
    if (t.id === "signups") { try { await call("api/admin/config", { signups: t.checked }); toast(t.checked ? "Signups are on" : "Signups are off"); } catch (err) { toast(err.message); t.checked = !t.checked; } }
  };
  box.onsubmit = async e => {
    e.preventDefault();
    const f = e.target, v = Object.fromEntries(new FormData(f)), btn = f.querySelector("button");
    btn.disabled = true;
    try {
      if (f.dataset.f === "profile") { const r = await call("api/auth/profile", { name: v.name }); me.name = r.user.name; toast("Saved"); }
      if (f.dataset.f === "password") { if (v.password !== v.password2) throw { message: "The two new passwords don't match." }; await call("api/auth/password", { current: v.current, password: v.password }); f.reset(); toast("Password changed"); }
      if (f.dataset.f === "adduser") { const r = await call("api/admin/users", { email: v.email, name: v.name, role: v.role, password: v.password }); f.reset(); toast(r.warning || (r.invited ? "Invite sent to " + r.user.email : "User added")); users(); }
      if (f.dataset.f === "mailcfg") {
        await call("api/admin/config", { siteUrl: v.siteUrl, smtp: { host: v.host, port: v.port, user: v.user, pass: v.pass, from: v.from, secure: !!v.secure } });
        toast("Email settings saved"); await mailcfg(); users();
      }
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; }
  };
}

// ---------- two-step sign-in (your account) ----------
function twoStep(el, me, toast) {
  let s = null, view = "", msg = "", setup = null, codes = null;
  const CODE = 'autocomplete="one-time-code" spellcheck="false" autocapitalize="characters" maxlength="20" required';
  const PASS = field("Your password", "password", "password", 'autocomplete="current-password" required');
  const act = label => `<div class="row"><button class="btn pri">${label}</button><button class="btn" type="button" data-t="cancel">Cancel</button></div>`;
  const draw = () => {
    const note = msg ? `<p class="authnote" role="alert">${esc(msg)}</p>` : "";
    let h = "";
    if (codes) h = `<p class="small"><b>Save your backup codes.</b> Each one signs you in once if you don't have your phone. Keep them somewhere other than your phone. They won't be shown again.</p>
      <ul class="codes">${codes.map(c => `<li>${esc(c)}</li>`).join("")}</ul>
      <div class="row"><button class="btn" type="button" data-t="save">Download codes</button><button class="btn" type="button" data-t="copy">Copy codes</button><button class="btn pri" type="button" data-t="saved">I've saved them</button></div>`;
    else if (setup) h = `<ol class="small"><li>Open your authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password or similar) and add an account.</li><li>Scan this code:<div>${qrSvg(setup.uri, "QR code for your authenticator app")}</div>
        Can't scan it? Type in this key instead: <code class="key">${esc(setup.secret.replace(/(.{4})(?=.)/g, "$1 "))}</code></li><li>Enter the 6-digit code the app shows.</li></ol>${note}
      <form data-t="on">${field("Code from the app", "code", "text", CODE + ' inputmode="numeric"')}${act("Turn on")}</form>`;
    else if (view === "start") h = `<p class="small">You'll need an authenticator app on your phone. First, enter your password.</p>${note}<form data-t="start">${PASS}${act("Continue")}</form>`;
    else if (view === "off" || view === "codes") h = `<p class="small">${view === "off" ? "Without it, anyone who learns your password can sign in as you." : "Your old backup codes will stop working."}</p>${note}<form data-t="${view}">${PASS}${field("Code from your app, or a backup code", "code", "text", CODE)}${act(view === "off" ? "Turn off two-step sign-in" : "Make new backup codes")}</form>`;
    else if (!s) h = note;
    else if (s.on) h = `<p class="small">Signing in needs your password and a code from your authenticator app. ${s.codes === 1 ? "1 backup code" : s.codes + " backup codes"} left.${s.codes < 3 ? " <b>Make new ones soon.</b>" : ""}${s.devices ? ` ${s.devices === 1 ? "1 trusted device skips" : s.devices + " trusted devices skip"} the code.` : ""}</p>
      <div class="row"><button class="btn" type="button" data-t="codes">New backup codes</button>${s.devices ? `<button class="btn" type="button" data-t="forget">Forget trusted devices</button>` : ""}<button class="btn" type="button" data-t="off">Turn off</button></div>`;
    else h = `<p class="small">Asks for a code from your phone as well as your password, so a stolen password isn't enough to get in. Optional.</p><div class="row"><button class="btn" type="button" data-t="start">Turn on two-step sign-in</button></div>`;
    el.innerHTML = `<h4>Two-step sign-in ${s ? `<span class="tag${s.on ? " l" : ""}">${s.on ? "On" : "Off"}</span>` : ""}</h4>${h}`;
  };
  const load = async () => { try { s = await call("api/auth/2fa-status", {}); msg = ""; } catch (err) { msg = err.message; } draw(); };
  const focus = () => { const i = el.querySelector("input"); if (i) i.focus(); };
  const text = () => `Steward Helper backup codes for ${me.email}\nEach code works once.\n\n${codes.join("\n")}\n`;
  el.onclick = async e => {
    const b = e.target.closest("button[data-t]"); if (!b) return;
    const t = b.dataset.t; msg = "";
    if (["start", "off", "codes"].includes(t)) { view = t; draw(); focus(); }
    if (t === "cancel") { view = ""; setup = null; load(); }
    if (t === "saved") { codes = null; view = ""; load(); }
    if (t === "forget") { try { await call("api/auth/2fa-forget", {}); toast("Every device will ask for a code next time"); } catch (err) { toast(err.message); } load(); }
    if (t === "save") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text()], { type: "text/plain" })); a.download = "steward-helper-backup-codes.txt"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
    if (t === "copy") {
      let ok = false;
      try { await navigator.clipboard.writeText(text()); ok = true; } catch { // plain http pages have no clipboard API
        const x = document.createElement("textarea"); x.value = text(); x.style.cssText = "position:fixed;opacity:0"; document.body.append(x); x.select(); try { ok = document.execCommand("copy"); } catch { } x.remove();
      }
      toast(ok ? "Copied" : "Couldn't copy. Download them instead.");
    }
  };
  el.onsubmit = async e => {
    e.preventDefault(); e.stopPropagation();
    const f = e.target, v = Object.fromEntries(new FormData(f)), t = f.dataset.t;
    for (const b of f.querySelectorAll("button")) b.disabled = true;
    try {
      const r = await call("api/auth/2fa-" + t, v); msg = "";
      if (t === "start") setup = r;
      else if (t === "off") { view = ""; toast("Two-step sign-in is off"); return load(); }
      else { setup = null; view = ""; codes = r.codes; if (s) s.on = true; if (t === "on") toast("Two-step sign-in is on"); }
    } catch (err) { msg = err.message; if (err.code === "expired") { setup = null; view = "start"; } }
    draw(); focus();
  };
  load();
}

// ---------- Statistics (admins) ----------
const FEATURE_NAMES = {
  signin: "Sign-ins", signup: "New accounts", ai: "AI requests", search: "Searches", passage_saved: "Passages saved",
  grievance_new: "Grievances started", docx_export: "Word documents made", lmou_upload: "LMOU files uploaded", form_upload: "Forms uploaded", form8190: "PS Form 8190s filled", research: "Research searches", research_ai: "Enhanced Search analyses", ai_copy: "Prompts copied for an AI", ai_paste: "AI answers pasted back", griev_file: "Files attached to grievances", griev_export: "Grievance lists exported", griev_calendar: "Deadline calendars exported", griev_packet: "Case packets downloaded", griev_month: "Grievance calendar opened", griev_members: "Saved members opened", griev_trends: "Grievance trends opened", contact: "Contact messages sent",
};
const PAGE_NAMES = {
  "view:read": "Read", "view:research": "Research", "view:search": "Search", "view:saved": "Saved", "view:griev": "Grievances", "view:lmou": "Local MOUs",
  "view:forms": "Forms", "view:man": "Manuals", "view:res": "Resources", "view:ed": "Settings", "view:help": "Help",
};
const num = n => Number(n || 0).toLocaleString();
// One series per chart, so one color (the app's blue) and each bar labeled with its number: no legend needed.
const barList = (rows, empty) => {
  if (!rows.length) return `<p class="small mute">${empty}</p>`;
  const max = Math.max(...rows.map(r => r[1]));
  return `<div class="sbars">${rows.map(([label, n]) => `<div class="sbar" title="${esc(label)}: ${num(n)}"><span class="sbl">${esc(label)}</span><span class="sbt"><i style="width:${Math.max(1, Math.round(n / max * 100))}%"></i></span><span class="sbn">${num(n)}</span></div>`).join("")}</div>`;
};
function renderStats(el, r, days) {
  const f = r.features || {};
  const used = Object.entries(FEATURE_NAMES).map(([k, label]) => [label, f[k] || 0]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  const pages = Object.entries(PAGE_NAMES).map(([k, label]) => [label, f[k] || 0]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  // every day in the range, including quiet ones
  const byDay = new Map((r.daily || []).map(d => [d.day, d]));
  // walk back from the server's today (its days follow its own clock)
  const today = Date.parse(r.today + "T00:00:00Z");
  const span = days || Math.min(365, Math.max(1, Math.round((today - Date.parse(r.since + "T00:00:00Z")) / 86400000) + 1));
  const daily = [];
  for (let i = span - 1; i >= 0; i--) { const d = new Date(today - i * 86400000).toISOString().slice(0, 10); daily.push(byDay.get(d) || { day: d, actions: 0, people: 0 }); }
  const peak = Math.max(1, ...daily.map(d => d.people));
  const fmt = d => new Date(d + "T12:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  const range = days ? `the last ${days} days` : "all time";
  el.innerHTML = `<div class="row" style="justify-content:space-between;flex-wrap:wrap;margin-bottom:10px"><p class="small mute" style="margin:0">How the app is used. Totals only: never who did what, or what people search for, write or upload. Counting started ${esc(fmt(r.since))}.</p>
    <label class="small" style="display:flex;gap:6px;align-items:center">Show <select id="strange"><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last year</option><option value="0">All time</option></select></label></div>
    <div class="stiles">
      <div class="stile"><b>${num(r.users)}</b><span>total users</span></div>
      <div class="stile"><b>${num(r.activeToday)}</b><span>active today</span></div>
      <div class="stile"><b>${num(r.active7)}</b><span>active this week</span></div>
      <div class="stile"><b>${num(r.active30)}</b><span>active in 30 days</span></div>
    </div>
    <h4>People using the app each day <span class="mute small">(${range})</span></h4>
    <div class="scols" role="img" aria-label="People active each day, ${esc(range)}">${daily.map(d => `<span title="${esc(fmt(d.day))}: ${d.people} ${d.people === 1 ? "person" : "people"}, ${num(d.actions)} actions"><i style="height:${d.people ? Math.max(4, Math.round(d.people / peak * 100)) : 0}%"></i></span>`).join("")}</div>
    <div class="scolx small mute"><span>${esc(fmt(daily[0].day))}</span><span>peak ${peak} ${peak === 1 ? "person" : "people"}</span><span>${esc(fmt(daily[daily.length - 1].day))}</span></div>
    <h4>Most used features <span class="mute small">(${range})</span></h4>${barList(used, "Nothing used yet in this period.")}
    <h4>Most visited sections <span class="mute small">(${range})</span></h4>${barList(pages, "No visits yet in this period.")}`;
  el.querySelector("#strange").value = String(days);
}

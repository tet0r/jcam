// For someone locked out with no other admin to help: turns off two-step sign-in for one account.
//   docker compose exec jcam node twofactor-off.js you@example.org
// It leaves a note in the data folder; the running server acts on it the next time that person signs in
// with their password, then deletes it.
import fs from "node:fs";
import path from "node:path";

const email = String(process.argv[2] || "").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+$/.test(email)) { console.error("Usage: node twofactor-off.js <the account's email>"); process.exit(1); }
const dir = process.env.JCAM_DATA || "/data";
let users = {};
try { users = JSON.parse(fs.readFileSync(path.join(dir, "users.json"), "utf8")).users || {}; } catch (e) { console.error(`Couldn't read the accounts in ${dir}: ${e.message}`); process.exit(1); }
const u = Object.values(users).find(x => x.email === email);
if (!u) { console.error(`There's no account for ${email}.`); process.exit(1); }
if (!u.tfa) { console.log(`Two-step sign-in is already off for ${email}.`); process.exit(0); }
fs.writeFileSync(path.join(dir, "twofactor-off.txt"), email + "\n", { mode: 0o600 });
console.log(`Done. Sign in as ${email} with the password, and two-step sign-in will be turned off.`);

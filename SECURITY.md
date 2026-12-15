# Security

JCAM Reader holds grievance details, so treat its data like any other personnel file.

## Reporting a problem

Please report security issues privately through GitHub: **Security → Report a vulnerability** on this repository. Don't open a public issue.

## How it is protected

**Self-hosted server (Docker)**
- `docker-compose.yml` publishes the port on 127.0.0.1 only. Before you open it to other devices, ideally put it behind a reverse proxy with HTTPS, so passwords and session cookies are encrypted in transit.
- **Accounts.** Everything except the app's own page and the sign-in screens needs a signed-in account: the data API, uploaded files and the JCAM text. Members can read shared content and only their own grievances, saved passages, local MOUs and forms; only admins can change shared content, settings, users and backups. A file a member uploads records its owner, and only that member can open or delete it (admins included). Each member's uploads are capped (`JCAM_USER_QUOTA_MB`, 1 GB by default). This is enforced by the server, not just hidden in the page.
- **First admin.** A fresh server prints a one-time setup code in its log; the admin account can't be created without it, so whoever reaches a new server first can't claim it.
- **Passwords** are hashed with scrypt and a random salt, and must be at least 10 characters. Accounts are kept in `users.json` (mode 600), separate from the database, so they are not in backups or the data API.
- **Sessions** are random 256-bit tokens in an HttpOnly, SameSite=Lax cookie (Secure over HTTPS), stored only as hashes on the server, and expire after 30 days unused. Changing or resetting a password signs out the account's other sessions; turning an account off signs it out everywhere.
- **Email links** (confirm email, reset password, invite) are single-use, stored as hashes, and expire (2 days; 1 hour for resets). They use the site address the admin set, never the address in the request, so a forged Host header can't redirect them. Signup and reset answers are the same whether or not an account exists.
- **Rate limits.** 10 wrong passwords per account, or 20 per address, lock sign-in for 15 minutes. (Behind a reverse proxy every visitor shares the proxy's address.) Sign-in, signup and reset requests are limited per address, and emails per address and per account.
- The SMTP password, like the API key, is stored only in `settings.json` (mode 600), never sent to the browser and never included in backups.
- With accounts turned off (`JCAM_ACCOUNTS=off`), set `JCAM_PASSWORD`; wrong passwords are limited the same way. `JCAM_ALLOWED_HOSTS` restricts the host names the server answers to, which blocks DNS-rebinding attacks. With accounts off and no password or host list, the server answers only to IP addresses, `localhost`, single-word names and local names such as `.local` or `.lan`, so a web page can't reach it through a domain it controls.
- Every API call must carry an `X-JCAM` header and come from the same origin, so other websites can't drive the API from your browser.
- Strict security headers are sent: Content-Security-Policy, frame blocking, no referrer, nosniff, and others.
- Uploaded files are served so they can never run script in the app (sandboxed or script-free, with nosniff). Unknown file types are served as downloads only.
- The PDF download only fetches `https://*.nalc.org` (the JCAM) and `https://fromatoarbitration.com/wp-content/uploads/….pdf` (the USPS manuals), and every redirect is checked against those rules. Downloads are capped in size.
- The Claude proxy accepts only the app's own function tools, so no server tools (web search, code execution, MCP) can be switched on through it. It is rate-limited and uses a fixed model.
- The API key is stored only in `settings.json` (mode 600). It is never sent to the browser and never included in backups.
- The container runs as a non-root user on a read-only root filesystem, with all capabilities dropped and `no-new-privileges`. Only `/data` is writable.

**Desktop app**
- The desktop app has no user accounts: the accounts code isn't included in it.
- The built-in server listens on 127.0.0.1 only and requires a fresh random secret, created at each launch and sent by the app window as a cookie. Other programs and web pages can't use it, even on the same computer.
- The window is sandboxed with context isolation and no Node.js access. It can't navigate away from the app, and it opens only https links to known sites in your browser. All device permissions are denied.
- Electron fuses are set: no `RunAsNode`, no `NODE_OPTIONS`, no inspector flags, ASAR integrity checked, and cookies encrypted.

**Supply chain**
- GitHub Actions are pinned to commit SHAs with least-privilege tokens. Dependabot keeps actions, npm packages and the base image current.
- Docker images are published with build provenance and an SBOM. Desktop releases include `SHA256SUMS.txt`.

**Backups**
- Full backups contain grievance details. Store them as carefully as the server itself.

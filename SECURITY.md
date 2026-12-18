# Security

Steward Helper holds grievance details, so treat its data like any other personnel file.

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
- The SMTP password, like the API key, is stored only in `settings.json` (mode 600), encrypted with the server's shared key. It is never sent to the browser and never included in backups.
- **Encryption at rest.** Each person's documents (grievances, saved passages, their own LMOUs and forms) and the files they upload, file names included, are encrypted with AES-256-GCM under a random key of their own. Shared content uses a separate shared key. The path or file id is bound in as associated data, so encrypted items can't be swapped around. The per-person keys are stored in `keys.json`, each encrypted with a master key taken from `JCAM_SECRET_KEY` (stretched with scrypt) or, if that isn't set, from a random `secret.key` in the data folder. `db.json`, snapshots and uploaded files on disk are all encrypted, and every file is checked before it is sent, so a file changed on disk is refused rather than served. Files are written in one step (copy, then rename), so a crash can't leave one half written. The master key can also be given as a file with `JCAM_SECRET_KEY_FILE` (for example a Docker secret), which keeps it out of `docker inspect`. In a downloaded backup file, shared content is readable (so it can be moved to a new server) but each person's own data stays encrypted with their key. Deleting a person deletes their key, so their data in older snapshots and backups can't be opened any more. A wrong or missing master key stops the server instead of writing anything. Limits: the running server holds the keys in memory and decrypts data to serve it, so someone who controls the server (or the container and its environment) can read the data. The encryption protects copies of the disk, volume and backups. Keep `JCAM_SECRET_KEY` outside the data volume to get that protection.
- **Usage statistics** keep only feature names and counts per day, and which accounts were active, in `stats.json` (mode 600). No search words, text, file names or page addresses are recorded.
- **Deadline reminders** are opt-in per person. Once a day the server checks that person's open grievances and emails their account address with only the due dates and a link to the app: no title, names or other grievance details. What was sent is recorded as grievance ids and dates in the person's own encrypted data.
- **Grievance attachments** are always stored as the uploader's own files, under their key, even when the uploader is an admin (an admin's other uploads are shared content).
- **PS Form 8190** is filled in on the server from the grievance the page sends, returned, and not stored.
- **Contact us** messages are sent by the server's own email to a fixed address (stewardhelper@gmail.com, or `JCAM_CONTACT_EMAIL`), with the signed-in person's email as Reply-To. They need a signed-in account and are limited to 5 an hour per account.
- With accounts turned off (`JCAM_ACCOUNTS=off`), set `JCAM_PASSWORD`; wrong passwords are limited the same way. `JCAM_ALLOWED_HOSTS` restricts the host names the server answers to, which blocks DNS-rebinding attacks. With accounts off and no password or host list, the server answers only to IP addresses, `localhost`, single-word names and local names such as `.local` or `.lan`, so a web page can't reach it through a domain it controls.
- Every API call must carry an `X-JCAM` header and come from the same origin, so other websites can't drive the API from your browser.
- Strict security headers are sent: Content-Security-Policy, frame blocking, no referrer, nosniff, and others.
- Uploaded files are served so they can never run script in the app (sandboxed or script-free, with nosniff). Unknown file types are served as downloads only.
- The PDF download only fetches `https://*.nalc.org` (the JCAM) and `https://fromatoarbitration.com/wp-content/uploads/….pdf` (the USPS manuals), and every redirect is checked against those rules. Downloads are capped in size.
- The Resources index is fetched by the server, at most once a day when the app is used, from fromatoarbitration.com and nalc.org only (redirects elsewhere are refused). It keeps titles, summaries and links, never the files. Links are kept only if they are `https:`, and MRS links only to nalc.org or NALC's file host.
- When someone searches, the server passes the search words (nothing else: no name, account or other data) to NALC's MRS search on nalc.org to find matches inside the M-documents. Results are kept for 10 minutes and the searches are rate limited. `JCAM_RESOURCES=off` turns this off.
- **Research meaning search.** The model (all-MiniLM-L6-v2, 23 MB) is downloaded once, only after someone first uses Research, from huggingface.co over HTTPS (redirects only to Hugging Face's own `*.hf.co` file hosts, size capped). It is pinned to a fixed revision and checked against SHA-256 hashes built into the app; a file that doesn't match is refused and never loaded. It runs on the server in WebAssembly, so descriptions never leave the server. Only shared content is indexed (the JCAM, the resources index and shared grievance starters), never anyone's grievances, LMOUs or uploads; the index keeps only vectors and text hashes, in `meaning/` in the data folder. Searches are rate limited, and descriptions aren't stored or logged. `JCAM_MEANING=off` turns it off.
- **Research analysis by Claude** sends the description and the passages found to Anthropic only when the person uses Enhanced Search (shown only when an API key is set). Claude's citations are kept only if they point at passages the app gave it or found with its search tool, or at Articles and M-numbers that exist in the library; the rest are removed and counted.
- The Claude proxy accepts only the app's own function tools, so no server tools (web search, code execution, MCP) can be switched on through it. It is rate-limited and uses a fixed model.
- The API key is stored only in `settings.json` (mode 600), encrypted on the server. It is never sent to the browser and never included in backups.
- The container runs as a non-root user on a read-only root filesystem, with all capabilities dropped and `no-new-privileges`. Only `/data` is writable.

**Desktop app**
- The desktop app has no user accounts: the accounts code isn't included in it.
- The built-in server listens on 127.0.0.1 only and requires a fresh random secret, created at each launch and sent by the app window as a cookie. Other programs and web pages can't use it, even on the same computer.
- The window is sandboxed with context isolation and no Node.js access. It can't navigate away from the app. It opens only web links in your browser, plus a `mailto:` link to the Contact us address in your email program. All device permissions are denied.
- The desktop app doesn't encrypt its data: it stays on that person's own computer. Use the operating system's disk encryption (BitLocker, FileVault).
- Electron fuses are set: no `RunAsNode`, no `NODE_OPTIONS`, no inspector flags, ASAR integrity checked, and cookies encrypted.

**Supply chain**
- GitHub Actions are pinned to commit SHAs with least-privilege tokens. Dependabot keeps actions, npm packages and the base image current.
- Docker images are published with build provenance and an SBOM. Desktop releases include `SHA256SUMS.txt`.

**Backups**
- Server backup files contain shared content readably, and each person's own data encrypted. Desktop backups and members' "Download my data" files are not encrypted. Store them all as carefully as the server itself.

# Security

JCAM Reader holds grievance details, so treat its data like any other personnel file.

## Reporting a problem

Please report security issues privately through GitHub: **Security → Report a vulnerability** on this repository. Don't open a public issue.

## How it is protected

**Self-hosted server (Docker)**
- `docker-compose.yml` publishes the port on 127.0.0.1 only. Before you open it to other devices, set `JCAM_PASSWORD` and, ideally, put it behind a reverse proxy with HTTPS. The server logs a warning if it can be reached from other machines without a password.
- Wrong passwords are limited to 20 per address every 15 minutes. After that, no password from that address is checked until the 15 minutes pass. (Behind a reverse proxy every visitor shares the proxy's address, so repeated wrong guesses lock everyone out for that time.)
- `JCAM_ALLOWED_HOSTS` restricts the host names the server answers to, which blocks DNS-rebinding attacks. Without a password or a host list, the server answers only to IP addresses, `localhost`, single-word names and local names such as `.local` or `.lan`, so a web page can't reach it through a domain it controls.
- Every API call must carry an `X-JCAM` header and come from the same origin, so other websites can't drive the API from your browser.
- Strict security headers are sent: Content-Security-Policy, frame blocking, no referrer, nosniff, and others.
- Uploaded files are served so they can never run script in the app (sandboxed or script-free, with nosniff). Unknown file types are served as downloads only.
- The PDF download only fetches `https://*.nalc.org` (the JCAM) and `https://fromatoarbitration.com/wp-content/uploads/….pdf` (the USPS manuals), and every redirect is checked against those rules. Downloads are capped in size.
- The Claude proxy accepts only the app's own function tools, so no server tools (web search, code execution, MCP) can be switched on through it. It is rate-limited and uses a fixed model.
- The API key is stored only in `settings.json` (mode 600). It is never sent to the browser and never included in backups.
- The container runs as a non-root user on a read-only root filesystem, with all capabilities dropped and `no-new-privileges`. Only `/data` is writable.

**Desktop app**
- The built-in server listens on 127.0.0.1 only and requires a fresh random secret, created at each launch and sent by the app window as a cookie. Other programs and web pages can't use it, even on the same computer.
- The window is sandboxed with context isolation and no Node.js access. It can't navigate away from the app, and it opens only https links to known sites in your browser. All device permissions are denied.
- Electron fuses are set: no `RunAsNode`, no `NODE_OPTIONS`, no inspector flags, ASAR integrity checked, and cookies encrypted.

**Supply chain**
- GitHub Actions are pinned to commit SHAs with least-privilege tokens. Dependabot keeps actions, npm packages and the base image current.
- Docker images are published with build provenance and an SBOM. Desktop releases include `SHA256SUMS.txt`.

**Backups**
- Full backups contain grievance details. Store them as carefully as the server itself.

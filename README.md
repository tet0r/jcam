# JCAM Reader

A steward's reader for the NALC–USPS **Joint Contract Administration Manual (JCAM)**: readable articles, fast search, cross-linked citations, saved passages, local MOUs, and a grievance workbench with deadlines and checklists.

> This project is not affiliated with or endorsed by the NALC or the USPS. Always check citations against the official JCAM.

## Features

- **Read**: every article with contract language set apart from the explanation, margin references (8.5.G, 15.2…) as anchors, and every "Article 15.2"–style reference turned into a link.
- **Search**: all words, "quoted phrases", or jump straight to a reference (`8.5.G`) or page (`p. 8-4`). Filter by article or by contract vs. explanation. Local MOUs are searched too.
- **Saved**: bookmark passages and add notes.
- **Grievances**: 14 templates (ODL bypass, forced overtime, discipline, information requests, steward time, holiday scheduling…). Each one has the JCAM passages to cite, a facts checklist, documents to request, and suggested remedies. Deadlines come from Article 15 (14 days to Informal A, and so on). It writes an information-request letter and a complete write-up you can copy or download. With AI turned on, Claude can draft the issue, facts, contentions and remedy from your notes, citing only JCAM text it searched. You review every change.
- **Grievance starters**: upload your own Word (.docx) grievance starters, as many at once as you like. The server reads each one and refuses any whose title matches a starter it already has (same words in any order, ignoring case, punctuation and words like "grievance starter", "copy" or "v2") or whose text is identical; you choose to skip it, replace the existing one, or (for a merely similar title) add it anyway. Starters are searchable, can be renamed, downloaded or deleted from the server, and one click starts a grievance with the issue, facts, contentions and remedy filled in from the starter's headings. Self-hosted and desktop only.
- **Local MOUs**: import an LMOU from a PDF or from photos (JPEG/PNG). Text PDFs are read directly. With AI on, scans and photos are transcribed, and you can correct every page.
- **USPS manuals**: the Manuals tab downloads the ELM, M-39 and M-41 (from the PDFs posted on fromatoarbitration.com) or reads a PDF you choose. Each becomes a book in the reader with its section numbers, sidebar and search, and passages can be saved and cited (“ELM 513.362 (September 2022), p. 292”). References such as “ELM Section 513.361” in the JCAM link straight to the section. No manual text ships with the app.
- **New JCAM editions**: in Settings, download the latest JCAM from nalc.org or pick a PDF. It is parsed in your browser, compared with the current edition (articles changed, added and removed), and switched to with one click. Older editions stay available.
- **Backups**: download everything (grievances, saved passages, LMOUs with their original files, editions) as one file and restore it on any install. Automatic daily snapshots of your text, with one-click restore. The claude.ai version exports your own grievances and saved passages.
- **Steward resources**: a searchable index of the handbooks, file-building material, grievance starters, citations and LMOU database collected by [From A to Arbitration](https://fromatoarbitration.com/). It is refreshed daily, and files open on the sites that host them. Matching resources also appear in Search, and C-/M- numbers in the JCAM link straight to the award or settlement when it's listed there.
- **Update notices**: a banner when a new JCAM Reader release is out, or when a newer year's JCAM appears at the union's usual address.
- Light, dark and system themes.

## Run it

### Docker (self-hosted)

With the included `docker-compose.yml`, which is locked down and reachable from this computer only:

```sh
docker compose up -d
```

Or:

```sh
docker run -d --name jcam -p 127.0.0.1:8080:8080 -v jcam-data:/data --read-only --cap-drop ALL --security-opt no-new-privileges ghcr.io/tet0r/jcam:latest
```

Then open http://localhost:8080. On first run, go to **Settings → Download and read** to fetch the official JCAM PDF and build the reader.

To use it from phones and other computers, set `JCAM_PASSWORD` and publish the port on all interfaces (`8080:8080`). Better still, put it behind a reverse proxy with HTTPS. See [SECURITY.md](SECURITY.md).

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | |
| `JCAM_DATA` | `/data` | Editions, grievances, saved passages, LMOUs, uploads and snapshots |
| `JCAM_PASSWORD` | – | If set, the browser asks for it (any username). Wrong guesses are rate-limited. |
| `JCAM_ALLOWED_HOSTS` | – | Comma-separated host names the server answers to (e.g. `jcam.example.org`). Recommended behind a reverse proxy. |
| `ANTHROPIC_API_KEY` | – | Turns on AI drafting and photo transcription. You can also paste a key in Settings. |
| `JCAM_MODEL` | `claude-opus-5-5` | Claude model used for AI features |
| `JCAM_RESOURCES` | on | `off` hides the steward resources index (and stops its daily fetch) |
| `JCAM_UPDATE_CHECK` | on | `off` stops the checks with GitHub and nalc.org for new versions |

Everything is stored in the `/data` volume. Use **Settings → Backup → Download a full backup** regularly and keep the file somewhere safe, because it contains grievance details. To update, run `docker compose pull && docker compose up -d`.

### Desktop app (Windows, macOS, Linux)

Download from [Releases](https://github.com/tet0r/jcam/releases):

- **Windows portable**: `JCAM-Reader-<version>-portable.exe`. No install needed. Data is kept in a `JCAM Reader Data` folder next to the .exe, so it runs from a USB stick.
- Windows installer, Linux AppImage, and macOS dmg/zip. The macOS builds are unsigned, so right-click → Open the first time.

The desktop app runs the same server on 127.0.0.1 only, inside its own window.

### From source

```sh
cd server && npm install && npm start     # http://localhost:8080
cd desktop && npm install && npm start    # desktop app in dev mode
cd desktop && npm run dist:win            # build the Windows portable + installer
```

## AI features (optional)

The reader, search, templates and deadlines all work without AI. To turn on Claude drafting and photo transcription, give the server credentials in any one of these ways:

1. Sign in with `ant auth login` (Anthropic CLI, Claude Console account) on the machine running the server. The server picks it up automatically.
2. Or set `ANTHROPIC_API_KEY` in the environment or docker-compose.
3. Or paste an API key in **Settings → AI**. It is stored in the data folder.

Grievance notes and LMOU images are sent to the Anthropic API only when you press a Claude button.

## Updating to a new JCAM

When the NALC publishes a new JCAM, open **Settings**, paste the new PDF's URL (or pick the downloaded file), review the comparison, and choose **Save and use for everyone**. Saved passages and grievance citations keep their references (e.g. `8.5.G`), so they still resolve in the new edition.

To prebuild an edition from the command line:

```sh
cd server && npm install && cd ..
node tools/build-edition.mjs path/to/JCAM.pdf web/editions/jcam-2025-12.json
```

The JCAM's text is not included in this repository. `web/editions/` is gitignored, and each install builds its own copy from the official PDF.

## Project layout

```
web/        browser app (index.html, app.js, parser.js, templates.js, selfhost.js)
server/     Node server: static files, JSON store, uploads, JCAM download proxy, Claude proxy
desktop/    Electron wrapper (portable .exe, installer, AppImage, dmg)
tools/      build-edition.mjs
```

## License

MIT. Uses [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0) and the [Anthropic TypeScript SDK](https://github.com/anthropics/anthropic-sdk-typescript) (MIT).

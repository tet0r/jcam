# Steward Helper

A steward's reader for the NALC–USPS **Joint Contract Administration Manual (JCAM)**. It gives you readable articles, fast search, saved passages and local MOUs. It also has a grievance workbench with deadlines, checklists and Word (.docx) downloads.

> This project is not affiliated with or endorsed by the NALC or the USPS. Always check citations against the official JCAM.

## Screenshots

![Reading an article](web/help/home-dark.webp)

![Search results](web/help/search-dark.webp)

![A grievance being written](web/help/griev-details-dark.webp)

![The Grievances tab](web/help/griev-list-dark.webp)

The pictures use made-up grievances and sample wording, not the text of the JCAM. Light and system themes are also available.

## Install

Pick one of the two options below.

### Option 1: Desktop app (easiest)

1. Go to [Releases](https://github.com/tet0r/jcam/releases/latest) and download the file for your computer:
   - **Windows**: `Steward-Helper-<version>-portable.exe`. Nothing to install: just run it. It also runs from a USB stick.
   - **Mac**: the `.dmg`. The first time you open the app, right-click it and choose **Open**.
   - **Linux**: the `.AppImage`.
2. Open the app and go to **Settings → Download and read**. This fetches the official JCAM from nalc.org and sets up the reader. It takes about a minute.

### Option 2: Docker (on a server or NAS, shared with others)

1. Save [docker-compose.yml](docker-compose.yml) into a new folder, then run this in that folder:

   ```sh
   docker compose up -d
   ```

2. Open http://localhost:8080. The first time, it asks you to create the admin account. It needs the **setup code** printed in the server's log: run `docker compose logs jcam` in that folder, or open the container's **Logs** in Portainer.
3. Go to **Settings → Admin → Download and read**.

By default, only the computer running Docker can open it. To use it from phones and other computers, see [Using it from other devices](#using-it-from-other-devices).

### Updating

- **Desktop app**: download the new version from Releases. Your data is kept.
- **Docker**: run `docker compose pull` and then `docker compose up -d`, or re-pull the image in Portainer.

The app shows a notice when a new version is out.

## What it does

- **Read**: every article, with contract language set apart from the explanation. References like "Article 15.2" are links.
- **Search**: search for words or "exact phrases", or jump straight to `8.5.G` or `p. 8-4`.
- **Research**: describe what happened in plain words ("made me stay late on my route and I'm not on the ODL") and see what applies: the situations it recognises (a phrasebook of about 50 everyday ones), the Articles, the best JCAM, manual, LMOU and MRS passages, and matching grievance starters. Tick passages and start a grievance with them cited. On a server or the desktop app it also finds passages that say the same thing in other words, using a small meaning model that runs on the server itself (no API key, nothing sent anywhere). With an API key, an **Enhanced Search** button appears next to the search box: it researches what you typed and adds a written analysis by the AI service you connected, and every citation it gives is checked against the library.
- **Grievances**:
  - 88 NALC grievance starters are included (Word files in [starters/](starters)). Open one to read it, or start a grievance with its issue, facts, contentions and remedy filled in. Anyone can download them, or hide the ones they don't need (hidden only for them). Admins can also delete them and upload more.
  - 14 basic templates, each with a facts checklist and an information-request letter.
  - A date and outcome for each step (Informal Step A, Formal Step A, Step B, arbitration, remands). Every Article 15 time limit is worked out from the real dates, and the status follows them.
  - **Due this week**: every open grievance's deadlines in the next 7 days, overdue ones flagged.
  - A dated notes log, and files attached to each grievance (statements, management's replies, photos), private to the person who attached them.
  - **Members**: save a member's details once (craft, station, phone, seniority date, EIN, finance number). Entering their name as the grievant fills in the rest, on the grievance and on PS Form 8190.
  - **Management's side**: their contentions, your answer, settlement offers from both sides and the files they gave you, kept apart from the union's case and out of the write-up.
  - **Trends**: patterns in your own grievances by article, supervisor, station and result, with repeat issues picked out. Worked out in your browser and seen only by you.
  - **Calendar**: a month view of every open grievance's deadlines still to meet and the step dates entered.
  - **History**: each grievance records its own changes (dates, status, files, citations, downloads) with the time, kept and encrypted with the grievance.
  - **Case packet**: one .zip with a cover sheet, the write-up, PS Form 8190, management's side, the history and the attached files, to hand to the next step's representative. The notes log and settlement offers are left out unless you tick them. The .zip itself is not encrypted.
  - Grievance numbers in your branch's format (e.g. 2026-014), given automatically if you like.
  - Download the finished write-up as .docx or .txt, or fill in **PS Form 8190** (the Joint Step A form) from it.
  - Export every grievance as a spreadsheet (CSV), and the upcoming deadlines as calendar entries (.ics) for a phone.
  - On a server with accounts and email, opt-in email reminders a day or two before a deadline. They carry only the dates and a link.
  - Completed grievances are kept in their own list.
- **Manuals and local MOUs**: add the ELM, M-39 and M-41, or upload your LMOU PDFs. Each one is shown just as it is, and any selectable text shows up in Search.
- **Forms**: blank PS forms (1571, 1767, 3189, 3971, 3996, 4056, 8190) and a TACS hours-code list are included. Upload the other PDF and Word forms you use often (RFIs, steward time requests) and sort them into categories. PDFs open in the browser; Word files download.
- **Resources**: NALC's [Materials Reference System](https://nalc.org/workplace-issues/resources/materials-reference-system) (every M-document with its summary, and the MRS index by topic) and the steward material collected by [From A to Arbitration](https://fromatoarbitration.com/). Search includes the MRS summaries and, on a server, NALC's own search of the text inside the M-documents. M- and C-numbers in the JCAM open NALC's copy.
- **Backups**: download everything as one file and restore it anywhere. Daily automatic snapshots.
- **New JCAM editions**: load a new year's JCAM in Settings. It shows what changed, and your saved citations carry over.
- **Help**: a built-in guide to every part of the app, with a picture of each feature, always under **Help** in the menu, next to Settings. It opens by itself the first time each person signs in.
- Light, dark and system themes.

## AI drafting (optional)

Everything above works without AI. Two optional ways to add it:

- **Your own API key.** Each person can connect Claude (Anthropic), ChatGPT (OpenAI) or Gemini (Google) in **Settings → Your AI**. It turns on Enhanced Search, drafting a grievance's issue, contentions and remedy from your notes, and reading LMOU photos so they show up in Search. A key belongs to one account: there is no server-wide key, and an admin's key works only for that admin. The company bills the key for what is used, separately from a ChatGPT, Gemini or Claude subscription.
- **Copy for AI.** No key needed. On Research and on each grievance, copy a ready-made request, paste it into any chatbot, and paste its answer back. The grievant, supervisor and steward boxes are left out, but names written in the facts are not, so read it before you paste it.

Either way, Articles, M-numbers and C-numbers in the answer are checked against the library, and any that aren't there are removed. Your text goes to the company whose key you added only when you press one of the AI buttons. Google may use what is sent with a free Gemini key to improve its products, and people may read it, so use a key with billing turned on for real cases.

Research's meaning search is separate and needs no key: it uses [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache-2.0), a 23 MB model that the server downloads once from Hugging Face the first time someone uses Research, checks against a fixed SHA-256, and runs locally. It then indexes the shared library (a few minutes) and keeps the index in the data folder.

## More details

### Using it from other devices

Change the port line in `docker-compose.yml` to `"8080:8080"` and run `docker compose up -d` again. Everyone signs in with their own account. It is better still to put it behind a reverse proxy with HTTPS. See [SECURITY.md](SECURITY.md).

### User accounts (Docker)

- **Admin**: the first account, made at setup. Admins manage users and change the shared content: local MOUs, forms, grievance starters, manuals, the JCAM edition and backups. The grievances and saved passages kept before accounts existed become the first admin's.
- **Members**: read everything, and keep their own grievances and saved passages. They can also upload their own local MOUs and forms. Everything a member keeps or uploads is theirs alone: nobody else sees it, admins included. The local MOUs and forms the server shares with everyone can only be changed by an admin. Each member can upload up to 1 GB.
- **Adding people**: in **Settings → Admin → Users**, add someone with a password you give them, or leave the password blank to email them a link to choose their own.
- **Signups and password resets** need email. In **Settings → Admin → Email and signups**, enter your mail provider's SMTP details (for Gmail: `smtp.gmail.com`, port 465, SSL on, and an [app password](https://support.google.com/accounts/answer/185833)) and the address people use to reach the app. Then you can turn on signups: people create an account, confirm their email, and are in as members. Anyone can reset a forgotten password by email.
- **Two-step sign-in** (optional): anyone can turn it on in **Settings → Your account** with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password and so on). Signing in then needs a 6-digit code as well as the password, and each person gets 10 one-time backup codes. If a member loses both, turn it off for them in **Settings → Admin → Users**. If the only admin is locked out, run `docker compose exec jcam node twofactor-off.js you@example.org` (in Portainer: the container's **Console**, then `node twofactor-off.js you@example.org`) and sign in with the password. The codes depend on the time, so keep the server's clock right.
- **Statistics**: admins see how the app is used in **Settings → Admin → Statistics**: the total number of users, how many are active, the most used features and the most visited sections. Only totals are shown, never who did what or what anyone searched for, wrote or uploaded. Days follow the server's clock; set `TZ` (e.g. `America/Los_Angeles`) to count by your time zone.
- **Contact us**: the button at the top sends a message to the Steward Helper team at stewardhelper@gmail.com through the server's email, with the sender's address to reply to. Without email set up (and in the desktop app) it opens the person's own email program instead.
- The desktop app has no accounts: it is for one person on one computer.

### Encryption (Docker)

Everything people keep and upload on the server is encrypted on disk: grievances, saved passages, local MOUs, forms and files, including file names. Each person has their own key; shared content has a shared key. Copies of someone's data in snapshots and backup files stay locked with their key, and deleting a person deletes their key. A forgotten password doesn't lose anything: an email reset keeps everything.

All those keys are locked with one **master key**. On first start the server makes one and saves it as `secret.key` in the data folder. That works, but anyone with a copy of the whole data folder has the key too. To keep it apart, set your own:

1. Make a long random value, for example with `openssl rand -base64 32`, or a 40-character password from a password manager.
2. Add it to the stack's environment as `JCAM_SECRET_KEY` (in Portainer: the stack's **Environment variables**), and redeploy. The server switches over and deletes `secret.key`.
3. **Keep a copy of it somewhere safe**, such as a password manager. Without it, nobody's data can be opened, and there is no way to recover it.

If the key is missing or wrong, the server won't start rather than risk damaging data: put back the value you used before. To move to another server, copy the whole data volume and use the same `JCAM_SECRET_KEY`. The desktop app doesn't encrypt: its data stays on that person's own computer, where Windows or macOS disk encryption (BitLocker, FileVault) protects it.

### Server settings

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | |
| `JCAM_DATA` | `/data` | Where everything is stored |
| `JCAM_PASSWORD` | – | An extra shared password the browser asks for before the sign-in page (any username). Not needed with accounts; leave it unset. |
| `JCAM_USER_QUOTA_MB` | `1024` | How much each member can upload (their own LMOUs and forms). Admins aren't limited. |
| `JCAM_USER_DOCS_MB` | `64` | How much each person's grievances, members and other saved records can take up. |
| `JCAM_SECRET_KEY` | – | The master key for encryption, at least 20 characters. See [Encryption](#encryption-docker). Keep a copy: data can't be opened without it. |
| `JCAM_SECRET_KEY_FILE` | – | Instead of `JCAM_SECRET_KEY`: a file holding the key, such as a Docker secret (`/run/secrets/…`). |
| `TZ` | UTC | Time zone used for the daily counts in Statistics, e.g. `America/Los_Angeles` |
| `JCAM_ACCOUNTS` | on | `off` turns user accounts off: one shared space, as before 1.4. Then protect it with `JCAM_PASSWORD`. |
| `JCAM_ALLOWED_HOSTS` | – | Comma-separated host names the server answers to (e.g. `jcam.example.org`). Recommended behind a reverse proxy. With accounts off and no password, the server answers only to IP addresses and local names unless the name is listed here. |
| `JCAM_TRUST_PROXY` | off | `1` behind a reverse proxy (Caddy, nginx, Traefik): each visitor's address is read from `X-Forwarded-For`, so sign-in limits apply per visitor instead of to the proxy. Only set it when nothing but the proxy can reach the app's port. |
| `ANTHROPIC_API_KEY` | – | Only with `JCAM_ACCOUNTS=off` or in the desktop app: turns on Claude. Ignored on a server with accounts, where each person adds their own key in Settings. |
| `JCAM_MODEL` | `claude-opus-5-5` | Claude model used unless a person chooses another in Settings |
| `OPENAI_BASE_URL`, `GEMINI_BASE_URL`, `ANTHROPIC_BASE_URL` | – | Send AI requests through a gateway instead. It receives people's API keys and text. |
| `JCAM_RESOURCES` | on | `off` hides the resources index, stops its daily fetch and turns off the MRS text search |
| `JCAM_MEANING` | on | `off` turns off Research's meaning search (and its one-time model download). Keyword research still works. |
| `JCAM_UPDATE_CHECK` | on | `off` stops the checks for new app versions and JCAM editions |

Without Compose:

```sh
docker run -d --name jcam -p 127.0.0.1:8080:8080 -v jcam-data:/data --read-only --cap-drop ALL --security-opt no-new-privileges ghcr.io/tet0r/jcam:latest
```

Back up regularly with **Settings → Admin → Download a full backup**. Keep the file somewhere safe, because it contains grievance details.

### From source

```sh
cd server && npm install && npm start     # http://localhost:8080
cd desktop && npm install && npm start    # desktop app in dev mode
cd desktop && npm run dist:win            # build the Windows portable + installer
```

To build a JCAM edition from the command line:

```sh
node tools/build-edition.mjs path/to/JCAM.pdf web/editions/jcam-2025-12.json
```

The JCAM's text is not part of this repository. Each install builds its own copy from the official PDF.

```
web/        browser app
server/     Node server: static files, JSON store, uploads, downloads, AI proxy
desktop/    Electron wrapper (portable .exe, installer, AppImage, dmg)
tools/      build-edition.mjs
starters/   grievance starters (.docx) added to the Grievances tab on first start
```

## License

MIT. Uses [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0) and the [Anthropic TypeScript SDK](https://github.com/anthropics/anthropic-sdk-typescript) (MIT).

// Copies the server and web app into desktop/app so electron-builder can package them.
// The parsed JCAM text (web/editions) is never packaged; the app downloads the PDF on first run.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const out = path.join(here, "app");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "server"), { recursive: true });
for (const f of ["server.js", "ai.js", "resources.js", "docx.js", "form8190.js", "embed.js", "research.js"]) fs.copyFileSync(path.join(root, "server", f), path.join(out, "server", f));
const { version } = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8"));
fs.writeFileSync(path.join(out, "server", "package.json"), JSON.stringify({ type: "module", version }));
const skip = [path.join("web", "editions"), path.join("web", "lib"), path.join("web", "auth.js"), path.join("web", "qr.js")]; // sign-in screens and their QR code: server accounts only
fs.cpSync(path.join(root, "web"), path.join(out, "web"), { recursive: true, filter: src => !skip.some(s => src.includes(s)) });
fs.cpSync(path.join(root, "starters"), path.join(out, "starters"), { recursive: true }); // bundled grievance starters
fs.cpSync(path.join(root, "forms"), path.join(out, "forms"), { recursive: true }); // bundled PS forms
console.log("staged", out);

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
fs.copyFileSync(path.join(root, "server", "server.js"), path.join(out, "server", "server.js"));
fs.writeFileSync(path.join(out, "server", "package.json"), JSON.stringify({ type: "module" }));
fs.cpSync(path.join(root, "web"), path.join(out, "web"), { recursive: true, filter: src => !src.includes(path.join("web", "editions")) });
console.log("staged", out);

// Prebuild an edition JSON from a JCAM PDF, using the same parser the app uses.
// Usage (from the repo root, after `npm install` in server/):
//   node tools/build-edition.mjs path/to/JCAM.pdf [web/editions/jcam-YYYY-MM.json]
// The output is the JCAM's text: keep it out of the public repository (web/editions/ is gitignored).
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(ROOT, "server", "package.json"));
const pdfjs = await import(pathToFileURL(require.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href);
const { parseJcam, editionTitleFromDoc } = await import(pathToFileURL(path.join(ROOT, "web", "parser.js")).href);

const [src, outArg] = process.argv.slice(2);
if (!src) { console.error("usage: node tools/build-edition.mjs <jcam.pdf> [out.json]"); process.exit(1); }

const data = new Uint8Array(await fs.readFile(src));
const fonts = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts").split(path.sep).join("/") + "/"; // pdf.js wants a trailing "/"
// fontExtraProperties keeps font names, which the parser needs to spot bold headings and margin references.
const doc = await pdfjs.getDocument({ data, isEvalSupported: false, fontExtraProperties: true, standardFontDataUrl: fonts }).promise;
const t0 = Date.now();
const ed = await parseJcam(doc, { onProgress: (i, n) => { if (i % 50 === 0 || i === n) process.stderr.write(`\rparsing page ${i}/${n}`); } });
process.stderr.write("\n");
ed.title = (await editionTitleFromDoc(doc)) || ed.title;
const out = outArg || path.join(ROOT, "web", "editions", "jcam-edition.json");
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, JSON.stringify(ed));
const arts = ed.chapters.filter(c => c.kind === "article").length;
console.log(`${ed.title}: ${ed.pages.length} pages, ${arts} articles, ${Date.now() - t0} ms -> ${out}`);

// Reads the text of a Word .docx file with no dependencies: a .docx is a zip of XML parts.
// Only word/document.xml, word/styles.xml and docProps/core.xml are read, each capped in size.
import zlib from "node:zlib";

const MAX_PART = 24 * 1024 * 1024; // uncompressed cap per part (guards against zip bombs)

function unzip(buf, wanted) {
  // End of central directory: last 22..65557 bytes
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad zip directory");
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), loc = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (!wanted.includes(name)) continue;
    if (usize > MAX_PART) throw new Error("document too large");
    if (loc + 30 > buf.length || buf.readUInt32LE(loc) !== 0x04034b50) throw new Error("bad zip entry");
    const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
    const data = buf.subarray(start, start + csize);
    if (method === 0) out[name] = data.toString("utf8");
    else if (method === 8) out[name] = zlib.inflateRawSync(data, { maxOutputLength: MAX_PART }).toString("utf8");
    else throw new Error("unsupported compression");
  }
  return out;
}

const ent = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  e = e.toLowerCase();
  if (e[0] === "#") { const c = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(c); } catch { return ""; } }
  return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e];
});

// Returns { title, paras: [{ text, style }], coreTitle }
export function readDocx(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    if (buf && buf.length > 8 && buf.readUInt32LE(0) === 0xe011cfd0) throw new Error("This is an old .doc file. Open it in Word and save it as .docx.");
    throw new Error("That isn't a .docx file.");
  }
  const parts = unzip(buf, ["word/document.xml", "word/styles.xml", "docProps/core.xml"]);
  let xml = parts["word/document.xml"];
  if (!xml) throw new Error("That .docx has no document text.");
  // style id -> name (e.g. "Heading1" -> "heading 1"), so headings are found in any language template
  const styles = {};
  for (const m of (parts["word/styles.xml"] || "").matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const nm = m[2].match(/<w:name\b[^>]*w:val="([^"]+)"/); styles[m[1]] = (nm ? nm[1] : m[1]).toLowerCase();
  }
  xml = xml.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, ""); // text boxes appear twice otherwise
  const paras = [];
  for (const m of xml.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const body = m[1] || "";
    const sid = (body.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/) || [])[1] || "";
    let text = "";
    for (const r of body.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) text += r[1] != null ? ent(r[1]) : r[2] === "tab" ? "\t" : "\n";
    text = text.replace(/[  ]+/g, " ").trim();
    const list = /<w:numPr>/.test(body) && !/<w:numId w:val="0"\s*\/>/.test(body); // numId 0 means "not a list"
    paras.push({ text: list && text ? "• " + text : text, style: styles[sid] || sid.toLowerCase() });
  }
  const core = parts["docProps/core.xml"] || "";
  const coreTitle = ent((core.match(/<dc:title>([^<]*)<\/dc:title>/) || [])[1] || "").trim();
  return { paras: paras.filter(p => p.text), coreTitle };
}

const GENERIC = /^(grievance starters?|grievance|starter|nalc|national association of letter carriers|template|draft|step [ab]|joint step a.*|informal step a|formal step a|page \d+.*)$/i;

// Picks a title: a Title/Heading paragraph near the top, else the file name, else the first short line.
export function pickTitle({ paras, coreTitle }, fileName) {
  const top = paras.slice(0, 8);
  const head = top.find(p => /^(title|heading ?1|heading ?2)$/.test(p.style) && p.text.length <= 160 && !GENERIC.test(p.text));
  if (head) return head.text;
  const fromFile = String(fileName || "").replace(/\.docx$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  if (fromFile && !/^(document|doc|untitled|new microsoft word document)\s*\d*$/i.test(fromFile)) return fromFile;
  if (coreTitle && !GENERIC.test(coreTitle) && !/^microsoft word/i.test(coreTitle)) return coreTitle;
  const first = top.find(p => p.text.length <= 160 && !GENERIC.test(p.text));
  return first ? first.text : "Untitled starter";
}

// ---- duplicate detection by title ----
const FILLER = new Set(["a", "an", "the", "of", "for", "and", "or", "to", "on", "in", "grievance", "grievances", "starter", "starters", "template", "copy", "final", "draft", "rev", "revised", "updated", "new", "version"]);
export function titleTokens(t) {
  return String(t || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\.docx?$/, "").replace(/&/g, " and ").replace(/\((\d+)\)/g, " ").replace(/\bv\d+\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").split(" ").filter(w => w && !FILLER.has(w));
}
export const titleKey = t => [...new Set(titleTokens(t))].sort().join(" ");

function lev(a, b) {
  if (a === b) return 0; const m = a.length, n = b.length; if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}

// "same": same words (any order, ignoring case, punctuation and filler like "grievance starter", "copy", "v2")
// "similar": nearly the same words, or a near-identical spelling
export function titleMatch(a, b) {
  const ka = titleKey(a), kb = titleKey(b);
  if (!ka || !kb) return null;
  if (ka === kb) return "same";
  const A = new Set(ka.split(" ")), B = new Set(kb.split(" "));
  const inter = [...A].filter(x => B.has(x)).length, jac = inter / (A.size + B.size - inter);
  const sa = titleTokens(a).join(" "), sb = titleTokens(b).join(" ");
  const ratio = 1 - lev(sa, sb) / Math.max(sa.length, sb.length);
  if ((jac >= 0.8 && Math.min(A.size, B.size) >= 2) || ratio >= 0.9) return "similar";
  return null;
}

// Builds a link index of the steward resources listed on fromatoarbitration.com.
// Only titles, categories and links are kept: the files themselves stay on the sites that host them.

export const SOURCE = { name: "From A to Arbitration", home: "https://fromatoarbitration.com/" };
export const COLLECTIONS = [
  { id: "handbooks", title: "Handbooks & manuals", url: "https://fromatoarbitration.com/handbooks-and-manuals/" },
  { id: "filebuilding", title: "File building", url: "https://fromatoarbitration.com/file-building/" },
  { id: "starters", title: "Grievance starters", url: "https://fromatoarbitration.com/grievance-starters/" },
  { id: "citations", title: "Citations", url: "https://fromatoarbitration.com/citations/" },
  { id: "lmous", title: "LMOU database", url: "https://fromatoarbitration.com/lmou-database/" },
];

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", diams: "♦" };
export const decode = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
const text = s => decode(String(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const FILE_EXT = /\.(pdf|docx?|xlsx?|pptx?|rtf|txt|jpe?g|png)(?:$|[?#])/i;
const FILE_HOST = /^(drive|docs)\.google\.com$|(^|\.)wsimg\.com$|(^|\.)website-editor\.net$|(^|\.)acrobat\.adobe\.com$|(^|\.)amazonaws\.com$/i;
const typeOf = u => { const m = FILE_EXT.exec(u.pathname); if (m) return m[1].toLowerCase().replace("jpeg", "jpg"); if (/docs\.google\.com$/.test(u.hostname)) return /spreadsheets/.test(u.pathname) ? "sheet" : "gdoc"; return "link"; };

export function parseCollection(html, pageUrl, pageTitle = "") {
  const norm = s => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const start = Math.max(0, html.indexOf('data-elementor-type="wp-page"'));
  let end = html.indexOf('data-elementor-type="footer"', start); if (end < 0) end = html.indexOf("<footer", start); if (end < 0) end = html.length;
  const c = html.slice(start, end);
  // Tokens in document order: section titles (accordion titles and headings), "♦ Branch …" paragraphs, and links.
  const re = /e-n-accordion-item-title-text">([\s\S]*?)<\/div>|<h([1-6])[^>]*>([\s\S]*?)<\/h\2>|<p>\s*(?:♦|&diams;|&#9830;)([\s\S]*?)<\/p>|<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const items = [], seen = new Set();
  let section = "", sub = "", group = "", topLevel = 0, m;
  while ((m = re.exec(c))) {
    if (m[1] !== undefined) { section = text(m[1]); sub = ""; group = ""; continue; }
    if (m[2] !== undefined) {
      const t = text(m[3]); if (!t || t.length > 120 || +m[2] === 1 || (pageTitle && norm(t) === norm(pageTitle))) continue; // skip the page's own title
      const lvl = +m[2]; // the first heading's level is the page's section level; deeper headings are sub-sections
      if (!topLevel) topLevel = lvl;
      if (lvl <= topLevel) { section = t; sub = ""; } else sub = t;
      group = ""; continue;
    }
    if (m[4] !== undefined) { // "♦ Branch 576 – Phoenix (source: …)": a branch heading whose links follow, inside it or in the next list
      group = text(m[4].split(/<a\s/i)[0]).replace(/\(source:?\s*$/i, "").replace(/[\s–—-]+$/, "").trim();
      re.lastIndex = m.index + 3; // re-scan the paragraph for its own links
      continue;
    }
    let u; try { u = new URL(decode(m[5]), pageUrl); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const internalPage = /(^|\.)fromatoarbitration\.com$/i.test(u.hostname) && !/\/wp-content\/uploads\//.test(u.pathname);
    if (internalPage || !(FILE_EXT.test(u.pathname) || FILE_HOST.test(u.hostname) || /\/app\/download\//.test(u.pathname))) continue;
    const title = text(m[6]); if (!title) continue;
    const key = u.href + "|" + title; if (seen.has(key)) continue; seen.add(key);
    items.push({ t: title, u: u.href, ty: typeOf(u), s: section, ...(sub ? { ss: sub } : {}), ...(group ? { g: group } : {}), h: u.hostname.replace(/^www\./, "") });
  }
  return items;
}

// ---- NALC Materials Reference System (MRS) ----
// The list of M-documents (number, date, summary) and the MRS index (topics with an entry for each
// document or award). Only text and links are kept: the PDFs stay on NALC's site.
export const MRS = {
  page: "https://nalc.org/workplace-issues/resources/materials-reference-system",
  list: "https://nalc.org/mrs/documents",
  docs: { id: "mrs", title: "NALC MRS documents", url: "https://nalc.org/workplace-issues/resources/materials-reference-system?tab=documents" },
  index: { id: "mrsindex", title: "NALC MRS index", url: "https://nalc.org/workplace-issues/resources/materials-reference-system?tab=entire" },
};
const okPdf = u => { try { const x = new URL(u); return x.protocol === "https:" && /(^|\.)(nalc\.org|amazonaws\.com)$/i.test(x.hostname) ? x.href : ""; } catch { return ""; } };
const clip = (s, n) => s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s;

// One page of https://nalc.org/mrs/documents as items.
export function mrsDocItems(list) {
  const out = [];
  for (const d of (list && list.documents) || []) {
    const num = /^M-\d{3,5}$/.test(d.number || "") ? d.number : ""; const u = okPdf(d.url);
    if (!num || !u) continue;
    const date = /^\d{4}-\d\d-\d\d$/.test(d.date || "") ? d.date : "";
    out.push({ t: num, u, ty: "pdf", s: date ? date.slice(0, 4) : "Undated", ...(date ? { dt: date } : {}), ...(d.summary ? { d: clip(text(d.summary).replace(/\uFFFD/g, "–"), 1200) } : {}), h: "nalc.org" });
  }
  return out;
}

// The MRS index page: <h2> topics, <h3> sub-topics, then entries like
// <p><a href="…/M00249.pdf"><strong>M-00249</strong></a><strong> Step 4 Settlement, July 9, 1982, …</strong></p><p>summary…</p>
export function parseMrsIndex(html) {
  const start = html.search(/<h2[^>]*>\s*<a id="_Toc/i); if (start < 0) return [];
  let end = html.indexOf("<footer", start); if (end < 0) end = html.length;
  const c = html.slice(start, end);
  const items = [];
  let topic = "", sub = "", cur = null, m;
  const flush = () => { if (cur) { if (cur.d) cur.d = clip(cur.d, 1200); items.push(cur); cur = null; } };
  const re = /<h([23])[^>]*>([\s\S]*?)<\/h\1>|<p[^>]*>([\s\S]*?)<\/p>/gi;
  while ((m = re.exec(c))) {
    if (m[1]) { flush(); const t = text(m[2]); if (m[1] === "2") { topic = t; sub = ""; } else sub = t; continue; }
    if (/^Using the Materials Reference System/i.test(topic)) continue; // the introduction
    const p = m[3];
    const lead = /^\s*(?:<a [^>]*><\/a>)?\s*<a\s[^>]*href="([^"]+)"[^>]*>\s*(?:<strong>)?\s*([CM]-\d{3,5})/i.exec(p);
    if (lead) {
      flush();
      const u = okPdf(decode(lead[1])); if (!u) continue;
      // The heading is the bold text after the number; some entries run the summary on in plain text instead.
      const after = p.slice(lead.index + lead[0].length).replace(/^[\s\S]*?<\/a>/, "");
      let head = text((after.match(/<strong>[\s\S]*?<\/strong>/gi) || []).join(" ")), rest = text(after.replace(/<strong>[\s\S]*?<\/strong>/gi, " "));
      if (!head) { const d = /^[\s,–—-]*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}, \d{4})[\s,–—-]*([\s\S]*)$/.exec(rest); if (d) { head = d[1]; rest = d[2]; } }
      if (!head && rest.length <= 140) { head = rest; rest = ""; }
      cur = { t: `${lead[2]} ${head}`.trim(), u, ty: "pdf", s: topic, ...(sub ? { ss: sub } : {}), ...(rest ? { d: rest } : {}), h: "nalc.org" };
      continue;
    }
    if (cur) { const t = text(p); if (t) cur.d = cur.d ? cur.d + " " + t : t; }
  }
  flush();
  return items;
}

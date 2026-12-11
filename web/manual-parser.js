// USPS manual / handbook PDF (ELM, M-39, M-41 …) -> structured JSON for the reader.
// These share one USPS layout: section numbers in the left margin (112.31, 512.24), body text in a
// column to their right, bold headings, lettered/numbered lists, running header and footer, and exhibits.
// Runs in the browser and in Node. parseManual(doc, { key, onProgress }) with a pdf.js PDFDocumentProxy.

const esc = s => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const BOLD = /Bold|Black|Heavy|Semi|Demi|(^|[-+])Bd|Bd$/i;
const SECNUM = /^\d{2,3}(?:\.\d+)*$/;           // 11, 112, 112.3, 512.24
const ENUM = /^(?:[a-z]{1,2}|\d{1,2}|[ivx]{1,5})\.$|^\((?:[a-z]{1,2}|\d{1,2}|[ivx]{1,5})\)$/;
const TERMINAL = /[.:;?!)\]”"’]$/;
export const secId = n => "s-" + n.replace(/\./g, "-");

async function pageLines(page) {
  await page.getOperatorList(); // makes fonts available in commonObjs
  const tc = await page.getTextContent();
  const H = page.getViewport({ scale: 1 }).height;
  const fonts = {};
  const isBold = id => { if (!(id in fonts)) { try { fonts[id] = BOLD.test(page.commonObjs.get(id).name || ""); } catch (e) { fonts[id] = false; } } return fonts[id]; };
  const items = [], foot = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const y = H - it.transform[5], x = it.transform[4], size = Math.abs(it.transform[0]) || Math.abs(it.transform[3]);
    if (y < 64 || y > H - 58) { foot.push({ t: it.str.trim(), y, x, b: isBold(it.fontName) }); continue; } // running header / footer
    items.push({ t: it.str, x, y, w: it.width || 0, size, b: isBold(it.fontName) });
  }
  // group into lines by baseline, then left to right
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of items) {
    let L = lines.length ? lines[lines.length - 1] : null;
    if (!L || Math.abs(it.y - L.y) > 2.5) { L = { y: it.y, items: [] }; lines.push(L); }
    L.items.push(it);
  }
  const out = [];
  for (const L of lines) {
    L.items.sort((a, b) => a.x - b.x);
    let num = null;
    // margin section number ("112.31") left of the text column
    if (L.items.length && L.items[0].x < 185 && SECNUM.test(L.items[0].t.trim()) && L.items.length > 1 && L.items[1].x - L.items[0].x > 14) num = L.items.shift().t.trim();
    if (!L.items.length) continue;
    const segs = []; let xEnd = null, gaps = 0;
    for (const it of L.items) {
      if (xEnd != null) {
        const gap = it.x - xEnd;
        if (gap > 14) { segs.push({ t: "\t", b: false }); gaps++; }
        else if (gap > 1.2 && !/\s$/.test(segs[segs.length - 1].t) && !/^\s/.test(it.t)) segs.push({ t: " ", b: false });
      }
      segs.push({ t: it.t, b: it.b }); xEnd = Math.max(xEnd ?? 0, it.x + it.w);
    }
    const sizes = L.items.map(i => i.size).sort((a, b) => a - b);
    const text = segs.map(s => s.t).join("");
    const last = segs[segs.length - 1];
    const soft = /[a-z]-$/.test(last.t) && !/\s/.test(last.t.slice(-2, -1));
    out.push({ y: L.y, x: L.items[0].x, size: sizes[sizes.length >> 1], segs, text, num, gaps, soft, allBold: segs.every(s => !s.t.trim() || s.b) });
  }
  // page label: the bare page number in the footer
  const pn = foot.filter(f => f.y > H - 58 && /^\d{1,4}$/.test(f.t));
  const footText = foot.filter(f => f.y > H - 58 && /\b(19|20)\d{2}\b/.test(f.t)).map(f => f.t);
  return { label: pn.length ? pn[0].t : null, lines: out, footText };
}

function segsToHtml(segs) {
  let h = "", open = false;
  for (const s of segs) {
    const t = s.t.replace(/[\t    ]/g, " ").replace(/­/g, "");
    if (!t) continue;
    if (s.b && t.trim() && !open) { h += "<b>"; open = true; }
    if (!s.b && t.trim() && open) { h += "</b>"; open = false; }
    h += esc(t);
  }
  if (open) h += "</b>";
  return h.replace(/<\/b>(\s*)<b>/g, "$1").replace(/\s+/g, " ").trim();
}

async function outline(doc) {
  const ol = (await doc.getOutline()) || [];
  const pageOf = async dest => {
    try { if (typeof dest === "string") dest = await doc.getDestination(dest); return dest ? await doc.getPageIndex(dest[0]) : null; } catch (e) { return null; }
  };
  const out = [];
  for (const o of ol) {
    const p = await pageOf(o.dest), t = (o.title || "").replace(/\s+/g, " ").trim();
    if (p == null || !t) continue;
    const subs = [];
    for (const s of o.items || []) { const sp = await pageOf(s.dest); if (sp != null) subs.push({ t: s.title.replace(/\s+/g, " ").trim(), p: sp }); }
    // contents / exhibit lists still bound the page ranges, but are not shown (the sidebar replaces them)
    out.push({ t, p, subs, skip: /^(contents|table of contents|cover|exhibits|list of exhibits)$/i.test(t) });
  }
  return out;
}

const lvlOf = n => Math.max(1, n.replace(/\./g, "").length - 1); // 11→1, 112→2, 112.3→3, 512.24→4

export async function parseManual(doc, { key = "manual", onProgress } = {}) {
  const N = doc.numPages;
  const pages = [];
  for (let i = 0; i < N; i++) { pages.push(await pageLines(await doc.getPage(i + 1))); if (onProgress) onProgress(i + 1, N); }
  const labels = pages.map((p, i) => p.label || "pdf" + (i + 1));
  let chapters = await outline(doc);
  chapters = chapters.filter((c, i) => !chapters.slice(i + 1).some(d => d.p === c.p)); // two bookmarks on one page: keep the later, more specific one
  if (!chapters.length) chapters = [{ t: "Manual", p: 0, subs: [] }];
  const sorted = [...chapters].sort((a, b) => a.p - b.p);
  sorted.forEach((c, i) => { c.end = i + 1 < sorted.length ? sorted[i + 1].p : N; if (c.end <= c.p) c.end = c.p + 1; });
  // edition text from the footers ("September 2022", "Updated With Postal Bulletin Revisions Through …")
  const ft = {}; for (const p of pages) for (const t of p.footText) ft[t] = (ft[t] || 0) + 1;
  const edition = (Object.entries(ft).sort((a, b) => b[1] - a[1])[0] || [""])[0].replace(/^Handbook\s+[A-Z]+-\d+,?\s*/i, "")
    .replace(/^Updated? With Postal Bulletin Revisions Through\s+/i, "updated through ").trim();

  const result = { v: 1, kind: "manual", key, edition, pages: labels, chapters: [] };
  const used = new Set();
  for (const ch of chapters) {
    if (ch.skip) continue;
    const m = ch.t.match(/^(\d{1,2})\s+(.+)$/);
    const C = { id: m ? "c" + m[1] : "f-" + ch.t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), num: m ? m[1] : null, title: m ? m[2] : ch.t, kind: m ? "chapter" : "front", page: labels[ch.p], sub: [], blocks: [] };
    let para = null, prev = null;
    const front = !m;
    const flush = () => {
      if (!para) return;
      const after = para.after;
      emit();
      if (after) C.blocks.push(after); // page marker for a paragraph that ran onto the next page
    };
    const emit = () => {
      const b = { k: para.k, pg: para.pg };
      if (para.k === "row") b.cells = para.cells; else { b.h = segsToHtml(para.segs); if (!b.h || /(\s?\.){8,}/.test(b.h)) { para = null; return; } } // dot leaders = a contents line
      if (para.num) { b.n = para.num; const id = secId(para.num); if (!front && !used.has(id)) { used.add(id); b.id = id; } }
      if (para.lvl) b.lvl = para.lvl;
      if (b.k === "h") {
        const plain = b.h.replace(/<[^>]+>/g, "");
        b.id = b.id || ("h-" + C.id + "-" + C.blocks.length);
        const l = para.num ? lvlOf(para.num) : 2;
        if (l <= 3 && plain.length < 110) C.sub.push({ id: b.id, t: (para.num ? para.num + " " : "") + plain, l: Math.min(2, Math.max(1, l - 1)) });
      }
      C.blocks.push(b); para = null;
    };
    for (let pi = ch.p; pi < ch.end; pi++) {
      const pg = pages[pi], label = labels[pi];
      if (para) para.after = { k: "pg", pg: label }; else C.blocks.push({ k: "pg", pg: label });
      let first = true;
      for (const L of pg.lines) {
        const t = L.text.trim();
        if (pi === ch.p && L.size >= 15) { flush(); prev = null; continue; } // chapter title on its first page
        const heading = L.allBold && L.size >= 10.4 && t.length < 140 && !ENUM.test(t.split(/\s|\t/)[0]);
        const firstSeg = L.segs[0].t.trim();
        const isEnum = ENUM.test(firstSeg) && L.segs.length > 1;
        const tabular = L.gaps >= 2 && !isEnum;
        let brk;
        if (!para) brk = true;
        else if (para.k === "h" && heading && !L.num && !first && L.y - prev.y < L.size * 1.6 && Math.abs(L.size - para.size) < 0.6) brk = false; // heading wrapped onto a second line
        else if (L.num || heading || para.k === "h" || tabular || para.k === "row" || isEnum) brk = true;
        else if (first) brk = TERMINAL.test(para.last) && !para.soft;
        else {
          const gap = L.y - prev.y;
          brk = gap > L.size * 1.75 || gap < -2 || L.x < para.x0 - 6 || Math.abs(L.size - para.size) > 1.2;
        }
        if (para && !brk) {
          if (!para.soft) para.segs.push({ t: " ", b: false });
          else { const s = para.segs[para.segs.length - 1]; para.segs[para.segs.length - 1] = { ...s, t: s.t.replace(/-$/, "") }; }
          para.segs.push(...L.segs.map(s => s.t === "\t" ? { t: " ", b: false } : s));
        } else {
          flush();
          if (tabular) {
            para = { k: "row", cells: L.text.split("\t").map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean), pg: label, num: L.num };
            flush(); prev = L; first = false; continue;
          }
          let segs = L.segs.map(s => s.t === "\t" ? { t: " ", b: false } : s), lvl = 0, k = heading ? "h" : "p";
          if (isEnum) { k = "li"; lvl = L.x >= 235 ? 3 : L.x >= 210 ? 2 : 1; segs = [{ t: firstSeg + " ", b: false }, ...L.segs.slice(1).filter(s => s.t !== "\t")]; }
          para = { k, segs, pg: label, num: L.num, x0: isEnum ? L.x + 20 : L.x, size: L.size, lvl };
        }
        para.last = t; para.soft = L.soft; prev = L; first = false;
      }
    }
    flush();
    // outline sub-entries ("11 Introduction") are the top level of the sidebar when headings didn't produce them
    for (const s of ch.subs) {
      const sm = s.t.match(/^(\d{2,3})\s+/);
      if (sm && !C.sub.some(x => x.id === secId(sm[1]))) {
        const target = C.blocks.find(b => b.id === secId(sm[1]));
        if (target) C.sub.push({ id: target.id, t: s.t, l: 1 });
      }
    }
    // keep sidebar in document order
    const order = new Map(C.blocks.map((b, i) => [b.id, i]));
    C.sub.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    result.chapters.push(C);
  }
  return result;
}

// JCAM PDF -> structured edition JSON.
// Runs in the browser (app import) and in Node (build of the bundled edition), so both stay identical.
// parseJcam(doc, {onProgress}) where doc is a loaded pdf.js PDFDocumentProxy.

const esc = s => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TERMINAL = /[.:;?!)\]”"’]$/;
const ENUM = /^(\(?[A-Za-z0-9]{1,4}[.)]\s|\([a-z0-9]{1,4}\)\s)/;

async function pageLines(page) {
  await page.getOperatorList(); // makes fonts available in commonObjs
  const tc = await page.getTextContent();
  const H = page.getViewport({ scale: 1 }).height;
  const fontCache = {};
  const fontName = id => {
    if (!(id in fontCache)) { try { fontCache[id] = page.commonObjs.get(id).name || ""; } catch (e) { fontCache[id] = ""; } }
    return fontCache[id];
  };
  let label = null;
  const lines = [], anchors = [];
  let cur = null;
  for (const it of tc.items) {
    if (!it.str) continue;
    const y = H - it.transform[5], x = it.transform[4], size = Math.abs(it.transform[0]) || Math.abs(it.transform[3]);
    const w = it.width || 0;
    if (y < 64) { // running header / footer band
      const m = it.str.trim().match(/^(?:Page\s+)?([A-Za-z]*-?\d+-\d+|[A-Za-z]+-\d+)$/);
      if (m && !/August|June/.test(it.str)) label = m[1];
      continue;
    }
    const fn = fontName(it.fontName);
    const bold = /Bold|Black|Heavy|Semibold/i.test(fn);
    if (x < 170 && size < 11 && bold) { // margin reference label ("8.4", "Formal Step A (c)")
      if (it.str.trim()) anchors.push({ text: it.str.trim(), y });
      continue;
    }
    if (cur && Math.abs(y - cur.y) < 2.5) {
      const gap = x - cur.xEnd;
      if (it.str.trim()) {
        if (gap > 18 && cur.segs.length) cur.segs.push({ t: "\t", b: false });
        else if (gap > 1.2 && !/\s$/.test(cur.text) && !/^\s/.test(it.str)) cur.segs.push({ t: " ", b: false });
      }
      cur.segs.push({ t: it.str, b: bold });
      cur.text += it.str; cur.xEnd = Math.max(cur.xEnd, x + w);
      if (it.str.trim()) cur.sizes.push(size);
    } else {
      if (!it.str.trim() && !cur) continue;
      cur = { y, x, xEnd: x + w, segs: [{ t: it.str, b: bold }], text: it.str, sizes: it.str.trim() ? [size] : [] };
      lines.push(cur);
    }
  }
  const out = [];
  for (const l of lines) {
    // trim leading blank segs, compute first real x
    while (l.segs.length && !l.segs[0].t.trim()) l.segs.shift();
    if (!l.segs.length) continue;
    l.text = l.segs.map(s => s.t).join("");
    l.size = l.sizes.length ? l.sizes.sort((a, b) => a - b)[l.sizes.length >> 1] : 10;
    // soft hyphen at line end shows as a separate "-" item
    const last = l.segs[l.segs.length - 1];
    l.soft = last.t === "-" || /­$/.test(last.t);
    if (l.soft) l.segs.pop();
    l.allBold = l.segs.every(s => !s.t.trim() || s.b);
    out.push(l);
  }
  return { label, lines: out, anchors };
}

function segsToHtml(segs) {
  let h = "", open = false;
  for (const s of segs) {
    const t = s.t.replace(/[    ]/g, " ").replace(/­/g, "");
    if (!t) continue;
    if (s.b && t.trim() && !open) { h += "<b>"; open = true; }
    if (!s.b && t.trim() && open) { h += "</b>"; open = false; }
    h += esc(t);
  }
  if (open) h += "</b>";
  return h.replace(/<\/b>(\s*)<b>/g, "$1").replace(/\s+/g, " ").trim();
}

async function outlineChapters(doc) {
  const ol = (await doc.getOutline()) || [];
  const flat = [];
  const pageOf = async dest => {
    try {
      if (typeof dest === "string") dest = await doc.getDestination(dest);
      if (!dest) return null;
      return await doc.getPageIndex(dest[0]);
    } catch (e) { return null; }
  };
  for (const o of ol) {
    if (o.items && o.items.length && !/^Article\s+\d+/i.test(o.title)) {
      for (const c of o.items) flat.push({ title: c.title, p: await pageOf(c.dest) });
    } else flat.push({ title: o.title, p: await pageOf(o.dest) });
  }
  return flat.filter(c => c.p != null && !/^(cover|table of contents|contents)$/i.test(c.title.trim()));
}

function chapterMeta(title) {
  const t = title.replace(/\s+/g, " ").trim();
  const m = t.match(/^Article\s+(\d+)\s*[—–-]?\s*(.*)$/i);
  if (m) return { id: "a" + m[1], num: m[1], title: m[2], kind: "article" };
  const slug = t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "part";
  const kind = /index/i.test(t) ? "index" : /glossary/i.test(t) ? "glossary" : "front";
  return { id: slug, num: null, title: t.replace(/-\d+$/, ""), kind };
}

// The first pages are a scanned cover letter and decorative covers. Drop the scanner's
// misreads of the signatures, mend the signer's name, and join cover words that came
// out one heading per line into a single heading.
function tidyFront(C) {
  const plain = b => (b.h || "").replace(/<[^>]+>/g, "");
  const out = [];
  for (const b of C.blocks) {
    if (b.k === "pg") { out.push(b); continue; }
    const t = plain(b).trim();
    if (!/[A-Za-z]{3}/.test(t) || (t.length < 20 && /[~{}|\\]/.test(t))) continue; // signature scan noise
    if (b.h) b.h = b.h.replace(/\bMich\w*:?\s*~?\s*\.?\s*(?=Elston\b)/, "Michael J. ").replace(/\s+~\s+/g, " ").replace(/\s+([,.])/g, "$1");
    const last = out[out.length - 1];
    if (b.k === "h" && last && last.k === "h" && last.pg === b.pg) { last.h = plain(last) + " " + t; continue; }
    out.push(b);
  }
  C.blocks = out;
  C.sub = out.filter(b => b.k === "h" && b.id && plain(b).length <= 60).map(b => ({ id: b.id, t: plain(b).replace(/:$/, ""), l: 1 }));
}

export async function parseJcam(doc, { onProgress } = {}) {
  const N = doc.numPages;
  let chapters = await outlineChapters(doc);
  const pages = [];
  for (let i = 0; i < N; i++) {
    pages.push(await pageLines(await doc.getPage(i + 1)));
    if (onProgress) onProgress(i + 1, N);
  }
  if (!chapters.some(c => /^Article/i.test(c.title))) { // no usable outline: find 16pt "Article N" titles
    chapters = [];
    pages.forEach((pg, i) => {
      const l = pg.lines.find(l => l.size >= 14.5 && /^Article\s+\d+/.test(l.text.trim()));
      if (l) chapters.push({ title: l.text.replace(/\t/g, " ").trim(), p: i });
    });
  }
  // page ranges in page order
  const sorted = [...chapters].sort((a, b) => a.p - b.p);
  sorted.forEach((c, i) => { c.end = i + 1 < sorted.length ? sorted[i + 1].p : N; if (c.end <= c.p) c.end = c.p + 1; });

  const labels = pages.map((p, i) => p.label || "pdf" + (i + 1));
  const result = { v: 1, title: "JCAM", pages: labels, chapters: [] };

  for (const ch of chapters) {
    const meta = chapterMeta(ch.title);
    const C = { ...meta, page: labels[ch.p], sub: [], blocks: [] };
    const cover = meta.kind === "front" && ch.p === 0; // the pages before the Introduction
    const isArt = meta.kind === "article", tabular = meta.kind !== "article" && meta.kind !== "front";
    let para = null, prev = null, curRef = meta.num ? meta.num : null, pendingAnchors = [];
    const usedIds = new Set();
    const flush = () => {
      if (!para) return;
      const html = segsToHtml(para.segs);
      if (html) {
        const b = { k: para.k, h: html, pg: para.pg };
        if (para.ref) b.r = para.ref;
        if (para.id) b.id = para.id;
        if (para.cells) { b.k = "row"; b.cells = para.cells; b.lvl = para.lvl; delete b.h; }
        // headings
        const plain = html.replace(/<[^>]+>/g, "");
        if (b.k === "c" && para.allBold && /^Section\s+\d+/i.test(plain)) {
          b.k = "sec";
          const sid = (b.id || ("s-" + C.id + "-" + C.blocks.length));
          b.id = sid; C.sub.push({ id: sid, t: plain, l: 1 });
        } else if (para.allBold && plain.length < 160 && b.k !== "row") {
          b.k = "h"; b.id = b.id || ("h-" + C.id + "-" + C.blocks.length);
          const lastSub = C.sub[C.sub.length - 1];
          if (/^Re:/i.test(plain) && lastSub && lastSub.mou) { lastSub.t = "MOU " + plain; delete lastSub.mou; }
          else if (/^(MEMORANDUM OF UNDERSTANDING|LETTER OF INTENT|Memorandum of Understanding|Letter of Intent)/.test(plain)) {
            const t = /^letter/i.test(plain) ? "Letter of Intent" : "MOU";
            C.sub.push({ id: b.id, t, l: 1, mou: true });
          }
          else if (plain.length < 90 && !/^\d+\.\s/.test(plain) && !(/\.$/.test(plain) && plain.length > 50)) C.sub.push({ id: b.id, t: plain.replace(/:$/, ""), l: 1 });
        } else if ((b.k === "e" || b.k === "q") && /^<b>[^<]{2,90}<\/b>/.test(html)) {
          const head = html.match(/^<b>([^<]+)<\/b>/)[1].replace(/&amp;/g, "&").replace(/&#39;/g, "'").trim();
          b.id = b.id || ("t-" + C.id + "-" + C.blocks.length);
          C.sub.push({ id: b.id, t: head.replace(/[.:]$/, ""), l: 2 });
        }
        C.blocks.push(b);
      }
      para = null;
    };
    for (let pi = ch.p; pi < ch.end; pi++) {
      const pg = pages[pi], label = labels[pi];
      if (cover) flush(); // the cover letter and cover pages don't carry paragraphs over
      C.blocks.push({ k: "pg", pg: label });
      if (isArt) for (const a of pg.anchors) {
        const m = a.text.match(/^(\d{1,2}\.\d{1,2}(?:\.[A-Za-z0-9]{1,3})*)$/);
        if (m) pendingAnchors.push({ ref: m[1], y: a.y });
      }
      pendingAnchors.sort((a, b) => a.y - b.y);
      let firstOnPage = true;
      for (const L of pg.lines) {
        // title line of the chapter
        if (L.size >= 14.5) { flush(); prev = null; if (!isArt) { para = { k: "h", segs: L.segs, pg: label, allBold: true }; flush(); } continue; }
        const k = L.size < 10.8 ? "c" : L.size < 14 ? "e" : "h";
        const startsBullet = /^[•▪●◦\-–]\s/.test(L.text.trim()) && L.text.trim()[0] !== "-" || /^[•▪●◦]/.test(L.text.trim());
        let brk = false;
        if (tabular && L.text.includes("\t")) {
          flush();
          const cells = L.segs.map(s => s.t).join("").split("\t").map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);
          para = { k: "row", segs: L.segs, cells, lvl: L.x > 100 ? 1 : 0, pg: label };
          flush(); prev = L; firstOnPage = false; continue;
        }
        if (!para) brk = true;
        else if (para.k0 !== k) brk = true;
        else if (firstOnPage) brk = TERMINAL.test(para.lastText.trim()) && !para.lastSoft;
        else {
          const lh = L.size * 1.2, gap = L.y - prev.y;
          if (gap > lh * 1.3 || gap < -2) brk = true;
          else if (startsBullet) brk = true;
          else if (para.lines === 1 && para.allBold && !L.allBold && /^(Section|Article)\s+\d+/.test(para.lastText.trim())) brk = true;
          else if (para.bullet && L.x >= para.x0 - 2) brk = false;
          else if (L.x < para.x0 - 6 && para.x0 >= 186 && k === "e") brk = true; // quote block ended
          else if (L.x > prev.x + 6 && k === "e" && L.x >= 186 && para.x0 < 186) brk = true; // quote block began
          else if (L.x > prev.x + 6 && (TERMINAL.test(para.lastText.trim()) || ENUM.test(L.text.trim()))) brk = true;
        }
        if (para && !brk) {
          // continue paragraph
          const tail = para.segs[para.segs.length - 1];
          if (para.lastSoft) { /* join directly */ }
          else if (/-$/.test(para.lastText) && /[a-z]-$/.test(para.lastText)) { /* hyphenated compound: no space */ }
          else para.segs.push({ t: " ", b: tail ? tail.b : false });
          para.segs.push(...L.segs);
        } else {
          flush();
          let kind = k;
          if (k === "e" && startsBullet) kind = "li";
          else if (k === "e" && L.x >= 186) kind = "q";
          para = { k: kind, k0: k, segs: [...L.segs], pg: label, x0: L.x, bullet: startsBullet, allBold: true };
          if (startsBullet) { para.segs[0] = { ...para.segs[0], t: para.segs[0].t.replace(/^[•▪●◦]\s*/, "") }; para.x0 = L.x + 6; }
          // attach margin anchors at or above this line
          const here = pendingAnchors.filter(a => a.y <= L.y + 8);
          if (here.length) {
            pendingAnchors = pendingAnchors.filter(a => a.y > L.y + 8);
            const a = here[here.length - 1];
            curRef = a.ref;
            // anchor at the section level (a11-6) the first time, then at the full label (a11-6-A)
            const parts = a.ref.split(".");
            for (const id of ["a" + parts.slice(0, 2).join("-"), "a" + parts.join("-")]) {
              if (!usedIds.has(id)) { usedIds.add(id); para.id = id; break; }
            }
          }
          para.ref = curRef;
        }
        para.allBold = para.allBold && L.allBold;
        para.lines = (para.lines || 0) + 1;
        para.lastText = L.text; para.lastSoft = L.soft;
        prev = L; firstOnPage = false;
      }
      // anchors left unattached at the bottom of a page carry over
    }
    flush();
    if (cover) tidyFront(C);
    C.sub.forEach(s => delete s.mou);
    result.chapters.push(C);
  }
  return result;
}

export async function editionTitleFromDoc(doc) {
  try {
    const p = await doc.getPage(Math.min(doc.numPages, 20));
    const tc = await p.getTextContent();
    const f = tc.items.map(i => i.str).find(s => /Joint Contract Administration Manual\s*-\s*\w+\s+\d{4}/.test(s));
    if (f) return "JCAM " + f.split("-").pop().trim();
  } catch (e) { }
  return "JCAM";
}

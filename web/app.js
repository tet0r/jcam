import { TEMPLATES } from "./templates.js";
import { matchTopics } from "./phrasebook.js";
import { deadlines as dlCalc, nextDeadline, statusFor, STEPS, OUTCOMES, STATUSES, DONE_STATUSES, dayKey, startsAtFormalA } from "./deadlines.js";
import { parseJcam, editionTitleFromDoc } from "./parser.js";
import { detectSelfhost, makeCaps, shFetch } from "./selfhost.js";
import { parseManual, secId } from "./manual-parser.js";
import { buildDocx, zipBlob } from "./docx-writer.js";
import { snapshot, record, addEvent, histText } from "./history.js";
import { packetNamer } from "./packet.js";
import { guideTopics } from "./guide.js";
import { trends } from "./trends.js";

{
// ---------- theme: light / dark / system ----------
const THEME_KEY = "jcam.theme";
function applyTheme() {
  let t = "system"; try { t = localStorage.getItem(THEME_KEY) || "system"; } catch (e) { }
  const root = document.documentElement;
  if (t === "light" || t === "dark") { if (root.getAttribute("data-theme") !== t) root.setAttribute("data-theme", t); }
  else if (root.hasAttribute("data-theme") && root.dataset.ours) root.removeAttribute("data-theme");
  root.dataset.ours = t === "system" ? "" : "1";
}
applyTheme();
new MutationObserver(() => { let t = "system"; try { t = localStorage.getItem(THEME_KEY) || "system"; } catch (e) { } if ((t === "light" || t === "dark") && document.documentElement.getAttribute("data-theme") !== t) applyTheme(); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

// ---------- small helpers ----------
const $ = (s, r = document) => r.querySelector(s);
// The article list sits right under the header, whatever height the header has.
{ const hdr = document.querySelector("header.top"); if (hdr) new ResizeObserver(() => document.documentElement.style.setProperty("--hdr", hdr.offsetHeight + "px")).observe(hdr); }
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const strip = h => h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
};
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2600); }
let modalFrom = null;
const behind = on => $$("header.top, .frame").forEach(x => { x.inert = on; }); // while a window is open, the page behind it is out of reach
function modal(html, onMount) { const c = $("#mcard").cloneNode(false); $("#mcard").replaceWith(c); c.innerHTML = html; /* a fresh card each time, so the last window's click handlers go with it */ if (!$("#modal").classList.contains("on")) modalFrom = document.activeElement; $("#modal").classList.add("on"); behind(true); onMount && onMount(c); const f = $("#mcard [autofocus]") || $("#mcard button"); f && f.focus(); }
function closeModal() { if (!$("#modal").classList.contains("on")) return; $("#modal").classList.remove("on"); behind(false); if (modalFrom && modalFrom.isConnected) modalFrom.focus({ preventScroll: true }); modalFrom = null; }
$("#modal").addEventListener("click", e => { if (e.target.id === "modal" || e.target.closest("[data-close]")) closeModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") { closeModal(); document.body.classList.remove("drawer"); moreMenu(false); } });
function copyOld(text) { // browsers offer the clipboard only on https and localhost; this older way also works on a home server's http address
  const t = document.createElement("textarea"), was = document.activeElement; t.value = text; t.readOnly = true; t.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;min-height:0;opacity:0";
  ($("#modal").classList.contains("on") ? $("#mcard") : document.body).append(t); t.focus({ preventScroll: true }); t.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch (e) { }
  t.remove(); if (was && was.isConnected) was.focus({ preventScroll: true }); return ok;
}
async function copy(text) { try { if (navigator.clipboard) await navigator.clipboard.writeText(text); else if (!copyOld(text)) throw 0; toast("Copied"); } catch (e) { modal(`<h3>Copy this text</h3><textarea style="min-height:240px" readonly>${esc(text)}</textarea><div class="row" style="margin-top:10px"><button class="btn" data-close>Close</button></div>`, c => c.querySelector("textarea").select()); } }
const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const pDate = s => { if (!s) return null; const [y, m, d] = s.split("-").map(Number); return y ? new Date(y, m - 1, d) : null; };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fDate = d => d ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "";
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---------- capabilities (all optional) ----------
const CL = window.claude && typeof window.claude.use === "function" ? window.claude : null;
let SH = null; // self-hosted adapter (Docker / desktop)
// Usage counts for the admin's Statistics (Docker server with accounts only): feature names and counts, nothing you typed.
const track = (() => {
  let q = {}, t = null;
  const send = keepalive => { t = null; const e = q; q = {}; if (Object.keys(e).length) shFetch("api/stats", { method: "POST", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ e }) }).catch(() => { }); };
  addEventListener("pagehide", () => { if (t) { clearTimeout(t); send(true); } });
  return (name, n = 1) => {
    if (!SH || !SH.health.accounts || !SH.health.user) return;
    q[name] = (q[name] || 0) + n;
    if (!t) t = setTimeout(() => send(false), 20000);
  };
})();
// The AI service in use: each person connects their own (Claude, ChatGPT or Gemini) in Settings.
const aiName = () => SH && SH.health.aiUse ? SH.health.aiUse.name : "Claude";
const aiCompany = () => SH && SH.health.aiUse ? SH.health.aiUse.company : "Anthropic";
const aiErr = err => err && ["rate_limited", "billing", "not_granted", "no_model", "refused"].includes(err.code) && err.message ? err.message : `${aiName()} couldn't answer right now. Try again.`;
const cap = name => SH ? Promise.resolve(SH[name] || null) : CL ? CL.use(name).catch(() => null) : Promise.resolve(null);
const S = { db: null, uid: null, canEdit: null, assets: null, sample: null, sampleImages: false, downloads: null, builtinOk: true };
const OFFICIAL_PDF = "https://assets.cms.nalc.org/workplace-issues/body/2025-JCAM.pdf";
const EMPTY_ED = { v: 1, title: "No JCAM loaded", pages: [], chapters: [] };

// ---------- edition state ----------
let ED = null, EDKEY = "builtin";
const IX = { idMap: new Map(), pageMap: new Map(), chById: new Map(), docs: [] };
let curCh = -1, hlTerms = null;

// ---------- USPS manuals (read from PDFs each install downloads; no copies ship with the app) ----------
const MANUALS = [
  { key: "elm", short: "ELM", title: "Employee and Labor Relations Manual", url: "https://fromatoarbitration.com/wp-content/uploads/2024/06/ELM-employee-labor-relations-manual.pdf" },
  { key: "m39", short: "M-39", title: "Management of Delivery Services", url: "https://fromatoarbitration.com/wp-content/uploads/2022/04/M-39.pdf" },
  { key: "m41", short: "M-41", title: "City Delivery Carriers Duties and Responsibilities", url: "https://fromatoarbitration.com/wp-content/uploads/2022/04/M-41.pdf" }
];
const manInfo = k => MANUALS.find(m => m.key === k);
const MAN = {};          // key -> { key, info, ed, ix, rec }
let BOOK = "jcam";       // which book the reader shows
const bk = () => BOOK !== "jcam" && MAN[BOOK] ? MAN[BOOK] : { key: "jcam", ed: ED, ix: IX };
const bookHref = (key, id) => key === "jcam" ? "#" + id : `#m/${key}/${id}`;
const NOSEARCH = /index|update notice|transmittal/i; // still readable, but kept out of search results
function prepareManual(key, ed, rec) {
  const ix = { idMap: new Map(), pageMap: new Map(), chById: new Map(), docs: [] };
  ed.chapters.forEach((c, ci) => {
    ix.chById.set(c.id, ci);
    let last = "";
    c.blocks.forEach((b, bi) => {
      if (b.h) b.h = b.h.replace(/<(?!\/?b>)/g, "&lt;");
      if (b.n) last = b.n;
      if (b.k !== "pg") b.r = b.n || last; // section the paragraph belongs to
      if (b.id) ix.idMap.set(b.id, { ci, bi });
      if (b.k === "pg" && !ix.pageMap.has(b.pg)) ix.pageMap.set(b.pg, { ci, bi });
      const t = b.h ? strip(b.h) : b.cells ? b.cells.join(" · ") : "";
      if (t && b.k !== "pg" && !NOSEARCH.test(c.title)) ix.docs.push({ src: "m", mk: key, ci, bi, k: "m", t, lt: t.toLowerCase() });
    });
  });
  MAN[key] = { key, info: manInfo(key), ed, ix, rec: rec || {}, secs: [...ix.idMap.keys()].filter(id => id.startsWith("s-")).length };
  renderBookPicker();
}
function manRef(key, num) { // most specific section that exists: 513.361 -> 513.36 -> 513.3 -> 513
  const M = MAN[key];
  if (!M) return secId(num);
  for (let s = num; s.replace(/\./g, "").length >= 2; s = s.slice(0, -1).replace(/\.$/, "")) if (M.ix.idMap.has(secId(s))) return secId(s);
  return null;
}
const manChLabel = c => c.num ? `Chapter ${c.num}` : c.title;
const manEdLabel = k => { const M = MAN[k]; return M ? `${M.info.short}${M.ed.edition ? " (" + M.ed.edition + ")" : ""}` : (manInfo(k) || {}).short || k; };
function renderBookPicker() { // above the article list, and in the top bar on phones, where that list is a drawer
  const loaded = MANUALS.filter(m => MAN[m.key]);
  const html = `<option value="jcam">${esc(ED && ED.title ? ED.title : "JCAM")}</option>` + loaded.map(m => `<option value="${m.key}">${esc(m.short)} — ${esc(m.title)}</option>`).join("") + `<option value="add">${loaded.length === MANUALS.length ? "Manage manuals…" : "+ Add the ELM, M-39, M-41…"}</option>`;
  for (const s of document.querySelectorAll(".bookpick")) { s.innerHTML = html; s.value = BOOK; }
}

function prepare(ed) {
  IX.idMap.clear(); IX.pageMap.clear(); IX.chById.clear(); IX.docs = [];
  ed.chapters.forEach((c, ci) => {
    IX.chById.set(c.id, ci);
    c.blocks.forEach((b, bi) => {
      if (b.h) b.h = b.h.replace(/<(?!\/?b>)/g, "&lt;"); // only <b> markup survives
      if (b.id) IX.idMap.set(b.id, { ci, bi });
      if (b.k === "pg" && !IX.pageMap.has(b.pg)) IX.pageMap.set(b.pg, { ci, bi });
      const t = b.h ? strip(b.h) : b.cells ? b.cells.join(" · ") : "";
      if (t && b.k !== "pg") IX.docs.push({ src: "j", ci, bi, k: b.k === "c" || b.k === "sec" ? "c" : "e", t, lt: t.toLowerCase() });
    });
  });
  ED = ed;
  $("#edBadge").textContent = ed.title || "JCAM";
  renderBookPicker();
  const fa = $("#fArt");
  fa.innerHTML = `<option value="">All articles</option>` + ed.chapters.map((c, i) => `<option value="${i}">${c.num ? "Art. " + esc(c.num) + " — " : ""}${esc(c.title)}</option>`).join("");
  renderRail();
}
function chLabel(c) { return c.kind === "article" ? `Article ${c.num}` : c.title; }

async function fetchJson(url, onProg) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("HTTP " + r.status);
  if (!r.body || !onProg) return r.json();
  const total = +r.headers.get("Content-Length") || 0, rd = r.body.getReader(), parts = [];
  let got = 0;
  for (; ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProg(got, total); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}

// IndexedDB for device-only editions
const idb = {
  open() { return new Promise((res, rej) => { const r = indexedDB.open("jcam-reader", 1); r.onupgradeneeded = () => r.result.createObjectStore("editions"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async put(k, v) { const d = await this.open(); return new Promise((res, rej) => { const t = d.transaction("editions", "readwrite"); t.objectStore("editions").put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); },
  async get(k) { const d = await this.open(); return new Promise((res, rej) => { const r = d.transaction("editions").objectStore("editions").get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async del(k) { const d = await this.open(); return new Promise(res => { const t = d.transaction("editions", "readwrite"); t.objectStore("editions").delete(k); t.oncomplete = res; t.onerror = res; }); }
};

// ---------- rail ----------
function renderRail() {
  const f = $("#railq").value.trim().toLowerCase();
  const out = [], B = bk();
  $("#railq").placeholder = B.key === "jcam" ? "Filter articles" : `Filter ${B.info.short} sections`;
  B.ed.chapters.forEach((c, i) => {
    const subs = c.kind === "index" ? [] : c.sub;
    const tMatch = !f || ((B.key === "jcam" ? chLabel(c) : "") + " " + c.title).toLowerCase().includes(f);
    const subM = f ? subs.filter(s => s.t.toLowerCase().includes(f)) : [];
    if (!tMatch && !subM.length) return;
    out.push(`<a class="ch${i === curCh ? " on" : ""}" href="${esc(bookHref(B.key, c.id))}"><span>${c.num ? esc(c.num) : "·"}</span><span>${esc(c.title)}</span></a>`);
    const show = f ? subM : (i === curCh ? subs : []);
    if (show.length) out.push(`<div class="subs">${show.slice(0, 400).map(s => `<a class="l${s.l}" href="${esc(bookHref(B.key, s.id))}">${esc(s.t)}</a>`).join("")}</div>`);
  });
  $("#chlist").innerHTML = out.join("") || `<p class="mute small" style="padding:0 14px">No match.</p>`;
}
$("#railq").addEventListener("input", renderRail);
for (const s of document.querySelectorAll(".bookpick")) s.addEventListener("change", e => {
  const v = e.target.value;
  if (v === "add") { e.target.value = BOOK; location.hash = "manuals"; return; }
  location.hash = v === "jcam" ? LS.get("jcam.lastCh", "a1") : `m/${v}/${LS.get("jcam.lastCh." + v, "")}`;
});
$("#menuBtn").addEventListener("click", e => { e.stopPropagation(); if (document.body.classList.toggle("drawer")) $("#railq").focus(); });
const moreMenu = on => { document.body.classList.toggle("more", on); $("#moreBtn").setAttribute("aria-expanded", on); }; // phones: the rest of the main menu
$("#moreBtn").addEventListener("click", () => moreMenu(!document.body.classList.contains("more")));
document.addEventListener("click", e => {
  if (!e.target.closest("#tabs") || e.target.closest("#tabs a")) moreMenu(false);
  if (!e.target.closest("#rail")) document.body.classList.remove("drawer");
});
$(".skip").addEventListener("click", e => { e.preventDefault(); $("#main").focus(); });
$("#chlist").addEventListener("click", e => { if (e.target.closest("a")) document.body.classList.remove("drawer"); });

// ---------- reader ----------
function resolveRef(n, s, rest) { // most specific anchor that exists: a11-6-B, a11-6, a11
  if (s) {
    const parts = (rest || "").split(".").filter(Boolean);
    for (let k = parts.length; k >= 0; k--) { const id = ["a" + n, s, ...parts.slice(0, k)].join("-"); if (IX.idMap.has(id)) return id; }
  }
  return IX.chById.has("a" + n) ? "a" + n : null;
}
const MANREF = /\b(ELM|M-39|M-41)((?:,?\s+(?:Sections?|Parts?|§§?)\s*|\s+|\s*§\s*))(\d{2,3}(?:\.\d+)*)\b/g;
const outsideLinks = (h, fn) => h.split(/(<a\b[^>]*>[\s\S]*?<\/a>)/).map((p, i) => i % 2 ? p : fn(p)).join("");
function linkify(h, inBook) {
  h = outsideLinks(h, s => s.replace(MANREF, (m, name, sep, num) => {
    const k = { "ELM": "elm", "M-39": "m39", "M-41": "m41" }[name], id = manRef(k, num);
    return id ? `<a class="xref" href="#m/${k}/${id}" title="${MAN[k] ? "Open " : "Load the " + name + " to open "}${name} ${num}">${m}</a>` : m;
  }));
  if (inBook && inBook !== "jcam" && MAN[inBook]) // references to its own sections: "see 512.2", "part 133"
    h = outsideLinks(h, s => s.replace(/\b((?:see|in|under|per|and|or|through|parts?|sections?)\s+)(\d{3}(?:\.\d+)*)\b/gi, (m, w, num) => { const id = manRef(inBook, num); return id && id.replace(/-/g, "").length >= 4 ? `${w}<a class="xref" href="#m/${inBook}/${id}">${num}</a>` : m; }));
  h = h.replace(/\b(Articles?)\s+(\d{1,2})((?:\.\d{1,2})?)((?:\.[A-Z0-9]{1,3})*)(?![\w-])/g, (m, w, n, s, rest) => resolveRef(n, s && s.slice(1), rest) ? `<a class="xref" href="#${resolveRef(n, s && s.slice(1), rest)}">${m}</a>` : m);
  h = h.replace(/(JCAM\s+pages?\s+)(\d{1,2}-\d{1,3})/g, (m, a, p) => IX.pageMap.has(p) ? `${a}<a class="xref" href="#p${p}">${p}</a>` : m);
  h = h.replace(/\b([CM])-(\d{5})\b/g, (m, l, n) => {
    const r = RES.cites.get(l + n);
    return r ? `<a class="cite" href="${esc(r.u)}" target="_blank" rel="noopener noreferrer" title="Open ${m} (${r.h === "nalc.org" ? "NALC Materials Reference System" : "via From A to Arbitration"})">${m}</a>` : `<span class="cite" title="NALC arbitration / Materials Reference citation">${m}</span>`;
  });
  return h;
}
function markTerms(h, terms) {
  if (!terms || !terms.length) return h;
  const re = new RegExp("(" + terms.map(t => esc(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
  return h.split(/(<[^>]+>)/).map(p => p.startsWith("<") ? p : p.replace(re, `<mark class="marked">$1</mark>`)).join("");
}
const savedKey = (key, ci, bi) => key === "jcam" ? `${ci}:${bi}` : `m:${key}:${ci}:${bi}`;
function blockHtml(b, bi, ci, key = "jcam") {
  if (b.k === "pg") return `<div class="pgm" id="p${esc(b.pg)}">Page ${esc(b.pg)}</div>`;
  const id = b.id ? ` id="${esc(b.id)}"` : "";
  const chip = key === "jcam" ? (b.id && /^a\d+-\d+$/.test(b.id) && b.r ? `<span class="ref">${esc(b.r)}</span>` : "") : b.n ? `<span class="ref mn">${esc(b.n)}</span>` : "";
  const saved = savedKeys.has(savedKey(key, ci, bi)) ? `<span class="bm" title="Saved">★</span>` : "";
  const lvl = b.lvl ? ` lv${Math.min(3, b.lvl)}` : "";
  return `<div class="blk ${b.k}${lvl}"${id} data-b="${bi}">${chip}${saved}${markTerms(linkify(b.h, key), hlTerms)}</div>`;
}
// A heading and the text under it are selected, saved and quoted as one passage.
// In a manual that is everything up to the next heading (a numbered section like ELM 432.32).
// In the JCAM it is the run of contract language, or of explanation, right under the heading.
// A section too long to quote sensibly keeps only its first paragraph with the heading.
const isHead = b => b && (b.k === "h" || b.k === "sec");
const GROUP_MAX = 6000; // characters
function sectionGroups(blocks, wholeSection) {
  const groups = new Map(); // first block index -> last block index
  const fam = b => b.k === "c" ? "c" : "e";
  blocks.forEach((b, bi) => {
    if (!isHead(b)) return;
    let end = -1, first = -1, size = 0, f = null;
    for (let k = bi + 1; k < blocks.length; k++) {
      const x = blocks[k];
      if (x.k === "pg") continue;
      if (isHead(x) || !(x.h || x.cells)) break;
      if (!wholeSection) { if (f === null) f = fam(x); else if (fam(x) !== f) break; }
      size += (x.h || "").length + (x.cells || []).join(" ").length;
      if (first < 0) first = k;
      end = k;
    }
    if (size > GROUP_MAX) end = first;
    if (end > bi) groups.set(bi, end);
  });
  return groups;
}
function groupedHtml(blocks, wholeSection, one, wrapRows) {
  const groups = sectionGroups(blocks, wholeSection), out = [];
  let end = -1;
  blocks.forEach((b, bi) => {
    if (groups.has(bi)) { if (wrapRows) out.push(wrapRows()); end = groups.get(bi); out.push(`<div class="blk grp" data-g="${bi}-${end}">`); }
    out.push(one(b, bi));
    if (bi === end) { if (wrapRows) out.push(wrapRows()); out.push(`</div>`); end = -1; }
  });
  return out.join("");
}
function manualBody(B, c, ci) { // runs of table rows become one table
  let rows = [];
  const endRows = () => { if (!rows.length) return ""; const h = `<div class="mtab"><table><tbody>${rows.join("")}</tbody></table></div>`; rows = []; return h; };
  return groupedHtml(c.blocks, true, (b, bi) => {
    if (b.k === "row") { rows.push(`<tr>${b.cells.map(x => `<td>${esc(x)}</td>`).join("")}</tr>`); return ""; }
    return endRows() + blockHtml(b, bi, ci, B.key);
  }, endRows) + endRows();
}
function renderChapter(ci) {
  if (BOOK !== "jcam" && MAN[BOOK]) return renderManChapter(MAN[BOOK], ci);
  const c = ED.chapters[ci]; curCh = ci; LS.set("jcam.lastCh", c.id);
  let body;
  if (c.kind === "index" || c.kind === "glossary") {
    const rows = [];
    c.blocks.forEach((b, bi) => {
      if (b.k === "row") {
        const cells = b.cells.map((x, j) => {
          const isPg = j === b.cells.length - 1 && /^\d{1,2}-\d{1,3}$/.test(x) && IX.pageMap.has(x);
          return `<td>${isPg ? `<a href="#p${esc(x)}">${esc(x)}</a>` : esc(x)}</td>`;
        }).join("");
        rows.push(`<tr class="l${b.lvl || 0}">${cells}</tr>`);
      } else if (b.k === "pg") rows.push("");
      else rows.push(`<tr><td colspan="4" style="padding-top:12px"><b>${markTerms(linkify(b.h), hlTerms)}</b></td></tr>`);
    });
    body = `<table class="ix"><tbody>${rows.join("")}</tbody></table>`;
  } else body = groupedHtml(c.blocks, false, (b, bi) => blockHtml(b, bi, ci)); // JCAM: heading + the run under it
  const prev = ED.chapters[ci - 1], next = ED.chapters[ci + 1];
  $("#doc").innerHTML = `<div class="eyebrow">${esc(chLabel(c))} · begins page ${esc(c.page)}</div><h1>${esc(c.title)}</h1>
    <p class="mute small" style="font-family:var(--ui)">Shaded boxes are National Agreement language; plain text is the joint JCAM explanation. Tap a paragraph to save, cite, or add it to a grievance.</p>${body}
    <div class="chnav">${prev ? `<a href="#${prev.id}">← ${esc(chLabel(prev))}</a>` : "<span></span>"}${next ? `<a href="#${next.id}">${esc(chLabel(next))} →</a>` : ""}</div>
    <p class="note">${esc(ED.title)} — unofficial reading copy built from the published PDF${ED.source ? ` (<a href="${/^https:\/\//.test(ED.source) ? esc(ED.source) : "#"}" target="_blank" rel="noopener">original</a>)` : ""}. Check quotes against the official document before filing.</p>`;
  renderRail();
}
function renderManChapter(B, ci) {
  const c = B.ed.chapters[ci]; curCh = ci; LS.set("jcam.lastCh." + B.key, c.id);
  const prev = B.ed.chapters[ci - 1], next = B.ed.chapters[ci + 1], src = /^https:\/\//.test(B.ed.source || "") ? B.ed.source : "";
  $("#doc").innerHTML = `<div class="eyebrow">${esc(B.info.short)} · ${esc(manChLabel(c))} · begins page ${esc(c.page)}</div><h1>${esc(c.title)}</h1>
    <p class="mute small" style="font-family:var(--ui)">${esc(B.info.title)}${B.ed.edition ? ", " + esc(B.ed.edition) : ""}. Section numbers are in the margin. Tap a paragraph to save, cite, or add it to a grievance.</p>${manualBody(B, c, ci)}
    <div class="chnav">${prev ? `<a href="${esc(bookHref(B.key, prev.id))}">← ${esc(manChLabel(prev))}</a>` : "<span></span>"}${next ? `<a href="${esc(bookHref(B.key, next.id))}">${esc(manChLabel(next))} →</a>` : ""}</div>
    <p class="note">${esc(B.info.short)} — unofficial reading copy built from a PDF${src ? ` (<a href="${esc(src)}" target="_blank" rel="noopener noreferrer">original</a>)` : ""}. Manuals change through Postal Bulletin revisions: check what you cite against the current official version before filing.</p>`;
  renderRail();
}

// paragraph tools
const tools = document.createElement("div");
tools.className = "tools";
tools.innerHTML = `<button data-t="save">☆ Save</button><button data-t="cite">Copy citation</button><button data-t="quote">Copy quote</button><button data-t="griev">+ Grievance</button>`;
function cur() { const el = tools.closest(".blk"); if (!el) return null; return passageFrom(el); }
function passageFrom(el) {
  if (el.dataset.lp || el.dataset.lg) { // local MOU paragraph, or an item with its text
    const [lid, x, y] = (el.dataset.lg || el.dataset.lp).split(":");
    const L = lmous.find(v => v.id === lid), Y = lmouLayout(lid);
    const s = el.dataset.lg ? +x : +y, e = +y, ps = Y.paras.slice(s, e + 1);
    const first = ps[0].pi, last = Math.max(...ps.map(p => p.joins.length ? p.joins[p.joins.length - 1].pi : p.pi));
    const head = ps[0].head && ps.length > 1 ? ps.shift().t : "";
    const body = ps.map(p => p.t.replace(/\s*\n\s*/g, " ")).join(" ");
    const text = head ? head + (/[.:;?!]$/.test(head) ? " " : ". ") + body : body;
    const it = Y.paras[s].item;
    return { src: "l", lid, para: s, edition: L ? L.title : "Local MOU", ch: L ? L.title : "", pg: first === last ? "page " + (first + 1) : `pages ${first + 1}–${last + 1}`, ref: it ? "Item " + it.n : "", text, key: `${lid}:${s}:${e}` };
  }
  if (el.dataset.g) { // a heading with its text
    const [s, e] = el.dataset.g.split("-").map(Number);
    const man = BOOK !== "jcam" && MAN[BOOK], B = man ? MAN[BOOK] : null, c = (man ? B.ed : ED).chapters[curCh], h = c.blocks[s];
    const part = b => b.h ? strip(b.h) : (b.cells || []).join(" · ");
    const body = c.blocks.slice(s + 1, e + 1).filter(b => b.k !== "pg"), head = part(h);
    const text = head + (/[.:;?!]$/.test(head) ? " " : ". ") + body.map(part).join(" ");
    const base = { bi: s, pg: h.pg, kind: body[0].k, text, chId: c.id };
    if (man) return { ...base, src: "m", mk: B.key, short: B.info.short, edDate: B.ed.edition || "", edition: manEdLabel(B.key), ch: `${B.info.short} ${manChLabel(c)}`, ref: h.r || "", key: savedKey(B.key, curCh, s) };
    return { ...base, src: "j", edition: ED.title, ch: chLabel(c), ref: h.r || body[0].r || c.num || "", key: `${curCh}:${s}` };
  }
  if (BOOK !== "jcam" && MAN[BOOK]) { // manual paragraph
    const B = MAN[BOOK], c = B.ed.chapters[curCh], bi = +el.dataset.b, b = c.blocks[bi];
    return { src: "m", mk: B.key, short: B.info.short, edDate: B.ed.edition || "", edition: manEdLabel(B.key), chId: c.id, ch: `${B.info.short} ${manChLabel(c)}`, bi, pg: b.pg, ref: b.r || "", kind: b.k, text: b.h ? strip(b.h) : "", key: savedKey(B.key, curCh, bi) };
  }
  const bi = +el.dataset.b, b = ED.chapters[curCh].blocks[bi], c = ED.chapters[curCh];
  return { src: "j", edition: ED.title, chId: c.id, ch: chLabel(c), bi, pg: b.pg, ref: b.r || c.num || "", kind: b.k, text: b.h ? strip(b.h) : (b.cells || []).join(" · "), key: `${curCh}:${bi}` };
}
function citeOf(p) {
  if (p.src === "l") return `${p.edition}${p.ref ? ", " + p.ref : ""}, ${p.pg}`;
  if (p.src === "m") return `${p.short || "Manual"}${p.ref ? " " + p.ref : ""}${p.edDate ? ` (${p.edDate})` : ""}, p. ${p.pg}`;
  return `${p.edition}, p. ${p.pg}${p.ref ? `, Article ${p.ref}` : ""}`;
}
document.addEventListener("click", e => {
  const tb = e.target.closest(".tools button");
  if (tb) {
    e.stopPropagation(); const p = cur(); if (!p) return;
    const t = tb.dataset.t;
    if (t === "save") savePassage(p);
    if (t === "cite") copy(citeOf(p));
    if (t === "quote") copy(`“${p.text}” (${citeOf(p)})`);
    if (t === "griev") pickGrievance(p);
    return;
  }
  const one = e.target.closest("#doc .blk, #lwrap .blk"), blk = one && (one.closest(".grp") || one);
  if (blk && !e.target.closest("a") && !window.getSelection().toString()) {
    const was = blk.classList.contains("sel");
    $$(".blk.sel").forEach(x => x.classList.remove("sel"));
    if (!was) { blk.classList.add("sel"); blk.appendChild(tools); }
    else tools.remove();
  }
});

// ---------- search ----------
function parseQ(q) {
  const phrases = [], toks = [];
  q.replace(/"([^"]+)"|“([^”]+)”|(\S+)/g, (m, a, b, c) => { if (a || b) phrases.push((a || b).toLowerCase()); else if (c.length > 1 || /\d/.test(c)) toks.push(c.toLowerCase()); });
  return { phrases, toks };
}
function jumpsFor(q) {
  const out = [];
  let m = q.trim().match(/^(?:art(?:icle)?\.?\s*)?(\d{1,2})(?:\.(\d{1,2}))?((?:\.[A-Za-z0-9]{1,3})*)$/i);
  if (m) {
    const sid = m[2] ? resolveRef(m[1], m[2], (m[3] || "").toUpperCase()) : null;
    if (sid && sid !== "a" + m[1]) out.push({ h: sid, t: `Go to Article ${m[1]}.${m[2]}${m[3] || ""}` });
    if (IX.chById.has("a" + m[1])) out.push({ h: "a" + m[1], t: `Open Article ${m[1]} — ${ED.chapters[IX.chById.get("a" + m[1])].title}` });
  }
  m = q.trim().match(/^p(?:age|g)?\.?\s*(\d{1,2}-\d{1,3})$/i) || q.trim().match(/^(\d{1,2}-\d{1,3})$/);
  if (m && IX.pageMap.has(m[1])) out.push({ h: "p" + m[1], t: `Go to JCAM page ${m[1]}` });
  // manuals: "ELM 513.361", "M-39 242", "m41", or a bare section number like "513.361"
  m = q.trim().match(/^(ELM|M-?39|M-?41)(?:\s*(?:sections?|§|part)?\s*(\d{2,3}(?:\.\d+)*))?$/i);
  if (m) {
    const k = m[1].toLowerCase().replace("-", ""), info = manInfo(k);
    if (m[2]) { const id = manRef(k, m[2]); if (id) out.push({ h: `m/${k}/${id}`, t: `Go to ${info.short} ${m[2]}${MAN[k] ? "" : " (load it first)"}` }); }
    out.push({ h: MAN[k] ? `m/${k}/` : "manuals", t: MAN[k] ? `Open the ${info.short} — ${info.title}` : `Load the ${info.short} — ${info.title}` });
  }
  if (/^\d{3}(\.\d+)+$/.test(q.trim())) for (const M of Object.values(MAN)) if (M.ix.idMap.has(secId(q.trim()))) out.push({ h: `m/${M.key}/${secId(q.trim())}`, t: `Go to ${M.info.short} ${q.trim()}` });
  return out;
}
function searchAll(q, { kind = "", ci = "" } = {}, limit = 300) {
  const { phrases, toks } = parseQ(q);
  if (!phrases.length && !toks.length) return [];
  const docs = IX.docs.concat(lmouDocs, starterDocs, ...Object.values(MAN).map(M => M.ix.docs));
  const res = [];
  for (const d of docs) {
    if (kind && (kind === "l" || kind === "m" || kind === "s" ? d.src !== kind : kind.startsWith("m:") ? d.mk !== kind.slice(2) : d.src !== "j" || d.k !== kind)) continue;
    if (ci !== "" && (d.src !== "j" || d.ci !== +ci)) continue;
    let ok = true, score = 0;
    for (const p of phrases) { const n = d.lt.split(p).length - 1; if (!n) { ok = false; break; } score += 6 * n; }
    if (!ok) continue;
    for (const t of toks) { const n = d.lt.split(t).length - 1; if (!n) { ok = false; break; } score += Math.min(n, 4); }
    if (!ok) continue;
    if (d.src === "j" || d.src === "m") { const b = (d.src === "j" ? ED : MAN[d.mk].ed).chapters[d.ci].blocks[d.bi]; if (b.k === "sec" || b.k === "h") score += 8; else if (/^<b>/.test(b.h || "")) { const head = (b.h.match(/^<b>([^<]+)/) || [])[1] || ""; if ([...phrases, ...toks].some(t => head.toLowerCase().includes(t))) score += 6; } }
    res.push({ d, score });
  }
  res.sort((a, b) => b.score - a.score);
  return res.slice(0, limit);
}
function snippet(t, terms, n = 230) {
  const lt = t.toLowerCase(); let i = -1;
  for (const x of terms) { i = lt.indexOf(x); if (i >= 0) break; }
  const s = Math.max(0, i - 80), part = (s ? "…" : "") + t.slice(s, s + n) + (s + n < t.length ? "…" : "");
  return markTerms(esc(part), terms);
}
// Search results come in tabs, one per source; "All" mixes them.
const SR = { tab: "all", live: new Map() };
const SRC_TABS = [["all", "All"], ["j", "JCAM & Contract"], ["m", "Manuals"], ["l", "Local MOUs"], ["s", "Grievance starters"], ["mrs", "NALC MRS"], ["res", "Resources"]];
function passageHtml(d, terms) {
  if (d.src === "s") return `<a class="res" href="#grievances" data-sid="${esc(d.sid)}"><div class="meta"><span class="tag l">Grievance starter</span><span>${esc(d.title)}</span></div><div class="snip">${snippet(d.t, terms)}</div></a>`;
  if (d.src === "l") return `<a class="res" href="#lmou-${esc(d.lid)}/p${d.qi}"><div class="meta"><span class="tag l">Local MOU</span><span>${esc(d.title)}${d.item ? " · " + esc(d.item) : ""}</span><span>page ${d.pi + 1}</span></div><div class="snip">${snippet(d.t, terms)}</div></a>`;
  if (d.src === "m") { const M = MAN[d.mk], c = M.ed.chapters[d.ci], b = c.blocks[d.bi]; return `<a class="res" href="#m/${d.mk}/b${d.ci}-${d.bi}"><div class="meta"><span class="tag m">${esc(M.info.short)}</span><span>${esc(c.title)}${b.r ? " · " + esc(b.r) : ""}</span><span>p. ${esc(b.pg)}</span></div><div class="snip">${snippet(d.t, terms)}</div></a>`; }
  const c = ED.chapters[d.ci], b = c.blocks[d.bi];
  return `<a class="res" href="#b${d.ci}-${d.bi}"><div class="meta"><span class="tag ${d.k === "c" ? "" : "e"}">${d.k === "c" ? "Contract" : "JCAM"}</span><span>${esc(chLabel(c))}${b.r && b.r !== c.num ? " · " + esc(b.r) : ""}</span><span>p. ${esc(b.pg)}</span></div><div class="snip">${snippet(d.t, terms)}</div></a>`;
}
function runSearch() {
  const q = $("#q").value.trim();
  const box = $("#sres"), tabs = $("#stabs");
  $("#fKind").hidden = $("#fArt").hidden = SR.tab !== "j"; $("#fMan").hidden = SR.tab !== "m";
  if (!q) { tabs.innerHTML = ""; $("#fKind").hidden = $("#fArt").hidden = $("#fMan").hidden = true; box.innerHTML = `<div class="empty">Type words to find (all must appear), put “quotes” around an exact phrase, or type a reference like <b>8.5.G</b>, <b>p 15-3</b> or <b>ELM 513.361</b>.</div>`; return; }
  const jumps = jumpsFor(q);
  const { phrases, toks } = parseQ(q), terms = [...phrases, ...toks];
  const all = searchAll(q, {}, Infinity);
  const by = { j: [], m: [], l: [], s: [] }; for (const r of all) by[r.d.src].push(r);
  // NALC's Materials Reference System: matches in its summaries and index (one per document)
  const seen = new Set(), mrs = [];
  for (const x of resSearch(q, 5000, "", true).items) if (!seen.has(x.u)) { seen.add(x.u); mrs.push(x); }
  const rr = resSearch(q, 600, "", false);
  const live = SR.live.get(q.toLowerCase()), liveNew = live && !live.err ? (live.documents || []).filter(x => !seen.has(x.u)) : [];
  const count = { all: all.length + mrs.length + liveNew.length + rr.total, j: by.j.length, m: by.m.length, l: by.l.length, s: by.s.length, mrs: mrs.length + liveNew.length, res: rr.total };
  const mrsOn = SH && RES.data && !RES.err;
  if (!SRC_TABS.some(([id]) => id === SR.tab)) SR.tab = "all";
  tabs.innerHTML = SRC_TABS.filter(([id]) => id === "all" || id === SR.tab || count[id] || (id === "mrs" && mrsOn && !live))
    .map(([id, name]) => `<button class="btn sm" data-stab="${id}" aria-pressed="${SR.tab === id}">${name} <span class="mute">${id === "mrs" && mrsOn && !live ? (count.mrs || "") + "…" : count[id] >= 1000 ? "999+" : count[id]}</span></button>`).join("");
  const more = (n, id, what) => n ? `<p><button class="btn sm" data-stab="${id}">See all ${n} ${what}</button></p>` : "";
  const list = (rows, n = 300) => `<p class="mute small">${rows.length} passage${rows.length === 1 ? "" : "s"}${rows.length > n ? `, showing the best ${n}` : ""}</p>` + rows.slice(0, n).map(({ d }) => passageHtml(d, terms)).join("");
  const t = SR.tab;
  let html = "";
  if (t === "all") {
    html = jumps.map(j => `<a class="res" href="#${j.h}"><b>${esc(j.t)}</b></a>`).join("") + list(all, 60) + (all.length > 60 ? `<p class="mute small">Pick a tab above to see all of one kind.</p>` : "");
    if (mrs.length || mrsOn) html += `<h3 style="margin-top:24px">NALC Materials Reference System <span class="mute small" style="font-weight:400">opens on nalc.org</span></h3>` + mrs.slice(0, 5).map(x => resItemHtml(x, terms)).join("") + `<div id="mrsft"></div>` + more(mrs.length > 5 ? count.mrs : 0, "mrs", "in NALC MRS");
    if (rr.total) html += `<h3 style="margin-top:24px">Steward resources <span class="mute small" style="font-weight:400">links to other sites</span></h3>` + rr.items.slice(0, 5).map(x => resItemHtml(x, terms)).join("") + more(rr.total > 5 ? rr.total : 0, "res", "resources");
  } else if (t === "j") {
    const k = $("#fKind").value, ci = $("#fArt").value;
    html = jumps.map(j => `<a class="res" href="#${j.h}"><b>${esc(j.t)}</b></a>`).join("") + list(by.j.filter(({ d }) => (!k || d.k === k) && (ci === "" || d.ci === +ci)));
  } else if (t === "m") { const mk = $("#fMan").value; html = list(by.m.filter(({ d }) => !mk || d.mk === mk)); }
  else if (t === "l" || t === "s") html = list(by[t]);
  else if (t === "mrs") html = `<p class="mute small">${mrs.length} match${mrs.length === 1 ? "" : "es"} in the summaries and the MRS index · opens on nalc.org</p>` + mrs.slice(0, 600).map(x => resItemHtml(x, terms)).join("") + `<div id="mrsft"></div>`;
  else if (t === "res") html = `<p class="mute small">${rr.total} match${rr.total === 1 ? "" : "es"} · links to other sites</p>` + rr.items.map(x => resItemHtml(x, terms)).join("") + (rr.total > rr.items.length ? `<p><a href="#resources" data-rq="${esc(q)}">See all ${rr.total} in Resources</a></p>` : "");
  box.innerHTML = html || `<div class="empty">Nothing found.</div>`;
  hlTerms = terms;
  if (mrsOn && q.length >= 2 && (t === "all" || t === "mrs")) mrsTextSearch(q, t === "all" ? new Set(mrs.slice(0, 5).map(x => x.u)) : seen);
  else if (mrsOn && q.length >= 2 && !live) mrsTextSearch(q, seen, true); // fetch it anyway, for the tab's count
}
$("#stabs").addEventListener("click", e => { const b = e.target.closest("[data-stab]"); if (b) { SR.tab = b.dataset.stab; runSearch(); } });
$("#sres").addEventListener("click", e => { const b = e.target.closest("[data-stab]"); if (b) { SR.tab = b.dataset.stab; runSearch(); window.scrollTo(0, 0); } });
// NALC searches the full text of every M-document; show what it finds that isn't listed above.
let mrsSeq = 0;
async function mrsTextSearch(q, skip, quiet) {
  const key = q.toLowerCase(), seq = ++mrsSeq, slot = () => seq === mrsSeq && !quiet && $("#mrsft");
  let j = SR.live.get(key);
  if (!j) {
    if (slot()) slot().innerHTML = `<p class="mute small">Searching inside the MRS documents on nalc.org…</p>`;
    try { const r = await shFetch("api/mrs/search?q=" + encodeURIComponent(q)); j = await r.json(); if (!r.ok) throw 0; }
    catch { j = { err: true }; }
    if (!j.err) { SR.live.set(key, j); if (SR.live.size > 50) SR.live.delete(SR.live.keys().next().value); }
    if (seq === mrsSeq && $("#q").value.trim().toLowerCase() === key && view === "search" && !j.err) { runSearch(); return; } // redraw with the counts
  }
  const box = slot(); if (!box) return;
  if (j.err) { box.innerHTML = `<p class="mute small">Couldn't search inside the MRS documents right now.</p>`; return; }
  if (j.disabled) { box.innerHTML = ""; return; }
  const items = (j.documents || []).filter(x => !skip.has(x.u) && /^https:\/\//.test(x.u));
  const mark = s => esc(s).replace(/__mark__([\s\S]*?)__\/mark__/g, "<mark class=\"marked\">$1</mark>");
  box.innerHTML = !items.length ? (j.total ? "" : `<p class="mute small">Nothing more inside the MRS documents.</p>`) :
    `<div class="rgrp">Found inside the documents${j.total > 20 ? ` · first 20 of ${j.total}` : ""}</div>` + items.map(x => `<a class="res" href="${esc(x.u)}" target="_blank" rel="noopener noreferrer"><div class="meta"><span class="tag e">PDF</span><span>${esc(x.t)}${x.dt ? " · " + esc(fmtDay(x.dt)) : ""}</span><span>nalc.org</span></div><div class="snip">${x.snip ? (x.pdf ? "<b>From the PDF:</b> " : "") + mark(x.snip) : esc(x.d || "")}</div></a>`).join("") +
    (j.total > 20 ? `<p><a href="${esc("https://nalc.org/workplace-issues/resources/materials-reference-system?tab=documents&q=" + encodeURIComponent(q))}" target="_blank" rel="noopener noreferrer">See all ${j.total} on nalc.org</a></p>` : "");
}
const fmtDay = d => new Date(d + "T00:00:00Z").toLocaleDateString(undefined, { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
$("#enh").addEventListener("click", () => { // Enhanced Search: the search box's words, researched with the AI's analysis
  RS.enh = $("#q").value.trim(); $("#q").blur();
  if (location.hash !== "#research") location.hash = "research"; else route();
});
const syncEnh = () => { $("#enh").hidden = !S.sample; $("#enh").title = `Research this with ${aiName()}'s analysis`; };
$("#sform").addEventListener("submit", e => { e.preventDefault(); track("search"); if (location.hash !== "#search") location.hash = "search"; else runSearch(); $("#q").blur(); });
$("#fKind").addEventListener("change", runSearch); $("#fMan").addEventListener("change", runSearch);
$("#sres").addEventListener("click", e => { const a = e.target.closest("[data-sid]"); if (a) { e.preventDefault(); openStarter(a.dataset.sid); } }); $("#fArt").addEventListener("change", runSearch);

// ---------- persistence for private lists (grievances, saved) ----------
// watch: { seen(item): it was loaded, put(item): it is about to be stored }
// On a server with accounts the browser keeps nothing between visits: someone else may sign in here next. Only changes
// that haven't reached the server yet are held, for this tab and this account, until they're saved.
const PRIVATE = [];
let owner = null; // the account signed in, on a server with accounts
const SS = {
  get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { if (v) sessionStorage.setItem(k, JSON.stringify(v)); else sessionStorage.removeItem(k); } catch (e) { } }
};
function forgetDevice() { for (const L of PRIVATE) try { localStorage.removeItem(L.key); } catch (e) { } } // left by older versions
function privateFor(uid) { owner = uid; forgetDevice(); for (const L of PRIVATE) L.own(); }
async function privateSignOut() { // save what's waiting; if something can't be saved, it's the person's choice
  await Promise.all(PRIVATE.flatMap(L => [...L.unsaved].map(L.push)));
  return !PRIVATE.some(L => L.unsaved.size) || confirm("Your last changes couldn't be saved to your account. Sign out anyway and lose them?");
}
function privateSignedOut() { for (const L of PRIVATE) SS.set(L.key, null); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") for (const L of PRIVATE) L.flush(); });
function privateList(name, onChange, watch = {}) {
  const key = "jcam." + name;
  const L = { key, items: new Map(Object.entries(LS.get(key, {}))), cloud: null, timers: {}, unsaved: new Set(), ready: true };
  const seen = it => { if (watch.seen) watch.seen(it); };
  PRIVATE.push(L);
  L.items.forEach(seen);
  L.all = () => [...L.items.values()];
  L.persistLocal = () => {
    if (!owner) { LS.set(key, Object.fromEntries(L.items)); return; }
    const left = [...L.items].filter(([id]) => L.unsaved.has(id)); SS.set(key, left.length ? { owner, items: Object.fromEntries(left) } : null);
  };
  L.own = () => { // start empty, apart from this account's own unsaved changes
    const kept = SS.get(key); L.items.clear(); L.unsaved.clear(); L.ready = false;
    if (kept && kept.owner === owner) for (const [id, it] of Object.entries(kept.items || {})) { seen(it); L.items.set(id, it); L.unsaved.add(id); }
    L.persistLocal();
  };
  L.push = id => {
    clearTimeout(L.timers[id]); delete L.timers[id]; const it = L.items.get(id); if (!it || !L.cloud) return Promise.resolve();
    const at = it.updated;
    return L.cloud.doc(id).set(JSON.parse(JSON.stringify(it))).then(() => { const now = L.items.get(id); if (!now || now.updated === at) { L.unsaved.delete(id); if (owner) L.persistLocal(); } },
      err => toast("Not saved to your account: " + (err.code === "quota_exceeded" ? err.message : err.code || "error")));
  };
  L.flush = () => Promise.all(Object.keys(L.timers).map(L.push));
  L.put = (it, delay = 0) => {
    it.updated = Date.now(); L.items.set(it.id, it); L.unsaved.add(it.id); if (watch.put) watch.put(it); L.persistLocal();
    if (L.cloud) { clearTimeout(L.timers[it.id]); L.timers[it.id] = setTimeout(() => L.push(it.id), delay); }
  };
  L.del = id => { clearTimeout(L.timers[id]); delete L.timers[id]; L.unsaved.delete(id); L.items.delete(id); L.persistLocal(); if (L.cloud) L.cloud.doc(id).delete().catch(() => { }); };
  L.attach = col => {
    L.cloud = col; let first = true;
    col.onSnapshot(snap => {
      if (snap.metadata.fromCache && first) return;
      const remote = new Map(snap.docs.map(d => [d.id, { ...d.data() }]));
      if (first) { // move anything saved only on this device into the account
        first = false;
        for (const [id, it] of L.items) if (!remote.has(id) || (L.unsaved.has(id) && (it.updated || 0) > (remote.get(id).updated || 0))) { remote.set(id, it); L.push(id); } else L.unsaved.delete(id);
        L.ready = true;
      }
      for (const [id, it] of remote) { const mine = L.items.get(id); if (mine !== it && (!mine || (it.updated || 0) >= (mine.updated || 0))) { seen(it); L.items.set(id, it); } }
      for (const id of [...L.items.keys()]) if (!remote.has(id) && !L.unsaved.has(id)) L.items.delete(id);
      L.persistLocal(); onChange && onChange(true);
    }, () => { });
  };
  return L;
}

// ---------- saved passages ----------
const savedKeys = new Set();
const SAVED = privateList("saved", () => { refreshSavedKeys(); if (view === "saved") renderSaved(); });
function refreshSavedKeys() {
  savedKeys.clear(); if (!ED) return;
  for (const s of SAVED.all()) {
    if (s.src === "j" && s.edition === ED.title) savedKeys.add(`${IX.chById.get(s.chId)}:${s.bi}`);
    if (s.src === "m" && MAN[s.mk] && s.edition === manEdLabel(s.mk)) savedKeys.add(savedKey(s.mk, MAN[s.mk].ix.chById.get(s.chId), s.bi));
  }
}
function savePassage(p) {
  const ex = SAVED.all().find(s => s.key === p.key && s.edition === p.edition);
  if (ex) { toast("Already saved"); return; }
  SAVED.put({ id: uid(), ...p, note: "", created: Date.now() });
  track("passage_saved");
  refreshSavedKeys(); toast("Saved — see the Saved tab");
  let el = tools.closest(".blk"); if (el && el.classList.contains("grp")) el = el.querySelector(".blk");
  if (el && !el.querySelector(".bm")) el.insertAdjacentHTML("afterbegin", `<span class="bm">★</span>`);
}
function passageHref(p) {
  if (p.src === "l") return "#lmou-" + p.lid + (p.para != null ? "/p" + p.para : "");
  if (p.src === "m") { const M = MAN[p.mk]; return M && p.edition === manEdLabel(p.mk) && M.ix.chById.has(p.chId) ? `#m/${p.mk}/b${M.ix.chById.get(p.chId)}-${p.bi}` : `#m/${p.mk}/${p.chId || ""}`; }
  if (p.edition === ED.title && IX.chById.has(p.chId)) return `#b${IX.chById.get(p.chId)}-${p.bi}`;
  return "#" + (p.chId || "read");
}
function renderSaved() {
  const items = SAVED.all().sort((a, b) => b.created - a.created);
  $("#savedList").innerHTML = items.length ? items.map(s => `<div class="card" data-id="${esc(s.id)}">
    <div class="res" style="border:0;padding:0;margin:0"><div class="meta"><span class="tag ${s.src === "l" ? "l" : s.src === "m" ? "m" : s.kind === "c" ? "" : "e"}">${s.src === "l" ? "Local MOU" : s.src === "m" ? esc(s.short || "Manual") : s.kind === "c" ? "Contract" : "JCAM"}</span><span>${esc(citeOf(s))}</span></div>
    <div class="snip">${esc(s.text.length > 600 ? s.text.slice(0, 600) + "…" : s.text)}</div></div>
    <label class="fld"><span>Your note</span><textarea data-note style="min-height:60px">${esc(s.note || "")}</textarea></label>
    <div class="row" style="margin-top:8px"><a class="btn sm" href="${passageHref(s)}">Open</a><button class="btn sm" data-a="quote">Copy quote</button><button class="btn sm" data-a="griev">+ Grievance</button><button class="btn sm" data-a="del">Remove</button></div></div>`).join("")
    : !SAVED.ready ? `<p class="mute">Loading…</p>` : `<div class="empty">Nothing saved yet. While reading, tap a paragraph and choose ☆ Save.</div>`;
}
$("#savedList").addEventListener("input", e => { if (!e.target.matches("[data-note]")) return; const id = e.target.closest("[data-id]").dataset.id, s = SAVED.items.get(id); if (s) { s.note = e.target.value; SAVED.put(s, 800); } });
$("#savedList").addEventListener("click", e => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const s = SAVED.items.get(b.closest("[data-id]").dataset.id); if (!s) return;
  if (b.dataset.a === "quote") copy(`“${s.text}” (${citeOf(s)})`);
  if (b.dataset.a === "griev") pickGrievance(s);
  if (b.dataset.a === "del") { SAVED.del(s.id); refreshSavedKeys(); renderSaved(); }
});

// ---------- grievances ----------
// Every change to a grievance is written down in its history (history.js), whichever button made it.
const gSnaps = new WeakMap();
const GRV = privateList("griev", () => { if (view === "griev") renderGriev(true); }, {
  seen: g => gSnaps.set(g, snapshot(g)),
  put: g => { gSnaps.set(g, record(g, gSnaps.get(g))); const h = $("#ghist"); if (h && h.dataset.id === g.id) h.innerHTML = histHtml(g, h); },
});
const gEvent = (g, text) => { addEvent(g, text); GRV.put(g); };
let gCur = LS.get("jcam.gCur", null);
const tplOf = g => TEMPLATES.find(t => t.id === g.tpl) || TEMPLATES[TEMPLATES.length - 1];
function newGrievance(tplId) {
  const t = TEMPLATES.find(x => x.id === tplId) || TEMPLATES[TEMPLATES.length - 1];
  const g = { id: uid(), tpl: t.id, title: t.name, status: "Draft", created: Date.now(), grievant: "", craft: "", station: "", steward: "", supervisor: "", gnum: "", dIncident: "", dLearned: "", dInfA: "", dForA: "", issue: t.issue, facts: "", contentions: "", remedy: t.remedy.map((r, i) => `${i + 1}. ${r}`).join("\n"), docs: t.docs.map(d => ({ t: d, done: false })), cites: [], log: [], files: [] };
  if (gPrefs().auto) g.gnum = takeNumber();
  GRV.put(g); gCur = g.id; LS.set("jcam.gCur", gCur); track("grievance_new"); return g;
}
// ---- matching grievance starters to a passage ----
const ST_STOP = new Set("the and for are was were may not any all this that these those from shall will which who whom their there other such its into than more each has have had been being under upon also only must can could would should when where what with within without between after before during per our your his her they them she him use used see section article page paragraph provisions provision employee employees employer service postal usps nalc union management".split(" "));
const stWords = t => [...new Set((t.toLowerCase().match(/[a-z][a-z'-]{2,}|(?<![\d.])\d{2,3}(?![\d]|\.\d)/g) || []).map(w => w.replace(/'s$|s$/, "")).filter(w => (w.length > 2 || /^\d+$/.test(w)) && !ST_STOP.has(w)))];
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasRef = (lt, ref) => { // "article 8" also matches "Article 5/8/19" and "Article 8.5"
  const a = /^article (\d+)$/.exec(ref);
  return new RegExp(a ? `(^|[^\\w.])article\\s+(?:[\\w.]+/)*${a[1]}(?![\\w])` : `(^|[^\\w.])${reEsc(ref.toLowerCase())}(?![\\w])`).test(lt);
};
function passageHeading(p) { // the nearest heading above the passage, e.g. "Maximum Hours Allowed"
  const ed = p.src === "m" ? MAN[p.mk] && MAN[p.mk].ed : p.src === "j" ? ED : null;
  if (!ed || p.bi == null) return "";
  const c = ed.chapters.find(x => x.id === p.chId); if (!c) return "";
  if (isHead(c.blocks[p.bi])) return strip(c.blocks[p.bi].h || ""); // a heading saved with its text
  const own = c.blocks[p.bi] && (c.blocks[p.bi].h || "").match(/^<b>([^<]{3,120})<\/b>/);
  if (own) return own[1];
  for (let i = p.bi - 1; i >= 0 && i >= p.bi - 40; i--) { const b = c.blocks[i]; if (b && (b.k === "h" || b.k === "sec")) return strip(b.h || ""); }
  return "";
}
function matchCtx(p) {
  const head = passageHeading(p).replace(/^[\d.\s]+/, "").trim();
  // reference numbers a starter might cite: "432.32", its parent "432.3"; "8.5.G", "8.5", "Article 8"
  const refs = [];
  if (p.ref) {
    const r = String(p.ref).replace(/^Article\s+/i, "");
    refs.push({ r, w: 10, label: (p.src === "m" ? (p.short || "") + " " : "Article ") + r });
    if (p.src === "m") { for (let s = r.slice(0, -1); s.length >= 4 && /\d$/.test(s); s = s.slice(0, -1)) if (!s.endsWith(".")) { refs.push({ r: s, w: 4, label: (p.short || "") + " " + s }); break; } }
    else { const parts = r.split("."); if (parts.length > 2) refs.push({ r: parts.slice(0, 2).join("."), w: 5, label: "Article " + parts.slice(0, 2).join(".") }); }
    if (p.src === "j") { const a = r.split(".")[0]; if (/^\d+$/.test(a)) refs.push({ r: "article " + a, w: 2, label: "Article " + a }); }
  }
  return { head, headW: stWords(head), textW: stWords(p.text || ""), refs };
}
// items: [{ x, title, body }]; title words count most, then reference numbers, then shared wording
function rankStarters(ctx, items, max, min) {
  if (!items.length) return [];
  const { head, headW, textW, refs } = ctx;
  const prep = items.map(it => ({ ...it, lt: (it.title + "\n" + it.body).toLowerCase(), tW: new Set(stWords(it.title)), all: new Set(stWords(it.title + " " + it.body)) }));
  const df = new Map(); // words found in only a few starters say more than common ones
  for (const it of prep) for (const w of it.all) df.set(w, (df.get(w) || 0) + 1);
  const idf = w => Math.log((prep.length + 1) / ((df.get(w) || 0) + 0.5));
  const pw = [...new Set([...headW, ...textW])], textIdf = textW.reduce((n, w) => n + idf(w), 0);
  return prep.map(it => {
    let score = 0; const why = [];
    const ref = refs.find(x => hasRef(it.lt, x.r)); if (ref) { score += ref.w; why.push("cites " + ref.label.trim()); }
    if (head.length > 4 && it.lt.includes(head.toLowerCase())) { score += 6; why.push(`mentions “${head}”`); }
    const inTitle = pw.filter(w => it.tW.has(w));
    if (inTitle.length) { score += inTitle.reduce((n, w) => n + 1.5 + idf(w), 0); why.push("title: " + inTitle.slice(0, 3).join(", ")); }
    if (textIdf) score += 6 * textW.filter(w => it.all.has(w)).reduce((n, w) => n + idf(w), 0) / textIdf;
    score += headW.filter(w => it.all.has(w) && !it.tW.has(w)).length * 1.5;
    return { x: it.x, score, why };
  }).filter(r => r.score >= min).sort((a, b) => b.score - a.score).slice(0, max);
}
const starterMatches = (ctx, max = 4) => rankStarters(ctx, shownStarters().map(s => ({ x: s, title: s.title, body: s.text || "" })), max, 4.5);
const resStarterMatches = (ctx, max = 5) => rankStarters(ctx, RES.all.filter(r => r.c === "starters").map(r => ({ x: r, title: r.t, body: [r.s, r.ss, r.g].filter(Boolean).join(" ") })), max, 6);
function pickGrievance(p) {
  const list = GRV.all().sort((a, b) => b.updated - a.updated), ctx = matchCtx(p);
  const open = list.filter(g => !isDone(g)), done = list.filter(isDone).sort((a, b) => (b.completed || b.updated) - (a.completed || a.updated));
  const pgItem = g => `<button class="gitem" data-g="${esc(g.id)}"><b>${esc(g.title)}</b><span class="mute small">${esc([g.grievant, isDone(g) ? g.status : ""].filter(Boolean).join(" · "))}</span></button>`;
  const sm = SH ? starterMatches(ctx) : [];
  const smHtml = !SH ? "" : `<h4 style="margin:12px 0 6px">Matching grievance starters <span class="mute small" style="font-weight:400">from the Grievances tab</span></h4>` + (sm.length ? `<div class="list">${sm.map(r => `<button class="gitem match" data-sm="${esc(r.x.id)}"><b>${esc(r.x.title)}</b><span class="mute small">${esc(r.why.join(" · ") || "related wording")}</span></button>`).join("")}</div><p class="mute small" style="margin:4px 0 0">Starts a new grievance from the starter, with this passage cited.</p>`
    : `<p class="mute small" style="margin:0">${starters.length ? "None of your uploaded starters match this passage." : "No starters uploaded yet."}</p>`);
  const resHtml = () => { const rm = resStarterMatches(ctx); return `<h4 style="margin:12px 0 6px">Grievance starters in Resources <span class="mute small" style="font-weight:400">links to From A to Arbitration</span></h4>` + (rm.length ? rm.map(r => `<a class="res" href="${esc(r.x.u)}" target="_blank" rel="noopener noreferrer"><div class="meta"><span class="tag e">${esc(TYPE_LABEL[r.x.ty] || "Link")}</span><span>${esc([r.x.s, r.x.ss, r.x.g].filter(Boolean).join(" · "))}</span><span>${esc(r.why.join(" · "))}</span></div><div class="snip"><b>${esc(r.x.t)}</b></div></a>`).join("") : `<p class="mute small" style="margin:0">${RES.err ? esc(RES.err) : "None match this passage."}</p>`); };
  modal(`<h3>Add this passage to a grievance</h3><p class="mute small">${esc(citeOf(p))}</p>${smHtml}<div id="resm">${RES.data || RES.err ? resHtml() : `<p class="mute small">Checking Resources…</p>`}</div>${open.length ? `<h4 style="margin:12px 0 6px">Your grievances</h4>` : ""}<div class="list">${open.map(pgItem).join("")}</div>${done.length ? `<details style="margin-top:8px"><summary class="small">Completed grievances (${done.length})</summary><div class="list" style="margin-top:6px">${done.map(pgItem).join("")}</div></details>` : ""}
    <div class="row" style="margin-top:12px"><button class="btn pri" data-new>New grievance with this passage</button><button class="btn" data-close>Cancel</button></div>`, c => {
    if (!RES.data && !RES.err) loadResources().then(() => { const box = c.querySelector("#resm"); if (box) box.innerHTML = resHtml(); });
    c.addEventListener("click", e => {
      const m = e.target.closest("[data-sm]");
      if (m) { const s = starters.find(x => x.id === m.dataset.sm); if (!s) return; const g = grievanceFromStarter(s); addCite(g, p); closeModal(); openGrievance(g.id); toast(`Started “${g.title}” with this passage`); return; }
      const b = e.target.closest("[data-g],[data-new]"); if (!b) return;
      const g = b.dataset.new != null ? newGrievance("blank") : GRV.items.get(b.dataset.g);
      addCite(g, p); closeModal(); openGrievance(g.id); toast("Added to “" + g.title + "”");
    });
  });
}
function openGrievance(id) { gCur = id; LS.set("jcam.gCur", gCur); if (location.hash !== "#grievances") location.hash = "grievances"; else renderGriev(); window.scrollTo(0, 0); }
// Settled, Withdrawn and Closed grievances are complete: they move to their own list on the Grievances tab.
const isDone = g => DONE_STATUSES.includes(g.status);
const drawSteps = g => { const o = $("#gstp"); if (o) o.outerHTML = gSteps(g); };
function setStatus(g, st) { const was = isDone(g); g.status = st; if (isDone(g) && !was) g.completed = Date.now(); if (!isDone(g)) delete g.completed; GRV.put(g); drawSteps(g); }
function addCite(g, p) {
  if (g.cites.some(c => c.text === p.text)) return;
  g.cites.push({ src: p.src, edition: p.edition, chId: p.chId || "", lid: p.lid || "", bi: p.bi ?? null, ch: p.ch || "", pg: p.pg, ref: p.ref || "", kind: p.kind || "", text: p.text, ...(p.src === "m" ? { mk: p.mk, short: p.short, edDate: p.edDate || "" } : {}) });
  GRV.put(g);
}
const deadlines = g => dlCalc(g, today());
// The notes log replaced a single notes box: an old note becomes its first entry.
function gMigrate(g) {
  let ch = false;
  if (!Array.isArray(g.log)) { g.log = []; ch = true; }
  if (g.notes && g.notes.trim()) { g.log.push({ d: dayKey(new Date(g.created || Date.now())), t: g.notes.trim(), auto: 1 }); ch = true; }
  if ("notes" in g) { delete g.notes; ch = true; }
  if (!Array.isArray(g.files)) { g.files = []; ch = true; }
  if (ch) GRV.put(g);
}
const usDate = s => { const d = pDate(s); return d ? `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}` : ""; };
const stepDates = g => STEPS.flatMap(s => s.dates.filter(([k]) => g[k]).map(([k, l]) => [`${s.name}: ${l}`, usDate(g[k])]).concat(g[s.out] ? [[`${s.name}: outcome`, g[s.out]]] : []));
function assemble(g) {
  const L = [];
  L.push(`GRIEVANCE: ${g.title}`, "");
  const meta = [["Grievant", g.grievant], ["Craft / status", g.craft], ["Installation / station", g.station], ["Steward", g.steward], ["Supervisor", g.supervisor], ["Local grievance #", g.gnum], ["Date(s) of violation", g.dIncident], ["Date learned", usDate(g.dLearned)], ...stepDates(g)].filter(x => x[1]);
  meta.forEach(([k, v]) => L.push(`${k}: ${v}`));
  L.push("", "ISSUE", g.issue || "", "", "FACTS", g.facts || "", "", "UNION CONTENTIONS", g.contentions || "");
  if (g.cites.length) {
    L.push("", "CONTRACT PROVISIONS AND JCAM / MANUAL / LMOU REFERENCES");
    g.cites.forEach(c => L.push(`- ${citeLabel(c)}: “${c.text}”`));
  }
  L.push("", "REMEDY REQUESTED", g.remedy || "");
  const docs = g.docs.filter(d => d.done);
  if (docs.length) { L.push("", "DOCUMENTS / EXHIBITS"); docs.forEach((d, i) => L.push(`${i + 1}. ${d.t}`)); }
  return L.join("\n");
}
const citeLabel = c => c.src === "l" || c.src === "m" ? citeOf(c) : `${c.ref ? "Article " + c.ref + " — " : ""}${c.edition}, p. ${c.pg}`;
const fileBase = t => (t || "grievance").replace(/[^\w -]+/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "grievance";
function grievanceDocx(g) { // the same write-up as assemble(), as a Word file
  const B = [{ type: "title", text: `Grievance: ${g.title}` }];
  [["Grievant", g.grievant], ["Craft / status", g.craft], ["Installation / station", g.station], ["Steward", g.steward], ["Supervisor", g.supervisor], ["Local grievance #", g.gnum], ["Date(s) of violation", g.dIncident], ["Date learned", usDate(g.dLearned)], ...stepDates(g)]
    .filter(x => x[1]).forEach(([label, text]) => B.push({ type: "meta", label, text }));
  B.push({ type: "heading", text: "Issue" }, { type: "text", text: g.issue }, { type: "heading", text: "Facts" }, { type: "text", text: g.facts }, { type: "heading", text: "Union contentions" }, { type: "text", text: g.contentions });
  if (g.cites.length) { B.push({ type: "heading", text: "Contract provisions and JCAM / manual / LMOU references" }); g.cites.forEach(c => B.push({ type: "cite", text: citeLabel(c) }, { type: "quote", text: `“${c.text}”` })); }
  B.push({ type: "heading", text: "Remedy requested" }, { type: "text", text: (g.remedy || "").replace(/\n(?!\n)/g, "\n\n") });
  const docs = g.docs.filter(d => d.done);
  if (docs.length) { B.push({ type: "heading", text: "Documents / exhibits" }); docs.forEach((d, i) => B.push({ type: "text", text: `${i + 1}. ${d.t}` })); }
  return buildDocx(B, { title: g.title });
}
async function saveDocx(name, blob) { track("docx_export"); try { await S.downloads.save({ filename: fileBase(name) + ".docx", data: blob }); return true; } catch (err) { toast("Download not saved"); return false; } }
function infoRequest(g) {
  const t = tplOf(g);
  const docs = g.docs.length ? g.docs.map(d => d.t) : t.docs;
  return `To: ${g.supervisor || "[Supervisor / Manager]"}
From: ${g.steward || "[Steward]"}, NALC Steward
Date: ${fDate(today())}
Re: Request for information${g.gnum ? " — grievance " + g.gnum : ""}

Pursuant to Articles 17 and 31 of the National Agreement, the union requests the following information, which is relevant and necessary to investigate and process a potential grievance concerning ${g.title.toLowerCase()}${g.grievant ? " (" + g.grievant + ")" : ""}${g.dIncident ? ", date(s): " + g.dIncident : ""}:

${docs.map((d, i) => `${i + 1}. ${d}`).join("\n")}

The union also requests steward time on the clock to review this information and interview witnesses, per Article 17.

Please provide the information as soon as possible, or tell me in writing when it will be available. Thank you.

____________________________
Steward signature`;
}
function gField(lbl, f, g, type = "text") { return `<label>${lbl}<input type="${type}" data-f="${f}" value="${esc(g[f] || "")}"></label>`; }
function gArea(lbl, f, g, hint, rows = 5) { return `<label class="fld"><span>${lbl}${hint ? `<span class="mute small" style="font-weight:400">${hint}</span>` : ""}</span><textarea data-f="${f}" rows="${rows}">${esc(g[f] || "")}</textarea></label>`; }
function passagesFor(g) {
  const t = tplOf(g), seen = new Set(), out = [];
  for (const r of t.refs) { // contract language at each reference
    const [n, s] = r.split(".");
    const ci = IX.chById.get("a" + n); if (ci == null) continue;
    const c = ED.chapters[ci];
    const inRef = b => !s || (b.r && (b.r === r || b.r.startsWith(r + ".")));
    let start = c.blocks.findIndex(inRef); if (start < 0) continue;
    let k = 0;
    for (let bi = start; bi < c.blocks.length && k < 2; bi++) { const b = c.blocks[bi]; if (b.k === "c" && inRef(b)) { const key = ci + ":" + bi; if (!seen.has(key)) { seen.add(key); out.push({ ci, bi }); k++; } } }
  }
  for (const q of t.q) for (const r of searchAll(`"${q}"`, {}, 4)) { if (r.d.src !== "j" || !ED.chapters[r.d.ci].blocks[r.d.bi].h || ED.chapters[r.d.ci].kind === "index") continue; const key = r.d.ci + ":" + r.d.bi; if (!seen.has(key)) { seen.add(key); out.push({ ci: r.d.ci, bi: r.d.bi }); } }
  return out.slice(0, 12).map(({ ci, bi }) => { const c = ED.chapters[ci], b = c.blocks[bi]; return { src: "j", edition: ED.title, chId: c.id, ch: chLabel(c), bi, pg: b.pg, ref: b.r || c.num || "", kind: b.k, text: strip(b.h) }; });
}
function renderGriev(fromRemote) {
  const w = $("#gwrap");
  const list = GRV.all().sort((a, b) => b.updated - a.updated);
  if (fromRemote && w.contains(document.activeElement) && document.activeElement.matches("input,textarea,select")) { // keep the field being typed in
    const lst = $("#glist"); if (lst) lst.innerHTML = gListHtml(list.filter(g => !isDone(g))); const ml = $("#memlist"); if (ml) ml.innerHTML = peopleListHtml(); const dn = $("#gdone"); if (dn) dn.innerHTML = gDoneHtml(list); const du = $("#gdue"); if (du) du.innerHTML = dueHtml(list); return;
  }
  if (!GRV.ready) { w.innerHTML = `<h2>Grievances</h2><p class="mute">Loading…</p>`; return; } // the account's list is on its way
  if (gCur && !GRV.items.has(gCur)) gCur = null;
  const g = gCur ? GRV.items.get(gCur) : null;
  if (!g) {
    const tplHtml = `<div class="list">${TEMPLATES.map(t => `<button class="gitem" data-tpl="${t.id}"><b>${esc(t.name)}</b><span class="mute small">${t.refs.length ? "Art. " + esc(t.refs.join(", ")) : ""}</span></button>`).join("")}</div>`;
    if (gView === "cal") {
      w.innerHTML = `${gHead()}<div id="gcal">${calHtml(list)}</div>${S.downloads ? `<div class="row"><button class="btn sm" data-a="ics" title="Upcoming deadlines of open grievances, for your phone or computer calendar">Export deadlines to calendar</button></div>` : ""}`;
      return;
    }
    if (gView === "people") { w.innerHTML = `${gHead()}<div id="gpeople">${peopleHtml()}</div>`; return; }
    if (gView === "trends") { w.innerHTML = `${gHead()}<div id="gtrends">${trendsHtml(list)}</div>`; return; }
    w.innerHTML = `${gHead()}<p class="lede">Your grievances are saved to your account${S.db ? "" : " (on this device until your account storage connects)"} and are private to you.</p>
      <div class="grid2"><div><div id="gdue">${dueHtml(list)}</div><h3>Open grievances</h3><div class="list" id="glist">${gListHtml(list.filter(g => !isDone(g)))}</div><div id="gdone">${gDoneHtml(list)}</div>
        <div class="row" style="margin-top:20px">${S.downloads ? `<button class="btn sm" data-a="csv" title="Every grievance, open and completed, as a spreadsheet">Export spreadsheet</button><button class="btn sm" data-a="ics" title="Upcoming deadlines of open grievances, for your phone or computer calendar">Export deadlines to calendar</button>` : ""}<button class="btn sm" data-a="gset">Grievance settings</button></div></div>
      <div class="card">${SH ? startersHtml() + `<details class="tpls"><summary>Basic templates (${TEMPLATES.length}), with deadlines and checklists</summary>${tplHtml}</details>` : `<h3>Basic templates</h3>${tplHtml}${startersHtml()}`}</div></div>`;
    return;
  }
  gMigrate(g);
  const t = tplOf(g), dls = deadlines(g), pass = passagesFor(g);
  w.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:10px"><button class="btn sm" data-a="back">← All grievances</button><div class="row"><select data-f="status" aria-label="Status">${STATUSES.map(s => `<option${g.status === s ? " selected" : ""}>${s}</option>`).join("")}</select>${isDone(g) ? `<button class="btn sm" data-a="reopen">Reopen</button>` : `<button class="btn sm" data-a="done">Mark completed</button>`}<button class="btn sm" data-a="del">Delete</button></div></div>
  ${isDone(g) ? `<p class="mute small" style="margin:0 0 10px">Completed${g.completed ? " " + new Date(g.completed).toLocaleDateString() : ""} (${esc(g.status)}). It's kept under Completed grievances on the Grievances tab.</p>` : ""}
  <input type="text" data-f="title" value="${esc(g.title)}" aria-label="Grievance title" class="gtitle">
  ${gSteps(g)}
  <div class="grid2"><div>
    <div class="card"><h3>Details</h3><div class="form"><label>Grievant<input type="text" data-f="grievant" value="${esc(g.grievant || "")}" list="gnames" autocomplete="off"></label>${gField("Craft / status", "craft", g)}${gField("Installation / station", "station", g)}${gField("Steward", "steward", g)}${gField("Supervisor", "supervisor", g)}<label>Local grievance #<span class="row" style="gap:6px;flex-wrap:nowrap"><input type="text" data-f="gnum" value="${esc(g.gnum || "")}" style="flex:1;min-width:0">${!g.gnum && gPrefs().fmt ? `<button class="btn sm" data-a="num" title="Use the next number: ${esc(peekNumber())}">Next #</button>` : ""}</span></label>${gField("Date(s) of violation", "dIncident", g)}${gField("Date learned", "dLearned", g, "date")}</div><datalist id="gnames">${nameOptions()}</datalist><div id="gmem">${memHtml(g)}</div></div>
    <div class="card"><h3>The case</h3>${gArea("Issue statement", "issue", g, "Phrase it as a question", 4)}
    ${gArea("Facts", "facts", g, "Who, what, when, where — specific and provable", 7)}
    ${gArea("Union contentions", "contentions", g, "Why it violates the contract, citing the passages below", 9)}
    <div class="fld"><span>Cited passages <span class="mute small" style="font-weight:400">${g.cites.length} — add from the reader, Saved, or the suggestions</span></span>
      ${g.cites.map((c, i) => `<div class="pass"><div class="meta"><span>${esc(c.src === "l" || c.src === "m" ? citeOf(c) : `${c.ref ? "Art. " + c.ref + " · " : ""}p. ${c.pg}`)}</span><button class="btn sm" data-uncite="${i}">Remove</button></div>${esc(c.text.length > 500 ? c.text.slice(0, 500) + "…" : c.text)}</div>`).join("") || `<div class="empty" style="padding:14px">No passages cited yet.</div>`}</div>
    ${gArea("Remedy requested", "remedy", g, "One per line", 5)}</div>
    ${mgmtHtml(g)}
    <div class="card"><h3>Notes log <span class="mute small" style="font-weight:400">private: not in the write-up</span></h3>
      <div class="row"><input type="date" id="logd" value="${dayKey(new Date())}" aria-label="Date of the note" style="width:auto"><input type="text" id="lognew" placeholder="What happened? e.g. Asked for the clock rings; supervisor said Friday" style="flex:1 1 200px"><button class="btn" data-a="log">Add</button></div>
      <div id="glog">${logHtml(g)}</div></div>
    <div class="card"><h3>Write-up</h3><pre class="out" id="gout">${esc(assemble(g))}</pre>
    <div class="row"><button class="btn pri" data-a="copy">Copy write-up</button><button class="btn" data-a="docx" ${S.downloads ? "" : "hidden"}>Download .docx</button><button class="btn" data-a="dl" ${S.downloads ? "" : "hidden"}>Download .txt</button><button class="btn" data-a="info">Information request</button>${SH && S.downloads ? `<button class="btn" data-a="f8190" title="The USPS-NALC Joint Step A Grievance Form, filled in from this grievance">PS Form 8190</button>` : ""}${S.downloads ? `<button class="btn" data-a="packet" title="Everything for this case in one .zip file">Case packet</button>` : ""}</div></div>
  </div>
  <aside class="side">
    <div class="card"><h3 style="margin-top:0">Steps and time limits</h3><div class="dl" id="gdl">${dlHtml(dls)}</div>
      <div id="gsteps">${stepsHtml(g)}</div>
      <p class="mute small">From Article 15.2${g.tpl === "safety" ? " and 14.2" : ""}. Days are calendar days; day one is the day after the event. Check your LMOU and any extensions agreed in writing.</p></div>
    ${S.assets && SH ? `<div class="card"><h3 style="margin-top:0">Files</h3><p class="mute small" style="margin-top:0">Statements, records, photos. Only you can open them${SH.health && SH.health.flavor !== "desktop" ? ", and they're stored encrypted" : ""}.</p><div id="gfiles">${filesHtml(g)}</div><p class="mute small" id="gfnote" style="margin:8px 0 0">${filesNote(g)}</p><label class="btn sm" style="cursor:pointer;margin-top:8px">Attach files<input type="file" id="gfile" multiple hidden></label></div>` : ""}
    <div class="card"><h3 style="margin-top:0">History</h3><p class="mute small" style="margin-top:0">Kept automatically: dates, status, files, citations, edits and downloads.</p><div id="ghist" data-id="${esc(g.id)}">${histHtml(g)}</div></div>
    <div class="card"><h3 style="margin-top:0">Draft with ${S.sample ? aiName() : "AI"}</h3><p class="small mute">${S.sample ? aiName() : "AI"} reads your facts, management's contentions and the passages you cited, searches the JCAM, then suggests an issue statement, contentions and remedy for you to review.</p>${S.sample ? `<button class="btn pri" data-a="ai">Suggest a draft</button> ` : ""}<button class="btn" data-a="aicopy">Copy for AI</button><p class="small mute" style="margin-bottom:0">${S.sample ? "" : SH ? `Add your own Claude, ChatGPT or Gemini API key in <a href="#settings">Settings</a> to draft right here. ` : ""}<b>Copy for AI</b> works with any chatbot and needs no key.</p></div>
    <div class="card"><h3 style="margin-top:0">${esc(t.name)}</h3><b class="small">Facts to pin down</b><ul class="small" style="padding-left:18px;margin:6px 0 12px">${t.facts.map(f => `<li>${esc(f)}</li>`).join("")}</ul>
      <b class="small">Documents (check the ones you have)</b>${g.docs.map((d, i) => `<label class="chk"><input type="checkbox" data-doc="${i}"${d.done ? " checked" : ""}><span>${esc(d.t)}</span></label>`).join("")}
      <div class="row" style="margin-top:6px"><input type="text" id="newdoc" placeholder="Add a document" style="flex:1"><button class="btn sm" data-a="adddoc">Add</button></div></div>
    <div class="card"><h3 style="margin-top:0">Suggested JCAM passages</h3>${pass.map((p, i) => `<div class="pass"><div class="meta"><a href="${passageHref(p)}">${esc(p.ch)}${p.ref && p.ref !== p.ch.replace("Article ", "") ? " · " + esc(p.ref) : ""} · p. ${esc(p.pg)}</a><button class="btn sm" data-cite="${i}">Cite</button></div>${esc(p.text.length > 360 ? p.text.slice(0, 360) + "…" : p.text)}</div>`).join("") || `<p class="mute small">Search the JCAM and use + Grievance on any paragraph.</p>`}</div>
  </aside></div>`;
  w._pass = pass;
}
const gHead = () => `<div class="phead"><h2>Grievances</h2><div class="row">${gTabs()}<button class="btn pri" data-a="newg">New grievance</button></div></div>`;
function pickNew() { // start from a template or a starter, whichever fits
  const row = (a, id, name, sub) => `<button class="gitem match" ${a}="${esc(id)}"><b>${esc(name)}</b>${sub ? `<span class="mute small">${esc(sub)}</span>` : ""}</button>`;
  const html = q => {
    const has = t => q.toLowerCase().split(/\s+/).every(w => t.toLowerCase().includes(w)), t = TEMPLATES.filter(x => has(x.name + " article " + x.refs.join(" "))), st = shownStarters().filter(x => has(x.title));
    return (t.length ? `<h4>Templates <span class="mute small" style="font-weight:400">with an issue, remedy and checklist</span></h4><div class="list">${t.map(x => row("data-nt", x.id, x.name, x.refs.length ? "Art. " + x.refs.join(", ") : "")).join("")}</div>` : "") +
      (st.length ? `<h4>Grievance starters <span class="mute small" style="font-weight:400">ready-made write-ups</span></h4><div class="list">${st.map(x => row("data-ns", x.id, x.title)).join("")}</div>` : "") || `<div class="empty">Nothing matches. Try “blank” to start from scratch.</div>`;
  };
  modal(`<h3>New grievance</h3><input type="search" id="ngq" placeholder="Search templates and starters" aria-label="Search templates and starters" style="width:100%" autofocus><div id="nglist" style="max-height:56vh;overflow:auto;margin:6px -6px 0;padding:0 6px">${html("")}</div><div class="row" style="margin-top:14px"><button class="btn" data-nt="blank">Start blank</button><button class="btn" data-close>Cancel</button></div>`, c => {
    c.querySelector("#ngq").oninput = e => { c.querySelector("#nglist").innerHTML = html(e.target.value.trim()); };
    c.addEventListener("click", e => { const b = e.target.closest("[data-nt],[data-ns]"); if (!b) return; if (b.dataset.ns) { openStarter(b.dataset.ns); return; } const g = newGrievance(b.dataset.nt); closeModal(); openGrievance(g.id); });
  });
}
// where the case is now, at a glance
const gSteps = g => isDone(g) ? "" : `<ol class="steps" id="gstp" aria-label="Where this grievance is">${STATUSES.filter(x => !DONE_STATUSES.includes(x)).map((x, i, l) => { const at = l.indexOf(g.status); return `<li class="${i < at ? "was" : i === at ? "at" : ""}"${i === at ? ' aria-current="step"' : ""}>${esc(x)}</li>`; }).join("")}</ol>`;
const gRow = (g, inner) => `<div class="grow gopen"><button class="gitem${g.id === gCur ? " on" : ""}" data-g="${esc(g.id)}">${inner}</button><button class="btn sm" data-ren="${esc(g.id)}" aria-label="Rename ${esc(g.title)}">Rename</button></div>`;
function gListHtml(list) { return list.length ? list.map(g => { const n = nextDeadline(g, today()); return gRow(g, `<b>${esc(g.title)}</b><span class="tag e" data-s="${esc(g.status)}">${esc(g.status)}</span><span class="mute small gsub">${esc([g.grievant, g.gnum, "changed " + new Date(g.updated).toLocaleDateString()].filter(Boolean).join(" · "))}</span>${n ? `<span class="small gnext${n.left < 0 ? " late" : ""}">Next: ${esc(n.label)} · ${fDate(n.due)} · ${leftTxt(n.left)}</span>` : ""}`); }).join("") : `<div class="empty">No open grievances.</div>`; }
// Every deadline still to meet on an open grievance that is past or within the next 7 days
function dueSoon(list) {
  const out = [];
  for (const g of list) if (!isDone(g)) for (const d of deadlines(g)) if (!d.met && d.left <= 7) out.push({ g, d });
  return out.sort((a, b) => a.d.due - b.d.due);
}
function dueHtml(list) {
  const due = dueSoon(list); if (!list.some(g => !isDone(g))) return "";
  const late = due.filter(x => x.d.left < 0).length;
  return `<div class="card due"><h3 style="margin-top:0">Due this week${late ? ` <span class="tag late">${late} overdue</span>` : ""}</h3>${due.length ? `<div class="dl">${due.map(({ g, d }) => `<button class="${d.left < 0 ? "late" : ""}" data-g="${esc(g.id)}"><span><b>${esc(g.title)}</b>${g.gnum ? ` <span class="mute small">${esc(g.gnum)}</span>` : ""}<br><span class="small">${esc(d.label)}</span></span><strong>${fDate(d.due)}</strong><span class="left">${leftTxt(d.left)}</span></button>`).join("")}</div>` : `<p class="mute small" style="margin:0">Nothing due in the next 7 days. Deadlines appear here once a grievance has its dates filled in.</p>`}</div>`;
}
function renameGrievance(id) {
  const g = GRV.items.get(id); if (!g) return;
  modal(`<h3>Rename grievance</h3><form id="renf"><input type="text" id="rent" value="${esc(g.title)}" aria-label="Grievance title" maxlength="200" style="width:100%" autofocus><div class="row" style="margin-top:12px"><button class="btn pri" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></div></form>`, c => {
    const inp = c.querySelector("#rent"); inp.select();
    c.querySelector("#renf").onsubmit = e => { e.preventDefault(); const t = inp.value.trim(); if (!t) { inp.focus(); return; } if (t !== g.title) { g.title = t; GRV.put(g); } closeModal(); renderGriev(); toast("Renamed"); };
  });
}
let gDoneQ = "";
function gDoneHtml(list) {
  const done = list.filter(isDone).sort((a, b) => (b.completed || b.updated) - (a.completed || a.updated));
  if (!done.length) return `<h3>Completed grievances</h3><p class="mute small">When a grievance is settled, withdrawn or closed, set its status or press Mark completed and it's saved here.</p>`;
  const q = gDoneQ.trim().toLowerCase(), hits = q ? done.filter(g => [g.title, g.grievant, g.gnum, g.station, g.status, g.issue].join(" ").toLowerCase().includes(q)) : done;
  return `<h3>Completed grievances <span class="mute small" style="font-weight:400">${done.length}</span></h3>${done.length > 5 ? `<input type="search" id="gdq" placeholder="Search completed grievances" value="${esc(gDoneQ)}" style="width:100%;margin-bottom:8px">` : ""}
    <div class="list" id="gdlist">${hits.map(g => gRow(g, `<b>${esc(g.title)}</b><span class="tag e" data-s="${esc(g.status)}">${esc(g.status)}</span><span class="mute small gsub">${esc([g.grievant, g.gnum, new Date(g.completed || g.updated).toLocaleDateString()].filter(Boolean).join(" · "))}</span>`)).join("") || `<div class="empty">No completed grievances match.</div>`}</div>`;
}
const leftTxt = n => n < 0 ? `${-n} day${n === -1 ? "" : "s"} past` : n === 0 ? "Due today" : `${n} day${n === 1 ? "" : "s"} left`;
function dlHtml(dls) {
  if (!dls.length) return `<p class="mute small" style="margin:0">Enter the date learned to see the deadlines.</p>`;
  return dls.map(d => d.met ? `<div class="met"><span><b>${esc(d.label)}</b></span><strong>${fDate(d.due)}</strong><span class="left">✓ Done ${esc(fDate(d.metOn))}</span></div>`
    : `<div class="${d.left < 0 ? "late" : ""}"><span><b>${esc(d.label)}</b></span><strong>${fDate(d.due)}</strong><span class="left">${leftTxt(d.left)}</span><span class="mute small note">${esc(d.note)}</span></div>`).join("");
}
// The dates and outcome of each step; filling a date moves the status along.
function stepsHtml(g) {
  const fa = startsAtFormalA(g);
  return `${g.tpl === "safety" ? "" : `<label class="chk"><input type="checkbox" data-sf${g.startFormal ? " checked" : ""}><span>Filed directly at Formal Step A (Articles 2 and 14)</span></label>`}` +
    (() => { // the steps reached so far and the next one; later ones fold away
      const steps = STEPS.filter(s => !(fa && s.id === "infA")), used = s => s.dates.some(([k]) => g[k]) || !!g[s.out];
      const last = steps.reduce((m, s, i) => used(s) ? i : m, -1), html = s => `<fieldset class="gstep"><legend>${esc(s.name)}</legend>
      ${s.dates.map(([k, l]) => `<label>${esc(l)}<input type="date" data-f="${k}" value="${esc(g[k] || "")}"></label>`).join("")}
      <label>Outcome<select data-f="${s.out}">${OUTCOMES[s.id].map(o => `<option value="${esc(o)}"${(g[s.out] || "") === o ? " selected" : ""}>${o || "—"}</option>`).join("")}</select></label></fieldset>`;
      const now = steps.slice(0, last + 2), later = steps.slice(last + 2);
      return now.map(html).join("") + (later.length ? `<details class="later"><summary class="small">Later steps: ${later.map(s => esc(s.name)).join(", ")}</summary>${later.map(html).join("")}</details>` : "");
    })() +
    `<fieldset class="gstep"><legend>Remands</legend>${(g.remands || []).map((r, i) => `<div class="logi"><span><b>${esc(usDate(r.d))}</b> to ${esc(r.to)}${r.t ? " · " + esc(r.t) : ""}</span><button class="btn sm" data-unremand="${i}" aria-label="Remove remand">×</button></div>`).join("") || `<p class="mute small" style="margin:0">None.</p>`}
      <div class="row" style="gap:6px;margin-top:6px"><input type="date" id="remd" aria-label="Remand date" style="width:auto"><select id="remto" aria-label="Remanded to"><option>Formal Step A</option><option>Informal Step A</option></select><input type="text" id="remt" placeholder="Note" style="flex:1;min-width:80px"><button class="btn sm" data-a="remand">Add</button></div>
      <p class="mute small" style="margin:6px 0 0">Check the remand for its own time limits, then enter the new dates above.</p></fieldset>`;
}
function logHtml(g) {
  const L = (g.log || []).map((e, i) => ({ ...e, i })).sort((a, b) => (b.d || "").localeCompare(a.d || "") || b.i - a.i);
  return L.length ? L.map(e => `<div class="logi"><span><b>${esc(usDate(e.d) || "—")}</b> ${esc(e.t)}</span><button class="btn sm" data-unlog="${e.i}" aria-label="Delete note">×</button></div>`).join("") : `<p class="mute small" style="margin:6px 0 0">No notes yet.</p>`;
}
// Files are the union's unless marked as management's (side: "m").
const fileUrl = f => /^\/?_blob\/[\w-]+$/.test(f.url || "") ? f.url : "#grievances"; // only files on this server, whatever an imported backup says
function filesHtml(g, side = "") {
  const L = (g.files || []).map((f, i) => [f, i]).filter(([f]) => (f.side || "") === side), to = side ? "the union's files" : "management's side";
  return L.length ? `<div class="list">${L.map(([f, i]) => `<div class="logi"><a href="${esc(fileUrl(f))}" target="_blank" rel="noopener">${esc(f.name)}</a><span class="mute small">${fmtSize(f.size || 0)}</span><button class="btn sm" data-sidefile="${i}" title="Move to ${to}" aria-label="Move ${esc(f.name)} to ${to}">Move</button><button class="btn sm" data-unfile="${i}" aria-label="Delete ${esc(f.name)}">×</button></div>`).join("")}</div>` : `<p class="mute small" style="margin:0">No files yet.</p>`;
}
const filesNote = g => { const n = (g.files || []).filter(f => f.side === "m").length; return n ? `${n} more under Management's side.` : ""; };
function drawFiles(g) { for (const [id, html] of [["#gfiles", filesHtml(g)], ["#gmfiles", filesHtml(g, "m")], ["#gfnote", filesNote(g)]]) { const el = $(id); if (el) el.innerHTML = html; } }
// ---- management's side of the case, kept apart from the union's ----
function mgmtHtml(g) {
  return `<div class="card" id="gmgmt"><h3>Management's side <span class="mute small" style="font-weight:400">not in the write-up</span></h3>
    ${gArea("Management's contentions", "mgmtSays", g, "What they say happened, and why", 5)}
    ${gArea("Union's answer", "mgmtAnswer", g, "Point by point. Useful for additions and corrections at Step B", 5)}
    <div class="two">${gArea("Management's settlement offers", "mgmtOffer", g, "", 3)}${gArea("Union's settlement offers", "unionOffer", g, "", 3)}</div>
    ${S.assets && SH ? `<div class="fld"><span>Management's files</span><div id="gmfiles">${filesHtml(g, "m")}</div><div><label class="btn sm" style="cursor:pointer;color:var(--ink)">Attach management's files<input type="file" id="gmfile" multiple hidden></label></div></div>` : ""}</div>`;
}
const hasMgmt = g => !!((g.mgmtSays || "").trim() || (g.mgmtAnswer || "").trim()), hasOffers = g => !!((g.mgmtOffer || "").trim() || (g.unionOffer || "").trim());
// ---- members: the details you'd otherwise type again for each grievance ----
const PEOPLE = privateList("people", () => { if (view === "griev" && !gCur && gView === "people") renderGriev(true); });
const memKey = s => String(s || "").toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
const isGroup = s => /^(the )?(union|class( action)?|nalc\b.*|branch\b.*|all\b.*|various|multiple|several)$/i.test(String(s || "").trim());
const memberNamed = name => { const k = memKey(name); return k ? PEOPLE.all().find(m => memKey(m.name) === k) || null : null; };
const MEM_OWN = ["phone", "seniority", "status", "ein"]; // one person's own details, never left behind for another
const nameOptions = () => PEOPLE.all().map(m => `<option value="${esc(m.name)}">`).join("");
const memLine = m => [m.craft || m.status, m.station, m.phone].filter(Boolean).join(" · ");
const grievancesOf = m => GRV.all().filter(g => memKey(g.grievant) === memKey(m.name)).sort((a, b) => b.updated - a.updated);
const memFromGrievance = g => { const x = g.f8190 || {}; return { name: (g.grievant || "").trim(), craft: g.craft, station: g.station, ...Object.fromEntries([...MEM_OWN, "finance"].filter(k => x[k]).map(k => [k, x[k]])) }; };
const memFromMember = m => Object.fromEntries([...MEM_OWN, "finance"].filter(k => m[k]).map(k => [k, m[k]]));
function memHtml(g) {
  const m = memberNamed(g.grievant), name = (g.grievant || "").trim(), inner = m && g.member === m.id ? `<span class="small mute" style="flex:1 1 200px">Filled in from <b>${esc(m.name)}</b> in Members.</span><button class="btn sm" data-mem="${esc(m.id)}">Edit member</button>`
    : (m ? `<button class="btn sm" data-a="memuse">Fill in from Members</button>` : PEOPLE.items.size ? `<button class="btn sm" data-a="mempick">Choose a saved member</button>` : "") + (name && !m && !isGroup(name) ? `<button class="btn sm" data-a="memsave">Save ${esc(name.length > 30 ? name.slice(0, 29) + "…" : name)} to Members</button>` : "");
  return inner ? `<div class="row" style="margin-top:12px">${inner}</div>` : "";
}
function dropMember(g) { // the grievant is now someone else: take the last person's details off
  const x = g.f8190; if (x) { for (const k of MEM_OWN) delete x[k]; if (!Object.keys(x).length) delete g.f8190; }
  const was = PEOPLE.items.get(g.member); if (was) for (const k of ["craft", "station"]) if (was[k] && g[k] === was[k]) g[k] = "";
  delete g.member;
}
function useMember(g, m) {
  g.member = m.id; g.grievant = m.name; for (const k of ["craft", "station"]) if (m[k]) g[k] = m[k];
  const x = { ...(g.f8190 || {}) }; for (const k of MEM_OWN) if (m[k]) x[k] = m[k]; else delete x[k];
  if (m.finance) x.finance = m.finance;
  if (Object.keys(x).length) g.f8190 = x; else delete g.f8190;
  GRV.put(g); drawMember(g); toast(`Filled in from ${m.name}`);
}
function drawMember(g) { // in place, so the field being typed in keeps the cursor
  if (gCur !== g.id || !$("#gmem")) return;
  for (const k of ["grievant", "craft", "station"]) { const i = $(`#gwrap [data-f="${k}"]`); if (i && i.value !== (g[k] || "")) i.value = g[k] || ""; }
  $("#gmem").innerHTML = memHtml(g); $("#gnames").innerHTML = nameOptions(); $("#gout").textContent = assemble(g);
}
function memChanged() { const g = GRV.items.get(gCur); if (g) drawMember(g); else if (view === "griev") renderGriev(); }
function memberForm(m, then) { // m: a saved member, or the start of a new one
  const old = m.id ? PEOPLE.items.get(m.id) : null, used = old ? grievancesOf(old) : [];
  const inp = (k, l, type = "text", max = 60) => `<label>${l}<input type="${type}" name="${k}" value="${esc(m[k] || "")}" maxlength="${max}" autocomplete="off"${k === "name" ? ` required${m.name ? "" : " autofocus"}` : ""}></label>`;
  modal(`<h3>${old ? "Member details" : "Add a member"}</h3><p class="mute small">These fill in the grievance and PS Form 8190 when you pick this member. Leave out anything you don't need. Only you can see them${SH && SH.health && SH.health.accounts ? ", and they're stored encrypted" : ""}.</p>
    <form id="memf"><div class="form">${inp("name", "Name", "text", 120)}${inp("craft", "Craft / status", "text", 80)}${inp("station", "Installation / station", "text", 120)}${inp("phone", "Phone", "tel", 40)}${inp("seniority", "Seniority date", "date")}
      <label>Status on PS Form 8190<select name="status"><option value="">—</option>${["FT", "FTF", "PTR", "PTF", "CCA"].map(s => `<option${m.status === s ? " selected" : ""}>${s}</option>`).join("")}</select></label>${inp("ein", "EIN", "text", 20)}${inp("finance", "Finance no.", "text", 20)}</div>
    <p class="small" id="memmsg" role="status" style="color:var(--red);margin:8px 0 0"></p>
    ${used.length ? `<h4 style="margin:14px 0 6px">Grievances</h4><div class="list">${used.slice(0, 8).map(g => `<button class="gitem match" type="button" data-og="${esc(g.id)}"><b>${esc(g.title)}</b><span class="mute small">${esc([g.gnum, g.status].filter(Boolean).join(" · "))}</span></button>`).join("")}</div><p class="mute small">Changes here don't alter grievances you've already filled in.</p>` : ""}
    <div class="row" style="margin-top:14px"><button class="btn pri" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button>${old ? `<button class="btn" type="button" data-memdel>Delete</button>` : ""}</div></form>`, c => {
    const f = c.querySelector("#memf");
    f.onsubmit = e => {
      e.preventDefault(); const v = Object.fromEntries([...new FormData(f)].map(([k, x]) => [k, String(x).trim()])), same = memberNamed(v.name);
      if (!v.name) { f.elements.name.focus(); return; }
      if (same && same.id !== m.id) { c.querySelector("#memmsg").textContent = `${same.name} is already saved. Add an initial or a station to tell them apart.`; return; }
      const it = { id: m.id || uid(), created: m.created || Date.now(), ...Object.fromEntries(Object.entries(v).filter(([, x]) => x)) };
      PEOPLE.put(it); closeModal(); toast("Member saved"); if (then) then(it); else memChanged();
    };
    c.addEventListener("click", e => {
      const o = e.target.closest("[data-og]"); if (o) { closeModal(); openGrievance(o.dataset.og); return; }
      if (e.target.closest("[data-memdel]")) modal(`<h3>Delete ${esc(old.name)} from Members?</h3><p>The saved details are removed. ${used.length ? "Grievances already filled in keep theirs." : ""}</p><div class="row"><button class="btn pri" data-yes>Delete</button><button class="btn" data-close>Cancel</button></div>`, c2 => c2.querySelector("[data-yes]").onclick = () => { PEOPLE.del(old.id); closeModal(); toast("Deleted"); memChanged(); });
    });
  });
}
const memRows = (list, attr) => list.map(m => { const n = attr === "data-mem" ? grievancesOf(m).length : 0; return `<button class="gitem" ${attr}="${esc(m.id)}"><b>${esc(m.name)}</b>${n ? `<span class="tag e">${n} grievance${n === 1 ? "" : "s"}</span>` : "<span></span>"}<span class="mute small">${esc(memLine(m))}</span></button>`; }).join("");
const memFind = q => { const ws = q.toLowerCase().split(/\s+/).filter(Boolean); return PEOPLE.all().filter(m => ws.every(w => [m.name, m.station, m.craft].join(" ").toLowerCase().includes(w))).sort((a, b) => a.name.localeCompare(b.name)); };
function pickMember(g) {
  const html = q => memRows(memFind(q), "data-pm") || `<div class="empty">No member matches.</div>`;
  modal(`<h3>Choose a member</h3><input type="search" id="pmq" placeholder="Search members" aria-label="Search members" style="width:100%" autofocus><div class="list" id="pmlist" style="max-height:52vh;overflow:auto;margin:10px 0 0">${html("")}</div><div class="row" style="margin-top:14px"><button class="btn" data-close>Cancel</button></div>`, c => {
    c.querySelector("#pmq").oninput = e => { c.querySelector("#pmlist").innerHTML = html(e.target.value); };
    c.addEventListener("click", e => { const b = e.target.closest("[data-pm]"); if (!b) return; closeModal(); useMember(g, PEOPLE.items.get(b.dataset.pm)); });
  });
}
let memQ = "";
const peopleListHtml = () => memRows(memFind(memQ), "data-mem") || `<div class="empty">${PEOPLE.items.size ? "No member matches." : "No members saved yet."}</div>`;
function peopleHtml() {
  if (!PEOPLE.ready) return `<p class="mute">Loading…</p>`;
  const names = new Map(); for (const g of GRV.all().sort((a, b) => b.updated - a.updated)) { const n = (g.grievant || "").trim(); if (n && !isGroup(n) && !memberNamed(n) && !names.has(memKey(n))) names.set(memKey(n), [n, g.id]); }
  return `<p class="lede">Save a member's details once. When you enter their name as the grievant, the rest is filled in, on the grievance and on PS Form 8190. Only you can see this list.</p>
    <div class="row" style="margin-bottom:14px">${PEOPLE.items.size > 5 ? `<input type="search" id="memq" placeholder="Search members" aria-label="Search members" value="${esc(memQ)}" style="flex:1 1 200px">` : ""}<button class="btn" data-a="memnew">Add a member</button></div>
    <div class="list" id="memlist">${peopleListHtml()}</div>
    ${names.size ? `<h3>From your grievances</h3><p class="mute small">Grievants who aren't saved yet. Select one to save the details you've already entered.</p><div class="chips">${[...names.values()].slice(0, 40).map(([n, id]) => `<button class="btn sm" data-memfrom="${esc(id)}">+ ${esc(n)}</button>`).join("")}</div>` : ""}`;
}
// ---- trends: patterns in your own grievances (trends.js) ----
let gSince = "all", gTrend = [];
function trendsHtml(list) {
  const now = today(), since = gSince === "year" ? new Date(now.getFullYear(), now.getMonth() - 12, now.getDate()) : gSince === "ytd" ? new Date(now.getFullYear(), 0, 1) : null;
  const t = trends(list, { since, refsOf: g => tplOf(g).refs, today: now }); gTrend = [];
  const tile = (n, l) => `<div class="stile"><b>${n}</b><span>${l}</span></div>`;
  const bars = (title, rows, none, note = "") => {
    const max = Math.max(1, ...rows.map(r => r.ids.length)), row = r => { const i = gTrend.push(r) - 1, n = r.ids.length; return `<button class="sbar" data-tr="${i}" title="Show ${n === 1 ? "it" : "them"}"><span class="sbl">${esc(r.label)}</span><span class="sbt"><i style="width:${Math.max(2, Math.round(n / max * 100))}%"></i></span><span class="sbn">${n}</span></button>`; };
    return `<div class="card"><h3>${title}</h3>${rows.length ? `<div class="sbars">${rows.slice(0, 8).map(row).join("")}</div>${rows.length > 8 ? `<details class="later"><summary class="small">${rows.length - 8} more</summary><div class="sbars">${rows.slice(8).map(row).join("")}</div></details>` : ""}` : `<p class="mute small">${none}</p>`}${note ? `<p class="mute small" style="margin-bottom:0">${note}</p>` : ""}</div>`;
  };
  const left = (n, what) => n ? `${n} ${n === 1 ? "has" : "have"} no ${what}.` : "";
  return `<p class="lede">Patterns in your own grievances, worked out on this page. Only you can see them. Select a row to list its grievances.</p>
    <div class="row" style="margin-bottom:14px"><label class="small" style="display:flex;gap:8px;align-items:center">Show <select id="gsince">${[["all", "All grievances"], ["year", "Last 12 months"], ["ytd", "This year"]].map(([k, l]) => `<option value="${k}"${gSince === k ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
    ${t.total ? `<div class="stiles" style="margin-bottom:16px">${tile(t.total, t.total === 1 ? "grievance" : "grievances")}${tile(t.open, "open")}${tile(t.late, "with an overdue deadline")}${tile(t.done, "completed")}</div>
    <div class="tcards">${bars("Repeat issues", t.repeats, "No supervisor has two grievances on the same article in this period.", t.repeats.length ? "The same article and supervisor more than once. Earlier cases can help show a pattern." : "")}
    ${bars("How they ended", t.results, "")}
    ${bars("By article", t.articles, "No articles yet.", `A grievance counts once for each article it cites, or that its template or issue statement names. ${left(t.noArt, "article")}`)}
    ${bars("By supervisor", t.supervisors, "No supervisors filled in yet.", left(t.noSup, "supervisor filled in"))}
    ${bars("By station", t.stations, "No stations filled in yet.", left(t.noSta, "station filled in"))}</div>` : `<div class="empty">No grievances in this period.</div>`}`;
}
function trendList(r) {
  const gs = r.ids.map(id => GRV.items.get(id)).filter(Boolean);
  modal(`<h3>${esc(r.label)} <span class="mute small" style="font-weight:400">${gs.length}</span></h3><div class="list" style="max-height:60vh;overflow:auto">${gs.map(g => `<button class="gitem" data-og="${esc(g.id)}"><b>${esc(g.title)}</b><span class="tag e">${esc(g.status)}</span><span class="mute small">${esc([g.grievant, g.gnum, usDate(g.dLearned)].filter(Boolean).join(" · "))}</span></button>`).join("")}</div><div class="row" style="margin-top:14px"><button class="btn" data-close>Close</button></div>`,
    c => c.addEventListener("click", e => { const o = e.target.closest("[data-og]"); if (o) { closeModal(); openGrievance(o.dataset.og); } }));
}
// ---- automatic grievance numbers: a format like {YYYY}-{NNN}, kept with your account ----
const GPREF = privateList("gprefs", () => { rebuildStarterDocs(); if (view === "griev" && !gCur) renderGriev(); });
const gPrefs = () => GPREF.items.get("prefs") || { id: "prefs", fmt: "", auto: false, next: 1, year: new Date().getFullYear(), branch: "" };
const fmtNumber = (fmt, n, y) => fmt.replace(/\{YYYY\}/g, y).replace(/\{YY\}/g, String(y).slice(2)).replace(/\{(N+)\}/g, (m, ns) => String(n).padStart(ns.length, "0"));
function numberState() { const p = gPrefs(), y = new Date().getFullYear(); return /\{YY(YY)?\}/.test(p.fmt) && p.year !== y ? { ...p, year: y, next: 1 } : p; } // a new year starts over at 1
const peekNumber = () => { const p = numberState(); return p.fmt ? fmtNumber(p.fmt, p.next, p.year) : ""; };
function takeNumber() { const p = numberState(); if (!p.fmt) return ""; const used = new Set(GRV.all().map(g => g.gnum)); let n = p.next, v; while (used.has(v = fmtNumber(p.fmt, n, p.year)) && n < p.next + 5000) n++; GPREF.put({ ...p, next: n + 1 }); return v; }
$("#gwrap").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.tpl) { newGrievance(b.dataset.tpl); renderGriev(); return; }
  if (b.dataset.st) { openStarter(b.dataset.st); return; }
  if (b.hasAttribute("data-sthid")) { stShowHidden = !stShowHidden; $("#stlist").innerHTML = starterListHtml(); return; }
  if (b.dataset.ren) { renameGrievance(b.dataset.ren); return; }
  if (b.dataset.g) { gCur = b.dataset.g; LS.set("jcam.gCur", gCur); renderGriev(); window.scrollTo(0, 0); return; }
  if (b.dataset.gv) { gView = b.dataset.gv; LS.set("jcam.gView", gView); gMonth = null; renderGriev(); const on = $(`#gwrap [data-gv="${gView}"]`); if (on) on.focus(); const ev = { cal: "griev_month", people: "griev_members", trends: "griev_trends" }[gView]; if (ev) track(ev); return; }
  if (b.dataset.cm) { const n = +b.dataset.cm, t = today(), from = n && gMonth || t; gMonth = new Date(from.getFullYear(), from.getMonth() + n, 1); $("#gcal").innerHTML = calHtml(GRV.all()); $(`#gcal [data-cm="${n}"]`).focus(); return; }
  if (b.dataset.a === "csv") { exportCsv(); return; }
  if (b.dataset.a === "ics") { exportIcs(); return; }
  if (b.dataset.a === "gset") { grievSettings(); return; }
  if (b.dataset.mem) { const m = PEOPLE.items.get(b.dataset.mem); if (m) memberForm(m); return; }
  if (b.dataset.a === "memnew") { memberForm({}); return; }
  if (b.dataset.memfrom) { const g = GRV.items.get(b.dataset.memfrom); if (g) memberForm(memFromGrievance(g)); return; }
  if (b.dataset.tr) { trendList(gTrend[+b.dataset.tr]); return; }
  if (b.dataset.a === "newg") { pickNew(); return; }
  const g = GRV.items.get(gCur); if (!g) return;
  if (b.dataset.cite != null) { addCite(g, $("#gwrap")._pass[+b.dataset.cite]); renderGriev(); toast("Cited"); return; }
  if (b.dataset.uncite != null) { g.cites.splice(+b.dataset.uncite, 1); GRV.put(g); renderGriev(); return; }
  if (b.dataset.unlog != null) { g.log.splice(+b.dataset.unlog, 1); GRV.put(g); $("#glog").innerHTML = logHtml(g); return; }
  if (b.dataset.unremand != null) { g.remands.splice(+b.dataset.unremand, 1); GRV.put(g); $("#gsteps").innerHTML = stepsHtml(g); return; }
  if (b.dataset.sidefile != null) { const f = g.files[+b.dataset.sidefile]; if (f.side) delete f.side; else f.side = "m"; gEvent(g, `File moved to ${f.side ? "management's side" : "the union's files"}: ${f.name}`); drawFiles(g); return; }
  if (b.dataset.unfile != null) { const f = g.files[+b.dataset.unfile]; modal(`<h3>Delete “${esc(f.name)}”?</h3><p>The file is removed from the server. It can't be undone.</p><div class="row"><button class="btn pri" data-yes>Delete</button><button class="btn" data-close>Cancel</button></div>`, c => c.querySelector("[data-yes]").onclick = async () => { closeModal(); try { await S.assets.delete(f.id); } catch (err) { if (err.code !== "not_found") { toast(err.message || "Not deleted"); return; } } g.files = g.files.filter(x => x.id !== f.id); GRV.put(g); drawFiles(g); }); return; }
  const a = b.dataset.a;
  if (a === "back") { gCur = null; LS.set("jcam.gCur", null); renderGriev(); }
  if (a === "done") { setStatus(g, "Closed"); renderGriev(); toast("Saved under Completed grievances"); }
  if (a === "reopen") { setStatus(g, "Draft"); renderGriev(); toast("Reopened"); }
  if (a === "del") modal(`<h3>Delete “${esc(g.title)}”?</h3><p>This removes the grievance${(g.files || []).length ? ` and its ${g.files.length} attached file${g.files.length === 1 ? "" : "s"}` : ""} from your account. It can't be undone.</p><div class="row"><button class="btn pri" data-yes>Delete</button><button class="btn" data-close>Cancel</button></div>`, c => c.querySelector("[data-yes]").onclick = () => { for (const f of g.files || []) S.assets && S.assets.delete(f.id).catch(() => { }); GRV.del(g.id); gCur = null; closeModal(); renderGriev(); });
  if (a === "copy") copy(assemble(g));
  if (a === "dl" && S.downloads) { try { await S.downloads.save({ filename: fileBase(g.title) + ".txt", data: assemble(g) }); gEvent(g, "Write-up downloaded (.txt)"); } catch (err) { toast("Download not saved"); } }
  if (a === "docx" && S.downloads) { if (await saveDocx(g.title, grievanceDocx(g))) gEvent(g, "Write-up downloaded (Word)"); }
  if (a === "packet") packetDialog(g);
  if (a === "info") { const txt = infoRequest(g); modal(`<h3>Information request</h3><p class="mute small">Edit as needed, then copy. Keep a dated copy for your file.</p><textarea style="min-height:320px" id="irtxt">${esc(txt)}</textarea><div class="row" style="margin-top:10px"><button class="btn pri" data-cp>Copy</button>${S.downloads ? `<button class="btn" data-dx>Download .docx</button>` : ""}<button class="btn" data-close>Close</button></div>`, c => {
    c.querySelector("[data-cp]").onclick = () => { copy(c.querySelector("#irtxt").value); gEvent(g, "Information request copied"); };
    const dx = c.querySelector("[data-dx]"); if (dx) dx.onclick = async () => { if (await saveDocx("Information request - " + g.title, buildDocx([{ type: "text", text: c.querySelector("#irtxt").value }], { title: "Information request — " + g.title }))) gEvent(g, "Information request downloaded (Word)"); };
  }); }
  if (a === "mempick") pickMember(g);
  if (a === "memuse") { const m = memberNamed(g.grievant); if (m) useMember(g, m); }
  if (a === "memsave") memberForm(memFromGrievance(g), m => useMember(g, m));
  if (a === "adddoc") { const v = $("#newdoc").value.trim(); if (v) { g.docs.push({ t: v, done: true }); GRV.put(g); renderGriev(); } }
  if (a === "ai") aiDraft(g);
  if (a === "aicopy") copyDraft(g);
  if (a === "log") { const inp = $("#lognew"), t = inp.value.trim(); if (!t) { inp.focus(); return; } g.log.push({ d: $("#logd").value || dayKey(new Date()), t: t.slice(0, 4000) }); GRV.put(g); inp.value = ""; $("#glog").innerHTML = logHtml(g); }
  if (a === "remand") { const d = $("#remd").value; if (!d) { $("#remd").focus(); return; } (g.remands = g.remands || []).push({ d, to: $("#remto").value, t: $("#remt").value.trim().slice(0, 500) }); g.log.push({ d, t: `Remanded to ${$("#remto").value}`, auto: 1 }); GRV.put(g); renderGriev(); }
  if (a === "num") { g.gnum = takeNumber(); GRV.put(g); renderGriev(); }
  if (a === "f8190") fill8190(g);
});
$("#gwrap").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "lognew") { e.preventDefault(); $('[data-a="log"]').click(); } });
$("#gwrap").addEventListener("change", async e => {
  const g = GRV.items.get(gCur); if (!g) return;
  if (e.target.matches("[data-sf]")) { g.startFormal = e.target.checked; GRV.put(g); renderGriev(); return; }
  if (e.target.id === "gfile") { const fs = [...e.target.files]; e.target.value = ""; await attachFiles(g, fs); return; }
  if (e.target.id === "gmfile") { const fs = [...e.target.files]; e.target.value = ""; await attachFiles(g, fs, "m"); return; }
  const f = e.target.dataset.f; if (!f || f === "status") return;
  if (f === "grievant") { grievantSet(g); return; }
  if (/^d/.test(f) || /Out$/.test(f)) { // a step's date or outcome: move the status along, update the deadlines
    const st = statusFor(g); if (st !== g.status) { g.status = st; GRV.put(g); const sel = $('[data-f="status"]'); if (sel) sel.value = st; drawSteps(g); }
    const box = $("#gsteps"), shown = () => box.querySelectorAll(":scope > fieldset").length, n = shown(), tmp = document.createElement("div"); tmp.innerHTML = stepsHtml(g);
    if (tmp.querySelectorAll(":scope > fieldset").length !== n) { box.innerHTML = tmp.innerHTML; const back = box.querySelector(`[data-f="${f}"]`); if (back) back.focus(); } // the next step opens
    const outEnds = { infAOut: ["Resolved", "Withdrawn"], forAOut: ["Resolved", "Withdrawn"], stepBOut: ["Resolved", "Withdrawn"], arbOut: ["Sustained", "Partly sustained", "Denied", "Settled", "Withdrawn"] }[f];
    if (outEnds && outEnds.includes(g[f]) && !isDone(g)) toast(`Outcome saved. If the case is finished, set its status to ${g[f] === "Withdrawn" ? "Withdrawn" : "Settled or Closed"}.`);
  }
});
function grievantSet(g) { // a saved member: fill in the rest. Someone else: take the last member's details off.
  const m = memberNamed(g.grievant); if (m && g.member === m.id) return;
  if (g.member) { dropMember(g); GRV.put(g); }
  if (m) useMember(g, m); else drawMember(g);
}
async function attachFiles(g, files, side = "") {
  let n = 0;
  for (const f of files) {
    if (f.size > 25 * 1048576) { toast(`${f.name} is over 25 MB`); continue; }
    try { const r = await S.assets.upload(f, { private: true }); track("griev_file"); g.files.push({ id: r.id, url: r.url, name: f.name || "file", size: f.size, type: f.type || "", at: Date.now(), ...(side ? { side } : {}) }); GRV.put(g); n++; drawFiles(g); }
    catch (err) { toast(err.message || `${f.name} didn't upload`); }
  }
  if (n) { g.log.push({ d: dayKey(new Date()), t: `Attached ${n === 1 ? files.find(Boolean).name : n + " files"}`, auto: 1 }); GRV.put(g); $("#glog").innerHTML = logHtml(g); toast(n === 1 ? "File attached" : `${n} files attached`); }
}
// The form asks for a few things the grievance doesn't hold; they're kept on the grievance for next time.
function fill8190(g) {
  const m = memberNamed(g.grievant), name = (g.grievant || "").trim(), x = g.f8190 || (m ? memFromMember(m) : {}), p = gPrefs();
  const yn = (k, l) => `<label>${l}<select id="f8${k}"><option value="">—</option><option value="yes"${x[k] === "yes" ? " selected" : ""}>Yes</option><option value="no"${x[k] === "no" ? " selected" : ""}>No</option></select></label>`;
  const inp = (k, l, v, ph = "") => `<label>${l}<input type="text" id="f8${k}" value="${esc(v || "")}" placeholder="${esc(ph)}" maxlength="60"></label>`;
  modal(`<h3>PS Form 8190</h3><p class="mute small">The Joint Step A form, filled in from this grievance: names, dates, issue, facts, your contentions and remedy. A few items aren't on the grievance; fill in what you know, or leave them blank and write them on the form.</p>
    <div class="form">${inp("phone", "2. Grievant's phone", x.phone)}<label>3. Seniority date<input type="date" id="f8seniority" value="${esc(x.seniority || "")}"></label>
      <label>4. Status<select id="f8status"><option value="">—</option>${["FT", "FTF", "PTR", "PTF", "CCA"].map(s => `<option${x.status === s ? " selected" : ""}>${s}</option>`).join("")}</select></label>
      ${inp("ein", "5. EIN", x.ein)}${inp("finance", "7. Finance no.", x.finance)}${inp("branch", "8. NALC branch no.", x.branch || p.branch)}${yn("mspb", "12a. Companion MSPB appeal?")}${yn("eeo", "12b. Companion EEO appeal?")}${inp("uspsNum", "14. USPS grievance no.", x.uspsNum)}</div>
    ${name && !isGroup(name) ? `<label class="chk" style="margin-top:10px"><input type="checkbox" id="f8keep" checked><span>${m ? `Keep ${esc(m.name)}'s details in Members up to date` : `Save ${esc(name)} to Members`}<br><span class="mute small">Phone, seniority date, status, EIN and finance no., so you don't have to type them again</span></span></label>` : ""}
    <p class="mute small">The filled form stays editable in any PDF reader. Text too long for a box goes on a continuation sheet at the end. Signatures and management's part are left for the meeting.</p>
    <div class="row" style="margin-top:10px"><button class="btn pri" data-go>Download the form</button><button class="btn" data-close>Cancel</button></div>`, c => {
    c.querySelector("[data-go]").onclick = () => {
      const v = k => c.querySelector("#f8" + k).value.trim();
      g.f8190 = Object.fromEntries(["phone", "seniority", "status", "ein", "finance", "branch", "mspb", "eeo", "uspsNum"].map(k => [k, v(k)]).filter(([, val]) => val));
      GRV.put(g); if (g.f8190.branch && !p.branch) GPREF.put({ ...gPrefs(), branch: g.f8190.branch });
      const keep = c.querySelector("#f8keep"), now = memFromGrievance(g);
      if (keep && keep.checked && [...MEM_OWN, "finance"].some(k => now[k])) { // a blank box leaves what's saved alone
        const was = memberNamed(name) || { id: uid(), created: Date.now() }, next = { ...was, ...Object.fromEntries(Object.entries(now).filter(([k, val]) => val && (k !== "name" || !was.name))) };
        PEOPLE.put(next); if (g.member !== next.id) { g.member = next.id; GRV.put(g); } drawMember(g);
      }
      closeModal(); make8190(g);
    };
  });
}
// ---- exports: a spreadsheet of every grievance, and upcoming deadlines as calendar entries ----
function exportCsv() {
  const cols = [["Title", g => g.title], ["Status", g => g.status], ["Local grievance #", g => g.gnum], ["Grievant", g => g.grievant], ["Craft / status", g => g.craft], ["Installation / station", g => g.station], ["Steward", g => g.steward], ["Supervisor", g => g.supervisor],
    ["Date(s) of violation", g => g.dIncident], ["Date learned", g => g.dLearned], ...STEPS.flatMap(s => s.dates.map(([k, l]) => [`${s.name}: ${l}`, g => g[k]]).concat([[`${s.name}: outcome`, g => g[s.out]]])),
    ["Remands", g => (g.remands || []).map(r => `${r.d} to ${r.to}`).join("; ")], ["Next deadline", g => { const n = nextDeadline(g, today()); return n ? n.label : ""; }], ["Next deadline date", g => { const n = nextDeadline(g, today()); return n ? dayKey(n.due) : ""; }],
    ["Issue", g => g.issue], ["Remedy", g => g.remedy], ["Management's contentions", g => g.mgmtSays], ["Union's answer", g => g.mgmtAnswer], ["Management's settlement offers", g => g.mgmtOffer], ["Union's settlement offers", g => g.unionOffer], ["Files attached", g => (g.files || []).length || ""], ["Created", g => g.created ? dayKey(new Date(g.created)) : ""], ["Last changed", g => g.updated ? dayKey(new Date(g.updated)) : ""], ["Completed", g => g.completed ? dayKey(new Date(g.completed)) : ""]];
  const cell = v => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; // a leading = + - @ would run as a formula in Excel
  const rows = GRV.all().sort((a, b) => (a.created || 0) - (b.created || 0)).map(g => cols.map(([, f]) => cell(f(g))).join(","));
  if (!rows.length) { toast("No grievances to export"); return; }
  track("griev_export");
  S.downloads.save({ filename: `Grievances ${dayKey(new Date())}.csv`, data: new Blob(["\ufeff" + [cols.map(c => cell(c[0])).join(","), ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" }) }).catch(() => toast("Download not saved"));
}
function exportIcs() {
  const ev = [], stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const tx = s => String(s || "").replace(/\\/g, "\\\\").replace(/[;,]/g, m => "\\" + m).replace(/\r?\n/g, "\\n");
  const fold = l => { const out = []; while (l.length > 73) { out.push(l.slice(0, 73)); l = " " + l.slice(73); } out.push(l); return out.join("\r\n"); };
  for (const g of GRV.all()) if (!isDone(g)) for (const d of deadlines(g)) {
    if (d.met || d.left < -30) continue;
    const day = dayKey(d.due).replace(/-/g, ""), next = dayKey(addDays(d.due, 1)).replace(/-/g, "");
    ev.push(["BEGIN:VEVENT", `UID:${g.id}-${d.id}-${day}@steward-helper`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${tx(`${d.label}: ${g.title}${g.gnum ? " (" + g.gnum + ")" : ""}`)}`, `DESCRIPTION:${tx(`Last day, Article ${d.ref}: ${d.note}.`)}`, "TRANSP:TRANSPARENT",
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${tx(d.label)}`, "TRIGGER:-PT16H", "END:VALARM", "END:VEVENT"].map(fold).join("\r\n"));
  }
  if (!ev.length) { toast("No upcoming deadlines to export"); return; }
  track("griev_calendar");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Steward Helper//Grievance deadlines//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Grievance deadlines", ...ev, "END:VCALENDAR"].join("\r\n") + "\r\n";
  S.downloads.save({ filename: `Grievance deadlines ${dayKey(new Date())}.ics`, data: new Blob([ics], { type: "text/calendar;charset=utf-8" }) }).catch(() => toast("Download not saved"));
  toast(`${ev.length} deadline${ev.length === 1 ? "" : "s"} exported. Open the file to add them to your calendar.`);
}
// ---- settings: grievance numbers, branch number, email reminders ----
function grievSettings() {
  const p = numberState(), mail = !!(SH && SH.health && SH.health.accounts && SH.health.mail);
  modal(`<h3>Grievance settings</h3>
    <h4 style="margin:12px 0 6px">Grievance numbers</h4>
    <p class="mute small" style="margin-top:0">Use your branch's format. <code>{YYYY}</code> is the year, <code>{YY}</code> its last two digits, and <code>{NNN}</code> the number, padded to as many digits as there are N's. With a year in the format, numbering starts over at 1 each January.</p>
    <div class="form"><label>Format<input type="text" id="gsfmt" value="${esc(p.fmt)}" placeholder="{YYYY}-{NNN}" maxlength="40"></label><label>Next number<input type="number" id="gsnext" min="1" max="99999" value="${esc(p.next)}"></label><label>NALC branch no.<input type="text" id="gsbranch" value="${esc(p.branch || "")}" maxlength="20"></label></div>
    <p class="small" id="gsprev" style="margin:6px 0"></p>
    <label class="chk"><input type="checkbox" id="gsauto"${p.auto ? " checked" : ""}><span>Number new grievances automatically</span></label>
    <h4 style="margin:16px 0 6px">Email reminders</h4>
    ${mail ? `<label class="chk"><input type="checkbox" id="gsremind"${p.remind ? " checked" : ""}><span>Email me before a grievance deadline</span></label>
      <div class="row" style="gap:6px;margin:4px 0 0 26px"><select id="gsdays">${[1, 2, 3].map(n => `<option value="${n}"${(p.remindDays || 2) === n ? " selected" : ""}>${n} day${n === 1 ? "" : "s"} before</option>`).join("")}</select></div>
      <p class="mute small">Sent to your account's email address in the morning. It gives only the due dates and a link to Steward Helper: never a grievance's title, names or details.</p>`
    : `<p class="mute small" style="margin-top:0">${SH && SH.health && SH.health.accounts ? "Email isn't set up on this server yet, so reminders aren't available. Ask your admin." : "Available on a Steward Helper server with accounts and email."}</p>`}
    <div class="row" style="margin-top:12px"><button class="btn pri" data-save>Save</button><button class="btn" data-close>Cancel</button></div>`, c => {
    const prev = () => { const f = c.querySelector("#gsfmt").value.trim(), n = Math.max(1, +c.querySelector("#gsnext").value || 1); c.querySelector("#gsprev").innerHTML = f ? /\{N+\}/.test(f) ? `Next number: <b>${esc(fmtNumber(f, n, new Date().getFullYear()))}</b>` : `<span style="color:var(--red)">Add {NNN} where the number goes.</span>` : `<span class="mute">No format: number grievances yourself.</span>`; };
    c.querySelector("#gsfmt").oninput = prev; c.querySelector("#gsnext").oninput = prev; prev();
    c.querySelector("[data-save]").onclick = () => {
      const fmt = c.querySelector("#gsfmt").value.trim();
      if (fmt && !/\{N+\}/.test(fmt)) { c.querySelector("#gsfmt").focus(); return; }
      const r = c.querySelector("#gsremind");
      GPREF.put({ ...p, id: "prefs", fmt, next: Math.max(1, Math.min(99999, Math.floor(+c.querySelector("#gsnext").value || 1))), year: new Date().getFullYear(), auto: !!fmt && c.querySelector("#gsauto").checked, branch: c.querySelector("#gsbranch").value.trim(),
        ...(r ? { remind: r.checked, remindDays: +c.querySelector("#gsdays").value } : {}) });
      closeModal(); toast("Settings saved"); renderGriev();
    };
  });
}
async function form8190Blob(g) {
  const cites = g.cites.length ? "\n\nContract provisions and references:\n" + g.cites.map(c => "- " + citeLabel(c)).join("\n") : "";
  const docs = g.docs.filter(d => d.done).map(d => d.t), files = (g.files || []).filter(f => f.side !== "m"), m = memberNamed(g.grievant); // item 17 counts the union's attachments
  const body = { ...g, f8190: g.f8190 || (m ? memFromMember(m) : undefined), mgmtSays: undefined, mgmtAnswer: undefined, mgmtOffer: undefined, unionOffer: undefined, contentions: (g.contentions || "").trim() + cites, attachments: docs.length + files.length, log: undefined, hist: undefined, cites: undefined, docs: undefined, files: undefined, branch: gPrefs().branch || "" };
  const r = await shFetch("api/forms/8190", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || "The form couldn't be filled"); }
  return r.blob();
}
async function make8190(g) {
  const b = $('[data-a="f8190"]'); if (b) { b.disabled = true; b.textContent = "Filling…"; }
  try {
    await S.downloads.save({ filename: `PS Form 8190 - ${fileBase(g.title)}.pdf`, data: await form8190Blob(g) });
    track("form8190"); gEvent(g, "PS Form 8190 downloaded");
  } catch (err) { toast(err.message || "The form couldn't be filled"); }
  finally { if (b) { b.disabled = false; b.textContent = "PS Form 8190"; } }
}
// ---- history: what changed and when, newest first ----
const histWhen = t => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
function histHtml(g, box) {
  const L = [...(g.hist || [])].reverse(), row = e => `<div class="logi"><span><span class="mute small">${esc(histWhen(e.t))}</span><br>${esc(histText(e))}</span></div>`;
  if (!L.length) return `<p class="mute small" style="margin:0">Nothing yet. Changes are written down here from now on.</p>`;
  const open = box && box.querySelector("details[open]");
  return L.slice(0, 5).map(row).join("") + (L.length > 5 ? `<details${open ? " open" : ""}><summary class="small" style="cursor:pointer;padding:6px 0">Earlier (${L.length - 5})</summary>${L.slice(5).map(row).join("")}</details>` : "");
}
// ---- case packet: one .zip to hand to the Formal A or Step B representative ----
function packetDialog(g) {
  const files = S.assets && SH ? g.files || [] : [], n = (g.hist || []).length;
  const chk = (attr, label, note, on) => `<label class="chk"><input type="checkbox" ${attr}${on ? " checked" : ""}><span>${label}${note ? `<br><span class="mute small">${note}</span>` : ""}</span></label>`;
  modal(`<h3>Case packet</h3><p class="mute small">One .zip file with the whole case, to hand to whoever takes it at the next step. It starts with a cover sheet listing the case details and what's inside.</p>
    ${chk('data-pk="writeup"', "Write-up (Word)", "", true)}
    ${SH ? chk('data-pk="form"', "PS Form 8190", g.f8190 || memberNamed(g.grievant) ? "Uses the extra details you last entered for it" : "Phone, seniority date, EIN and so on will be blank. To add them, use the PS Form 8190 button first.", true) : ""}
    ${hasMgmt(g) ? chk('data-pk="mgmt"', "Management's side", "Their contentions and your answer", true) : ""}
    ${hasOffers(g) ? chk('data-pk="offers"', "Settlement offers", "Leave these out if the case is going to arbitration. PS Form 8190 says its own settlement page has to come out of the file first.", false) : ""}
    ${chk('data-pk="hist"', "History", `What changed and when (${n} entr${n === 1 ? "y" : "ies"})`, n > 0)}
    ${chk('data-pk="log"', "Notes log", "Your private notes. Read them over before you include them.", false)}
    ${files.length ? `<h4 style="margin:12px 0 4px">Attached files</h4>${files.map((f, i) => chk(`data-pf="${i}"`, esc(f.name), (f.side === "m" ? "Management's · " : "") + fmtSize(f.size || 0), true)).join("")}` : ""}
    <p class="small" style="margin:12px 0 0">The packet isn't encrypted, so anyone who gets the file can open it. Share it only with people who need the case.</p>
    <p class="small" id="pkst" role="status" style="margin:8px 0 0"></p>
    <div class="row" style="margin-top:10px"><button class="btn pri" data-go>Download packet</button><button class="btn" data-close>Cancel</button></div>`, c => {
    const go = c.querySelector("[data-go]"), st = c.querySelector("#pkst");
    go.onclick = async () => {
      const on = k => { const x = c.querySelector(`[data-pk="${k}"]`); return !!(x && x.checked); };
      const want = { writeup: on("writeup"), form: on("form"), mgmt: on("mgmt"), offers: on("offers"), hist: on("hist"), log: on("log"), files: files.filter((f, i) => c.querySelector(`[data-pf="${i}"]`).checked) };
      if (!want.writeup && !want.form && !want.mgmt && !want.offers && !want.hist && !want.log && !want.files.length) { st.textContent = "Tick at least one thing to include."; return; }
      go.disabled = true;
      try {
        const blob = await buildPacket(g, want, t => { st.textContent = t; });
        if (!go.isConnected || !$("#modal").classList.contains("on")) return; // closed while it was being put together
        await S.downloads.save({ filename: `Case packet - ${fileBase([g.gnum, g.title].filter(Boolean).join(" "))}.zip`, data: blob });
        track("griev_packet");
        const parts = [want.writeup && "write-up", want.form && "PS Form 8190", want.mgmt && "management's side", want.offers && "settlement offers", want.hist && "history", want.log && "notes log", want.files.length && `${want.files.length} file${want.files.length === 1 ? "" : "s"}`].filter(Boolean);
        gEvent(g, "Case packet downloaded: " + parts.join(", ")); closeModal(); toast("Case packet downloaded");
      } catch (err) { st.textContent = err.message || "The packet couldn't be made."; go.disabled = false; }
    };
  });
}
async function buildPacket(g, want, say) {
  const name = packetNamer(), out = [], list = [], add = (file, data, what) => { out.push({ name: file, data }); list.push([file, what]); };
  const cover = name("0 Cover sheet.docx"), meta = (label, text) => ({ type: "meta", label, text });
  if (want.writeup) add(name("1 Write-up.docx"), grievanceDocx(g), "Issue, facts, contentions, cited provisions and remedy");
  if (want.form) { say("Filling in PS Form 8190…"); add(name("2 PS Form 8190.pdf"), await form8190Blob(g), "Joint Step A Grievance Form"); }
  const pages = (title, parts) => buildDocx([{ type: "title", text: `${title}: ${g.title}` }, ...parts.filter(([, t]) => (t || "").trim()).flatMap(([h, t]) => [{ type: "heading", text: h }, { type: "text", text: t }])], { title: `${title}: ${g.title}` });
  if (want.mgmt) add(name("3 Management's side.docx"), pages("Management's side", [["Management's contentions", g.mgmtSays], ["Union's answer", g.mgmtAnswer]]), "Management's contentions and the union's answer");
  if (want.offers) add(name("4 Settlement offers.docx"), pages("Settlement offers", [["Offered by management", g.mgmtOffer], ["Offered by the union", g.unionOffer]]), "Take out before arbitration");
  if (want.hist) add(name("5 History.docx"), buildDocx([{ type: "title", text: `History: ${g.title}` }, { type: "text", text: "Written down automatically by Steward Helper as the grievance was worked on. Times are when each change was entered, oldest first." },
    ...(g.hist || []).map(e => meta(histWhen(e.t), histText(e)))], { title: `History: ${g.title}` }), "What changed and when");
  if (want.log) add(name("6 Notes log.docx"), buildDocx([{ type: "title", text: `Notes log: ${g.title}` }, ...[...(g.log || [])].sort((a, b) => (a.d || "").localeCompare(b.d || "")).map(e => meta(usDate(e.d) || "—", e.t))], { title: `Notes log: ${g.title}` }), "The steward's dated notes");
  for (const [i, f] of want.files.entries()) {
    say(`Adding file ${i + 1} of ${want.files.length}…`);
    const r = await shFetch(fileUrl(f)).catch(() => null), data = r && r.ok ? await r.blob().catch(() => null) : null;
    if (!data) throw new Error(`“${f.name}” couldn't be read, so no packet was made. Try again, or untick it.`);
    add(name(f.name, f.side === "m" ? "Files from management/" : "Files/"), data, f.at ? `Attached ${new Date(f.at).toLocaleDateString()}` : "Attached file");
  }
  say("Putting it together…");
  const B = [{ type: "title", text: `Case packet: ${g.title}` }];
  [["Local grievance #", g.gnum], ["Status", g.status], ["Grievant", g.grievant], ["Craft / status", g.craft], ["Installation / station", g.station], ["Steward", g.steward], ["Supervisor", g.supervisor], ["Date(s) of violation", g.dIncident], ["Date learned", usDate(g.dLearned)], ...stepDates(g), ...(g.remands || []).map(r => ["Remanded", `${usDate(r.d)} to ${r.to}${r.t ? " (" + r.t + ")" : ""}`]), ["Packet made", fDate(new Date())]]
    .filter(x => x[1]).forEach(([l, t]) => B.push(meta(l, t)));
  const dls = isDone(g) ? [] : deadlines(g).filter(d => !d.met);
  if (dls.length) { B.push({ type: "heading", text: "Open time limits" }); dls.forEach(d => B.push(meta(d.label, `${fDate(d.due)} (Article ${d.ref})`))); }
  B.push({ type: "heading", text: "In this packet" }); list.forEach(([f, what]) => B.push(meta(f, what)));
  const missing = g.docs.filter(d => !d.done);
  if (missing.length) { B.push({ type: "heading", text: "Documents not marked as received" }); missing.forEach(d => B.push({ type: "text", text: "- " + d.t })); }
  return zipBlob([{ name: cover, data: buildDocx(B, { title: `Case packet: ${g.title}` }) }, ...out]);
}
// ---- month calendar: deadlines and step dates of the open grievances ----
let gView = LS.get("jcam.gView", "list"), gMonth = null;
if (!["list", "cal", "people", "trends"].includes(gView)) gView = "list";
const gTabs = () => `<div class="chips stabs seg" style="margin:0" role="group" aria-label="Grievances view">${[["list", "List"], ["cal", "Calendar"], ["people", "Members"], ["trends", "Trends"]].map(([k, l]) => `<button class="btn sm" data-gv="${k}" aria-pressed="${gView === k}">${l}</button>`).join("")}</div>`;
function calEvents(list) {
  const by = new Map(), add = (day, e) => { if (!by.has(day)) by.set(day, []); by.get(day).push(e); };
  for (const g of list) if (!isDone(g)) {
    for (const d of deadlines(g)) if (!d.met) add(dayKey(d.due), { g, kind: d.left < 0 ? "late" : "due", label: d.label, o: 0 });
    for (const s of STEPS) for (const [k, l] of s.dates) if (g[k]) add(g[k], { g, kind: "step", label: `${s.name}: ${l}`, o: 1 });
  }
  for (const l of by.values()) l.sort((a, b) => a.o - b.o || a.g.title.localeCompare(b.g.title));
  return by;
}
function calHtml(list) {
  const now = today(), m = gMonth || (gMonth = new Date(now.getFullYear(), now.getMonth(), 1)), by = calEvents(list), tk = dayKey(now);
  const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate(), lead = m.getDay(), cells = Math.ceil((lead + days) / 7) * 7;
  const ev = e => `<button class="cev ${e.kind}" data-g="${esc(e.g.id)}"><b>${e.kind === "late" ? "Overdue: " : e.kind === "due" ? "Due: " : ""}${esc(e.label)}</b><span>${esc([e.g.gnum, e.g.title].filter(Boolean).join(" · "))}</span></button>`;
  let grid = "", agenda = "";
  for (let i = 0; i < cells; i++) {
    const d = addDays(m, i - lead), k = dayKey(d), inM = d.getMonth() === m.getMonth(), es = by.get(k) || [];
    grid += `<div class="cday${inM ? "" : " out"}${k === tk ? " now" : ""}"><span class="cnum">${d.getDate()}</span>${es.map(ev).join("")}${es.length ? `<span class="cdots" aria-hidden="true">${es.slice(0, 4).map(e => `<i class="${e.kind}"></i>`).join("")}</span>` : ""}</div>`;
    if (inM && es.length) agenda += `<h4>${esc(fDate(d))}</h4>${es.map(ev).join("")}`;
  }
  return `<div class="row calhead"><button class="btn sm" data-cm="-1" aria-label="Previous month">‹</button><h3>${esc(m.toLocaleDateString(undefined, { month: "long", year: "numeric" }))}</h3><button class="btn sm" data-cm="1" aria-label="Next month">›</button><button class="btn sm" data-cm="0">Today</button></div>
    <div class="cal">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => `<div class="cdow">${d}</div>`).join("")}${grid}</div>
    <div class="cagenda">${agenda || `<p class="mute small">Nothing this month.</p>`}</div>
    <p class="mute small">Deadlines still to meet, and the step dates you've entered, for open grievances. Select one to open the grievance.</p>`;
}
$("#gwrap").addEventListener("input", e => {
  const g = GRV.items.get(gCur); if (!g) return;
  const f = e.target.dataset.f;
  if (f) { g[f] = e.target.value; GRV.put(g, 900); if (/^d|Out$/.test(f)) $("#gdl").innerHTML = dlHtml(deadlines(g)); const o = $("#gout"); if (o) o.textContent = assemble(g); }
  if (e.target.dataset.doc != null) { g.docs[+e.target.dataset.doc].done = e.target.checked; GRV.put(g, 400); const o = $("#gout"); if (o) o.textContent = assemble(g); }
});
$("#gwrap").addEventListener("change", e => { if (e.target.id === "stfile") { uploadStarters(e.target.files); e.target.value = ""; } });
$("#gwrap").addEventListener("input", e => { if (e.target.id === "stq") { stQ = e.target.value; $("#stlist").innerHTML = starterListHtml(); } });
$("#gwrap").addEventListener("change", e => { if (e.target.dataset.f === "status") { const g = GRV.items.get(gCur); const was = isDone(g); setStatus(g, e.target.value); if (was !== isDone(g)) { renderGriev(); toast(isDone(g) ? "Saved under Completed grievances" : "Moved back to open grievances"); } } });
$("#gwrap").addEventListener("change", e => { if (e.target.id === "gsince") { gSince = e.target.value; $("#gtrends").innerHTML = trendsHtml(GRV.all()); $("#gsince").focus(); } });
$("#gwrap").addEventListener("input", e => { if (e.target.id === "memq") { memQ = e.target.value; $("#memlist").innerHTML = peopleListHtml(); } });
$("#gwrap").addEventListener("input", e => { if (e.target.id === "gdq") { gDoneQ = e.target.value; const l = $("#gdlist"), tmp = document.createElement("div"); tmp.innerHTML = gDoneHtml(GRV.all()); l.replaceWith(tmp.querySelector("#gdlist")); } });

// ---------- grievance starters (.docx uploads kept on the self-hosted server) ----------
let starters = [], starterDocs = [], stQ = "", stShowHidden = false;
// Starters each person has hidden from their own lists: kept with their grievance settings, so only they see the change.
const hiddenSt = () => new Set((GPREF.items.get("sthide") || {}).ids || []);
const shownStarters = () => { const h = hiddenSt(); return h.size ? starters.filter(s => !h.has(s.id)) : starters; };
function setStarterHidden(id, on) { const h = hiddenSt(); if (on) h.add(id); else h.delete(id); GPREF.put({ id: "sthide", ids: [...h].filter(x => starters.some(s => s.id === x) || !starters.length) }); rebuildStarterDocs(); }
function rebuildStarterDocs() {
  starterDocs = [];
  for (const s of shownStarters()) {
    let buf = "", pi = 0;
    const flush = () => { if (buf) starterDocs.push({ src: "s", sid: s.id, title: s.title, pi: pi++, k: "s", t: buf, lt: buf.toLowerCase() }); buf = ""; };
    for (const para of (s.text || "").split(/\n\n/)) { if (buf && buf.length + para.length > 1200) flush(); buf += (buf ? "\n" : "") + para; }
    flush();
  }
}
function startersAttach() {
  if (!SH) return;
  S.db.collection("starters").onSnapshot(snap => {
    starters = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }));
    rebuildStarterDocs();
    if (view === "griev" && !gCur) { const l = $("#stlist"); if (l) { l.innerHTML = starterListHtml(); $("#stcount").textContent = starterCount(); } else renderGriev(); }
  }, () => { });
}
const starterCount = () => { const n = starters.length - shownStarters().length; return `${starters.length - n} on the server${n ? ` · ${n} hidden` : ""}`; };
function starterListHtml() {
  const q = stQ.trim().toLowerCase();
  const h = hiddenSt(), pool = stShowHidden ? starters : shownStarters();
  const list = q ? pool.filter(s => s.title.toLowerCase().includes(q) || (s.text || "").toLowerCase().includes(q)) : pool;
  const tog = h.size && starters.some(s => h.has(s.id)) ? `<button class="btn sm" data-sthid style="justify-self:start;margin-top:6px">${stShowHidden ? "Hide the hidden starters again" : `Show ${starters.filter(s => h.has(s.id)).length} hidden`}</button>` : "";
  if (!starters.length) return `<div class="empty">No starters yet. Upload your .docx grievance starters and they'll be kept on the server for everyone using it.</div>`;
  if (!list.length) return `<div class="empty">${q || !starters.length ? "No starters match." : "You've hidden all the starters."}</div>` + tog;
  return list.map(s => {
    const note = [q && !s.title.toLowerCase().includes(q) ? "text match" : "", s.bundled ? "" : [s.name && s.name !== s.title + ".docx" ? s.name : "", "added " + new Date(s.created).toLocaleDateString()].filter(Boolean).join(" · ")].filter(Boolean).join(" · ");
    return `<button class="gitem match" data-st="${esc(s.id)}"><b>${esc(s.title)}${h.has(s.id) ? ` <span class="tag">Hidden</span>` : ""}</b>${note ? `<span class="mute small">${esc(note)}</span>` : ""}</button>`;
  }).join("") + tog;
}
function startersHtml() {
  if (!SH) return `<h3>Grievance starters</h3><p class="mute small">Uploading .docx grievance starters needs the self-hosted server or the desktop app.</p>`;
  return `<div class="row" style="justify-content:space-between;align-items:baseline"><h3 style="margin:0">Grievance starters <span class="mute small" style="font-weight:400" id="stcount">${starterCount()}</span></h3>
    ${S.canEdit !== false ? `<label class="btn">Upload .docx files<input type="file" id="stfile" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple hidden></label>` : ""}</div>
    <p class="mute small">${S.canEdit !== false ? "Open a starter to read it, start a grievance from it, download, hide or delete it. Your own uploads are added here too; any whose title or text matches a starter already here is skipped." : "Open a starter to read it, start a grievance from it, or download it. Hide the ones you don't need: they're hidden only for you."}</p>
    <input type="search" id="stq" placeholder="Search starters (title or text)" value="${esc(stQ)}" style="width:100%;margin-bottom:8px">
    <div class="list stlist" id="stlist">${starterListHtml()}</div>`;
}
const MATCH_TXT = { identical: "has the same text as", same: "has the same title as", similar: "has a title very like" };
async function uploadStarter(file, mode = "new", id = "") {
  const r = await shFetch(`api/starters?mode=${mode}${id ? "&id=" + encodeURIComponent(id) : ""}`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(file.name || "") }, body: file });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return { status: "dup", ...j };
  if (!r.ok) return { status: "err", message: j.message || "Upload failed (HTTP " + r.status + ")" };
  return { status: j.replaced ? "replaced" : "added", title: j.title };
}
async function uploadStarters(files) {
  files = [...files]; if (!files.length) return;
  const rows = files.map(f => ({ f, st: "wait" }));
  const rowHtml = (x, i) => {
    let msg = "", btns = "";
    if (x.st === "wait") msg = `<span class="mute">waiting…</span>`;
    else if (x.st === "busy") msg = `<span class="mute">reading…</span>`;
    else if (x.st === "added") msg = `Added as “${esc(x.title)}”`;
    else if (x.st === "replaced") msg = `Replaced with “${esc(x.title)}”`;
    else if (x.st === "skipped") msg = `<span class="mute">Skipped</span>`;
    else if (x.st === "err") msg = `<span style="color:var(--red,#c4302b)">${esc(x.message)}</span>`;
    else if (x.st === "dup") {
      msg = `<b>Duplicate:</b> “${esc(x.title)}” ${MATCH_TXT[x.match]} “${esc(x.existing.title)}”.`;
      btns = `<button class="btn sm" data-skip="${i}">Skip</button><button class="btn sm" data-rep="${i}">Replace existing</button>${x.match === "similar" ? `<button class="btn sm" data-force="${i}">Add anyway</button>` : ""}`;
    }
    return `<div class="pass" style="font-family:inherit"><div class="meta"><b>${esc(x.f.name)}</b></div><div class="small">${msg}</div>${btns ? `<div class="row" style="margin-top:6px">${btns}</div>` : ""}</div>`;
  };
  const summary = () => { const c = k => rows.filter(x => x.st === k).length; return `${c("added")} added · ${c("replaced")} replaced · ${c("dup")} duplicate${c("dup") === 1 ? "" : "s"} to decide · ${c("skipped")} skipped · ${c("err")} failed`; };
  const draw = () => { const b = $("#strows"); if (b) { b.innerHTML = rows.map(rowHtml).join(""); $("#stsum").textContent = summary(); } };
  const run = async (i, mode, id) => { const x = rows[i]; x.st = "busy"; draw(); try { Object.assign(x, await uploadStarter(x.f, mode, id)); x.st = x.status; } catch (e) { x.st = "err"; x.message = "Upload failed"; } draw(); };
  modal(`<h3>Uploading grievance starters</h3><p class="small" id="stsum"></p><div id="strows" style="max-height:60vh;overflow:auto"></div>
    <div class="row" style="margin-top:10px"><button class="btn" data-skipall>Skip all duplicates</button><button class="btn pri" data-close>Done</button></div>`, c => {
    c.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.skip != null) { rows[+b.dataset.skip].st = "skipped"; draw(); }
      if (b.dataset.rep != null) { const x = rows[+b.dataset.rep]; run(+b.dataset.rep, "replace", x.existing.id); }
      if (b.dataset.force != null) run(+b.dataset.force, "force");
      if (b.dataset.skipall != null) { rows.forEach(x => { if (x.st === "dup") x.st = "skipped"; }); draw(); }
    });
  });
  draw();
  for (let i = 0; i < rows.length; i++) {
    const f = rows[i].f;
    if (!/\.docx$/i.test(f.name)) { rows[i].st = "err"; rows[i].message = /\.doc$/i.test(f.name) ? "Old .doc file: open it in Word and save it as .docx." : "Not a .docx file."; draw(); continue; }
    await run(i, "new");
  }
}
function starterSections(text) { // split a starter into grievance fields where it has headings like "Issue:" or "Remedy"
  const map = [[/^(statement of (the )?)?issues?( statements?)?$/i, "issue"], [/^(union('s)? )?(statement of )?facts?( and contentions)?$|^background$/i, "facts"], [/^(union('s)? )?(contentions?|arguments?|position)$/i, "contentions"], [/^(remedy|remedies|corrective action|remedy requested|requested remedy)( requested)?$/i, "remedy"]];
  // The end of the grievance part: an optional second block ("Add the following…") or an attached letter.
  const STOP = /^(add the following\b|(steward'?s? )?signature\s*:|interview( (form|sheet|questions))?$|(national\s+)?national association of letter carriers(\s+request for [a-z ]+)?$|request for (information|steward time)$)/i;
  const out = {}; let curF = null, hits = 0;
  for (const raw of text.split(/\n\n/)) {
    // drop form references: "Remedy: (Block 19 of PS Form 8190)" reads as "Remedy:"
    const para = raw.replace(/^•\s*/, "").replace(/^([A-Za-z' ]{3,40}?)\s*[:\-–—]?\s*\(\s*block\b[^)\n]*\)?\s*:?/i, "$1:");
    if (hits && STOP.test(para.trim())) break;
    // "Remedy:", "Issue: text", "Issue Statement (Block #15 on PS Form 8190):"
    const m = para.match(/^([A-Za-z' ]{3,40}?)\s*(?:\([^)\n]{0,60}\))?\s*[:.\-–—]?\s*(?:\n|$|:\s*(.*))/s);
    const head = m && map.find(([re]) => re.test(m[1].trim()));
    if (head) {
      if (out[head[1]]) break; // the same section again: a second, optional block starts here
      curF = head[1]; hits++; out[curF] = (m[2] != null ? m[2] : para.replace(/^[^\n]*\n?/, "")).trim(); continue;
    }
    if (curF) out[curF] = (out[curF] ? out[curF] + "\n\n" : "") + raw;
  }
  for (const k in out) out[k] = out[k].trim();
  return hits ? out : { contentions: text };
}
function grievanceFromStarter(s) {
  const g = newGrievance("blank"), sec = starterSections(s.text || "");
  g.title = s.title; g.starter = s.id;
  for (const k of ["issue", "facts", "contentions", "remedy"]) if (sec[k]) g[k] = sec[k];
  g.log.push({ d: dayKey(new Date()), t: `Started from grievance starter “${s.title}”. Change every fact and name to fit this case.`, auto: 1 });
  GRV.put(g); return g;
}
function openStarter(id) {
  const s = starters.find(x => x.id === id); if (!s) { toast("That starter is gone"); return; }
  modal(`<h3 style="margin-bottom:4px">${esc(s.title)}</h3><p class="mute small" style="margin-top:0">${esc(s.name || "")} · added ${new Date(s.created).toLocaleDateString()}${s.updated && s.updated !== s.created ? ` · updated ${new Date(s.updated).toLocaleDateString()}` : ""}</p>
    <div style="max-height:52vh;overflow:auto;white-space:pre-wrap;font:16px/1.6 var(--serif);background:var(--panel);border-radius:10px;padding:16px">${esc(s.text || "")}</div>
    <div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn pri" data-new>Start a grievance from this</button><button class="btn" data-cp>Copy text</button>${s.file ? `<a class="btn" href="_blob/${esc(s.file)}" download style="text-decoration:none">Download .docx</a>` : ""}<button class="btn" data-hide>${hiddenSt().has(s.id) ? "Unhide" : "Hide"}</button>${S.canEdit === true ? `<button class="btn" data-del>Delete from server</button>` : ""}<button class="btn" data-close>Close</button></div>`, c => {
    c.querySelector("[data-new]").onclick = () => { const g = grievanceFromStarter(s); closeModal(); openGrievance(g.id); toast("Draft started from the starter"); };
    c.querySelector("[data-cp]").onclick = () => copy(s.text || "");
    c.querySelector("[data-hide]").onclick = () => { const on = !hiddenSt().has(s.id); setStarterHidden(s.id, on); closeModal(); toast(on ? "Hidden. Only you see this change." : "Unhidden"); if (view === "griev" && !gCur) renderGriev(); };
    if (c.querySelector("[data-del]")) c.querySelector("[data-del]").onclick = () => modal(`<h3>Delete “${esc(s.title)}” from the server?</h3><p>This removes the starter and its stored .docx for everyone using this server. Drafts already started from it are kept. Backups made earlier still contain it.</p><div class="row"><button class="btn pri" data-yes>Delete</button><button class="btn" data-close>Cancel</button></div>`, c2 => c2.querySelector("[data-yes]").onclick = async () => {
      const r = await shFetch("api/starters/" + encodeURIComponent(s.id), { method: "DELETE" }).catch(() => null);
      if (!r || !r.ok) { toast("Couldn't delete it"); return; }
      starters = starters.filter(x => x.id !== s.id); rebuildStarterDocs(); closeModal(); toast("Deleted"); if (view === "griev") renderGriev();
    });
  });
}
function passagesForAi(q, n = 8) {
  return searchAll(q, {}, n + 4).filter(({ d }) => d.src !== "s" && (d.src !== "j" || ED.chapters[d.ci].kind !== "index")).slice(0, n).map(({ d }) => {
    if (d.src === "l") return { source: "Local MOU: " + d.title, page: d.pi + 1, text: d.t.slice(0, 900) };
    if (d.src === "m") { const M = MAN[d.mk], b = M.ed.chapters[d.ci].blocks[d.bi]; return { source: manEdLabel(d.mk) + " — " + M.info.title, page: b.pg, section: b.r || "", type: "USPS handbook / manual", text: d.t.slice(0, 900) }; }
    const c = ED.chapters[d.ci], b = c.blocks[d.bi];
    return { source: ED.title, page: b.pg, article: chLabel(c), section: b.r || "", type: d.k === "c" ? "contract language" : "JCAM explanation", text: d.t.slice(0, 900) };
  });
}
// The drafting request. For another chatbot (chat) there's no search tool, and the grievant's name is left out.
function draftPrompt(g, chat) {
  const t = tplOf(g);
  const pass = passagesFor(g).slice(0, 8).map(p => ({ article: p.ch, section: p.ref, page: p.pg, text: p.text.slice(0, 900) }));
  return `You are helping a union steward (NALC, city letter carriers) write the union's side of a grievance for the Joint Step A form.
Rules:
- Use ONLY the JCAM, contract, USPS manual and Local MOU text given below${chat ? "" : " or returned by the search_jcam tool"} as authority. Cite each point as (JCAM p. X-Y, Article N.N), (ELM 513.361) / (M-39 242.3) / (M-41 112.3), or (LMOU, page N). Manual provisions that directly relate to wages, hours or working conditions are enforceable through Article 19.
- Never invent facts, dates, names, case numbers or arbitration citations. Where a fact is missing, write [what is needed] in brackets.
- If managementContentions is given, answer each of its points in the union's contentions. Treat it as management's claim, not as fact.
- Write in plain, firm, factual language in the union's voice. Contentions should be numbered and each tie a fact to a provision.
- Return JSON only: {"issue": string, "facts": string, "contentions": string, "remedy": string (numbered lines), "missing": [questions the steward should answer]}.

Grievance type: ${t.name}
Current fields:
${JSON.stringify({ title: g.title, ...(chat ? {} : { grievant: g.grievant }), craft: g.craft, station: g.station, datesOfViolation: g.dIncident, dateLearned: g.dLearned, issue: g.issue, facts: g.facts, contentions: g.contentions, remedy: g.remedy, ...((g.mgmtSays || "").trim() ? { managementContentions: g.mgmtSays } : {}), documentsOnHand: g.docs.filter(d => d.done).map(d => d.t) }, null, 1)}

Passages the steward cited:
${JSON.stringify(g.cites.map(c => ({ source: c.edition, page: c.pg, section: c.ref, text: c.text.slice(0, 1200) })), null, 1)}

Suggested passages for this type of grievance:
${JSON.stringify(pass, null, 1)}`;
}
async function aiDraft(g) {
  const input = draftPrompt(g);
  modal(`<h3>Drafting with ${aiName()}…</h3><div class="prog"><i style="width:35%"></i></div><p class="mute small" id="aist">Reading the facts and the JCAM.</p><div class="row" style="margin-top:12px"><button class="btn" data-close>Cancel</button></div>`);
  const ctl = new AbortController(); const stop = () => ctl.abort();
  $("#modal").addEventListener("click", function h(e) { if (e.target.closest("[data-close]")) { stop(); this.removeEventListener("click", h); } });
  const tools = [{ name: "search_jcam", description: "Search the JCAM (plus the branch's Local MOUs and any USPS manuals loaded: ELM, M-39, M-41) for passages. Use specific words or a quoted phrase. Returns up to 8 passages with page and section.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }, execute: ({ query }) => { const st = $("#aist"); if (st) st.textContent = "Searching: " + query; return passagesForAi(query); } }];
  let out;
  try {
    if (typeof S.sample.json === "function") out = await S.sample.json(input, { tools, signal: ctl.signal });
    else { const r = await S.sample(input, { tools, signal: ctl.signal }); out = JSON.parse((r.text.match(/\{[\s\S]*\}/) || ["{}"])[0]); }
  } catch (err) {
    if (ctl.signal.aborted) return;
    modal(`<h3>Couldn't draft right now</h3><p>${esc(aiErr(err))}</p><button class="btn" data-close>Close</button>`); return;
  }
  showDraft(g, out, input);
}
// A suggested draft, from the service in use or pasted from a chatbot. Articles, M- and C-numbers the library
// doesn't have are removed, unless they were in what the steward gave it.
function showDraft(g, out, given) {
  if (!out || typeof out !== "object") { modal(`<h3>No draft came back</h3><button class="btn" data-close>Close</button>`); return; }
  const sc = citeScrubber(given);
  out = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, typeof v === "string" ? sc.scrub(v) : Array.isArray(v) ? v.filter(x => typeof x === "string").map(x => sc.scrub(x)) : v]));
  const parts = ["issue", "facts", "contentions", "remedy"].filter(k => typeof out[k] === "string" && out[k].trim());
  modal(`<h3>Suggested draft</h3><p class="mute small">Review every line against your facts before using it.</p>${sc.removed ? `<p class="small">${sc.removed} Article, M- or C-number${sc.removed === 1 ? "" : "s"} couldn't be found in the library and ${sc.removed === 1 ? "was" : "were"} cut. Look for “[citation removed]”.</p>` : ""}
    ${parts.map(k => `<div class="fld"><span><b>${k[0].toUpperCase() + k.slice(1)}</b><span class="row"><button class="btn sm" data-use="${k}" data-m="r">Replace</button><button class="btn sm" data-use="${k}" data-m="a">Append</button></span></span><textarea data-k="${k}" rows="6">${esc(out[k])}</textarea></div>`).join("")}
    ${Array.isArray(out.missing) && out.missing.length ? `<h3>Still needed</h3><ul class="small">${out.missing.map(m => `<li>${esc(m)}</li>`).join("")}</ul>` : ""}
    <div class="row" style="margin-top:12px"><button class="btn pri" data-all>Use all (replace)</button><button class="btn" data-close>Close</button></div>`, c => {
    c.addEventListener("click", e => {
      const u = e.target.closest("[data-use],[data-all]"); if (!u) return;
      const keys = u.dataset.all != null ? parts : [u.dataset.use];
      for (const k of keys) { const v = c.querySelector(`[data-k="${k}"]`).value; g[k] = u.dataset.m === "a" && g[k] ? g[k].trimEnd() + "\n\n" + v : v; }
      GRV.put(g); renderGriev(); toast("Draft inserted"); if (u.dataset.all != null) closeModal();
    });
  });
}

// ---------- Research: describe what happened, find what applies ----------
// Works with no API key: the phrasebook turns everyday wording into contract topics, keyword ranking
// scores every passage, and (on a server) the meaning search adds passages that say the same thing in
// other words. With an AI service connected, Enhanced Search also gets a written analysis whose citations are all checked
// against the library before they're shown.
const RS = { text: "", out: null, picked: new Map(), ai: null, seq: 0, busy: false };
const RS_EX = ["My supervisor made me work 2 hours of overtime on my own route, and I'm not on the ODL. Two carriers on the list were sent home on time.",
  "I was called into the office and asked about a missed scan. When I asked for a steward the supervisor said I didn't need one.",
  "A dog bit me on the route. I filled out a CA-1, and now they say there's no light duty and sent me home."];
function renderResearch() {
  const w = $("#rswrap");
  w.innerHTML = `<h2>Research</h2>
    <p class="lede">Describe what happened in your own words: who, what, when. Steward Helper finds the Articles, JCAM passages, manuals, MRS documents and grievance starters that apply.${S.sample ? ` Enhanced Search adds a written analysis by ${aiName()}.` : ""}</p>
    <form id="rsform"><textarea id="rstext" rows="5" maxlength="4000" placeholder="e.g. My supervisor made me stay 2 hours on my own route though I'm not on the ODL…" style="width:100%">${esc(RS.text)}</textarea>
    <div class="row" style="margin-top:8px"><button class="btn pri" type="submit">Find what applies</button>${S.sample ? `<button class="btn" type="button" data-a="rsenh">Enhanced Search</button>` : ""}<button class="btn" type="button" data-a="rscopy" title="For ChatGPT, Gemini, Claude or any other chatbot. No key needed.">Copy for AI</button><span class="mute small">Try:</span>${RS_EX.map((x, i) => `<button class="btn sm" type="button" data-rsex="${i}">${esc(x.split(/[.,]/)[0].slice(0, 42))}…</button>`).join("")}</div></form>
    <p class="mute small">Leave out names and anything private: the description stays in this window${S.sample ? `, unless you use Enhanced Search, which sends it to ${aiCompany()} for ${aiName()}'s analysis` : ""}. <b>Copy for AI</b> makes a request you can paste into any chatbot yourself.</p>
    <div id="rsout"></div>`;
  if (RS.out) drawResearch();
}
$("#rswrap").addEventListener("submit", e => { if (e.target.id !== "rsform") return; e.preventDefault(); runResearch($("#rstext").value); });
$("#rswrap").addEventListener("click", e => {
  const ex = e.target.closest("[data-rsex]"); if (ex) { $("#rstext").value = RS_EX[+ex.dataset.rsex]; runResearch(RS_EX[+ex.dataset.rsex]); return; }
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.rsst) { e.preventDefault(); openStarter(b.dataset.rsst); return; }
  if (b.dataset.rsnew != null) { startFromResearch(b.dataset.rsnew); return; }
  if (b.dataset.a === "rsai") aiResearch();
  if (b.dataset.a === "rsenh") runResearch($("#rstext").value, { ai: true });
  if (b.dataset.a === "rscopy") copyResearch();
});
$("#rswrap").addEventListener("change", e => {
  const k = e.target.dataset.pick; if (k == null) return;
  if (e.target.checked) RS.picked.set(k, RS.out.pass.get(k)); else RS.picked.delete(k);
  const n = $("#rspicked"); if (n) n.textContent = RS.picked.size ? `${RS.picked.size} passage${RS.picked.size === 1 ? "" : "s"} ticked will be cited` : "Tick passages to cite them";
});

const rsPassage = d => { // a search doc as a citable passage
  if (d.src === "l") { const L = lmous.find(v => v.id === d.lid); return { src: "l", lid: d.lid, para: d.qi, edition: L ? L.title : "Local MOU", ch: L ? L.title : "", pg: "page " + (d.pi + 1), ref: d.item || "", text: d.t, key: `${d.lid}:${d.qi}:${d.qi}` }; }
  if (d.src === "m") { const B = MAN[d.mk], c = B.ed.chapters[d.ci], b = c.blocks[d.bi]; return { src: "m", mk: B.key, short: B.info.short, edDate: B.ed.edition || "", edition: manEdLabel(B.key), chId: c.id, ch: `${B.info.short} ${manChLabel(c)}`, bi: d.bi, pg: b.pg, ref: b.r || "", kind: b.k, text: d.t, key: savedKey(B.key, d.ci, d.bi) }; }
  const c = ED.chapters[d.ci], b = c.blocks[d.bi];
  return { src: "j", edition: ED.title, chId: c.id, ch: chLabel(c), bi: d.bi, pg: b.pg, ref: b.r || c.num || "", kind: b.k, text: d.t, key: `${d.ci}:${d.bi}` };
};
const rsKey = d => d.src === "l" ? `l:${d.lid}:${d.qi}` : d.src === "m" ? `m:${d.mk}:${d.ci}:${d.bi}` : `j:${d.ci}:${d.bi}`;
const MRS_COLLS = new Set(["mrs", "mrsindex"]);

function rankResearch(text) {
  const topics = matchTopics(text, 4);
  const words = stWords(text).filter(w => !/^\d+$/.test(w) || w.length === 4).slice(0, 40);
  const phrases = [...new Set(topics.flatMap(t => t.topic.q.map(q => q.toLowerCase())))];
  const refs = [...new Set(topics.flatMap(t => t.topic.refs))];
  const docs = IX.docs.filter(d => ED.chapters[d.ci].kind !== "index").concat(lmouDocs, ...Object.values(MAN).map(M => M.ix.docs));
  const N = docs.length || 1, df = new Map();
  for (const t of [...words, ...phrases]) { let n = 0; for (const d of docs) if (d.lt.includes(t)) n++; df.set(t, n); }
  const idf = t => Math.log((N + 1) / ((df.get(t) || 0) + 0.5));
  const kw = new Map();
  for (const d of docs) {
    let s = 0, nw = 0, np = 0;
    for (const w of words) if (df.get(w) && d.lt.includes(w)) { s += Math.min(idf(w), 6); nw++; }
    for (const p of phrases) if (df.get(p) && d.lt.includes(p)) { s += 2 + idf(p); np++; }
    if (!s || !np && nw < 2) continue; // one stray word is not a match
    s *= Math.min(1, 0.4 + nw / Math.max(3, words.length) + np * 0.3);
    if (d.src === "j") { const r = ED.chapters[d.ci].blocks[d.bi].r || ""; if (refs.some(x => r === x || r.startsWith(x + "."))) s *= 1.6; if (d.k === "c") s *= 1.1; }
    if (d.t.length < 60) s *= 0.6; // headings and fragments say less
    kw.set(rsKey(d), { d, kw: s, sem: 0 });
  }
  // the MRS and the other steward resources
  const res = new Map();
  if (RES.all.length) {
    const rdf = new Map(), items = RES.all.filter(x => x.u), lt = x => (x._lt ||= [x.t, x.s, x.ss, x.g, x.d].filter(Boolean).join(" ").toLowerCase());
    for (const t of [...words, ...phrases]) { let n = 0; for (const x of items) if (lt(x).includes(t)) n++; rdf.set(t, n); }
    const ridf = t => Math.log((items.length + 1) / ((rdf.get(t) || 0) + 0.5));
    for (const x of items) {
      let s = 0, nw = 0, np = 0; const l = lt(x);
      for (const w of words) if (rdf.get(w) && l.includes(w)) { s += Math.min(ridf(w), 6); nw++; }
      for (const p of phrases) if (rdf.get(p) && l.includes(p)) { s += 2 + ridf(p); np++; }
      if (s && (np || nw >= 2)) res.set(x, { x, kw: s, sem: 0 });
    }
  }
  const ctx = { head: "", headW: [...new Set(phrases.flatMap(stWords))], textW: stWords(text), refs: refs.map(r => ({ r, w: r.includes(".") ? 6 : 1.5, label: "Article " + r })) };
  const sts = starterMatches(ctx, 8).map(r => ({ s: r.x, kw: r.score, sem: 0, why: r.why }));
  return { text, topics, words, phrases, kw, res, sts, meaning: null };
}
async function runResearch(text, { ai = false } = {}) {
  text = String(text || "").trim(); RS.text = text;
  if (text.length < 8) { $("#rsout").innerHTML = `<div class="empty">Describe what happened in a sentence or two.</div>`; return; }
  track("research");
  const seq = ++RS.seq; RS.picked.clear(); ai = ai && !!S.sample; RS.ai = ai ? { busy: true, status: "Finding passages…" } : null;
  RS.out = rankResearch(text); drawResearch();
  if (!SH) { if (ai) aiResearch(); return; }
  RS.out.meaning = { state: "loading" }; drawResearch();
  let j; try { const r = await shFetch("api/research/similar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q: text }) }); j = await r.json(); if (!r.ok) throw 0; } catch { j = { state: "error", hits: [] }; }
  if (seq !== RS.seq) return;
  const o = RS.out; o.meaning = j;
  for (const h of j.hits || []) {
    const sem = h.s;
    if (h.k === "j") { const d = IX.docs.find(x => x.ci === h.ci && x.bi === h.bi); if (!d || !d.t.startsWith(h.p) || ED.chapters[d.ci].kind === "index") continue; const k = rsKey(d); const e = o.kw.get(k) || { d, kw: 0, sem: 0 }; e.sem = Math.max(e.sem, sem); o.kw.set(k, e); }
    if (h.k === "r") { const x = RES.all.find(y => y.c === h.c && y.u === h.u && (y.d || "").startsWith(h.p)); if (!x) continue; const e = o.res.get(x) || { x, kw: 0, sem: 0 }; e.sem = Math.max(e.sem, sem); o.res.set(x, e); }
    if (h.k === "s") { const s = shownStarters().find(y => y.id === h.id); if (!s) continue; const e = o.sts.find(y => y.s === s); if (e) e.sem = Math.max(e.sem, sem); else o.sts.push({ s, kw: 0, sem, why: [] }); }
  }
  drawResearch();
  if (ai) aiResearch(); // Enhanced Search: the AI's analysis as well
}
function rsRank(list) { // keywords and meaning on one scale: the best of each counts 1
  const max = Math.max(1, ...list.map(e => e.kw)), top = Math.max(0, ...list.map(e => e.sem)), floor = Math.max(0.18, top - 0.16);
  const sem = e => top > floor && e.sem > floor ? (e.sem - floor) / (top - floor) : 0;
  return list.map(e => ({ ...e, score: e.kw / max + sem(e) })).filter(e => e.score > 0.08).sort((a, b) => b.score - a.score);
}
function drawResearch() {
  const o = RS.out, box = $("#rsout"); if (!o || !box) return;
  const terms = [...o.phrases, ...o.words.filter(w => w.length > 3)];
  const ranked = rsRank([...o.kw.values()]), pass = new Map();
  const pick = (list, n) => list.slice(0, n).map(({ d }) => { const k = rsKey(d); pass.set(k, rsPassage(d)); return `<div class="rsrow"><label class="rspick" title="Cite this in the grievance"><input type="checkbox" data-pick="${esc(k)}"${RS.picked.has(k) ? " checked" : ""}></label>${passageHtml(d, terms)}</div>`; }).join("");
  o.pass = pass;
  const jc = ranked.filter(e => e.d.src === "j"), mn = ranked.filter(e => e.d.src === "m"), lm = ranked.filter(e => e.d.src === "l");
  const res = rsRank([...o.res.values()]), mrs = res.filter(e => MRS_COLLS.has(e.x.c)), other = res.filter(e => !MRS_COLLS.has(e.x.c));
  const hid = hiddenSt(), sts = rsRank(o.sts.filter(e => !hid.has(e.s.id) && (e.sem >= 0.33 || e.kw >= 6 && e.why.some(w => !/^cites Article \d+$/.test(w))))).slice(0, 5); // only starters that really fit: citing a whole Article isn't enough
  const tpls = [...new Set(o.topics.map(t => t.topic.tpl).filter(Boolean))].map(id => TEMPLATES.find(t => t.id === id)).filter(Boolean);
  const refLink = r => { const [a, ...s] = r.split("."); const id = s.length ? resolveRef(a, s[0], s.slice(1).map(x => "." + x).join("").toUpperCase()) : "a" + a; return id ? `<a href="#${esc(id)}">Article ${esc(r)}</a>` : `Article ${esc(r)}`; };
  const m = o.meaning, mNote = !SH ? "" : !m ? "" : m.state === "loading" ? "Adding meaning matches…" : m.state === "off" ? "" : m.state === "error" ? "Meaning search isn't available right now; these are keyword matches." :
    m.ready ? (m.state === "updating" ? "Includes meaning matches (the library is being updated)." : "Includes meaning matches: passages that say the same thing in other words.") :
    m.state === "downloading" ? "Meaning search is being set up (downloading its model, about 23 MB). These are keyword matches for now; try again in a few minutes." :
    `Meaning search is preparing the library (${m.done || 0} of ${m.total || "…"} passages). These are keyword matches for now.`;
  box.innerHTML = `
    ${o.topics.length ? `<div class="card" style="margin:14px 0"><h3 style="margin-top:0">This sounds like</h3>${o.topics.map(({ topic: t, hits }) => `<div class="rstopic"><b>${esc(t.name)}</b> <span class="mute small">(“${esc(hits.slice(0, 2).join("”, “"))}”)</span><div class="small">${t.refs.map(refLink).join(" · ")}${t.man ? ` · ${t.man.map(esc).join(" · ")}` : ""}</div></div>`).join("")}</div>`
      : `<p class="mute small" style="margin-top:14px">No common situation recognised from the wording; showing the closest matches.</p>`}
    ${mNote ? `<p class="mute small">${esc(mNote)}</p>` : ""}
    ${RS.ai ? `<div class="card" id="rsai" style="margin:14px 0">${aiResearchHtml()}</div>` : S.sample ? "" : SH ? `<p class="mute small">For a written analysis as well, use <b>Copy for AI</b> with any chatbot, or add your own Claude, ChatGPT or Gemini API key in <a href="#settings">Settings</a>.</p>` : ""}
    <div class="card" style="margin:14px 0"><h3 style="margin-top:0">Start a grievance</h3>
      <p class="small mute" style="margin-top:0">Your description goes in as the facts, with the passages you tick below cited. <span id="rspicked">${RS.picked.size ? `${RS.picked.size} passage${RS.picked.size === 1 ? "" : "s"} ticked will be cited` : "Tick passages to cite them"}</span>.</p>
      ${sts.length ? `<b class="small">Grievance starters</b><div class="list" style="margin:6px 0 10px">${sts.map(e => `<div class="grow"><button class="gitem" data-rsst="${esc(e.s.id)}"><b>${esc(e.s.title)}</b>${e.why && e.why.length ? `<span class="mute small">${esc(e.why.slice(0, 2).join(" · "))}</span>` : ""}</button><button class="btn sm" data-rsnew="s:${esc(e.s.id)}">Start from this</button></div>`).join("")}</div>` : ""}
      <div class="row">${tpls.map(t => `<button class="btn sm" data-rsnew="t:${t.id}">${esc(t.name)}</button>`).join("")}<button class="btn sm" data-rsnew="t:blank">Blank grievance</button></div></div>
    <h3>JCAM and contract</h3>${jc.length ? pick(jc, 12) : `<div class="empty">No passages matched.</div>`}
    ${mn.length ? `<h3>Manuals</h3>${pick(mn, 6)}` : ""}
    ${lm.length ? `<h3>Local MOUs</h3>${pick(lm, 6)}` : ""}
    ${mrs.length ? `<h3>NALC Materials Reference System <span class="mute small" style="font-weight:400">opens on nalc.org</span></h3>${mrs.slice(0, 8).map(e => resItemHtml(e.x, terms)).join("")}` : ""}
    ${other.length ? `<h3>Steward resources <span class="mute small" style="font-weight:400">links to other sites</span></h3>${other.slice(0, 5).map(e => resItemHtml(e.x, terms)).join("")}` : ""}`;
}
function startFromResearch(what) {
  const [kind, id] = [what.slice(0, 1), what.slice(2)];
  let g;
  if (kind === "s") { const s = starters.find(x => x.id === id); if (!s) { toast("That starter is gone"); return; } g = grievanceFromStarter(s); }
  else g = newGrievance(id || "blank");
  g.facts = g.facts && kind === "s" ? RS.text + "\n\n" + g.facts : RS.text;
  for (const p of RS.picked.values()) addCite(g, p);
  if (RS.ai && RS.ai.out) g.log.push({ d: dayKey(new Date()), t: "Started from Research" + (RS.ai.out.summary ? ": " + RS.ai.out.summary.slice(0, 300) : ""), auto: 1 });
  GRV.put(g); gCur = g.id; LS.set("jcam.gCur", gCur); location.hash = "grievances"; toast(RS.picked.size ? `Grievance started with ${RS.picked.size} citation${RS.picked.size === 1 ? "" : "s"}` : "Grievance started");
}

// ---- the AI's analysis, with every citation checked against the library ----
function aiResearchHtml() {
  const a = RS.ai;
  if (!a) return "";
  const title = a.pasted ? "Your chatbot's analysis" : `${aiName()}'s analysis`;
  if (a.busy) return `<h3 style="margin-top:0">${title}</h3><div class="prog"><i style="width:40%"></i></div><p class="mute small" id="rsaist">${esc(a.status || "Reading your description and the passages…")}</p>`;
  if (a.err) return `<h3 style="margin-top:0">${title}</h3><p>${esc(a.err)}</p><button class="btn sm" data-a="rsai">Try again</button>`;
  const o = a.out, cite = c => `<a href="${esc(c.href)}"${c.p ? ` title="${esc(c.p.text.slice(0, 200))}"` : ""}${/^https:/.test(c.href) ? ` target="_blank" rel="noopener noreferrer"` : ""}>${esc(c.label)}</a>`;
  return `<h3 style="margin-top:0">${title}</h3>
    ${o.summary ? `<p>${esc(o.summary)}</p>` : ""}
    ${(o.points || []).map(p => `<div class="rspoint"><b>${esc(p.title)}</b><p style="margin:4px 0">${esc(p.text)}</p>${p.cites.length ? `<div class="small">${p.cites.map(cite).join(" · ")}</div>` : ""}</div>`).join("")}
    ${o.questions && o.questions.length ? `<b class="small">Facts to pin down</b><ul class="small" style="margin:4px 0 8px">${o.questions.map(q => `<li>${esc(q)}</li>`).join("")}</ul>` : ""}
    ${o.removed ? `<p class="mute small">${o.removed} citation${o.removed === 1 ? "" : "s"} it gave couldn't be found in the library and ${o.removed === 1 ? "was" : "were"} removed.</p>` : ""}
    <p class="mute small">A starting point: check every point against the contract and your facts.</p>`;
}
// The request, and what each id in it points to. For another chatbot (chat) there's no search tool, so it gets more passages.
function researchPrompt(chat) {
  const o = RS.out, ranked = rsRank([...o.kw.values()]).slice(0, chat ? 24 : 14);
  const lib = new Map(); // id the model may cite -> what it points to
  const addP = d => { const id = "P" + (lib.size + 1); const p = rsPassage(d); lib.set(id, { kind: "p", p, d, href: d.src === "l" ? `#lmou-${d.lid}/p${d.qi}` : d.src === "m" ? `#m/${d.mk}/b${d.ci}-${d.bi}` : `#b${d.ci}-${d.bi}`, label: citeOf(p) }); return id; };
  const pass = ranked.map(({ d }) => ({ id: addP(d), source: d.src === "j" ? (d.k === "c" ? "National Agreement" : "JCAM") : d.src === "m" ? MAN[d.mk].info.short : "Local MOU", cite: lib.get("P" + lib.size).label, text: d.t.slice(0, 900) }));
  const mrs = rsRank([...o.res.values()]).filter(e => MRS_COLLS.has(e.x.c)).slice(0, 8).map(e => { const id = "R" + (lib.size + 1); lib.set(id, { kind: "r", href: e.x.u, label: e.x.t }); return { id, document: e.x.t, summary: (e.x.d || e.x.s || "").slice(0, 500) }; });
  const input = `You are helping a union steward (NALC, city letter carriers) understand which contract provisions apply to a situation a carrier described.
Rules:
- Use ONLY the passages below${chat ? "" : " or returned by the search_library tool"} as authority. Cite them by their id (P1, P7, R2) in each point's "cites" list. Never cite anything else, and never invent article numbers, case numbers, M-numbers or arbitration awards.
- Be plain and practical. Say what the union would argue, and where the answer depends on facts not given, say which.
- Return JSON only: {"summary": string (2-3 sentences), "points": [{"title": string, "text": string, "cites": [ids]}] (2-6 points), "questions": [facts the steward should pin down], "template": one of ${JSON.stringify(TEMPLATES.map(t => t.id))} or null}.

What happened (the carrier's words):
${o.text}

Contract topics the wording suggests: ${o.topics.map(t => t.topic.name).join("; ") || "none recognised"}

Passages found:
${JSON.stringify(pass, null, 1)}

NALC Materials Reference System documents found:
${JSON.stringify(mrs, null, 1)}`;
  return { input, lib, addP };
}
async function aiResearch() {
  if (!S.sample || !RS.out) return;
  const seq = RS.seq, { input, lib, addP } = researchPrompt();
  RS.ai = { busy: true }; const box = () => $("#rsai"); if (box()) box().innerHTML = aiResearchHtml();
  const tools = [{ name: "search_library", description: "Search the JCAM, the National Agreement, any USPS manuals loaded (ELM, M-39, M-41) and the branch's Local MOUs. Use specific words or a quoted phrase. Returns passages, each with an id you can cite.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    execute: ({ query }) => { const st = $("#rsaist"); if (st) st.textContent = "Searching: " + query; return searchAll(String(query || ""), {}, 12).filter(({ d }) => d.src !== "s" && (d.src !== "j" || ED.chapters[d.ci].kind !== "index")).slice(0, 8).map(({ d }) => ({ id: addP(d), cite: lib.get("P" + lib.size).label, text: d.t.slice(0, 900) })); } }];
  let out;
  try {
    if (typeof S.sample.json === "function") out = await S.sample.json(input, { tools });
    else { const r = await S.sample(input, { tools }); out = JSON.parse((r.text.match(/\{[\s\S]*\}/) || ["{}"])[0]); }
  } catch (err) {
    if (seq !== RS.seq) return;
    RS.ai = { err: aiErr(err) }; if (box()) box().innerHTML = aiResearchHtml(); return;
  }
  if (seq !== RS.seq) return;
  track("research_ai");
  RS.ai = { out: checkAiCites(out, lib, input) }; if (box()) box().innerHTML = aiResearchHtml();
}
// Keep only citations that point at something in the library; also strip any article, M- or C-number
// written into the text that the library doesn't have.
// Numbers that were in the request itself (given) are left alone.
function citeScrubber(given = "") {
  const self = { removed: 0 }; let known = null; const had = new Set((given.match(/\b[MC]-?\d{4,5}\b/g) || []).map(x => x[0] + x.replace(/\D/g, "").padStart(5, "0")));
  const knownRefs = () => known ||= new Set(ED.chapters.flatMap(c => c.blocks.map(b => (b.r || "").toUpperCase()).filter(Boolean))); // every section number the JCAM uses
  self.scrub = t => t.replace(/\b(M|C)-?(\d{4,5})\b/g, (m, k, n) => { const num = `${k}-${n.padStart(5, "0")}`; if (had.has(k + n.padStart(5, "0"))) return m; if (k === "M" && RES.all.some(x => (x.t || "").toUpperCase() === num)) return m; self.removed++; return "[citation removed]"; })
    .replace(/\bArticle\s+(\d{1,2})(?:\.(\d{1,2})((?:\.[A-Za-z0-9]{1,3})*))?/g, (m, a, s, rest) => {
      if (!IX.chById.has("a" + a)) { self.removed++; return "[citation removed]"; }
      if (!s) return m;
      const want = ["a" + a, s, ...(rest || "").toUpperCase().split(".").filter(Boolean)], id = resolveRef(a, s, (rest || "").toUpperCase());
      if (id && id.toUpperCase() === want.join("-").toUpperCase() || knownRefs().has([a, s, ...want.slice(2)].join(".").toUpperCase())) return m;
      self.removed++; return "Article " + (id ? id.slice(1).split("-").join(".") : a); // keep only the part that exists
    });
  return self;
}
function checkAiCites(out, lib, given) {
  const sc = citeScrubber(given), scrub = sc.scrub, str = v => typeof v === "string" ? v.trim() : "";
  const points = (Array.isArray(out && out.points) ? out.points : []).slice(0, 8).map(p => {
    const cites = []; for (const id of Array.isArray(p && p.cites) ? p.cites : []) { const x = lib.get(String(id).trim()); if (x) { if (!cites.includes(x)) cites.push(x); } else sc.removed++; }
    return { title: scrub(str(p && p.title)).slice(0, 200), text: scrub(str(p && p.text)).slice(0, 2000), cites };
  }).filter(p => p.title || p.text);
  for (const x of points.flatMap(p => p.cites)) if (x.kind === "p") { const d = x.d, k = rsKey(d); if (!RS.picked.has(k)) { RS.picked.set(k, x.p); const cb = $(`[data-pick="${CSS.escape(k)}"]`); if (cb) cb.checked = true; } } // what the AI relied on is ticked to cite
  const n = $("#rspicked"); if (n) n.textContent = `${RS.picked.size} passage${RS.picked.size === 1 ? "" : "s"} ticked will be cited`;
  return { summary: scrub(str(out && out.summary)).slice(0, 1200), points, questions: (Array.isArray(out && out.questions) ? out.questions : []).map(q => scrub(str(q)).slice(0, 300)).filter(Boolean).slice(0, 10), removed: sc.removed };
}

// ---------- Copy for AI: the same requests, for a chatbot of your own (no key) ----------
const CHATBOTS = [["ChatGPT", "https://chatgpt.com/"], ["Gemini", "https://gemini.google.com/"], ["Claude", "https://claude.ai/new"]];
// What came back may be bare JSON, JSON inside a code block, or just prose.
function readAnswer(text) {
  const t = String(text || "").trim(), m = /```(?:json)?\s*(\{[\s\S]*\})\s*```/i.exec(t) || /(\{[\s\S]*\})/.exec(t);
  if (m) for (const x of [m[1], m[1].replace(/[\u201c\u201d]/g, '"').replace(/,\s*([}\]])/g, "$1")]) { try { const j = JSON.parse(x); if (j && typeof j === "object" && !Array.isArray(j)) return j; } catch { } }
  return null;
}
// parse(text) uses the answer and returns "" when it worked, or what's wrong with it
function copyDialog({ title, input, names = [], parse }) {
  const found = names.filter(n => n && new RegExp(`(^|[^\\w])${reEsc(n)}([^\\w]|$)`, "i").test(input));
  modal(`<h3>${title}</h3>
    <p class="small" style="margin-top:0"><b>1.</b> Copy this request and paste it into any chatbot. It holds your description, the passages found, and rules against inventing citations.</p>
    ${found.length ? `<p class="small" style="color:var(--red)">It mentions ${found.map(n => `“${esc(n)}”`).join(" and ")}. Change names in the box before you copy it.</p>` : ""}
    <textarea id="cptxt" rows="6" aria-label="The request" style="width:100%;font-size:13px">${esc(input)}</textarea>
    <div class="row" style="margin-top:8px"><button class="btn pri" data-cpgo>Copy</button>${CHATBOTS.map(([n, u]) => `<a class="btn sm" href="${u}" target="_blank" rel="noopener noreferrer">Open ${n}</a>`).join("")}</div>
    <p class="mute small" style="margin:8px 0 14px">Read it for names and private details first: a chatbot company may keep what you paste, and may use it to train its AI. Nothing is sent until you paste it yourself.</p>
    <p class="small" style="margin:0 0 6px"><b>2.</b> Paste the chatbot's whole answer here, and its citations are checked against the library.</p>
    <textarea id="cpans" rows="5" aria-label="The chatbot's answer" placeholder="Paste the answer here" style="width:100%;font-size:13px"></textarea>
    <p class="small" id="cpmsg" role="status" style="color:var(--red);margin:6px 0 0"></p>
    <div class="row" style="margin-top:8px"><button class="btn pri" data-use>Check and use the answer</button><button class="btn" data-close>Close</button></div>`, c => {
    const tx = c.querySelector("#cptxt"), go = c.querySelector("[data-cpgo]");
    go.onclick = async () => {
      let ok = false; try { await navigator.clipboard.writeText(tx.value); ok = true; } catch { tx.focus(); tx.select(); try { ok = document.execCommand("copy"); } catch { } } // plain http has no clipboard API
      go.textContent = ok ? "Copied" : "Press Ctrl+C to copy"; if (ok) track("ai_copy");
    };
    c.querySelector("[data-use]").onclick = () => { const bad = parse(c.querySelector("#cpans").value); if (bad) c.querySelector("#cpmsg").textContent = bad; else track("ai_paste"); };
  });
}
const CHAT_JSON = "\n\nRespond with a single JSON object in a code block and nothing else.";
function copyDraft(g) {
  const input = draftPrompt(g, true) + CHAT_JSON, nm = s => (s || "").split(/[,\s]+/).filter(w => w.length > 2);
  copyDialog({ title: "Draft with your own chatbot", input, names: [...new Set([...nm(g.grievant), ...nm(g.supervisor)])], parse: text => {
    const j = readAnswer(text);
    if (!j || !["issue", "facts", "contentions", "remedy"].some(k => typeof j[k] === "string" && j[k].trim())) return text.trim() ? "That doesn't have the parts of a draft in it. Copy the chatbot's whole answer, including the { } part, or ask it to answer again in the format requested." : "Paste the answer first.";
    showDraft(g, j, input); return "";
  } });
}
async function copyResearch() {
  const text = $("#rstext").value.trim();
  if (!RS.out || RS.text !== text) await runResearch(text);
  if (!RS.out || RS.text !== text || text.length < 8) return;
  const seq = RS.seq;
  if (!RS.copy || RS.copy.seq !== seq) { const { input, lib } = researchPrompt(true); RS.copy = { seq, lib, input: input + CHAT_JSON }; } // the same ids if it's opened again to paste the answer
  const { input, lib } = RS.copy;
  copyDialog({ title: "Analysis from your own chatbot", input, parse: t => {
    if (seq !== RS.seq) return "The search has changed since this was copied. Copy it again.";
    if (t.trim().length < 20) return "Paste the answer first.";
    let j = readAnswer(t);
    if (!j || !Array.isArray(j.points) && !j.summary) j = { points: t.trim().split(/\n\s*\n/).map(x => ({ title: "", text: x.replace(/\*\*|^#+\s*/gm, ""), cites: [...new Set(x.match(/\b[PR]\d{1,2}\b/g) || [])] })) }; // prose: each paragraph is a point
    RS.ai = { pasted: true, out: checkAiCites(j, lib, input) }; closeModal(); drawResearch(); const b = $("#rsai"); if (b) b.scrollIntoView({ block: "center" }); return "";
  } });
}

// ---------- local MOUs ----------
let lmous = [], lmouPages = {}, lmouDocs = [], lCur = null, lDraft = null;
function rebuildLmouDocs() {
  lmouDocs = [];
  for (const L of lmous) lmouLayout(L.id).paras.forEach((p, qi) => lmouDocs.push({ src: "l", lid: L.id, title: L.title, pi: p.pi, qi, item: p.item ? "Item " + p.item.n : "", k: "l", t: p.t, lt: p.t.toLowerCase() }));
}
function lmouLocalLoad() { lmous = LS.get("jcam.lmous", []); lmouPages = LS.get("jcam.lmouPages", {}); rebuildLmouDocs(); }
function lmouLocalSave() { LS.set("jcam.lmous", lmous); LS.set("jcam.lmouPages", lmouPages); }
// On a server with accounts, members can upload LMOUs and forms of their own. Those are kept in their
// own space (data/users/<id>/…) and seen only by them; the shared ones can be changed only by an admin.
const acctMember = () => !!(SH && SH.health.accounts && S.uid && S.canEdit === false);
const mySpace = () => `data/users/${S.uid}/lists/`;
const canChange = x => !!x && (x.mine ? true : S.canEdit !== false);
const lpath = L => (L.mine ? mySpace() : "") + "lmous/" + L.id;
async function lmouCloudAttach() {
  const part = { shared: [], mine: [] };
  const watch = (col, key) => S.db.collection(col).onSnapshot(async snap => {
    if (snap.metadata.fromCache) return;
    const metas = snap.docs.map(d => ({ id: d.id, ...d.data(), ...(key === "mine" ? { mine: true } : {}) }));
    for (const m of metas) if (!lmouPages[m.id] || lmouPages[m.id].length !== m.pages || (lmous.find(x => x.id === m.id) || {}).updated !== m.updated) {
      try { const ps = await S.db.doc(lpath(m)).collection("pages").get(); const arr = []; ps.docs.forEach(d => { const x = d.data(); arr[x.n] = x.text || ""; }); lmouPages[m.id] = arr; } catch (e) { }
    }
    part[key] = metas;
    lmous = part.shared.concat(part.mine).sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    rebuildLmouDocs(); if (view === "lmou" && !lDraft) renderLmou();
  }, () => { });
  watch("lmous", "shared");
  if (acctMember()) watch(mySpace() + "lmous", "mine");
}
// ---------- forms ----------
// Frequently used forms (PDF or Word), stored on the server and listed on the Forms tab.
let forms = [], fq = "", fcat = "";
const formCats = () => [...new Set(forms.map(f => (f.cat || "").trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }));
const catList = id => `<datalist id="${id}">${formCats().map(c => `<option value="${esc(c)}">`).join("")}</datalist>`;
const cleanCat = s => String(s || "").replace(/\s+/g, " ").trim().slice(0, 80);
const FORM_TYPES = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const formExt = name => (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || "";
const fmtSize = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const fpath = f => (f.mine ? mySpace() : "") + "forms/" + f.id;
const sortForms = () => forms.sort((x, y) => (x.title || "").localeCompare(y.title || "", undefined, { numeric: true, sensitivity: "base" }));
function formsAttach() {
  const part = { shared: [], mine: [] };
  const watch = (col, key) => S.db.collection(col).onSnapshot(snap => {
    if (snap.metadata.fromCache) return;
    part[key] = snap.docs.map(d => ({ id: d.id, ...d.data(), ...(key === "mine" ? { mine: true } : {}) }));
    forms = part.shared.concat(part.mine); sortForms();
    if (view === "forms") renderForms();
  }, () => { });
  watch("forms", "shared");
  if (acctMember()) watch(mySpace() + "forms", "mine");
}
function renderForms() {
  const w = $("#fwrap"), on = !!(S.db && S.assets), canAdd = on && (S.canEdit !== false || acctMember());
  const q = fq.trim().toLowerCase(), list = q ? forms.filter(f => (f.title + " " + f.name + " " + (f.cat || "")).toLowerCase().includes(q)) : forms;
  const cats = formCats(), byCat = new Map([...cats.map(c => [c, []]), ["", []]]);
  for (const f of list) byCat.get(cleanCat(f.cat)).push(f);
  w.innerHTML = `<h2>Forms</h2>
    <p class="lede">Keep the forms you use often in one place: PS forms, RFIs, steward time requests, interview sheets. PDFs open in a new tab; Word files download.${acctMember() ? " The forms you upload are yours: only you can see them. The others come from this server, and only an admin can change them." : ""}</p>
    ${!on ? `<div class="empty">Forms are stored on your JCAM server. Open this page from the self-hosted server or the desktop app to use them.</div>` : `
    ${canAdd ? `<div class="row" style="margin:12px 0;flex-wrap:wrap"><label class="btn pri" style="cursor:pointer">Upload forms<input type="file" id="ffiles" multiple accept=".pdf,.docx,application/pdf,${FORM_TYPES.docx}" hidden></label><label class="small" style="display:flex;gap:6px;align-items:center">Category <input type="text" id="fcat" list="fcats" value="${esc(fcat)}" placeholder="optional" maxlength="80" style="width:180px" aria-label="Category for new uploads"></label>${catList("fcats")}<span class="mute small" id="fprog">PDF or Word (.docx), several at once is fine.</span></div>` : ""}
    ${forms.length > 6 ? `<input type="search" id="fq" value="${esc(fq)}" placeholder="Filter forms" aria-label="Filter forms" style="width:100%;max-width:420px;margin:4px 0 12px">` : ""}
    <div id="flist">${list.length ? [...byCat].filter(([, fs]) => fs.length).map(([cat, fs]) => `${cats.length ? `<h3 class="fcat">${esc(cat || "No category")} <span class="mute small">${fs.length}</span></h3>` : ""}<div class="list">${fs.map(f => {
      const ext = formExt(f.name), pdf = ext === "pdf", href = "_blob/" + encodeURIComponent(f.file);
      return `<div class="frow"><div class="fmain"><b>${esc(f.title)}${f.mine && acctMember() ? ` <span class="tag">Yours</span>` : ""}</b><span class="mute small"><span class="tag ${pdf ? "" : "e"}">${pdf ? "PDF" : "Word"}</span> ${esc(f.name)} · ${fmtSize(f.size || 0)} · added ${new Date(f.created).toLocaleDateString()}</span></div>
        <div class="row">${pdf ? `<a class="btn sm" href="${href}" target="_blank" rel="noopener">Open</a>` : ""}<a class="btn sm" href="${href}" download="${esc(f.name)}">Download</a>${on && canChange(f) ? `<button class="btn sm" data-fren="${esc(f.id)}">Edit</button><button class="btn sm" data-fdel="${esc(f.id)}">Delete</button>` : ""}</div></div>`;
    }).join("")}</div>`).join("") : `<div class="empty">${q ? "No form matches." : "No forms yet." + (canAdd ? " Upload the PDFs and Word files you use most." : "")}</div>`}</div>`}`;
}
async function uploadForms(files) {
  const prog = $("#fprog"); let added = 0; const skipped = [];
  track("form_upload", files.length);
  for (const f of [...files].sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }))) {
    const ext = formExt(f.name);
    if (!FORM_TYPES[ext]) { skipped.push(f.name + " (not a PDF or .docx)"); continue; }
    if (f.size > 60 * 1048576) { skipped.push(f.name + " (over 60 MB)"); continue; }
    if (forms.some(x => x.name === f.name && x.size === f.size)) { skipped.push(f.name + " (already here)"); continue; }
    if (prog) prog.textContent = `Uploading ${f.name}…`;
    try {
      const blob = f.type ? f : new Blob([f], { type: FORM_TYPES[ext] }); if (!f.type) blob.name = f.name;
      const r = await S.assets.upload(blob);
      const id = uid(), title = f.name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim() || f.name;
      const rec = { title, name: f.name, file: r.id, size: f.size, created: Date.now(), updated: Date.now(), ...(cleanCat(fcat) ? { cat: cleanCat(fcat) } : {}) };
      const mine = acctMember();
      await S.db.doc(fpath({ id, mine })).set(rec);
      forms = forms.filter(x => x.id !== id).concat([{ id, ...rec, ...(mine ? { mine: true } : {}) }]); added++;
    } catch (e) { skipped.push(f.name + (e && e.code === "quota_exceeded" ? " (you've used all your upload space)" : " (upload failed)")); }
  }
  forms.sort((x, y) => (x.title || "").localeCompare(y.title || "", undefined, { numeric: true, sensitivity: "base" }));
  renderForms();
  const msg = `${added} form${added === 1 ? "" : "s"} added`;
  if (skipped.length) modal(`<h3>${msg}</h3><p>Skipped:</p><ul>${skipped.map(s => `<li>${esc(s)}</li>`).join("")}</ul><div class="row"><button class="btn pri" data-close>OK</button></div>`);
  else toast(msg);
}
$("#fwrap").addEventListener("change", e => { if (e.target.id === "ffiles" && e.target.files.length) { const fl = [...e.target.files]; e.target.value = ""; uploadForms(fl); } });
$("#fwrap").addEventListener("input", e => { if (e.target.id === "fcat") { fcat = e.target.value; return; } if (e.target.id === "fq") { fq = e.target.value; const pos = e.target.selectionStart; renderForms(); const i = $("#fq"); if (i) { i.focus(); i.setSelectionRange(pos, pos); } } });
$("#fwrap").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  const f = forms.find(x => x.id === (b.dataset.fren || b.dataset.fdel)); if (!f) return;
  if (b.dataset.fren) modal(`<h3>Edit form</h3><form id="frenf" class="form"><label>Title<input type="text" id="frent" value="${esc(f.title)}" maxlength="200" style="width:100%" autofocus></label><label>Category<input type="text" id="frenc" list="fcats2" value="${esc(f.cat || "")}" maxlength="80" placeholder="e.g. PS forms, RFIs, Leave" style="width:100%"></label>${catList("fcats2")}<div class="row" style="margin-top:12px"><button class="btn pri" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></div></form>`, c => {
    const inp = c.querySelector("#frent"); inp.select();
    c.querySelector("#frenf").onsubmit = async ev => {
      ev.preventDefault(); const t = inp.value.trim(), cat = cleanCat(c.querySelector("#frenc").value); if (!t) { inp.focus(); return; }
      if (t !== f.title || cat !== cleanCat(f.cat)) {
        const rec = { ...Object.fromEntries(Object.entries(f).filter(([k]) => !["id", "cat", "mine"].includes(k))), title: t, updated: Date.now(), ...(cat ? { cat } : {}) };
        try { await S.db.doc(fpath(f)).set(rec); f.title = t; if (cat) f.cat = cat; else delete f.cat; } catch (err) { toast("Couldn't save it"); return; }
        forms.sort((x, y) => (x.title || "").localeCompare(y.title || "", undefined, { numeric: true, sensitivity: "base" }));
      }
      closeModal(); renderForms(); toast("Saved");
    };
  });
  if (b.dataset.fdel) modal(`<h3>Delete “${esc(f.title)}”?</h3><p>${f.mine ? "This removes your copy of the file." : "This removes the file from the server for everyone using it. Backups made earlier still contain it."}</p><div class="row"><button class="btn pri" data-yes>Delete</button><button class="btn" data-close>Cancel</button></div>`, c => c.querySelector("[data-yes]").onclick = async () => {
    try { await S.db.doc(fpath(f)).delete(); await S.assets.delete(f.file).catch(() => { }); } catch (err) { toast("Couldn't delete it"); return; }
    forms = forms.filter(x => x.id !== f.id); closeModal(); renderForms(); toast("Deleted");
  });
});

function paraSplit(t) { return t.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean); }
// An LMOU is laid out as one document: paragraphs cut by a page break are joined back
// together, and "Item N" headings (the Article 30 items) become sections with a contents list.
const LM_ITEM = /^item\s*(?:no\.?|number|#)?\s*(\d{1,2})\b\s*[.:)\-–—]?\s*(.*)$/i;
const LM_NUMHEAD = /^(\d{1,2})[.)]\s+([^a-z]{3,100})$/; // "4. LOCAL LEAVE PROGRAM"
const LM_START = /^(\(?[A-Za-z0-9]{1,3}[.)]\s|[•▪●◦\-–]\s|(item|article|section)\b)/i;
const LM_END = /[.:;?!)\]"”’]$/;
const lmouCache = new Map();
function lmouLayout(lid) {
  const pages = lmouPages[lid] || [], sig = pages.join("\u0001");
  const hit = lmouCache.get(lid); if (hit && hit.sig === sig) return hit;
  let paras = [];
  pages.forEach((txt, pi) => paraSplit(txt || "").forEach((t, k) => {
    const prev = paras[paras.length - 1];
    const lines = prev ? prev.t.split("\n") : [], lastLine = (lines[lines.length - 1] || "").trim();
    const headish = prev && ((lines.length === 1 && prev.t.length < 100) || (lastLine.length < 100 && !/[a-z]/.test(lastLine)) || (lines.length <= 2 && LM_ITEM.test(lines[0].trim()))); // a heading at the foot of a sheet
    if (k === 0 && prev && !LM_END.test(prev.t) && !headish && !LM_START.test(t)) { prev.joins.push({ at: prev.t.length + 1, pi }); prev.t += " " + t; return; }
    paras.push({ t, pi, joins: [] });
  }));
  const findItems = re => {
    const out = []; let last = 0;
    paras.forEach((p, i) => {
      const first = p.t.split("\n")[0].trim(), m = first.length <= 120 && first.match(re);
      if (!m || (re === LM_NUMHEAD && +m[1] <= last)) return;
      last = +m[1]; out.push({ i, n: +m[1], line: first, title: m[2].trim() });
    });
    return out;
  };
  let heads = findItems(LM_ITEM);
  if (heads.length < 3) { const alt = findItems(LM_NUMHEAD); if (alt.length >= 3) heads = alt; else if (!heads.length) heads = []; }
  // a heading line becomes its own paragraph; text on the following lines stays as the body
  const items = [];
  if (heads.length) {
    const at = new Map(heads.map(h => [h.i, h])), out = [];
    paras.forEach((p, i) => {
      const h = at.get(i);
      if (!h) { out.push(p); return; }
      const lines = p.t.split("\n"); let line = lines.shift().trim(), title = h.title;
      if (!title && lines.length && lines[0].trim().length < 100 && !LM_START.test(lines[0].trim())) { title = lines[0].trim(); line += " — " + lines.shift().trim(); }
      const item = { n: h.n, title, line, at: out.length };
      items.push(item);
      out.push({ t: line, pi: p.pi, joins: [], head: item });
      const rest = lines.join("\n").trim();
      if (rest) { const shift = p.t.length - rest.length; out.push({ t: rest, pi: p.pi, joins: p.joins.filter(j => j.at > shift).map(j => ({ at: j.at - shift, pi: j.pi })) }); }
    });
    paras = out;
    let cur = null; paras.forEach(p => { if (p.head) cur = p.head; p.item = cur; });
    items.forEach((it, k) => { it.end = k + 1 < items.length ? items[k + 1].at - 1 : paras.length - 1; });
  }
  const res = { sig, paras, items };
  lmouCache.set(lid, res);
  return res;
}
function lmouBody(L) {
  const Y = lmouLayout(L.id), out = [];
  let shown = -1;
  const marks = pi => { let s = ""; while (shown < pi) { shown++; s += `<div class="pgm" id="lp-${shown}">Page ${shown + 1}</div>`; } return s; };
  const para = (p, qi) => {
    let html = "", from = 0;
    for (const j of p.joins) { html += esc(p.t.slice(from, j.at)) + `<span class="lpj" id="lp-${j.pi}" title="The text continues on page ${j.pi + 1}">p. ${j.pi + 1}</span>`; from = j.at; shown = Math.max(shown, j.pi); }
    html += esc(p.t.slice(from));
    return `<div class="blk ${p.head ? "h" : "e"}" id="lm-p${qi}" data-lp="${esc(L.id)}:${p.pi}:${qi}">${markTerms(html.replace(/\n/g, "<br>"), hlTerms)}</div>`;
  };
  // an item is selected as a whole: its heading and text, or just the heading and first paragraph when it is very long
  const groups = new Map();
  for (const it of Y.items) {
    if (it.end <= it.at) continue;
    const size = Y.paras.slice(it.at + 1, it.end + 1).reduce((n, p) => n + p.t.length, 0);
    groups.set(it.at, size > GROUP_MAX ? it.at + 1 : it.end);
  }
  let end = -1;
  Y.paras.forEach((p, qi) => {
    const m = marks(p.pi);
    if (groups.has(qi)) { out.push(m); end = groups.get(qi); out.push(`<div class="blk grp" id="lm-i${p.head.n}" data-lg="${esc(L.id)}:${qi}:${end}">`); }
    else out.push(m);
    out.push(para(p, qi));
    if (qi === end) { out.push("</div>"); end = -1; }
  });
  out.push(marks((lmouPages[L.id] || []).length - 1));
  const toc = Y.items.length ? `<nav class="lmtoc" aria-label="Items"><b>Items</b>${Y.items.map(it => `<a href="#lmou-${esc(L.id)}/p${it.at}">${esc(it.line)}</a>`).join("")}</nav>` : "";
  return toc + out.join("");
}
function renderLmou() {
  const w = $("#lwrap");
  if (lDraft) return renderLmouDraft();
  const L = lCur ? lmous.find(x => x.id === lCur) : null;
  const canAdd = S.canEdit !== false || acctMember();
  if (!L) {
    w.innerHTML = `<h2>Local Memorandums of Understanding</h2>
    <p class="lede">Upload your branch's LMOU PDFs. Each one is kept and shown just as it is. If a PDF has selectable text, that text also shows up in Search.${acctMember() ? " The ones you upload are yours: only you can see them. The others come from this server, and only an admin can change them." : ""}</p>
    ${canAdd ? `<p class="row"><button class="btn pri" data-a="upload" ${lUploading ? "disabled" : ""}>Upload PDFs</button><input type="file" id="lfiles" multiple accept="application/pdf,image/jpeg,image/png,image/webp" hidden><span id="lprog" class="small mute" aria-live="polite"></span></p>` : ""}
    <div class="list">${lmous.map(x => `<button class="gitem" data-l="${esc(x.id)}"><b>${esc(x.title)}${x.mine && acctMember() ? ` <span class="tag">Yours</span>` : ""}</b><span class="mute small">${(n => n + (n === 1 ? " page" : " pages"))((lmouPages[x.id] || []).length)}</span><span class="mute small">${esc([x.office, x.effective].filter(Boolean).join(" · "))}</span></button>`).join("") || `<div class="empty">${canAdd ? "No local MOUs yet. Upload your PDFs here." : "No local MOUs yet."}</div>`}</div>`;
    return;
  }
  const shown = lmouFiles(L), hasText = (lmouPages[L.id] || []).some(t => (t || "").trim());
  const asFile = shown.length && lView !== "text";
  const tog = shown.length && hasText ? `<button class="btn sm" data-a="lview" aria-pressed="${lView === "text"}">${asFile ? "Show as text" : "Show the PDF"}</button>` : "";
  w.innerHTML = `<div class="row" style="justify-content:space-between"><button class="btn sm" data-a="list">← All local MOUs</button><div class="row">${tog}${canChange(L) ? `<button class="btn sm" data-a="edit">${shown.length ? "Rename" : "Edit text"}</button><button class="btn sm" data-a="ldel">Delete</button>` : ""}</div></div>
    <article class="doc${asFile ? " lmfile" : ""}"><div class="eyebrow">Local MOU${L.office ? " · " + esc(L.office) : ""}${L.effective ? " · " + esc(L.effective) : ""}</div><h1>${esc(L.title)}</h1>
    ${(L.files || []).length ? `<p class="small" style="font-family:var(--ui)">Original${L.files.length > 1 ? "s" : ""}: ${L.files.map(f => f.local ? esc(f.name) : `<a href="_blob/${encodeURIComponent(f.id)}" target="_blank" rel="noopener">${esc(f.name)}</a>`).join(" · ")}</p>` : ""}
    ${asFile ? `<div id="lmpdf" class="lmpdf" aria-label="${esc(L.title)}, as the original pages"><p class="mute small">Opening…</p></div>` : lmouBody(L)}</article>`;
  lmouShow = asFile ? showLmouFiles(L, $("#lmpdf")) : Promise.resolve();
}
// An LMOU added from PDFs (or photos) is shown as those files, page by page. Their text,
// where the PDF has a text layer, is kept only so the LMOU turns up in Search.
let lView = "file", lmouShow = Promise.resolve();
const lmouDocs$ = new Map(); // file id → pdf.js document, for the LMOU on screen
const isPdfFile = f => /\.pdf$/i.test(f.name || "") || f.type === "application/pdf";
const isImgFile = f => /^image\//.test(f.type || "") || /\.(jpe?g|png|webp)$/i.test(f.name || "");
function lmouFiles(L) { return (L.files || []).filter(f => isPdfFile(f) || isImgFile(f)); }
async function lmouFileBlob(f) {
  if (f.local) return idb.get("lmf-" + f.id);
  const r = await fetch("_blob/" + encodeURIComponent(f.id)); if (!r.ok) throw new Error(r.status);
  return r.blob();
}
async function showLmouFiles(L, box) {
  const tok = String(Math.random()); box.dataset.tok = tok;
  const live = () => box.isConnected && box.dataset.tok === tok;
  for (const k of [...lmouDocs$.keys()]) if (!lmouFiles(L).some(f => f.id === k)) { lmouDocs$.get(k).then(d => d && d.loadingTask && d.loadingTask.destroy()).catch(() => { }); lmouDocs$.delete(k); }
  const obs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && e.target._draw) { const d = e.target._draw; e.target._draw = null; obs.unobserve(e.target); d().catch(() => { e.target.insertAdjacentHTML("beforeend", `<p class="mute small">Couldn't draw this page.</p>`); }); } }), { rootMargin: "1200px 0px" });
  const out = []; let k = 0;
  const page = (ratio, label) => { const el = document.createElement("div"); el.className = "lmpg"; el.id = "lp-" + k; el.style.aspectRatio = ratio; el.setAttribute("role", "img"); el.setAttribute("aria-label", label); el.innerHTML = `<span class="lmpn" aria-hidden="true">Page ${k + 1}</span>`; k++; out.push(el); return el; };
  for (const f of lmouFiles(L)) {
    try {
      if (isPdfFile(f)) {
        if (!lmouDocs$.has(f.id)) lmouDocs$.set(f.id, lmouFileBlob(f).then(async b => { if (!b) throw new Error("missing"); const pdfjs = await getPdfjs(); return pdfjs.getDocument({ data: new Uint8Array(await b.arrayBuffer()) }).promise; }));
        let doc; try { doc = await lmouDocs$.get(f.id); } catch (e) { lmouDocs$.delete(f.id); throw e; }
        if (!live()) return;
        const v1 = (await doc.getPage(1)).getViewport({ scale: 1 });
        for (let i = 1; i <= doc.numPages; i++) {
          const el = page(`${v1.width} / ${v1.height}`, `${f.name}, page ${i} of ${doc.numPages}`);
          el._draw = async () => {
            const pg = await doc.getPage(i), base = pg.getViewport({ scale: 1 });
            const vp = pg.getViewport({ scale: Math.min(3, Math.max(1, (el.clientWidth || 700) * (window.devicePixelRatio || 1) / base.width)) });
            const cv = document.createElement("canvas"); cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
            await pg.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise;
            el.style.aspectRatio = `${base.width} / ${base.height}`; el.append(cv);
          };
        }
      } else {
        const b = await lmouFileBlob(f); if (!b) throw new Error("missing");
        if (!live()) return;
        const el = page("8.5 / 11", f.name), img = new Image();
        img.alt = ""; img.decoding = "async"; img.onload = () => { el.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`; };
        img.src = URL.createObjectURL(b); el.append(img);
      }
    } catch (e) {
      if (!live()) return;
      const p = document.createElement("p"); p.className = "mute small"; p.textContent = `Couldn't open ${f.name}.`; out.push(p);
    }
  }
  if (!live()) return;
  box.replaceChildren(...out);
  out.forEach(el => el._draw && obs.observe(el));
}
function renderLmouDraft() {
  const d = lDraft, w = $("#lwrap");
  w.innerHTML = `<div class="row" style="justify-content:space-between"><button class="btn sm" data-a="cancel">← Cancel</button></div>
  <h2>${d.fileMode ? "Rename" : "Edit"} local MOU</h2>
  <div class="form" style="max-width:760px"><label>Title<input type="text" data-d="title" value="${esc(d.title)}"></label>${d.fileMode ? "" : `<label>Installation / office<input type="text" data-d="office" value="${esc(d.office)}"></label><label>Effective dates<input type="text" data-d="effective" value="${esc(d.effective)}"></label>`}</div>
  <div id="lpages">${pageFields()}</div>
  <div class="row" style="margin:12px 0">${d.fileMode ? "" : `<button class="btn" data-a="addpage">Add a blank page</button>`}<button class="btn pri" data-a="lsave" ${d.busy ? "disabled" : ""}>Save</button></div>`;
}
async function getPdfjs() {
  if (!getPdfjs.p) getPdfjs.p = import("./lib/pdf.min.js").then(m => { m.GlobalWorkerOptions.workerSrc = new URL("lib/pdf.worker.min.js", document.baseURI).href; return m; });
  return getPdfjs.p;
}
async function toJpeg(src, max = 2000) {
  const img = src instanceof HTMLCanvasElement ? src : await createImageBitmap(src);
  const sc = Math.min(1, max / Math.max(img.width, img.height));
  const cv = document.createElement("canvas"); cv.width = Math.round(img.width * sc); cv.height = Math.round(img.height * sc);
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise(r => cv.toBlob(r, "image/jpeg", 0.85));
}
async function transcribe(blob) {
  if (!S.sample || !S.sampleImages) return { text: "", how: "needs text — paste it here" };
  const r = await S.sample("Transcribe all the text on this page of a Local Memorandum of Understanding between a Postal Service installation and a letter carrier union branch. Keep item numbers, headings and line breaks between paragraphs (a blank line between paragraphs). Output only the transcribed text. Write [illegible] for words you cannot read.", { images: [blob] });
  return { text: (r.text || "").trim(), how: `transcribed by ${aiName()} — check it against the original` };
}
// Each PDF (or photo) uploaded here is saved as its own LMOU and shown just as it is. Its text
// (a PDF's text layer; photos only when an AI service is connected to read them) is kept behind the scenes so Search can find it.
async function fileText(f, say) {
  if (isPdfFile(f)) {
    const pdfjs = await getPdfjs(), out = [];
    const task = pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }), doc = await task.promise;
    for (let i = 1; i <= doc.numPages; i++) {
      say(`${f.name}: page ${i} of ${doc.numPages}`);
      const tc = await (await doc.getPage(i)).getTextContent();
      let text = ""; for (const it of tc.items) text += it.str + (it.hasEOL ? "\n" : "");
      out.push(text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim());
    }
    task.destroy(); return out;
  }
  let text = "";
  if (S.sample && S.sampleImages) { say(`Reading ${f.name}…`); try { text = (await transcribe(await toJpeg(f))).text; } catch (e) { } }
  return [text];
}
let lUploading = false;
async function uploadLmous(files) {
  const list = [...files].filter(f => isPdfFile(f) || isImgFile(f)).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: "base" }));
  const say = t => { const el = $("#lprog"); if (el) el.textContent = t; };
  if (!list.length) { say("Pick a PDF file."); return; }
  track("lmou_upload", list.length);
  lUploading = true; let done = 0; const ub = $('[data-a="upload"]'); if (ub) ub.disabled = true;
  try {
    for (const f of list) {
      let texts; try { texts = await fileText(f, say); } catch (e) { toast(`Couldn't read ${f.name}`); continue; }
      say(`Saving ${f.name}…`);
      const title = f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_]+/g, " ").trim() || f.name;
      if (await storeLmou({ title, office: "", effective: "", files: [f], counts: [texts.length], pages: texts.map(text => ({ text })) })) done++;
    }
  } finally { lUploading = false; }
  say(""); if (view === "lmou" && !lCur && !lDraft) renderLmou();
  if (done) toast(done === 1 ? "LMOU uploaded" : `${done} LMOUs uploaded`);
}
function pageFields() {
  if (lDraft.fileMode) return "";
  const n = lDraft.pages.length;
  return lDraft.pages.map((p, i) => `<div class="fld lpf"><div class="lph"><span>Page ${i + 1} <span class="mute small" style="font-weight:400">${esc(p.how || "")}</span></span><span class="row"><button class="btn sm" type="button" data-a="pup" data-i="${i}" ${i ? "" : "disabled"} aria-label="Move page ${i + 1} up">↑</button><button class="btn sm" type="button" data-a="pdown" data-i="${i}" ${i < n - 1 ? "" : "disabled"} aria-label="Move page ${i + 1} down">↓</button><button class="btn sm" type="button" data-a="pdel" data-i="${i}" aria-label="Remove page ${i + 1}">Remove</button></span></div><textarea data-p="${i}" rows="10" aria-label="Page ${i + 1} text">${esc(p.text)}</textarea></div>`).join("");
}
function renderLmouPagesOnly() { const box = $("#lpages"); if (box) box.innerHTML = pageFields(); }
// Saves an LMOU (new or edited); returns its id, or "" when it couldn't be saved.
async function storeLmou(d) {
  const id = d.id || uid();
  const prev = lmous.find(x => x.id === id);
  const mine = prev ? !!prev.mine : acctMember(), at = lpath({ id, mine });
  const meta = { title: d.title.trim(), office: d.office.trim(), effective: d.effective.trim(), files: prev ? prev.files || [] : [], pages: d.pages.length, updated: Date.now(), created: prev ? prev.created : Date.now() };
  const texts = d.pages.map(p => p.text);
  try {
    const fileMeta = (f, i, id, local) => ({ id, name: f.name, type: f.type || (isPdfFile(f) ? "application/pdf" : ""), n: (d.counts || [])[i] || 1, ...(local ? { local: true } : {}) });
    if (d.files && !(S.db && S.assets)) for (const [i, f] of d.files.entries()) { const fid = uid(); await idb.put("lmf-" + fid, f); meta.files.push(fileMeta(f, i, fid, true)); }
    if (S.db) {
      if (S.assets && d.files) for (const [i, f] of d.files.entries()) { try { const a = await S.assets.upload(f); meta.files.push(fileMeta(f, i, a.id)); } catch (e) { toast(e && e.code === "quota_exceeded" ? e.message : "Couldn't store " + f.name); return ""; } }
      for (let i = 0; i < texts.length; i++) await S.db.doc(`${at}/pages/${String(i).padStart(4, "0")}`).set({ n: i, text: texts[i] });
      const oldN = prev ? prev.pages : 0; for (let i = texts.length; i < oldN; i++) await S.db.doc(`${at}/pages/${String(i).padStart(4, "0")}`).delete();
      await S.db.doc(at).set(meta);
    }
    lmous = lmous.filter(x => x.id !== id).concat([{ id, ...meta, ...(mine ? { mine: true } : {}) }]).sort((a, b) => (a.title || "").localeCompare(b.title || "")); lmouPages[id] = texts;
    if (!S.db) lmouLocalSave();
    rebuildLmouDocs(); return id;
  } catch (e) { toast(e && e.code === "quota_exceeded" ? "Storage is full" : "Couldn't save — you may need editor access"); return ""; }
}
async function saveLmou() {
  const d = lDraft;
  if (!d.title.trim()) { toast("Give it a title"); return; }
  d.busy = true; const btn = $('[data-a="lsave"]'); if (btn) { btn.disabled = true; btn.textContent = "Saving…"; }
  const id = await storeLmou(d);
  if (id) { lDraft = null; lCur = id; renderLmou(); toast(S.db ? "LMOU saved" : "LMOU saved on this device"); }
  else { d.busy = false; if (btn) { btn.disabled = false; btn.textContent = "Save"; } }
}
$("#lwrap").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.l) { lCur = b.dataset.l; lView = "file"; renderLmou(); return; }
  const a = b.dataset.a;
  if (a === "list") { lCur = null; renderLmou(); }
  if (a === "upload") { const i = $("#lfiles"); if (i) i.click(); }
  if (a === "lview") { lView = lView === "text" ? "file" : "text"; renderLmou(); }
  if (a === "cancel") { lDraft = null; renderLmou(); }
  if (a === "addpage") { lDraft.pages.push({ text: "", how: "typed" }); renderLmouPagesOnly(); }
  if (a === "lsave") saveLmou();
  if (a === "pup" || a === "pdown") { const i = +b.dataset.i, j = a === "pup" ? i - 1 : i + 1, P = lDraft.pages; if (j < 0 || j >= P.length) return; [P[i], P[j]] = [P[j], P[i]]; renderLmouPagesOnly(); const nb = $(`#lpages [data-a="${a}"][data-i="${j}"]`); if (nb && !nb.disabled) nb.focus(); }
  if (a === "pdel") { const i = +b.dataset.i; if (lDraft.pages[i].text.trim() && !confirm(`Remove page ${i + 1} and its text?`)) return; lDraft.pages.splice(i, 1); renderLmouPagesOnly(); }
  if (a === "edit") { const L = lmous.find(x => x.id === lCur); lDraft = { id: L.id, title: L.title, office: L.office || "", effective: L.effective || "", fileMode: lmouFiles(L).length > 0, pages: (lmouPages[L.id] || []).map(t => ({ text: t, how: "" })) }; renderLmou(); }
  if (a === "ldel") { const L = lmous.find(x => x.id === lCur); modal(`<h3>Delete “${esc(L.title)}”?</h3><p>${L.mine ? "This removes your copy and its PDF." : "This removes it and its PDF for everyone using this page."} It can't be undone.</p><div class="row"><button class="btn pri" data-yes>Delete</button><button class="btn" data-close>Cancel</button></div>`, c => c.querySelector("[data-yes]").onclick = async () => {
    closeModal();
    if (S.db) { try { for (let i = 0; i < (L.pages || 0); i++) await S.db.doc(`${lpath(L)}/pages/${String(i).padStart(4, "0")}`).delete(); await S.db.doc(lpath(L)).delete(); if (S.assets) for (const f of L.files || []) if (!f.local) await S.assets.delete(f.id).catch(() => { }); } catch (err) { toast("Couldn't delete"); return; } }
    for (const f of L.files || []) if (f.local) idb.del("lmf-" + f.id);
    lmous = lmous.filter(x => x.id !== L.id); delete lmouPages[L.id]; if (!S.db) lmouLocalSave(); rebuildLmouDocs(); lCur = null; renderLmou();
  }); }
});
$("#lwrap").addEventListener("input", e => {
  if (!lDraft) return;
  if (e.target.dataset.d) lDraft[e.target.dataset.d] = e.target.value;
  if (e.target.dataset.p != null) lDraft.pages[+e.target.dataset.p].text = e.target.value;
});
$("#lwrap").addEventListener("change", e => { if (e.target.id === "lfiles" && e.target.files.length && !lUploading) { const fs = [...e.target.files]; e.target.value = ""; uploadLmous(fs).catch(err => { lUploading = false; toast("Couldn't upload: " + (err.message || err)); }); } });

// ---------- editions ----------
let edList = [], edCfg = null, edImport = null;
function chHash(c) { let h = 0; const s = c.blocks.map(b => b.h || (b.cells || []).join("|")).join("\n"); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }
function compareEd(a, b) {
  const ma = new Map(a.chapters.map(c => [c.id, c])), mb = new Map(b.chapters.map(c => [c.id, c])), rows = [];
  for (const c of b.chapters) { const o = ma.get(c.id); rows.push({ id: c.id, t: chLabel(c) + (c.kind === "article" ? " — " + c.title : ""), s: !o ? "new" : chHash(o) === chHash(c) ? "same" : "changed" }); }
  for (const c of a.chapters) if (!mb.has(c.id)) rows.push({ id: c.id, t: chLabel(c), s: "removed" });
  return rows;
}
// Each person's own AI service and key. Keys stay on the server; the page only learns whether one is saved.
let aiPick = null;
function aiSetHtml() {
  const L = SH.health.aiServices, on = SH.health.aiUse, x = L.find(y => y.id === (aiPick || (on ? on.provider : "anthropic"))) || L[0], inUse = !!on && on.provider === x.id;
  const multi = !!SH.health.user, ph = { anthropic: "sk-ant-…", openai: "sk-…", google: "Paste your Gemini API key" }[x.id], url = { anthropic: "https://platform.claude.com/settings/keys", openai: "https://platform.openai.com/api-keys", google: "https://aistudio.google.com/api-keys" }[x.id];
  return `<p class="small" style="margin-top:0">${on ? `On, using <b>${esc(on.name)}</b> (${esc(on.model)})${on.env ? " with the credentials set on this server or computer" : ""}.` : "Off. Add your own API key to turn on Enhanced Search, grievance drafting and reading LMOU photos."} ${multi ? "The key is yours alone: only your account uses it, and it's stored encrypted. The app never shows it to anyone, admins included." : "The key stays on this computer or server and is never sent to the browser."}</p>
    <div class="chips" role="group" aria-label="AI service">${L.map(y => `<button class="btn sm" data-aip="${y.id}" aria-pressed="${y === x}">${esc(y.name)}${y.saved ? " ✓" : ""}</button>`).join("")}</div>
    <form id="aiform" class="form" style="margin-top:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))"><label>${esc(x.company)} API key<input type="password" id="aikey" placeholder="${x.saved ? "Saved. Paste a new one to replace it" : ph}" autocomplete="off" spellcheck="false"></label>
      <label>Model<input type="text" id="aimodel" list="aimodels" value="${esc(x.model)}" placeholder="Standard: ${esc(x.standard)}" maxlength="100" autocomplete="off" spellcheck="false"><datalist id="aimodels">${x.models.map(m => `<option value="${esc(m)}">`).join("")}</datalist></label></form>
    <div class="row" style="margin-top:10px"><button class="btn pri" type="submit" form="aiform">${inUse ? "Save" : `Use ${esc(x.name)}`}</button>${x.saved ? `<button class="btn" data-a="airemove">Remove key</button>` : ""}<a class="small" href="${url}" target="_blank" rel="noopener noreferrer">Get a key from ${esc(x.company)}</a></div>
    <p class="small" id="aimsg" role="status" style="margin:8px 0 0"></p>
    ${x.id === "google" ? `<p class="small" style="margin:8px 0 0"><b>Free Gemini keys:</b> Google may use what you send to improve its products, and people may read it. For anything about a real case, use a key from a project with billing turned on.</p>` : ""}
    <p class="mute small" style="margin:8px 0 0">${esc(x.company)} bills your key for what you use, separately from a ${esc(x.name)} subscription. No key? <b>Copy for AI</b>, on Research and on each grievance, works with any chatbot.</p>`;
}
async function saveAi(body) {
  const btns = $$("#aibox button"), msg = $("#aimsg"); btns.forEach(b => b.disabled = true); msg.style.color = ""; msg.textContent = body.remove ? "Removing…" : "Checking the key…";
  try {
    const r = await shFetch("api/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || "Couldn't save that. Try again.");
    const h = await (await shFetch("api/health", { cache: "no-store" })).json();
    SH = makeCaps(h); S.sample = SH.sample; S.sampleImages = !!SH.sample; syncEnh(); aiPick = null;
    $("#aibox").innerHTML = aiSetHtml(); $("#aimsg").textContent = j.note || ""; toast(body.remove ? "Key removed" : `Using ${aiName()}`);
  } catch (err) { msg.style.color = "var(--red)"; msg.textContent = err.message || "Couldn't save that. Try again."; btns.forEach(b => b.disabled = false); }
}
function themeNow() { try { return localStorage.getItem(THEME_KEY) || "system"; } catch (e) { return "system"; } }
// With accounts, admins get a second tab in Settings (#settings/admin) for everything that affects the whole
// server. Members never see it. Without accounts one person runs everything, so it's all on one page.
const isAdminUser = () => !!(SH && SH.health.accounts && SH.health.user && SH.health.user.role === "admin");
const edHash = () => isAdminUser() ? "settings/admin" : "settings"; // where the JCAM edition is loaded
let edTab = "me";
function renderEd() {
  const w = $("#edwrap"), canAdmin = S.canEdit !== false, tabs = isAdminUser(), adm = tabs && edTab === "admin";
  const member = !tabs && !!(SH && SH.health.accounts && SH.health.user), ownEd = member && LS.get("jcam.edition", null); // ownEd: this device uses an edition of its own, so the list is the way back
  const arts = ED.chapters.filter(c => c.kind === "article").length;
  const th = themeNow(), none = !ED.chapters.length;
  const current = `<h3>JCAM edition</h3>
  ${none ? "" : `<div class="card"><b>${esc(ED.title)}</b> <span class="mute small">in use${EDKEY === "builtin" ? " · built in" : ""}</span><p class="small mute" style="margin:6px 0 0">${ED.pages.length} pages · ${arts} articles${ED.built ? " · built " + esc(ED.built) : ""}</p></div>`}`;
  const editions = `<h3>When a new JCAM comes out</h3>
  <ol class="small" style="max-width:62ch;padding-left:20px"><li>${SH ? "Paste the link to the new PDF on nalc.org below, or download it and choose the file." : "Download the new JCAM PDF from the union's website."}</li><li>It is read on your device, usually in under a minute.</li><li>Look over the list of what changed, then switch to it${S.db && S.assets ? " for everyone who uses this page" : ""}.</li></ol>
  <p class="small mute" style="max-width:62ch">Saved passages and grievance citations keep the edition they came from, so older grievances still quote the text that applied at the time.</p>
  ${canAdmin ? `<div class="card">${SH ? `<div class="row" style="margin-bottom:10px"><input type="text" id="edurl" value="${esc(pendingPdfUrl || OFFICIAL_PDF)}" aria-label="JCAM PDF link" style="flex:1;min-width:240px"><button class="btn pri" data-a="fetchpdf">Download and read</button></div><p class="small mute" style="margin:0 0 8px">or choose a file:</p>` : ""}<input type="file" id="edfile" accept="application/pdf"><div class="prog" style="margin-top:10px"><i id="edbar"></i></div><p class="small mute" id="edmsg"></p><div id="edres"></div></div>` : `<p class="mute small">${SH && SH.health.accounts ? "Only an admin can add editions." : "Only editors of this page can add editions."}</p>`}
  <h3>Available editions</h3><div class="list">
    ${S.builtinOk ? `<div class="gitem"><b>Built-in edition</b><button class="btn sm" data-use="builtin" ${EDKEY === "builtin" ? "disabled" : ""}>Use</button></div>` : ""}
    ${edList.map(x => `<div class="gitem"><b>${esc(x.title)}</b><span class="row">${canAdmin ? `<button class="btn sm" data-use="${esc(x.id)}" ${EDKEY === x.id ? "disabled" : ""}>Use</button><button class="btn sm" data-edel="${esc(x.id)}">Remove</button>` : ""}</span><span class="mute small">${esc(x.built || "")} · ${x.where === "device" ? "this device only" : "shared"}</span></div>`).join("")}
  </div>`;
  const updates = `${SH ? `<h3>Updates</h3><div class="card"><p class="small" style="margin:0">Steward Helper ${esc(SH.health.version || "")}. <span id="updmsg">${SH.health.updateCheck ? "Checking for updates…" : "Update checks are turned off on this server."}</span></p></div>` : ""}`;
  const tabBar = tabs ? `<div class="chips stabs seg" role="group" aria-label="Settings sections"><button class="btn sm" data-edtab="me" aria-pressed="${!adm}">My settings</button><button class="btn sm" data-edtab="admin" aria-pressed="${adm}">Admin</button></div>` : "";
  const loadFirst = `${none && member ? `<div class="card" style="margin-bottom:16px"><b>The JCAM isn't loaded yet.</b><p class="small" style="margin:6px 0 0">An admin needs to load it on this server.</p></div>` : none ? `<div class="card" style="border-color:var(--boxline);background:var(--box);margin-bottom:16px"><b>Load the JCAM to get started.</b><p class="small" style="margin:6px 0 0">${SH ? "Download it straight from the union's website below, or choose a PDF you already have." : "Choose the JCAM PDF below."} It's read on this device in under a minute.</p></div>` : ""}`;
  w.innerHTML = adm ? `<h2>Settings</h2>${tabBar}
  <p class="mute small">Only admins see this tab. What you change here affects everyone on this server.</p>
  ${none ? loadFirst + editions : ""}
  <div id="acctbox"></div>
  ${none ? "" : current + editions}
  <h3>Server backup</h3>${backupHtml()}
  ${updates}` : `<h2>Settings</h2>${tabBar}
  ${SH && SH.health.user ? `<div id="acctbox"></div>` : ""}
  ${tabs ? "" : loadFirst}
  <h3>Appearance</h3>
  <div class="row themes" role="radiogroup" aria-label="Theme">${["light", "dark", "system"].map(t => `<label class="chk"><input type="radio" name="theme" value="${t}"${th === t ? " checked" : ""}><span>${t === "system" ? "System" : t[0].toUpperCase() + t.slice(1)}</span></label>`).join("")}</div>
  ${SH && SH.health.aiServices ? `<h3>Your AI</h3><div class="card" id="aibox">${aiSetHtml()}</div>` : ""}
  ${current}
  ${tabs ? `<p class="mute small">Load or switch editions on the <a href="#settings/admin">Admin tab</a>.</p>` : member && !ownEd ? `<p class="mute small">An admin keeps the edition up to date for everyone.</p>` : editions}
  <h3>${tabs || member ? "Your data" : "Backup"}</h3>${backupHtml(tabs)}
  ${tabs ? "" : member ? `<p class="mute small">Steward Helper ${esc(SH.health.version || "")}</p>` : updates}`;
  if (SH && SH.health.user) import("./auth.js").then(m => { const b = $("#acctbox"); if (b) m.renderAccount(b, SH.health, toast, adm ? "admin" : "me"); });
  if (SH) { loadSnapshots(); if (SH.health.updateCheck && $("#updmsg")) getUpdates().then(u => { const m = $("#updmsg"); if (m) m.innerHTML = updText(u); }); }
}
async function importPdf(file, source = "") {
  const bar = $("#edbar"), msg = $("#edmsg"), res = $("#edres");
  msg.textContent = "Loading the PDF reader…";
  const pdfjs = await getPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), fontExtraProperties: true }).promise;
  const ed = await parseJcam(doc, { onProgress: (i, n) => { bar.style.width = (100 * i / n) + "%"; msg.textContent = `Reading page ${i} of ${n}`; } });
  ed.title = await editionTitleFromDoc(doc); ed.built = isoDay(today()); ed.source = source;
  const arts = ed.chapters.filter(c => c.kind === "article");
  if (arts.length < 10) { msg.textContent = `Only ${arts.length} articles were found. This doesn't look like a JCAM PDF, or its layout changed enough that the reader needs updating — please tell us with Contact us.`; return; }
  const diff = ED.chapters.length ? compareEd(ED, ed) : [], changed = diff.filter(r => r.s !== "same");
  edImport = ed;
  msg.textContent = `${ed.title}: ${ed.pages.length} pages, ${arts.length} articles.`;
  res.innerHTML = (ED.chapters.length ? `<h3>Compared with ${esc(ED.title)}</h3><p class="small">${changed.length ? `${changed.length} part${changed.length === 1 ? "" : "s"} differ:` : "No text differences found."}</p>
   <ul class="small">${changed.map(r => `<li><span class="tag ${r.s === "changed" ? "" : "l"}">${r.s}</span> ${esc(r.t)}</li>`).join("")}</ul>` : "") +
   `<div class="row">${S.db && S.assets ? `<button class="btn pri" data-imp="shared">Save and use for everyone</button>` : ""}<button class="btn${S.db && S.assets ? "" : " pri"}" data-imp="device">Use on this device only</button></div>`;
}
async function useEdition(key, ed, device) {
  const wasEmpty = !ED || !ED.chapters.length;
  EDKEY = key; prepare(ed); refreshSavedKeys(); LS.set("jcam.edition", device ? key : null);
  if (wasEmpty) location.hash = "a1"; else route();
  toast("Now reading " + ed.title);
}
$("#v-ed").addEventListener("change", e => {
  if (e.target.id === "edfile" && e.target.files[0]) importPdf(e.target.files[0]).catch(err => { $("#edmsg").textContent = "Couldn't read that PDF: " + (err.message || err); });
  if (e.target.name === "theme") { try { localStorage.setItem(THEME_KEY, e.target.value); } catch (err) { } if (e.target.value === "system") document.documentElement.removeAttribute("data-theme"); applyTheme(); }
});
$("#v-ed").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.a === "fetchpdf") {
    const u = $("#edurl").value.trim(); b.disabled = true; $("#edmsg").textContent = "Downloading…";
    try {
      const r = await shFetch("api/fetch-pdf?url=" + encodeURIComponent(u));
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "HTTP " + r.status); }
      await importPdf(await r.blob(), u);
    } catch (err) { $("#edmsg").textContent = "Couldn't download: " + (err.message || err); }
    b.disabled = false; return;
  }
  if (b.dataset.edtab) { location.hash = b.dataset.edtab === "admin" ? "settings/admin" : "settings"; return; }
  if (b.dataset.aip) { aiPick = b.dataset.aip; $("#aibox").innerHTML = aiSetHtml(); $(`[data-aip="${aiPick}"]`).focus(); return; }
  if (b.dataset.a === "airemove") { saveAi({ provider: $('#aibox [data-aip][aria-pressed="true"]').dataset.aip, remove: true }); return; }
  if (b.dataset.imp && edImport) {
    const ed = edImport, id = "ed-" + uid();
    b.disabled = true;
    if (b.dataset.imp === "shared") {
      try {
        const a = await S.assets.upload(new Blob([JSON.stringify(ed)], { type: "application/json" }));
        await S.db.doc("editions/" + id).set({ title: ed.title, built: ed.built, assetId: a.id, pages: ed.pages.length });
        await S.db.doc("config/main").set({ current: id, updated: Date.now() });
        await useEdition(id, ed, false);
      } catch (err) { toast("Couldn't save the edition: " + (err.code || "error")); b.disabled = false; }
    } else {
      try { await idb.put(id, ed); } catch (err) { }
      const dl = LS.get("jcam.devEds", []); dl.push({ id, title: ed.title, built: ed.built, where: "device" }); LS.set("jcam.devEds", dl);
      edList.push({ id, title: ed.title, built: ed.built, where: "device" }); await useEdition(id, ed, true);
    }
    edImport = null; return;
  }
  if (b.dataset.use) {
    const k = b.dataset.use;
    if (k === "builtin") { if (S.db && S.canEdit !== false && edCfg && edCfg.current !== "builtin") await S.db.doc("config/main").set({ current: "builtin", updated: Date.now() }).catch(() => { }); LS.set("jcam.edition", null); await loadBuiltin(); return; }
    const x = edList.find(y => y.id === k); if (!x) return;
    const ed = await loadEditionRecord(x); if (!ed) { toast("Couldn't load that edition"); return; }
    if (x.where !== "device" && S.db && S.canEdit !== false) await S.db.doc("config/main").set({ current: k, updated: Date.now() }).catch(() => { });
    await useEdition(k, ed, x.where === "device");
  }
  if (b.dataset.edel) {
    const x = edList.find(y => y.id === b.dataset.edel); if (!x) return;
    modal(`<h3>Remove ${esc(x.title)}?</h3><p>${x.where === "device" ? "It will be removed from this device." : "It will be removed for everyone using this page."}</p><div class="row"><button class="btn pri" data-yes>Remove</button><button class="btn" data-close>Cancel</button></div>`, c => c.querySelector("[data-yes]").onclick = async () => {
      closeModal();
      if (x.where === "device") { await idb.del(x.id); LS.set("jcam.devEds", LS.get("jcam.devEds", []).filter(y => y.id !== x.id)); edList = edList.filter(y => y.id !== x.id); }
      else { try { await S.db.doc("editions/" + x.id).delete(); if (S.assets && x.assetId) await S.assets.delete(x.assetId).catch(() => { }); } catch (err) { toast("Couldn't remove"); return; } }
      if (EDKEY === x.id) await loadBuiltin(); else renderEd();
    });
  }
});
async function loadEditionRecord(x) {
  try { if (x.where === "device") return await idb.get(x.id); return await fetchJson("/_blob/" + encodeURIComponent(x.assetId)); } catch (e) { return null; }
}
// ---------- manuals library ----------
let manLoading = null, manNote = "";
const manBusy = {};
function loadManuals() { // device copies first, then shared ones (which win); unchanged ones are kept
  const p = (async () => {
    const recs = {};
    for (const k of LS.get("jcam.devMans", [])) if (manInfo(k)) recs[k] = { where: "device" };
    if (S.db) { try { const snap = await S.db.collection("manuals").get(); for (const d of snap.docs) if (manInfo(d.id) && d.data().assetId) recs[d.id] = { ...d.data(), where: "shared" }; } catch (e) { } }
    await Promise.all(Object.entries(recs).map(async ([k, rec]) => {
      const have = MAN[k] && MAN[k].rec;
      if (have && have.where === rec.where && (rec.where === "device" || have.assetId === rec.assetId)) return;
      try { const ed = rec.where === "device" ? await idb.get("man-" + k) : await fetchJson("/_blob/" + encodeURIComponent(rec.assetId)); if (ed && Array.isArray(ed.chapters)) prepareManual(k, ed, rec); } catch (e) { }
    }));
    for (const k of Object.keys(MAN)) if (!recs[k] && !manBusy[k]) { delete MAN[k]; if (BOOK === k) BOOK = "jcam"; }
    renderBookPicker(); refreshSavedKeys();
    if (view === "man") renderMan();
    if (view === "search") runSearch();
  })().finally(() => { if (manLoading === p) manLoading = null; });
  manLoading = p;
  return p;
}
function renderMan() {
  const w = $("#mwrap"); if (!w) return;
  const canAdmin = S.canEdit !== false, shared = !!(S.db && S.assets), where = SH ? (SH.health.flavor === "desktop" ? "this computer" : "this server") : "this device";
  w.innerHTML = `<h2>USPS handbooks &amp; manuals</h2>
    <p class="lede">Read, search and cite the ELM, M-39 and M-41 next to the JCAM. Once a manual is loaded, references such as “ELM 513.361” or “M-39 Section 242” in the JCAM open the right section, and search covers it too. ${SH ? `Each one is downloaded from the copy posted on From A to Arbitration and read on ${where}.` : `Download each PDF with the link under it, then choose the file: it's read on ${where}.`} The app itself doesn't include copies.</p>
    ${manNote ? `<div class="card" style="border-color:var(--boxline);background:var(--box);margin-bottom:14px">${esc(manNote)}</div>` : ""}
    ${MANUALS.map(m => {
      const M = MAN[m.key], busy = manBusy[m.key];
      const info = M ? `${M.ed.edition ? esc(M.ed.edition) + " · " : ""}${M.ed.pages.length} pages · ${M.secs} sections · added ${esc(M.ed.built || "")} · ${M.rec.where === "device" ? "this device only" : shared ? "shared" : ""}` : "Not loaded";
      return `<div class="card" style="margin-bottom:12px" data-mk="${m.key}">
        <div class="row" style="justify-content:space-between;align-items:flex-start"><div><b>${esc(m.short)}</b> · ${esc(m.title)}<div class="small mute">${info}</div></div>
        <div class="row">${M ? `<a class="btn sm pri" href="#m/${m.key}/">Read</a>` : ""}${canAdmin && !busy ? `${SH ? `<button class="btn sm${M ? "" : " pri"}" data-ma="fetch">${M ? "Download again" : "Download and read"}</button>` : ""}<label class="btn sm">Choose PDF…<input type="file" data-ma="file" accept="application/pdf" hidden></label>${M ? `<button class="btn sm" data-ma="del">Remove</button>` : ""}` : ""}</div></div>
        <div class="prog" style="margin-top:10px${busy ? "" : ";display:none"}"><i></i></div><p class="small mute" data-msg style="margin:6px 0 0">${busy ? "Working…" : `<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">Source PDF</a> on fromatoarbitration.com`}</p></div>`;
    }).join("")}
    ${SH && canAdmin && MANUALS.some(m => !MAN[m.key]) ? `<button class="btn" data-ma="all">Download all that are missing</button>` : ""}
    ${canAdmin ? "" : `<p class="mute small">${SH && SH.health.accounts ? "Only an admin can add manuals." : "Only editors of this page can add manuals."}</p>`}
    <p class="small mute" style="max-width:68ch;margin-top:16px">These are unofficial reading copies of the versions posted on that site; the date shown is the revision the PDF says it includes. USPS revises manuals through the Postal Bulletin, so check anything you cite against the current official version.</p>`;
}
async function loadManualPdf(key, blob, source) {
  const info = manInfo(key);
  manBusy[key] = true; if (view === "man") renderMan();
  const card = () => $(`#mwrap [data-mk="${key}"]`), say = t => { const m = card() && card().querySelector("[data-msg]"); if (m) m.textContent = t; };
  const bar = w => { const b = card() && card().querySelector(".prog i"); if (b) b.style.width = w + "%"; };
  try {
    say("Loading the PDF reader…");
    const pdfjs = await getPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), fontExtraProperties: true }).promise;
    const ed = await parseManual(doc, { key, onProgress: (i, n) => { bar(100 * i / n); if (i % 5 === 0 || i === n) say(`Reading page ${i} of ${n}`); } });
    const secs = ed.chapters.reduce((n, c) => n + c.blocks.filter(b => b.id && b.id.startsWith("s-")).length, 0);
    if (secs < 100) throw new Error(`only ${secs} numbered sections were found, so this doesn't look like the ${info.short}.`);
    Object.assign(ed, { title: info.title, short: info.short, built: isoDay(today()), source: /^https:\/\//.test(source || "") ? source : "" });
    say("Saving…");
    let rec;
    if (S.db && S.assets) {
      const a = await S.assets.upload(new Blob([JSON.stringify(ed)], { type: "application/json" }));
      const old = MAN[key] && MAN[key].rec, doc0 = { title: info.title, edition: ed.edition || "", built: ed.built, assetId: a.id, pages: ed.pages.length, source: ed.source, updated: Date.now() };
      await S.db.doc("manuals/" + key).set(doc0);
      if (old && old.where === "shared" && old.assetId && old.assetId !== a.id) S.assets.delete(old.assetId).catch(() => { });
      rec = { ...doc0, where: "shared" };
    } else {
      await idb.put("man-" + key, ed);
      LS.set("jcam.devMans", [...new Set([...LS.get("jcam.devMans", []), key])]);
      rec = { where: "device" };
    }
    prepareManual(key, ed, rec); refreshSavedKeys();
    toast(`${info.short} is ready: ${secs} sections`);
  } catch (err) { manBusy[key] = false; if (view === "man") renderMan(); say("Couldn't read it: " + (err.message || err)); return false; }
  manBusy[key] = false; if (view === "man") renderMan();
  return true;
}
async function fetchManual(key) {
  const info = manInfo(key);
  manBusy[key] = true; if (view === "man") renderMan();
  const m = $(`#mwrap [data-mk="${key}"] [data-msg]`); if (m) m.textContent = "Downloading…";
  try {
    const r = await shFetch("api/fetch-pdf?url=" + encodeURIComponent(info.url));
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "HTTP " + r.status); }
    return await loadManualPdf(key, await r.blob(), info.url);
  } catch (err) { manBusy[key] = false; if (view === "man") renderMan(); const m2 = $(`#mwrap [data-mk="${key}"] [data-msg]`); if (m2) m2.textContent = "Couldn't download: " + (err.message || err); return false; }
}
$("#v-man").addEventListener("click", async e => {
  const b = e.target.closest("button[data-ma]"); if (!b) return;
  if (b.dataset.ma === "all") { for (const m of MANUALS) if (!MAN[m.key] && !manBusy[m.key]) await fetchManual(m.key); return; }
  const key = b.closest("[data-mk]").dataset.mk, M = MAN[key];
  if (b.dataset.ma === "fetch") fetchManual(key);
  if (b.dataset.ma === "del" && M) modal(`<h3>Remove the ${esc(M.info.short)}?</h3><p>${M.rec.where === "device" ? "It will be removed from this device." : "It will be removed for everyone using this page."} Saved passages and grievance citations keep their text.</p><div class="row"><button class="btn pri" data-yes>Remove</button><button class="btn" data-close>Cancel</button></div>`, c => c.querySelector("[data-yes]").onclick = async () => {
    closeModal();
    try {
      if (M.rec.where === "device") { await idb.del("man-" + key); LS.set("jcam.devMans", LS.get("jcam.devMans", []).filter(k => k !== key)); }
      else { await S.db.doc("manuals/" + key).delete(); if (S.assets && M.rec.assetId) await S.assets.delete(M.rec.assetId).catch(() => { }); }
    } catch (err) { toast("Couldn't remove"); return; }
    delete MAN[key]; if (BOOK === key) BOOK = "jcam";
    renderBookPicker(); refreshSavedKeys(); renderMan();
  });
});
$("#v-man").addEventListener("change", e => {
  if (e.target.dataset.ma !== "file" || !e.target.files[0]) return;
  const f = e.target.files[0], key = e.target.closest("[data-mk]").dataset.mk;
  e.target.value = ""; loadManualPdf(key, f, "");
});
function switchBook(k) { if (BOOK !== k) { BOOK = k; curCh = -1; renderBookPicker(); } }
function routeIn(B, a) { // an anchor inside a manual
  const fromSearch = hlTerms; let m;
  if (!a) { hlTerms = null; const ci = B.ix.chById.get(LS.get("jcam.lastCh." + B.key, "")) ?? B.ed.chapters.findIndex(c => c.num); renderChapter(Math.max(0, ci)); window.scrollTo(0, 0); return; }
  if (B.ix.chById.has(a)) { hlTerms = null; renderChapter(B.ix.chById.get(a)); window.scrollTo(0, 0); return; }
  if (B.ix.idMap.has(a)) { if (!fromSearch) hlTerms = null; goBlock(B.ix.idMap.get(a).ci, a); return; }
  if ((m = a.match(/^p(.+)$/)) && B.ix.pageMap.has(m[1])) { hlTerms = null; goBlock(B.ix.pageMap.get(m[1]).ci, "p" + m[1]); return; }
  if ((m = a.match(/^b(\d+)-(\d+)$/)) && B.ed.chapters[+m[1]]) { const ci = +m[1]; renderChapter(ci); goBlock(ci, $(`#doc .blk[data-b="${m[2]}"]`)); return; }
  hlTerms = null; renderChapter(0); window.scrollTo(0, 0);
}

async function loadBuiltin(onProg) {
  const ed = await fetchJson("editions/jcam-2025-12.json", onProg);
  EDKEY = "builtin"; prepare(ed); refreshSavedKeys(); if (view) route();
}

// ---------- steward resources (link index of fromatoarbitration.com and NALC's MRS) ----------
const RES = { data: null, all: [], cites: new Map(), coll: "", q: "", err: "", loading: null };
const TYPE_LABEL = { pdf: "PDF", doc: "Word", docx: "Word", xls: "Excel", xlsx: "Excel", ppt: "Slides", pptx: "Slides", rtf: "RTF", txt: "Text", jpg: "Image", png: "Image", gdoc: "Google Doc", sheet: "Sheet", link: "Link" };
function loadResources(refresh) {
  if (RES.loading && !refresh) return RES.loading;
  RES.loading = (async () => {
    try {
      const r = SH ? await shFetch("api/resources" + (refresh ? "?refresh=1" : "")) : await fetch("editions/resources.json");
      const j = await r.json();
      if (j.disabled) { RES.err = "Resources are turned off on this server."; return; }
      if (!r.ok || !Array.isArray(j.collections)) throw new Error(j.message || "HTTP " + r.status);
      RES.data = j; RES.err = ""; RES.all = []; RES.cites.clear();
      for (const c of j.collections) for (const it of c.items || []) {
        if (!/^https?:\/\//i.test(it.u)) continue;
        const x = { ...it, c: c.id, ct: c.title };
        x.mrs = c.id === "mrs" || c.id === "mrsindex";
        x.lt = [x.t, x.s, x.ss, x.g, x.ct, x.d].filter(Boolean).join(" ").toLowerCase();
        RES.all.push(x);
        const m = /^([CM])\s*[-=–]\s*(\d{3,5})\b/i.exec(x.t);
        if (m) { const k = m[1].toUpperCase() + m[2].padStart(5, "0"), had = RES.cites.get(k); if (!had || (x.h === "nalc.org" && had.h !== "nalc.org")) RES.cites.set(k, x); } // NALC's own copy first
      }
      // Some M-documents have no summary in NALC's list: use the MRS index's, and say where the index files them.
      const idx = new Map(); for (const x of RES.all) if (x.c === "mrsindex" && !idx.has(x.u)) idx.set(x.u, x);
      for (const x of RES.all) if (x.c === "mrs" && !x.d) { const i = idx.get(x.u); if (i && i.d) { x.d = i.d; x.lt += " " + i.d.toLowerCase() + " " + [i.s, i.ss].filter(Boolean).join(" ").toLowerCase(); } }
      if (view === "read" && RES.cites.size) renderChapter(curCh);
    } catch (e) { RES.err = SH ? "Couldn't reach the resource sites right now." : "The resource index isn't available in this version."; }
  })();
  return RES.loading;
}
// mrs: true = only the MRS, false = everything else, undefined = all
function resSearch(q, limit = 600, coll = "", mrs) {
  const { phrases, toks } = parseQ(q || "");
  const terms = [...phrases, ...toks].map(t => t.replace(/^([cm])-?(\d{3,4})$/, (m, l, n) => l + "-" + n.padStart(5, "0"))); // M-1664 → m-01664
  const hits = RES.all.filter(x => (!coll || x.c === coll || (coll === "new" && x.n)) && (mrs === undefined || x.mrs === mrs) && terms.every(t => x.lt.includes(t)));
  if (coll === "new") hits.sort((a, b) => b.n - a.n);
  const score = x => { const t = x.t.toLowerCase(); return terms.filter(w => t.includes(w)).length * 2 + (x.s && terms.some(w => x.s.toLowerCase().includes(w)) ? 1 : 0); };
  if (terms.length) hits.sort((a, b) => score(b) - score(a));
  return { total: hits.length, items: hits.slice(0, limit) };
}
function resItemHtml(x, terms) {
  const where = (x.c === "mrs" ? [x.ct] : [x.ct, x.s, x.ss, x.g]).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ");
  const d = x.d ? (x.d.length > 420 ? x.d.slice(0, 400).replace(/\s+\S*$/, "") + "…" : x.d) : "";
  const fresh = x.n && Date.now() - x.n < 30 * 864e5 ? `<span class="tag l">${x.nw === "updated" ? "Updated" : "New"}</span>` : "";
  return `<a class="res" href="${esc(x.u)}" target="_blank" rel="noopener noreferrer"><div class="meta">${fresh}<span class="tag e">${esc(TYPE_LABEL[x.ty] || "Link")}</span><span>${esc(where)}</span><span>${esc(x.h)}</span></div><div class="snip"><b>${markTerms(esc(x.t + (x.dt ? " · " + fmtDay(x.dt) : "")), terms)}</b>${d ? `<br><span class="small">${markTerms(esc(d), terms)}</span>` : ""}</div></a>`;
}
async function renderRes() {
  const w = $("#rwrap");
  if (!RES.data && !RES.err) { w.innerHTML = `<h2>Steward resources</h2><p class="mute">Loading the index…</p>`; await loadResources(); }
  const d = RES.data;
  const counts = d ? Object.fromEntries(d.collections.map(c => [c.id, (c.items || []).length])) : {};
  w.innerHTML = `<h2>Steward resources</h2>
    <p class="lede small">NALC's <a href="https://nalc.org/workplace-issues/resources/materials-reference-system" target="_blank" rel="noopener noreferrer">Materials Reference System</a> (every M-document with its summary, and the MRS index by topic), plus handbooks, file-building material, grievance starters, arbitration citations and LMOUs collected by <a href="https://fromatoarbitration.com/" target="_blank" rel="noopener noreferrer">From A to Arbitration</a>. This is a list of links: files open on the site that hosts them, which owns them. Check anything you cite against the official source.${d ? ` Index updated ${esc(new Date(d.fetched).toLocaleDateString())}.` : ""}${SH ? ` <button class="btn sm" data-r="refresh">Refresh</button>` : ""}</p>
    ${RES.err ? `<div class="empty">${esc(RES.err)}</div>` : ""}
    ${d ? `<div class="chips" role="group" aria-label="Collection"><button class="btn sm" data-rc="" aria-pressed="${!RES.coll}">All ${RES.all.length}</button>${newCount() ? `<button class="btn sm" data-rc="new" aria-pressed="${RES.coll === "new"}">New ${newCount()}</button>` : ""}${d.collections.map(c => `<button class="btn sm" data-rc="${esc(c.id)}" aria-pressed="${RES.coll === c.id}">${esc(c.title)} ${counts[c.id]}${c.stale ? " (cached)" : ""}</button>`).join("")}</div>
    <input type="search" id="rq" value="${esc(RES.q)}" placeholder="Filter: steward time, Article 17, M-01664, Tucson…" aria-label="Filter resources" style="width:100%">
    <div id="rres"></div>` : ""}`;
  renderResList();
}
function renderResList() {
  const box = $("#rres"); if (!box) return;
  const { total, items } = resSearch(RES.q, 600, RES.coll);
  if (!RES.q && !RES.coll) { box.innerHTML = newHtml() + `<h3 style="margin-top:24px">Collections</h3><p class="mute small">Pick a collection or type to filter.</p>` + RES.data.collections.map(c => `<a class="res" href="#resources" data-rc="${esc(c.id)}"><div class="meta"><span class="tag e">${(c.items || []).length}</span><span>${esc([...new Set((c.items || []).map(i => i.s).filter(Boolean))].slice(0, 6).join(" · "))}</span></div><div class="snip"><b>${esc(c.title)}</b></div></a>`).join(""); return; }
  let last = "", out = [`<p class="mute small">${total} item${total === 1 ? "" : "s"}${total > items.length ? `, showing the first ${items.length}` : ""}</p>`];
  const terms = parseQ(RES.q).toks.concat(parseQ(RES.q).phrases);
  for (const x of items) { const g = RES.coll === "new" ? seenDay(x.n) : [RES.coll ? "" : x.ct, x.s].filter(Boolean).join(" · "); if (g !== last) { out.push(`<div class="rgrp">${esc(g || "General")}</div>`); last = g; } out.push(resItemHtml(x, terms)); }
  box.innerHTML = out.join("");
}
// What appeared or changed after each collection was first downloaded (stamped by the server).
const newCount = () => RES.all.filter(x => x.n).length;
const seenDay = n => new Date(n).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
function newHtml() {
  const items = resSearch("", 5000, "new").items, n = items.length;
  const since = Math.min(...RES.data.collections.map(c => c.since || RES.data.fetched));
  let out = `<h3>New <span class="mute small" style="font-weight:400">${n ? `${n} item${n === 1 ? "" : "s"} added or changed` : "Nothing added or changed"} since ${esc(seenDay(since))}</span></h3>`;
  if (!n) return out + `<p class="mute small">Anything that shows up on these sites from now on is listed here, newest first.</p>`;
  let last = "";
  for (const x of items.slice(0, 10)) { const g = seenDay(x.n); if (g !== last) { out += `<div class="rgrp">${esc(g)}</div>`; last = g; } out += resItemHtml(x); }
  return out + (n > 10 ? `<p><button class="btn sm" data-rc="new">See all ${n} new</button></p>` : "");
}
$("#v-res").addEventListener("input", e => { if (e.target.id === "rq") { RES.q = e.target.value; renderResList(); } });
$("#v-res").addEventListener("click", async e => {
  const c = e.target.closest("[data-rc]"); if (c) { e.preventDefault(); RES.coll = c.dataset.rc; renderRes(); return; }
  const r = e.target.closest("[data-r=refresh]"); if (r) { r.disabled = true; await loadResources(true); renderRes(); toast(RES.err || "Index refreshed"); }
});
$("#sres").addEventListener("click", e => { const a = e.target.closest("[data-rq]"); if (a) { RES.q = a.dataset.rq; RES.coll = a.dataset.rqc || ""; } });

// ---------- backup ----------
function backupHtml(own) { // own: just this person's data
  if (!own && SH && S.canEdit !== false) return `<div class="card"><p class="small" style="margin-top:0">A full backup holds everything on this ${SH.health.flavor === "desktop" ? "computer" : "server"}: grievances, saved passages, local MOUs with their original files, and the JCAM editions you added. API keys are never included. Keep backups somewhere safe: they contain grievance details.</p>
    <div class="row"><button class="btn pri" data-a="bkdown">Download a full backup</button><label class="btn">Restore from a file…<input type="file" id="bkfile" accept=".json,application/json" hidden></label></div>
    <p class="small mute" style="margin:14px 0 6px">Snapshots of your text (not uploaded files) are taken automatically each day and before every restore; the newest 30 are kept.</p>
    <div id="bksnaps" class="small mute">Loading…</div>
    <div class="row" style="margin-top:8px"><button class="btn sm" data-a="bksnap">Take a snapshot now</button></div></div>`;
  return `<div class="card"><p class="small" style="margin-top:0">Download your grievances and saved passages${S.db ? "" : " and local MOUs"} as a file, to keep a copy or move them to another device.</p>
    <div class="row"><button class="btn pri" data-a="mydown">Download my data</button><label class="btn">Import a file…<input type="file" id="myfile" accept=".json,application/json" hidden></label></div></div>`;
}
async function loadSnapshots() {
  const box = $("#bksnaps"); if (!box) return;
  try {
    const r = await shFetch("api/backups"); const list = await r.json();
    box.innerHTML = list.length ? `<div class="list">${list.slice(0, 30).map(x => `<div class="gitem"><b>${esc(new Date(x.created).toLocaleString())}</b><span class="row"><button class="btn sm" data-bkr="${esc(x.name)}">Restore</button></span><span class="mute small">${esc((/-([a-z]+)\.json$/.exec(x.name) || [])[1] || "")} · ${Math.max(1, Math.round(x.size / 1024))} KB</span></div>`).join("")}</div>` : "No snapshots yet.";
  } catch (e) { box.textContent = "Couldn't list snapshots."; }
}
function saveFile(filename, data) {
  if (S.downloads) return S.downloads.save({ filename, data });
  const b = data instanceof Blob ? data : new Blob([data], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function confirmRestore(text, go) {
  modal(`<h3>Restore this backup?</h3><p>${text}</p><p class="small mute">A snapshot of what's here now is taken first, so you can undo this under Backup.</p><div class="row"><button class="btn pri" data-yes>Restore</button><button class="btn" data-close>Cancel</button></div>`,
    c => c.querySelector("[data-yes]").onclick = async () => { c.querySelector("[data-yes]").disabled = true; try { await go(); closeModal(); toast("Restored"); setTimeout(() => location.reload(), 600); } catch (err) { closeModal(); toast("Restore failed: " + (err.message || err)); } });
}
async function restoreFile(file) {
  if (file.size > 512 * 1048576) { toast("That file is too large to restore here."); return; }
  const text = await file.text(); let b;
  try { b = JSON.parse(text); } catch (e) { toast("That isn't a backup file."); return; }
  if (b && b.format === "jcam-backup" && SH) {
    confirmRestore(`Everything on this ${SH.health.flavor === "desktop" ? "computer" : "server"} will be replaced with the backup from ${esc(new Date(b.created).toLocaleString())} (${Object.keys(b.docs || {}).length} records, ${Object.keys(b.blobs || {}).length} files).`, async () => {
      const r = await shFetch("api/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: text });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.message || "HTTP " + r.status);
    });
    return;
  }
  if (b && b.format === "jcam-personal") {
    let n = 0;
    const merge = (L, arr) => { for (const it of Array.isArray(arr) ? arr : []) { if (!it || typeof it.id !== "string") continue; const mine = L.items.get(it.id); if (!mine || (it.updated || 0) > (mine.updated || 0)) { L.put({ ...it }); n++; } } };
    merge(GRV, b.griev); merge(SAVED, b.saved); merge(GPREF, b.gprefs); merge(PEOPLE, b.people);
    if (!S.db && !SH && b.lmous && Array.isArray(b.lmous.lmous)) { for (const l of b.lmous.lmous) if (l && typeof l.id === "string" && !lmous.some(x => x.id === l.id)) { lmous.push(l); lmouPages[l.id] = (b.lmous.lmouPages || {})[l.id] || []; n++; } lmouLocalSave(); rebuildLmouDocs(); }
    refreshSavedKeys(); toast(n ? `Imported ${n} item${n === 1 ? "" : "s"}` : "Nothing new to import"); return;
  }
  toast(b && b.format === "jcam-backup" ? "Full backups can only be restored in the self-hosted or desktop app." : "That isn't a Steward Helper backup file.");
}
$("#v-ed").addEventListener("submit", e => {
  if (e.target.id !== "aiform") return; e.preventDefault();
  saveAi({ provider: $('#aibox [data-aip][aria-pressed="true"]').dataset.aip, key: $("#aikey").value.trim(), model: $("#aimodel").value.trim() });
});
$("#v-ed").addEventListener("change", e => {
  if ((e.target.id === "bkfile" || e.target.id === "myfile") && e.target.files[0]) { restoreFile(e.target.files[0]); e.target.value = ""; }
});
$("#v-ed").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  const day = new Date().toISOString().slice(0, 10);
  if (b.dataset.a === "bkdown") {
    b.disabled = true; toast("Preparing the backup…");
    try { const r = await shFetch("api/backup"); if (!r.ok) throw new Error("HTTP " + r.status); saveFile(`jcam-backup-${day}.json`, await r.blob()); }
    catch (err) { toast("Backup failed: " + (err.message || err)); }
    b.disabled = false;
  }
  if (b.dataset.a === "bksnap") { const r = await shFetch("api/backups", { method: "POST" }); toast(r.ok ? "Snapshot saved" : "Snapshot failed"); loadSnapshots(); }
  if (b.dataset.bkr) {
    const name = b.dataset.bkr;
    confirmRestore("Grievances, saved passages, local MOU text and edition settings will go back to this snapshot. Uploaded files are not changed.", async () => {
      const r = await shFetch("api/backups/restore?name=" + encodeURIComponent(name), { method: "POST" }); if (!r.ok) throw new Error("HTTP " + r.status);
    });
  }
  if (b.dataset.a === "mydown") {
    const data = { format: "jcam-personal", version: 1, created: Date.now(), griev: GRV.all(), saved: SAVED.all(), gprefs: GPREF.all(), people: PEOPLE.all(), ...(S.db || SH ? {} : { lmous: { lmous, lmouPages } }) };
    saveFile(`jcam-my-data-${day}.json`, JSON.stringify(data, null, 1));
  }
});

// ---------- update notices (self-hosted and desktop) ----------
let updCache = null, pendingPdfUrl = "";
async function getUpdates() {
  if (updCache) return updCache;
  const year = +((/\b(20\d\d)\b/.exec(ED && ED.title || "") || [])[1] || 0);
  try { const r = await shFetch("api/updates?jcam=" + year); updCache = r.ok ? await r.json() : null; } catch (e) { updCache = null; }
  return updCache;
}
const safeLink = u => /^https:\/\/(github\.com\/tet0r\/jcam\/|assets\.cms\.nalc\.org\/)/.test(u || "") ? u : null;
function howToUpdate(u) {
  const link = safeLink(u.app.url);
  const notes = link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${u.flavor === "desktop" ? "Download it" : "Release notes"}</a>` : "";
  if (u.flavor === "desktop") return notes + (notes ? ". " : "") + "Your data stays where it is.";
  if (u.flavor === "docker") return `Update with <code>docker compose pull &amp;&amp; docker compose up -d</code>. ${notes}`;
  return notes;
}
function updText(u) {
  if (!u) return "Couldn't check for updates.";
  if (u.disabled) return "Update checks are turned off on this server.";
  const parts = [];
  if (u.app && u.app.newer) parts.push(`Version <b>${esc(u.app.latest)}</b> is available. ${howToUpdate(u)}`);
  else if (u.app) parts.push("You're on the latest version.");
  else parts.push("Couldn't reach GitHub to check for a new version.");
  if (u.jcam) parts.push(`A <b>${esc(u.jcam.year)}</b> JCAM appears to be on nalc.org. Load it above under “When a new JCAM comes out”.`);
  return parts.join(" ");
}
async function showUpdateNotice() {
  const u = await getUpdates(); if (!u || u.disabled) return;
  const dismissed = LS.get("jcam.dismissed", []);
  const items = [];
  if (u.app && u.app.newer && !dismissed.includes("app-" + u.app.latest)) items.push({ key: "app-" + u.app.latest, html: `Steward Helper ${esc(u.app.latest)} is out. ${howToUpdate(u)}` });
  if (u.jcam && safeLink(u.jcam.url) && !dismissed.includes("jcam-" + u.jcam.year)) items.push({ key: "jcam-" + u.jcam.year, html: `A ${esc(u.jcam.year)} JCAM appears to be on nalc.org. <a href="#${edHash()}" data-jcam="${esc(u.jcam.url)}">Load it in Settings</a>` });
  for (const it of items) {
    const n = document.createElement("div"); n.className = "notice"; n.setAttribute("role", "status");
    n.innerHTML = `<span>${it.html}</span><span class="sp"></span><button class="btn sm">Dismiss</button>`;
    n.querySelector("button").onclick = () => { LS.set("jcam.dismissed", [...LS.get("jcam.dismissed", []), it.key]); n.remove(); };
    const a = n.querySelector("[data-jcam]");
    if (a) a.onclick = () => { pendingPdfUrl = a.dataset.jcam; setTimeout(() => { const i = $("#edurl"); if (i) i.value = pendingPdfUrl; }, 50); };
    document.body.prepend(n);
  }
}

// ---------- router ----------
let view = "";
function setView(v) {
  if (v !== view) { track("view:" + v); window.scrollTo(0, 0); }
  view = v; document.body.dataset.view = v;
  $$(".view").forEach(x => x.classList.toggle("on", x.id === "v-" + v));
  $$("#tabs a").forEach(a => { if (a.dataset.v === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  const at = $(`#tabs a[data-v="${v}"]`); $("#moreBtn").classList.toggle("here", !!at && at.classList.contains("extra")); document.title = (at ? at.textContent.trim() : v === "search" ? "Search" : "") + " · Steward Helper";
}
function goBlock(ci, el) {
  if (curCh !== ci || hlTerms) renderChapter(ci);
  const t = typeof el === "string" ? document.getElementById(el) : el;
  requestAnimationFrame(() => { if (t) { t.scrollIntoView({ block: "start" }); t.classList.remove("flash"); void t.offsetWidth; t.classList.add("flash"); } else window.scrollTo(0, 0); });
}
function route() {
  if (!ED) return;
  const h = decodeURIComponent(location.hash.slice(1));
  if (h === "search") { setView("search"); runSearch(); return; }
  if (h === "saved") { setView("saved"); renderSaved(); return; }
  if (h === "research") { setView("research"); renderResearch(); if (RS.enh != null) { const t = RS.enh; RS.enh = null; $("#rstext").value = t; if (t) runResearch(t, { ai: true }); else $("#rstext").focus(); } return; }
  if (h === "grievances") { setView("griev"); renderGriev(); return; }
  if (h === "lmou") { setView("lmou"); renderLmou(); return; }
  if (h === "forms") { setView("forms"); renderForms(); return; }
  if (h.startsWith("lmou-")) {
    const [id, at] = h.slice(5).split("/");
    const same = view === "lmou" && lCur === id && !lDraft && $("#lwrap article");
    setView("lmou"); if (!same) { lCur = id; lDraft = null; renderLmou(); }
    const qi = at && /^p\d+$/.test(at) ? +at.slice(1) : -1;
    if ($("#lmpdf")) { // shown as the original pages: go to the page the passage is on
      const p = qi >= 0 && lmouLayout(id).paras[qi];
      if (!same && !p) window.scrollTo(0, 0);
      if (p) lmouShow.then(() => { const t = document.getElementById("lp-" + p.pi); if (t) t.scrollIntoView({ block: "start" }); });
      return;
    }
    const t = qi >= 0 && document.getElementById("lm-" + at);
    requestAnimationFrame(() => { if (t) { t.scrollIntoView({ block: "start" }); t.classList.remove("flash"); void t.offsetWidth; t.classList.add("flash"); } else window.scrollTo(0, 0); });
    return;
  }
  if (h === "help" || h.startsWith("help/")) { setView("help"); renderHelp(h.slice(5)); return; }
  if (h === "settings" || h === "editions" || h === "settings/admin") {
    const was = edTab, shown = view === "ed"; edTab = h !== "settings" && isAdminUser() ? "admin" : "me";
    setView("ed"); renderEd(); if (shown && was !== edTab) window.scrollTo(0, 0); return;
  }
  if (h === "resources") { setView("res"); renderRes(); return; }
  if (h === "manuals") { setView("man"); renderMan(); return; }
  if (h.startsWith("m/")) {
    const [, key, ...rest] = h.split("/"), a = rest.join("/"), info = manInfo(key);
    if (!info) { location.hash = "manuals"; return; }
    if (!MAN[key]) {
      setView("man");
      if (manLoading) { $("#mwrap").innerHTML = `<p class="mute">Loading manuals…</p>`; manLoading.then(() => { if (decodeURIComponent(location.hash.slice(1)) === h && MAN[key]) route(); else if (view === "man") renderMan(); }); return; }
      const sec = (a.match(/^s-([\d-]+)$/) || [])[1];
      manNote = `The ${info.short} isn't loaded yet. Load it below${sec ? ` to open ${info.short} ${sec.replace(/-/g, ".")}` : ""}.`; renderMan(); manNote = ""; return;
    }
    switchBook(key); setView("read"); routeIn(MAN[key], a); return;
  }
  if (h === "read" && BOOK !== "jcam" && MAN[BOOK]) { setView("read"); routeIn(MAN[BOOK], ""); return; }
  if (!ED.chapters.length) { location.hash = edHash(); return; } // (Settings itself was handled above)
  switchBook("jcam");
  setView("read");
  const fromSearch = hlTerms;
  let m;
  if (IX.chById.has(h)) { hlTerms = null; renderChapter(IX.chById.get(h)); window.scrollTo(0, 0); return; }
  if (IX.idMap.has(h)) { const { ci } = IX.idMap.get(h); if (!fromSearch) hlTerms = null; goBlock(ci, h); return; }
  if ((m = h.match(/^p(.+)$/)) && IX.pageMap.has(m[1])) { hlTerms = null; goBlock(IX.pageMap.get(m[1]).ci, "p" + m[1]); return; }
  if ((m = h.match(/^b(\d+)-(\d+)$/)) && ED.chapters[+m[1]]) { const ci = +m[1]; renderChapter(ci); const el = $(`#doc .blk[data-b="${m[2]}"]`); goBlock(ci, el); return; }
  hlTerms = null;
  const last = LS.get("jcam.lastCh", "a1");
  renderChapter(IX.chById.get(last) ?? IX.chById.get("a1") ?? 0);
}
window.addEventListener("hashchange", () => { route(); });
$("#edBadge").addEventListener("click", () => { location.hash = edHash(); });
// ---- Help: the guide (guide.js) ----
// Opens by itself the first time someone signs in (with accounts, remembered on their account, so it
// shows once per person rather than once per device); otherwise the first time the app opens here.
function firstVisit() {
  const u = SH && SH.health.accounts && SH.health.user;
  if (u) {
    if (u.guideSeen) return false;
    u.guideSeen = true;
    shFetch("api/auth/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guideSeen: true }) }).catch(() => { });
    return true;
  }
  if (LS.get("sh.guideSeen", false)) return false;
  LS.set("sh.guideSeen", true); return true;
}
function renderHelp(id) {
  const c = { server: !!SH, desktop: !!SH && SH.health.flavor === "desktop", accounts: !!(SH && SH.health.accounts && SH.health.user), ai: !!S.sample, aiName: aiName(), aiCompany: aiCompany() };
  const T = guideTopics(c), i = Math.max(0, T.findIndex(t => t.id === id)), t = T[i];
  $("#hwrap").innerHTML = `<div class="guide">
    <nav class="gnav" aria-label="Help topics">${T.map(x => `<a href="#help/${x.id}"${x === t ? ' aria-current="page"' : ""}>${esc(x.title)}</a>`).join("")}</nav>
    <article class="gbody"><p class="mute small" style="margin:0 0 4px">Help</p><h2>${esc(t.title)}</h2>${t.html}</article></div>`;
  const nav = $("#hwrap .gnav"), cur = $('#hwrap .gnav [aria-current]'); nav.scrollLeft = cur.offsetLeft - nav.offsetLeft - 16; // on phones the topics are one scrolling row
  window.scrollTo(0, 0);
}
$("#hwrap").addEventListener("click", e => {
  const b = e.target.closest(".shot button"); if (!b) return;
  const im = [...b.querySelectorAll("img")].find(i => i.offsetParent) || b.querySelector("img"), d = document.createElement("dialog");
  d.className = "zoom"; d.setAttribute("aria-label", im.alt); d.innerHTML = `<img src="${esc(im.getAttribute("src"))}" alt="${esc(im.alt)}"><button class="btn">Close</button>`;
  d.addEventListener("click", () => d.close()); d.addEventListener("close", () => d.remove()); document.body.append(d); d.showModal();
});

// ---- Contact us ----
// On a Docker server with email set up, the message is sent from inside the app (replies go to the sender's
// account email). Anywhere else (desktop app, no email set up) it opens the person's own email program.
const CONTACT = "stewardhelper@gmail.com";
$("#contactBtn").addEventListener("click", () => {
  const inApp = !!(SH && SH.health.accounts && SH.health.user && SH.health.mail);
  let d = $("#contactDlg");
  if (!d) { d = document.createElement("dialog"); d.id = "contactDlg"; d.className = "contact"; document.body.append(d); }
  d.innerHTML = `<form class="cform" method="dialog">
    <h2>Contact us</h2>
    <p class="mute small" style="margin:0">Questions, problems, ideas: tell the people who make Steward Helper. ${inApp ? `We'll reply to <b>${esc(SH.health.user.email)}</b>.` : `This opens your email program with a message to <b>${CONTACT}</b>.`} Please don't include grievants' personal details.</p>
    <label>About<select name="topic"><option>Question</option><option value="Problem">Problem or something broken</option><option>Idea</option><option>Other</option></select></label>
    <label>Message<textarea name="message" maxlength="5000" required></textarea></label>
    <p class="small" id="cmsg" role="status" style="margin:0"></p>
    <div class="row" style="justify-content:flex-end"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn pri" value="send">${inApp ? "Send" : "Open my email"}</button></div>
  </form>`;
  const f = d.querySelector("form");
  f.addEventListener("submit", async e => {
    if (e.submitter && e.submitter.value === "cancel") return;
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f)), btn = e.submitter, msg = d.querySelector("#cmsg");
    const ver = SH ? " " + (SH.health.version || "") : "";
    if (!inApp) {
      location.href = `mailto:${CONTACT}?subject=${encodeURIComponent("Steward Helper " + v.topic.toLowerCase())}&body=${encodeURIComponent(v.message + "\n\n— Steward Helper" + ver)}`;
      d.close(); return;
    }
    btn.disabled = true; msg.textContent = "Sending…";
    try {
      const r = await shFetch("api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic: v.topic, message: v.message }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || "Something went wrong (HTTP " + r.status + ").");
      d.close(); toast("Message sent. Thank you!");
    } catch (err) { msg.textContent = err.message.replace(/([^.!?])$/, "$1.") + ` You can also email ${CONTACT}.`; btn.disabled = false; }
  });
  d.showModal(); d.querySelector("textarea").focus();
});

// ---------- start ----------
const prog = (g, t) => { const bar = $("#lbar"); if (!bar) return; bar.style.width = (t ? 100 * g / t : Math.min(95, g / 15000)) + "%"; $("#lmsg").textContent = `${(g / 1048576).toFixed(1)} MB${t ? " of " + (t / 1048576).toFixed(1) + " MB" : ""}`; };
async function start() {
  const health = await detectSelfhost();
  if (health && health.accounts) { // a server with accounts: sign in first (and handle links from emails)
    const A = await import("./auth.js");
    forgetDevice(); A.hooks.signOut = privateSignOut; A.hooks.signedOut = privateSignedOut;
    if (!health.user || A.authLink()) { $("#loading") && $("#loading").remove(); A.authGate(health); return; }
    privateFor(health.user.id);
  }
  if (health) { SH = makeCaps(health); $("#q").placeholder = "Search the JCAM and local MOUs"; }
  else lmouLocalLoad();
  const devKey = LS.get("jcam.edition", null);
  edList = LS.get("jcam.devEds", []);
  let loaded = false;
  if (devKey && devKey !== "builtin") {
    const x = edList.find(y => y.id === devKey);
    if (x) { const ed = await loadEditionRecord(x); if (ed) { EDKEY = devKey; prepare(ed); loaded = true; } }
  }
  if (SH) { // local server answers at once: use its shared edition setting before anything else
    await connect(true);
    if (!loaded && edCfg && edCfg.current && edCfg.current !== "builtin") {
      try { const rec = await S.db.doc("editions/" + edCfg.current).get(); if (rec.exists) { const ed = await loadEditionRecord({ id: edCfg.current, where: "shared", ...rec.data() }); if (ed) { EDKEY = edCfg.current; prepare(ed); loaded = true; } } } catch (e) { }
    }
  }
  if (!loaded) {
    try { const ed = await fetchJson("editions/jcam-2025-12.json", prog); EDKEY = "builtin"; prepare(ed); }
    catch (e) { S.builtinOk = false; EDKEY = "none"; prepare(structuredClone(EMPTY_ED)); }
  }
  $("#loading") && $("#loading").remove();
  refreshSavedKeys();
  loadManuals();
  if (firstVisit()) history.replaceState(null, "", "#help"); // the guide opens the first time someone signs in
  route();
  if (!SH) connect();
  else if (SH.health.updateCheck) setTimeout(showUpdateNotice, 2500);
  loadResources().then(() => { if (view === "search") runSearch(); if (view === "research" && RS.out) runResearch(RS.text); });
}
async function connect(local) {
  const [db, user, assets, sample, downloads] = await Promise.all([cap("db"), cap("user"), cap("assets"), cap("sample"), cap("downloads")]);
  S.assets = assets; S.sample = sample; S.downloads = downloads; syncEnh();
  if (sample) { try { S.sampleImages = !!(await sample.limits()).images; } catch (e) { S.sampleImages = false; } }
  if (user) { try { S.uid = await user.id(); } catch (e) { } try { S.canEdit = await user.canEdit(); } catch (e) { S.canEdit = null; } }
  if (db) {
    S.db = db;
    if (S.uid) {
      const base = db.doc("data/users/" + S.uid + "/lists");
      GRV.attach(base.collection("griev")); SAVED.attach(base.collection("saved")); GPREF.attach(base.collection("gprefs")); PEOPLE.attach(base.collection("people"));
    }
    lmouCloudAttach(); startersAttach(); formsAttach();
    let manFirst = true; // manuals added or removed elsewhere show up here
    db.collection("manuals").onSnapshot(snap => { if (snap.metadata.fromCache) return; if (manFirst && local) { manFirst = false; return; } manFirst = false; loadManuals(); }, () => { });
    db.collection("editions").onSnapshot(snap => {
      if (snap.metadata.fromCache) return;
      edList = LS.get("jcam.devEds", []).concat(snap.docs.map(d => ({ id: d.id, where: "shared", ...d.data() })));
      if (view === "ed") renderEd();
    }, () => { });
    if (local) { try { const c = await db.doc("config/main").get(); edCfg = c.exists ? c.data() : null; } catch (e) { } }
    db.doc("config/main").onSnapshot(async snap => {
      if (snap.metadata.fromCache) return;
      edCfg = snap.exists ? snap.data() : null;
      if (!ED) return;
      const devKey = LS.get("jcam.edition", null);
      const want = edCfg && edCfg.current;
      if (devKey || !want || want === EDKEY) return;
      if (want === "builtin") { await loadBuiltin(); return; }
      try { const rec = await db.doc("editions/" + want).get(); if (!rec.exists) return; const ed = await loadEditionRecord({ id: want, where: "shared", ...rec.data() }); if (ed) await useEdition(want, ed, false); } catch (e) { }
    }, () => { });
  }
  if (!ED) return;
  if (view === "griev") renderGriev(); if (view === "ed") renderEd(); if (view === "lmou") renderLmou(); if (view === "forms") renderForms();
}
start();
}

// The automatic history of a grievance: what changed, and when. It's kept on the grievance itself (g.hist),
// so it is private and encrypted just like the rest of it. It doesn't touch the page, so it can be tested on its own.
import { STEPS, pDate } from "./deadlines.js";

const SHORT = { title: "Title", status: "Status", grievant: "Grievant", craft: "Craft / status", station: "Installation / station", steward: "Steward", supervisor: "Supervisor", gnum: "Local grievance #", dIncident: "Date(s) of violation", dLearned: "Date learned" };
const DATES = new Set(["dLearned"]);
for (const s of STEPS) { for (const [k, l] of s.dates) { SHORT[k] = `${s.name}: ${l}`; DATES.add(k); } SHORT[s.out] = `${s.name}: outcome`; }
const LONG = { issue: "Issue statement", facts: "Facts", contentions: "Union contentions", remedy: "Remedy requested", mgmtSays: "Management's contentions", mgmtAnswer: "Union's answer", mgmtOffer: "Management's settlement offers", unionOffer: "Union's settlement offers" };
const SAME = 10 * 60000;   // changes to one field within 10 minutes are one entry
const START = 3000;        // filling in a new grievance from a starter isn't a change
const MAX = 500;            // a stored grievance can be 512 KB in all
const clip = (s, n = 160) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const us = s => { const d = pDate(s); return d ? `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}` : s; };
const arr = v => Array.isArray(v) ? v : [];
const citeName = c => (c.src === "m" ? `${c.short || "Manual"} ${c.ref || ""}`.trim() : c.src === "l" ? `Local MOU ${c.ch || c.edition || ""}`.trim() : c.ref ? "Article " + c.ref : c.edition || "JCAM") + (c.pg ? `, p. ${c.pg}` : "");

// What the history watches, as plain values.
export function snapshot(g) {
  const f = {};
  for (const k in SHORT) f[k] = String(g[k] ?? "").trim();
  for (const k in LONG) f[k] = String(g[k] ?? "");
  f.startFormal = g.startFormal ? "Yes" : "";
  return {
    f,
    docs: new Map(arr(g.docs).map(d => [String(d.t), !!d.done])),
    cites: new Map(arr(g.cites).map(c => [String(c.text), clip(citeName(c))])),
    files: new Map(arr(g.files).map(x => [String(x.id), clip(x.name)])),
    remands: new Map(arr(g.remands).map(r => [`${r.d}|${r.to}|${r.t}`, `${us(r.d)} to ${clip(r.to)}`])),
    notes: new Map(arr(g.log).filter(e => !e.auto).map(e => [`${e.d}|${e.t}`, us(e.d || "")])),
  };
}

export function addEvent(g, x, now = Date.now()) { begin(g, now); g.hist.push({ t: now, x: clip(x, 300) }); trim(g); }

function begin(g, now) {
  if (Array.isArray(g.hist)) return;
  g.hist = [{ t: now, x: `History starts here${g.created ? `. The grievance was started on ${new Date(g.created).toLocaleDateString("en-US")}; earlier changes weren't recorded` : ""}` }];
}
function trim(g) { if (g.hist.length > MAX) g.hist = [{ t: g.hist[0].t, x: "Older entries were dropped to save space" }, ...g.hist.slice(-(MAX - 100))]; }

// Compare with the last snapshot and write down what changed. Returns the new snapshot.
export function record(g, prev, now = Date.now()) {
  const cur = snapshot(g);
  if (!prev) { // first time this grievance is stored here
    if (!Array.isArray(g.hist) && now - (g.created || 0) < 5000) g.hist = [{ t: now, s: 1, x: "Grievance started" }];
    else addEvent(g, "Brought in from a saved copy", now);
    return cur;
  }
  const last = arr(g.hist).at(-1), fresh = !!(last && last.s && now - last.t < START);
  if (fresh && g.starter) last.x = `Grievance started from the starter “${clip(g.title)}”`;
  const field = (k, a, b) => {
    if (a === b || (fresh && k !== "status")) return;
    begin(g, now);
    const i = g.hist.findLastIndex(e => e.k === k && now - e.t < SAME);
    const from = i >= 0 ? g.hist.splice(i, 1)[0].a : clip(a);
    if (LONG[k]) g.hist.push({ t: now, k });
    else if (from !== clip(b)) g.hist.push({ t: now, k, a: from, b: clip(b) }); // changed and changed back: nothing to say
  };
  for (const k in cur.f) field(k, prev.f[k], cur.f[k]);
  for (const [t, done] of cur.docs) field("doc:" + clip(t), prev.docs.get(t) ? "Yes" : "", done ? "Yes" : "");
  const list = (key, added, removed, sep = ": ") => {
    for (const [k, v] of cur[key]) if (!prev[key].has(k)) addEvent(g, added + (v ? sep + v : ""), now);
    for (const [k, v] of prev[key]) if (!cur[key].has(k)) addEvent(g, removed + (v ? sep + v : ""), now);
  };
  list("files", "File attached", "File deleted");
  list("cites", "Passage cited", "Citation removed");
  list("remands", "Remand added", "Remand removed");
  if (!fresh) list("notes", "Note added to the log", "Note deleted from the log", ", dated ");
  if (g.hist) trim(g);
  return cur;
}

export function histText(e) {
  if (e.x) return e.x;
  const k = String(e.k || "");
  if (k.startsWith("doc:")) return e.b ? `Document marked as received: ${k.slice(4)}` : `Document unmarked: ${k.slice(4)}`;
  if (LONG[k]) return `${LONG[k]} edited`;
  if (k === "startFormal") return e.b ? "Marked as filed directly at Formal Step A" : "No longer marked as filed directly at Formal Step A";
  const v = s => DATES.has(k) ? us(s) : `“${s}”`, l = SHORT[k] || k;
  return !e.a ? `${l} set to ${v(e.b)}` : !e.b ? `${l} cleared (was ${v(e.a)})` : `${l} changed from ${v(e.a)} to ${v(e.b)}`;
}

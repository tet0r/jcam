// Patterns in the steward's own grievances: which articles, supervisors, stations and results come up again and again.
// Worked out in the page from the grievances it already has; nothing is sent or stored. No page access, so it can be tested on its own.
import { STEPS, DONE_STATUSES, deadlines, startOfDay, pDate } from "./deadlines.js";

const key = s => String(s ?? "").toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
const ENDINGS = { Resolved: "Resolved or settled", Settled: "Resolved or settled", Sustained: "Sustained at arbitration", "Partly sustained": "Partly sustained at arbitration", Denied: "Denied at arbitration", Withdrawn: "Withdrawn" };

// The articles a grievance is about: its cited passages, its template's articles, and any named in the issue statement.
export function articlesOf(g, tplRefs = []) {
  const out = new Set(), add = n => { n = +n; if (n >= 1 && n <= 43) out.add(n); };
  for (const c of Array.isArray(g.cites) ? g.cites : []) if (c && c.src === "j") { const m = /^(\d+)/.exec(String(c.ref || "")) || /^a(\d+)$/.exec(String(c.chId || "")); if (m) add(m[1]); }
  for (const r of tplRefs) add(String(r).split(".")[0]);
  for (const m of String(g.issue || "").matchAll(/\barticles?\s+(\d{1,2}(?:\s*(?:,|\/|and|&|or)\s*(?:and\s+)?\d{1,2})*)(?![\d])/gi)) for (const n of m[1].match(/\d+/g)) add(n);
  return [...out].sort((a, b) => a - b);
}

// How it ended: the outcome of the last step that ended it, or else its status.
export function resultOf(g) {
  if (!DONE_STATUSES.includes(g.status)) return "Still open";
  for (const s of [...STEPS].reverse()) if (ENDINGS[g[s.out]]) return ENDINGS[g[s.out]];
  return ENDINGS[g.status] || "Closed, no outcome entered";
}

export const startedOn = g => pDate(g.dLearned) || new Date(g.created || g.updated || 0);

// list: grievances. since: a Date, or null for all of them. refsOf(g): the template's article references.
export function trends(list, { since = null, refsOf = () => [], today = startOfDay() } = {}) {
  const L = list.filter(g => !since || startedOn(g) >= since).sort((a, b) => startedOn(b) - startedOn(a)); // newest first, so its spelling of a name is the one shown
  const group = () => new Map(), put = (m, k, label, g) => { if (!m.has(k)) m.set(k, { label, ids: [] }); m.get(k).ids.push(g.id); };
  const sorted = m => [...m.values()].sort((a, b) => b.ids.length - a.ids.length || a.label.localeCompare(b.label, undefined, { numeric: true }));
  const art = group(), sup = group(), sta = group(), res = group(), rep = group(); let noArt = 0, noSup = 0, noSta = 0;
  for (const g of L) {
    const as = articlesOf(g, refsOf(g)), s = key(g.supervisor), name = String(g.supervisor || "").trim();
    for (const a of as) { put(art, a, "Article " + a, g); if (s) put(rep, a + "|" + s, `Article ${a}, ${name}`, g); }
    if (!as.length) noArt++;
    if (s) put(sup, s, name, g); else noSup++;
    const st = key(g.station); if (st) put(sta, st, String(g.station).trim(), g); else noSta++;
    put(res, resultOf(g), resultOf(g), g);
  }
  const open = L.filter(g => !DONE_STATUSES.includes(g.status));
  return {
    total: L.length, open: open.length, done: L.length - open.length,
    late: open.filter(g => deadlines(g, today).some(d => !d.met && d.left < 0)).length,
    articles: sorted(art), supervisors: sorted(sup), stations: sorted(sta), results: sorted(res),
    repeats: sorted(rep).filter(x => x.ids.length > 1), noArt, noSup, noSta,
  };
}

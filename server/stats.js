// Usage statistics for the admin: how often each feature is used per day, and who was active.
// Only counts are kept: no search words, grievance text, file names or page addresses.
// Kept in stats.json beside users.json, outside the document store and backups.
import fs from "node:fs/promises";
import fs2 from "node:fs";
import path from "node:path";

// Features the page may report. The server counts sign-ins, signups, AI requests and contact messages itself.
export const PAGE_EVENTS = new Set([
  "view:read", "view:research", "view:search", "view:saved", "view:griev", "view:lmou", "view:forms", "view:man", "view:res", "view:ed", "view:help",
  "search", "passage_saved", "grievance_new", "docx_export", "lmou_upload", "form_upload",
  "form8190", "research", "research_ai", "ai_copy", "ai_paste", "griev_file", "griev_export", "griev_calendar", "griev_packet", "griev_month",
]);
const KEEP_DAYS = 400;
// Days follow the server's clock (set TZ in the container to count by your own time zone).
const day = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export async function openStats({ dataDir, log }) {
  const file = path.join(dataDir, "stats.json");
  let st = { since: day(), days: {} };
  try { const j = JSON.parse(await fs.readFile(file, "utf8")); if (j && typeof j.days === "object") st = { since: j.since || day(), days: j.days }; } catch { }
  let dirty = false, timer = null;
  const flush = async () => {
    if (!dirty) return; dirty = false;
    const cut = day(Date.now() - KEEP_DAYS * 86400000);
    for (const d of Object.keys(st.days)) if (d < cut) delete st.days[d];
    const tmp = file + ".tmp";
    try { await fs.writeFile(tmp, JSON.stringify(st), { mode: 0o600 }); await fs.rename(tmp, file); } catch (err) { log("Couldn't save usage statistics: " + err.message); }
  };
  const flushSync = () => { // when the server closes
    if (!dirty) return; dirty = false; clearTimeout(timer); timer = null;
    try { fs2.writeFileSync(file + ".tmp", JSON.stringify(st), { mode: 0o600 }); fs2.renameSync(file + ".tmp", file); } catch (err) { log("Couldn't save usage statistics: " + err.message); }
  };
  const later = () => { dirty = true; if (!timer) timer = setTimeout(() => { timer = null; flush(); }, 30000); };

  const hit = (uid, name, n = 1) => {
    n = Math.max(1, Math.min(50, Math.floor(+n) || 1));
    const d = st.days[day()] ||= { e: {}, u: {} };
    d.e[name] = (d.e[name] || 0) + n;
    if (uid) d.u[uid] = (d.u[uid] || 0) + n;
    later();
  };

  // days: how many days back to count (0 = everything kept). users: [{id, name, email}] to label the most active.
  const report = (days, users) => {
    const now = Date.now(), from = days > 0 ? day(now - (days - 1) * 86400000) : "";
    const features = {}, perUser = {}, daily = [];
    const activeIn = n => { const s = new Set(), f = day(now - (n - 1) * 86400000); for (const [d, v] of Object.entries(st.days)) if (d >= f) for (const u of Object.keys(v.u)) s.add(u); return s.size; };
    for (const [d, v] of Object.entries(st.days).sort(([a], [b]) => a < b ? -1 : 1)) {
      if (d < from) continue;
      let total = 0;
      for (const [k, c] of Object.entries(v.e)) { features[k] = (features[k] || 0) + c; total += c; }
      for (const [u, c] of Object.entries(v.u)) perUser[u] = (perUser[u] || 0) + c;
      daily.push({ day: d, actions: total, people: Object.keys(v.u).length });
    }
    const byId = new Map(users.map(u => [u.id, u]));
    const top = Object.entries(perUser).filter(([id]) => byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([id, actions]) => ({ name: byId.get(id).name || "", email: byId.get(id).email, actions }));
    return { since: st.since, today: day(now), days, users: users.length, activeToday: activeIn(1), active7: activeIn(7), active30: activeIn(30), features, daily, top };
  };
  const forget = uid => { for (const v of Object.values(st.days)) if (v.u[uid]) { delete v.u[uid]; dirty = true; } later(); };
  return { hit, report, forget, flush, flushSync, PAGE_EVENTS };
}

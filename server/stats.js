// Usage statistics for the admin: how often each feature is used per day, and how many people were active.
// The report holds totals only, never who did what. Account ids are kept per day just to count each person once.
// Only counts are kept: no search words, grievance text, file names or page addresses.
// Kept in stats.json beside users.json, outside the document store and backups.
import fs from "node:fs/promises";
import fs2 from "node:fs";
import path from "node:path";

// Features the page may report. The server counts sign-ins, signups, AI requests and contact messages itself.
export const PAGE_EVENTS = new Set([
  "view:read", "view:research", "view:search", "view:saved", "view:griev", "view:lmou", "view:forms", "view:man", "view:res", "view:ed", "view:help",
  "search", "passage_saved", "grievance_new", "docx_export", "lmou_upload", "form_upload",
  "form8190", "research", "research_ai", "ai_copy", "ai_paste", "griev_file", "griev_export", "griev_calendar", "griev_packet", "griev_month", "griev_members", "griev_trends",
]);
const KEEP_DAYS = 400;
// Days follow the server's clock (set TZ in the container to count by your own time zone).
const day = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export async function openStats({ dataDir, log }) {
  const file = path.join(dataDir, "stats.json");
  let st = { since: day(), days: {} };
  try { const j = JSON.parse(await fs.readFile(file, "utf8")); if (j && typeof j.days === "object") st = { since: j.since || day(), days: j.days }; } catch { }
  let dirty = false, timer = null;
  // Older versions also counted each person's actions; drop those counts.
  for (const v of Object.values(st.days)) for (const u of Object.keys(v.u || {})) if (v.u[u] !== 1) { v.u[u] = 1; dirty = true; }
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
    if (uid) d.u[uid] = 1;
    later();
  };

  // days: how many days back to count (0 = everything kept). users: how many accounts there are.
  const report = (days, users) => {
    const now = Date.now(), from = days > 0 ? day(now - (days - 1) * 86400000) : "";
    const features = {}, daily = [];
    const activeIn = n => { const s = new Set(), f = day(now - (n - 1) * 86400000); for (const [d, v] of Object.entries(st.days)) if (d >= f) for (const u of Object.keys(v.u)) s.add(u); return s.size; };
    for (const [d, v] of Object.entries(st.days).sort(([a], [b]) => a < b ? -1 : 1)) {
      if (d < from) continue;
      let total = 0;
      for (const [k, c] of Object.entries(v.e)) { features[k] = (features[k] || 0) + c; total += c; }
      daily.push({ day: d, actions: total, people: Object.keys(v.u).length });
    }
    return { since: st.since, today: day(now), days, users, activeToday: activeIn(1), active7: activeIn(7), active30: activeIn(30), features, daily };
  };
  const forget = uid => { for (const v of Object.values(st.days)) if (v.u[uid]) { delete v.u[uid]; dirty = true; } later(); };
  if (dirty) later();
  return { hit, report, forget, flush, flushSync, PAGE_EVENTS };
}

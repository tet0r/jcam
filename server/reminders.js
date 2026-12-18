// Email reminders before grievance deadlines, for people who turn them on (Grievances tab).
// Once a day, after 7 a.m. server time, each person's open grievances are checked with the same
// deadline rules the page uses (web/deadlines.js). The email gives only the due dates and a link:
// never a title, name or any other grievance detail. What was sent is kept, as ids and dates only,
// in that person's own (encrypted) part of the document store (lists/reminded/sent), so nothing is sent twice.
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function startReminders({ webDir, getDocs, persist, acct, log, locked = () => false }) {
  const { deadlines, startOfDay, dayKey, DONE_STATUSES } = await import(pathToFileURL(path.join(webDir, "deadlines.js")).href);
  const fmt = d => d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  let lastDay = "";

  async function run(now = new Date()) {
    if (!acct.mailReady()) return { sent: 0 };
    const today = startOfDay(now), todayKey = dayKey(today), docs = getDocs(); // a restore swaps the whole store
    let sent = 0;
    for (const uid of acct.reminderIds()) {
      const pre = `data/users/${uid}/lists/`, prefs = docs[pre + "gprefs/prefs"];
      if (!prefs || prefs.remind !== true) continue;
      const lead = [1, 2, 3].includes(prefs.remindDays) ? prefs.remindDays : 2;
      const stateKey = pre + "reminded/sent", state = docs[stateKey] && typeof docs[stateKey].sent === "object" ? docs[stateKey] : { sent: {} };
      const due = [];
      for (const [k, g] of Object.entries(docs)) {
        if (!k.startsWith(pre + "griev/") || k.split("/").length !== 6 || !g || typeof g !== "object" || locked(g) || DONE_STATUSES.includes(g.status)) continue;
        for (const d of deadlines(g, today)) {
          if (d.met || d.left < 0 || d.left > lead) continue;
          const key = `${k.slice(pre.length + 6)}|${d.id}|${dayKey(d.due)}`;
          if (!state.sent[key]) due.push({ key, due: d.due });
        }
      }
      if (!due.length) continue;
      due.sort((a, b) => a.due - b.due);
      try {
        if (await acct.remind(uid, due.map(d => fmt(d.due) + (d.due - today === 0 ? " (today)" : "")))) {
          for (const d of due) state.sent[d.key] = todayKey;
          sent++;
        }
      } catch (err) { log(`deadline reminder for ${uid} not sent: ${err.message}`); continue; }
      const cut = dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 60));
      for (const [k, v] of Object.entries(state.sent)) if (v < cut) delete state.sent[k];
      docs[stateKey] = state; persist();
    }
    if (sent) log(`deadline reminders: ${sent} email${sent === 1 ? "" : "s"} sent`);
    return { sent };
  }

  const tick = () => {
    const now = new Date(), k = dayKey(now);
    if (k === lastDay || now.getHours() < 7) return;
    lastDay = k; run(now).catch(err => log("deadline reminders failed: " + err.message));
  };
  const timer = setInterval(tick, 15 * 60 * 1000); timer.unref();
  setTimeout(tick, 60 * 1000).unref();
  return { run, stop: () => clearInterval(timer) };
}

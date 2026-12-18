// Article 15.2 time limits, worked out from the dates entered on a grievance.
// Used by the app (Grievances tab) and by the server (email reminders), so it has no other imports.
// Days are calendar days; day one is the day after the event.

export const pDate = s => { if (!s || typeof s !== "string") return null; const [y, m, d] = s.split("-").map(Number); return y && m && d ? new Date(y, m - 1, d) : null; };
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export const DONE_STATUSES = ["Settled", "Withdrawn", "Closed"];
export const STATUSES = ["Draft", "Informal A", "Formal A", "Step B", "Arbitration", ...DONE_STATUSES];
export const OUTCOMES = {
  infA: ["", "Resolved", "Not resolved", "Withdrawn"],
  forA: ["", "Resolved", "Impasse", "Withdrawn"],
  stepB: ["", "Resolved", "Impasse", "Remanded", "Held", "Withdrawn"],
  arb: ["", "Sustained", "Partly sustained", "Denied", "Settled", "Withdrawn"],
};
const ENDS = new Set(["Resolved", "Withdrawn", "Settled", "Sustained", "Partly sustained", "Denied"]);

// The steps of a grievance, each with the dates the steward fills in.
export const STEPS = [
  { id: "infA", name: "Informal Step A", dates: [["dInfA", "Discussed with the supervisor"]], out: "infAOut" },
  { id: "forA", name: "Formal Step A", dates: [["dForAFiled", "Appeal received by management"], ["dForAMeet", "Formal A meeting"], ["dForA", "Formal A decision"]], out: "forAOut" },
  { id: "stepB", name: "Step B", dates: [["dStepB", "Appeal received at Step B"], ["dStepBDec", "Step B decision received"]], out: "stepBOut" },
  { id: "arb", name: "Arbitration", dates: [["dArb", "Appealed to arbitration"], ["dArbHear", "Hearing"]], out: "arbOut" },
];

// Filed directly at Formal Step A (Articles 2 and 14: discrimination and safety grievances)
export const startsAtFormalA = g => g.tpl === "safety" || g.startFormal === true;

// Every time limit that applies, in order. `met` is true once the step it calls for has a date.
export function deadlines(g, today = startOfDay()) {
  if (!g) return [];
  const d = k => pDate(g[k]);
  const out = [];
  const add = (id, label, from, days, metBy, note, ref = "15.2") => {
    if (!from) return;
    const due = addDays(from, days), met = metBy.map(d).find(Boolean) || null;
    out.push({ id, label, ref, note, due, met: !!met, metOn: met, left: Math.round((due - today) / 864e5) });
  };
  const learned = d("dLearned");
  if (startsAtFormalA(g)) add("fileA", "File at Formal Step A", learned, 14, ["dForAFiled", "dForAMeet", "dForA"], "within 14 days of when the union or employee learned of it (Articles 2 and 14)", g.tpl === "safety" ? "14.2" : "15.2");
  else {
    add("infA", "Informal Step A discussion", learned, 14, ["dInfA"], "within 14 days of when the employee or union first learned (or should have learned) of it");
    if (!ENDS.has(g.infAOut)) add("appealA", "Appeal to Formal Step A", d("dInfA"), 7, ["dForAFiled", "dForAMeet", "dForA"], "within 7 days of the Informal Step A discussion");
  }
  add("meetA", "Formal Step A meeting", d("dForAFiled"), 7, ["dForAMeet", "dForA"], "within 7 days of management receiving the appeal, unless both sides agree to a later date");
  if (!ENDS.has(g.forAOut)) add("appealB", "Appeal the impasse to Step B", d("dForA") || (g.forAOut === "Impasse" ? d("dForAMeet") : null), 7, ["dStepB"], "within 7 days of the Formal Step A decision");
  add("decB", "Step B decision due", d("dStepB"), 14, ["dStepBDec"], "the Step B team decides within 14 days of receiving the appeal, unless both sides extend it");
  if (g.stepBOut === "Impasse") add("arb", "Last day for the NBA to appeal to arbitration", d("dStepBDec"), 14, ["dArb"], "the NBA may appeal a Step B impasse within 14 days of receiving it");
  return out;
}

// The next deadline still to meet on an open grievance, or null.
export function nextDeadline(g, today = startOfDay()) {
  if (!g || DONE_STATUSES.includes(g.status)) return null;
  return deadlines(g, today).filter(x => !x.met).sort((a, b) => a.due - b.due)[0] || null;
}

// The status a date implies, so entering a step's date moves the grievance along (never backwards).
export function statusFor(g) {
  if (DONE_STATUSES.includes(g.status)) return g.status;
  const at = g.dArb ? "Arbitration" : g.dStepB ? "Step B" : (g.dForAFiled || g.dForAMeet || g.dForA) ? "Formal A" : g.dInfA ? "Informal A" : "Draft";
  return STATUSES.indexOf(at) > STATUSES.indexOf(g.status || "Draft") ? at : g.status;
}

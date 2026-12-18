// Fills in PS Form 8190 (USPS-NALC Joint Step A Grievance Form, March 2016) from a grievance.
// The blank form ships in forms/. Its fields stay editable, so the steward can finish it in any PDF reader.
// Text too long for its box goes on continuation pages at the end, and the box says so.
import { PDFDocument, StandardFonts } from "pdf-lib";

// Several of the form's own field names are one item off from where the box sits, so fields are
// picked by item number here, checked against their position on the page.
const F = {
  name: "1 Grievants Name Last first middle initial",
  phone: "2 Grievants Telephone No Include area code",
  seniority: "3 Seniority Date MMDDYYYY",
  ein: "5 Grievants Employee Identification Number EIN",
  unit: "6 District Installation Work Unit ZIP Code",
  finance: "7 Finance No",
  branch: "8 NALC Branch No",
  gnum: "9 NALC Grievance No",
  incident: "10 Incident Date MMDDYYYY",
  filed: "11 Date Discussed With Supervisor Filing date",
  supervisor: "13a Supervisors Printed Name Initials and Telephone No",
  steward: "13b Stewards Printed Name Initials and Telephone No",
  uspsNum: "14. USPS Grievance Number",
  issue: "Undisputed Facts List and attach all supporting documents Use additional paper if necessary", // item 15
  facts: "UNIONS full detailed statement of disputed facts and contentions List and attach all", // item 16
  union: "MANAGEMENTS full detailed statement of disputed facts and contentions List and attach all", // item 17
  remedy: "19b Settlement Offer List any settlement offers by either party on page 3", // item 19a
  meeting: "Date of Formal A Meeting",
  nalcRep: "22a NALC Representatives Name",
  nalcPhone: "22b Telephone No Include area code",
};
const ITEM = { issue: "15. Issue statement", facts: "16. Undisputed facts", union: "17. Union's statement of disputed facts and contentions", remedy: "19a. Remedy requested by the union" };
const STATUS = ["FT", "FTF", "PTR", "PTF", "CCA"];

const str = (v, n = 4000) => (typeof v === "string" ? v : "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").trim().slice(0, n);
const usDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s, 10)); return m ? `${m[2]}/${m[3]}/${m[1]}` : str(s, 40); };
// Standard PDF fonts only cover Latin-1; swap the common typographic characters and drop the rest.
const latin1 = s => s.replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[•·]/g, "-").replace(/[^\n\x20-\x7e\xa0-\xff]/g, "");

function wrap(font, text, size, width) {
  const out = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const t = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(t, size) <= width) { line = t; continue; }
      if (line) out.push(line);
      line = word;
      while (font.widthOfTextAtSize(line, size) > width && line.length > 1) { // a very long word
        let k = line.length; while (k > 1 && font.widthOfTextAtSize(line.slice(0, k), size) > width) k--;
        out.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    out.push(line);
  }
  return out;
}

export async function fill8190(blank, g) {
  const pdf = await PDFDocument.load(blank);
  const form = pdf.getForm();
  form.deleteXFA(); // the form also carries an XFA copy that readers would show instead of these fields
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const more = []; // [item, text] that didn't fit

  const text = (key, value, { size = 9, multi = false } = {}) => {
    const v = latin1(value || ""); if (!v) return;
    const f = form.getTextField(F[key]);
    if (!multi) { f.acroField.setDefaultAppearance(`/Helv ${size} Tf 0 g`); f.setText(v); return; }
    const r = f.acroField.getWidgets()[0].getRectangle(), w = r.width - 6, h = r.height - 4;
    let s = 9; for (; s >= 7; s -= 0.5) if (wrap(font, v, s, w).length * s * 1.17 <= h) break;
    const over = s < 7; if (over) { more.push([ITEM[key], v]); s = 9; }
    f.enableMultiline(); f.acroField.setDefaultAppearance(`/Helv ${s} Tf 0 g`);
    f.setText(over ? `See the attached continuation sheet (${ITEM[key]}).` : v);
  };
  const check = name => { try { form.getCheckBox(name).check(); } catch { } };

  const x = g.f8190 && typeof g.f8190 === "object" ? g.f8190 : {};
  text("name", str(g.grievant, 120)); text("phone", str(x.phone, 40)); text("seniority", usDate(x.seniority));
  const st = STATUS.includes(x.status) ? x.status : STATUS.find(s => new RegExp(`\\b${s}\\b`, "i").test(str(g.craft, 80)));
  if (st) check(st);
  text("ein", str(x.ein, 20)); text("unit", str(g.station, 120), { size: 8 }); text("finance", str(x.finance, 20));
  text("branch", str(x.branch || g.branch, 20)); text("gnum", str(g.gnum, 40)); text("incident", usDate(g.dIncident), { size: 8 }); text("filed", usDate(g.dInfA));
  if (x.mspb === "yes") check("MSPB YES"); if (x.mspb === "no") check("MSPB NO");
  if (x.eeo === "yes") check("EEO YES"); if (x.eeo === "no") check("EEO NO");
  text("supervisor", str(g.supervisor, 120), { size: 8 }); text("steward", str(g.steward, 120), { size: 8 }); text("uspsNum", str(x.uspsNum, 60));
  text("issue", str(g.issue), { multi: true }); text("facts", str(g.facts, 20000), { multi: true });
  text("union", str(g.contentions, 30000), { multi: true }); text("remedy", str(g.remedy, 8000), { multi: true });
  const n = Math.max(0, Math.min(999, Math.floor(+g.attachments || 0)));
  if (n) { check("Union Attachments Yes"); const f = form.getTextField("Number_2"); f.acroField.setDefaultAppearance("/Helv 9 Tf 0 g"); f.setText(String(n)); }
  const out = { Resolved: "Resolved", Withdrawn: "Withdrawn", Impasse: "Not Resolved" }[g.forAOut]; if (out) check(out);
  text("meeting", usDate(g.dForAMeet)); text("nalcRep", str(g.steward, 120));

  if (more.length) { // continuation sheets, in the form's own item order
    const W = 612, H = 792, M = 54; let page, y;
    const newPage = () => { page = pdf.addPage([W, H]); y = H - M; page.drawText("PS Form 8190 continuation sheet" + (g.gnum ? ` - NALC grievance no. ${latin1(str(g.gnum, 40))}` : ""), { x: M, y, size: 10, font: bold }); y -= 24; };
    newPage();
    for (const [item, v] of more) {
      if (y < M + 40) newPage();
      page.drawText(item, { x: M, y, size: 11, font: bold }); y -= 16;
      for (const line of wrap(font, v, 10, W - 2 * M)) { if (y < M) newPage(); page.drawText(line, { x: M, y, size: 10, font }); y -= 13; }
      y -= 12;
    }
  }
  form.updateFieldAppearances(font);
  return Buffer.from(await pdf.save());
}

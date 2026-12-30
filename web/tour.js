// A short click-through tour for people who haven't signed in yet. Lighter than the help guide:
// one picture and a sentence or two per step. The pictures are the guide's, made with sample data.
import { SHOTS } from "./help/shots.js";

const STEPS = [
  { img: "home", title: "Read the JCAM", text: "The whole Joint Contract Administration Manual, by article, with links between sections. Save passages and cite them in a grievance with a click." },
  { img: "search", title: "Search everything at once", text: "Type a few words and get results from the JCAM, your local MOUs, grievance starters, manuals and NALC resources, each on its own tab." },
  { img: "research", title: "Describe what happened", text: "Write what happened in your own words. Research finds the passages that apply, even when you don't know the contract's wording." },
  { img: "griev-list", title: "Keep track of your grievances", text: "Each grievance holds its facts, cited passages, files and notes. Only you can see yours, and they're encrypted on the server." },
  { img: "griev-due", title: "Never miss a deadline", text: "Steps and time limits are counted for you. See what's due soon, or the whole month on a calendar, with email reminders if you want them." },
  { img: "griev-packet", title: "Forms and packets", text: "Fill in PS Form 8190, write up the case and put everything into one packet ready to print or send." },
  { img: "resources", title: "Your reference library", text: "Local MOUs, PS forms, USPS manuals and NALC materials, all searchable in one place." },
  { img: "phone", title: "On your phone, too", text: "It works in any browser on a phone, tablet or computer. Turn on two-step sign-in in Settings for extra protection." },
];

const THEME_KEY = "jcam.theme";
try { const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t); } catch (e) { }

const root = document.getElementById("tour");
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pic = (name, cls, eager) => { const [w, h] = SHOTS[name] || [1770, 1110]; return `<img class="${cls}" src="help/${name}${cls === "dkonly" ? "-dark" : ""}.webp" width="${w}" height="${h}" alt="" ${eager ? "" : 'loading="lazy"'} decoding="async">`; };
let at = 0, signups = true;
// Offer "Create an account" only where this server takes signups.
fetch("api/health", { headers: { "X-JCAM": "1" } }).then(r => r.ok ? r.json() : null).then(h => { if (h && !h.signups) { signups = false; if (at === STEPS.length - 1) show(at, false); } }).catch(() => { });
const fromHash = () => { const n = parseInt((location.hash.match(/^#step(\d+)$/) || [])[1], 10); return n >= 1 && n <= STEPS.length ? n - 1 : 0; };

const stage = document.createElement("section"); stage.className = "tourstage";
root.append(stage);

function show(i, focus) {
  at = Math.max(0, Math.min(STEPS.length - 1, i));
  const s = STEPS[at], last = at === STEPS.length - 1, tall = (SHOTS[s.img] || [1, 1])[1] > (SHOTS[s.img] || [1, 1])[0];
  stage.innerHTML = `
    <figure class="tourshot${tall ? " tall" : ""}">${pic(s.img, "ltonly", true)}${pic(s.img, "dkonly", true)}</figure>
    <div class="tourcard">
      <p class="tourcount">Step ${at + 1} of ${STEPS.length}</p>
      <h1 tabindex="-1">${esc(s.title)}</h1>
      <p>${esc(s.text)}</p>
      ${last ? `<p class="small mute">The pictures use made-up sample cases.</p>` : ""}
      <div class="tourdots" role="group" aria-label="Steps">${STEPS.map((x, n) => `<button type="button" data-step="${n}" aria-label="Step ${n + 1}: ${esc(x.title)}"${n === at ? ' aria-current="step"' : ""}></button>`).join("")}</div>
      <div class="tournav">
        <button type="button" class="btn" data-go="-1"${at ? "" : " disabled"}>Back</button>
        ${last ? (signups ? `<a class="btn pri" href="./#signup">Create an account</a>` : `<a class="btn pri" href="./#signin">Sign in</a>`) : `<button type="button" class="btn pri" data-go="1">Next</button>`}
      </div>
      ${last ? (signups ? `<p class="small">Already have one? <a href="./#signin">Sign in</a></p>` : `<p class="small mute">Ask your union's admin for an account.</p>`) : ""}
    </div>`;
  history.replaceState(null, "", "#step" + (at + 1));
  if (focus) stage.querySelector("h1").focus({ preventScroll: true });
  // fetch the next picture early so Next feels instant
  const n = STEPS[at + 1]; if (n) { const dark = matchMedia("(prefers-color-scheme: dark)").matches ? document.documentElement.getAttribute("data-theme") !== "light" : document.documentElement.getAttribute("data-theme") === "dark"; new Image().src = `help/${n.img}${dark ? "-dark" : ""}.webp`; }
}

stage.addEventListener("click", e => {
  const g = e.target.closest("[data-go]"), d = e.target.closest("[data-step]");
  if (g) show(at + +g.dataset.go, true);
  else if (d) show(+d.dataset.step, true);
  else if (e.target.closest(".tourshot") && at < STEPS.length - 1) show(at + 1, true);
});
document.addEventListener("keydown", e => {
  if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") { e.preventDefault(); show(at + 1, true); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); show(at - 1, true); }
  else if (e.key === "Escape") location.href = "./#signin";
});
show(fromHash(), false);

// The Help guide: how each part of Steward Helper works. Opened from the Help tab, and automatically
// the first time someone signs in (or, without accounts, the first time the app is opened on a device).
// Topics are shown only where they apply: c = { server, accounts, desktop, ai }.
// Written for regular users only: nothing about running the server or admin settings.
// Pictures are in web/help, one light and one dark of each. They show made-up cases and sample wording,
// never text from the JCAM. help/shots.js holds their sizes.
import { SHOTS } from "./help/shots.js";

const tip = t => `<p class="gtip">${t}</p>`;
const shot = (name, alt, cap, cls = "") => {
  const [w, h] = SHOTS[name] || [1600, 1000], img = (file, c) => `<img class="${c}" src="help/${file}.webp" width="${w}" height="${h}" alt="${alt}" loading="lazy" decoding="async">`;
  return `<figure class="shot ${cls}"${cls ? "" : ` style="max-width:${Math.min(760, Math.round(w / 1.5))}px"`}><button type="button" title="See it larger">${img(name, "ltonly")}${img(name + "-dark", "dkonly")}</button><figcaption>${cap}</figcaption></figure>`;
};

export function guideTopics(c) {
  const T = [];
  const add = (id, title, html, show = true) => { if (show) T.push({ id, title, html }); };

  add("welcome", "Welcome", `
    <p class="glead">Steward Helper puts the JCAM, your local MOUs, forms and manuals in one place, and helps you build grievances that are cited, on time and ready to file.</p>
    ${shot("home", "The whole window: the menu on the left, the search box at the top and an article open", "The main menu is on the left, the search box is at the top, and the page you're on is in the middle.")}
    <p>Here is what each part of the menu is for:</p>
    <table class="gtab">
      <tr><th>Read</th><td>The JCAM, article by article, with the contract language in shaded boxes.</td></tr>
      <tr><th>Research</th><td>Describe what happened in your own words and see which Articles, JCAM passages, manuals and MRS documents apply.</td></tr>
      <tr><th>Grievances</th><td>Your grievance workbench: facts, deadlines, citations, documents and the write-up.</td></tr>
      <tr><th>Saved</th><td>Passages you've saved, with your notes.</td></tr>
      <tr><th>Local MOUs</th><td>Your branch's LMOUs, shown just as they were printed.</td></tr>
      <tr><th>Forms</th><td>PS forms, information requests and other paperwork you use often.</td></tr>
      <tr><th>Manuals</th><td>The ELM, M-39 and M-41, readable and searchable next to the JCAM.</td></tr>
      <tr><th>Resources</th><td>An index of NALC's Materials Reference System and the steward material on From A to Arbitration.</td></tr>
      <tr><th>Settings</th><td>${c.accounts ? "Your account, appearance, your AI and your own data." : "Appearance, editions and backups."}</td></tr>
      <tr><th>Help</th><td>This guide. Come back any time.</td></tr>
    </table>
    <p>The search box at the top searches everything at once.</p>
    <h3>On a phone</h3>
    <p>The menu is along the bottom. Tap <b>More</b> for Local MOUs, Forms, Manuals, Resources, Settings and Help.</p>
    ${shot("phone", "Grievances on a phone, with the menu along the bottom", "The same app on a phone.", "phone")}
    <p class="mute small">Select any picture in this guide to see it larger. The pictures use made-up cases and sample wording, not the real text of the JCAM or the manuals.</p>
    ${tip("Steward Helper is not affiliated with or endorsed by the NALC or the USPS. Always check a citation against the official JCAM before you rely on it.")}`);

  add("reading", "Reading the JCAM", `
    <p>Open <b>Read</b> and pick an article from the list on the left. On a phone, tap the <b>list button</b> at the top left to open it. Type in <b>Filter articles</b> to find one by name.</p>
    <ul>
      <li><b>Shaded boxes</b> are National Agreement language. <b>Plain text</b> is the joint explanation the NALC and USPS agreed on.</li>
      <li>Page numbers match the printed JCAM, so you can cite a page.</li>
      <li>References to other articles are links. References to the ELM, M-39 or M-41 open the manual once it's loaded (see <a href="#help/manuals">Manuals</a>).</li>
    </ul>
    <h3>Tap a paragraph</h3>
    <p>Tapping any paragraph shows four buttons:</p>
    ${shot("read-tools", "A paragraph selected, with Save, Copy citation, Copy quote and + Grievance above it", "Tap a paragraph to save, copy or cite it. A ★ marks the ones you've saved.")}
    <table class="gtab">
      <tr><th>☆ Save</th><td>Keeps the passage in <b>Saved</b>, where you can add a note.</td></tr>
      <tr><th>Copy citation</th><td>Copies a reference such as “JCAM Article 8.5.G, page 8-17”.</td></tr>
      <tr><th>Copy quote</th><td>Copies the text with its citation, ready to paste into a grievance or email.</td></tr>
      <tr><th>+ Grievance</th><td>Cites the passage in a grievance you're working on, or starts a new one.</td></tr>
    </table>
    <p>The edition you're reading (for example “JCAM December 2025”) is shown next to the app's name. Tap it to see other editions.</p>`);

  add("search", "Searching", `
    <p>Type in the search box at the top and press Enter. Search covers the JCAM, your local MOUs, grievance starters and any manuals you've loaded.</p>
    <table class="gtab">
      <tr><th>overtime desired list</th><td>Passages with all of these words.</td></tr>
      <tr><th>“penalty overtime”</th><td>Quotation marks find the exact phrase.</td></tr>
      <tr><th>8.5.G</th><td>Jumps to that section.</td></tr>
      <tr><th>p 15-3</th><td>Jumps to that page of the JCAM.</td></tr>
    </table>
    ${shot("search", "Search results for overtime desired list, with tabs for each source", "Results for “overtime desired list”, with a count on each tab.")}
    <p>Results are sorted into tabs by where they come from: <b>All</b>, <b>JCAM &amp; Contract</b>, <b>Manuals</b>, <b>Local MOUs</b>, <b>Grievance starters</b>, <b>NALC MRS</b> and <b>Resources</b>. Each tab shows how many it found. In <b>JCAM &amp; Contract</b> you can narrow them to contract language or the JCAM explanation, and to one article. In <b>Manuals</b>, to one manual.</p>
    ${tip("Search finds words, not meanings. If nothing comes up, try a shorter or different word: “bypass” instead of “bypassed”, or “ODL” and “overtime desired list”.")}`);

  add("research", "Research: what applies?", `
    <p>Not sure which Article covers it? Open <b>Research</b> and describe what happened the way the carrier told you: <i>“My supervisor made me stay 2 hours on my own route, and I'm not on the ODL.”</i> Then press <b>Find what applies</b>.</p>
    ${shot("research", "Research results: the situation recognised, grievance starters and matching passages", "Your description on top, then the situations it recognises and ways to start a grievance.")}
    <ul>
      <li><b>This sounds like</b>: the situations it recognises from your words (overtime, discipline, leave, safety and about 50 more), with the Articles that usually apply.</li>
      <li><b>Start a grievance</b>: grievance starters and templates that match. Tick the passages you want to cite, then start one: your description goes in as the facts and the ticked passages as citations.</li>
      <li>Below that, the passages that fit best from the JCAM and contract, the manuals, your local MOUs, the NALC Materials Reference System and other steward resources.</li>
    </ul>
    ${c.desktop || c.server ? `<p>Research also finds passages that say the same thing <b>in other words</b>, even when they share no words with your description. The first time anyone uses it, this takes a few minutes to set up, and you'll see keyword matches until it's ready.</p>` : ""}
    <p>Want a written analysis too? <b>Enhanced Search</b> and <b>Copy for AI</b> add one. See <a href="#help/ai">Using AI</a>.</p>
    ${tip("Leave out names: describe the situation, not the people. Research is a starting point; check every citation against the contract and your facts.")}`);

  add("saved", "Saved passages", `
    <p>Everything you save with <b>☆ Save</b> is listed in <b>Saved</b>. For each one you can:</p>
    <ul>
      <li>add a <b>note</b> (why it matters, which grievance it's for),</li>
      <li><b>Open</b> it in the JCAM to see what's around it,</li>
      <li><b>Copy quote</b>, or <b>+ Grievance</b> to cite it,</li>
      <li><b>Remove</b> it when you no longer need it.</li>
    </ul>
    ${shot("saved", "The Saved page with three passages and their notes", "Each saved passage keeps its citation, your note and its buttons.")}
    <p>Saved passages are yours alone${c.accounts ? " and follow your account to any device you sign in on" : ""}.</p>`);

  add("grievances", "Grievances: start one", `
    <p>The <b>Grievances</b> page shows what's due this week, your open grievances, and the ones you've completed.</p>
    ${shot("griev-list", "The Grievances page with deadlines due this week and the open grievances", "Deadlines first, then your open grievances. Overdue ones are in red.")}
    <h3>Start from a template or a starter</h3>
    <p>Press <b>New grievance</b>, type a word or two, and pick one:</p>
    <ul>
      <li><b>Templates</b> fill in an issue statement, a remedy and a checklist of documents to gather. They cover overtime, discipline, information requests, steward time, holiday scheduling, higher level pay, annual leave, past practice, crossing crafts, safety and bidding.</li>
      <li><b>Grievance starters</b> are ready-made write-ups for common violations. Open one to read it, then press <b>Start a grievance from this</b>. Change every fact and name to fit your case.</li>
      <li><b>Start blank</b> gives you an empty one.</li>
    </ul>
    ${shot("griev-new", "The New grievance window with a search box, templates and starters", "Search the templates and starters together.")}
    ${c.desktop || c.server ? `<h3>Hide the starters you don't need</h3>
    <p>The <b>Grievance starters</b> box on the <b>Grievances</b> page lists them all. Open one you'll never use and press <b>Hide</b>.${c.accounts ? " It's hidden only for you: everyone else still sees it." : ""}</p>
    <p>A hidden starter is left out of your starters list, your search results and the starters suggested for a grievance. To get one back, press <b>Show hidden</b> under the list, open it and press <b>Unhide</b>.</p>` : ""}
    <h3>Start from a passage</h3>
    <p>Press <b>+ Grievance</b> on any paragraph while reading or searching. It suggests starters that match the passage and cites it for you. You can also add it to a grievance you already have open.</p>
    ${shot("griev-pick", "The window that adds a passage to a grievance, with matching starters", "Adding a passage to a grievance.")}
    ${tip(`Your grievances are private to you${c.server ? ", and stored encrypted on the server" : ""}. Leave out details you don't need, especially health information.`)}`);

  add("details", "Grievances: fill in the case", `
    <p>Open a grievance to work on it. The bar at the top shows which step it's at. Everything saves by itself as you type.</p>
    ${shot("griev-details", "An open grievance with the step bar, the details and the time limits", "The details on the left, the steps and time limits on the right.")}
    <ul>
      <li><b>Details</b>: grievant, craft, station, steward, supervisor and grievance number, as they should appear on the form. Enter the name of someone in <b>Members</b> and their details are filled in. Select the title to change it.</li>
      <li><b>Issue statement</b>: phrase it as a question (“Did management violate Article 8 when…”).</li>
      <li><b>Facts</b>: who, what, when, where. Keep them specific and provable.</li>
      <li><b>Union contentions</b> and <b>Remedy requested</b>: one per line.</li>
    </ul>
    <h3>Management's side</h3>
    <p>Keep what management says apart from your own case: their contentions, your answer to them, and any settlement offers from either side${c.server ? ", with the files they gave you" : ""}. None of it goes in the write-up or on PS Form 8190.</p>
    ${shot("griev-mgmt", "Management's contentions, the union's answer and the settlement offers", "Their side, and your answer to it.")}
    <p>Your answer is a good start for additions and corrections, which the union can send with its appeal to Step B.</p>
    <h3>Cited passages</h3>
    <p>Everything you add with <b>+ Grievance</b> is listed here, ready to quote. <b>Suggested JCAM passages</b>, lower on the right, offers more that fit: press <b>Cite</b> to add one.</p>
    ${shot("griev-cites", "Two cited passages inside a grievance", "Cited passages, each with its article and page.")}
    <h3>Documents checklist</h3>
    <p>Tick each document as you get it, and add your own with <b>Add a document</b>. Above it are the facts to pin down for this kind of case.</p>
    ${shot("griev-docs", "The checklist of facts and documents for an overtime case", "What to pin down and what to collect.")}
    <h3>Information request</h3>
    <p>Press <b>Information request</b> under the write-up for a letter asking for the documents still on your list. Edit it, then copy it or download it as Word. Keep a dated copy.</p>
    ${shot("griev-info", "An information request letter ready to copy", "The letter lists what you haven't ticked yet.")}
    ${c.server ? `<h3>Files</h3>
    <p>Attach statements, records and photos to the grievance. Files from management have their own place under <b>Management's side</b>, and <b>Move</b> switches a file from one side to the other. Only you can open them${c.accounts ? ", and they're stored encrypted" : ""}.</p>
    ${shot("griev-files", "A statement attached to a grievance", "Files attached to this grievance.")}` : ""}
    <h3>Notes log</h3>
    <p>Write a dated note for each thing that happens (“Asked for the clock rings; supervisor said Friday”). Notes are for you only and never go in the write-up.</p>
    ${shot("griev-notes", "The notes log with two dated notes", "Newest notes first.")}
    <h3>History</h3>
    <p>Each grievance also keeps its own <b>History</b>: when a date, status or outcome changed and what it was before, files attached or deleted, passages cited, and each download. It's automatic, and you can't edit it. Changes to the same field within 10 minutes count as one. Edits to the facts, contentions and so on are listed without the text.</p>
    ${shot("griev-history", "The automatic history of a grievance", "The history writes itself.")}`);

  add("deadlines", "Grievances: steps and deadlines", `
    <p>Enter the <b>date learned</b>, then the date of each step as it happens, and its <b>outcome</b>. Steward Helper works out every Article 15 time limit from the real dates, ticks off the ones you met, and moves the status along by itself.</p>
    ${shot("griev-steps", "Steps and time limits with two met and one coming up", "Time limits on top, the dates you enter below.")}
    <table class="gtab">
      <tr><th>Informal Step A</th><td>within 14 days of when the grievant or union first learned (or should have learned) of it</td></tr>
      <tr><th>Appeal to Formal Step A</th><td>within 7 days of the Informal Step A discussion</td></tr>
      <tr><th>Formal Step A meeting</th><td>within 7 days of management receiving the appeal, unless both sides agree to a later date</td></tr>
      <tr><th>Appeal to Step B</th><td>within 7 days of the Formal Step A decision</td></tr>
      <tr><th>Step B decision</th><td>within 14 days of Step B receiving the appeal</td></tr>
    </table>
    <ul>
      <li>Days are calendar days, and day one is the day after the event. Check your LMOU and any extension you agreed in writing.</li>
      <li>Grievances under Articles 2 and 14 start at Formal Step A: tick <b>Filed directly at Formal Step A</b>.</li>
      <li>If a case is sent back, add it under <b>Remands</b> with its date, then enter the new step dates.</li>
    </ul>
    <h3>Due this week</h3>
    <p>The top of the Grievances page lists every deadline in the next 7 days, with overdue ones in red. Select one to open its grievance.</p>
    ${shot("griev-due", "Due this week, with one overdue deadline", "What needs doing first.")}
    <h3>Calendar</h3>
    <p>Press <b>Calendar</b> at the top of Grievances to see a month at a time: the deadlines still to meet and the step dates you've entered, such as a Formal A meeting or a hearing.</p>
    ${shot("griev-cal", "The calendar with deadlines and step dates", "Deadlines in blue, overdue in red, dates you entered in gray.")}
    <p><b>Export deadlines to calendar</b> saves the upcoming ones as a file. Open it on your phone or computer to add them to its calendar, each with an alert the morning before. Export again after dates change.</p>
    <h3>When it's over</h3>
    <p>When it's settled, withdrawn or closed, choose that status or press <b>Mark completed</b>. It moves to <b>Completed grievances</b>, where you can open it any time or <b>Reopen</b> it.</p>`);

  add("writeup", "Grievances: write-up and packet", `
    <h3>The write-up</h3>
    <p>The <b>Write-up</b> puts the whole case together as you type. <b>Copy write-up</b>, or download it as <b>.docx</b> (Word) or <b>.txt</b>. Keep a dated copy for your file.</p>
    ${shot("griev-writeup", "The finished write-up with its download buttons", "The write-up, and everything you can make from it.")}
    ${c.server ? `<h3>PS Form 8190</h3>
    <p>Fills in the USPS-NALC Joint Step A Grievance Form from the grievance: names, dates, issue, facts, contentions and remedy. It asks for a few things the grievance doesn't hold, such as phone, seniority date and EIN. For someone in <b>Members</b> they're already filled in. Leave the box at the bottom ticked to save them for next time. You can still edit the form in any PDF reader, and anything too long for its box goes on a continuation sheet at the end.</p>
    ${shot("griev-8190", "The window that asks for the last details for PS Form 8190", "Add what you have. You can leave the rest blank.")}` : ""}
    <h3>Case packet</h3>
    <p>Puts the whole case in one .zip file to hand to whoever takes it at the next step: a cover sheet, the write-up, ${c.server ? "PS Form 8190, " : ""}management's side, the history${c.server ? " and the files you attached" : ""}. Untick anything you don't want in it. Your notes log and any settlement offers stay out unless you tick them. Leave the offers out if the case is going to arbitration.</p>
    ${shot("griev-packet", "The Case packet window with a tick box for each part", "Choose what goes in the packet.")}
    ${tip("The packet isn't encrypted, so share it only with people who need the case.")}
    <h3>Export a spreadsheet</h3>
    <p><b>Export spreadsheet</b>, under your grievances, saves every grievance with its steps, outcomes and next deadline as a file Excel or Google Sheets opens.</p>
    <h3>Grievance numbers${c.accounts ? " and email reminders" : ""}</h3>
    <p>Press <b>Grievance settings</b>, under your grievances.</p>
    <ul>
      <li><b>Grievance numbers</b>: set your branch's format, like <code>{YYYY}-{NNN}</code> for 2026-014, and the next number. New grievances can get the next number by themselves, or press <b>Next #</b> on one.</li>
      ${c.accounts ? `<li><b>Email reminders</b>: an email a day or two before a deadline, if your server has email set up. It gives only the due dates and a link, never a grievance's title, names or details.</li>` : ""}
    </ul>
    ${shot("griev-settings", "Grievance settings with a number format and reminders", "Grievance settings.")}`);

  add("members", "Grievances: members and trends", `
    <h3>Members</h3>
    <p>Save a member's details once, and stop typing them on every grievance. Press <b>Members</b> at the top of Grievances, then <b>Add a member</b>: name, craft, station, phone, seniority date, EIN and finance number. Leave out anything you don't need.</p>
    ${shot("griev-members", "The Members list with two saved members", "Your saved members, and how many grievances each has.")}
    <ul>
      <li>On a grievance, enter a saved name as the <b>Grievant</b>, or press <b>Choose a saved member</b>. The rest is filled in${c.server ? ", there and on PS Form 8190" : ""}.</li>
      <li>Change the grievant to someone else and the first person's details come off.</li>
      <li><b>From your grievances</b> lists grievants you haven't saved yet. Select one to save what you've already entered.</li>
      <li>Select a member to change their details, open one of their grievances, or delete them. Grievances you've already filled in stay as they are.</li>
    </ul>
    <h3>Trends</h3>
    <p>Press <b>Trends</b> to see what keeps coming up in your own grievances: by article, supervisor, station and how they ended. <b>Repeat issues</b> shows the same article and supervisor more than once, which can help you show a pattern. Select any row to list its grievances.</p>
    ${shot("griev-trends", "Trends with repeat issues, results, articles, supervisors and stations", "Patterns in your own grievances.")}
    <p>Trends works best when you fill in the supervisor, the station and the outcome of each step.</p>
    ${tip(`Members and trends are private to you${c.accounts ? ". Saved members are stored encrypted, and trends are worked out in your browser" : ""}.`)}`);

  add("ai", "Using AI (optional)", `
    <p>Everything in Steward Helper works without AI. If you'd like a written analysis or a first draft, there are two ways to get one.</p>
    <table class="gtab">
      <tr><th>Copy for AI</th><td>Works with any chatbot you already use. No key and no setup.</td></tr>
      <tr><th>Your own API key</th><td>Adds <b>Enhanced Search</b> and <b>Suggest a draft</b> right in the app. The AI company bills you for what you use.</td></tr>
    </table>
    <h3>Copy for AI</h3>
    <ol>
      <li>Press <b>Copy for AI</b> on the Research page or in a grievance.</li>
      <li>Read the request and take out names and private details. A chatbot company may keep what you paste.</li>
      <li>Copy it and paste it into ChatGPT, Gemini, Claude or another chatbot.</li>
      <li>Paste its whole answer back and press <b>Check and use the answer</b>.</li>
    </ol>
    ${shot("ai-copy", "The Copy for AI window with the request and a box for the answer", "Copy the request, then paste the answer back.")}
    <h3>Connect your own AI</h3>
    <p>In <b>Settings → Your AI</b>, pick Claude, ChatGPT or Gemini, paste your API key and press <b>Use</b>. An API key is separate from a monthly chatbot subscription: the link there shows where to get one. ${c.accounts ? "The key is yours alone, works only for your account, and is stored encrypted." : ""}</p>
    ${shot("ai-settings", "Your AI in Settings, with the three services and a box for the key", "Pick a service and add your key.")}
    <p>With a free Gemini key, Google may use what you send, and people may read it. For a real case, use a key with billing turned on.</p>
    <h3>Enhanced Search</h3>
    <p>Once your key is in, <b>Enhanced Search</b> appears in the search box and on Research. Describe what happened and press it to get an analysis with the results: which provisions apply, what the union would argue, and what facts to pin down. Pressing Enter in the search box always runs the normal search.</p>
    ${shot("ai-research", "A written analysis above the research results", "An analysis, with a link to each passage it relies on.")}
    <h3>Suggest a draft</h3>
    <p>In a grievance, <b>Suggest a draft</b> reads your facts, management's contentions and your cited passages, and suggests an issue statement, contentions and remedy. Use one part, or all of it.</p>
    ${shot("ai-draft", "A suggested issue statement, contentions and remedy", "Nothing changes in your grievance until you choose to use it.")}
    <h3>Check everything</h3>
    <p>Either way, the Articles, M-numbers and C-numbers in the answer are checked against the library, and any that aren't there are removed. AI can still be wrong, so check every line against the contract and your facts. Your text is sent to the AI company only when you press one of these buttons.</p>`);

  add("lmou", "Local MOUs", `
    <p><b>Local MOUs</b> holds your branch's Local Memorandums of Understanding. Each PDF is shown page by page, exactly as it was printed.</p>
    <ul>
      <li>${c.accounts ? "Use <b>Upload PDFs</b> to add your own. The ones you upload are yours alone. The others are shared by the server with everyone, and you can read them but not change them." : "Use <b>Upload PDFs</b> to add them. Each file becomes its own LMOU, named after the file."}</li>
      <li>If a PDF has selectable text, that text also shows up in Search, so a search for “annual leave” finds your LMOU's leave provisions.</li>
      <li><b>Rename</b> or <b>Delete</b> the ones you added.</li>
    </ul>
    ${shot("lmou", "A local MOU shown as its original page", "An LMOU, shown as it was printed.")}
    ${tip("A scanned PDF (a picture of the pages) still displays fine, but its words can't be searched.")}`);

  add("forms", "Forms", `
    <p><b>Forms</b> keeps the paperwork you use often in one place: PS forms, information requests, steward time requests, interview sheets. PDFs open in a new tab. Word files download.</p>
    <p>${c.accounts ? "<b>Upload forms</b> adds your own (PDF or Word). They're private to you. The forms shared by the server are the same for everyone, and you can use them but not change them." : "<b>Upload forms</b> adds PDFs or Word files. Give them a category to keep the list tidy."}</p>
    ${shot("forms", "The Forms page with the PS forms that come with the app", "Blank PS forms are already there.")}`);

  add("manuals", "Manuals (ELM, M-39, M-41)", `
    <p>The <b>Manuals</b> tab adds the ELM, M-39 and M-41 next to the JCAM. ${c.accounts ? "If a manual isn't there yet, it hasn't been added to the server." : "Load each one once from that tab."} Once a manual is loaded:</p>
    <ul>
      <li>pick it from the book menu to read it. The menu is always in view on the <b>Read</b> tab: above the article list, or in the top bar on a phone,</li>
      <li>references such as “ELM 513.361” or “M-39 Section 242” in the JCAM open the right section,</li>
      <li>search covers it too. The <b>Manuals</b> tab of the results lets you pick one manual.</li>
    </ul>
    ${shot("manuals", "The Manuals page with the ELM and M-39 loaded", "Press Read to open a manual.")}
    ${shot("manual-read", "A section of the ELM open in the reader", "A manual reads just like the JCAM, with its section numbers in the margin.")}`);

  add("resources", "Steward resources", `
    <p><b>Resources</b> is an index of steward material. Pick a collection or type to filter it. Links open the original on the website that has it.</p>
    <ul>
      <li><b>NALC MRS documents</b>: every M-document in NALC's Materials Reference System, newest first, with its date and summary.</li>
      <li><b>NALC MRS index</b>: the MRS by topic (204Bs, overtime, discipline and so on), with a short summary of each settlement and award.</li>
      <li>Handbooks, file-building material, grievance starters, arbitration citations and LMOUs collected by From A to Arbitration.</li>
    </ul>
    ${shot("resources", "The Resources page with collections, a filter and new items", "Pick a collection, or type to filter all of them.")}
    <p>The <b>New</b> section at the top lists everything added or changed on these sites since the index was first made, newest first. New items also carry a <b>New</b> or <b>Updated</b> tag for 30 days.</p>
    <p class="gtip">Searches include the MRS too: matches in its summaries${c.server ? ", then what NALC's own search finds inside the text of the documents" : ""}. M- and C-numbers in the JCAM open the document.</p>`);

  add("account", "Your account and privacy", `
    <h3>Your account</h3>
    <p>In <b>Settings → Your account</b> you can change your name and password, or sign out. Changing your password signs you out on your other devices.</p>
    <p>Forgot your password? On the sign-in screen choose <b>Forgot your password?</b> and you'll get an email with a link to set a new one. <b>Nothing is lost</b> when you reset it.</p>
    ${shot("account", "Your account in Settings", "Your account in Settings.")}
    <h3>Two-step sign-in (optional)</h3>
    <p>Asks for a code from your phone as well as your password, so someone who learns your password still can't get in. You'll need an authenticator app, such as Google Authenticator, Microsoft Authenticator, Authy or 1Password.</p>
    <ol>
      <li>In <b>Settings → Your account</b>, press <b>Turn on two-step sign-in</b> and enter your password.</li>
      <li>Scan the square code with your authenticator app, or type in the key shown under it.</li>
      <li>Enter the 6-digit code from the app and press <b>Turn on</b>.</li>
      <li>Save your 10 backup codes somewhere other than your phone. They're shown only once.</li>
    </ol>
    ${shot("twostep-setup", "Setting up two-step sign-in with a QR code to scan", "Scan the code, then enter the 6 digits your app shows.")}
    <p>From then on, signing in asks for the code after your password. Tick <b>Trust this device for 30 days</b> to skip it on a device only you use.</p>
    ${shot("twostep-code", "The sign-in screen asking for a 6-digit code", "The second step when you sign in.")}
    <ul>
      <li><b>No phone with you?</b> Enter a backup code instead. Each one works once. Make new ones any time with <b>New backup codes</b>.</li>
      <li><b>Getting a new phone?</b> Turn two-step sign-in off, then on again with the new phone. Do this before you give up the old one.</li>
      <li><b>Lost your phone and your backup codes?</b> Ask whoever runs your server to turn it off for you. Nothing you've saved is lost.</li>
      <li>Resetting your password by email still asks for the code.</li>
      <li><b>Never give a code to anyone</b>, even if they say they're from Steward Helper.</li>
    </ul>
    ${shot("twostep-on", "Two-step sign-in turned on in Settings", "Once it's on, manage it in Settings.")}
    <h3>Who can see what</h3>
    <ul>
      <li>Your grievances, members, saved passages, and the LMOUs and forms you upload are <b>yours alone</b>. No one else can open them, including whoever runs the server.</li>
      <li>Everything you keep here is <b>encrypted</b> on the server with a key of your own.</li>
      <li>The JCAM, manuals, resources, and the shared LMOUs and forms are the same for everyone.</li>
    </ul>
    <h3>Using a shared computer</h3>
    <p>Press <b>Sign out</b> in <b>Settings → Your account</b> when you're done. Your grievances, members and saved passages aren't kept in the browser after that, and any other tabs you left open go back to the sign-in page within about half a minute. Files you downloaded, such as write-ups, forms and case packets, stay on the computer: delete any you don't want left there.</p>
    <h3>Keep a copy</h3>
    <p><b>Settings → Your data</b> has <b>Download my data</b>, which saves your grievances, members, saved passages and grievance settings to a file. <b>Import a file</b> brings them back. Files attached to grievances aren't in it: open and save any you need to keep.</p>
    ${shot("data", "Your data in Settings, with Download my data and Import a file", "Download a copy of your own data.")}`, c.accounts);

  add("settings", c.accounts ? "Settings" : "Settings and backups", `
    ${shot("settings", "Light, dark and system themes in Settings", "Choose light, dark, or follow your device.")}
    <ul>
      <li><b>Appearance</b>: light, dark, or follow your device.</li>
      <li><b>JCAM edition</b>: ${c.accounts ? "which edition you're reading. It's kept up to date for everyone." : "which edition you read, and newer ones when they come out."}</li>
      <li><b>Your AI</b> (optional): connect Claude, ChatGPT or Gemini with your own API key, to use Enhanced Search and draft grievances here. See <a href="#help/ai">Using AI</a>.</li>
      ${c.accounts ? `<li><b>Your data</b>: download a copy of your own grievances and saved passages. See <a href="#help/account">Your account and privacy</a>.</li>` : `<li><b>Backup</b>: download a full backup, restore one from a file, or take a snapshot now. Snapshots of the text are also taken automatically every day.</li>`}
      ${c.desktop ? `<li>Everything is stored on this computer. The portable version keeps its data in a folder next to the program, so it can live on a USB stick.</li>` : ""}
    </ul>`);

  add("contact", "Getting help", `
    <p>Questions, a problem, or an idea? Press <b>Contact us</b> at the top of the page (the envelope on a phone). ${c.accounts ? "Your message goes to the Steward Helper team, and we'll reply to your account's email address." : "It opens your email program with a message to the Steward Helper team."}</p>
    ${shot("contact", "The Contact us window with a topic and a message box", "Pick a topic and write your message.")}
    <p>Please don't include grievants' personal details in messages.</p>
    <p>You can come back to this guide any time from <b>Help</b> in the menu, next to Settings (on a phone, press <b>More</b> first).</p>`);

  return T;
}

// The Help guide: how each part of Steward Helper works. Opened from the Help tab, and automatically
// the first time someone signs in (or, without accounts, the first time the app is opened on a device).
// Topics are shown only where they apply: c = { server, accounts, desktop, ai }.
// Written for regular users only: nothing about running the server or admin settings.

const tip = t => `<p class="gtip">${t}</p>`;

export function guideTopics(c) {
  const T = [];
  const add = (id, title, html, show = true) => { if (show) T.push({ id, title, html }); };

  add("welcome", "Welcome", `
    <p class="glead">Steward Helper puts the JCAM, your local MOUs, forms and manuals in one place, and helps you build grievances that are cited, on time and ready to file.</p>
    <p>Here is what each tab along the top is for:</p>
    <table class="gtab">
      <tr><th>Read</th><td>The JCAM, article by article, with the contract language in shaded boxes.</td></tr>
      <tr><th>Research</th><td>Describe what happened in your own words and see which Articles, JCAM passages, manuals and MRS documents apply.</td></tr>
      <tr><th>Saved</th><td>Passages you've saved, with your notes.</td></tr>
      <tr><th>Grievances</th><td>Your grievance workbench: facts, deadlines, citations, documents and the write-up.</td></tr>
      <tr><th>Local MOUs</th><td>Your branch's LMOUs, shown just as they were printed.</td></tr>
      <tr><th>Forms</th><td>PS forms, information requests and other paperwork you use often.</td></tr>
      <tr><th>Manuals</th><td>The ELM, M-39 and M-41, readable and searchable next to the JCAM.</td></tr>
      <tr><th>Resources</th><td>An index of steward material from From A to Arbitration.</td></tr>
      <tr><th>Settings</th><td>${c.accounts ? "Your account, appearance, your AI and your own data." : "Appearance, editions and backups."}</td></tr>
      <tr><th>Help</th><td>This guide. Come back any time.</td></tr>
    </table>
    <p>The search box at the top searches everything at once.</p>
    ${tip("Steward Helper is not affiliated with or endorsed by the NALC or the USPS. Always check a citation against the official JCAM before you rely on it.")}`);

  add("reading", "Reading the JCAM", `
    <p>Open <b>Read</b> and pick an article from the list on the left. On a phone, tap <b>☰</b> to open the list. Type in <b>Filter articles</b> to find one by name.</p>
    <ul>
      <li><b>Shaded boxes</b> are National Agreement language. <b>Plain text</b> is the joint explanation the NALC and USPS agreed on.</li>
      <li>Page numbers match the printed JCAM, so you can cite a page.</li>
      <li>References to other articles are links. References to the ELM, M-39 or M-41 open the manual once it's loaded (see <a href="#help/manuals">Manuals</a>).</li>
    </ul>
    <h3>Tap a paragraph</h3>
    <p>Tapping any paragraph shows four buttons:</p>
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
    <p>Results are sorted into tabs by where they come from: <b>All</b>, <b>JCAM &amp; Contract</b>, <b>Manuals</b>, <b>Local MOUs</b>, <b>Grievance starters</b>, <b>NALC MRS</b> and <b>Resources</b>. Each tab shows how many it found. In <b>JCAM &amp; Contract</b> you can narrow them to contract language or the JCAM explanation, and to one article. In <b>Manuals</b>, to one manual.</p>
    ${tip("Search finds words, not meanings. If nothing comes up, try a shorter or different word: “bypass” instead of “bypassed”, or “ODL” and “overtime desired list”.")}`);

  add("research", "Research: what applies?", `
    <p>Not sure which Article covers it? Open <b>Research</b> and describe what happened the way the carrier told you: <i>“My supervisor made me stay 2 hours on my own route, and I'm not on the ODL.”</i> Then press <b>Find what applies</b>.</p>
    <ul>
      <li><b>This sounds like</b>: the situations it recognises from your words (overtime, discipline, leave, safety and about 50 more), with the Articles that usually apply.</li>
      <li><b>Start a grievance</b>: grievance starters and templates that match. Tick the passages you want to cite, then start one: your description goes in as the facts and the ticked passages as citations.</li>
      <li>Below that, the passages that fit best from the JCAM and contract, the manuals, your local MOUs, the NALC Materials Reference System and other steward resources.</li>
    </ul>
    ${c.desktop || c.server ? `<p>Research also finds passages that say the same thing <b>in other words</b>, even when they share no words with your description. The first time anyone uses it, this takes a few minutes to set up, and you'll see keyword matches until it's ready.</p>` : ""}
    ${c.ai ? `<p>Use <b>Enhanced Search</b> (next to the search box at the top, or next to Find what applies) to get <b>${c.aiName}'s analysis</b> as well: which provisions apply, what the union would argue, and what facts to pin down. Every Article, passage and M-document it cites is checked against the library first, and any it can't find is removed. Your description is sent to ${c.aiCompany} only when you use Enhanced Search.</p>` : ""}
    <p><b>Copy for AI</b> does the same with a chatbot of your own, such as ChatGPT, Gemini or Claude, and needs no key. Copy the request, paste it into the chatbot, then paste its whole answer back: the citations are checked the same way.</p>
    ${tip("Leave out names: describe the situation, not the people. Research is a starting point; check every citation against the contract and your facts.")}`);

  add("saved", "Saved passages", `
    <p>Everything you save with <b>☆ Save</b> is listed in <b>Saved</b>. For each one you can:</p>
    <ul>
      <li>add a <b>note</b> (why it matters, which grievance it's for),</li>
      <li><b>Open</b> it in the JCAM to see what's around it,</li>
      <li><b>Copy quote</b>, or <b>+ Grievance</b> to cite it,</li>
      <li><b>Remove</b> it when you no longer need it.</li>
    </ul>
    <p>Saved passages are yours alone${c.accounts ? " and follow your account to any device you sign in on" : ""}.</p>`);

  add("grievances", "Building a grievance", `
    <h3>1. Start one</h3>
    <p>Open <b>Grievances</b> and press <b>New grievance</b>. Pick a <b>starter</b> (a ready-made grievance for a common violation) or a basic template: overtime bypasses and limits, discipline, information requests, steward time, holiday scheduling, higher level pay, annual leave, past practice, crossing crafts, safety, bidding, or a blank one. Each template fills in an issue statement, a remedy and a checklist of documents to gather.</p>
    <p>You can also press <b>+ Grievance</b> on any paragraph while reading or searching. It suggests starters that match the passage and cites it for you.</p>
    <h3>2. Fill in the details</h3>
    <ul>
      <li><b>Grievant, craft, station, steward, supervisor, local grievance #</b>: the basics for the form. If your branch numbers grievances a set way, see <b>Grievance numbers</b> below.</li>
      <li><b>Facts</b>: who, what, when, where. Keep them specific and provable.</li>
      <li><b>Issue statement</b>: phrase it as a question (“Did management violate Article 8 when…”).</li>
      <li><b>Union contentions</b> and <b>Remedy requested</b>: one per line.</li>
      <li><b>Notes log</b>: a dated note for each thing that happens (“Asked for the clock rings; supervisor said Friday”). Newest first, for you only, never put in the write-up.</li>
    </ul>
    <h3>3. Steps and deadlines</h3>
    <p>Enter the <b>date learned</b>, then the date of each step as it happens: the Informal Step A discussion, when management received the Formal Step A appeal, the meeting and the decision, when Step B received it and its decision. Give each step its <b>outcome</b>. The box on the right works out every Article 15 time limit from the real dates, ticks off the ones you met, and the status moves along by itself.</p>
    <table class="gtab">
      <tr><th>Informal Step A</th><td>within 14 days of when the grievant or union first learned (or should have learned) of it</td></tr>
      <tr><th>Appeal to Formal Step A</th><td>within 7 days of the Informal Step A discussion</td></tr>
      <tr><th>Formal Step A meeting</th><td>within 7 days of management receiving the appeal, unless both sides agree to a later date</td></tr>
      <tr><th>Appeal to Step B</th><td>within 7 days of the Formal Step A decision</td></tr>
      <tr><th>Step B decision</th><td>within 14 days of Step B receiving the appeal</td></tr>
    </table>
    <p>Grievances under Articles 2 and 14 start at Formal Step A: tick <b>Filed directly at Formal Step A</b>. A <b>remand</b> goes under Remands with its date; enter the new step dates once it's back. Days are calendar days, and day one is the day after the event. Check your LMOU and any extension you agreed in writing.</p>
    <p><b>Due this week</b>, at the top of the Grievances tab, lists every deadline of your open grievances in the next 7 days, with overdue ones in red. Each open grievance also shows its next deadline.</p>
    <p><b>Calendar</b>, next to List at the top, shows a month at a time: the deadlines still to meet and the step dates you've entered, such as a Formal A meeting or a hearing. Select one to open its grievance.</p>
    <h3>4. Build the file</h3>
    <ul>
      <li><b>Documents</b>: tick each one as you get it. Add your own with <b>Add a document</b>.</li>
      <li><b>Cited passages</b>: everything you've added with + Grievance, ready to quote.</li>
      <li><b>Information request</b>: writes a request for the documents still on your list. Copy it, or download it as Word.</li>
      ${c.server ? `<li><b>Files</b>: attach statements, management's replies and photos to the grievance. Only you can open them${c.accounts ? ", and they're stored encrypted" : ""}.</li>` : ""}
    </ul>
    <h3>5. The write-up</h3>
    <p>The <b>Write-up</b> puts it all together. <b>Copy write-up</b>, or download it as <b>.docx</b> (Word) or <b>.txt</b>. Keep a dated copy for your file.</p>
    ${c.server ? `<p><b>PS Form 8190</b> fills in the USPS-NALC Joint Step A Grievance Form from the grievance: names, dates, issue, facts, your contentions and the remedy. It asks for a few things the grievance doesn't hold (phone, seniority date, EIN and so on). The form stays editable in any PDF reader, and anything too long for its box goes on a continuation sheet at the end.</p>` : ""}
    <h3>Draft with AI</h3>
    ${c.ai ? `<p><b>Suggest a draft</b> has ${c.aiName} read your facts and cited passages, search the JCAM, and suggest an issue statement, contentions and remedy. It's a starting point: <b>check every line against your facts</b> before you use it.</p>` : ""}
    <p><b>Copy for AI</b> makes the same request for a chatbot of your own, with no key needed. Copy it, paste it into the chatbot, then paste the answer back to use it. The grievant, supervisor and steward boxes are left out, but <b>check the facts for names</b> before you copy: a chatbot company may keep what you paste. In any draft, Articles, M- and C-numbers that aren't in the library are cut. Check manual sections and page numbers yourself.</p>
    <p><b>Case packet</b> puts the whole case in one .zip file to hand to whoever takes it at the next step: a cover sheet, the write-up, ${c.server ? "PS Form 8190, " : ""}the history${c.server ? " and the files you attached" : ""}. Untick anything you don't want in it. Your notes log stays out unless you tick it. The packet isn't encrypted, so share it only with people who need the case.</p>
    <h3>History</h3>
    <p>Each grievance keeps its own <b>History</b>: when a date, status or outcome changed and what it was before, files attached or deleted, passages cited, documents received, and each download. It's automatic, and you can't edit it in the app. Changes to the same field within 10 minutes count as one. Edits to the facts, contentions and so on are listed without the text. A grievance from before this was added starts its history at its next change.</p>
    <h3>6. Track it to the end</h3>
    <p>The <b>status</b> follows the step dates you enter, or set it yourself: Draft, Informal A, Formal A, Step B, Arbitration. When it's settled, withdrawn or closed, choose that status or press <b>Mark completed</b>. It moves to <b>Completed grievances</b>, where you can search it later or <b>Reopen</b> it.</p>
    <h3>Grievance settings</h3>
    <ul>
      <li><b>Grievance numbers</b>: set your branch's format, like <code>{YYYY}-{NNN}</code> for 2026-014, and the next number. New grievances can get the next number automatically, or press <b>Next #</b> on one.</li>
      ${c.accounts ? `<li><b>Email reminders</b>: an email a day or two before a deadline, if your server has email set up. It gives only the due dates and a link, never a grievance's title, names or details.</li>` : ""}
    </ul>
    <h3>Export</h3>
    <p><b>Export spreadsheet</b> saves every grievance, with its steps, outcomes and next deadline, as a file Excel or Google Sheets opens. <b>Export deadlines to calendar</b> saves the upcoming deadlines as calendar entries: open the file on your phone or computer to add them, each with an alert the morning before. Export again after dates change.</p>
    ${tip(`Your grievances are private to you${c.server ? ", and stored encrypted on the server" : ""}. Leave out details you don't need, especially health information.`)}`);

  add("lmou", "Local MOUs", `
    <p><b>Local MOUs</b> holds your branch's Local Memorandums of Understanding. Each PDF is shown page by page, exactly as it was printed.</p>
    <ul>
      <li>${c.accounts ? "Use <b>Upload PDFs</b> to add your own. The ones you upload are yours alone. The others are shared by the server with everyone, and you can read them but not change them." : "Use <b>Upload PDFs</b> to add them. Each file becomes its own LMOU, named after the file."}</li>
      <li>If a PDF has selectable text, that text also shows up in Search, so a search for “annual leave” finds your LMOU's leave provisions.</li>
      <li><b>Rename</b> or <b>Delete</b> the ones you added.</li>
    </ul>
    ${tip("A scanned PDF (a picture of the pages) still displays fine, but its words can't be searched.")}`);

  add("forms", "Forms", `
    <p><b>Forms</b> keeps the paperwork you use often in one place: PS forms, information requests, steward time requests, interview sheets. PDFs open in a new tab. Word files download.</p>
    <p>${c.accounts ? "<b>Upload forms</b> adds your own (PDF or Word). They're private to you. The forms shared by the server are the same for everyone, and you can use them but not change them." : "<b>Upload forms</b> adds PDFs or Word files. Give them a category to keep the list tidy."}</p>`);

  add("manuals", "Manuals (ELM, M-39, M-41)", `
    <p>The <b>Manuals</b> tab adds the ELM, M-39 and M-41 next to the JCAM. ${c.accounts ? "If a manual isn't there yet, it hasn't been added to the server." : "Load each one once from that tab."} Once a manual is loaded:</p>
    <ul>
      <li>pick it from the book menu above the article list to read it,</li>
      <li>references such as “ELM 513.361” or “M-39 Section 242” in the JCAM open the right section,</li>
      <li>search covers it too. The <b>Manuals</b> tab of the results lets you pick one manual.</li>
    </ul>`);

  add("resources", "Steward resources", `
    <p><b>Resources</b> is an index of steward material. Pick a collection or type to filter it. Links open the original on the website that has it.</p>
    <ul>
      <li><b>NALC MRS documents</b>: every M-document in NALC's Materials Reference System, newest first, with its date and summary.</li>
      <li><b>NALC MRS index</b>: the MRS by topic (204Bs, overtime, discipline and so on), with a short summary of each settlement and award.</li>
      <li>Handbooks, file-building material, grievance starters, arbitration citations and LMOUs collected by From A to Arbitration.</li>
    </ul>
    <p>The <b>New</b> section at the top lists everything added or changed on these sites since the index was first made, newest first. New items also carry a <b>New</b> or <b>Updated</b> tag for 30 days.</p>
    <p class="gtip">Searches include the MRS too: matches in its summaries${c.server ? ", then what NALC's own search finds inside the text of the documents" : ""}. M- and C-numbers in the JCAM open the document.</p>`);

  add("account", "Your account and privacy", `
    <h3>Your account</h3>
    <p>In <b>Settings → Your account</b> you can change your name and password, or sign out. Changing your password signs you out on your other devices.</p>
    <p>Forgot your password? On the sign-in screen choose <b>Forgot your password?</b> and you'll get an email with a link to set a new one. <b>Nothing is lost</b> when you reset it.</p>
    <h3>Who can see what</h3>
    <ul>
      <li>Your grievances, saved passages, and the LMOUs and forms you upload are <b>yours alone</b>. No one else can open them, including whoever runs the server.</li>
      <li>Everything you keep here is <b>encrypted</b> on the server with a key of your own.</li>
      <li>The JCAM, manuals, resources, and the shared LMOUs and forms are the same for everyone.</li>
      <li>To keep a copy of your own data, use <b>Settings → Download my data</b>.</li>
    </ul>`, c.accounts);

  add("settings", "Settings and backups", `
    <ul>
      <li><b>Appearance</b>: light, dark, or follow your device.</li>
      <li><b>JCAM edition</b>: ${c.accounts ? "which edition you're reading. It's kept up to date for everyone." : "which edition you read, and newer ones when they come out."}</li>
      <li><b>Your AI</b> (optional): connect Claude, ChatGPT or Gemini with your own API key, to use Enhanced Search and draft grievances here. ${c.accounts ? "The key works only for your account." : ""}</li>
      ${c.accounts ? `<li><b>Download my data</b>: saves your grievances, saved passages and grievance settings to a file. <b>Import a file</b> brings them back. Files attached to grievances aren't in it: open and save any you need to keep.</li>` : `<li><b>Backup</b>: download a full backup, restore one from a file, or take a snapshot now. Snapshots of the text are also taken automatically every day.</li>`}
      ${c.desktop ? `<li>Everything is stored on this computer. The portable version keeps its data in a folder next to the program, so it can live on a USB stick.</li>` : ""}
    </ul>`);

  add("contact", "Getting help", `
    <p>Questions, a problem, or an idea? Press <b>✉ Contact us</b> at the top of the page. ${c.accounts ? "Your message goes to the Steward Helper team, and we'll reply to your account's email address." : "It opens your email program with a message to the Steward Helper team."}</p>
    <p>Please don't include grievants' personal details in messages.</p>
    <p>You can come back to this guide any time from the <b>Help</b> tab.</p>`);

  return T;
}

// Starter templates for common letter carrier grievances.
// Each one is a starting point: the steward fills in facts and picks supporting JCAM passages.
// refs = JCAM article/section anchors to read; q = search phrases used to pull supporting passages.
// Wording here is deliberately generic. Contentions should be built from the facts and the JCAM text.

export const TEMPLATES = [
  {
    id: "odl-bypass", name: "Overtime: ODL carrier bypassed",
    refs: ["8.5"], q: ["overtime desired list", "equitable distribution", "missed opportunities for overtime"],
    issue: "Did management violate Article 8, Section 5 of the National Agreement when it failed to offer available overtime to [grievant], who was on the Overtime Desired List, on [date(s)]? If so, what is the appropriate remedy?",
    facts: ["Which ODL (8-hour, 12-hour) was the grievant on, and since when?", "Who worked the overtime instead, and are they on the ODL, on the Work Assignment list, or neither?", "Hours and route/assignment of the overtime worked", "Was the grievant available (on duty, not already at 12/60)?", "Is this a single bypass or a pattern across the quarter (equitability)?"],
    docs: ["Overtime Desired List(s) for the quarter", "TACS clock rings / Employee Everything Report for the grievant and the carrier(s) who worked the overtime", "Overtime equitability report (quarter to date)", "Work schedules for the dates in question", "Any PS Form 3996 approvals for the routes involved"],
    remedy: ["Pay [grievant] for [x] hours at the overtime rate for the opportunity missed", "Management to cease and desist bypassing ODL carriers", "Any other remedy the Step B team or an arbitrator deems appropriate"]
  },
  {
    id: "non-odl-forced", name: "Overtime: non-ODL carrier forced on own route",
    refs: ["8.5"], q: ["auxiliary assistance", "not on the overtime desired list", "Work Assignment List"],
    issue: "Did management violate Article 8, Section 5 and the related memorandum on auxiliary assistance when it required [grievant], who is not on the ODL or Work Assignment List, to work overtime on [his/her/their] own route on [date], instead of seeking to use available auxiliary assistance? If so, what is the appropriate remedy?",
    facts: ["Grievant's list status (not on ODL / Work Assignment)", "Was the overtime on the grievant's own route on a regularly scheduled day?", "Which CCAs, PTFs, or ODL carriers were available and what were their hours that day?", "How much overtime was required of the grievant?"],
    docs: ["ODL and Work Assignment List for the quarter", "TACS clock rings for the grievant and all available CCAs/PTFs/ODL carriers", "DOIS / workload reports for the date", "PS Form 3996 and supervisor's response"],
    remedy: ["Management to cease and desist requiring non-ODL carriers to work overtime when auxiliary assistance is available", "Compensation for available ODL carriers / auxiliary employees who were not used, as supported by the facts", "Any other appropriate remedy"]
  },
  {
    id: "work-hour-limits", name: "Overtime: 12-hour / 60-hour limits exceeded",
    refs: ["8.5", "8.2"], q: ["12-hour and 60-hour limits", "eleven and a half (11.5) hours", "60 Hour Limit"],
    issue: "Did management violate Article 8 (Sections 5.G and/or 2.D) when it required or permitted [grievant] to work beyond the applicable daily or weekly work hour limits on [date(s)]? If so, what is the appropriate remedy?",
    facts: ["Grievant's list status (ODL 10-hour / 12-hour, Work Assignment, non-list)", "Exact hours worked each day and total for the service week", "Was it during the December penalty overtime exclusion period?", "Did the grievant ask to end the tour, and what did the supervisor say?"],
    docs: ["TACS clock rings / Employee Everything Report for the service week", "ODL / Work Assignment list for the quarter", "Any written instructions given to the grievant"],
    remedy: ["Additional compensation for all hours worked beyond the limits, consistent with the JCAM discussion of Article 8.5.G", "Management to cease and desist", "Any other appropriate remedy"]
  },
  {
    id: "discipline", name: "Discipline without just cause",
    refs: ["16.1", "16.2", "16.10", "17.4"], q: ["just cause", "thorough investigation", "day in court", "progressive", "timely"],
    issue: "Did management have just cause to issue [type of discipline] dated [date] to [grievant]? If not, what is the appropriate remedy?",
    facts: ["Exact charge in the notice and the date issued", "Was there an investigative interview (PDI)? Date, who was present, was a steward requested/provided?", "Was the rule clear, known to the employee, and consistently enforced?", "Was the discipline timely and corrective rather than punitive?", "Prior elements cited — are any older than allowed or under grievance?", "Who concurred in the discipline?"],
    docs: ["Notice of discipline", "PDI notes and any statements", "Request for the complete investigative file (Articles 17 and 31)", "Elements of past record cited", "Training records / rule or policy the grievant allegedly violated", "Comparable cases (disparate treatment)"],
    remedy: ["Rescind the [discipline] and remove it and all references to it from all files", "Make [grievant] whole for all lost wages and benefits, with interest", "Any other appropriate remedy"]
  },
  {
    id: "info-request", name: "Information request denied or delayed",
    refs: ["31.3", "17.3"], q: ["relevant information necessary", "request for information", "make available for inspection"],
    issue: "Did management violate Articles 17 and 31 of the National Agreement when it failed to provide information requested by the union on [date] in a timely manner? If so, what is the appropriate remedy?",
    facts: ["Date and method of the request; who received it", "Exactly what was requested and why it is relevant", "Management's response (if any) and dates", "Effect on the union's ability to investigate the underlying grievance"],
    docs: ["Copy of the written information request", "Any reply from management", "Steward's log of follow-ups"],
    remedy: ["Provide the requested information immediately", "Management to cease and desist from delaying or denying relevant information", "Extend time limits on the underlying grievance as appropriate", "Any other appropriate remedy"]
  },
  {
    id: "steward-time", name: "Steward time denied",
    refs: ["17.3", "17.4"], q: ["Right to Steward Time on the Clock", "steward time", "supervisory permission to leave"],
    issue: "Did management violate Article 17 of the National Agreement when it denied or unreasonably delayed [steward]'s request for time to investigate and adjust a grievance on [date]? If so, what is the appropriate remedy?",
    facts: ["Date/time of the request(s) and to whom", "What the steward needed to do (interview, review records, write up)", "Reason given for denial and whether time was later provided", "Any off-the-clock time the steward had to spend"],
    docs: ["Steward's written request(s) / log", "Supervisor's response", "TACS records showing when time was granted"],
    remedy: ["Management to cease and desist from unreasonably denying steward time", "Pay the steward for time spent processing the grievance off the clock", "Any other appropriate remedy"]
  },
  {
    id: "holiday", name: "Holiday scheduling (pecking order)",
    refs: ["11.6", "30.2"], q: ["holiday schedule", "pecking order", "Holiday Schedule Posting"],
    issue: "Did management violate Article 11, Section 6 and the Local Memorandum of Understanding when it scheduled carriers to work the [holiday] on [date]? If so, what is the appropriate remedy?",
    facts: ["The LMOU holiday provision (or that the LMOU is silent)", "Who volunteered, who was scheduled, and in what order", "When the holiday schedule was posted (by Tuesday preceding the service week?)", "The grievant's position in the pecking order"],
    docs: ["Posted holiday schedule", "Holiday volunteer sign-up sheet", "LMOU holiday item", "TACS clock rings for holiday week"],
    remedy: ["Pay [grievant] for [x] hours at the appropriate rate", "Management to follow the pecking order in the future", "Any other appropriate remedy"]
  },
  {
    id: "higher-level", name: "Higher level pay not paid",
    refs: ["25"], q: ["higher level", "Higher Level Assignments"],
    issue: "Did management violate Article 25 of the National Agreement when it failed to pay [grievant] at the higher level for work performed as [position] on [dates]? If so, what is the appropriate remedy?",
    facts: ["Position and level of the work performed", "Dates and hours worked in the higher level position", "Who assigned the work"],
    docs: ["TACS records with operation codes", "Schedules / assignment records", "Statements from co-workers"],
    remedy: ["Pay [grievant] the difference between their rate and the higher level rate for all hours worked", "Any other appropriate remedy"]
  },
  {
    id: "leave", name: "Annual leave denied (LMOU)",
    refs: ["10.3", "10.4", "30.2"], q: ["choice vacation period", "annual leave", "incidental leave", "Local Memorandum of Understanding"],
    issue: "Did management violate Article 10 and the Local Memorandum of Understanding when it denied [grievant]'s request for annual leave on [date(s)]? If so, what is the appropriate remedy?",
    facts: ["Date of request and leave dates requested", "Reason for denial (written on PS Form 3971?)", "The LMOU percentage/number of carriers allowed off and how many were off", "Whether others with less seniority/later requests were approved"],
    docs: ["PS Form 3971 (approved/disapproved)", "Leave calendar / leave book", "LMOU leave provisions", "Schedules for the dates requested"],
    remedy: ["Grant the leave or make [grievant] whole for losses caused by the denial", "Management to comply with the LMOU leave provisions", "Any other appropriate remedy"]
  },
  {
    id: "unilateral", name: "Unilateral change / past practice",
    refs: ["5", "19"], q: ["Prohibition on Unilateral Changes", "past practice", "Defining Past Practice"],
    issue: "Did management violate Article 5 of the National Agreement when it unilaterally changed [practice/working condition] on or about [date]? If so, what is the appropriate remedy?",
    facts: ["The practice as it existed, how long, and how consistently", "Who knew of / accepted the practice on management's side", "What changed, when, and who announced it", "Was the union notified beforehand?"],
    docs: ["Statements from carriers about the practice", "Any written notices of the change", "Records showing the prior practice"],
    remedy: ["Restore the status quo", "Make affected employees whole", "Management to cease and desist from unilateral changes", "Any other appropriate remedy"]
  },
  {
    id: "cross-craft", name: "Crossing crafts / work assigned to others",
    refs: ["7.2"], q: ["Limits on Management's Discretion to Make Cross-craft Assignments", "insufficient work", "Remedy For Violations"],
    issue: "Did management violate Article 7, Section 2 of the National Agreement when it assigned letter carrier work to [craft/employee] on [date(s)]? If so, what is the appropriate remedy?",
    facts: ["Work performed, by whom, and their craft", "Dates and hours", "Which carriers were available and qualified to do the work", "Reason management gave"],
    docs: ["TACS records for the employee(s) who performed the work", "Availability (clock rings) of carriers", "Statements of witnesses"],
    remedy: ["Pay the available qualified carrier(s) at the appropriate rate for the hours of work missed", "Management to cease and desist", "Any other appropriate remedy"]
  },
  {
    id: "safety", name: "Safety and health hazard",
    refs: ["14.2"], q: ["unsafe working condition", "Safety And Health", "corrective action"],
    issue: "Did management violate Article 14 of the National Agreement when it failed to correct the unsafe condition reported on [date] at [location]? If so, what is the appropriate remedy?",
    facts: ["The hazard, where, and since when", "Date the employee notified the supervisor", "Corrective action taken (if any) during the tour", "Note: Article 14.2 grievances may be filed at Formal Step A within 14 days of notifying the supervisor"],
    docs: ["Hazard report form submitted", "Photos", "Witness statements", "Safety committee minutes"],
    remedy: ["Correct the hazard immediately", "Any other appropriate remedy"]
  },
  {
    id: "posting", name: "Bidding / posting of assignments",
    refs: ["41.1", "41.2"], q: ["posted for bid", "Successful Bidder", "Method of Posting"],
    issue: "Did management violate Article 41 of the National Agreement and the LMOU when it [failed to post / improperly awarded] the assignment [route/position] on [date]? If so, what is the appropriate remedy?",
    facts: ["The assignment and when it became vacant or was created", "Posting date and period", "Bidders and seniority", "Who was awarded and when"],
    docs: ["Posting notice", "Bid sheets and award notice", "Seniority list", "LMOU posting provisions"],
    remedy: ["Post/award the assignment in accordance with Article 41", "Make the senior bidder whole", "Any other appropriate remedy"]
  },
  {
    id: "blank", name: "Blank grievance",
    refs: [], q: [],
    issue: "Did management violate Article [x] of the National Agreement when it [action] on [date]? If so, what is the appropriate remedy?",
    facts: ["Who, what, when, where, why, how"], docs: ["Relevant records (request under Articles 17 and 31)"],
    remedy: ["Any other appropriate remedy"]
  }
];

export const TIME_LIMITS = [
  { id: "learned", label: "Informal Step A discussion", from: "learned", days: 14, ref: "15.2", note: "within 14 days of when the employee or union first learned (or reasonably should have learned) of the cause" },
  { id: "infA", label: "Appeal to Formal Step A", from: "infA", days: 7, ref: "15.2", note: "within 7 days of the Informal Step A discussion" },
  { id: "forA", label: "Appeal impasse to Step B", from: "forA", days: 7, ref: "15.2", note: "within 7 days of the Formal Step A decision" }
];

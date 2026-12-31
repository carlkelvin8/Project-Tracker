/* Support: what clients report and how fast it is answered and solved, the agreements about that, and who may reach
   production systems, until when. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, moment, choice, flag, number, money, lines, email, phone, project, ref } = K.fields;

  K.PRIORITIES = [["urgent", "Urgent", "bad"], ["high", "High", "warn"], ["normal", "Normal"], ["low", "Low"]];
  /* What each priority means, so that everyone picks the same */
  K.PRIORITY_WORDS = { urgent: "Work has stopped, or data is at risk", high: "An important part does not work", normal: "Something is wrong, but work goes on", low: "A question, or a small thing" };
  K.TICKET_STATES = [["new", "New", "warn"], ["acknowledged", "Acknowledged", "go"], ["reproducing", "Reproducing", "go"], ["troubleshooting", "Troubleshooting", "go"],
    ["escalated", "With a developer", "look"], ["resolved", "Solved, to be checked", "look"], ["verified", "Checked", "good"], ["told", "Client told", "good"], ["closed", "Closed"], ["cancelled", "Closed unsolved"]];
  /* The same, in the words a client reads */
  K.CLIENT_STATES = { new: "Received", acknowledged: "We have it", reproducing: "Being looked into", troubleshooting: "Being looked into", escalated: "Being fixed",
    resolved: "Being checked", verified: "Being checked", told: "Solved", closed: "Closed", cancelled: "Closed" };
  const OPEN = ["new", "acknowledged", "reproducing", "troubleshooting", "escalated"];
  const hours = (label, more) => number(label, { min: 1, max: 10000, ...more });
  const about = () => ({ productId: ref("Product", "products"), projectId: project("Project") });

  K.add({
    tickets: {
      area: "support", one: "ticket", many: "tickets", title: "title", who: ["assigneeId"], also: ["assigneeId", "developerId"], final: ["closed", "cancelled"], tabbed: true, remove: false,
      shares: "Show it to the client on their page", tasks: true,
      fields: {
        title: text("What is wrong", { required: true, max: 160, placeholder: "Like: reminders are not sent" }),
        companyId: ref("Business", "companies"), priority: choice("Priority", K.PRIORITIES, { start: "normal", pills: true }),
        status: choice("State", K.TICKET_STATES, { start: "new", flow: true }),
        assigneeId: person("Handled by", { tell: true, missing: "No one yet" }),
        channel: choice("Came in by", [["phone", "Phone"], ["email", "Email"], ["chat", "Chat"], ["meeting", "Meeting"], ["portal", "Their own page"], ["us", "We noticed it"]], { start: "phone" }),
        ...about(), developerId: person("Developer", { tell: true, missing: "Not needed yet" }), bugId: ref("Bug in Quality", "bugs"), onlyUs: flag("Only for us, not on their page"),
        fromName: text("Who reported it", { max: 120 }), fromEmail: email("Their email"), fromPhone: phone("Their phone"),
        about: long("What they say"),
        reproduced: choice("Seen again by us", [["", "Not tried yet"], ["yes", "Yes"], ["sometimes", "Sometimes"], ["no", "No"]], { start: "" }),
        steps: lines("How to make it happen", { placeholder: "One step on each line" }), found: long("What troubleshooting found"), resolution: long("How it was solved"),
        agreementId: ref("Agreement", "agreements", { set: true }),
        answerBy: moment("Answer by", { set: true }), solveBy: moment("Solve by", { set: true }),
        answeredAt: moment("Answered", { set: true, missing: "Not yet" }), solvedAt: moment("Solved", { set: true, missing: "Not yet" }), toldAt: moment("Client told", { set: true, missing: "Not yet" }), closedAt: moment("Closed", { set: true }),
        score: number("Their rating, 1 to 5", { set: true, min: 1, max: 5, missing: "Not rated" }), scoreWords: long("What they said about it", { set: true }),
      },
      facts: ["companyId", "priority", "status", "assigneeId", "answerBy", "solveBy", "channel", "productId"],
      factsMore: ["projectId", "developerId", "bugId", "agreementId", "answeredAt", "solvedAt", "toldAt", "score"],
      tabs: [["What they say", ["about", "onlyUs"]], ["Who reported it", ["fromName", "fromEmail", "fromPhone"]], ["Solving it", ["reproduced", "steps", "found", "resolution"]], ["Linked", ["projectId", "developerId", "bugId"]]],
      columns: ["title", "companyId", "priority", "status", "assigneeId", "solveBy"], filters: ["status", "priority", "companyId", "assigneeId", "productId"], sort: "-createdAt", search: ["title", "fromName"],
      card: ["companyId", "priority", "assigneeId"], filesName: "Screenshots and files",
      empty: "What clients and we ourselves report. Each ticket keeps the whole story, and says when it has to be answered and solved.",
      actions: {
        acknowledge: { label: "Acknowledge", from: ["new"], to: "acknowledged", main: true },
        reproduce: { label: "Try to reproduce", from: ["acknowledged"], to: "reproducing" },
        troubleshoot: { label: "Start troubleshooting", from: ["acknowledged", "reproducing"], to: "troubleshooting", main: true },
        escalate: {
          label: "Escalate to a developer", from: ["acknowledged", "reproducing", "troubleshooting"], to: "escalated", step: "Escalated", words: "What was tried",
          ask: { developerId: person("Developer", { required: true }), bug: flag("Also report it as a bug in Quality") },
        },
        resolve: { label: "Mark as solved", from: ["acknowledged", "reproducing", "troubleshooting", "escalated"], to: "resolved", main: true, ask: { resolution: long("How it was solved", { required: true }) } },
        verify: { label: "Checked: it works", from: ["resolved"], to: "verified", main: true, another: true, step: "Checked" },
        unsolved: { label: "Still not right", from: ["resolved", "verified", "told"], to: "troubleshooting", words: "What still happens", step: "Sent back" },
        tell: { label: "Tell the client", from: ["verified"], to: "told", main: true, ask: { message: long("What to tell them", { required: true, max: 2000 }) } },
        close: { label: "Close it", from: ["told"], to: "closed", main: true },
        cancel: { label: "Close without solving", from: OPEN, to: "cancelled", words: "Why, like: the same as another ticket" },
        reopen: { label: "Open it again", from: ["closed", "cancelled"], to: "acknowledged", words: "What happened", reopens: true },
      },
    },
    agreements: {
      area: "support", one: "agreement", many: "agreements", title: "title", who: ["ownerId"], also: ["ownerId"], dates: "endOn", final: ["ended"], waits: ["waiting"], tabbed: true,
      sealed: ["waiting", "active", "ended"], sealedWords: "An agreement in force stays as it was approved. Choose Change it first.", removeWhile: ["draft"],
      fields: {
        title: text("Agreement", { required: true, max: 160, placeholder: "Like: maintenance, standard" }), companyId: ref("Business", "companies", { required: true, parent: true }),
        monthly: money("Every month", { required: true }), startOn: date("From", { required: true }), endOn: date("Renews or ends on", { remind: [30, 7, 0], reminds: "Renewal:", missing: "No end date" }),
        renews: choice("At the end", [["ask", "Ask them first"], ["auto", "Goes on by itself"]], { start: "ask" }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["active", "In force", "good"], ["ended", "Ended"]], { start: "draft", flow: true }),
        ownerId: person("Looked after by", { tell: true }), ...about(), included: lines("What is included", { placeholder: "One thing on each line" }),
        urgentHours: hours("Urgent: answer within, hours", { missing: "As usual" }), highHours: hours("High: answer within, hours", { missing: "As usual" }),
        normalHours: hours("Normal: answer within, hours", { missing: "As usual" }), lowHours: hours("Low: answer within, hours", { missing: "As usual" }),
        about: long("Notes"),
      },
      facts: ["companyId", "monthly", "startOn", "endOn", "renews", "status", "ownerId", "productId"],
      tabs: [["What is included", ["included"]], ["Response times", ["urgentHours", "highHours", "normalHours", "lowHours"]], ["More", ["projectId", "about"]]],
      columns: ["title", "companyId", "monthly", "endOn", "status", "ownerId"], filters: ["status", "companyId", "ownerId"], sort: "endOn", search: ["title"],
      parts: [["tickets", "agreementId", "-createdAt"]],
      empty: "What each client pays every month, what that includes, how fast they are answered, and when it renews. The signed paper goes with it as a file.",
      actions: {
        ...K.approval("active", ["draft"], { approve: "Approve", done: "Approved" }),
        renew: { label: "Renew", from: ["active"], level: 3, step: "Renewed", ask: { endOn: date("Next renewal date", { required: true }) } },
        end: { label: "End it", from: ["active"], to: "ended", level: 3, step: "Ended", words: "Why it ends" },
      },
    },
    grants: {
      area: "access", home: "support", one: "access to production", many: "access to production", title: "title", own: "personId", who: ["personId"], also: ["personId"], dates: "expiresOn", final: ["refused", "ended"], showFinal: true,
      waits: ["asked"], remove: false, sealed: ["approved", "refused", "ended"], sealedWords: "Approved access does not change. Ask again for something else.",
      fields: {
        title: text("System or database", { required: true, max: 160, placeholder: "Like: booking database, production" }), personId: person("Who", { missing: "You" }),
        level: choice("May", [["read", "Only read"], ["write", "Change data", "warn"], ["admin", "Administer", "bad"]], { start: "read", pills: true }),
        expiresOn: date("Until", { required: true, remind: [1, 0], reminds: "Access ends:" }), ticketId: ref("For ticket", "tickets"), projectId: project("Project"),
        status: choice("State", [["asked", "Asked for", "warn"], ["approved", "Approved", "good"], ["refused", "Refused", "bad"], ["ended", "Ended"]], { start: "asked", flow: true }),
        approvedBy: person("Approved by", { set: true, missing: "Not yet", sample: null }), endedOn: date("Ended on", { set: true, missing: "Not yet" }), endedBy: person("Ended by", { set: true, missing: "" }),
        reason: long("Why it is needed", { required: true }),
      },
      facts: ["personId", "level", "expiresOn", "status", "ticketId", "projectId", "approvedBy", "endedOn"], factsMore: ["endedBy"], tabs: [["Why it is needed", ["reason"]]],
      columns: ["title", "personId", "level", "expiresOn", "status"], filters: ["status", "personId", "level"], sort: "expiresOn", search: ["title"],
      empty: "Who may reach which system, what for and until when. The tracker keeps the record; give and take away the access in the system itself.",
      actions: {
        approve: { label: "Approve", from: ["asked"], to: "approved", level: 3, another: true, step: "Approved", main: true },
        refuse: { label: "Refuse", from: ["asked"], to: "refused", level: 3, words: "Why not", tell: true },
        withdraw: { label: "Withdraw it", from: ["asked"], to: "ended", tell: true },
        end: { label: "Access taken away", from: ["approved"], to: "ended", main: true, step: "Ended", confirm: "Choose this once it is removed in the system itself." },
      },
    },
  }, {
    answerUrgent: hours("Urgent tickets: answer within, hours", { area: "support", start: 1 }), answerHigh: hours("High tickets: answer within, hours", { area: "support", start: 4 }),
    answerNormal: hours("Normal tickets: answer within, hours", { area: "support", start: 8 }), answerLow: hours("Low tickets: answer within, hours", { area: "support", start: 24 }),
    solveUrgent: hours("Urgent tickets: solve within, hours", { area: "support", start: 8 }), solveHigh: hours("High tickets: solve within, hours", { area: "support", start: 24 }),
    solveNormal: hours("Normal tickets: solve within, hours", { area: "support", start: 72 }), solveLow: hours("Low tickets: solve within, hours", { area: "support", start: 168 }),
    grantDays: number("Access to production: at most this many days at a time", { area: "access", start: 30, min: 1, max: 365 }),
  });
})(this);

/* What the company tells its people, when it meets, and what else is on its calendar. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, people, date, moment, choice, flag, link, lines, number, ref } = K.fields;
  const now = () => new Date().toISOString();
  const memo = (row) => row.kind === "memo";
  const EVERY = [["week", "Every week"], ["two", "Every two weeks"], ["month", "Every month"], ["quarter", "Every quarter"]];
  const lasting = (minutes) => (minutes % 60 ? `${minutes} minutes` : minutes === 60 ? "1 hour" : `${minutes / 60} hours`);
  /* What a meeting and a series of them have in common */
  const common = () => ({
    kind: choice("Kind", [["weekly", "Weekly meeting"], ["monthly", "Monthly meeting"], ["planning", "Strategic planning"], ["project", "About a project"], ["client", "With a client"], ["other", "Other"]], { start: "weekly" }),
    lasts: number("Minutes", { required: true, start: 60, min: 5, max: 1440, show: lasting }), how: choice("How", [["online", "Online"], ["face", "Face to face"], ["both", "Both"]], { start: "online" }),
    link: link("Link to join", { wide: "full", placeholder: "https://", when: (row) => row.how !== "face" }), place: text("Place", { max: 300, wide: "full", when: (row) => row.how !== "online" }),
    leadId: person("Who leads it", { tell: "invited" }), notesId: person("Who takes notes", { tell: "invited" }), people: people("Who comes", { tell: "invited" }),
    closed: flag("Who can see it", { yes: "Only those in it", no: "Everyone", wide: "full" }), agenda: lines("What it is about", { placeholder: "One thing on each line" }),
  });
  const WHERE = ["how", "link", "place", "closed"];
  const sees = (me, row) => !row.closed || me.role === "admin" || [row.leadId, row.notesId, row.createdBy, ...row.people].includes(me.id);

  K.add({
    news: {
      area: "company", home: "office", one: "announcement", many: "announcements", title: "title", sees: (me, row) => ["published", "withdrawn"].includes(row.status) || row.createdBy === me.id || K.level(me, "company") >= 2, final: ["withdrawn"], showFinal: true, waits: ["waiting"], sealed: ["waiting", "published", "withdrawn"], removeWhile: ["draft"],
      sealedWords: "What people were told does not change any more. Withdraw it, then write a new one.", keepWords: "What people were told is kept. Withdraw it when it does not hold any more.",
      fields: {
        title: text("Headline", { required: true, max: 160, placeholder: "What is it about?" }), kind: choice("Kind", [["news", "Announcement"], ["memo", "Memorandum", "look"]], { start: "news" }), number: text("Number", { set: true }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["published", "Published", "good"], ["withdrawn", "Withdrawn", "bad"]], { start: "draft", flow: true }),
        departmentId: ref("For", "departments", { missing: "Everyone", placeholder: "Everyone" }), confirm: flag("Everyone confirms that they read it"), untilOn: date("On the first page until"),
        body: long("Text", { required: true, placeholder: "What changes, for whom, from when, and what they should do" }), publishedAt: moment("Published", { set: true }), publishedBy: person("By", { set: true }),
      },
      facts: ["kind", "departmentId", "confirm", "untilOn"], factsMore: ["number", "status"], tabs: [["Text", ["body"]]], columns: ["title", "kind", "number", "status", "publishedAt", "publishedBy"],
      filters: ["kind", "status"], sort: "-publishedAt", search: ["title", "body", "number"], quick: false, empty: "What everyone should know, in one place, with who has read it.",
      actions: {
        publish: { label: "Publish", from: ["draft"], to: "published", main: true, when: (row) => !memo(row), confirm: "Everyone it is for is told now. It cannot be changed after this, only withdrawn." },
        ask: { label: "Ask for approval", from: ["draft"], to: "waiting", main: true, when: memo, note: "What the approver should know" },
        take: { label: "Take it back", from: ["waiting"], to: "draft" },
        approve: { label: "Approve and publish", from: ["draft", "waiting"], to: "published", level: 3, step: "Approved", main: true, when: memo, confirm: "It gets its number, and everyone it is for is told now. It cannot be changed after this, only withdrawn." },
        back: { label: "Send back", from: ["waiting"], to: "draft", level: 3, step: "Sent back", words: "What should change" },
        withdraw: { label: "Withdraw it", from: ["published"], to: "withdrawn", when: (row) => !memo(row), words: "Why it does not hold any more" },
        revoke: { label: "Withdraw it", from: ["published"], to: "withdrawn", level: 3, step: "Withdrawn", when: memo, words: "Why it does not hold any more" },
      },
    },
    series: {
      area: "company", home: "office", one: "regular meeting", many: "regular meetings", title: "title", sees, final: ["ended"], told: ["people", "leadId", "notesId"], quick: false, sealed: ["ended"],
      fields: {
        title: text("Name", { required: true, max: 120, placeholder: "Name the meeting" }), ...common(), every: choice("It comes back", EVERY, { start: "week" }),
        firstAt: moment("The first one", { required: true }), untilOn: date("The last one by"), status: choice("State", [["active", "Goes on", "good"], ["ended", "Ended"]], { start: "active", flow: true }),
      },
      facts: ["kind", "every", "firstAt", "lasts", "leadId", "notesId", "people"], factsMore: ["how", "link", "place", "untilOn", "status"], tabs: [["What it is about", ["agenda"]], ["How and where", WHERE], ["Until when", ["untilOn"]]],
      columns: ["title", "every", "firstAt", "how", "leadId", "status"], filters: ["status", "kind"], sort: "title", parts: [["meetings", "seriesId", "startAt"]], about: "The meetings of the next weeks are put on the calendar by themselves. Each can be moved or cancelled on its own.",
      empty: "Weekly, monthly and quarterly meetings, planned once.",
      actions: {
        end: { label: "End it", from: ["active"], to: "ended", tell: true, confirm: "Meetings that are still to come are taken off the calendar. Those that took place stay." },
        resume: { label: "Start it again", from: ["ended"], to: "active", tell: true, main: true },
      },
    },
    meetings: {
      area: "company", home: "office", one: "meeting", many: "meetings", title: "title", sees, own: "leadId", also: ["notesId"], told: ["people", "notesId"], dates: "startAt", final: ["done", "cancelled"], sealed: ["done", "cancelled"], quick: false,
      sealedWords: "The minutes were shared, so they do not change by themselves. Choose Change the minutes first.",
      fields: {
        title: text("Name", { required: true, max: 160, placeholder: "Name the meeting" }), ...common(), startAt: moment("Starts", { required: true, remind: [1], reminds: "Starts", remindWho: ["people"], late: "No minutes yet" }),
        status: choice("State", [["planned", "Planned", "go"], ["done", "Minutes shared", "good"], ["cancelled", "Cancelled", "bad"]], { start: "planned", flow: true }), seriesId: ref("Belongs to", "series", { set: true, parent: true }), seriesDay: date("Planned for", { set: true, hide: true }),
        /* Written on its page, not in the form */
        notes: long("Minutes", { hidden: () => true, placeholder: "What was said, in short. What was decided goes under Decisions, and what someone has to do becomes a task." }),
        decisions: lines("Decisions", { hidden: () => true, placeholder: "One decision on each line" }),
      },
      facts: ["kind", "startAt", "lasts", "leadId", "notesId", "people"], factsMore: ["how", "link", "place", "status"], tabs: [["What it is about", ["agenda"]], ["How and where", WHERE], ["Minutes", ["notes"]], ["Decisions", ["decisions"]]],
      columns: ["title", "kind", "startAt", "how", "leadId", "status"], partColumns: ["title", "startAt", "leadId", "status"], filters: ["status", "kind", "leadId", "people"], sort: "startAt", search: ["title", "notes"], tasks: true, tasksName: "What has to be done",
      calendar: { on: "startAt", name: "Meetings", tone: "go" }, start: (app) => ({ kind: "other", leadId: app.me.id, people: [app.me.id] }), empty: "Meetings with an agenda, who came, the minutes, and what has to be done.",
      actions: {
        share: { label: "Share the minutes", from: ["planned"], to: "done", main: true, tell: true, when: (row) => row.startAt < now(), confirm: "Everyone in it is told. After this, the minutes do not change by themselves." },
        change: { label: "Change the minutes", from: ["done"], to: "planned", done: "Can be changed again" },
        cancel: { label: "Cancel it", from: ["planned"], to: "cancelled", tell: true, words: "Why it does not take place" },
        again: { label: "Plan it again", from: ["cancelled"], to: "planned", tell: true, ask: { startAt: moment("Starts", { required: true }) } },
      },
    },
    events: {
      area: "company", home: "office", one: "date", many: "dates", title: "title", own: "personId", quick: false,
      fields: {
        title: text("What it is", { required: true, max: 160, placeholder: "Like New Year's Day" }), kind: choice("Kind", [["event", "Event", "look"], ["holiday", "Holiday", "good"], ["deadline", "Deadline", "bad"], ["away", "Someone is away", "warn"]], { start: "event", hidden: (me) => K.level(me, "company") < 2 }),
        startOn: date("From", { required: true }), endOn: date("Until, if it is longer"), personId: person("Who is away", { when: (row) => row.kind === "away", hidden: (me) => K.level(me, "company") < 2 }), about: long("More about it"),
      },
      facts: ["kind", "startOn", "endOn", "personId"], tabs: [["More about it", ["about"]]], columns: ["title", "kind", "startOn", "endOn", "personId"], filters: ["kind", "personId"], sort: "-startOn",
      calendar: { on: "startOn", until: "endOn", who: "personId", name: "Holidays, events and who is away", tone: (row) => ({ holiday: "good", away: "warn", deadline: "bad" })[row.what] ?? "look", what: "kind" },
      start: (app) => (K.level(app.me, "company") < 2 ? { kind: "away", title: "Away", personId: app.me.id } : {}), empty: "Holidays, events, deadlines, and when someone is away.",
    },
  });
  K.EVERY = EVERY;
})(this);

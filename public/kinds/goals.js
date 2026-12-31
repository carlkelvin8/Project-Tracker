/* Goals: what the company wants to reach in a year or a quarter, who answers for it, and how far it is. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, number, flag, choice, ref } = K.fields;

  /* What the tracker can count by itself, as [label, unit, area, how it goes]. A "flow" adds up over the time, and is measured
     against how much of the time is gone. A "level" is where something stands now. How each is counted is in desk/goals.js. */
  K.GAUGES = {
    won: ["Deals won", "number", "sales", "flow"], wonValue: ["First-year value of deals won", "money", "sales", "flow"],
    prospects: ["New prospects", "number", "sales", "flow"], leads: ["Qualified leads", "number", "sales", "flow"],
    inquiries: ["Inquiries received", "number", "sales", "flow"], meetings: ["Client meetings and demonstrations", "number", "sales", "flow"],
    conversion: ["Closed deals that were won", "percent", "sales", "level"],
    clients: ["Active clients", "number", "sales", "level"], kept: ["Clients who stayed", "percent", "sales", "level"],
    posts: ["Posts published", "number", "marketing", "flow"], reach: ["People reached", "number", "marketing", "flow"],
    engaged: ["Reactions, comments and shares", "number", "marketing", "flow"],
    emails: ["Emails sent", "number", "email", "flow"], replies: ["Replies to emails", "number", "email", "flow"],
    tasks: ["Tasks finished", "number", "delivery", "flow"], onTime: ["Tasks finished on time", "percent", "delivery", "level"],
    milestones: ["Product milestones reached", "number", "products", "flow"], delivered: ["Deliverables clients accepted", "number", "delivery", "flow"],
    releases: ["Releases to production", "number", "quality", "flow"],
    satisfaction: ["Clients' rating of support, 1 to 5", "number", "support", "level"], inTime: ["Tickets solved in time", "percent", "support", "level"],
    revenue: ["Revenue collected", "money", "finance", "flow"], spending: ["Money spent", "money", "finance", "flow"], profit: ["Net profit", "money", "finance", "flow"],
    mrr: ["Monthly recurring revenue", "money", "finance", "level"], cash: ["Cash and reserves", "money", "finance", "level"], receivable: ["Owed by clients", "money", "finance", "level"],
  };
  const CATEGORIES = [["revenue", "Revenue"], ["clients", "Getting clients"], ["marketing", "Marketing"], ["product", "Products"], ["retention", "Keeping clients"], ["efficiency", "How we work"]];
  K.GOAL_UNITS = [["number", "A number"], ["money", "Pesos"], ["percent", "Percent"]];
  /* How a goal is going, in words: the state, and its color */
  K.GOAL_STATES = {
    reached: ["Reached", "good"], ontrack: ["On track", "good"], atrisk: ["A bit behind", "warn"], behind: ["Behind", "bad"], going: ["On the way", "plain"],
    nodata: ["No numbers yet", "plain"], later: ["Not started", "plain"], overdue: ["Past the deadline", "bad"], met: ["Met", "good"], missed: ["Missed", "bad"], dropped: ["Dropped", "plain"],
  };
  /* A figure is { n, unit }. The unit is the goal's, so that the same number reads right everywhere. */
  function cleanFigure(value) {
    const n = typeof value === "number" ? value : value?.n;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 1e14) throw new Error("That is not a number, like 12 or 250,000.");
    return { n: Math.round(n * 100) / 100, unit: K.GOAL_UNITS.some(([u]) => u === value?.unit) ? value.unit : "number" };
  }
  K.figureWords = (value) => (value?.n === undefined ? "" : value.unit === "money" ? K.peso(value.n) : `${value.n.toLocaleString("en")}${value.unit === "percent" ? "%" : ""}`);
  const figure = (label, more) => ({ type: "custom", label, editor: "figure", sample: { n: 10, unit: "number" }, clean: cleanFigure, words: K.figureWords, show: (value) => K.figureWords(value), ...more });
  const theirs = (me, row) => K.level(me, "goals") >= 2 || K.level(me, "finance") >= 1 || [row.ownerId, row.goalOwnerId].includes(me.id);

  K.add({
    goals: {
      area: "goals", one: "goal", many: "goals", title: "title", who: ["ownerId"], dates: "due", final: ["met", "missed", "dropped"],
      sees: (me, row) => !row.money || theirs(me, row),
      fields: {
        title: text("Goal", { required: true, max: 160, wide: "full", placeholder: "Like: win 10 dental clinics" }),
        status: choice("State", [["open", "Open"], ["met", "Met", "good"], ["missed", "Missed", "bad"], ["dropped", "Dropped"]], { start: "open", flow: true }),
        category: choice("About", CATEGORIES, { start: "clients" }),
        year: number("Year", { required: true, min: 2026, max: 2100, show: String, sample: 2027 }),
        quarter: choice("Time frame", [["", "The whole year"], ["1", "First quarter"], ["2", "Second quarter"], ["3", "Third quarter"], ["4", "Fourth quarter"]], { start: "", missing: "The whole year" }),
        due: date("Deadline", { remind: [14, 0], missing: "End of its time" }),
        ownerId: person("Who answers for it", { tell: true, missing: "No one yet" }),
        measure: choice("Counted from", [["", "What is typed in"], ...Object.entries(K.GAUGES).map(([key, [label]]) => [key, label])], { start: "", missing: "What is typed in" }),
        unit: choice("Counted in", K.GOAL_UNITS, { start: "number", when: (now) => !now.measure }),
        target: figure("Target", { required: true }),
        startValue: figure("Starting from", { placeholder: "0, or where it stands when lower is better" }),
        departmentId: ref("Department", "departments"),
        about: long("What counts, and why"),
        money: flag("Counted in pesos", { set: true, hide: true }),
      },
      facts: ["status", "category", "year", "quarter", "due", "ownerId", "measure", "unit", "target"],
      tabs: [["What counts, and why", ["about"]], ["More", ["startValue", "departmentId"]]],
      columns: ["title", "status", "year", "quarter", "ownerId", "due"], filters: ["quarter", "category", "status", "ownerId"], sort: "due", search: ["title"],
      start: (app) => ({ year: Number(K.today().slice(0, 4)) + (K.today().slice(5) >= "12-01" ? 1 : 0), ownerId: app.me.id }),
      tasks: true, tasksName: "What has to be done for it", empty: "What the company wants to reach, who answers for it, and by when.", partsElsewhere: ["checkins"], parts: [["checkins", "goalId", "-day"]],
      actions: {
        met: { label: "Mark as met", from: ["open"], to: "met", step: "Met", done: "Met" },
        missed: { label: "Close as missed", from: ["open"], to: "missed", step: "Missed", words: "What happened" },
        drop: { label: "Drop it", from: ["open"], to: "dropped", step: "Dropped", words: "Why it is dropped" },
        reopen: { label: "Open it again", from: ["met", "missed", "dropped"], to: "open", reopens: true },
      },
    },
    checkins: {
      area: "goals", one: "note", many: "notes", title: "title", own: "ownerId", dates: "day",
      sees: (me, row) => !row.money || theirs(me, row),
      fields: {
        title: text("Note", { set: true }), goalId: ref("Goal", "goals", { required: true, parent: true }), day: date("Day", { required: true }),
        value: figure("Where it stands now"), note: long("What happened"), ownerId: person("By", { set: true }),
        goalOwnerId: person("Whose goal", { set: true, hide: true }), money: flag("Counted in pesos", { set: true, hide: true }),
      },
      facts: ["goalId", "day", "value", "ownerId"], tabs: [["What happened", ["note"]]], columns: ["day", "value", "note", "ownerId"], sort: "-day", search: ["title"],
      start: () => ({ day: K.today() }), files: false,
    },
  });
})(this);

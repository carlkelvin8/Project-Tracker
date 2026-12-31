/* Reports: what someone, or a whole department, did in a day or a week, what is in the way, and what comes next. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, person, people, date, moment, choice, flag, lines, ref } = K.fields;

  /* What the tracker counts for a report by itself, with its name and what it is counted in. How is under `measures` in desk/. */
  K.MEASURES = {
    tasks: ["Tasks finished", "count"], minutes: ["Time tracked", "time"], talks: ["Talks with clients", "count"], won: ["Deals won", "count"], posts: ["Posts", "count"],
  };
  const isNumber = (value) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e12;
  /* [{ name, value, goal }]. One without a goal has null there. */
  function cleanNumbers(value) {
    if (!Array.isArray(value) || value.length > 30) throw new Error("A report can have at most 30 numbers.");
    const names = new Set();
    return value.map((n) => {
      const name = typeof n?.name === "string" ? n.name.trim().slice(0, 80) : "";
      if (!name) throw new Error("Say what each number is.");
      if (names.has(name.toLowerCase())) throw new Error(`"${name}" is there twice.`);
      names.add(name.toLowerCase());
      if (!isNumber(n.value) || !(n.goal === null || n.goal === undefined || isNumber(n.goal))) throw new Error(`"${name}" needs a number, like 12.`);
      return { name, value: n.value, goal: n.goal ?? null };
    });
  }
  const numberWords = (list) => list.map((n) => `${n.name}: ${n.value.toLocaleString("en")}${n.goal === null ? "" : ` of ${n.goal.toLocaleString("en")}`}`).join(", ");
  const box = (label, placeholder) => lines(label, { placeholder });

  K.add({
    reports: {
      area: "reports", one: "report", many: "reports", title: "title", own: "ownerId", led: "departmentId", personal: true, picked: true, queue: "look", dates: "day",
      waits: ["waiting"], sealed: ["waiting", "approved"], sealedWords: "A report that was sent does not change by itself. Take it back first, or ask whoever approves it to send it back.",
      removeWhile: ["draft", "back"], keepWords: "A report that was sent is kept.",
      sees: (me, row) => row.status !== "draft" || row.ownerId === me.id,
      fields: {
        title: text("Report", { set: true }), every: choice("Kind", [["day", "Daily"], ["week", "Weekly", "look"]], { start: "day", set: true }), day: date("Day", { set: true }),
        ownerId: person("From", { set: true }), departmentId: ref("Department", "departments", { set: true }), whole: flag("About all of the department", { set: true }),
        status: choice("State", [["draft", "Not sent yet"], ["waiting", "To be looked at", "warn"], ["back", "Sent back", "bad"], ["approved", "Approved", "good"]], { start: "draft", flow: true }),
        sentAt: moment("Sent", { set: true }),
        done: box("Completed", "What is finished, one thing on each line"), doing: box("In progress", "What you are working on"), todo: box("Pending", "What has not started yet"),
        wins: box("Accomplishments", "What went well, or what you are proud of"), issues: box("Issues and blockers", "What is in the way, and who can help"), next: box("Upcoming priorities", "What comes first after this"),
        numbers: { type: "custom", label: "Numbers", start: [], sample: [{ name: "Calls", value: 12, goal: 20 }], clean: cleanNumbers, words: numberWords, hide: true },
        counted: { type: "custom", label: "Counted by the tracker", start: {}, sample: { tasks: 3, minutes: 150 }, set: true, clean: (value) => value, words: (value) => Object.entries(value).map(([key, n]) => `${K.MEASURES[key]?.[0] ?? key}: ${n}`).join(", "), hide: true },
      },
      factsMore: ["ownerId", "every", "departmentId", "status", "sentAt"], columns: ["title", "every", "departmentId", "status", "sentAt"], filters: ["ownerId", "departmentId", "every", "status"], sort: "-day", search: ["title"],
      tasks: true, tasksName: "What has to be done about it", filesName: "Files", empty: "What everyone did, what is in the way, and what comes next.",
      actions: {
        send: { label: "Send it", from: ["draft", "back"], to: "waiting", done: "Sent", hide: true },
        take: { label: "Take it back", from: ["waiting"], to: "draft", done: "Taken back" },
        approve: { label: "Approve", from: ["waiting"], to: "approved", level: 3, step: "Approved", another: true, hush: true, main: true },
        back: { label: "Send back", from: ["waiting", "approved"], to: "back", level: 3, step: "Sent back", words: "What should change", reopens: true },
      },
    },
  }, {
    reportsEvery: choice("Reports are expected", [["both", "Every working day, and every week"], ["day", "Every working day"], ["week", "Every week"], ["none", "Only when someone wants to write one"]], { area: "reports", start: "both", wide: "full", about: "From everyone with a position, starting on the first day of operations. Not on weekends and holidays, or while someone is away." }),
    reportsNot: people("Who does not have to write any", { area: "reports", start: [], about: "They still can." }),
    reportsAt: choice("Remind whoever has not sent theirs", [["12", "At noon"], ["15", "At 3 PM"], ["16", "At 4 PM"], ["17", "At 5 PM"], ["18", "At 6 PM"], ["", "Only the next morning"]], { area: "reports", start: "16", about: "On the day itself, if anyone has the tracker open then." }),
  });
  K.REPORT = ["done", "doing", "todo", "wins", "issues", "next"];
})(this);

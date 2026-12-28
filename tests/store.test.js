const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../public/store.js");

const base = () =>
  S.parse(
    JSON.stringify({
      projects: [{ id: "p", name: "Site" }, { id: "q", name: "App" }],
      tasks: [
        { id: "a", projectId: "p", title: "A", due: "2026-03-01" },
        { id: "b", projectId: "p", title: "B", status: "done", due: "2026-02-01" },
        { id: "c", projectId: "q", title: "C", owner: "Ana", due: "2026-02-27", priority: "high" },
      ],
    }),
  );
const ids = (tasks) => tasks.map((t) => t.id).join("");

test("parse rejects other files and drops broken rows", () => {
  assert.throws(() => S.parse("{}"));
  assert.throws(() => S.parse("nope"));
  const s = S.parse(
    JSON.stringify({
      projects: [{ id: "p", name: "Site" }, { id: "x", name: " " }, null],
      tasks: [
        { id: "a", projectId: "p", title: "A", status: "bogus", due: "2026-02-31" },
        { id: "b", projectId: "gone", title: "B" },
      ],
    }),
  );
  assert.equal(s.projects.length, 1);
  assert.equal(ids(s.tasks), "a");
  assert.equal(s.tasks[0].status, "todo");
  assert.equal(s.tasks[0].due, "");
});

test("saving adds, then replaces in place", () => {
  let s = S.saveTask(base(), { projectId: "p", title: " New " });
  assert.equal(s.tasks.length, 4);
  assert.equal(s.tasks[3].title, "New");
  s = S.saveTask(s, { ...s.tasks[0], title: "A2" });
  assert.equal(s.tasks.length, 4);
  assert.equal(s.tasks[0].title, "A2");
});

test("removing a project removes its tasks", () => {
  assert.equal(ids(S.removeProject(base(), "p").tasks), "c");
});

test("moveTask changes the column and the order", () => {
  const s = S.moveTask(base(), "c", "todo", "a");
  assert.equal(ids(s.tasks), "cab");
  assert.equal(s.tasks[0].status, "todo");
  assert.equal(ids(S.moveTask(base(), "a", "done").tasks), "bca");
  const same = base();
  assert.equal(S.moveTask(same, "a", "todo", "a"), same);
});

test("due dates: late, soon and done", () => {
  const s = base();
  assert.equal(ids(S.dueSoon(s.tasks, "2026-02-28", 7)), "ca");
  assert.equal(S.isOverdue(s.tasks[0], "2026-03-01"), false);
  assert.equal(S.isOverdue(s.tasks[0], "2026-03-02"), true);
  assert.equal(S.isOverdue(s.tasks[1], "2026-03-02"), false);
  assert.equal(S.addDays("2026-02-28", 1), "2026-03-01");
});

test("progress and filters", () => {
  const s = base();
  assert.deepEqual(S.progress(s.tasks), { done: 1, total: 3, percent: 33 });
  assert.equal(S.progress([]).percent, 0);
  assert.equal(ids(S.filterTasks(s, { query: "ana" })), "c");
  assert.equal(ids(S.filterTasks(s, { query: "site", status: "open" })), "a");
  assert.equal(ids(S.filterTasks(s, { priority: "high" })), "c");
});

test("repeating tasks add the next one, once", () => {
  let s = S.saveTask(base(), { id: "r", projectId: "p", title: "Report", due: "2026-03-02", repeat: "weekly", checklist: [{ text: "x", done: true }] });
  s = S.moveTask(s, "r", "done", undefined, "2026-03-20");
  assert.equal(s.tasks.length, 5);
  const next = s.tasks[4];
  assert.equal(next.due, "2026-03-23");
  assert.equal(next.status, "todo");
  assert.equal(next.checklist[0].done, false);
  s = S.moveTask(S.moveTask(s, "r", "todo"), "r", "done");
  assert.equal(s.tasks.length, 5);
});

test("a monthly repeat on the 31st keeps the 31st", () => {
  let s = S.saveTask(base(), { id: "r", projectId: "p", title: "Bill", due: "2026-12-31", repeat: "monthly" });
  const dues = [];
  for (let i = 0; i < 3; i++) {
    const open = s.tasks.find((t) => t.title === "Bill" && t.status === "todo");
    s = S.moveTask(s, open.id, "done", undefined, open.due);
    dues.push(s.tasks.at(-1).due);
  }
  assert.deepEqual(dues, ["2027-01-31", "2027-02-28", "2027-03-31"]);
});

test("links must be web links; old files without the new fields still load", () => {
  const s = S.saveTask(base(), { projectId: "p", title: "L", links: ["javascript:alert(1)", "https://a.test/x"] });
  assert.deepEqual(s.tasks.at(-1).links, ["https://a.test/x"]);
  assert.deepEqual(base().tasks[0].checklist, []);
});

test("owners: spelling, filter and workload", () => {
  const s = S.saveTask(base(), { projectId: "p", title: "D", owner: "ana" });
  assert.deepEqual(S.owners(s), ["Ana"]);
  assert.equal(S.filterTasks(s, { owner: "is:Ana" }).length, 2);
  assert.equal(ids(S.filterTasks(s, { owner: "none" })), "ba");
  assert.deepEqual(S.workload(s.tasks, "2026-02-28")[0], { owner: "Ana", open: 2, late: 1 });
});

test("starting from a template or another project", () => {
  let s = S.startFrom(base(), "q", "template:website");
  assert.equal(s.tasks.length, 9);
  s = S.startFrom(base(), "q", "project:p");
  assert.deepEqual(s.tasks.slice(3).map((t) => [t.title, t.status, t.due]), [["A", "todo", ""], ["B", "todo", ""]]);
  assert.equal(S.startFrom(base(), "q", "").tasks.length, 3);
});

test("a month page is whole weeks", () => {
  const days = S.monthDays("2026-12");
  assert.equal(days[0], "2026-11-29");
  assert.equal(days.length, 35);
  assert.equal(S.monthDays("2026-02").length, 28);
});

test("the log records changes and comments, and survives a backup", () => {
  let s = S.saveTask(base(), { id: "n", projectId: "p", title: "N", comment: " Hello " });
  s = S.moveTask(s, "n", "doing");
  s = S.moveTask(s, "n", "doing", "a");
  s = S.saveTask(s, { ...s.tasks.find((t) => t.id === "n"), projectId: "q" });
  const log = S.parse(JSON.stringify(s)).tasks.find((t) => t.id === "n").log;
  assert.deepEqual(log.map((e) => e.comment || [e.field, e.from, e.to].join()), [
    "created,,", "Hello", "status,todo,doing", "projectId,Site,App",
  ]);
});

test("the next repeat and copied tasks start with a clean log", () => {
  let s = S.saveTask(base(), { id: "r", projectId: "p", title: "R", repeat: "daily", comment: "old" });
  s = S.moveTask(s, "r", "done");
  assert.deepEqual(s.tasks.at(-1).log.map((e) => e.field), ["created"]);
  s = S.startFrom(s, "q", "project:p");
  assert.deepEqual(s.tasks.at(-1).log.map((e) => e.field), ["created"]);
});

test("a broken log entry is dropped", () => {
  const s = S.saveTask(base(), { projectId: "p", title: "X", log: [null, { at: "nope", comment: "x" }, { at: "2026-01-01T00:00:00Z", field: "bogus" }] });
  assert.equal(s.tasks.at(-1).log.length, 1);
});

test("my tasks: only mine and open, grouped by date, most important first", () => {
  const task = (id, due, more) => ({ id, projectId: "p", title: id, owner: "ana", due, ...more });
  const s = S.parse(JSON.stringify({ projects: [{ id: "p", name: "P" }], tasks: [
    task("none", ""), task("later", "2026-03-09"), task("low", "2026-03-01", { priority: "low" }), task("high", "2026-03-01", { priority: "high" }),
    task("late", "2026-02-27"), task("week", "2026-03-08"), task("done", "2026-02-01", { status: "done" }), task("bens", "2026-03-01", { owner: "Ben" }),
  ] }));
  assert.deepEqual(S.tasksFor(s.tasks, "Ana", "2026-03-01").map((g) => [g.label, ...g.tasks.map((t) => t.id)]), [
    ["Overdue", "late"], ["Today", "high", "low"], ["Next 7 days", "week"], ["Later", "later"], ["No date", "none"],
  ]);
});

test("mentions: whole names, the longest one that fits, and no email addresses", () => {
  const find = (comment) => S.mentions(comment, ["Ana", "Ana Cruz", "José (PM)"]).map((m) => m.name);
  assert.deepEqual(find("@ana cruz and @Ana, see this"), ["Ana Cruz", "Ana"]);
  assert.deepEqual(find("(@José (PM)) ok"), ["José (PM)"]);
  assert.deepEqual(find("me@ana.test @Anabel @ Ana"), []);
  assert.deepEqual(S.mentions("@", []), []);
});

test("timeline: bars in days from a Sunday, late and dateless tasks included", () => {
  const task = (id, start, due, more) => ({ id, projectId: "p", title: id, start, due, ...more });
  const s = S.parse(JSON.stringify({ projects: [{ id: "p", name: "P", due: "2026-03-20" }, { id: "q", name: "Q" }], tasks: [
    task("none", "", ""), task("both", "2026-03-10", "2026-03-12"), task("due", "", "2026-03-11"), task("open", "2026-03-09", ""),
    task("typo", "", "9999-01-01", { status: "done" }),
  ] }));
  const line = S.timeline(s, "2026-03-11", { finished: false });
  assert.deepEqual([line.from, line.days, line.today], ["2026-03-01", 63, 10]); /* A Sunday */
  assert.deepEqual(line.groups[0].rows.map((r) => [r.task.id, r.at, r.length]), [["open", 8, 3], ["both", 9, 3], ["due", 10, 1], ["none", undefined, undefined]]);
  assert.deepEqual([line.groups[0].due, line.groups[1].rows], [19, []]);
  const wide = S.timeline(s, "2026-03-11");
  assert.ok(wide.days < 1200, "a mistyped year does not draw thousands of years");
  assert.equal(S.timeline(s, "2026-03-11", { projectId: "q" }).groups.length, 1);
});

test("rescheduling moves a task or one of its ends, and never past the other", () => {
  const t = { start: "2026-03-10", due: "2026-03-12", status: "todo" };
  const dates = (task, ...how) => [S.reschedule(task, ...how, "2026-03-11")].map((r) => [r.start, r.due])[0];
  assert.deepEqual(dates(t, "move", 20), ["2026-03-30", "2026-04-01"]);
  assert.deepEqual(dates(t, "start", 9), ["2026-03-12", "2026-03-12"]);
  assert.deepEqual(dates(t, "due", -9), ["2026-03-10", "2026-03-10"]);
  assert.deepEqual(dates({ ...t, start: "" }, "move", 1), ["", "2026-03-13"]);
  assert.deepEqual(dates({ ...t, start: "" }, "start", -2), ["2026-03-10", "2026-03-12"]);
  assert.deepEqual(dates({ ...t, due: "" }, "due", 2), ["2026-03-10", "2026-03-13"]);
});

test("a repeat keeps the time there is to do it, and a start after the due date is dropped", () => {
  const s = S.saveProject(S.empty(), { id: "p", name: "P" });
  const done = S.saveTask(s, { id: "a", projectId: "p", title: "A", start: "2026-01-29", due: "2026-01-31", repeat: "monthly", status: "done" }, "2026-01-31");
  assert.deepEqual([done.tasks[1].start, done.tasks[1].due], ["2026-02-26", "2026-02-28"]);
  assert.equal(S.cleanTask({ start: "2026-02-02", due: "2026-02-01" }).start, "");
});

test("time is read the ways people write it", () => {
  const read = { "1h 30m": 90, "1:30": 90, "90m": 90, "1.5h": 90, "1,5": 90, "2": 120, "2 hours 5 min": 125, "45 minutes": 45, "": 0, "soon": 0, "1:75": 0, "-1h": 0 };
  for (const [typed, minutes] of Object.entries(read)) assert.equal(S.parseMinutes(typed), minutes, typed);
  assert.deepEqual([0, 5, 60, 95].map(S.minutesText), ["0m", "5m", "1h", "1h 35m"]);
});

test("timesheets: weeks by day, months by week, one person or all", () => {
  assert.deepEqual([S.period("week", "2026-03-11").from, S.period("week", "2026-03-11").to], ["2026-03-08", "2026-03-14"]);
  const month = S.period("month", "2026-02-11");
  assert.deepEqual(month.columns, [["2026-02-01", "2026-02-07"], ["2026-02-08", "2026-02-14"], ["2026-02-15", "2026-02-21"], ["2026-02-22", "2026-02-28"]]);
  assert.deepEqual(S.period("month", "2026-05-31").columns.map((c) => c.map((d) => d.slice(8)).join("-")), ["01-02", "03-09", "10-16", "17-23", "24-30", "31-31"]);
  const s = {
    projects: [{ id: "p", name: "P" }, { id: "q", name: "Q" }],
    tasks: [{ id: "a", projectId: "p", time: [{ id: 2, day: "2026-02-14", minutes: 30, by: "Ana" }, { id: 1, day: "2026-02-08", minutes: 15, by: "Ben" }, { id: 3, day: "2026-03-01", minutes: 99, by: "Ana" }] }, { id: "b", projectId: "q", time: [] }],
  };
  const sheet = S.timesheet(s, month.columns);
  assert.deepEqual([sheet.groups.length, sheet.cells, sheet.total, sheet.people, sheet.entries.map((e) => e.id)], [1, [0, 45, 0, 0], 45, [["Ana", 30], ["Ben", 15]], [1, 2]]);
  assert.equal(S.timesheet(s, month.columns, "Ben").total, 15);
});

test("two changes to one row: both are kept, unless they are about the same thing", () => {
  const base = S.cleanTask({ id: "a", projectId: "p", title: "A", notes: "", owner: "Ana", version: 3, pos: 5, checklist: [{ text: "x" }] });
  const theirs = { ...base, status: "doing", owner: "Ben", version: 5, pos: 9, log: [{ id: 1, at: "2026-01-01T00:00:00Z", comment: "Hi" }] };
  const merged = S.merge(base, { ...base, title: " B ", comment: "Mine", checklist: [{ text: "x", done: true }] }, theirs);
  assert.deepEqual([merged.title.trim(), merged.status, merged.owner, merged.version, merged.pos, merged.log, merged.comment, merged.checklist[0].done],
    ["B", "doing", "Ben", 5, 9, theirs.log, "Mine", true]);
  assert.equal(S.merge(base, { ...base, owner: "Cy" }, theirs), null);
  assert.equal(S.merge(base, { ...base, owner: "Ben" }, theirs).owner, "Ben", "the same change twice is no conflict");
  assert.equal(S.merge(base, base, undefined), null, "deleted");
  const project = S.cleanProject({ id: "p", name: "P", people: null });
  assert.deepEqual(S.merge(project, { ...project, client: "C" }, { ...project, people: [2], version: 4 }), { ...project, client: "C", people: [2], version: 4, pos: undefined, log: undefined });
});

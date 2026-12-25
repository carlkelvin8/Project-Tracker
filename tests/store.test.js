const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../store.js");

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

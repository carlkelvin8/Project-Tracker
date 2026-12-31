/* Projects: a plan before they are active, what waits for what, what the client gets, and how each is doing. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");

const today = K.today();
const day = (n) => S.addDays(today, n);
const read = async (call, name, query = "") => {
  const res = await call("GET", `/api/more/${name}${query && `?${query}`}`);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const does = async (call, name, data) => {
  const res = await call("POST", `/api/more/${name}`, data);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const project = (call, id, more = {}) => save(call, (s) => S.saveProject(s, { ...(s.projects.find((p) => p.id === id) ?? { id, name: id }), ...more }));
const task = (call, row) => save(call, (s) => S.saveTask(s, { ...(s.tasks.find((t) => t.id === row.id) ?? { projectId: "Site", title: row.id }), ...row }));
const health = async (call, id = "Site") => (await read(call, "projects-health", `id=${id}`)).rows[0];
async function company(t) {
  const all = await start(t);
  const [cto, dev, qa, fe] = [await all.join("Cara", "cto"), await all.join("Gio", "developer"), await all.join("Hana", "qa"), await all.join("Fe", "marketing")];
  const [cara, gio, hana] = [await all.idOf("Cara"), await all.idOf("Gio"), await all.idOf("Hana")];
  await project(all.admin, "Site", { client: "Molar Studio" });
  return { ...all, cto, dev, qa, fe, cara, gio, hana };
}

test("a project is active only once its plan says who answers for it and what happens when something goes wrong", async (t) => {
  const { admin, cto, dev, fe, cara, gio, hana } = await company(t);
  assert.equal((await health(dev)).phase, "planning");
  const start = await project(admin, "Site", { phase: "active" });
  assert.deepEqual([start.status, start.data.error], [409, 'Before "Site" is active, its plan has to have: a project manager, a primary developer, a backup developer, and what happens if something goes wrong. Open the project and choose Plan.']);
  assert.equal((await project(admin, "New", { phase: "active" })).status, 409);
  await refused(403, null, fe, "POST", "/api/records/plans", { projectId: "Site" });
  await refused(400, /someone else/, dev, "POST", "/api/records/plans", { projectId: "Site", developerId: gio, backupId: gio });
  const plan = await put(dev, "plans", { projectId: "Site", managerId: cara, developerId: gio });
  await refused(409, /has a plan already/, cto, "POST", "/api/records/plans", { projectId: "Site" });
  let page = await show(cto, "plans", plan);
  assert.deepEqual([page.row.title, page.gate.name, page.gate.checks.filter(([, ok]) => ok).length], ["Site", "Before it can be active", 2]);
  await refused(403, null, fe, "POST", "/api/more/start-project", { id: "Site" });
  await refused(409, /backup developer/, cto, "POST", "/api/more/start-project", { id: "Site" });
  await put(cto, "plans", { version: page.row.version, backupId: hana, contingency: "Hana takes over. The client hears within a day." }, plan);
  await does(cto, "start-project", { id: "Site" });
  assert.deepEqual([(await health(cto)).phase, (await health(cto)).state], ["active", "ok"]);
  /* An active project keeps what it needs. */
  page = await show(cto, "plans", plan);
  await refused(409, /keeps what its plan needs/, cto, "PATCH", `/api/records/plans/${plan}`, { version: page.row.version, backupId: null });
  await refused(409, /keeps its plan/, cto, "DELETE", `/api/records/plans/${plan}`);
  assert.equal(page.gate.name, "Ready to go live");
  /* Saving an active project again does not ask again, and putting it on hold is free. */
  assert.equal((await project(admin, "Site", { client: "Molar Studio Inc." })).status, 200);
  assert.equal((await project(admin, "Site", { phase: "hold" })).status, 200);
  await does(cto, "start-project", { id: "Site" });
});

test("a task waits for others of its project, never in a circle, and is not done before them", async (t) => {
  const { admin, dev } = await company(t);
  await project(admin, "Other");
  await task(dev, { id: "design" });
  await task(dev, { id: "build", needs: ["design", "nothing", "build"] });
  const tasks = async () => Object.fromEntries((await dev("GET", "/api/state")).data.tasks.map((x) => [x.id, x]));
  assert.deepEqual((await tasks()).build.needs, ["design"]);
  assert.deepEqual((await tasks()).build.log.filter((e) => e.field === "needs").map((e) => e.to), []);
  const circle = await task(dev, { id: "design", needs: ["build"] });
  assert.deepEqual([circle.status, circle.data.error], [400, "Those tasks would wait for each other."]);
  const early = await task(dev, { id: "build", status: "done" });
  assert.deepEqual([early.status, early.data.error], [409, '"design" has to be done first.']);
  await task(dev, { id: "other", projectId: "Other", needs: ["design"] });
  assert.deepEqual((await tasks()).other.needs, []);
  await task(dev, { id: "design", status: "done" });
  assert.equal((await task(dev, { id: "build", status: "done" })).status, 200);
  await task(dev, { id: "check", needs: ["build", "design"] });
  await task(dev, { id: "check", needs: ["build"] });
  assert.deepEqual((await tasks()).check.log.filter((e) => e.field === "needs").map((e) => [e.from, e.to]), [["build, design", "build"]]);
});

test("deliverables, risks and maintenance belong to a plan, and say how the project is doing", async (t) => {
  const { admin, cto, dev, fe, qa, cara, gio, hana, idOf, look, nextDay } = await company(t);
  const plan = await put(cto, "plans", { projectId: "Site", managerId: cara, developerId: gio, backupId: hana, contingency: "Hana takes over." });
  await does(cto, "start-project", { id: "Site" });
  await project(admin, "Site", { due: day(5) });
  for (const id of ["a", "b", "c"]) await task(dev, { id, due: day(3) });
  await task(dev, { id: "d", due: day(1), needs: ["a"] });
  assert.deepEqual([(await health(cto)).state, (await health(cto)).reasons], ["risk", ["1 task due before what it waits for", "Due soon, with 0% done"]]);
  const booking = await put(dev, "deliverables", { planId: plan, title: "Online booking", due: day(-1), ownerId: await idOf("Fe") });
  const risk = await put(qa, "risks", { planId: plan, title: "Client data comes late", likelihood: "high", impact: "high" });
  const job = await put(dev, "upkeep", { planId: plan, title: "Restore a backup", every: "month", next: day(-40), ownerId: gio });
  let now = await health(cto);
  assert.deepEqual([now.state, now.reasons.slice(0, 1), now.reasons.includes("1 serious risk"), now.reasons.includes("1 maintenance job late")], ["late", ["1 deliverable late"], true, true]);
  assert.deepEqual((await read(cto, "my-projects")).rows.map((p) => [p.name, p.state]), [["Site", "late"]]);
  assert.deepEqual((await read(fe, "my-projects")).rows, []);

  /* Whoever sees to one moves it along, without a right to the rest. The client's acceptance has a name. */
  await refused(403, null, fe, "POST", "/api/records/deliverables", { planId: plan, title: "Mine", ownerId: await idOf("Fe") });
  await refused(403, null, fe, "PATCH", `/api/records/risks/${risk}`, { version: 1, title: "Changed" });
  await step(fe, "deliverables", booking, "deliver");
  await refused(400, /Who accepted it/, cto, "POST", `/api/records/deliverables/${booking}/do/accept`, {});
  await step(cto, "deliverables", booking, "accept", { acceptedBy: "Dr. Reyes" });
  const { row } = await show(cto, "deliverables", booking);
  assert.deepEqual([row.status, row.deliveredOn, row.acceptedOn, row.acceptedBy, row.projectId], ["accepted", today, today, "Dr. Reyes", "Site"]);
  await step(dev, "upkeep", job, "done", { note: "Restored on a copy" });
  const done = (await show(dev, "upkeep", job)).row;
  assert.ok(done.next > today && done.lastDone === today, done.next);
  assert.equal(done.next.slice(8), day(-40).slice(8) > "28" ? done.next.slice(8) : day(-40).slice(8));
  await step(cto, "risks", risk, "happened", { note: "No records yet" });
  now = await health(cto);
  assert.deepEqual([now.state, now.reasons[0]], ["risk", "1 risk happened"]);

  /* The client's report has what they get, and nothing about the team. */
  await put(dev, "milestones", { title: "Test with the clinic", projectId: "Site", due: day(4) });
  const report = await read(fe, "project-report", "id=Site");
  assert.deepEqual(Object.keys(report).filter((key) => key !== "work").sort(), ["deliverables", "milestones"]);
  assert.deepEqual(report.deliverables, [{ title: "Online booking", status: "accepted", due: day(-1), deliveredOn: today }]);

  /* A deleted project takes what belongs to it out of sight, and brings it back. */
  await save(admin, (s) => S.removeProject(s, "Site"));
  assert.deepEqual([(await list(cto, "plans")).total, (await list(cto, "risks")).total], [0, 0]);
  await look("update projects set deleted_at = null where id = 'Site'");
  assert.equal((await list(cto, "plans")).total, 1);
  await nextDay();
});

test("whoever manages a project hears once a week that it is late, or lacks part of its plan", async (t) => {
  const { admin, cto, cara, look, nextDay } = await company(t);
  await project(admin, "Old", { phase: "planning" });
  await look("update projects set phase = 'active', due = '2020-01-01' where id = 'Old'");
  await put(cto, "plans", { projectId: "Old", managerId: cara });
  await nextDay();
  await nextDay();
  const heard = (await cto("GET", "/api/state")).data.notices.filter((n) => n.about === "plans" && n.kind === "due").map((n) => [n.heading, n.comment]);
  assert.deepEqual(heard, [["Old", "Behind: Past its due date, No primary developer, backup developer, and contingency plan"]]);
});

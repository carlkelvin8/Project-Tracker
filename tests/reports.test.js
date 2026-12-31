const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");
const today = K.today();
const monday = P.start("week", today);
const lastWeek = S.addDays(monday, -7);
const ago = (n) => S.addDays(today, -n);
const read = async (call, name, query = "") => {
  const res = await call("GET", `/api/more/${name}${query && `?${query}`}`);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const begin = async (call, every, day, departmentId) => {
  const res = await call("POST", "/api/more/start-report", { every, day, departmentId });
  assert.equal(res.status, 200, res.data.error);
  return res.data.id;
};
const change = async (call, id, row) => put(call, "reports", { version: (await show(call, "reports", id)).row.version, ...row }, id);
const write = async (call, every, day, row) => {
  const id = await begin(call, every, day);
  await change(call, id, row);
  await step(call, "reports", id, "send");
  return id;
};
const notices = async (call) => (await call("GET", "/api/state")).data.notices.map((n) => [n.kind, n.heading, n.comment]);
/* A company at work: Cara leads Technology with Gio and Hana in it, and nobody leads Marketing, where Fe is. */
async function company(t) {
  const all = await start(t);
  const [ceo, cto, dev, qa, fe] = [await all.join("Bea", "ceo"), await all.join("Cara", "cto"), await all.join("Gio", "developer"), await all.join("Hana", "qa"), await all.join("Fe", "marketing")];
  const [{ id: technology }] = await all.look("select id from departments where name = 'Technology'");
  await put(all.admin, "departments", { version: 1, headId: await all.idOf("Cara") }, technology);
  await all.look(`update holds set since = '${ago(400)}'`);
  await all.admin("POST", "/api/settings", { key: "firstDay", value: ago(90) });
  return { ...all, ceo, cto, dev, qa, fe, technology };
}

test("a day's report starts with what the tracker knows, and goes to the head of the department", async (t) => {
  const { admin, ceo, cto, dev, qa, fe, technology, look } = await company(t);
  await save(admin, (s) => {
    let next = S.saveProject(s, { id: "p", name: "Site" });
    for (const [id, title, status, due] of [["a", "Fix the menu", "done", ""], ["b", "Booking page", "doing", ""], ["c", "Write tests", "todo", ago(3)], ["d", "Next year", "todo", S.addDays(today, 200)], ["e", "Fe's task", "doing", ""]]) next = S.saveTask(next, { id, projectId: "p", title, owner: id === "e" ? "Fe" : "Gio", status: id === "a" ? "todo" : status, due });
    return next;
  });
  await save(dev, (s) => S.moveTask(s, "a", "done"));
  assert.equal((await dev("POST", "/api/tasks/a/time", { day: today, minutes: 90, note: "" })).status, 200);
  const id = await begin(dev, "day", today);
  assert.equal(await begin(dev, "day", today), id);
  const { row, fresh, counted } = await show(dev, "reports", id);
  assert.deepEqual([row.title, row.departmentId, row.done, row.doing, row.todo, row.issues.map((line) => line.split(":")[0]), row.next], [`Gio, ${new Date(`${today}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}`,
    technology, ["Fix the menu (Site)"], ["Booking page (Site)"], ["Write tests (Site)"], ["Write tests (Site)"], []]);
  assert.deepEqual([counted, Object.values(fresh).flat()], [{ tasks: 1, minutes: 90 }, []]);
  /* Until it is sent, it is only theirs, and the log says nothing of it. */
  await refused(404, null, cto, "GET", `/api/records/reports/${id}`);
  await refused(404, null, ceo, "GET", `/api/records/reports/${id}`);
  await refused(404, null, admin, "GET", `/api/records/reports/${id}`);
  /* More happens after it was started. */
  await save(dev, (s) => S.moveTask(s, "b", "done"));
  assert.deepEqual((await show(dev, "reports", id)).fresh, { done: ["Booking page (Site)"], doing: [], todo: [], wins: [], issues: [], next: [] });
  await refused(400, /needs a number/, dev, "PATCH", `/api/records/reports/${id}`, { version: 1, numbers: [{ name: "Calls", value: "many" }] });
  await change(dev, id, { numbers: [], doing: [] });
  await change(dev, id, { done: ["Fix the menu", "Booking page"], numbers: [{ name: "Reviews", value: 4, goal: 5 }], counted: { tasks: 99 }, ownerId: 1 });
  await step(dev, "reports", id, "send");
  const sent = (await show(cto, "reports", id)).row;
  assert.deepEqual([sent.counted, sent.numbers, sent.can], [{ tasks: 2, minutes: 90 }, [{ name: "Reviews", value: 4, goal: 5 }], { change: false, remove: false, actions: ["approve", "back"] }]);
  assert.deepEqual((await look("select what from audit where kind = 'reports'")).map((a) => a.what), ["changed"]);

  /* Who looks at it: the head, and no one is told of each. Someone who can approve all of them sees that it waits for the head. */
  assert.deepEqual([(await notices(cto)).length, (await ceo("GET", "/api/waiting")).data.rows], [0, []]);
  assert.deepEqual([(await read(cto, "reports-to-look-at")).rows.map((r) => r.id), (await read(cto, "reports-today")).look], [[id], 1]);
  const forCeo = await read(ceo, "reports-to-look-at");
  assert.deepEqual([forCeo.rows, forCeo.others, (await read(ceo, "reports-to-look-at", "view=all")).rows.length], [[], 1, 1]);
  for (const call of [qa, fe]) {
    await refused(404, null, call, "GET", `/api/records/reports/${id}`);
    assert.deepEqual((await read(call, "reports-to-look-at")).rows, []);
    await refused(404, null, call, "POST", "/api/more/approve-reports", { ids: [id] });
  }
  await refused(409, /Take it back first/, dev, "PATCH", `/api/records/reports/${id}`, { version: sent.version, done: ["More"] });
  await refused(409, null, dev, "DELETE", `/api/records/reports/${id}`);
  await refused(403, null, dev, "POST", `/api/records/reports/${id}/do/approve`, {});
  await refused(409, null, cto, "PATCH", `/api/records/reports/${id}`, { version: sent.version, done: ["Other"] });
  await refused(403, null, cto, "POST", `/api/records/reports/${id}/do/take`, {});

  await step(cto, "reports", id, "back", { note: "Say what the menu was about" });
  assert.deepEqual([(await notices(dev))[0], (await read(dev, "reports-today")).back.length], [["decided", row.title, "Sent back: Say what the menu was about"], 1]);
  assert.equal((await show(cto, "reports", id)).row.status, "back");
  await change(dev, id, { done: ["Fix the menu on phones", "Booking page"] });
  await step(dev, "reports", id, "send");
  assert.equal((await cto("POST", "/api/more/approve-reports", { ids: [id] })).data.approved, 1);
  /* An approval without words is not worth a notification. */
  assert.equal((await notices(dev)).filter(([kind]) => kind === "decided").length, 1);
  assert.deepEqual((await show(dev, "reports", id)).approvals.map((a) => [a.step, a.void]), [["Sent back", false], ["Approved", false]]);
});

test("nobody approves their own report, and heads send theirs to whoever can approve all", async (t) => {
  const { admin, ceo, cto, technology, fe, db } = await company(t);
  const id = await write(cto, "day", today, { done: ["Plan"] });
  await refused(403, /Someone else has to do this/, cto, "POST", `/api/records/reports/${id}/do/approve`, {});
  assert.deepEqual([(await read(cto, "reports-to-look-at")).rows.length, (await read(ceo, "reports-to-look-at")).rows.map((r) => r.id)], [0, [id]]);
  /* Marketing has no head, so theirs go there as well. An admin without a position sees them, but approves nothing. */
  const other = await write(fe, "day", today, { done: ["Post"] });
  assert.equal((await read(ceo, "reports-today")).look, 2);
  await refused(403, null, admin, "POST", `/api/records/reports/${other}/do/approve`, {});
  await refused(409, null, admin, "PATCH", `/api/records/reports/${other}`, { version: 2, done: ["Changed"] });
  /* The database says so too. */
  const gio = (await admin("GET", "/api/state")).data.people.find((p) => p.name === "Cara").id;
  await assert.rejects(db.write(async (tx) => {
    await tx.become({ id: gio });
    await tx.run("update reports set done = '{Mine}' where owner_id <> me()");
    const { n } = await tx.get("select count(*)::integer as n from reports where done = '{Mine}'");
    if (!n) throw new Error("none"); /* She leads Technology only, so she reaches none of Fe's. */
  }), /none/);
  await refused(403, /Only whoever leads/, fe, "POST", "/api/more/start-report", { every: "week", day: today, departmentId: technology });
  await refused(400, /still to come/, fe, "POST", "/api/more/start-report", { every: "day", day: S.addDays(today, 1) });
  await refused(400, /too long ago/, fe, "POST", "/api/more/start-report", { every: "day", day: ago(100) });
  const empty = await begin(fe, "day", ago(1));
  await refused(409, /cannot be sent yet/, fe, "POST", `/api/records/reports/${empty}/do/send`, {});
  assert.equal((await fe("DELETE", `/api/records/reports/${empty}`)).status, 200);
  assert.notEqual(await begin(fe, "day", ago(1)), empty);
  /* A new head sees what is there already. */
  const [{ id: marketing }] = (await list(admin, "departments", "q=Marketing")).rows;
  await put(admin, "departments", { version: 1, headId: gio }, marketing);
  assert.deepEqual((await read(cto, "reports-to-look-at")).rows.map((r) => r.id), [other]);
});

test("a week starts from its days, a department from its people, and nothing counts twice", async (t) => {
  const { admin, ceo, cto, dev, qa, fe, technology, look, idOf } = await company(t);
  const [mon, tue] = [lastWeek, S.addDays(lastWeek, 1)];
  const calls = (value) => [{ name: "Calls", value, goal: 10 }];
  const ids = [await write(dev, "day", mon, { done: ["Login"], issues: ["No test server"], next: ["Menu"], numbers: calls(3) }), await write(dev, "day", tue, { done: ["Menu", "login"], doing: ["Reports"], next: ["Reports"], numbers: calls(4) }),
    await write(qa, "day", mon, { done: ["Checked login"], wins: ["No bug left"], numbers: calls(1) })];
  const feDay = await write(fe, "day", mon, { done: ["Two posts"], issues: ["No pictures"] });
  await cto("POST", "/api/more/approve-reports", { ids });
  await ceo("POST", "/api/more/approve-reports", { ids: [feDay] });
  const week = `by=week&at=${mon}`;
  const said = async (call, query = week) => {
    const { reports, issues, wins, numbers, over } = await read(call, "together", query);
    return { reports, issues: issues.map((i) => i.text).sort(), wins: wins.map((i) => i.text), calls: numbers.find((n) => n.name === "Calls"), done: over.done.at(-1) };
  };
  assert.deepEqual(await said(ceo), { reports: 4, issues: ["No pictures", "No test server"], wins: ["No bug left"], calls: { name: "Calls", value: 8, goal: 30 }, done: 5 });
  assert.deepEqual((await said(cto)).issues, ["No pictures", "No test server"]); /* As CTO. As a head alone she would see hers only: */
  const [{ id: marketing }] = (await list(admin, "departments", "q=Marketing")).rows;
  await put(admin, "departments", { version: 1, headId: await idOf("Fe") }, marketing);
  assert.deepEqual([(await said(fe)).issues, (await said(fe, `${week}&department=${technology}`)).issues, (await read(fe, "together", week)).departments.map((d) => d.id)], [["No pictures"], ["No pictures"], [marketing]]);
  await refused(403, null, dev, "GET", `/api/more/together?${week}`);

  /* The week of one person stands for their days. */
  const whole = await begin(dev, "week", tue);
  const { row } = await show(dev, "reports", whole);
  assert.deepEqual([row.day, row.done, row.issues, row.doing, row.next, row.numbers], [mon, ["login", "Menu"], ["No test server"], ["Reports"], ["Reports"], [{ name: "Calls", value: 7, goal: 20 }]]);
  await step(dev, "reports", whole, "send");
  assert.equal((await said(ceo)).reports, 4); /* Not approved yet */
  await step(cto, "reports", whole, "approve");
  assert.deepEqual(await said(ceo), { reports: 3, issues: ["No pictures", "No test server"], wins: ["No bug left"], calls: { name: "Calls", value: 8, goal: 30 }, done: 4 });
  assert.equal((await said(ceo, `by=day&at=${mon}`)).reports, 3);

  /* And the head's report, for all of them */
  const all = await begin(cto, "week", mon, technology);
  const from = (await show(cto, "reports", all)).row;
  assert.deepEqual([from.title.split(",")[0], from.whole, from.done, from.wins, from.numbers], ["Technology", true, ["login (Gio)", "Menu (Gio)", "Checked login (Hana)"], ["No bug left (Hana)"], [{ name: "Calls", value: 8, goal: 30 }]]);
  await change(cto, all, { done: ["Login and menu"], issues: ["We need a test server"] });
  await step(cto, "reports", all, "send");
  await refused(403, null, cto, "POST", `/api/records/reports/${all}/do/approve`, {});
  await step(ceo, "reports", all, "approve");
  assert.deepEqual(await said(ceo), { reports: 2, issues: ["No pictures", "We need a test server"], wins: ["No bug left (Hana)"], calls: { name: "Calls", value: 8, goal: 30 }, done: 2 });
  assert.deepEqual((await said(ceo, `${week}&department=${technology}`)).issues, ["We need a test server"]);
  assert.equal((await said(ceo, `by=year&at=${mon}`)).reports, 2);
  assert.equal((await look("select count(*)::integer as n from reports"))[0].n, 6);
});

test("who has to report, and who has not", async (t) => {
  const { admin, ceo, dev, fe, idOf, db, look, technology } = await company(t);
  const days = [0, 1, 2, 3, 4].map((n) => S.addDays(lastWeek, n));
  await put(admin, "events", { title: "Holiday", kind: "holiday", startOn: days[0] });
  await put(admin, "events", { title: "Away", kind: "away", personId: await idOf("Gio"), startOn: days[1], endOn: days[2] });
  await write(dev, "day", days[3], { done: ["A"] });
  const mine = await read(dev, "my-reports", `at=${lastWeek}`);
  assert.deepEqual(mine.days.map((d) => [d.expected, d.off, d.report?.status]), [[false, "Holiday", undefined], [false, "Away", undefined], [false, "Away", undefined], [true, undefined, "waiting"], [true, undefined, undefined]]);
  assert.deepEqual([mine.week.expected, mine.departments, mine.missing.length > 0 && mine.missing.every((r) => r.day < today && P.start("week", r.day) !== lastWeek)], [true, [], true]);
  const now = await read(ceo, "together", `by=week&at=${lastWeek}`);
  const gio = now.people.find((p) => p.department === technology && p.sent);
  /* Friday's and the week's are due until Monday. */
  const over = today > S.addDays(lastWeek, 7);
  assert.deepEqual([gio.due, gio.there, gio.missing.length], [3, 1, over ? 2 : 0]);
  assert.deepEqual(now.people.find((p) => p.id !== gio.id).due, 5);

  await admin("POST", "/api/settings", { key: "reportsNot", value: [await idOf("Fe")] });
  await admin("POST", "/api/settings", { key: "reportsEvery", value: "week" });
  assert.equal((await read(fe, "my-reports", `at=${lastWeek}`)).week.expected, false);
  assert.deepEqual((await read(dev, "my-reports", `at=${lastWeek}`)).days.map((d) => d.expected), [false, false, false, false, false]);

  /* Reminders come once a day. */
  await admin("POST", "/api/settings", { key: "reportsEvery", value: "both" });
  await admin("POST", "/api/settings", { key: "reportsAt", value: "12" });
  const working = ![0, 6].includes(new Date(`${today}T00:00:00Z`).getUTCDay());
  const afternoon = K.clockOf(Date.now()).slice(11, 13) >= "12";
  await db.soon();
  await db.soon();
  const told = (await notices(dev)).filter(([kind]) => kind === "due");
  assert.equal(told.length, working && afternoon ? 1 : 0);
  if (told.length) assert.match(told[0][1], /^Your reports?: /);
  assert.deepEqual((await notices(fe)).filter(([kind]) => kind === "due"), []);
  await db.daily();
  await db.daily();
  assert.equal((await look("select count(*)::integer as n from reminders where kind = 'reports' and field = 'morning'"))[0].n, working ? 1 : 0);
});

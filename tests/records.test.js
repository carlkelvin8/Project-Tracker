/* The ground all of the company's records stand on: rights, the log, saving, files and comments. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, save, withSite, put, show, list, refused } = require("./help/tracker.js");
const { sample } = require("./help/sample.js");

test("money is read the way people write it, and never rounded", () => {
  assert.deepEqual(["25,000", "₱ 25,000.5", "php 1", "0.07", "1.005", "abc", "", "-3"].map(K.parseMoney), [2500000, 2500050, 100, 7, undefined, undefined, undefined, -300]);
  assert.deepEqual([K.peso(2500000), K.peso(2500050), K.peso(7), K.peso(-100)], ["₱25,000", "₱25,000.50", "₱0.07", "-₱1"]);
});

test("every kind is described well enough to be used", () => {
  const areas = K.AREAS.map(([key]) => key);
  for (const [key, k] of Object.entries(K.KINDS)) {
    assert.ok(areas.includes(k.area) && k.one && k.many && k.fields[k.title], key);
    const named = [k.title, ...(k.facts ?? []), ...(k.tabs ?? []).flatMap(([, names]) => names), ...(k.columns ?? []), ...(k.filters ?? []), ...(k.search ?? []), ...(k.who ?? []), k.own, k.dates, ...(k.card ?? []), ...(k.partColumns ?? []), ...(k.factsMore ?? []), k.board, k.boardSum, (k.sort ?? "id").replace("-", "")].filter((name) => name !== "id")
      .filter((name) => name && !["createdAt", "updatedAt", ...Object.keys(k.columnsMore ?? {})].includes(name));
    for (const name of named) assert.ok(k.fields[name], `${key} has no field ${name}`);
    for (const f of Object.values(k.fields)) if (f.type === "ref") assert.ok(K.KINDS[f.to], `${key}.${f.name}`);
    for (const [part, by] of k.parts ?? []) assert.ok(K.KINDS[part]?.fields[by], `${key} has no part ${part}.${by}`);
    for (const [name, action] of Object.entries(k.actions ?? {})) {
      for (const status of [action.to, ...(action.from ?? [])].filter(Boolean)) assert.ok(k.fields.status.of.some(([s]) => s === status), `${key}, ${name}: ${status}`);
    }
    for (const status of [...(k.final ?? []), ...(k.sealed ?? [])]) assert.ok(k.fields.status.of.some(([s]) => s === status), `${key}: ${status}`);
  }
});

test("for every kind and position, the database allows what the rules say, and nothing else", async (t) => {
  const { admin, join, db } = await start(t);
  await save(admin, withSite);
  await admin("POST", "/api/positions", { name: "Accountant" });
  const positions = ["", "ceo", "coo", "cto", "cmo", "cfo", "marketing", "developer", "qa", "support", "accountant"];
  for (const p of positions) await join(`Person${p}`, ...(p ? [p] : []));
  const people = (await db.read((x) => x.users())).filter((p) => p.name.startsWith("Person"));
  const ids = {};
  for (const kind of Object.keys(K.KINDS)) ids[kind] = await db.write((x) => sample(x, kind));
  const rows = {};
  for (const kind of Object.keys(K.KINDS)) rows[kind] = (await show(admin, kind, ids[kind])).row;
  let checks = 0;
  for (const person of people) {
    const me = await db.read((x) => x.userAgain(person));
    /* Straight to the database, past every check of the server's */
    await db.write(async (x) => {
      await x.become(me);
      for (const [kind, k] of Object.entries(K.KINDS)) {
        const level = K.level(me, k.area);
        const own = Boolean(k.own);
        const where = `${me.name}, ${kind}`;
        const sees = K.canSee(me, kind, rows[kind]);
        assert.equal((await x.all(`select 1 from ${kind} where id = ?`, ids[kind])).length, sees ? 1 : 0, `${where}: see`);
        assert.equal((await x.all(`update ${kind} set updated_at = now() where id = ? returning id`, ids[kind])).length, sees && level >= (k.needs ?? 2) && !k.fixed ? 1 : 0, `${where}: change`);
        assert.deepEqual([K.canOpen(me, kind), K.canAdd(me, kind)], [level >= 1 || own || Boolean(k.open), !k.only && !k.picked && (level >= (k.needs ?? 2) || own)], where);
        checks += 2;
      }
    });
  }
  /* Nothing is ever deleted for good by a person, whoever it is. */
  const ceo = people.find((p) => p.name === "Personceo");
  for (const kind of Object.keys(K.KINDS)) {
    await assert.rejects(db.write(async (x) => {
      await x.become(ceo);
      await x.run(`delete from ${kind} where id = ?`, ids[kind]);
    }), { code: "42501" }, kind);
  }
  assert.ok(checks > 60);
});

test("nobody gets around the policies: no person, no rights, no way to the accounts", async (t) => {
  const { db, join } = await start(t);
  await join("Ben");
  const ben = { id: 2 };
  const as = (user, text, ...values) => db.write(async (x) => {
    await x.become(user);
    return x.all(text, ...values);
  });
  await db.write((x) => sample(x, "duties"));
  assert.equal((await as(ben, "select * from duties")).length, 1);
  assert.equal((await as({ id: "" }, "select * from duties")).length, 0, "without a person");
  assert.equal((await as({ id: 99 }, "select * from duties")).length, 0, "someone who does not exist");
  for (const text of ["select password from users", "select * from sessions", "select * from pieces", "select * from backups", "update users set role = 'admin'",
    "insert into rights values ('everyone', 'pay', 3)", "insert into holds (user_id, position) values (2, 'ceo')", "update settings set value = 'false'",
    "insert into audit (area, kind, record_id, what) values ('log', 'users', '1', 'x')", "delete from audit", "insert into moves (area, kind, record_id, was, now) values ('sales', 'deals', 1, '', 'won')"]) {
    await assert.rejects(as(ben, text), { code: "42501" }, text);
  }
});

test("the activity log keeps who changed what, and nobody can change it", async (t) => {
  const { admin, join, look, idOf } = await start(t);
  const ben = await join("Ben", "coo");
  const id = await put(ben, "duties", { title: "Payroll", ownerId: await idOf("Ana") });
  await put(ben, "duties", { version: 1, title: "Payroll and leave" }, id);
  const { history } = await show(admin, "duties", id);
  assert.deepEqual(history.map((h) => [h.by, h.what, h.changes.title]), [["Ben", "changed", ["Payroll", "Payroll and leave"]], ["Ben", "added", [null, "Payroll"]]]);
  await save(ben, withSite);
  await save(admin, (s) => S.saveProject(s, { ...s.projects[0], people: [] }));
  const log = async (call, query = "") => (await call("GET", `/api/log?${query}`)).data;
  const words = (await log(admin)).rows.map((r) => `${r.by} ${r.what} ${r.kind} ${r.title}`);
  for (const line of ["Ana changed projects Site", "Ben added projects Site", "Ben signed in users Ben", "Ana added users Ben", "Ana added holds coo", "Ben changed duties Payroll and leave"]) assert.ok(words.includes(line), line);
  assert.equal(JSON.stringify(await log(admin)).includes("scrypt"), false);
  const [secret] = (await log(admin, "area=log")).rows.filter((r) => r.kind === "users" && r.changes.password);
  assert.deepEqual(secret.changes.password, secret.what === "added" ? [null, "hidden"] : ["hidden", "hidden"]);
  /* Ben can see the log, but not what is about a project that is hidden from him. */
  assert.equal((await log(ben)).rows.some((r) => r.kind === "projects"), false);
  assert.ok((await log(ben)).rows.length > 3);
  const cy = await join("Cy");
  await refused(403, /position/, cy, "GET", "/api/log");
  for (const text of ["update audit set what = 'nothing'", "delete from audit", "truncate audit"]) await assert.rejects(look(text), { code: "42501" }, text);
});

test("positions decide what people can do, and several add up", async (t) => {
  const { admin, join, give, idOf } = await start(t);
  const ben = await join("Ben");
  await refused(403, /position/, ben, "POST", "/api/records/duties", { title: "X" });
  const rights = async (call) => (await call("GET", "/api/state")).data.me.rights;
  assert.deepEqual([(await rights(ben)).company, (await rights(ben)).finance ?? 0], [1, 0]);
  await give("Ben", "marketing", "cfo");
  assert.deepEqual([(await rights(ben)).marketing, (await rights(ben)).finance, (await rights(ben)).pay], [2, 3, 3]);
  const me = (await admin("GET", "/api/state")).data.people.find((p) => p.name === "Ben");
  assert.deepEqual(me.positions, ["cfo", "marketing"]);
  /* An admin sees and changes everything, but approves only with a position. */
  assert.deepEqual([(await rights(admin)).pay, (await rights(admin)).log], [2, 2]);
  await give("Ana", "ceo");
  assert.equal((await rights(admin)).pay, 3);

  await refused(403, /admin/, ben, "POST", `/api/people/${await idOf("Ben")}/positions`, { positions: ["ceo"] });
  await refused(403, /admin/, ben, "POST", "/api/rights", { position: "cfo", area: "log", level: 1 });
  await refused(400, null, admin, "POST", "/api/rights", { position: "everyone", area: "finance", level: 2 });
  await refused(400, null, admin, "POST", "/api/rights", { position: "cfo", area: "nothing", level: 2 });
  assert.equal((await admin("POST", "/api/rights", { position: "cfo", area: "sales", level: 3 })).status, 200);
  assert.equal((await rights(ben)).sales, 3);
  assert.equal((await admin("POST", "/api/rights", { position: "cfo", area: "pay", level: 0 })).status, 200);
  assert.equal((await rights(ben)).pay, 0);
  await admin("POST", "/api/positions", { name: "Project manager", departmentId: 1 });
  const { positions } = (await ben("GET", "/api/organization")).data;
  assert.deepEqual(positions.at(-1), { key: "project-manager", name: "Project manager", departmentId: 1 });
  await give("Ben", "project-manager");
  await refused(409, /1 person still has/, admin, "DELETE", "/api/positions/project-manager");
  await give("Ben");
  assert.equal((await admin("DELETE", "/api/positions/project-manager")).status, 200);
  assert.equal((await rights(ben)).marketing, 0);
});

test("saving: what is missing or wrong is said in words, and two people do not overwrite each other", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben", "coo");
  for (const [row, words, field] of [
    [{}, /Fill in "Responsibility"/, "title"], [{ title: "x".repeat(161) }, /under 160/, "title"], [{ title: "A", ownerId: 99 }, /not here any more/, "ownerId"],
    [{ title: "A", ownerId: "2" }, /from the list/, "ownerId"], [{ title: "A", departmentId: 99 }, /not here any more/, "departmentId"],
    [{ title: "A", review: "2027-02-30" }, /not a date/, "review"], [{ title: "A", status: "done" }, /one of the options/, "status"],
  ]) assert.equal((await refused(400, words, ben, "POST", "/api/records/duties", row)).field, field);
  await refused(404, null, ben, "POST", "/api/records/users", { name: "x" });
  await refused(404, null, ben, "GET", "/api/records/constructor");
  const id = await put(ben, "duties", { title: "Accounts\0 ", about: "Año" });
  const { row } = await show(admin, "duties", id);
  assert.deepEqual([row.title, row.about, row.version, row.status, row.ownerId], ["Accounts", "Año", 1, "active", null]);
  await put(admin, "duties", { version: 1, about: "Newer" }, id);
  const { latest } = await refused(409, /Someone else changed/, ben, "PATCH", `/api/records/duties/${id}`, { version: 1, title: "Mine" });
  assert.deepEqual([latest.version, latest.about, latest.title], [2, "Newer", "Accounts"]);
});

test("lists: search, filter, sort, pages, and the names of what the rows point to", async (t) => {
  const { admin, idOf } = await start(t);
  for (let i = 1; i <= 55; i++) await put(admin, "duties", { title: `Duty ${String(i).padStart(2, "0")}`, departmentId: i % 2 ? 1 : null, ownerId: i === 7 ? await idOf("Ana") : null });
  await put(admin, "duties", { title: "100% of _nothing_" });
  const first = await list(admin, "duties");
  assert.deepEqual([first.rows.length, first.total, first.rows[1].title, first.names], [50, 56, "Duty 01", { departments: { 1: "Management" } }]);
  assert.deepEqual((await list(admin, "duties", "page=2")).rows.map((r) => r.title).at(-1), "Duty 55");
  assert.equal((await list(admin, "duties", "page=3")).total, 56);
  assert.deepEqual((await list(admin, "duties", "sort=-title")).rows[0].title, "Duty 55");
  assert.equal((await list(admin, "duties", "sort=title;drop")).total, 56, "nonsense is left alone");
  assert.equal((await list(admin, "duties", "departmentId=1")).total, 28);
  assert.equal((await list(admin, "duties", "departmentId=none&status=active,paused")).total, 28);
  assert.deepEqual((await list(admin, "duties", "mine=1")).rows.map((r) => r.title), ["Duty 07"]);
  assert.equal((await list(admin, "duties", "q=duty%200")).total, 9);
  assert.equal((await list(admin, "duties", `q=${encodeURIComponent("0% of _")}`)).total, 1, "signs that mean something in a search");
  assert.deepEqual((await admin("GET", "/api/find?kinds=departments&q=tech")).data.rows.map((r) => [r.kind, r.name]), [["departments", "Technology"]]);
  assert.ok((await admin("GET", "/api/find?q=nothing")).data.rows.some((r) => r.kind === "duties"));
});

test("a list can be sorted by the names it points to, and taken along as a spreadsheet", async (t) => {
  const { admin, join, idOf } = await start(t);
  const [cy, ben] = [await join("Cy"), await join("Ben", "coo")];
  for (const [title, owner, departmentId] of [["Permits", "Cy", 1], ["Payroll", "Ben", 5], ["Servers", null, 3]]) {
    await put(admin, "duties", { title, departmentId, ownerId: owner && await idOf(owner), about: "=1+1" });
  }
  const titles = async (query) => (await list(ben, "duties", query)).rows.map((r) => r.title);
  assert.deepEqual([await titles("sort=ownerId"), await titles("sort=-ownerId"), await titles("sort=departmentId")],
    [["Payroll", "Permits", "Servers"], ["Permits", "Payroll", "Servers"], ["Payroll", "Permits", "Servers"]]);
  const file = (await ben("GET", "/api/export/duties?sort=title&ownerId=2")).data;
  assert.match(file.name, /^responsibilities-20\d\d-\d\d-\d\d\.csv$/);
  assert.deepEqual(file.lines, [["Responsibility", "Who answers for it", "Who steps in", "Department", "Look at it again on", "State", "What it covers"],
    ["Permits", "Cy", "", "Management", "", "Active", "=1+1"]]);
  const [line] = (await ben("GET", "/api/log?area=company")).data.rows;
  assert.deepEqual([line.by, line.what, line.kind, line.note], ["Ben", "downloaded a list", "duties", "1 responsibility"]);
  await admin("POST", "/api/rights", { position: "everyone", area: "company", level: 0 });
  await refused(403, /position/, cy, "GET", "/api/export/duties");
  assert.deepEqual((await ben("GET", "/api/find?kinds=departments&most=1")).data.rows.map((r) => r.name), ["Finance", "Management", "Marketing", "Support", "Technology"]);
});

test("deleting: not while something belongs to it, and Undo brings it back", async (t) => {
  const { admin, join, look, nextDay } = await start(t);
  const ben = await join("Ben");
  const id = await put(admin, "departments", { name: "Design" });
  const duty = await put(admin, "duties", { title: "Logo", departmentId: id });
  await refused(409, /1 responsibility still belongs to this department/, admin, "DELETE", `/api/records/departments/${id}`);
  await refused(403, null, ben, "DELETE", `/api/records/duties/${duty}`);
  assert.equal((await admin("DELETE", `/api/records/duties/${duty}`)).status, 200);
  await refused(404, /deleted/, admin, "GET", `/api/records/duties/${duty}`);
  assert.equal((await admin("POST", `/api/records/duties/${duty}/restore`)).status, 200);
  assert.deepEqual((await show(admin, "duties", duty)).history.map((h) => h.what), ["restored", "deleted", "added"]);
  /* After a month they go for good, first what points to others. */
  await admin("DELETE", `/api/records/duties/${duty}`);
  await admin("DELETE", `/api/records/departments/${id}`);
  await admin("POST", "/api/records/duties", { title: "Stays" });
  await look("update duties set deleted_at = '2020-01-01' where deleted_at is not null");
  await look("update departments set deleted_at = '2020-01-01' where deleted_at is not null");
  await nextDay();
  await nextDay();
  assert.deepEqual([(await look("select title from duties")).map((d) => d.title), (await look("select count(*)::integer as n from departments"))[0].n], [["Stays"], 5]);
});

test("comments and files on a record reach the right people", async (t) => {
  const { admin, join, idOf } = await start(t);
  const [ben, cy, dee] = [await join("Ben", "coo"), await join("Cy"), await join("Dee")];
  const notices = async (call) => (await call("GET", "/api/state")).data.notices.map((n) => [n.kind, n.by, n.about, n.heading, n.comment]);
  const id = await put(ben, "duties", { title: "Payroll", ownerId: await idOf("Cy") });
  assert.deepEqual(await notices(cy), [["assigned", "Ben", "duties", "Payroll", ""]]);
  assert.equal((await cy("POST", `/api/records/duties/${id}/remarks`, { body: "Who has the file? @Dee" })).status, 200);
  assert.deepEqual(await notices(dee), [["mention", "Cy", "duties", "Payroll", "Who has the file? @Dee"]]);
  assert.deepEqual(await notices(ben), [["comment", "Cy", "duties", "Payroll", "Who has the file? @Dee"]]);
  assert.equal((await cy("GET", "/api/state")).data.notices[0].seen, false);
  await cy("POST", "/api/notices/seen", { about: "duties", recordId: id });
  assert.equal((await cy("GET", "/api/state")).data.notices[0].seen, true);

  await refused(403, null, cy, "POST", `/api/records/duties/${id}/files?name=a.txt`, "x");
  assert.equal((await ben("POST", `/api/records/duties/${id}/files?name=plan.txt`, "hello")).status, 200);
  const { files, remarks } = await show(dee, "duties", id);
  assert.deepEqual([files[0].name, files[0].by, files[0].mine, remarks[0].by], ["plan.txt", "Ben", false, "Cy"]);
  assert.equal((await dee("GET", `/api/files/${files[0].id}`)).data, "hello");
  await admin("POST", "/api/rights", { position: "everyone", area: "company", level: 0 });
  await refused(404, null, dee, "GET", `/api/files/${files[0].id}`);
  assert.deepEqual(await notices(dee), [], "nor do they hear of it any more");
  await refused(403, null, dee, "DELETE", `/api/files/${files[0].id}`);
  await refused(403, null, dee, "DELETE", `/api/remarks/${remarks[0].id}`).catch(() => refused(200, null, dee, "DELETE", `/api/remarks/${remarks[0].id}`));
  assert.equal((await show(ben, "duties", id)).remarks.length, 1);
  assert.equal((await ben("DELETE", `/api/files/${files[0].id}`)).status, 200);
  assert.deepEqual((await show(admin, "duties", id)).history.slice(0, 2).map((h) => [h.by, h.what, h.note]), [["Ben", "file removed", "plan.txt"], ["Ben", "file added", "plan.txt"]]);
});

test("open pages can tell that a record changed, without reading all projects again", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  const look = async () => (await ben("GET", "/api/rev")).data;
  const before = await look();
  await put(admin, "duties", { title: "A" });
  const after = await look();
  assert.deepEqual([after.rev === before.rev, after.work > before.work], [true, true]);
  assert.equal((await list(ben, "duties")).work, after.work);
});

test("settings: for admins and whoever can approve there, checked like any field, and logged", async (t) => {
  const { admin, join } = await start(t);
  const [ben, cy] = [await join("Ben", "coo"), await join("Cy")];
  const now = async (call) => (await call("GET", "/api/settings")).data;
  assert.equal((await now(ben)).values.another, true);
  assert.deepEqual([(await now(ben)).can.includes("another"), (await now(cy)).can], [true, []]);
  await refused(403, /admin/, cy, "POST", "/api/settings", { key: "another", value: false });
  await refused(400, null, admin, "POST", "/api/settings", { key: "constructor", value: false });
  assert.equal((await ben("POST", "/api/settings", { key: "another", value: false })).status, 200);
  assert.equal((await now(cy)).values.another, false);
  const line = (await admin("GET", "/api/log")).data.rows[0];
  assert.deepEqual([line.by, line.what, line.kind, line.title], ["Ben", "added", "settings", "another"]);
});

test("people are reminded once when something of theirs is due, also when the daily run was skipped", async (t) => {
  const { admin, join, idOf, db } = await start(t);
  const [ben, cy] = [await join("Ben"), await join("Cy", "coo")];
  const day = (n) => S.addDays(K.today(), n);
  const heard = async (call) => (await call("GET", "/api/state")).data.notices.filter((n) => n.kind === "due").map((n) => [n.about ?? "task", n.heading, n.comment]);
  const id = await put(admin, "duties", { title: "Permits", ownerId: await idOf("Ben"), review: day(-2) });
  await put(admin, "duties", { title: "Long ago", ownerId: await idOf("Ben"), review: day(-9) });
  await put(admin, "duties", { title: "Later", ownerId: await idOf("Ben"), review: day(4) });
  await put(admin, "duties", { title: "Nobody's", review: day(0) });
  await save(admin, (s) => ["a", "b"].reduce((now, x, i) => S.saveTask(now, { id: x, projectId: "p", title: x, owner: "Ben", due: day(i ? 5 : 0), comment: "" }), S.saveProject(s, { id: "p", name: "Site" })));
  await db.write((x) => x.remind());
  await db.write((x) => x.remind());
  const date = (n) => new Date(`${day(n)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  assert.deepEqual(await heard(ben), [["task", "", `Due on ${date(0)}`], ["duties", "Permits", `Look at it again on ${date(-2)}`]]);
  assert.deepEqual(await heard(cy), [["duties", "Nobody's", `Look at it again on ${date(0)}`]], "whoever can give it to someone");
  /* A date that moves is something new. */
  await put(admin, "duties", { version: 1, review: day(1) }, id);
  await db.write((x) => x.remind(day(1)));
  assert.equal((await heard(ben)).filter(([kind, name]) => kind === "duties" && name === "Permits").length, 2);
});

test("who answers for what", async (t) => {
  const { admin, join, idOf } = await start(t);
  await join("Ben");
  for (const name of ["Ana", "Ben", "Ben"]) await put(admin, "duties", { title: name, ownerId: await idOf(name) });
  const { rows } = (await admin("GET", "/api/accountability")).data;
  assert.deepEqual(rows.filter((r) => r.kind === "duties").map((r) => r.open).sort(), [1, 2]);
  await put(admin, "duties", { title: "Shared", ownerId: await idOf("Ana"), backupId: await idOf("Ben") });
  const ofBen = (await admin("GET", `/api/accountability?person=${await idOf("Ben")}`)).data.rows;
  assert.deepEqual(ofBen.map((r) => [r.name, r.backup]), [["Ben", false], ["Ben", false], ["Shared", true]]);
  assert.deepEqual((await admin("GET", "/api/accountability?person=x")).data.rows, []);
});

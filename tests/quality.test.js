/* Quality: test runs and their cases, bugs, releases that cannot skip their checks, and results from a build machine. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { readReport } = require("../desk/junit.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");

const does = async (call, name, data) => {
  const res = await call("POST", `/api/more/${name}`, data);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const read = async (call, name) => {
  const res = await call("GET", `/api/more/${name}`);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const take = (call, kind, id, name, data = {}) => call("POST", `/api/records/${kind}/${id}/do/${name}`, data);

async function team(t) {
  const all = await start(t);
  const [cto, qa, dev, fe] = [await all.join("Cara", "cto"), await all.join("Hana", "qa"), await all.join("Gio", "developer"), await all.join("Fe", "marketing")];
  await save(all.admin, (s) => S.saveProject(s, { id: "site", name: "Clinic site" }));
  return { ...all, cto, qa, dev, fe };
}

test("a report from a test runner is counted case by case, whatever its totals say", () => {
  const xml = `<?xml version="1.0"?><testsuites tests="99"><!-- <testcase name="not one"/> --><testsuite name="a">
    <testcase name="adds &amp; saves" time="0.1"/><testcase name="a > b" classname="x"><failure message="<testcase>">boom</failure></testcase>
    <testcase name="later"><skipped/></testcase><testcase name="broke"><error type="x"/><system-out><![CDATA[</testcase><testcase name="fake"/>]]></system-out></testcase>
  </testsuite></testsuites>`;
  assert.deepEqual(readReport(xml), { passed: 1, failed: 2, skipped: 1, failures: ["a > b", "broke"] });
  assert.equal(readReport("<html><body>no</body></html>"), undefined);
  /* A broken report as large as may be sent is read at once. */
  const from = Date.now();
  assert.equal(readReport(`<testsuite><testcase name="a"/>${"<!--".repeat(500000)}${"<![CDATA[".repeat(200000)}`).passed, 1);
  assert(Date.now() - from < 2000, `${Date.now() - from} ms`);
});

test("anyone can report a bug, and a fix is checked by someone other than who made it", async (t) => {
  const { admin, cto, qa, dev, fe, idOf } = await team(t);
  const heard = async (call) => (await call("GET", "/api/state")).data.notices.filter((n) => n.about === "bugs").map((n) => `${n.kind} ${n.comment}`);
  await refused(400, /project or the product/, fe, "POST", "/api/records/bugs", { title: "Typo" });
  const typo = await put(fe, "bugs", { title: "Typo on the price page", projectId: "site", severity: "low" });
  const down = await put(fe, "bugs", { title: "Booking is down", projectId: "site", severity: "critical" });
  assert.deepEqual((await list(fe, "bugs")).rows.map((b) => b.title), ["Booking is down", "Typo on the price page"]);
  assert.equal((await show(qa, "bugs", typo)).row.reporterId, await idOf("Fe"));
  assert.deepEqual(await heard(qa), ["reported Critical bug"]);
  assert.deepEqual(await heard(fe), []);
  await put(fe, "bugs", { version: 1, actual: "A blank page" }, down);

  /* The developer takes it, fixes it, and cannot close it themselves. */
  await step(dev, "bugs", down, "start");
  assert.equal((await show(qa, "bugs", down)).row.assigneeId, await idOf("Gio"));
  /* Once the team is on it, the one who reported it cannot turn it down. */
  await refused(403, /Add a comment instead/, fe, "PATCH", `/api/records/bugs/${down}`, { version: 3, severity: "low" });
  assert.deepEqual((await read(dev, "my-bugs")).rows.map((b) => b.title), ["Booking is down"]);
  await step(dev, "bugs", down, "fix", { fixedIn: "1.0.1", note: "Wrong address" });
  await refused(403, /Someone else checks a fix/, dev, "POST", `/api/records/bugs/${down}/do/verify`, {});
  await step(qa, "bugs", down, "fail", { note: "Still on phones" });
  await step(dev, "bugs", down, "fix", { fixedIn: "1.0.2" });
  await step(qa, "bugs", down, "verify");
  assert.equal((await show(cto, "bugs", down)).row.status, "closed");
  /* Leaving a bug unfixed takes someone who can approve, and a reason. */
  await refused(403, null, dev, "POST", `/api/records/bugs/${typo}/do/reject`, { note: "Fine" });
  await refused(400, /Why it is not fixed/, qa, "POST", `/api/records/bugs/${typo}/do/reject`, {});
  await step(qa, "bugs", typo, "reject", { note: "It is the client's wording" });
  assert.equal((await list(admin, "bugs", "open=1")).total, 0, "closed and rejected ones are not open");
});

test("a test run goes through its cases, and an acceptance run needs the name of who accepted it", async (t) => {
  const { qa, dev, fe, cto, idOf } = await team(t);
  const add = (title, more) => put(qa, "cases", { title, projectId: "site", ...more });
  const [book, pay] = [await add("A patient can book", { type: "e2e", regression: true }), await add("A patient can pay", { type: "function", regression: true })];
  await add("Fast on a phone", { type: "speed" });
  await put(qa, "cases", { title: "Old flow", projectId: "site", regression: true, status: "retired" });
  const runId = await put(dev, "runs", { title: "Regression", projectId: "site", type: "regression" });
  await refused(403, null, fe, "POST", "/api/more/fill-run", { id: runId });
  assert.equal((await does(qa, "fill-run", { id: runId })).added, 2);
  await refused(409, /in it already/, qa, "POST", "/api/more/fill-run", { id: runId });
  let run = (await show(qa, "runs", runId)).row;
  assert.deepEqual([run.results.map((x) => x.id), run.result, run.passed], [[book, pay], "open", 0]);
  await does(qa, "mark", { id: runId, case: book, r: "pass" });
  assert.deepEqual(await does(qa, "mark", { id: runId, case: pay, r: "fail", note: "Card is refused" }), { passed: 1, failed: 1, result: "failed", work: (await qa("GET", "/api/rev")).data.work });
  await does(qa, "mark", { id: runId, case: pay, r: "pass" });
  run = (await show(qa, "runs", runId)).row;
  assert.deepEqual([run.result, run.passed, run.failed, run.ranOn, run.testerId, run.results[1].note], ["passed", 2, 0, K.today(), await idOf("Hana"), "Card is refused"]);
  /* Editing the run keeps its cases, and numbers typed over them do not count. */
  await put(qa, "runs", { version: run.version, passed: 50, failed: 9 }, runId);
  run = (await show(qa, "runs", runId)).row;
  assert.deepEqual([run.results.length, run.passed, run.failed], [2, 2, 0]);

  const acceptance = await put(cto, "runs", { title: "Client's check", projectId: "site", type: "acceptance", passed: 3 });
  assert.equal((await show(cto, "runs", acceptance)).row.result, "open");
  await put(cto, "runs", { version: 1, acceptedBy: "Dr. Reyes" }, acceptance);
  const accepted = (await show(cto, "runs", acceptance)).row;
  /* A run with an outcome has a day and a person, so it counts. */
  assert.deepEqual([accepted.result, accepted.ranOn, accepted.testerId], ["passed", K.today(), await idOf("Cara")]);
  assert.deepEqual((await read(cto, "quality")).month, { passed: 2, failed: 0 });
});

test("a release cannot skip its checks, and a critical one is approved by the CEO or the CTO", async (t) => {
  const { admin, cto, qa, dev, give, join, look, db, idOf } = await team(t);
  const other = await join("Ben", "qa");
  const id = await put(dev, "releases", { projectId: "site", build: "1.0", risk: "critical" });
  assert.equal((await show(qa, "releases", id)).row.title, "Clinic site 1.0");
  await refused(409, /has a release already/, dev, "POST", "/api/records/releases", { projectId: "site", build: "1.0" });
  await step(dev, "releases", id, "test");
  await refused(403, null, dev, "POST", `/api/records/releases/${id}/do/sign`, {});
  const sign = (call) => take(call, "releases", id, "sign", { note: "All checked" });
  assert.equal((await sign(qa)).data.error, "It cannot be signed off yet. First: what changes is written down, the way back is written down, a test run of it passed, and a regression run and an end-to-end run passed.");
  let { row } = await show(dev, "releases", id);
  await put(dev, "releases", { version: row.version, notes: ["Online booking"], rollback: "Deploy 0.9 again. Gio does it." }, id);
  await put(dev, "runs", { title: "Regression", releaseId: id, type: "regression", passed: 10 });
  const e2e = await put(dev, "runs", { title: "End to end", releaseId: id, type: "e2e", passed: 3, failed: 1 });
  assert.match((await sign(qa)).data.error, /latest run of each kind of test passed and a regression run and an end-to-end run passed/);
  await put(dev, "runs", { version: 1, failed: 0 }, e2e);
  const serious = await put(dev, "bugs", { title: "Double booking", projectId: "site", severity: "high" });
  assert.match((await sign(qa)).data.error, /no critical or high bug is open \(1 is\)/);
  await step(dev, "bugs", serious, "fix");
  await step(qa, "bugs", serious, "verify");
  assert.equal((await sign(qa)).status, 200);

  /* Signed off, the release and its test runs stay as they were. */
  await refused(409, /signed off/, dev, "PATCH", `/api/records/releases/${id}`, { version: 4, rollback: "x" });
  await refused(409, /signed off/, dev, "PATCH", `/api/records/runs/${e2e}`, { version: 2, failed: 5 });
  await refused(409, /signed off/, dev, "POST", "/api/records/runs", { title: "Late", releaseId: id, passed: 1 });
  await refused(409, /signed off/, dev, "DELETE", `/api/records/runs/${e2e}`);
  const me = async (name) => db.read(async (x) => x.userAgain((await x.users()).find((u) => u.name === name)));
  const hana = await me("Hana");
  await assert.rejects(db.write(async (x) => {
    await x.become(hana);
    await x.run("update releases set status = 'approved' where id = ?", id);
  }), /Only the CEO or the CTO/);
  await assert.rejects(db.write(async (x) => {
    await x.become(hana);
    await x.run("update releases set status = 'deployed' where id = ?", id);
  }), /one step at a time/);
  await assert.rejects(db.write(async (x) => {
    await x.become(hana);
    await x.run("update releases set risk = 'normal' where id = ?", id);
  }), /stays as it was/);

  /* Approval: not by who signed off, and for a critical one by the CEO or the CTO. */
  await refused(403, /Only the CEO or the CTO/, other, "POST", `/api/records/releases/${id}/do/approve`, {});
  await give("Cara", "cto", "qa");
  await step(cto, "releases", id, "approve");
  const late = await put(dev, "bugs", { title: "Data shown to others", projectId: "site", severity: "critical" });
  await refused(409, /critical bug is open/, dev, "POST", `/api/records/releases/${id}/do/deploy`, {});
  await step(dev, "bugs", late, "fix");
  await step(qa, "bugs", late, "verify");
  await step(dev, "releases", id, "deploy");
  ({ row } = await show(dev, "releases", id));
  assert.deepEqual([row.status, row.signedBy, row.approvedBy, row.deployedOn], ["deployed", await idOf("Hana"), await idOf("Cara"), K.today()]);
  assert.deepEqual((await read(dev, "release-history")).rows.map((r) => [r.title, r.signedBy, r.approvedBy]), [["Clinic site 1.0", "Hana", "Cara"]]);
  await refused(409, /kept/, admin, "DELETE", `/api/records/releases/${id}`);
  await step(dev, "releases", id, "rollback", { note: "Slow on the server" });
  assert.equal((await read(dev, "quality")).live.length, 0);
  assert.equal((await look("select count(*)::integer as n from approvals where kind = 'releases' and record_id = 1"))[0].n, 4);
});

test("a build machine sends results with a key, and can do nothing else with it", async (t) => {
  const { admin, cto, qa, dev, client, look } = await team(t);
  await refused(403, null, dev, "POST", "/api/more/ci-key", { name: "GitHub", projectId: "site" });
  await refused(400, /project or a product/, qa, "POST", "/api/more/ci-key", { name: "GitHub" });
  const { key } = await does(qa, "ci-key", { name: "GitHub Actions", projectId: "site" });
  assert.match(key, /^izc_[\w-]{43}$/);
  assert.equal((await look("select count(*)::integer as n from ci_keys where hash like '%izc_%'"))[0].n, 0);
  const release = await put(cto, "releases", { projectId: "site", build: "2.0", ownerId: 1 });
  const machine = client();
  const send = (body, token = key) => machine("POST", "/api/ci/results", body, { Authorization: `Bearer ${token}` });
  assert.equal((await send({ passed: 1 }, `${key.slice(0, -1)}x`)).status, 401);
  assert.equal((await machine("POST", "/api/ci/results", { passed: 1 })).status, 401);
  assert.equal((await machine("GET", "/api/records/releases", undefined, { Authorization: `Bearer ${key}` })).status, 401);
  let res = await send({ junit: '<testsuite><testcase name="pays"><failure/></testcase><testcase name="books"/></testsuite>', version: "2.0", type: "e2e" });
  assert.deepEqual([res.status, res.data.passed, res.data.failed, res.data.result, res.data.release], [200, 1, 1, "failed", release], JSON.stringify(res.data));
  const { row } = await show(qa, "runs", res.data.run);
  assert.deepEqual([row.how, row.type, row.build, row.releaseId, row.projectId, row.title], ["automated", "e2e", "2.0", release, "site", "End to end run 2.0"]);
  assert.match(row.about, /Sent with the key "GitHub Actions"\nFailed: pays/);
  res = await send({ passed: 12, version: "9.9", link: "javascript:alert(1)" });
  assert.deepEqual([res.data.result, res.data.release, (await show(qa, "runs", res.data.run)).row.link], ["passed", null, ""]);
  assert.equal((await send({ passed: -1 })).status, 400);
  const { rows } = await read(qa, "ci-keys");
  assert.deepEqual(rows.map((k) => [k.name, k.for, k.by, Boolean(k.usedAt)]), [["GitHub Actions", "Clinic site", "Hana", true]]);
  /* A key of a project that was deleted adds nothing to it. */
  const other = (await does(qa, "ci-key", { name: "Other", projectId: "site" })).key;
  await does(admin, "ci-key-revoke", { id: rows[0].id });
  assert.equal((await send({ passed: 1 })).status, 401);
  assert.equal((await send({ passed: 1 }, other)).status, 200);
  await save(admin, (s) => S.removeProject(s, "site"));
  assert.equal((await send({ passed: 1 }, other)).status, 401);
});

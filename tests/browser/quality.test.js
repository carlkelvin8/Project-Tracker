/* From a release to production: its test cases are marked, QA signs off, someone else approves, and a build machine sends results. */
const { browserTest, until, fits, assert } = require("./help.js");

browserTest("a release goes to production through its test run and two people, and a build machine adds results with a key", async ({ p, setup, join, url }) => {
  await setup();
  const [gio, hana] = [await join("Gio"), await join("Hana")];
  await p.evaluate(async () => {
    const { people } = await (await fetch("/api/state")).json();
    const give = (name, positions) => fetch(`/api/people/${people.find((x) => x.name === name).id}/positions`, { method: "POST", body: JSON.stringify({ positions }) });
    await give("Gio", ["developer"]);
    await give("Hana", ["qa"]);
    await give("Ana", ["ceo"]);
    await fetch("/api/changes", { method: "POST", body: JSON.stringify({ ops: [{ type: "project", row: { id: "site", name: "Clinic site" } }] }) });
  });
  for (const q of [p, gio, hana]) await q.reload();
  const open = async (q, hash, seen) => {
    await q.evaluate((to) => (location.hash = to), hash);
    await q.waitForSelector(seen);
    await until(() => q.locator(".loading").count(), 0);
  };
  const form = (q, name) => q.locator(`#record-form [name="${name}"]`);
  const save = (q) => q.click('#record-form [type="submit"]');
  /* Saves a new record, and opens it from the message that it was added. */
  const add = async (q) => {
    await save(q);
    await q.click('#toast button:has-text("Open")');
  };
  const step = async (q, label, note) => {
    await q.click(`.record button:has-text("${label}")`);
    if (note !== undefined) await q.fill("#step-dialog [name=note]", note);
    await q.click('#step-dialog [type="submit"]');
  };

  /* The developer makes the release and starts testing it. */
  await open(gio, "#/quality/releases", 'button:has-text("Add a release")');
  await gio.click('button:has-text("Add a release")');
  await form(gio, "projectId").selectOption({ label: "Clinic site" });
  await form(gio, "build").fill("1.0");
  await add(gio);
  await gio.waitForSelector('.record h1:has-text("Clinic site 1.0")');
  const releaseUrl = await gio.evaluate(() => location.hash);
  await gio.click('.record button:has-text("Start testing")');
  await gio.waitForSelector('.gate:has-text("Before QA can sign it off")');

  /* QA writes a case, makes a run of it and marks it. A failed one can be changed to passed. */
  await open(hana, "#/quality/cases", 'button:has-text("Add a test case")');
  await hana.click('button:has-text("Add a test case")');
  await form(hana, "title").fill("A patient can book");
  await hana.click('#record-form label:has(input[name="regression"][value="yes"])');
  await form(hana, "projectId").selectOption({ label: "Clinic site" });
  await add(hana);
  await hana.waitForSelector('.record h1:has-text("A patient can book")');
  await open(hana, "#/quality/runs", 'button:has-text("Add a test run")');
  await hana.click('button:has-text("Add a test run")');
  await form(hana, "title").fill("Regression 1.0");
  await hana.fill("#record-form [data-find=releaseId]", "Clinic");
  await hana.click('#record-form [role=option]:has-text("Clinic site 1.0")');
  await add(hana);
  await hana.waitForSelector('.record h1:has-text("Regression 1.0")');
  await hana.click('button:has-text("Add the test cases")');
  const line = hana.locator(".cases li", { hasText: "A patient can book" });
  await line.locator('button:has-text("Failed")').click();
  await hana.waitForSelector('.record .chip:has-text("Failed")');
  await line.locator('button:has-text("Passed")').click();
  await hana.waitForSelector('.record .chip.tone-good:has-text("Passed")');
  await hana.click('.cases button:has-text("Note")');
  await hana.fill("#step-dialog [name=text]", "Tried on a phone too");
  await hana.click('#step-dialog [type="submit"]');
  await hana.waitForSelector('.cases small:has-text("Tried on a phone too")');
  await hana.setViewportSize({ width: 390, height: 844 });
  assert(await fits(hana), "the test run is too wide for a phone");
  await hana.setViewportSize({ width: 1280, height: 800 });

  /* It cannot be signed off until what changes and the way back are written down. */
  await open(hana, releaseUrl, ".record h1");
  await step(hana, "Sign off the testing", "All good");
  await hana.waitForSelector('#step-dialog .form-error:has-text("what changes is written down")');
  await hana.click('#step-dialog [data-act="close"]');
  await open(gio, releaseUrl, ".record h1");
  await gio.click('.record [data-act="edit-record"]');
  await gio.click("#record-tab-0");
  await form(gio, "notes").fill("Online booking");
  await gio.click("#record-tab-1");
  await form(gio, "rollback").fill("Put 0.9 back. Gio does it.");
  await save(gio);
  await gio.waitForSelector('.record:has-text("Put 0.9 back")');
  await hana.reload();
  await step(hana, "Sign off the testing", "All good");
  await hana.waitForSelector('.record .chip:has-text("Passed QA")');

  /* The developer may not approve. The CEO does, and then it is deployed. */
  await gio.reload();
  await gio.waitForSelector('.record .chip:has-text("Passed QA")');
  assert.equal(await gio.locator('button:has-text("Approve the deployment")').count(), 0);
  await open(p, releaseUrl, ".record h1");
  await step(p, "Approve the deployment", "");
  await p.waitForSelector('.record .chip:has-text("Approved to deploy")');
  await gio.reload();
  await step(gio, "Mark as deployed");
  await gio.waitForSelector('.record .chip:has-text("In production")');
  await open(p, "#/quality/overview", ".tiles");
  await p.waitForSelector('.points li:has-text("Clinic site 1.0")');
  await open(p, "#/quality/history", "table.list");
  assert.match(await p.locator("table.list tbody").innerText(), /Clinic site 1\.0.*Hana.*Ana/s);

  /* A report from a test runner is imported on the next release, and a key lets a build send its own. */
  await open(gio, "#/quality/releases", 'button:has-text("Add a release")');
  await gio.click('button:has-text("Add a release")');
  await form(gio, "projectId").selectOption({ label: "Clinic site" });
  await form(gio, "build").fill("1.1");
  await add(gio);
  await gio.waitForSelector('.record h1:has-text("Clinic site 1.1")');
  const [chooser] = await Promise.all([gio.waitForEvent("filechooser"), gio.click('button:has-text("Import test results")')]);
  await chooser.setFiles({ name: "report.xml", mimeType: "text/xml", buffer: Buffer.from('<testsuite><testcase name="books"/><testcase name="pays"/></testsuite>') });
  await gio.click('#step-dialog [type="submit"]');
  await gio.waitForSelector('#toast:has-text("2 tests passed.")');

  await open(p, "#/quality/keys", 'button:has-text("New key")');
  await p.click('button:has-text("New key")');
  await p.fill("#step-dialog [name=name]", "GitHub Actions");
  await p.selectOption("#step-dialog [name=projectId]", { label: "Clinic site" });
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector("#secret-dialog[open]");
  const key = (await p.locator("#secret").innerText()).trim();
  assert.match(key, /^izc_/);
  await p.click('#secret-dialog [data-act="close"]');
  await p.waitForSelector('table.list:has-text("GitHub Actions")');
  const res = await fetch(`${url}api/ci/results`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: JSON.stringify({ version: "1.1", type: "e2e", passed: 5 }) });
  assert.equal(res.status, 200);
  await open(p, "#/quality/runs", 'table.list:has-text("End to end run 1.1")');
  await p.click('button:has-text("Add a test run")');
  await p.click('#record-form [data-act="close"]');
  await open(p, "#/quality/keys", 'table.list:has-text("GitHub Actions")');
  await p.click('button:has-text("Revoke")');
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector('table.list .chip:has-text("Revoked")');
  assert.equal((await fetch(`${url}api/ci/results`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: '{"passed":1}' })).status, 401);
});

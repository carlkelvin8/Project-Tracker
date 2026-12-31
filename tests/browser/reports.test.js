/* Reports, from the first line someone writes to what all of them say together. */
const { browserTest, until, fits, assert } = require("./help.js");
const K = require("../../public/kinds.js");
const S = require("../../public/store.js");

browserTest("someone writes their day, their head sends it back and approves it, and it shows in what all of them say", async ({ p, setup, join, look }) => {
  await setup();
  const fe = await join("Fe");
  const today = K.today();
  await p.evaluate(async (day) => {
    const post = (path, data) => fetch(path, { method: "POST", body: JSON.stringify(data) });
    const { people } = await (await fetch("/api/state")).json();
    for (const [name, position] of [["Ana", "ceo"], ["Fe", "marketing"]]) await post(`/api/people/${people.find((x) => x.name === name).id}/positions`, { positions: [position] });
    const task = (id, title, status) => ({ type: "task", row: { id, projectId: "p", title, owner: "Fe", status } });
    await post("/api/changes", { ops: [{ type: "project", row: { id: "p", name: "Site" } }, task("a", "Pictures of the clinic", "doing"), task("b", "Three posts", "doing")] });
    await post("/api/settings", { key: "firstDay", value: day });
  }, S.addDays(today, -40));
  await look("update holds set since = current_date - 60");

  /* What the tracker knows is there already. The rest is typed right on the page. */
  await fe.reload();
  await fe.click('nav a:has-text("Reports")');
  await fe.click('.strip .today [data-act="start-report"]');
  await fe.waitForSelector(".report-form");
  const box = (name) => fe.locator(`.report-form [name="${name}"]`);
  assert.equal(await box("doing").inputValue(), "Pictures of the clinic (Site)\nThree posts (Site)");
  await box("issues").fill("- Two numbers on the list are wrong");
  await fe.click('[data-act="more-numbers"]');
  await fe.fill('.numbers [name="n-name"]', "Calls");
  await fe.fill('.numbers [name="n-value"]', "twelve");
  await fe.click('.report-form [value="save"]');
  await fe.waitForSelector('.form-error:has-text("needs a number")');
  await fe.fill('.numbers [name="n-value"]', "12");
  await fe.fill('.numbers [name="n-goal"]', "20");
  await fe.click('.report-form [value="save"]');
  await fe.waitForSelector('#toast:has-text("Only you see it")');
  await fe.reload();
  await until(() => box("issues").inputValue(), "Two numbers on the list are wrong");
  assert.deepEqual([await fe.inputValue('.numbers [name="n-value"]'), await fe.inputValue('.numbers [name="n-goal"]')], ["12", "20"]);

  /* A task that is finished in the meantime can be put in, and what was typed stays. */
  await box("next").fill("Call the others");
  await p.evaluate(async () => {
    const { tasks } = await (await fetch("/api/state")).json();
    await fetch("/api/changes", { method: "POST", body: JSON.stringify({ ops: [{ type: "task", row: { ...tasks.find((t) => t.id === "b"), status: "done" } }] }) });
  });
  await fe.waitForSelector(".next [data-act=refill]");
  assert.equal(await box("next").inputValue(), "Call the others");
  await fe.click("[data-act=refill]");
  await until(() => box("done").inputValue(), "Three posts (Site)");
  assert.deepEqual([await box("doing").inputValue(), await box("next").inputValue()], ["Pictures of the clinic (Site)", "Call the others"]);
  await fe.click('.report-form [value="send"]');
  await fe.waitForSelector('.paper .boxes li:has-text("Call the others")');
  assert.equal(await fe.locator(".report-form").count(), 0);

  /* Whoever looks at it */
  await p.evaluate(() => (location.hash = "#/"));
  await p.click('.alert a:has-text("Look at them")');
  await p.click('.report-cards [data-step="back"]');
  await p.fill('#step-dialog [name="note"]', "Which numbers?");
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector('.blank:has-text("Nothing waits for you")');
  await fe.evaluate(() => (location.hash = "#/"));
  await fe.click('.alert a:has-text("Change it")');
  await box("issues").fill("The numbers of Pearl Dental and Kape Lane are wrong");
  await fe.click('.report-form [value="send"]');
  await fe.waitForSelector(".report-form", { state: "detached" });
  await p.click('.report-cards [data-act="approve-reports"]');
  await p.waitForSelector('#toast:has-text("1 report approved")');
  await fe.evaluate(() => (location.hash = "#/reports"));
  await until(() => fe.locator('.strip .today .chip').innerText(), "Approved");

  /* Together, for the day and the week */
  await p.click('.sub a:has-text("All together")');
  await p.waitForSelector('.said:has-text("Pearl Dental") a:has-text("Fe")');
  await p.click('.switch button:has-text("Day")');
  await until(() => p.locator('.chart tr:has-text("Calls") td').first().innerText(), "12");
  await p.selectOption('[data-filter="department"]', { label: "Finance" });
  await until(() => p.locator('.said:has-text("Pearl Dental")').count(), 0);

  /* One that was not sent can be written later, or deleted. */
  await fe.click('.turn [aria-label="The week before"]');
  await until(() => fe.locator(".strip .today").count(), 0);
  await fe.locator('.strip [data-act="start-report"]').first().click();
  await fe.click('[data-act="drop-report"]');
  await fe.waitForSelector('#toast:has-text("Report deleted")');
  await fe.waitForSelector(".strip .today");

  await fe.setViewportSize({ width: 390, height: 844 });
  for (const hash of ["#/reports", "#/reports/reports/1"]) {
    await fe.evaluate((to) => (location.hash = to), hash);
    await until(() => fe.locator(".loading").count(), 0);
    assert(await fits(fe), `${hash} is too wide for a phone`);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await fits(p));
});

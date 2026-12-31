const { browserTest, until, assert } = require("./help.js");
const S = require("../../public/store.js");
const K = require("../../public/kinds.js");

browserTest("the pipeline: from a spreadsheet to a won deal, with its follow-ups and results", async ({ p, setup, url }) => {
  await setup();
  await p.goto(`${url}#/sales/companies`);
  await p.click("a:has-text('From a spreadsheet')");
  const file = "\uFEFFClinic name;Contact Person;E-mail;City\r\n\"Smile; Corner\";Dr. Uy;uy@smile.example;Cebu\r\nBright;;;\r\n;;;\r\n";
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click("[data-act=pick-sheet]")]);
  await chooser.setFiles({ name: "clinics.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
  await p.waitForSelector(".list th:has-text('Smile; Corner')");
  assert.deepEqual(await p.$$eval("[data-column]", (all) => all.filter((s) => s.value !== "").map((s) => s.dataset.column)), ["company", "city", "contact", "email"]);
  await p.fill("[data-sheet=deals]", "Online booking");
  await p.click("[data-act=send-sheet]");
  await p.waitForSelector(".notice:has-text('2 businesses added')");
  assert.match(await p.textContent(".notice"), /1 contact and 2 deals/);

  /* On the board: a free move with the menu, and the end asks what it needs. */
  await p.click('.sub a:has-text("Pipeline")');
  const card = () => p.locator(".board [data-card]:has-text('Smile; Corner')");
  await card().locator("select").selectOption("demo");
  await p.waitForSelector("[data-stage=demo] [data-card]:has-text('Smile; Corner')");
  await card().locator("select").selectOption("won");
  await p.waitForSelector("#step-dialog[open]");
  await p.click("#step-dialog [data-act=close]");
  await card().locator(".task-title").click();

  await p.click("[data-act=log-talk]");
  await p.fill("#record-form .name", "Showed the calendar");
  await p.selectOption("#record-form [name=kind]", "demo");
  await p.fill("#record-form [name=nextOn]", S.addDays(K.today(), 1));
  await p.click("#record-tab-1");
  await p.fill("#record-form [name=nextStep]", "Send the price");
  await p.click("#record-form [type=submit]");
  await p.waitForSelector(".next:has-text('Send the price')");
  assert.match(await p.textContent(".talk"), /Showed the calendar/);
  await p.click("[data-act=later]");
  await p.fill("#step-dialog [name=nextOn]", S.addDays(K.today(), -1));
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".next.late");
  await p.click('nav a:has-text("Sales")');
  await p.click('.sub a:has-text("Follow-ups")');
  await until(async () => /Late 1/.test(await p.textContent("main")));
  await p.click(".follow li:has-text('Send the price') a");

  await p.click(".plan [data-step=win]");
  await p.fill("#step-dialog [name=value]", "45,000");
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".stage-line .now:has-text('Closed won')");
  await p.click(".plan [data-step=onboard]");
  assert.equal(await p.inputValue("#step-dialog [name=project]"), "Online booking");
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".facts-block a:has-text('Online booking')");
  await until(() => p.locator(".part .rows li:has-text('Send the welcome email')").count(), 1);

  await p.click('nav a:has-text("Sales")');
  await p.click('.sub a:has-text("Results")');
  await p.waitForSelector(".tiles div:has-text('Conversion') dd:has-text('100%')");
  const band = p.locator(".chart:has-text('Won and lost') .bands li").last();
  await band.focus();
  assert.match(await p.textContent("#tip"), /Won 1Lost 0/);
  await p.click(".chart:has-text('Won and lost') summary");
  assert.match(await p.textContent(".chart:has-text('Won and lost') tbody tr:last-child"), /10/);
  await p.click("[data-act=period][data-by=week]");
  await p.waitForSelector(".turn b:has-text('Week of')");
  await p.click(".turn [aria-label=Earlier]");
  await p.waitForSelector(".tiles div:has-text('Conversion') dd:has-text('None yet')");
  assert.equal(await p.locator(".turn [aria-label=Later]").isDisabled(), false);
});

const { browserTest, until, assert } = require("./help.js");
const S = require("../../public/store.js");
const K = require("../../public/kinds.js");

browserTest("the checklist for the first day, from an empty page to ready", async ({ p, setup }) => {
  await setup();
  await p.click('nav a:has-text("Settings")');
  await p.click("[data-act=set][data-id=firstDay]");
  await p.fill("#step-dialog [name=firstDay]", S.addDays(K.today(), 4));
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".settings li:has([data-id=firstDay]) span:not(:has-text('Not set'))");
  await p.click('nav a:has-text("Readiness")');
  await p.click("[data-act=usual-items]");
  await p.waitForSelector(".banner h2:has-text('4 days to go')");
  assert.equal(await p.locator(".list tbody tr").count(), 16);
  assert.equal(await p.locator("[data-act=usual-items]").count(), 0);

  /* The state is a menu right in the list. One that needs a document says so. */
  const row = (name) => `tr:has(a:has-text("${name}"))`;
  await p.selectOption(`${row("Website domain")} select`, "done");
  await until(async () => /1 of 16 ready/.test(await p.textContent(".banner .dim span")));
  await p.click("#toast button");
  await until(async () => /0 of 16 ready/.test(await p.textContent(".banner .dim span")));
  await p.selectOption(`${row("Business cards")} select`, "done");
  await until(async () => /needs a document/.test(await p.textContent("#toast")));
  assert.equal(await p.inputValue(`${row("Business cards")} select`), "todo");
  await p.click(`${row("Business cards")} a`);
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click("[data-act=add-record-files]")]);
  await chooser.setFiles({ name: "cards.pdf", mimeType: "application/pdf", buffer: Buffer.from("cards") });
  await p.waitForSelector(".files a:has-text('cards.pdf')");
  await p.click("[data-act=edit-record]");
  await p.selectOption("#record-form [name=status]", "blocked");
  await p.waitForSelector("#record-form [data-field=blocker]:not([hidden])");
  await p.selectOption("#record-form [name=status]", "done");
  assert.equal(await p.isHidden("#record-form [data-field=blocker]"), true);
  await p.click("#record-form [type=submit]");
  await p.waitForSelector(".facts-block .chip:has-text('Ready')");
  await p.click('nav a:has-text("Overview")');
  await p.waitForSelector(".alert:has-text('15 things on the checklist are not ready yet')");
  await p.click(".alert a");
  await p.waitForSelector(".banner");
});

const { browserTest, until, fits, assert } = require("./help.js");

browserTest("mentions and notifications", async ({ p, setup, join }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  const q = await join("Dan");
  await join("Dana");
  await until(() => p.evaluate(() => document.querySelector("#bell-count").textContent), "");

  /* Picking a name with the keyboard */
  await p.click('nav a:has-text("My tasks")');
  await p.click('.row-title:has-text("Write the product page copy")');
  await p.click("#tab-activity");
  await p.click("[name=comment]");
  await p.keyboard.type("Hi @da");
  await until(() => p.locator("#mentions li").count(), 2);
  await p.keyboard.press("Escape");
  assert(await p.isVisible("#task-dialog"), "Escape closes the list and not the form");
  await p.keyboard.type("n");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("ArrowUp");
  await p.keyboard.press("Enter");
  assert.equal(await p.inputValue("[name=comment]"), "Hi @Dan ");
  await p.keyboard.type("please check");
  assert(await p.isHidden("#mentions"));
  await p.click("#task-form [type=submit]");

  /* Dan hears of it at once, and opening it marks it read */
  await q.waitForSelector("#toast >> text=Ana mentioned you in");
  await until(() => q.textContent("#bell-count"), "1");
  assert.match(await q.title(), /^\(1\) /);
  await q.click("#bell");
  await q.waitForSelector(".inbox .new");
  assert.equal(await q.textContent(".inbox .at"), "@Dan");
  await q.setViewportSize({ width: 390, height: 844 });
  assert(await fits(q));
  await q.click("[data-act=open-notice]");
  await q.waitForSelector("#log .at");
  await until(() => q.evaluate(() => document.querySelector("#bell-count").textContent), "");
  await q.click("[name=comment]");
  await q.keyboard.type("@");
  await q.click('#mentions li:has-text("Ana")');
  await q.keyboard.type("done");
  assert(await fits(q));
  await q.click("#task-form [type=submit]");
  await until(() => p.textContent("#bell-count"), "1");
  await p.click("#bell");
  await p.click("[data-act=seen-all]");
  await until(() => p.locator(".inbox .new").count(), 0);
});

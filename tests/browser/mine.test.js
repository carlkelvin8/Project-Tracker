const { browserTest, until, fits, assert } = require("./help.js");

browserTest("my tasks follow who is signed in", async ({ p, setup, join }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  await p.click('nav a:has-text("My tasks")');
  await p.waitForSelector('.group:has-text("Overdue") >> text=Write the product page copy');
  await p.click("[data-act=new-task]");
  assert.equal(await p.inputValue("#task-form [name=owner]"), "Ana");
  await p.fill("#task-form .name", "Call the printer");
  await p.click("#task-form [type=submit]");
  await p.waitForSelector('.group:has-text("No date") >> text=Call the printer');

  const q = await join("Dan");
  await q.click('nav a:has-text("My tasks")');
  await q.waitForSelector("text=Nothing is waiting for you");
  await p.click('.row-title:has-text("Call the printer")');
  await p.fill("#task-form [name=owner]", "dan");
  await p.click("#task-form [type=submit]");
  await q.waitForSelector("text=Call the printer");
  await until(() => p.locator("text=Call the printer").count(), 0);
  await q.setViewportSize({ width: 390, height: 844 });
  assert(await fits(q));
});

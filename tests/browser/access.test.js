const { browserTest, until, fits, assert } = require("./help.js");

browserTest("a project only some people see", async ({ p, setup, join }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  const q = await join("Ben");
  await join("Cy");
  await q.click('.nav-projects a:has-text("Booking app")');
  await p.click('.nav-projects a:has-text("Booking app")');
  await until(async () => (await p.evaluate(() => fetch("/api/state").then((r) => r.json()))).people.length, 3);
  await p.reload();
  await p.click("[data-act=edit-project]");
  await until(() => p.textContent("#access-words"), "everyone");
  await p.click('#access label:has-text("Cy")');
  assert.equal(await p.textContent("#access-words"), "Cy and admins");
  assert(!(await p.isChecked("#access input[value='']")));
  await p.click("#project-form [type=submit]");
  await p.waitForSelector(".facts >> text=Seen by Cy and admins");

  /* It leaves Ben's screen while he looks at it */
  await q.waitForSelector("text=Project not found");
  assert.equal(await q.locator('.nav-projects a:has-text("Booking app")').count(), 0);
  await q.click('.nav-projects a:has-text("Website")');
  await q.click("[data-act=edit-project]");
  assert(await q.isHidden("#access-field"));

  /* Only people who can see it are offered after @ */
  await p.click(".task-title");
  await p.click("#tab-activity");
  await p.click("[name=comment]");
  await p.keyboard.type("@");
  assert.deepEqual(await p.locator("#mentions li").allTextContents(), ["Cy"]);
  await p.click("#task-form [data-act=close]");

  await p.setViewportSize({ width: 390, height: 844 });
  await p.click("[data-act=edit-project]");
  assert(await fits(p));
  await p.click('#access label:has-text("Everyone")');
  assert(!(await p.isChecked('#access label:has-text("Cy") input')));
  await p.click("#project-form [type=submit]");
  await q.waitForSelector('.nav-projects a:has-text("Booking app")', { state: "attached" });
});

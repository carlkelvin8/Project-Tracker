const { browserTest, until, assert } = require("./help.js");

browserTest("two people work at once", async ({ p, page, url, setup }) => {
  await p.goto(url + "#/setup/abc");
  await p.waitForSelector("#gate-form");
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  await p.click('nav a:has-text("People")');
  await p.click("[data-act=new-person]");
  await p.fill("#person-form [name=name]", "Ben");
  await p.fill("#person-form [name=email]", "ana@example.com");
  await p.waitForTimeout(50);
  await p.click("#person-form [type=submit]");
  await until(() => p.textContent("#person-form .form-error"), "Someone already uses that email address.");
  await p.fill("#person-form [name=email]", "ben@example.com");
  await p.click("#person-form [type=submit]");
  await p.waitForSelector("#secret-dialog[open]");
  const pw = await p.textContent("#secret");
  await p.click("#secret-dialog [data-act=close]");
  const q = await page({ viewport: { width: 390, height: 844 } });
  await q.goto(url);
  await q.waitForSelector("#gate-form");
  await q.fill("[name=email]", "ben@example.com");
  await q.fill("[name=password]", "wrong");
  await q.click("[type=submit]");
  await until(() => q.textContent(".gate-error"), "That email and password do not match.");
  await q.fill("[name=password]", pw);
  await q.click("#gate-form [type=submit]");
  await q.waitForSelector("[name=current]");
  await q.fill("[name=current]", pw);
  await q.fill("[name=next]", "password2");
  await q.click("#gate-form [type=submit]");
  await q.waitForSelector(".card");
  await q.setViewportSize({ width: 1280, height: 800 });
  assert.equal(await q.locator('nav a:has-text("People")').count(), 0);
  assert(await q.isHidden("#import"));
  /* live */
  await p.click('.nav-projects a:has-text("Website")');
  await q.click('.nav-projects a:has-text("Website")');
  await q.selectOption("[data-move=ex-4]", "done");
  await p.waitForSelector("[data-column=done] [data-task=ex-4]");
  /* conflict */
  await p.click('.task-title:has-text("Photograph")');
  await q.click('.task-title:has-text("Photograph")');
  await q.fill("#task-form .name", "Ben version");
  await q.click("#task-form [type=submit]");
  await p.waitForSelector('.task-title:has-text("Ben version")', { state: "attached" });
  await p.fill("#task-form .name", "Ana version");
  await p.click("#task-form [type=submit]");
  await until(async () => /in the meantime/.test(await p.textContent("#task-form .form-error")));
  assert.equal(await p.inputValue("#task-form .name"), "Ana version");
  await p.click("#task-form [type=submit]");
  await q.waitForSelector('.task-title:has-text("Ana version")');
  /* member can't delete project */
  await q.click("[data-act=edit-project]");
  assert(await q.isHidden("[data-act=delete-project]"));
  await q.click("#project-form [data-act=close]");
  /* typing in search survives live update */
  await q.click('nav a:has-text("All tasks")');
  await q.fill("[data-filter=query]", "hosting");
  await q.keyboard.press("Home");
  await q.keyboard.press("ArrowRight");
  await p.selectOption("[data-move=ex-4]", "todo");
  await q.waitForTimeout(400);
  await q.keyboard.type("X");
  assert.equal(await q.inputValue("[data-filter=query]"), "hXosting");
  /* remove access kicks out */
  await p.click('nav a:has-text("People")');
  await p.click("[data-act=person-off]");
  await q.waitForSelector("#gate-form");
  await p.click("[data-act=logout]");
  await p.waitForSelector("#gate-form");
});

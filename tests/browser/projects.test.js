const { browserTest, until, assert } = require("./help.js");

browserTest("projects, tasks, undo, backups as JSON, and phones", async ({ p, setup }) => {
  await setup();
  await p.click("main [data-act=new-project]");
  await p.fill("#project-form [name=name]", "<img src=x onerror=alert(1)>");
  await p.selectOption("[name=from]", "template:website");
  await p.click("#project-form [type=submit]");
  await until(() => p.textContent("h1"), "<img src=x onerror=alert(1)>");
  assert.equal(await p.locator(".task").count(), 6);
  await p.click("[data-act=edit-project]");
  await p.click("[data-act=delete-project]");
  await p.waitForSelector(".first");
  await p.click("#toast button");
  await p.waitForSelector(".card");
  await p.click(".card");
  await until(() => p.locator(".task").count(), 6);
  await p.click("[data-act=edit-project]");
  await p.click("[data-act=delete-project]");
  await p.waitForSelector(".first");
  await p.click("[data-act=example]");
  await p.click(".card");
  await p.click("[data-column=review] .add");
  await p.fill("#task-form .name", "New one");
  await p.keyboard.press("Enter");
  await until(() => p.locator("[data-column=review] .task").count(), 2);
  await p.dragAndDrop("[data-column=review] .task:nth-child(2)", "[data-column=done] .task:nth-child(1)", {
    targetPosition: { x: 40, y: 5 },
  });
  await until(() => p.textContent("[data-column=done] .task:first-child .task-title"), "New one");
  await p.reload();
  await until(
    async () => (await p.locator(".task").count()) && p.textContent("[data-column=done] .task:first-child .task-title"),
    "New one",
  );
  await p.selectOption("[data-move=ex-weekly]", "done");
  await until(async () => /next one is due/.test(await p.textContent("#toast")));
  assert.equal(await p.locator('.task-title:has-text("weekly update")').count(), 2);
  await p.click("#toast button");
  await until(() => p.locator('.task-title:has-text("weekly update")').count(), 1);
  await p.click('.task-title:has-text("pre-order form")');
  await p.click("#tab-checklist");
  await p.click("[data-act=add-item]");
  await p.keyboard.type("Four");
  await p.click("#tab-links");
  await p.fill("[name=links]", "nope");
  await p.click("#task-form [type=submit]");
  assert(await p.isVisible("#task-dialog"));
  await p.fill("[name=links]", "https://example.com/a");
  await p.click("#tab-activity");
  await p.fill("[name=comment]", "Hello");
  await p.click("#task-form [type=submit]");
  await p.waitForSelector("text=2 of 4 checked");
  await p.waitForSelector("text=1 comment");
  await p.click('.task-title:has-text("pre-order form")');
  await p.click("#tab-activity");
  await p.click("[data-act=remove-comment]");
  await p.click("#task-form [type=submit]");
  await until(() => p.locator("text=1 comment").count(), 0);
  const [d] = await Promise.all([p.waitForEvent("download"), p.click("[data-act=export]")]);
  const f = await d.path();
  await p.setInputFiles("#file", { name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await until(async () => /not a tracker/.test(await p.textContent("#toast")));
  await p.setInputFiles("#file", f);
  await until(async () => /already here/.test(await p.textContent("#toast")));
  await p.click("[data-act=password]");
  await p.fill("[name=current]", "bad-one1");
  await p.fill("[name=next]", "password3");
  await p.click("#password-form [type=submit]");
  await until(() => p.textContent("#password-form .form-error"), "The current password is not right.");
  await p.fill("[name=current]", "password1");
  await p.click("#password-form [type=submit]");
  await until(async () => /Password changed/.test(await p.textContent("#toast")));
  await p.setViewportSize({ width: 390, height: 844 });
  for (const h of ["#/", "#/p/ex-site", "#/tasks", "#/calendar", "#/r/ex-site", "#/people"]) {
    await p.evaluate((h) => (location.hash = h), h);
    await p.waitForTimeout(80);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), h);
  }
  await p.click(".more");
  assert(await p.isVisible("[data-act=logout]"));
  const q = await p.context().newPage();
  await q.goto(require("node:url").pathToFileURL(require("node:path").join(__dirname, "../../public/index.html")).href);
  assert.match(await q.textContent("h1"), /at its own address/);
});

const { browserTest, until, assert } = require("./help.js");
const fs = require("node:fs");

browserTest("backups are made, downloaded and restored", async ({ p, setup, dir }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  await p.click('nav a:has-text("Backups")');
  await p.waitForSelector("text=None yet");
  await p.click("[data-act=backup-now]");
  await p.waitForSelector("[data-act=restore]");
  const [d] = await Promise.all([p.waitForEvent("download"), p.click(".people a")]);
  assert.match(d.suggestedFilename(), /^tracker-2026.*manual\.db$/);
  assert.equal(
    fs
      .readFileSync(await d.path())
      .subarray(0, 6)
      .toString(),
    "SQLite",
  );
  await p.click('.nav-projects a:has-text("Website")');
  await p.click("[data-act=edit-project]");
  await p.click("[data-act=delete-project]");
  await until(() => p.locator(".card").count(), 2);
  await p.click('nav a:has-text("Backups")');
  await p.click("[data-act=restore]");
  await p.waitForSelector("#restore-dialog[open]");
  assert.match(await p.textContent("#restore-what"), /3 projects and 12 tasks\. There are 2 projects/);
  await p.click("#restore-form [type=submit]");
  await p.waitForSelector("text=Made before a restore");
  assert.equal(await p.locator(".nav-projects a").count(), 3);
  fs.renameSync(dir + "/b", dir + "/gone");
  await p.click("[data-act=backup-now]");
  await until(async () => /did not work/.test(await p.textContent("#toast")));
  await p.reload();
  await p.click('nav a:has-text("Backups")');
  await p.waitForSelector("text=None yet");
  await p.click('nav a:has-text("Overview")');
  await p.waitForSelector('.alert:has-text("last backup failed")');
  fs.renameSync(dir + "/gone", dir + "/b");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.evaluate(() => (location.hash = "#/backups"));
  await p.waitForSelector("[data-act=restore]");
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

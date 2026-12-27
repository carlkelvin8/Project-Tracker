const { browserTest, assert } = require("./help.js");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const START = path.join(__dirname, "../../start.js");

browserTest("an admin who is locked out gets back in", async ({ p, setup, dir }) => {
  await setup();
  await p.click('nav a:has-text("People")');
  await p.waitForSelector("text=You are the only admin");
  await p.click("[data-act=logout]");
  await p.click("summary");
  await p.waitForTimeout(700);
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  /* separate process, while the server holds the database open */
  const r = spawnSync(process.execPath, [START, "recover"], {
    env: { ...process.env, DB_FILE: dir + "/t.db" },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  const pw = /Password\s+(\S+)/.exec(r.stdout)[1];
  await p.fill("#gate-form [name=email]", "ana@example.com");
  await p.fill("#gate-form [name=password]", pw);
  await p.click("#gate-form [type=submit]");
  await p.fill("#gate-form [name=current]", pw);
  await p.fill("#gate-form [name=next]", "brandnew1");
  await p.click("#gate-form [type=submit]");
  await p.waitForSelector(".first [data-act=new-project]");
  const n = spawnSync(process.execPath, [START, "recover"], {
    env: { ...process.env, DB_FILE: dir + "/none.db" },
    encoding: "utf8",
  });
  assert.equal(n.status, 1);
  assert(!require("node:fs").existsSync(dir + "/none.db"));
});

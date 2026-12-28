const { browserTest, until, assert } = require("./help.js");
const fs = require("node:fs");

browserTest("files are added, opened and removed", async ({ p, setup }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.click(".card");
  const f = (name, n = 2000) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.alloc(n, 65) });
  await p.click('.task-title:has-text("Homepage")');
  await p.click("#tab-links");
  await p.setInputFiles("#new-files", [
    {
      name: "layout.webp",
      mimeType: "image/webp",
      buffer: fs.readFileSync(require("node:path").join(__dirname, "../../public/assets/izi/izi-working.webp")),
    },
    f("<i>brief.pdf", 2500000),
    f("big.zip", 10485761),
  ]);
  assert.match(await p.textContent("#task-form .form-error"), /big\.zip/);
  assert.equal(await p.locator("#files li").count(), 2);
  await p.click("#task-form [type=submit]");
  await p.waitForSelector("#task-dialog", { state: "hidden" });
  await p.waitForSelector("text=2 files");
  await p.click('.task-title:has-text("Homepage")');
  assert.equal(await p.textContent("#tab-links small"), "3");
  await p.click("#tab-links");
  const [n] = await Promise.all([p.context().waitForEvent("page"), p.click('#files a:has-text("layout")')]);
  await n.waitForLoadState();
  assert((await n.evaluate(() => document.images[0].naturalWidth)) > 0);
  await n.close();
  const [d] = await Promise.all([p.waitForEvent("download", { timeout: 6000 }), p.click('#files a:has-text("brief")')]);
  assert.match(d.suggestedFilename(), /brief/);
  assert.equal(fs.statSync(await d.path()).size, 2500000);
  await p.click("[data-act=remove-file] >> nth=0");
  await p.click("#task-form [data-act=close]");
  await p.waitForSelector("text=2 files");
  await p.click('.task-title:has-text("Homepage")');
  await p.click("#tab-links");
  await p.click("[data-act=remove-file] >> nth=0");
  await p.click("#task-form [type=submit]");
  await p.waitForSelector("text=1 file");
  /* new task + failing upload: no lost work, no doubled comment */
  await p.route("**/files?name=*", (r) => r.abort());
  await p.click(".page-head [data-act=new-task]");
  await p.fill("#task-form .name", "Fresh");
  await p.click("#tab-activity");
  await p.fill("[name=comment]", "once");
  await p.click("#tab-links");
  await p.setInputFiles("#new-files", f("a.txt"));
  await p.click("#task-form [type=submit]");
  await until(async () => /was not added/.test(await p.textContent("#task-form .form-error")));
  await p.unroute("**/files?name=*");
  await p.click("#task-form [type=submit]");
  await p.waitForSelector("#task-dialog", { state: "hidden" });
  assert.equal(await p.locator('.task-title:has-text("Fresh")').count(), 1);
  await p.waitForSelector('.task:has-text("Fresh"):has-text("1 file")');
  await p.click('.task-title:has-text("Fresh")');
  assert.equal(await p.textContent("#tab-activity small"), "1");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click("#tab-links");
  assert(
    await p.evaluate(() => {
      const d = document.querySelector("#task-dialog");
      return d.scrollWidth <= d.clientWidth;
    }),
    "wide",
  );
});

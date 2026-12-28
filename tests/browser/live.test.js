const { browserTest, assert } = require("./help.js");

browserTest("a page left alone keeps up by itself, and asks less when nobody uses it", async ({ page, url, setup, p }) => {
  await setup();
  const q = await page({ slow: true });
  let asked = 0;
  q.on("request", (request) => (asked += request.url().endsWith("/api/rev") ? 1 : 0));
  await q.clock.install();
  await q.goto(url);
  await q.fill("#gate-form [name=email]", "ana@example.com");
  await q.fill("#gate-form [name=password]", "password1");
  await q.click("#gate-form [type=submit]");
  await q.waitForSelector(".first [data-act=new-project]");
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  await q.clock.runFor(5000);
  await q.waitForSelector(".card");

  /* Ten minutes without a touch */
  asked = 0;
  for (let i = 0; i < 20; i++) {
    const answer = q.waitForResponse("**/api/rev", { timeout: 1000 }).catch(() => {});
    await q.clock.runFor(30000);
    await answer;
    await q.waitForTimeout(20);
  }
  assert(asked >= 15 && asked <= 32, `asked ${asked} times`);
});

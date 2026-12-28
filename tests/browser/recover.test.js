const { browserTest, assert } = require("./help.js");

browserTest("an admin who is locked out gets back in", async ({ p, setup, db }) => {
  await setup();
  await p.click('nav a:has-text("People")');
  await p.waitForSelector("text=You are the only admin");
  await p.click("[data-act=logout]");
  await p.click("summary");
  await p.waitForTimeout(700);
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  const { password: pw } = await db.recover();
  await p.fill("#gate-form [name=email]", "ana@example.com");
  await p.fill("#gate-form [name=password]", pw);
  await p.click("#gate-form [type=submit]");
  await p.fill("#gate-form [name=current]", pw);
  await p.fill("#gate-form [name=next]", "brandnew1");
  await p.click("#gate-form [type=submit]");
  await p.waitForSelector(".first [data-act=new-project]");
});

"use strict";
const assert = require("node:assert/strict");
const { browserTest } = require("./help.js");

browserTest("the guide shows on the first visit, points at each part, and can be opened again", async ({ page, url }) => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 740 }]) {
    const p = await page({ guide: true, viewport });
    await p.goto(`${url}#/setup/abc`);
    if (await p.locator("#gate-form [name=code]").count()) {
      await p.fill("#gate-form [name=name]", "Ana");
      await p.fill("#gate-form [name=email]", "ana@example.com");
      await p.fill("#gate-form [name=password]", "password1");
    } else {
      await p.goto(url);
      await p.fill("#gate-form [name=email]", "ana@example.com");
      await p.fill("#gate-form [name=password]", "password1");
    }
    await p.click("#gate-form [type=submit]");
    await p.waitForSelector("dialog.tour[open]");
    const titles = [];
    for (;;) {
      titles.push(await p.textContent("#tour-title"));
      const box = await p.locator(".tour-card").boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, titles.at(-1));
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/tour-${viewport.width}-${titles.length}.png` });
      const done = (await p.textContent('[data-tour="next"]')) === "Done";
      await p.click('[data-tour="next"]');
      if (done) break;
    }
    assert.ok(titles.includes(viewport.width > 500 ? "Overview" : "Menu"), titles.join());
    await p.reload();
    await p.waitForSelector("#nav a", { state: "attached" });
    assert.equal(await p.locator("dialog.tour[open]").count(), 0);
    if (viewport.width < 500) await p.click(".more");
    await p.click("#show-guide");
    await p.waitForSelector("dialog.tour[open]");
    await p.keyboard.press("Escape");
    await p.waitForSelector("dialog.tour", { state: "hidden" });
  }
});

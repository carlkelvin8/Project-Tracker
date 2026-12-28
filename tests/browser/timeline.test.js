const { browserTest, until, fits, assert } = require("./help.js");
const S = require("../../public/store.js");

browserTest("the timeline: drag to reschedule, undo, zoom", async ({ p, setup }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  await p.click('nav a:has-text("Timeline")');
  await p.waitForSelector(".gantt");
  const task = (id) => p.evaluate(async (id) => (await (await fetch("/api/state")).json()).tasks.find((t) => t.id === id), id);
  const drag = async (selector, days, width = 26) => {
    const el = p.locator(selector);
    const box = await el.boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.mouse.move(box.x + box.width / 2 + days * width, box.y + box.height / 2, { steps: 4 });
    await p.mouse.up();
  };
  const was = await task("ex-1");
  await drag("[data-bar=ex-1]", 2);
  await p.waitForSelector("#toast >> text=Build the pre-order form:");
  const moved = await task("ex-1");
  assert.deepEqual([moved.start, moved.due], [S.addDays(was.start, 2), S.addDays(was.due, 2)]);
  assert(await p.isHidden("#task-dialog"), "a drag is not a click");
  await p.click("#toast button");
  await until(async () => (await task("ex-1")).due, was.due);
  await drag("[data-bar=ex-1] [data-part=due]", 3);
  await until(async () => (await task("ex-1")).due, S.addDays(was.due, 3));
  assert.equal((await task("ex-1")).start, was.start);

  /* The view stays where it was after a change, and a click still opens the task */
  await p.evaluate(() => (document.querySelector(".gantt").scrollLeft = 55));
  await p.click("[data-bar=ex-0]");
  await p.fill("#task-form [name=start]", S.addDays(was.due, 30));
  await p.click("#task-form [type=submit]");
  assert(await p.isVisible("#task-dialog"), "it cannot start after it is due");
  await p.fill("#task-form [name=start]", "");
  await p.click("#task-form [type=submit]");
  await until(async () => (await task("ex-0")).start, "");
  assert.equal(await p.evaluate(() => document.querySelector(".gantt").scrollLeft), 55);

  await p.click("[data-zoom=months]");
  await p.click("[data-act=line-finished]");
  assert.equal(await p.locator("[data-bar=ex-5]").count(), 0);
  await p.selectOption("#line-project", "ex-app");
  await until(() => p.locator(".gantt section").count(), 1);
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await fits(p));
});

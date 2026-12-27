const { browserTest, until, assert } = require("./help.js");

browserTest("comments show who wrote them", async ({ p, setup, join }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  const q = await join("Ben");
  const say = async (w, t) => {
    await w.click(".card");
    await w.click('.task-title:has-text("Homepage")');
    await w.click("#tab-activity");
    await w.fill("[name=comment]", t);
    await w.click("#task-form [type=submit]");
    await w.waitForSelector("#task-dialog", { state: "hidden" });
  };
  await say(p, "Client prefers option B");
  await say(q, "Done, please check the footer");
  await q.selectOption("[data-move=ex-4]", "done");
  await until(() => q.locator("[data-column=done] [data-task=ex-4]").count(), 1);
  await q.click('.task-title:has-text("Homepage")');
  await q.click("#tab-activity");
  assert.equal(await q.locator("[data-act=remove-comment]").count(), 1);
  await until(() => p.locator("[data-column=done] [data-task=ex-4]").count(), 1);
  await p.click('.task-title:has-text("Homepage")');
  await p.click("#tab-activity");
  assert.equal(await p.locator("[data-act=remove-comment]").count(), 2);
});

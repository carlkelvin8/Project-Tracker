const { browserTest, until, assert } = require("./help.js");

/* Neither page asks for news here, so each still shows what was there before the other's change. */
browserTest("two people change one task before their pages know", async ({ p, setup, join }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  const q = await join("Ben", { slow: true });
  await q.click('.nav-projects a:has-text("Website")');
  await q.route("**/api/rev", (route) => route.abort());
  const task = (w) => w.evaluate(async () => (await (await fetch("/api/state")).json()).tasks.find((t) => t.title.startsWith("Homepage")));
  const save = async (w) => {
    await w.click("#task-form [type=submit]");
    await w.waitForSelector("#task-dialog", { state: "hidden" });
  };

  /* Ben has the form open while Ana changes the status, the owner and says something. */
  await q.click('.task-title:has-text("Homepage")');
  await p.click('.nav-projects a:has-text("Website")');
  await p.click('.task-title:has-text("Homepage")');
  await p.fill("#task-form [name=owner]", "Cy");
  await p.click("#tab-activity");
  await p.fill("[name=comment]", "From Ana");
  await save(p);
  await q.click("#tab-notes");
  await q.fill("#task-form [name=notes]", "Notes by Ben");
  await q.click("#tab-activity");
  await q.fill("[name=comment]", "From Ben");
  await save(q);
  const both = await task(p);
  assert.deepEqual([both.owner, both.notes, both.log.filter((e) => e.comment).map((e) => e.comment).slice(-2)], ["Cy", "Notes by Ben", ["From Ana", "From Ben"]]);

  /* Quick changes go on top of the other's. */
  const { id } = both;
  await p.selectOption(`[data-move=${id}]`, "review");
  await until(async () => (await task(p)).status, "review");
  await q.selectOption(`[data-move=${id}]`, "done");
  await until(async () => (await task(p)).status, "done");
  assert.equal(await q.textContent("#toast"), "");
});

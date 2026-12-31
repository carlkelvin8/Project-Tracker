/* Goals, from setting one to seeing how far it is. */
const { browserTest, until, fits, assert } = require("./help.js");
const K = require("../../public/kinds.js");

browserTest("a goal is set with a target, noted by whoever answers for it, and measured by the tracker when it can be", async ({ p, setup, join }) => {
  await setup();
  const gio = await join("Gio");
  const today = K.today();
  await p.evaluate(async () => {
    const post = (path, data) => fetch(path, { method: "POST", body: JSON.stringify(data) });
    const { people } = await (await fetch("/api/state")).json();
    await post(`/api/people/${people.find((x) => x.name === "Gio").id}/positions`, { positions: ["developer"] });
    await post("/api/changes", { ops: [{ type: "project", row: { id: "p", name: "Site" } }, { type: "task", row: { id: "a", projectId: "p", title: "Booking page", owner: "Gio", status: "doing" } }] });
  });
  await p.reload();

  /* Typed in by hand, in percent, for Gio to answer for. It is this year's and due today, whatever day this runs. */
  await p.click('nav a:has-text("Goals")');
  await p.click('.blank button:has-text("New goal")');
  const form = (name) => p.locator(`#record-form [name="${name}"]`);
  await form("title").fill("Answer support the same day");
  await form("year").fill(today.slice(0, 4));
  await form("due").fill(today);
  await p.click('#record-form label:has-text("Percent")');
  assert.equal(await form("target").getAttribute("placeholder"), "A percent, like 90");
  await form("target").fill("90");
  await form("ownerId").selectOption({ label: "Gio" });
  await p.click('#record-form [role=tab]:has-text("More")');
  await form("startValue").fill("60");
  await p.click('#record-form [type="submit"]');
  await p.click('.goal a:has-text("Answer support the same day")');
  await p.waitForSelector('.goal-now:has-text("No numbers yet")');
  assert.match(await p.locator(".goal-now .goal-figures").innerText(), /Nothing yet of 90%, from 60%/);

  /* The one who answers for it notes where it stands. */
  await gio.reload();
  await gio.click('nav a:has-text("Goals")');
  await gio.click('.goal a:has-text("Answer support the same day")');
  assert.equal(await gio.locator('[data-act="step"]').count(), 0);
  await gio.click('button:has-text("Add a note")');
  await gio.fill('#record-form [name="value"]', "75");
  await gio.click('#record-form [type="submit"]');
  await gio.waitForSelector('.goal-now .goal-figures:has-text("75%")');
  await gio.waitForSelector('.goal-now .chip:has-text("On the way")');
  await gio.waitForSelector('.part td:has-text("75%")');

  /* What the tracker can count, it counts by itself. What is in pesos is not for everyone. */
  await p.click('nav a:has-text("Goals")');
  await p.click('.page-head button:has-text("New goal")');
  await form("title").fill("Finish the booking page");
  await form("year").fill(today.slice(0, 4));
  await form("due").fill(today);
  await form("measure").selectOption({ label: "Tasks finished" });
  assert.equal(await p.locator('#record-form [data-field="unit"]').isHidden(), true);
  await form("target").fill("1");
  await p.click('#record-form [type="submit"]');
  await p.click('.goal a:has-text("Finish the booking page")');
  await p.waitForSelector('.goal-now:has-text("Counted by the tracker")');
  await p.click('nav a:has-text("Goals")');
  await p.click('.page-head button:has-text("New goal")');
  await form("title").fill("Collect the first million");
  await form("year").fill(today.slice(0, 4));
  await form("due").fill(today);
  await p.click('#record-form label:has-text("Pesos")');
  await form("target").fill("1,000,000");
  await p.click('#record-form [type="submit"]');
  await p.waitForSelector('.goal:has-text("₱1,000,000")');

  await gio.click('nav a:has-text("Goals")');
  const titles = () => gio.locator(".goal h3").allInnerTexts().then((list) => list.sort().join(", "));
  await until(titles, "Answer support the same day, Finish the booking page");
  await gio.waitForSelector('.goal:has-text("Finish the booking page") .chip:has-text("Behind")');
  await gio.evaluate(async () => {
    const { tasks } = await (await fetch("/api/state")).json();
    await fetch("/api/changes", { method: "POST", body: JSON.stringify({ ops: [{ type: "task", row: { ...tasks[0], status: "done" } }] }) });
  });
  await gio.waitForSelector('.goal:has-text("Finish the booking page") .chip:has-text("Reached")');
  await gio.waitForSelector('.banner:has-text("2 of 2 goals on track")');
  await gio.setViewportSize({ width: 390, height: 800 });
  assert.ok(await fits(gio));
});

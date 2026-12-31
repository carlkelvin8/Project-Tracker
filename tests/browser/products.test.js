const { browserTest, until, assert } = require("./help.js");
const NEXT = new Date().getUTCFullYear() + 1;

browserTest("a product from an idea to the roadmap: tabs, what it still needs, its launch list", async ({ p, setup, join }) => {
  await setup();
  await p.evaluate(() => fetch("/api/people/1/positions", { method: "POST", body: JSON.stringify({ positions: ["ceo"] }) }));
  await p.reload();
  await p.click('nav a:has-text("Products")');
  await p.click(".blank [data-act=new-record]");
  await p.fill("#record-form .name", "Booking");
  await p.fill("#record-form [name=rank]", "1");
  await p.fill("#record-form [name=launchOn]", `${NEXT}-05-14`);
  await p.click("#record-form [type=submit]");
  await p.click("#toast button");
  await p.waitForSelector(".record h1:has-text('Booking')");
  assert.match(await p.textContent(".gate h2"), /Before it can be approved 0 of 4/);
  /* The line shows where it stands. Its next point takes the step. */
  await p.click(".stage-line button:has-text('Market research')");
  await p.waitForSelector(".stage-line .now:has-text('Market research')");

  const tab = (name) => p.click(`.record .sub a:has-text("${name}")`);
  await tab("Milestones");
  await p.click(".part [data-act=new-record]");
  await p.fill("#record-form .name", "First version");
  await p.fill("#record-form [name=due]", `${NEXT}-02-26`);
  await p.click("#record-form [type=submit]");
  await p.waitForSelector(".part tbody tr:has-text('First version')");
  await tab("Backlog");
  await p.click(".part [data-act=new-record]");
  await p.fill("#record-form .name", "Pick a time");
  await p.click("#record-form [name=first][value=yes] + span");
  /* The milestone is picked by typing part of its name. */
  await p.fill("#record-form [data-find=milestoneId]", "firs");
  await p.click("#found-milestoneId li:has-text('First version')");
  await p.click("#record-form [type=submit]");
  await p.waitForSelector(".part tbody tr:has-text('Pick a time')");
  await p.selectOption(".part tbody select", "done");
  await tab("Launch list");
  await p.click("[data-act=usual-launch]");
  await until(() => p.locator(".part tbody tr").count(), 9);
  assert.equal(await p.locator("[data-act=usual-launch]").count(), 0);
  await p.goBack();
  await p.waitForSelector(".part tbody tr:has-text('Pick a time')");

  await p.click('nav a:has-text("Products")');
  await p.click('.sub a:has-text("Roadmap")');
  await p.waitForSelector(`h1:has-text('Roadmap ${NEXT}')`); /* The year in which the next thing is planned */
  await p.click(`[data-act=roadmap-year][data-id='${NEXT + 1}']`);
  await p.waitForSelector(`h1:has-text('Roadmap ${NEXT + 1}')`);
  await p.click(`[data-act=roadmap-year][data-id='${NEXT}']`);
  await p.waitForSelector(".roadmap td[data-label=Q1]:has-text('First version')");
  assert.match(await p.textContent(".roadmap td[data-label=Q2]"), /Launch/);
  assert.match(await p.textContent(".roadmap tbody th"), /1 of 1 in the first version done/);
  const ben = await join("Ben");
  await ben.click('nav a:has-text("Products")');
  await ben.waitForSelector(".list a:has-text('Booking')");
  assert.equal(await ben.locator("[data-act=new-record]").count(), 0);
});

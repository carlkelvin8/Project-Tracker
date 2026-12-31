const { browserTest, until, assert } = require("./help.js");
const K = require("../../public/kinds.js");

browserTest("marketing: a post from the calendar to its numbers, approved by someone else, and the report", async ({ p, setup, join }) => {
  await setup();
  const dan = await join("Dan");
  assert.equal(await p.evaluate(async () => (await fetch("/api/people/2/positions", { method: "POST", body: JSON.stringify({ positions: ["cmo"] }) })).status), 200);

  /* A day in the calendar opens the form with that day in it, on the company's clock. */
  await p.click('nav a:has-text("Marketing")');
  await p.click('.sub a:has-text("Calendar")');
  await p.click(".today .day");
  assert.equal(await p.inputValue("#record-form [name=postAt]"), `${K.today()}T09:00`);
  await p.fill("#record-form .name", "Ten missed calls a day");
  await p.fill("#record-form [name=words]", "How many calls did you miss today?");
  await p.click("#record-form [type=submit]");
  await p.click(".today .event:has-text('Ten missed calls a day')");
  assert.match(await p.textContent(".facts-block"), /9:00/);
  await p.click(".plan [data-step=ask]");
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".alert.soft:has-text('waits for approval')");

  /* Dan hears of it, and approves. */
  await dan.goto(p.url());
  await dan.reload();
  await dan.click(".plan [data-step=approve]");
  await dan.waitForSelector(".stage-line .now:has-text('Approved')");

  await p.click(".plan [data-step=post]");
  assert.match(await p.inputValue("#step-dialog [name=postedAt]"), new RegExp(`^${K.today()}T`));
  await p.fill("#step-dialog [name=link]", "https://facebook.example/1");
  await p.click("#step-dialog [type=submit]");
  await p.click(".plan [data-step=count]");
  await p.fill("#step-dialog [name=reach]", "1,200");
  await p.fill("#step-dialog [name=reactions]", "31");
  await p.fill("#step-dialog [name=clicks]", "9");
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".tiles div:has-text('People who saw it') dd:has-text('1,200')");
  await p.click("[data-act=reuse]");
  await p.click("#step-dialog label:has-text('LinkedIn')");
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".part:has-text('Made from this') td:has-text('LinkedIn')");

  /* What it should bring stands next to what it brought. */
  await p.click('nav a:has-text("Marketing")');
  await p.click('.sub a:has-text("Work plans")');
  await p.click(".page-head [data-act=new-record]");
  await p.fill("#record-form .name", "This month");
  await p.fill("#record-form [name=startOn]", K.today());
  await p.fill("#record-form [name=endOn]", K.today());
  await p.click("#record-tab-2");
  await p.fill("#record-form [name=aimPosts]", "4");
  await p.click("#record-form [type=submit]");
  await p.click(".list a:has-text('This month')");
  await p.waitForSelector(".tiles div:has-text('Posts') dd:has-text('1of 4')");

  await p.click('nav a:has-text("Marketing")');
  await p.click('.sub a:has-text("Report")');
  await p.click("[data-act=period][data-by=day]");
  await p.waitForSelector(".tiles div:has-text('Engagement') dd:has-text('40')");
  await until(() => p.locator(".pieces li:has-text('40 reactions and clicks from 1,200')").count(), 1);
  assert.equal(await p.locator(".list tr:has-text('Facebook')").count(), 1);
});

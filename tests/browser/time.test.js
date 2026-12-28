const { browserTest, until, fits, assert } = require("./help.js");
const fs = require("node:fs");

browserTest("time: a timer, typed time, the timesheet and its download", async ({ p, setup }) => {
  await setup();
  await p.click("[data-act=example]");
  await p.waitForSelector(".card");
  await p.click('.nav-projects a:has-text("Booking app")');
  await p.click('.task-title:has-text("Sketch")');
  await p.fill("[name=estimate]", "soon");
  await p.click("#task-form [type=submit]");
  assert(await p.isVisible("#task-dialog"));
  await p.fill("[name=estimate]", "1.5h");
  await p.click("#tab-time");
  await p.click("#timer-button");
  await until(() => p.textContent("#timer-button"), "Stop the timer, 0:00");
  await p.fill("#time-amount", "whenever");
  await p.press("#time-amount", "Enter");
  await until(async () => /Write the time like/.test(await p.textContent("#task-form .form-error")));
  await p.fill("#time-amount", "1:15");
  await p.fill("#time-note", "=1+1");
  await p.press("#time-note", "Enter");
  await p.waitForSelector("#times li");
  assert.equal(await p.inputValue("#time-amount"), "");
  /* Typed, but not added: saving the task takes it along */
  await p.fill("#time-amount", "30m");
  await p.click("#task-form [type=submit]");
  await p.waitForSelector("#task-dialog", { state: "hidden" });
  await until(() => p.textContent(".task:has-text('Sketch') .due.late"), "1h 45m of 1h 30m");

  /* The timer stays in sight and stops from anywhere */
  await p.reload();
  await until(() => p.textContent("#timer [data-act=open-timer]"), "Sketch the booking flow");
  await p.click("#timer >> text=Stop");
  await p.waitForSelector("#toast >> text=Less than a minute is not counted");
  assert(await p.isHidden("#timer"));

  await p.click('nav a:has-text("Time") >> text=/^Time$/');
  await until(() => p.textContent("tfoot td:last-child"), "1h 45m");
  const [download] = await Promise.all([p.waitForEvent("download"), p.click("[data-act=sheet-csv]")]);
  const csv = fs.readFileSync(await download.path(), "utf8");
  assert.match(csv, /"Ana","Example Clinic","Booking app","Sketch the booking flow","'=1\+1","1.25"/);
  await p.click("[data-kind=month]");
  await p.waitForSelector("tfoot");
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await fits(p));
  await p.click(".timesheet [data-act=edit-task]");
  await p.click("#times li:has-text('30m') button");
  await until(() => p.locator("#times li").count(), 1);
  assert(await fits(p));
  await p.click("#task-form [data-act=close]");
  await p.click("[data-act=sheet-step][data-step='1']");
  await p.waitForSelector("text=No time here yet");
});

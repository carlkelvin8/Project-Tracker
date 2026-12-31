/* News and meetings, the way people use them. */
const { browserTest, until, fits, assert } = require("./help.js");
const K = require("../../public/kinds.js");
const S = require("../../public/store.js");

browserTest("a memo is written, approved, read, and a meeting ends in minutes and tasks", async ({ p, setup, join, look }) => {
  await setup();
  const fe = await join("Fe");
  await join("Bea");
  await p.evaluate(async () => {
    const post = (path, data) => fetch(path, { method: "POST", body: JSON.stringify(data) });
    const { people } = await (await fetch("/api/state")).json();
    for (const [name, position] of [["Ana", "ceo"], ["Bea", "coo"], ["Fe", "marketing"]]) await post(`/api/people/${people.find((x) => x.name === name).id}/positions`, { positions: [position] });
    await post("/api/changes", { ops: [{ type: "project", row: { id: "p", name: "Internal" } }] });
  });
  await p.reload();
  await p.click('nav a:has-text("News and meetings")');

  /* A memorandum with a confirmation */
  await p.click('.page-head [data-act="new-record"]');
  await p.fill("#record-form .name", "Working from home");
  await p.click('#record-form label:has-text("Memorandum")');
  await p.click('#record-form [data-field="confirm"] label:has-text("Yes")');
  await p.fill("#record-form textarea", "Two days a week.");
  await p.click('#record-form [type="submit"]');
  await p.click('.waiting a:has-text("Working from home")');
  await p.click('.record [data-step="approve"]');
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector(`.memo:has-text("Memorandum ${K.today().slice(0, 4)}-001")`);
  assert.equal(await p.locator(".who li").count(), 3);

  /* Fe reads it on the first page */
  await fe.waitForSelector('.bulletin .unread:has-text("Working from home")');
  await fe.click('.bulletin [data-act="read-news"]');
  await until(() => fe.locator(".bulletin").count(), 0);
  await until(() => p.locator(".who .ok").count(), 1);

  /* A regular meeting is planned once. It shows on the calendar of everyone in it. */
  await p.evaluate(() => (location.hash = "#/office/series"));
  await p.click('main [data-act="new-record"]');
  await p.fill("#record-form .name", "Weekly meeting");
  await p.fill('#record-form [name="firstAt"]', `${S.addDays(K.today(), 1)}T09:00`);
  await p.selectOption('#record-form [name="leadId"]', { label: "Ana (you)" });
  await p.selectOption('#record-form [name="notesId"]', { label: "Fe" });
  await p.click('#record-form [data-field="people"] label:has-text("Bea")');
  await p.fill('#record-form [name="agenda"]', "Numbers\nWhat is in the way");
  await p.click('#record-form [type="submit"]');
  await fe.evaluate(() => (location.hash = "#/office/meetings"));
  await until(() => fe.locator(".meets li").count(), 5);
  await fe.click('.meets li:first-child [data-answer="no"]');
  await fe.fill('#step-dialog [name="reason"]', "At the dentist");
  await fe.click('#step-dialog [type="submit"]');
  await until(() => fe.locator('.meets li:first-child [data-answer="no"][aria-pressed="true"]').count(), 1);

  /* It took place. Fe notes who came, writes the minutes, and shares them. Earlier today in Manila, so that this year's
     attendance has it on the first night of January too. */
  await look("update meetings set start_at = greatest(now() - interval '3 hours', date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila') where id = 1");
  await fe.evaluate(() => (location.hash = "#/office/meetings/1"));
  await fe.reload();
  await fe.click('[data-act="all-came"]');
  await until(() => fe.locator('.came [aria-pressed="true"]').allInnerTexts().then((all) => all.join()), "Came,Excused,Came");
  await fe.click('[data-act="use-agenda"]');
  assert.equal(await fe.inputValue('.minutes [name="notes"]'), "Numbers\n- \n\nWhat is in the way\n- ");
  await fe.fill('.minutes [name="notes"]', "Three clinics answered.");
  await fe.fill('.minutes [name="decisions"]', "Call them this week");
  /* What was typed stays when something else changes the page in the meantime. */
  await p.evaluate(() => fetch("/api/records/events", { method: "POST", body: JSON.stringify({ title: "Clinic fair", kind: "event", startOn: new Date().toISOString().slice(0, 10) }) }));
  await fe.waitForTimeout(300);
  assert.equal(await fe.inputValue('.minutes [name="notes"]'), "Three clinics answered.");
  await fe.click('.minutes [type="submit"]');
  await until(() => fe.locator(".gate .ok").count(), 2);
  await fe.click('[data-act="new-task"][data-source="meetings:1"]');
  await fe.fill('#task-form [name="title"]', "Call the three clinics");
  await fe.click('#task-form [type="submit"]');
  await fe.waitForSelector('.part .row:has-text("Call the three clinics")');
  /* What was typed and not saved yet goes along. */
  await fe.fill('.minutes [name="decisions"]', "Call them this week\nSend them prices");
  await fe.click('[data-step="share"]');
  await fe.click('#step-dialog [type="submit"]');
  await fe.waitForSelector('.words:has-text("Call them this week"):has-text("Send them prices")');
  assert.equal(await fe.locator(".minutes").count(), 0);

  /* The next one of the series shows what is still open. */
  await fe.evaluate(() => (location.hash = "#/office/meetings/2"));
  await fe.waitForSelector('.part:has-text("Still open from before") .row:has-text("Call the three clinics")');
  assert.equal(await fe.locator(".before a").count(), 1);
  const [file] = await Promise.all([fe.waitForEvent("download"), fe.click('[data-act="calendar-file"]')]);
  const text = require("node:fs").readFileSync(await file.path(), "utf8");
  assert(/^BEGIN:VCALENDAR\r\n[\s\S]+DTSTART:\d{8}T010000Z\r\n[\s\S]+SUMMARY:Weekly meeting\r\n[\s\S]+END:VCALENDAR\r\n$/.test(text) && text.split("\r\n").every((line) => Buffer.byteLength(line) <= 75), text);
  await fe.click('nav a:has-text("News and meetings")');
  await fe.click('.sub a:has-text("Action items")');
  await fe.waitForSelector('.row:has-text("Call the three clinics")');
  await fe.click('.sub a:has-text("Attendance")');
  await until(() => fe.locator(".list tbody tr").count(), 3);

  /* The calendar, with a kind put away and back; and on a phone */
  await fe.click('.sub a:has-text("Calendar")');
  await until(() => fe.locator('.event:has-text("Clinic fair")').count(), 1);
  await fe.click('.toggles button:has-text("Holidays")');
  await until(() => fe.locator('.event:has-text("Clinic fair")').count(), 0);
  await fe.click('.toggles button:has-text("Holidays")');
  await until(() => fe.locator('.event:has-text("Clinic fair")').count(), 1);
  /* Someone who cannot change things for the company can say when they are away. */
  await fe.click('.page-head [data-act="new-record"]');
  assert.equal(await fe.locator('#record-form [name="kind"]').count(), 0);
  await fe.fill('#record-form [name="startOn"]', K.today());
  await fe.click('#record-form [type="submit"]');
  await until(() => fe.locator('.event:has-text("Fe: Away")').count(), 1);
  await fe.setViewportSize({ width: 390, height: 844 });
  for (const hash of ["#/office/calendar", "#/office/meetings", "#/office/meetings/2", "#/"]) {
    await fe.evaluate((to) => (location.hash = to), hash);
    await until(() => fe.locator(".loading").count(), 0);
    assert(await fits(fe), `${hash} is too wide for a phone`);
  }
});

/* Support as it goes: a ticket, the client's own page, a fix checked by someone else, and their rating. */
const { browserTest, until, fits, faint, assert } = require("./help.js");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

browserTest("a ticket goes to the client's own page and back, is checked by QA, told, rated, and production access is approved", async ({ p, page, setup, join, url }) => {
  await setup();
  const [sam, hana] = [await join("Sam"), await join("Hana")];
  await p.evaluate(async () => {
    const { people } = await (await fetch("/api/state")).json();
    const give = (name, positions) => fetch(`/api/people/${people.find((x) => x.name === name).id}/positions`, { method: "POST", body: JSON.stringify({ positions }) });
    await give("Sam", ["support"]);
    await give("Hana", ["qa"]);
    await give("Ana", ["ceo"]);
    await fetch("/api/records/companies", { method: "POST", body: JSON.stringify({ name: "Smile Dental" }) });
  });
  for (const q of [p, sam, hana]) await q.reload();
  const open = async (q, hash, seen) => {
    await q.evaluate((to) => (location.hash = to), hash);
    await q.waitForSelector(seen);
    await until(() => q.locator(".loading").count(), 0);
  };
  const pick = async (q, name, words) => {
    await q.fill(`#record-form [data-find=${name}]`, words);
    await q.click(`#record-form [role=option]:has-text("${words}")`);
  };
  const add = async (q) => {
    await q.click('#record-form [type="submit"]');
    await q.click('#toast button:has-text("Open")');
  };
  /* With `fill`, the step asks for something first. */
  const step = async (q, label, fill) => {
    await q.click(`.record button:has-text("${label}")`);
    if (!fill) return;
    for (const [name, value] of Object.entries(fill)) await q.fill(`#step-dialog [name=${name}]`, value);
    await q.click('#step-dialog [type="submit"]');
    await q.waitForSelector("#step-dialog", { state: "hidden" });
  };

  /* A ticket taken by phone, then acknowledged */
  await open(sam, "#/support/tickets", 'button:has-text("Add a ticket")');
  await sam.click('button:has-text("Add a ticket")');
  await sam.fill('#record-form [name="title"]', "Reminders are not sent");
  await pick(sam, "companyId", "Smile Dental");
  await sam.click('#record-form label:has(input[name="priority"][value="high"])');
  await add(sam);
  await sam.waitForSelector('.record h1:has-text("Reminders are not sent")');
  await sam.waitForSelector('.next:has-text("Answer by")');
  const ticketUrl = await sam.evaluate(() => location.hash);
  await step(sam, "Acknowledge");
  await sam.waitForSelector('.next:has-text("Solve by")');

  /* The client's link, made from the ticket */
  await sam.click('.next button:has-text("Make their link")');
  await sam.fill("#step-dialog [name=name]", "Front desk");
  await sam.click('#step-dialog [type="submit"]');
  await sam.waitForSelector("#secret-dialog[open]");
  const link = (await sam.locator("#secret").innerText()).trim();
  assert.match(link, /\/help\.html#izh_[\w-]{43}$/);
  await sam.click('#secret-dialog [data-act="close"]');
  await sam.waitForSelector('.next:has-text("their own page")');

  /* The client, who has no account, on a phone */
  const client = await page({ viewport: { width: 390, height: 844 } });
  const refusals = [];
  client.on("console", (message) => message.type() === "error" && !/status of (401|404)/.test(message.text()) && refusals.push(message.text()));
  await client.goto(link.replace(/^https?:\/\/[^/]+\//, url));
  await client.waitForSelector('.requests:has-text("Reminders are not sent")');
  await client.click('button:has-text("Report a problem")');
  await client.fill('[name="title"]', "Booking page is blank");
  await client.fill('[name="about"]', "Since this morning, on every phone.");
  await client.click('label:has-text("Work has stopped")');
  await client.fill('[name="name"]', "Rosa");
  await client.setInputFiles('[name="pictures"]', { name: "blank page.png", mimeType: "image/png", buffer: PNG });
  await client.click('button[type="submit"]');
  await client.waitForSelector('.said:has-text("Sent. We will answer here.")');
  await client.waitForSelector('.pictures button:has-text("blank page.png")');
  await client.waitForSelector('.chip:has-text("Received")');
  assert(await fits(client), "the client's page is too wide for a phone");
  const [download] = await Promise.all([client.waitForEvent("download"), client.click('.pictures button:has-text("blank page.png")')]);
  assert.equal(download.suggestedFilename(), "blank page.png");

  /* Support sees it first on the list, comments, and shows only what is for the client. */
  await open(sam, "#/support/overview", ".tiles");
  await open(sam, "#/support/tickets", 'table.list:has-text("Booking page is blank")');
  await sam.click('table.list a:has-text("Booking page is blank")');
  await sam.waitForSelector('.record h1:has-text("Booking page is blank")');
  await sam.waitForSelector('.files:has-text("from the client")');
  const blankUrl = await sam.evaluate(() => location.hash);
  await step(sam, "Acknowledge");
  await sam.waitForSelector('.next:has-text("Solve by")');
  await sam.fill(".remark textarea", "Probably the certificate");
  await sam.click('.remark button[type="submit"]');
  await sam.waitForSelector('.remarks li:has-text("Probably the certificate")');
  await sam.fill(".remark textarea", "We are on it, thank you for the picture.");
  await sam.check('.remark input[name="shared"]');
  await sam.click('.remark button[type="submit"]');
  await sam.waitForSelector('.remarks li.shared:has-text("We are on it")');

  await client.reload();
  await client.waitForSelector('.thread li.ours:has-text("We are on it")');
  assert.equal(await client.locator("text=Probably the certificate").count(), 0);
  await client.fill('[data-form="reply"] [name="body"]', "Thank you, waiting.");
  await client.click('[data-form="reply"] button[type="submit"]');
  await client.waitForSelector('.thread li:has-text("Thank you, waiting.")');

  /* Solved, checked by QA, then the client is told and rates it. */
  await step(sam, "Mark as solved", { resolution: "Renewed the certificate" });
  await sam.waitForSelector('.next:has-text("Someone else checks")');
  await open(hana, blankUrl, ".record h1");
  await step(hana, "Checked: it works");
  await hana.waitForSelector('.next:has-text("Tell the client now")');
  await sam.reload();
  await step(sam, "Tell the client", { message: "It is fixed. Please try again." });
  await client.reload();
  await client.waitForSelector('.chip.tone-good:has-text("Solved")');
  await client.click('.stars label:has(input[value="5"])');
  await client.click('[data-form="rate"] button[type="submit"]');
  await client.waitForSelector('text=You rated this 5 of 5');
  await client.click('button:has-text("All requests")');
  await client.waitForSelector('.requests:has-text("Booking page is blank")');
  await client.emulateMedia({ colorScheme: "dark" });
  await client.reload();
  await client.waitForSelector(".requests");
  assert.deepEqual((await client.evaluate(faint)).found, []);
  /* Their rating arrives on the ticket before support closes it. */
  await until(() => sam.locator(".facts-block div", { hasText: "Their rating" }).locator("dd").innerText(), "5");
  await step(sam, "Close it");
  await sam.waitForSelector('.record .chip:has-text("Closed")');

  /* Access to production: Sam asks, the CEO approves. */
  await open(sam, "#/support/grants", 'button:has-text("Add an access to production")');
  await sam.click('button:has-text("Add an access to production")');
  await sam.fill('#record-form [name="title"]', "Booking database");
  await sam.fill('#record-form [name="expiresOn"]', await sam.evaluate(() => window.Store.addDays(window.Kinds.today(), 3)));
  await sam.fill('#record-form [name="reason"]', "Check the reminder log");
  await add(sam);
  await sam.waitForSelector('.record h1:has-text("Booking database")');
  const grantUrl = await sam.evaluate(() => location.hash);
  await open(p, grantUrl, ".record h1");
  await step(p, "Approve");
  await p.waitForSelector('.record .chip:has-text("Approved")');
  await open(p, "#/support/grants", '.quiet-text:has-text("1 access in force")');

  /* A revoked link stops opening. */
  await open(sam, "#/support/links", 'table.list:has-text("Front desk")');
  await sam.click('button:has-text("Revoke")');
  await sam.click('#step-dialog [type="submit"]');
  await sam.waitForSelector('table.list .chip:has-text("Revoked")');
  await client.reload();
  await client.waitForSelector('.blank:has-text("This link does not work any more")');
  assert.deepEqual(refusals, []);
  await open(sam, ticketUrl, '.next:has-text("no page of their own")');
});

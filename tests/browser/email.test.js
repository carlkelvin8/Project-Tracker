const { browserTest, until, fits, faint, assert } = require("./help.js");
const K = require("../../public/kinds.js");

browserTest("email: a mailbox, a campaign from its people to the answers, and the page to stop it all", async ({ p, page, url, setup, join, look, outbox }) => {
  await setup();
  const fe = await join("Fe");
  const post = (q, path, body) => q.evaluate(async ([to, data]) => {
    const res = await fetch(to, { method: "POST", body: JSON.stringify(data) });
    return { status: res.status, ...(await res.json()) };
  }, [path, body]);
  assert.equal((await post(p, "/api/people/1/positions", { positions: ["cmo"] })).status, 200);
  assert.equal((await post(p, "/api/people/2/positions", { positions: ["marketing"] })).status, 200);
  await post(p, "/api/settings", { key: "companyAddress", value: "1 Rizal Street, Cebu City" });
  for (const [business, name] of [["Smile Corner", "Lea Santos"], ["Bright Dental", "Rey Cruz"]]) {
    const { id } = await post(p, "/api/records/companies", { name: business, city: "Cebu", origin: "Their website" });
    await post(p, "/api/records/contacts", { name, callName: `Dr. ${name.split(" ")[1]}`, companyId: id, email: `${name.split(" ")[0].toLowerCase()}@clinic.test` });
  }
  await post(p, "/api/records/contacts", { name: "Nobody Known", email: "nobody@clinic.test" });

  /* The mailbox: its password is typed once, and a test goes out right after. */
  await p.reload();
  await p.click('nav a:has-text("Email")');
  await p.click('.sub a:has-text("Mailboxes")');
  await p.click(".page-head [data-act=new-record]");
  await p.fill("#record-form .name", "Fe Ramos");
  await p.fill("#record-form [name=address]", "fe@izi.test");
  await p.fill("#record-form [name=host]", "smtp.izi.test");
  await p.click("#record-form [type=submit]");
  await p.click(".list a:has-text('Fe Ramos')");
  await p.click(".plan [data-act=mailbox-password]");
  assert.equal(await p.getAttribute("#step-dialog [name=password]", "type"), "password");
  await p.fill("#step-dialog [name=password]", "s3cret words");
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector(".facts-block .chip:has-text('Works')");
  assert.deepEqual(outbox.map((m) => [m.to.address, m.subject]), [["ana@example.com", "Your mailbox works"]]);
  await p.waitForSelector("li:has-text('Turn on DKIM')");

  /* A campaign, with words put in at the cursor */
  await fe.reload();
  await fe.click('nav a:has-text("Email")');
  await fe.click(".page-head [data-act=new-record]");
  await fe.fill("#record-form .name", "January");
  await fe.click("#record-form [data-find=mailboxId]");
  await fe.click("#found-mailboxId li:has-text('Fe Ramos')");
  await fe.fill("#record-form [name=startAt]", `${K.today()}T00:01`);
  await fe.selectOption("#record-form [name=ownerId]", { label: "Fe (you)" });
  await fe.fill("#record-form [name=subject]", "Calls at {business}");
  await fe.fill("#record-form [name=body]", "Good day, .\n\n{line}\n\nHow many calls do you miss in a week?");
  await fe.evaluate(() => document.querySelector("#record-form [name=body]").setSelectionRange(10, 10));
  await fe.click("#record-panel-0 [data-word='{name}']");
  assert.match(await fe.inputValue("#record-form [name=body]"), /^Good day, \{name\}\./);
  await fe.click("#record-tab-1");
  await fe.fill("#record-form [name=second]", "One more thought, {name}.");
  await fe.click("#record-form [type=submit]");
  await fe.click(".list a:has-text('January')");
  await fe.waitForSelector(".paper-text:has-text('Good day, Dr. Santos.')");
  await fe.waitForSelector(".gate li:not(.ok):has-text('Someone to write to')");

  /* Its people: whoever cannot get it cannot be ticked, and says why. */
  await fe.click(".next a:has-text('Choose people')");
  await fe.waitForSelector("tr:has-text('Nobody Known'):has-text('It does not say where their details come from') input:disabled");
  await fe.check("[data-pick=all]");
  await until(() => fe.innerText(".foot-bar p"), "2 people chosen");
  await fe.click(".foot-bar .btn");
  await fe.fill("tr:has-text('Lea Santos') [data-line]", "I saw your new branch in Mandaue.");
  await fe.press("tr:has-text('Lea Santos') [data-line]", "Tab");
  await until(() => look("select line from recipients order by id").then((rows) => rows.map((r) => r.line).filter(Boolean).join()), "I saw your new branch in Mandaue.");
  await fe.click("tr:has-text('Lea Santos') a:has-text('See it')");
  await fe.waitForSelector(".paper-text:has-text('I saw your new branch in Mandaue.')");
  assert.match(await fe.innerText(".paper"), /Calls at Smile Corner[\s\S]*Fe Ramos[\s\S]*1 Rizal Street, Cebu City/);
  await fe.selectOption("[data-filter=as]", { label: "Rey Cruz" });
  await fe.waitForSelector(".paper-text:has-text('Good day, Dr. Cruz.')");
  await fe.click(".switch button:has-text('After 7 days')");
  await fe.waitForSelector(".paper-text:has-text('One more thought, Dr. Cruz.')");
  await until(() => fe.locator(".gate:has-text('Before it can go out') li:not(.ok)").count(), 0);
  await fe.click(".plan [data-step=ask]");
  await fe.click("#step-dialog [type=submit]");
  await fe.waitForSelector(".alert.soft:has-text('waits for approval')");
  assert.equal(outbox.length, 1, "nothing went out yet");

  /* Ana approves, and the emails are on their way at once. */
  await p.goto(fe.url().split("?")[0]);
  await p.click(".plan [data-step=approve]");
  await until(() => outbox.length, 3);
  await p.waitForSelector(".tiles div:has-text('Emails sent') dd:has-text('2')");

  /* One answers, the other uses the link. */
  await fe.goto(`${fe.url().split("?")[0]}?part=recipients`);
  await fe.click("tr:has-text('Lea Santos') [data-act=step]");
  await fe.click("#step-dialog label:has-text('Interested') >> nth=0");
  await fe.fill("#step-dialog [name=said]", "Call me on Friday.");
  await fe.click("#step-dialog [type=submit]");
  await fe.waitForSelector("tr:has-text('Lea Santos') .chip:has-text('Interested')");
  const stranger = await page({ viewport: { width: 390, height: 844 }, colorScheme: "dark", reducedMotion: "reduce" });
  await stranger.goto(outbox.find((m) => m.to.address === "rey@clinic.test").stop.replace("https://tracker.test/", url));
  assert.match(stranger.url(), /\/stop\.html\?/);
  assert.equal((await look("select count(*)::integer as n from suppressions"))[0].n, 0, "looking alone changes nothing");
  assert.deepEqual((await stranger.evaluate(faint)).found, []);
  assert(await fits(stranger));
  await stranger.click("button");
  await stranger.waitForSelector("h1:has-text('Done')");
  assert.match(await stranger.innerText("#words"), /^r••@clinic\.test gets no more/);
  await fe.waitForSelector("tr:has-text('Rey Cruz') .chip:has-text('Wants no emails')");

  /* The numbers, and an email to one person that starts from a template */
  await fe.click('.crumbs a:has-text("Campaigns")');
  await fe.click('.sub a:has-text("Results")');
  await fe.waitForSelector(".tiles div:has-text('Interested') dd:has-text('1')");
  assert.equal(await fe.locator(".list tr:has-text('January') td:has-text('2 (100%)')").count(), 1, "both answered");
  await post(fe, "/api/records/templates", { name: "Thank you", use: "reply", subject: "Friday with {business}", body: "Thank you, {name}. I call on Friday." });
  await fe.click('nav a:has-text("Sales")');
  await fe.click('.sub a:has-text("Contacts")');
  await fe.click(".list a:has-text('Lea Santos')");
  await fe.click(".plan [data-act=write-email]");
  assert.equal(await fe.inputValue("#record-form [data-find=contactId]"), "Lea Santos");
  await fe.click("#record-form [data-find=templateId]");
  await fe.click("#found-templateId li:has-text('Thank you')");
  await until(() => fe.inputValue("#record-form .name"), "Friday with Smile Corner");
  assert.equal(await fe.inputValue("#record-form [name=body]"), "Thank you, Dr. Santos. I call on Friday.");
  await fe.click("#record-form [type=submit]");
  await fe.click(".plan [data-step=send]");
  await until(() => outbox.at(-1).subject, "Friday with Smile Corner");
  await fe.waitForSelector(".facts-block .chip:has-text('Sent, no answer yet')");
  assert.equal(outbox.at(-1).stop, "", "who wrote to us before knows us");
});

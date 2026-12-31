const { browserTest, until, assert } = require("./help.js");

browserTest("a record is added, changed, talked about, found and deleted", async ({ p, setup, join }) => {
  await setup();
  const ben = await join("Ben");
  await p.evaluate(() => fetch("/api/people/2/positions", { method: "POST", body: JSON.stringify({ positions: ["coo"] }) }));
  await p.click('nav a:has-text("Team")');
  await p.click('.sub a:has-text("Responsibilities")');
  await p.click(".blank [data-act=new-record]");
  await p.click("#record-form [type=submit]");
  assert.match(await p.textContent("#record-form .form-error"), /Fill in "Responsibility"/);
  assert.equal(await p.evaluate(() => document.activeElement.name), "title");
  await p.keyboard.type("Permits");
  await p.selectOption("#record-form [name=ownerId]", { label: "Ben" });

  /* A department is picked by typing, and what is not in the list stops the form */
  await p.fill("[data-find=departmentId]", "tech");
  await p.waitForSelector(".found li");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#record-dialog[open]").count(), 1, "Escape closes only the list");
  await p.click("#record-form [type=submit]");
  assert.match(await p.textContent("#record-form .form-error"), /Pick "tech" from the list/);
  await p.fill("[data-find=departmentId]", "Tech");
  await p.waitForSelector('.found li:has-text("Technology")');
  await p.keyboard.press("Enter");
  assert.equal(await p.inputValue("[data-find=departmentId]"), "Technology");
  await p.click("#record-form [type=submit]");
  await p.waitForSelector('.list a:has-text("Permits")');
  assert.match(await p.textContent(".list tbody tr"), /Ben\s*Technology/);

  /* The new owner hears of it, and goes there from the notification */
  await until(() => ben.textContent("#bell-count"), "1");
  await ben.click("#bell");
  assert.match(await ben.textContent(".inbox button"), /Ana gave you\s*Permits/);
  await ben.click(".inbox button");
  await ben.waitForSelector(".record h1");
  await until(() => ben.textContent("#bell-count"), "");
  await ben.fill(".remark textarea", "Renewal is due. @A");
  await ben.press(".remark textarea", "Enter");
  assert.equal(await ben.inputValue(".remark textarea"), "Renewal is due. @Ana ");
  await ben.click(".remark [type=submit]");
  await ben.waitForSelector(".remarks li");
  assert.equal(await ben.inputValue(".remark textarea"), "");

  /* What Ana was typing stays while the page updates under it */
  await until(() => p.textContent("#bell-count"), "1");
  await p.click('.list a:has-text("Permits")');
  await p.fill(".remark textarea", "Half a sen");
  await ben.evaluate(() => fetch("/api/records/duties/1/remarks", { method: "POST", body: JSON.stringify({ body: "One more" }) }));
  await p.waitForSelector(".remarks li:nth-child(2)");
  assert.equal(await p.inputValue(".remark textarea"), "Half a sen");
  assert.equal(await p.evaluate(() => document.activeElement.tagName), "TEXTAREA");

  /* Both change it at once: other fields stay together, the same field asks */
  await p.click("[data-act=edit-record]");
  await ben.click("[data-act=edit-record]");
  await ben.fill("#record-form [name=about]", "From Ben");
  await ben.click("#record-form [type=submit]");
  await ben.waitForSelector(".words:has-text('From Ben')");
  await p.fill("#record-form [name=title]", "Permits and licenses");
  await p.click("#record-form [type=submit]");
  await p.waitForSelector('.record h1:has-text("Permits and licenses")');
  assert.match(await p.textContent(".words"), /From Ben/);
  await p.click("[data-act=edit-record]");
  await ben.evaluate(() => fetch("/api/records/duties/1", { method: "PATCH", body: JSON.stringify({ version: 3, about: "Ben again" }) }));
  await p.fill("#record-form [name=about]", "Ana's words");
  await p.click("#record-form [type=submit]");
  await until(async () => /They also changed "What it covers"/.test(await p.textContent("#record-form .form-error")));
  await p.click("#record-form [type=submit]");
  await p.waitForSelector(".words:has-text(\"Ana's words\")");

  await p.click(".history summary");
  assert.match(await p.textContent(".history"), /What it covers from Ben again to Ana's words/);
  await p.keyboard.press("Control+k");
  await p.fill("#find-words", "licen");
  await p.waitForSelector("#find-list li");
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("dialog[open]").count(), 0);

  await p.click("[data-act=edit-record]");
  await p.click("[data-act=delete-record]");
  await p.waitForSelector(".blank");
  await p.click("#toast button");
  await p.waitForSelector('.list a:has-text("Permits and licenses")');

  /* Filters stay in the address, so they can be sent to someone */
  await p.selectOption("[data-filter=ownerId]", { label: "Me" });
  await p.waitForSelector("text=Nothing matches");
  assert.match(await p.evaluate(() => location.hash), /ownerId=1/);
  await p.selectOption("[data-filter=ownerId]", "");
  await p.fill("[data-filter=q]", "licens");
  await until(() => p.locator(".list tbody tr").count(), 1);
  await until(() => p.evaluate(() => location.hash), "#/company/duties?q=licens");
  assert.equal(await p.evaluate(() => document.activeElement.dataset.filter), "q", "and the typing place stays");
  const [file] = await Promise.all([p.waitForEvent("download"), p.click("[data-act=export-list]")]);
  assert.match(file.suggestedFilename(), /^responsibilities-20.*\.csv$/);
});

browserTest("an admin gives positions and rights, and the pages follow at once", async ({ p, setup, join }) => {
  await setup();
  const ben = await join("Ben");
  assert.equal(await ben.locator('nav a:has-text("Activity log")').count(), 0);
  await ben.click('nav a:has-text("Team")');
  await ben.click('.sub a:has-text("Departments")');
  await ben.waitForSelector(".list");
  assert.equal(await ben.locator("[data-act=new-record]").count(), 0, "only looking");
  await ben.click('.sub a:has-text("Rights")');
  assert.equal(await ben.locator(".rights select").count(), 0);

  await p.click('nav a:has-text("People")');
  await p.click('[data-act=positions][data-id="2"]');
  await p.click('#positions label:has-text("COO")');
  await p.click('#positions label:has-text("CTO")');
  await p.click("#positions-form [type=submit]");
  await p.waitForSelector('[data-act=positions]:has-text("COO, CTO")');
  await ben.waitForSelector('nav a:has-text("Activity log")');
  await ben.click('.sub a:has-text("Departments")');
  await ben.waitForSelector("[data-act=new-record]");

  await p.click('nav a:has-text("Team")');
  await p.click('.sub a:has-text("Rights")');
  await p.selectOption('[data-right="coo log"]', { label: "Nothing" });
  await p.selectOption('[data-right="cto log"]', { label: "Nothing" });
  await until(() => ben.locator('nav a:has-text("Activity log")').count(), 0);
  await p.click("[data-act=new-position]");
  await p.fill("#position-form [name=name]", "Accountant");
  await p.click("#position-form [type=submit]");
  await p.waitForSelector('.rights th:has-text("Accountant")');

  await p.click('nav a:has-text("Activity log")');
  await until(async () => /gave Ben the position COO/.test(await p.innerText(".log")));
  assert.match(await p.innerText(".log"), /removed the right of CTO in Activity log/);
  await p.selectOption("[data-filter=person]", { label: "Ben" });
  await until(async () => !/Ana/.test(await p.innerText(".log")));

  await p.click('nav a:has-text("Settings")');
  await p.click('[data-act=set][data-id=another]');
  await p.click('#step-dialog label:has-text("No")');
  await p.click("#step-dialog [type=submit]");
  await until(async () => /Someone else has to approve[^]*No/.test(await p.innerText(".settings li:has([data-id=another])")));
  /* The page notices changes by itself, so it can show the new value a moment before the answer closes the sheet. */
  await until(() => p.locator("dialog[open]").count(), 0);

  await p.click('nav a:has-text("Team")');
  await p.click('.team a:has-text("Ben")');
  assert.match(await p.innerText(".record .plan"), /COO, CTO/);
});

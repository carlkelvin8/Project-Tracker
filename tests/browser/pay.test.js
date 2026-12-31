/* Sharing what a project brought in: a plan that two executives approve, a share-out counted from the money, a signed
   agreement, and only then the payout. */
const { browserTest, until, fits, faint, assert } = require("./help.js");

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

browserTest("a plan is approved by two, a share-out is counted and approved, and paid once there is a signed agreement", async ({ p, setup, join }) => {
  await setup();
  const ben = await join("Ben");
  const dana = await join("Dana");
  await p.evaluate(async (day) => {
    const call = async (path, body) => (await fetch(path, { method: "POST", body: JSON.stringify(body) })).json();
    const state = await (await fetch("/api/state")).json();
    const id = (name) => state.people.find((x) => x.name === name).id;
    await call(`/api/people/${id("Ana")}/positions`, { positions: ["cfo"] });
    await call(`/api/people/${id("Ben")}/positions`, { positions: ["ceo"] });
    await call(`/api/people/${id("Dana")}/positions`, { positions: ["developer"] });
    const next = window.Store.saveTask(window.Store.saveProject(state, { id: "site", name: "Clinic site" }), { id: "build", projectId: "site", title: "Build" });
    await call("/api/changes", { ops: window.Store.diff(state, next) });
    const bank = (await call("/api/records/accounts", { name: "Bank", openedOn: day })).id;
    const client = (await call("/api/records/companies", { name: "Smile Dental" })).id;
    const invoice = (await call("/api/records/invoices", { title: "Clinic site", companyId: client, projectId: "site", items: [{ what: "Site", qty: 1, price: 10000000 }] })).id;
    await call(`/api/records/invoices/${invoice}/do/issue`, {});
    await call("/api/records/payments", { invoiceId: invoice, amount: 10000000, paidOn: day, accountId: bank });
  }, today());
  await dana.evaluate((day) => fetch("/api/tasks/build/time", { method: "POST", body: JSON.stringify({ day, minutes: 600 }) }), today());
  for (const q of [p, ben, dana]) await q.reload();

  const open = async (q, hash, seen) => {
    await q.evaluate((to) => (location.hash = to), hash);
    await q.waitForSelector(seen);
    await until(() => q.locator(".loading").count(), 0);
  };
  const pick = async (q, form, name, words) => {
    await q.fill(`${form} [data-find=${name}]`, words);
    await q.click(`${form} [role=option]:has-text("${words}")`);
  };
  const add = async (q) => {
    await q.click('#record-form [type="submit"]');
    await q.click('#toast button:has-text("Open")');
  };
  const send = async (q) => {
    await q.click('#step-dialog [type="submit"]');
    await q.waitForSelector("#step-dialog", { state: "hidden" });
  };

  /* The plan: its pools add up as they are typed */
  await open(p, "#/pay/pay_plans", 'button:has-text("Add a sharing plan")');
  await p.click('.page-head button:has-text("Add a sharing plan")');
  await p.fill('#record-form [name="title"]', "Sharing 2027");
  await p.fill('#record-form [name="commission"]', "5");
  await p.fill('#record-form [data-pool="developers"]', "60");
  await p.waitForSelector('#record-form [data-total].off:has-text("160%")');
  for (const [pool, percent] of [["management", "10"], ["qa", "10"], ["support", "5"]]) await p.fill(`#record-form [data-pool="${pool}"]`, percent);
  await p.fill('#record-form [data-pool="company"]', "15");
  await p.waitForSelector('#record-form [data-total]:not(.off):has-text("100%")');
  assert(await p.evaluate(() => document.querySelector("#record-dialog").scrollHeight) <= 760, "the form of a plan is too long");
  await add(p);
  await p.click('.record button:has-text("Ask for approval")');
  await send(p);
  const planUrl = await p.evaluate(() => location.hash);
  await p.click('.record button:has-text("Approve")');
  await p.waitForSelector('.next:has-text("1 of 2 approvals")');
  assert.equal(await p.locator('.record button:has-text("Approve")').count(), 1);
  await open(ben, planUrl, '.record button:has-text("Approve")');
  await ben.click('.record button:has-text("Approve")');
  await ben.waitForSelector('.facts-block:has-text("Approved")');

  /* The share-out, from what was collected and not shared yet */
  await open(p, "#/pay/overview", '.points li:has-text("Clinic site")');
  await p.click('.points li:has-text("Clinic site") button:has-text("Share it out")');
  await pick(p, "#record-form", "planId", "Sharing 2027");
  await add(p);
  await p.waitForSelector('.statement:has-text("Collected from the project")');
  await p.click('.record button:has-text("Suggest people")');
  await p.waitForSelector('.record .part:has-text("10 hours logged")');
  await p.waitForSelector('.statement tr:has-text("Developers, 60%"):has-text("₱57,000")');
  assert.match(await p.locator(".statement").innerText(), /Collected from the project\s+₱100,000[\s\S]*Commission, 5% of gross revenue[\s\S]*No one listed[\s\S]*Cut into pools[\s\S]*₱95,000[\s\S]*Left for the company after all of it\s+₱43,000/);
  await p.click('.record button:has-text("Ask for approval")');
  await send(p);
  const runUrl = await p.evaluate(() => location.hash);
  await p.click('.record button:has-text("Approve")');
  await p.waitForSelector('#toast:has-text("Someone else")');
  await open(ben, runUrl, '.record button:has-text("Approve")');
  await ben.click('.record button:has-text("Approve")');
  await ben.waitForSelector('.facts-block:has-text("Approved")');
  await ben.waitForSelector('.next.late:has-text("No signed agreement")');
  /* The log keeps only the start of a long breakdown, and the history still reads. */
  await ben.click(".history summary");
  await ben.waitForSelector('.history li:has-text("Breakdown")');

  /* Paid only with a signed agreement, with its copy */
  await open(p, "#/pay/pay_payouts", '.list:has-text("Dana")');
  await p.click('.list a:has-text("Dana")');
  await p.waitForSelector('.record button:has-text("Mark as paid")');
  const payoutUrl = await p.evaluate(() => location.hash);
  await p.click('.record button:has-text("Mark as paid")');
  await p.fill("#step-dialog [name=paidOn]", today());
  await pick(p, "#step-dialog", "accountId", "Bank");
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector('#step-dialog:has-text("no signed agreement with Dana")');
  await p.click('#step-dialog [data-act="close"]');
  await open(p, "#/pay/pay_agreements", 'button:has-text("Add an agreement")');
  await p.click('.page-head button:has-text("Add an agreement")');
  await p.fill('#record-form [name="title"]', "Profit sharing agreement");
  await p.selectOption('#record-form [name="userId"]', { label: "Dana" });
  await add(p);
  await p.waitForSelector('.next:has-text("Attach the signed copy")');
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click("[data-act=add-record-files]")]);
  await chooser.setFiles({ name: "signed.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await p.waitForSelector('.record:has-text("signed.pdf")');
  await p.click('.record button:has-text("Mark as signed")');
  await p.fill("#step-dialog [name=signedOn]", today());
  await send(p);
  await p.waitForSelector('.facts-block:has-text("Signed")');
  await open(p, payoutUrl, '.record button:has-text("Mark as paid")');
  await p.click('.record button:has-text("Mark as paid")');
  await p.fill("#step-dialog [name=paidOn]", today());
  await pick(p, "#step-dialog", "accountId", "Bank");
  await send(p);
  await p.waitForSelector('.facts-block:has-text("Paid on")');
  await open(p, runUrl, '.facts-block:has-text("Paid")');

  /* What the one who was paid sees: their own part, and how it came about */
  await open(dana, "#/pay/overview", '.tiles:has-text("₱57,000")');
  assert.match(await dana.locator(".tiles").innerText(), /Owed to you\s+₱0[\s\S]*Paid to you\s+₱57,000/);
  assert.match(await dana.locator("main").innerText(), /Rules in force\s+Sharing 2027/);
  assert.equal(await dana.locator('button:has-text("New share-out"), button:has-text("Share it out")').count(), 0);
  await open(dana, runUrl, ".statement");
  await dana.waitForSelector('.next:has-text("Your part: ₱57,000")');

  /* Both themes and a phone */
  for (const colorScheme of ["light", "dark"]) {
    for (const [q, hash, seen] of [[p, "#/pay/overview", ".tiles"], [dana, "#/pay/overview", ".tiles"], [p, runUrl, ".statement"], [p, planUrl, ".split"], [dana, runUrl, ".statement"]]) {
      await q.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await open(q, hash, seen);
      assert.deepEqual((await q.evaluate(faint)).found, [], `${hash}, ${colorScheme}`);
      await q.setViewportSize({ width: 390, height: 844 });
      assert(await fits(q), `${hash} is too wide for a phone`);
      await q.setViewportSize({ width: 1280, height: 800 });
    }
  }
});

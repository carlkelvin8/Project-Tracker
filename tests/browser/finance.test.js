/* Money as it goes: an account, an invoice with its lines, a part payment, the paper for the client, an expense that
   someone else approves, and the figures that come of it. */
const { browserTest, until, fits, faint, assert } = require("./help.js");

const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

browserTest("an invoice with its lines is issued, paid in part and printed; an expense is approved by another and paid", async ({ p, setup, join }) => {
  await setup();
  const ben = await join("Ben");
  await p.evaluate(async () => {
    const { people } = await (await fetch("/api/state")).json();
    const give = (name, positions) => fetch(`/api/people/${people.find((x) => x.name === name).id}/positions`, { method: "POST", body: JSON.stringify({ positions }) });
    await give("Ana", ["cfo"]);
    await give("Ben", ["ceo"]);
    await fetch("/api/records/companies", { method: "POST", body: JSON.stringify({ name: "Smile Dental", city: "Quezon City" }) });
  });
  for (const q of [p, ben]) await q.reload();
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

  await open(p, "#/finance/accounts", 'button:has-text("Add an account")');
  await p.click('.page-head button:has-text("Add an account")');
  await p.fill('#record-form [name="name"]', "Bank");
  await p.fill('#record-form [name="opening"]', "100,000");
  await p.fill('#record-form [name="openedOn"]', day(-30));
  await add(p);
  await p.waitForSelector('.facts-block:has-text("₱100,000")');

  /* The invoice, with two lines */
  await open(p, "#/finance/overview", 'button:has-text("New invoice")');
  await p.click('button:has-text("New invoice")');
  await p.fill('#record-form [name="title"]', "Booking app, first half");
  await pick(p, "#record-form", "companyId", "Smile Dental");
  await p.fill('#record-form [data-col="what"]', "Design and build");
  await p.fill('#record-form [data-col="price"]', "25,000");
  await p.click('#record-form [data-line="add"]');
  await p.fill('#record-form li:nth-child(2) [data-col="what"]', "Training, per day");
  await p.fill('#record-form li:nth-child(2) [data-col="qty"]', "2");
  await p.fill('#record-form li:nth-child(2) [data-col="price"]', "1,500");
  await p.waitForSelector('#record-form [data-line="total"]:has-text("₱28,000")');
  await add(p);
  await p.waitForSelector('.record .words:has-text("Training, per day")');
  const invoiceUrl = await p.evaluate(() => location.hash);
  await p.click('.record button:has-text("Issue it")');
  await send(p);
  await p.waitForSelector('.next:has-text("₱28,000 still owed")');
  const number = `INV-${day(0).slice(0, 4)}-0001`;
  await p.waitForSelector(`.facts-block:has-text("${number}")`);

  /* A part payment, from the invoice itself */
  await p.click('.next button:has-text("Record a payment")');
  await p.fill("#step-dialog [name=amount]", "10,000");
  await pick(p, "#step-dialog", "accountId", "Bank");
  await send(p);
  await p.waitForSelector('.next:has-text("₱18,000 still owed")');

  /* What the client gets */
  await p.click('a:has-text("Print or save as PDF")');
  await p.waitForSelector(`.report.invoice h1:has-text("${number}")`);
  assert.match(await p.locator(".report.invoice").innerText(), /Smile Dental\s+Quezon City[\s\S]*Balance due\s*₱18,000[\s\S]*not an official receipt/);
  await p.setViewportSize({ width: 390, height: 844 });
  assert(await fits(p), "the printed invoice is too wide for a phone");
  await p.setViewportSize({ width: 1280, height: 800 });

  /* An expense: asked for, approved by someone else, then paid */
  await open(p, "#/finance/expenses", 'button:has-text("Add an expense")');
  await p.click('.page-head button:has-text("Add an expense")');
  await p.fill('#record-form [name="title"]', "Domain renewal");
  await p.selectOption('#record-form [name="category"]', "hosting");
  await p.fill('#record-form [name="amount"]', "1,200");
  await p.fill('#record-form [name="spentOn"]', day(0));
  await add(p);
  await p.click('.record button:has-text("Ask for approval")');
  await send(p);
  await p.waitForSelector('.record:has-text("Waiting for approval")');
  const expenseUrl = await p.evaluate(() => location.hash);
  assert.equal(await p.locator('.record button:has-text("Approve")').count(), 1, "the CFO may approve, but not their own");
  await p.click('.record button:has-text("Approve")');
  await p.waitForSelector('#toast:has-text("Someone else")');
  await open(ben, expenseUrl, '.record button:has-text("Approve")');
  await ben.click('.record button:has-text("Approve")');
  await ben.waitForSelector('.facts-block:has-text("Approved")');
  await p.click('.record button:has-text("Mark as paid")');
  await p.fill("#step-dialog [name=paidOn]", day(0));
  await pick(p, "#step-dialog", "accountId", "Bank");
  await send(p);
  await p.waitForSelector('.facts-block:has-text("Paid on")');

  /* The figures, in both themes and on a phone */
  for (const colorScheme of ["light", "dark"]) {
    await p.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await open(p, "#/finance/overview", '.tiles:has-text("₱108,800")');
    assert.match(await p.locator(".tiles").innerText(), /Collected\s+₱10,000[\s\S]*Spent\s+₱1,200[\s\S]*Owed to us\s+₱18,000/);
    assert.deepEqual((await p.evaluate(faint)).found, [], `overview, ${colorScheme}`);
    await open(p, "#/finance/reports", '.list:has-text("Net profit")');
    assert.match(await p.locator("main").innerText(), /Net profit\s+₱8,800/);
    assert.deepEqual((await p.evaluate(faint)).found, [], `reports, ${colorScheme}`);
    await p.setViewportSize({ width: 390, height: 844 });
    assert(await fits(p), "the reports are too wide for a phone");
    await open(p, "#/finance/overview", ".tiles");
    assert(await fits(p), "the overview is too wide for a phone");
    await open(p, invoiceUrl, ".record .words");
    assert(await fits(p), "the invoice is too wide for a phone");
    await p.setViewportSize({ width: 1280, height: 800 });
  }
});

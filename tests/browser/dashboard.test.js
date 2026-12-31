/* The dashboard in a browser: at the top of the menu for those who may open it, with numbers from the records that follow
   the time picked, readable in both themes and on a phone. */
const { browserTest, until, fits, faint, assert } = require("./help.js");

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

browserTest("the dashboard shows the company's numbers from the records, to those who may see it", async ({ p, setup, join, look }) => {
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
    await call("/api/changes", { ops: window.Store.diff(state, window.Store.saveProject(state, { id: "site", name: "Clinic site" })) });
    const bank = (await call("/api/records/accounts", { name: "Bank", openedOn: day })).id;
    const client = (await call("/api/records/companies", { name: "Smile Dental" })).id;
    const invoice = (await call("/api/records/invoices", { title: "Clinic site", companyId: client, items: [{ what: "Site", qty: 1, price: 10000000 }] })).id;
    await call(`/api/records/invoices/${invoice}/do/issue`, {});
    await call("/api/records/payments", { invoiceId: invoice, amount: 10000000, paidOn: day, accountId: bank });
    const deal = (await call("/api/records/deals", { title: "Booking app", companyId: client, source: "facebook", inbound: true })).id;
    await fetch(`/api/records/deals/${deal}`, { method: "PATCH", body: JSON.stringify({ version: 1, status: "qualified" }) });
    await call("/api/records/tickets", { title: "Booking is down", companyId: client, priority: "urgent" });
    const product = (await call("/api/records/products", { name: "Booking" })).id;
    await call("/api/records/features", { title: "Book", productId: product, first: true, weight: "must" });
    await call("/api/records/goals", { title: "Win three clients", year: Number(day.slice(0, 4)), due: day, measure: "won", target: { n: 3, unit: "number" } });
  }, today());
  await look("update projects set phase = 'active' where id = 'site'");
  const report = await dana.evaluate(async (day) => {
    const made = await (await fetch("/api/more/start-report", { method: "POST", body: JSON.stringify({ every: "day", day }) })).json();
    await fetch(`/api/records/reports/${made.id}`, { method: "PATCH", body: JSON.stringify({ version: 1, done: ["Login page"], issues: ["No test server yet"] }) });
    await fetch(`/api/records/reports/${made.id}/do/send`, { method: "POST", body: "{}" });
    return made.id;
  }, today());
  assert.equal(await ben.evaluate(async (id) => (await fetch(`/api/records/reports/${id}/do/approve`, { method: "POST", body: "{}" })).status, report), 200);
  for (const q of [p, dana]) await q.reload();

  assert.equal(await dana.locator('#nav a[data-area="dashboard"]').count(), 0, "not for those without the right");
  await p.click('#nav a[data-area="dashboard"]');
  await p.waitForSelector('.tiles:has-text("Revenue collected")');
  const tile = (name) => p.locator(`.tiles > div:has(dt:text-is("${name}")) dd`).innerText();
  assert.match(await tile("Revenue collected"), /₱100,000/);
  assert.match(await tile("Qualified leads"), /^1/);
  assert.match(await tile("Open tickets"), /^1/);
  await p.waitForSelector('.attention li:has-text("Clinic site")');
  await p.waitForSelector('.goals.two .goal:has-text("Booking")');
  await p.waitForSelector('.said li:has-text("No test server yet")');
  assert(await p.locator(".charts .chart").count() >= 8);

  await p.click('.period [data-by="week"]');
  await p.waitForSelector('.period [data-by="week"][aria-pressed="true"]');
  await until(() => p.locator(".loading").count(), 0);
  assert.equal(await p.locator('.chart:has(h3:text-is("Collected and spent")) .bands li').count(), 12);

  const bad = [];
  for (const colorScheme of ["light", "dark"]) {
    await p.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const width of [1280, 390]) {
      await p.setViewportSize({ width, height: 844 });
      assert(await fits(p), `too wide at ${width}`);
      bad.push(...(await p.evaluate(faint)).found.map((words) => `${colorScheme} ${width}: ${words}`));
    }
  }
  assert.deepEqual(bad, []);
});

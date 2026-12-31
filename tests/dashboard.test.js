/* The dashboard: each part shows only to those who may see it, and its numbers are counted from the records. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, save, withSite, put, show, step, refused } = require("./help/tracker.js");

const read = async (call, query = "") => {
  const res = await call("GET", `/api/more/dashboard${query && `?${query}`}`);
  assert.equal(res.status, 200, res.data.error);
  return res.data;
};
const peso = (n) => n * 100;
const now = (over) => over.at(-1);

test("each part of the dashboard shows only to those who may see its area", async (t) => {
  const { admin, join } = await start(t);
  const [ceo, cto, cmo, dev] = [await join("Ben", "ceo"), await join("Tess", "cto"), await join("Mia", "cmo"), await join("Dana", "developer")];
  await refused(403, null, dev, "GET", "/api/more/dashboard");

  const all = await read(ceo);
  for (const part of ["money", "sales", "marketing", "delivery", "products", "support", "goals", "milestones", "reports"]) assert.ok(all[part], `the CEO sees ${part}`);
  assert.ok(all.marketing.brought);
  assert.equal(all.by, "month");
  assert.deepEqual([all.money.over.collected.length, all.sales.prospects, all.delivery.active], [12, 0, 0]);
  assert.equal((await read(ceo, "by=day")).money.over.spent.length, 30);
  assert.equal((await read(ceo, "by=quarter")).sales.over.deals.length, 8);
  assert.equal((await read(ceo, "by=nonsense&at=never")).by, "month");

  /* The technology side has no money, and the marketing side no books either */
  const tech = await read(cto);
  assert.ok(tech.delivery && tech.support && tech.products);
  assert.equal(tech.money, undefined);
  const market = await read(cmo);
  assert.ok(market.sales && market.marketing);
  assert.equal(market.money, undefined);

  /* An admin decides who opens it. */
  assert.equal((await admin("POST", "/api/rights", { position: "developer", area: "dashboard", level: 1 })).status, 200);
  const small = await read(dev);
  assert.ok(small.delivery && small.products && small.support && small.goals);
  assert.deepEqual([small.money, small.sales, small.marketing, small.reports], [undefined, undefined, undefined, undefined]);
});

test("the dashboard counts money, deals, projects, tickets, products, goals and approved reports from their records", async (t) => {
  const { admin, join, idOf, look } = await start(t);
  const [ceo, cfo, cto, dev] = [await join("Ben", "ceo"), await join("Cory", "cfo"), await join("Tess", "cto"), await join("Dana", "developer")];
  await save(admin, withSite);
  await look("update projects set phase = 'active' where id = 'p'");
  const today = K.today();
  const year = Number(today.slice(0, 4));

  const bank = await put(cfo, "accounts", { name: "Bank", opening: peso(100000), openedOn: S.addDays(today, -90) });
  const smile = await put(admin, "companies", { name: "Smile" });
  const bean = await put(admin, "companies", { name: "Bean" });
  const invoice = await put(cfo, "invoices", { title: "Site", companyId: smile, projectId: "p", items: [{ what: "Site", qty: 1, price: peso(50000) }] });
  await step(cfo, "invoices", invoice, "issue");
  await put(cfo, "payments", { invoiceId: invoice, amount: peso(50000), paidOn: today, accountId: bank });
  const late = await put(cfo, "invoices", { title: "Hosting", companyId: smile, dueOn: S.addDays(today, -3), items: [{ what: "Hosting", qty: 1, price: peso(2000) }] });
  await step(cfo, "invoices", late, "issue");
  const expense = await put(cfo, "expenses", { title: "Hosting", category: "hosting", amount: peso(8000), spentOn: today });
  await step(cfo, "expenses", expense, "ask");
  await step(ceo, "expenses", expense, "approve");
  await step(cfo, "expenses", expense, "pay", { accountId: bank, paidOn: today });

  /* One from a Facebook inquiry, qualified, and one found by us */
  const inquiry = await put(ceo, "deals", { title: "Booking", companyId: smile, source: "facebook", inbound: true, value: peso(50000) });
  await put(ceo, "deals", { version: 1, status: "qualified" }, inquiry);
  await put(ceo, "deals", { title: "Menu", companyId: bean });
  await put(ceo, "tickets", { title: "Booking is down", companyId: smile, priority: "urgent" });
  const product = await put(cto, "products", { name: "Booking", ownerId: await idOf("Tess") });
  const feature = await put(cto, "features", { title: "Book", productId: product, first: true, weight: "must" });
  await put(cto, "features", { title: "Remind", productId: product, first: true, weight: "must" });
  await put(cto, "features", { version: 1, status: "done" }, feature);
  await put(cto, "milestones", { title: "Demo ready", productId: product, due: S.addDays(today, -1) });
  await put(ceo, "goals", { title: "Win clients", year, quarter: "", due: today, measure: "won", target: { n: 3, unit: "number" } });
  const report = (await dev("POST", "/api/more/start-report", { every: "day", day: today })).data.id;
  await put(dev, "reports", { version: (await show(dev, "reports", report)).row.version, done: ["Login"], issues: ["No test server"], numbers: [{ name: "Reviews", value: 2, goal: null }] }, report);
  await step(dev, "reports", report, "send");

  let data = await read(ceo);
  assert.deepEqual([now(data.money.over.collected), now(data.money.over.spent), data.money.owed, data.money.overdue, data.money.cash],
    [peso(50000), peso(8000), peso(2000), { n: 1, amount: peso(2000) }, peso(142000)]);
  assert.deepEqual([data.sales.prospects, data.sales.qualified, now(data.sales.over.deals), now(data.sales.over.leads)], [2, 1, 2, 1]);
  assert.deepEqual([now(data.marketing.brought.inquiries), now(data.marketing.brought.leads), data.marketing.channels.map((c) => [c.key, c.leads])], [1, 1, [["facebook", 1]]]);
  assert.deepEqual([data.delivery.active, data.delivery.trouble.map((p) => p.name)], [1, ["Site"]], "a project without a plan needs attention");
  assert.deepEqual([data.support.open, data.support.late, now(data.support.over.opened), now(data.support.over.solved)], [{ urgent: 1 }, 0, 1, 0]);
  assert.deepEqual(data.products.map((p) => [p.name, p.first, p.firstDone, p.milestones, p.reached]), [["Booking", 2, 1, 1, 0]]);
  assert.deepEqual([data.goals.open, data.goals.rows.map((g) => g.title)], [1, ["Win clients"]]);
  assert.deepEqual(data.milestones.map((m) => m.title), ["Demo ready"]);
  assert.equal(data.reports.total.reports, 0, "not approved yet");

  await step(ceo, "reports", report, "approve");
  data = await read(ceo);
  assert.deepEqual([data.reports.total.reports, data.reports.total.done, data.reports.issues.map((l) => l.text), data.reports.numbers], [1, 1, ["No test server"], [{ name: "Reviews", value: 2, goal: null }]]);

  /* A private project stays private, even in the counts */
  await save(admin, (s) => S.saveTask(s, { ...s.tasks.find((x) => x.id === "a"), status: "done", due: today }));
  const work = async (who) => {
    const { delivery } = await read(who);
    return [delivery.active, now(delivery.over.finished), delivery.onTime];
  };
  assert.deepEqual(await work(cto), [1, 1, 100]);
  await look("update projects set people = '[]' where id = 'p'");
  assert.deepEqual(await work(cto), [0, 0, null]);
  assert.deepEqual(await work(admin), [1, 1, 100]);
});

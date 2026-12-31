/* Profit sharing: who may see and approve what, how a share-out is worked out from the money, and that nothing is paid
   without approval and a signed agreement. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { split } = require("../desk/pay.js");
const { start, save, withSite, put, show, list, step, refused } = require("./help/tracker.js");

const does = async (call, name, data = {}) => {
  const res = await call("POST", `/api/more/${name}`, data);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const read = async (call, name, query = "") => {
  const res = await call("GET", `/api/more/${name}${query && `?${query}`}`);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const today = () => K.today();
const peso = (n) => n * 100;
const SHARES = { developers: 40, management: 10, qa: 10, company: 40 };

test("the commission comes off first, pools are cut by their percent, and rounding stays with the company", () => {
  const plan = { basis: "net", commission: 5, commissionOn: "gross", shares: { developers: 33.33, qa: 0, company: 66.67 } };
  const people = [{ id: 1, pool: "developers", weight: 2 }, { id: 2, pool: "developers", weight: 1 }, { id: 3, pool: "commission", weight: 1 }];
  const out = split(plan, 100000, 10001, people);
  assert.deepEqual([out.commission, out.base], [5000, 84999]);
  assert.deepEqual([...out.amounts.values()], [18886, 9443, 5000]); /* 33.33% of ₱849.99 is ₱283.30, then two to one */
  assert.equal(out.kept, 100000 - 10001 - 33329);
  assert.equal(out.lines.find((l) => l.pool === "developers").given, 28329);
  /* From gross, the pools do not feel the costs: the company bears them, even below nothing. */
  const gross = split({ ...plan, basis: "gross", commission: 0 }, 1000, 2000, people);
  assert.deepEqual([gross.base, gross.amounts.get(1) + gross.amounts.get(2), gross.kept], [1000, 333, 1000 - 2000 - 333]);
  const loss = split(plan, 1000, 5000, people);
  assert.deepEqual([loss.commission, loss.base, [...loss.amounts.values()].reduce((a, b) => a + b, 0)], [50, 0, 50]);
});

async function team(t) {
  const all = await start(t);
  const { admin, join } = all;
  const [ceo, cfo, coo, dev, dan, qa] = [await join("Ben", "ceo"), await join("Cory", "cfo"), await join("Cody", "coo"), await join("Dana", "developer"), await join("Dan", "marketing"), await join("Quinn", "qa")];
  await save(admin, withSite);
  const id = {};
  for (const name of ["Ana", "Ben", "Cory", "Dana", "Dan", "Quinn"]) id[name] = await all.idOf(name);
  const bank = await put(cfo, "accounts", { name: "Bank", opening: peso(100000), openedOn: S.addDays(today(), -90) });
  const client = await put(admin, "companies", { name: "Smile Dental" });
  const collect = async (amount) => {
    const invoice = await put(cfo, "invoices", { title: "Site work", companyId: client, projectId: "p", items: [{ what: "Site", qty: 1, price: amount }] });
    await step(cfo, "invoices", invoice, "issue");
    return put(cfo, "payments", { invoiceId: invoice, amount, paidOn: today(), accountId: bank });
  };
  const spend = async (amount) => {
    const expense = await put(cfo, "expenses", { title: "Hosting", category: "hosting", amount, spentOn: today(), projectId: "p" });
    await step(cfo, "expenses", expense, "ask");
    await step(ceo, "expenses", expense, "approve");
    await step(cfo, "expenses", expense, "pay", { accountId: bank, paidOn: today() });
    return expense;
  };
  const plan = async (more = {}) => {
    const made = await put(cfo, "pay_plans", { title: "Sharing 2027", commission: 5, shares: SHARES, ...more });
    await step(cfo, "pay_plans", made, "ask");
    await step(cfo, "pay_plans", made, "approve");
    await step(ceo, "pay_plans", made, "approve");
    return made;
  };
  const agreement = async (person, call = ceo) => {
    const made = await put(call, "pay_agreements", { title: "Sharing agreement", userId: person });
    assert.equal((await call("POST", `/api/records/pay_agreements/${made}/files?name=signed.pdf`, "pdf")).status, 200);
    await step(call, "pay_agreements", made, "sign", { signedOn: today() });
    return made;
  };
  return { ...all, ceo, cfo, coo, dev, dan, qa, id, bank, client, collect, spend, plan, agreement };
}

test("a sharing plan is approved by two executives, then stays as it is, and only then does everyone see it", async (t) => {
  const { ceo, cfo, coo, dev } = await team(t);
  await refused(400, /add up to 90%/, cfo, "POST", "/api/records/pay_plans", { title: "x", shares: { developers: 40, company: 50 } });
  await refused(403, null, dev, "POST", "/api/records/pay_plans", { title: "x" });
  await refused(403, null, coo, "POST", "/api/records/pay_plans", { title: "x" });
  const id = await put(cfo, "pay_plans", { title: "Sharing 2027", commission: 5, shares: SHARES });
  assert.equal((await list(dev, "pay_plans")).total, 0, "a draft is not shown to everyone");
  await step(cfo, "pay_plans", id, "ask");
  await refused(403, null, coo, "POST", `/api/records/pay_plans/${id}/do/approve`, {});
  await step(cfo, "pay_plans", id, "approve");
  assert.equal((await show(cfo, "pay_plans", id)).row.status, "waiting", "one is not enough");
  assert.equal((await show(ceo, "pay_plans", id)).approving.given, 1);
  await refused(409, /approved it already/, cfo, "POST", `/api/records/pay_plans/${id}/do/approve`, {});
  assert.deepEqual((await ceo("GET", "/api/waiting")).data.rows.map((r) => r.kind), ["pay_plans"]);
  assert.deepEqual((await cfo("GET", "/api/waiting")).data.rows, [], "the one who approved is not asked again");
  await step(ceo, "pay_plans", id, "approve");
  assert.equal((await show(dev, "pay_plans", id)).row.status, "approved");
  await refused(409, /does not change/, cfo, "PATCH", `/api/records/pay_plans/${id}`, { version: (await show(cfo, "pay_plans", id)).row.version, commission: 50 });
  await refused(403, null, dev, "POST", `/api/records/pay_plans/${id}/do/retire`, { note: "x" });

  /* Sent back, what was approved does not count, and it takes two again. */
  const second = await put(cfo, "pay_plans", { title: "Next", shares: SHARES });
  await step(cfo, "pay_plans", second, "ask");
  await step(cfo, "pay_plans", second, "approve");
  await step(ceo, "pay_plans", second, "back", { note: "Raise QA" });
  await step(cfo, "pay_plans", second, "ask");
  await step(ceo, "pay_plans", second, "approve");
  assert.equal((await show(ceo, "pay_plans", second)).row.status, "waiting");
});

test("a share-out is counted from the money, split by weights, approved by another, and paid only with agreements", async (t) => {
  const { admin, ceo, cfo, coo, dev, dan, qa, id, bank, collect, spend, plan, agreement, look } = await team(t);
  await collect(peso(100000));
  await spend(peso(10000));
  const planId = await plan();
  assert.equal((await dev("POST", "/api/tasks/a/time", { day: today(), minutes: 600 })).status, 200);

  const run = await put(cfo, "pay_runs", { projectId: "p", planId, upTo: today() });
  let { row } = await show(cfo, "pay_runs", run);
  assert.equal(row.title, `Site, up to ${new Date(`${today()}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}`);
  assert.deepEqual([row.revenue, row.expenses, row.commission, row.base], [peso(100000), peso(10000), peso(5000), peso(85000)]);
  await refused(409, /Nobody gets anything yet/, cfo, "POST", `/api/records/pay_runs/${run}/do/ask`, {});

  const { version } = (await show(cfo, "pay_runs", run)).row;
  await put(cfo, "pay_runs", { about: "Launch work", version }, run);
  assert.equal((await show(cfo, "pay_runs", run)).row.version, version + 1, "a count that comes out the same is not another change");
  await step(cfo, "pay_runs", run, "suggest");
  await put(cfo, "pay_people", { runId: run, userId: id.Ben, pool: "management", weight: 1 });
  await put(cfo, "pay_people", { runId: run, userId: id.Quinn, pool: "qa", weight: 1 });
  await put(cfo, "pay_people", { runId: run, userId: id.Dan, pool: "commission", weight: 1, note: "Brought the client" });
  await refused(409, /in that pool already/, cfo, "POST", "/api/records/pay_people", { runId: run, userId: id.Dan, pool: "commission" });
  const parts = (await show(cfo, "pay_runs", run)).parts.pay_people.rows;
  const amounts = Object.fromEntries(parts.map((p) => [`${p.userId} ${p.pool}`, p.amount]));
  assert.deepEqual(amounts, { [`${id.Dana} developers`]: peso(34000), [`${id.Ben} management`]: peso(8500), [`${id.Quinn} qa`]: peso(8500), [`${id.Dan} commission`]: peso(5000) });
  assert.equal(parts.find((p) => p.userId === id.Dana).note, "10 hours logged");
  ({ row } = await show(cfo, "pay_runs", run));
  assert.equal(row.kept, peso(100000 - 10000 - 56000));
  assert.equal((await list(dev, "pay_runs")).total, 0, "not before it is approved");

  await step(cfo, "pay_runs", run, "ask");
  await refused(409, /does not change/, cfo, "POST", "/api/records/pay_people", { runId: run, userId: id.Ana, pool: "support" });
  await refused(403, /Someone else/, cfo, "POST", `/api/records/pay_runs/${run}/do/approve`, {});
  await refused(403, null, coo, "POST", `/api/records/pay_runs/${run}/do/approve`, {});
  await step(ceo, "pay_runs", run, "approve");

  /* The one paid sees the breakdown and their own part, not the others'. */
  const seen = await show(dev, "pay_runs", run);
  assert.equal(seen.mine, peso(34000));
  assert.deepEqual([seen.parts.pay_people.total, seen.parts.pay_payouts.total], [1, 1]);
  assert.equal(seen.counted, undefined);
  assert.equal((await list(dev, "pay_payouts")).total, 1);
  assert.equal((await list(cfo, "pay_payouts")).total, 4);
  assert.equal((await list(admin, "pay_runs")).total, 1);
  const [mine] = (await list(dev, "pay_payouts")).rows;
  assert.deepEqual([mine.amount, mine.status, mine.dueOn], [peso(34000), "due", S.addDays(today(), 15)]);

  /* Nothing without an agreement, with its signed copy, recorded by someone else. */
  const pay = (payout, call = cfo, accountId = bank) => call("POST", `/api/records/pay_payouts/${payout}/do/pay`, { accountId, paidOn: today() });
  let res = await pay(mine.id);
  assert.equal(res.status, 409);
  assert.match(res.data.error, /no signed agreement with Dana/);
  const draft = await put(cfo, "pay_agreements", { title: "Sharing agreement", userId: id.Dana });
  await refused(409, /signed copy/, cfo, "POST", `/api/records/pay_agreements/${draft}/do/sign`, { signedOn: today() });
  assert.equal((await cfo("POST", `/api/records/pay_agreements/${draft}/files?name=signed.pdf`, "pdf")).status, 200);
  await refused(404, null, dev, "POST", `/api/records/pay_agreements/${draft}/do/sign`, { signedOn: today() }); /* A draft is not theirs to see */
  await step(cfo, "pay_agreements", draft, "sign", { signedOn: today() });
  assert.equal((await dev("GET", `/api/records/pay_agreements/${draft}`)).status, 200, "their own is theirs to see");
  assert.equal((await list(dan, "pay_agreements")).total, 0);
  await refused(409, /cannot be changed any more/, cfo, "POST", `/api/records/pay_agreements/${draft}/files?name=other.pdf`, "pdf");

  res = await pay(mine.id);
  assert.equal(res.status, 200, res.data.error);
  const [expense] = (await list(cfo, "expenses", "category=share")).rows;
  assert.deepEqual([expense.amount, expense.status, expense.payoutId, expense.vendor], [peso(34000), "paid", mine.id, "Dana"]);
  assert.equal((await show(dev, "pay_payouts", mine.id)).row.status, "paid");
  assert.equal((await show(cfo, "pay_runs", run)).row.status, "approved", "the others are still owed");

  /* The finance reports keep shares apart from spending, though the money did leave the account. */
  const money = await read(cfo, "money", "by=month");
  assert.equal(money.over.spent.at(-1), peso(10000));
  const reports = await read(cfo, "money-reports", "by=month");
  assert.deepEqual(reports.current.expenses.map((e) => e.name).sort(), ["hosting", "share"]);
  assert.equal(reports.flow.at(-1).closing, peso(100000 + 100000 - 10000 - 34000));

  /* Everyone else: Ben cannot pay himself; the CFO pays him, and the CEO pays nobody twice. */
  for (const name of ["Ben", "Quinn", "Dan"]) await agreement(id[name], name === "Ben" ? cfo : ceo);
  const due = (await list(cfo, "pay_payouts", "status=due")).rows;
  const ofBen = due.find((p) => p.userId === id.Ben);
  res = await pay(ofBen.id, ceo);
  assert.match(res.data.error, /your own share/);
  for (const p of due) await step(cfo, "pay_payouts", p.id, "pay", { accountId: bank, paidOn: today() });
  assert.equal((await show(cfo, "pay_runs", run)).row.status, "paid");
  assert.equal((await pay(mine.id)).status, 409, "once");
  await refused(409, /./, ceo, "POST", `/api/records/pay_runs/${run}/do/cancel`, { note: "x" });

  /* A reversed payment of a share is owed again. */
  await step(ceo, "expenses", expense.id, "reverse", { note: "Wrong account" });
  assert.equal((await show(cfo, "pay_payouts", mine.id)).row.status, "due");
  assert.equal((await show(cfo, "pay_runs", run)).row.status, "approved");
  await step(cfo, "pay_payouts", mine.id, "pay", { accountId: bank, paidOn: today() });
  assert.equal((await show(cfo, "pay_runs", run)).row.status, "paid");

  /* What was shared is not shared again. */
  const again = await put(cfo, "pay_runs", { projectId: "p", planId, upTo: today() });
  ({ row } = await show(cfo, "pay_runs", again));
  assert.deepEqual([row.revenue, row.expenses], [0, 0]);
  await put(cfo, "pay_people", { runId: again, userId: id.Dana, pool: "developers" });
  await refused(409, /Nothing was collected/, cfo, "POST", `/api/records/pay_runs/${again}/do/ask`, {});
  assert.equal((await ceo("DELETE", `/api/records/pay_runs/${again}`)).status, 200);
  assert.equal((await list(cfo, "pay_people")).total, 4, "its people went with it");

  /* What the database holds on to, past every check of the server's. */
  await assert.rejects(look("update pay_runs set revenue = 1 where id = $1", [run]), /does not change/);
  await assert.rejects(look("update pay_payouts set amount = 1 where run_id = $1", [run]), /does not change/);
  await assert.rejects(look("insert into expenses (title, category, amount, spent_on, status) values ('x', 'share', 100, current_date, 'draft')"), /share-out/);
  await refused(400, /share-out/, cfo, "POST", "/api/records/expenses", { title: "Bonus", category: "share", amount: 100, spentOn: today() });

  /* A backup brings it all back, though expenses and payouts point to each other. */
  const made = (await admin("POST", "/api/backups")).data.backups[0];
  const restored = await admin("POST", `/api/backups/${made.id}/restore`);
  assert.equal(restored.status, 200, restored.data.error);
  assert.equal((await show(cfo, "pay_runs", run)).row.status, "paid");
  assert.equal((await list(cfo, "pay_payouts", "status=paid")).total, 4);
});

test("a share-out waits for a count that still adds up, and can be cancelled before anything is paid", async (t) => {
  const { ceo, cfo, dev, id, collect, plan } = await team(t);
  const payment = await collect(peso(5000));
  const planId = await plan({ commission: 0, shares: { developers: 100 } });
  const run = await put(cfo, "pay_runs", { projectId: "p", planId, upTo: today() });
  await put(cfo, "pay_people", { runId: run, userId: id.Dana, pool: "developers" });
  await step(cfo, "pay_runs", run, "ask");
  await step(ceo, "payments", payment, "reverse", { note: "Bounced" });
  await refused(409, /changed since/, ceo, "POST", `/api/records/pay_runs/${run}/do/approve`, {});
  await step(ceo, "pay_runs", run, "back", { note: "Count again" });
  await refused(409, /Nothing was collected/, cfo, "POST", `/api/records/pay_runs/${run}/do/ask`, {});
  await collect(peso(2000));
  await step(cfo, "pay_runs", run, "ask");
  await step(ceo, "pay_runs", run, "approve");
  assert.equal((await list(dev, "pay_payouts")).rows[0].amount, peso(2000));
  await step(ceo, "pay_runs", run, "cancel", { note: "The client asked for a refund" });
  assert.equal((await list(cfo, "pay_payouts")).rows[0].status, "cancelled");
  assert.equal((await list(dev, "pay_runs")).total, 0);
  /* Cancelled, its money can be shared again. */
  const next = await put(cfo, "pay_runs", { projectId: "p", planId, upTo: today() });
  assert.equal((await show(cfo, "pay_runs", next)).row.revenue, peso(2000));
});

/* Money: accounts and their ledger, invoices and payments, expenses and their approval, tools, transfers, the monthly
   drafts, and the reports. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, put, show, list, step, refused } = require("./help/tracker.js");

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
const day = (n) => S.addDays(K.today(), n);
const month = K.today().slice(0, 7);
const peso = (n) => n * 100;

async function team(t) {
  const all = await start(t);
  const [ceo, cfo, coo, dev] = [await all.join("Ben", "ceo"), await all.join("Cory", "cfo"), await all.join("Cody", "coo"), await all.join("Dana", "developer")];
  const smile = await put(all.admin, "companies", { name: "Smile Dental", legalName: "Smile Dental Clinic Inc.", city: "Quezon City" });
  const bank = await put(cfo, "accounts", { name: "Bank", opening: peso(100000), openedOn: day(-90) });
  const reserve = await put(cfo, "accounts", { name: "Reserve", kind: "reserve", openedOn: day(-90) });
  const balance = async (id) => (await show(cfo, "accounts", id)).row.balance;
  const invoice = async (items, more = {}) => put(cfo, "invoices", { title: "Booking app", companyId: smile, items, ...more });
  const issued = async (amount, more) => {
    const id = await invoice([{ what: "Booking app", qty: 1, price: amount }], more);
    await step(cfo, "invoices", id, "issue");
    return id;
  };
  const expense = async (more) => put(cfo, "expenses", { title: "Domain", category: "hosting", amount: peso(1000), spentOn: day(0), ...more });
  const paid = async (id, accountId = bank) => {
    await step(cfo, "expenses", id, "ask");
    await step(ceo, "expenses", id, "approve");
    await step(cfo, "expenses", id, "pay", { accountId, paidOn: day(0) });
  };
  return { ...all, ceo, cfo, coo, dev, smile, bank, reserve, balance, invoice, issued, expense, paid };
}

test("only the CFO and authorized executives see finance, and only approvers make accounts", async (t) => {
  const { admin, ceo, coo, dev, bank, issued } = await team(t);
  await issued(peso(5000));
  for (const kind of ["accounts", "invoices", "payments", "expenses", "tools", "transfers", "subscriptions"]) await refused(403, null, dev, "GET", `/api/records/${kind}`);
  for (const name of ["money", "money-reports"]) await refused(403, null, dev, "GET", `/api/more/${name}`);
  assert.equal((await list(coo, "invoices")).total, 1, "the COO sees");
  await refused(403, null, coo, "POST", "/api/records/invoices", { title: "x", companyId: 1 });
  /* An admin without a position that may approve cannot make or change accounts, not even in the database. */
  await refused(403, null, admin, "POST", "/api/records/accounts", { name: "Cash", openedOn: day(0) });
  await refused(403, null, admin, "PATCH", `/api/records/accounts/${bank}`, { version: 1, name: "Mine" });
  assert.equal((await show(ceo, "accounts", bank)).row.balance, peso(100000));
});

test("an invoice is numbered when issued, stays as it was, and is paid as payments add up", async (t) => {
  const { ceo, cfo, coo, smile, bank, balance, invoice } = await team(t);
  const id = await invoice([{ what: "Design", qty: 1, price: peso(10000) }, { what: "Hours of support", qty: 1.5, price: peso(800) }]);
  let { row } = await show(cfo, "invoices", id);
  assert.deepEqual([row.total, row.paid, row.status, row.number], [peso(11200), 0, "draft", ""]);
  await refused(400, /Only an issued invoice/, cfo, "POST", "/api/records/payments", { invoiceId: id, amount: peso(100), paidOn: day(0), accountId: bank });
  await refused(409, /Add what it is for/, cfo, "POST", `/api/records/invoices/${await invoice([])}/do/issue`, {});
  await step(cfo, "invoices", id, "issue");
  ({ row } = await show(cfo, "invoices", id));
  assert.deepEqual([row.status, row.number, row.issuedOn, row.dueOn], ["issued", `INV-${K.today().slice(0, 4)}-0001`, K.today(), day(15)]);
  await refused(409, /does not change/, cfo, "PATCH", `/api/records/invoices/${id}`, { version: row.version, items: [] });
  await refused(403, null, coo, "POST", `/api/records/invoices/${id}/do/void`, { note: "x" });

  /* No more than what is owed, and nothing from before the account started, or from a day to come. */
  await refused(400, /Only ₱11,200 is still owed/, cfo, "POST", "/api/records/payments", { invoiceId: id, amount: peso(20000), paidOn: day(0), accountId: bank });
  await refused(400, /starts on/, cfo, "POST", "/api/records/payments", { invoiceId: id, amount: peso(100), paidOn: day(-100), accountId: bank });
  await refused(400, /not come yet/, cfo, "POST", "/api/records/payments", { invoiceId: id, amount: peso(100), paidOn: day(1), accountId: bank });
  const first = await put(cfo, "payments", { invoiceId: id, amount: peso(5000), paidOn: day(-2), accountId: bank, reference: "BT-1" });
  const payment = (await show(cfo, "payments", first)).row;
  assert.deepEqual([payment.title, payment.companyId, payment.type], [`${row.number}, Smile Dental`, smile, "project"]);
  ({ row } = await show(cfo, "invoices", id));
  assert.deepEqual([row.status, row.paid], ["issued", peso(5000)]);
  await refused(409, /Reverse its payments first/, ceo, "POST", `/api/records/invoices/${id}/do/void`, { note: "Wrong client" });
  const rest = await put(cfo, "payments", { invoiceId: id, amount: peso(6200), paidOn: day(0), accountId: bank });
  ({ row } = await show(cfo, "invoices", id));
  assert.deepEqual([row.status, row.paid], ["paid", peso(11200)]);
  assert.equal(await balance(bank), peso(111200));
  await refused(409, /does not change/, cfo, "PATCH", `/api/records/payments/${first}`, { version: 1, amount: peso(1) });

  /* A bounced payment is reversed: the money goes back out, and the invoice is owed again. */
  await step(ceo, "payments", rest, "reverse", { note: "The check bounced" });
  ({ row } = await show(cfo, "invoices", id));
  assert.deepEqual([row.status, row.paid], ["issued", peso(5000)]);
  assert.equal(await balance(bank), peso(105000));
  const print = await read(cfo, "invoice-print", `id=${id}`);
  assert.deepEqual([print.number, print.total, print.paid, print.legalName, print.from], [row.number, peso(11200), peso(5000), "Smile Dental Clinic Inc.", "IzipCore AI Solutions"]);
  assert.equal(print.payments.length, 1);
  const second = await invoice([{ what: "More", qty: 2, price: peso(100) }]);
  await step(cfo, "invoices", second, "issue");
  assert.equal((await show(cfo, "invoices", second)).row.number, `INV-${K.today().slice(0, 4)}-0002`);
});

test("an expense is approved by someone else before it is paid, and the ledger cannot be changed", async (t) => {
  const { ceo, cfo, coo, bank, balance, expense, look } = await team(t);
  await refused(403, null, coo, "POST", "/api/records/expenses", { title: "x", amount: 100, spentOn: day(0) });
  const id = await expense({});
  await refused(409, /not possible|draft now/, cfo, "POST", `/api/records/expenses/${id}/do/pay`, { accountId: bank, paidOn: day(0) });
  await step(cfo, "expenses", id, "ask");
  await refused(403, /Someone else/, cfo, "POST", `/api/records/expenses/${id}/do/approve`, {});
  await step(ceo, "expenses", id, "approve");
  await refused(409, /did not|does not change|approval/, cfo, "PATCH", `/api/records/expenses/${id}`, { version: 3, amount: peso(9999) });
  await step(cfo, "expenses", id, "pay", { accountId: bank, paidOn: day(0) });
  assert.equal(await balance(bank), peso(99000));
  await step(ceo, "expenses", id, "reverse", { note: "Refunded" });
  assert.equal(await balance(bank), peso(100000));
  const lines = await look("select kind, amount::float8 as amount from movements order by id");
  assert.deepEqual(lines.map((r) => [r.kind, r.amount]), [["expense", -peso(1000)], ["reversal", peso(1000)]]);
  for (const sql of ["update movements set amount = 1", "delete from movements", "truncate movements"]) await assert.rejects(look(sql), /cannot be/);
  await refused(409, /what it started with stays/, cfo, "PATCH", `/api/records/accounts/${bank}`, { version: (await show(cfo, "accounts", bank)).row.version, opening: 1 });
  /* The balance is counted from the ledger; setting it does nothing. */
  await look("update accounts set balance = 5 where id = $1", [bank]);
  assert.equal(await balance(bank), peso(100000));
});

test("a transfer moves money between accounts only once someone else approves it", async (t) => {
  const { ceo, cfo, bank, reserve, balance } = await team(t);
  await refused(400, /two different/, cfo, "POST", "/api/records/transfers", { fromId: bank, toId: bank, amount: 1, movedOn: day(0), reason: "x" });
  const id = await put(cfo, "transfers", { fromId: bank, toId: reserve, amount: peso(20000), movedOn: day(0), reason: "Three months of costs" });
  assert.equal((await show(cfo, "transfers", id)).row.title, "Bank to Reserve");
  assert.deepEqual([await balance(bank), await balance(reserve)], [peso(100000), 0]);
  await refused(403, /Someone else/, cfo, "POST", `/api/records/transfers/${id}/do/approve`, {});
  await step(ceo, "transfers", id, "approve");
  assert.deepEqual([await balance(bank), await balance(reserve)], [peso(80000), peso(20000)]);
  const no = await put(cfo, "transfers", { fromId: reserve, toId: bank, amount: peso(1), movedOn: day(0), reason: "Test" });
  await step(ceo, "transfers", no, "refuse", { note: "Keep it" });
  assert.equal(await balance(reserve), peso(20000));
  await refused(409, /does not change|refused now/, ceo, "POST", `/api/records/transfers/${no}/do/approve`, {});
});

test("an approved tool is paid in one step, and costing more goes to approval", async (t) => {
  const { ceo, cfo, bank, balance } = await team(t);
  const id = await put(cfo, "tools", { name: "AI assistant", amount: peso(1200), nextOn: day(-1) });
  await refused(409, /draft now/, cfo, "POST", `/api/records/tools/${id}/do/charge`, { charged: peso(1200), paidOn: day(0), accountId: bank });
  await step(cfo, "tools", id, "ask");
  await refused(403, null, cfo, "POST", `/api/records/tools/${id}/do/approve`, {});
  await step(ceo, "tools", id, "approve");
  const before = (await show(cfo, "tools", id)).row.nextOn;
  await step(cfo, "tools", id, "charge", { charged: peso(1250), paidOn: day(0), accountId: bank });
  assert.equal(await balance(bank), peso(98750));
  let { row } = await show(cfo, "tools", id);
  assert(row.nextOn > before);
  let spent = (await list(cfo, "expenses", `toolId=${id}`)).rows;
  assert.deepEqual(spent.map((e) => [e.status, e.amount]), [["paid", peso(1250)]]);
  /* Much more than approved: it waits for someone else to approve it, and nothing is paid. */
  await step(cfo, "tools", id, "charge", { charged: peso(3000), paidOn: day(0), accountId: bank });
  assert.equal(await balance(bank), peso(98750));
  spent = (await list(cfo, "expenses", `toolId=${id}`)).rows;
  const waiting = spent.find((e) => e.status === "waiting");
  assert.equal(waiting.amount, peso(3000));
  await refused(403, /Someone else/, cfo, "POST", `/api/records/expenses/${waiting.id}/do/approve`, {});
});

test("monthly invoices are drafted once for agreements in force and subscriptions, and the reports keep expected apart", async (t) => {
  const { admin, ceo, cfo, coo, dev, sam, smile, bank, issued, expense, paid, nextDay, idOf } = await (async () => {
    const all = await team(t);
    return { ...all, sam: await all.join("Sam", "support") };
  })();
  const agreement = await put(sam, "agreements", { title: "Maintenance, standard", companyId: smile, monthly: peso(5000), startOn: day(-40) });
  await step(sam, "agreements", agreement, "ask");
  await step(coo, "agreements", agreement, "approve");
  const product = await put(admin, "products", { name: "Booking system" });
  const offer = await put(admin, "offers", { name: "Yearly", productId: product, price: peso(36000), per: "year" });
  const sub = await put(cfo, "subscriptions", { title: "Booking, one branch", companyId: smile, productId: product, offerId: offer, startedOn: day(-5) });
  assert.equal((await show(cfo, "subscriptions", sub)).row.monthly, peso(3000));

  await nextDay();
  await nextDay();
  let invoices = (await list(cfo, "invoices")).rows;
  assert.deepEqual(invoices.map((i) => [i.type, i.total, i.status, i.period]).sort(), [["maintenance", peso(5000), "draft", month], ["subscription", peso(3000), "draft", month]]);
  assert.equal((await does(cfo, "draft-invoices", {})).made, 0, "each month is drafted once");
  const first = invoices.find((i) => i.type === "maintenance");
  await step(cfo, "invoices", first.id, "issue");
  await put(cfo, "payments", { invoiceId: first.id, amount: peso(5000), paidOn: day(0), accountId: bank });

  await issued(peso(40000), { dueOn: day(-3) });
  await issued(peso(10000), { dueOn: day(40) });
  const rent = await expense({ title: "Office", category: "rent", amount: peso(7000) });
  await paid(rent);
  /* A share of profit is never typed in here: it is paid from its share-out. */
  await refused(400, /share-out/, cfo, "POST", "/api/records/expenses", { title: "Share", category: "share", amount: peso(500), spentOn: day(0) });
  const money = await read(cfo, "money", `by=month`);
  assert.equal(money.mrr, peso(8000));
  assert.equal(money.owed, peso(50000));
  assert.deepEqual([money.over.collected.at(-1), money.over.spent.at(-1)], [peso(5000), peso(7000)]);
  assert.equal(money.late.length, 1);
  assert.equal(money.drafts, 1);

  const reports = await read(cfo, "money-reports", "by=month");
  assert.deepEqual(reports.current.revenue, [{ name: "maintenance", amount: peso(5000) }]);
  assert.deepEqual(reports.current.expenses.map((e) => e.name), ["rent"]);
  assert.equal(reports.flow.at(-1).closing, peso(100000) + peso(5000) - peso(7000));
  assert.equal(reports.flow.at(-1).in, peso(5000));
  /* The next months expect what is billed every month, and what is invoiced and unpaid, and nothing from the pipeline. */
  const [now, next] = reports.ahead;
  assert.equal(now.recurring, peso(3000), "the subscription's draft is not yet billed");
  assert.equal(next.recurring, peso(8000));
  assert.equal(reports.ahead.reduce((n, m) => n + m.invoiced, 0), peso(50000));
  assert.equal(next.balance, reports.ahead[0].balance + next.invoiced + next.recurring - next.approved - next.tools - next.other);

  /* A goal counts money from the records. */
  const goal = await put(ceo, "goals", { title: "Collect", year: Number(K.today().slice(0, 4)), measure: "revenue", target: { n: peso(100000), unit: "money" }, ownerId: await idOf("Cory") });
  const board = await read(ceo, "goals-board", `year=${K.today().slice(0, 4)}`);
  assert.equal(board.rows.find((g) => g.id === goal).progress.value, peso(5000));
  assert.equal((await read(dev, "goals-board", `year=${K.today().slice(0, 4)}`)).rows.length, 0, "a goal in pesos is not for everyone");
  const stats = await read(coo, "subscription-stats", `product=${product}`);
  assert.deepEqual([stats.active, stats.monthly], [1, peso(3000)]);
});

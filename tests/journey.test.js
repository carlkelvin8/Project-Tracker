/* One client all the way through, the way the company would work: a post brings an inquiry, the deal is won and becomes a
   project, the project is planned, built, tested and released, a ticket is solved, the money comes in and is shared, the
   day is reported, and the dashboard and the assistant tell the same story. Each step is taken by the position that would
   take it, through the same requests the page makes. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");

const day = (n) => S.addDays(K.today(), n);
const peso = (n) => n * 100;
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

test("a client from the first post to the money shared out, each step by the position that takes it", async (t) => {
  const it = await start(t);
  const { admin, join, idOf, nextDay, client } = it;
  const [ceo, cfo, coo, cto, cmo, fe, gio, hana, sam] = [
    await join("Ben", "ceo"), await join("Cory", "cfo"), await join("Cody", "coo"), await join("Cara", "cto"),
    await join("Mia", "cmo"), await join("Fe", "marketing"), await join("Gio", "developer"), await join("Hana", "qa"), await join("Sam", "support")];
  const [{ id: technology }] = await it.look("select id from departments where name = 'Technology'");
  await put(admin, "departments", { version: 1, headId: await idOf("Cara") }, technology);
  const feId = await idOf("Fe");
  const gioId = await idOf("Gio");

  /* Marketing: a campaign and a post, both approved before anything goes out */
  const campaign = await put(fe, "campaigns", { name: "Dental teaser", kind: "teaser", budget: peso(5000), startOn: day(-10), endOn: day(20), channels: ["facebook"], ownerId: feId, message: "No more missed calls", aimLeads: 1 });
  await step(fe, "campaigns", campaign, "ask");
  await step(cmo, "campaigns", campaign, "approve");
  const post = await put(fe, "content", { title: "Missed calls", channel: "facebook", ownerId: feId, campaignId: campaign, words: "How many calls did you miss today?", postAt: new Date(Date.now() + 36e5).toISOString() });
  await step(fe, "content", post, "ask");
  await step(cmo, "content", post, "approve");
  await step(fe, "content", post, "post", { postedAt: new Date().toISOString(), link: "https://facebook.example/1" });
  await step(fe, "content", post, "count", { reach: 900, reactions: 30, comments: 4, clicks: 11 });

  /* Sales: the inquiry it brought, followed to a signed contract and a project */
  const clinic = await put(fe, "companies", { name: "Smile Dental", city: "Quezon City" });
  const doctor = await put(fe, "contacts", { name: "Dr. Rey Santos", companyId: clinic, email: "rey@smile.test", main: true });
  const deal = await put(fe, "deals", { title: "Clinic system", companyId: clinic, contactId: doctor, source: "facebook", inbound: true, campaignId: campaign, value: peso(45000), ownerId: feId });
  await put(fe, "activities", { what: "Showed the booking calendar", kind: "meeting", at: new Date().toISOString(), dealId: deal, nextOn: day(7) });
  await put(fe, "deals", { version: (await show(fe, "deals", deal)).row.version, status: "proposal" }, deal);
  await step(fe, "deals", deal, "win", { value: peso(45000), monthly: peso(2500) });
  await step(fe, "deals", deal, "onboard", { project: "Smile booking" });
  assert.equal((await show(fe, "companies", clinic)).row.status, "client");
  const projectId = (await admin("GET", "/api/state")).data.projects.find((p) => p.name === "Smile booking").id;

  /* The project: who answers for it, what if something goes wrong, then the work */
  const [plan] = (await list(cto, "plans", `q=${encodeURIComponent("Smile booking")}`)).rows;
  assert.equal(plan.companyId, clinic, "onboarding starts the plan with the client");
  await refused(409, /backup developer/, cto, "POST", "/api/more/start-project", { id: projectId });
  await put(cto, "plans", { version: plan.version, managerId: await idOf("Cara"), developerId: gioId, backupId: await idOf("Hana"), contingency: "Hana takes over. The clinic hears within a day." }, plan.id);
  await does(cto, "start-project", { id: projectId });
  await put(cto, "deliverables", { title: "Booking calendar", planId: plan.id, ownerId: gioId, due: day(10) });
  await put(cto, "risks", { title: "The clinic's internet is slow", planId: plan.id });
  await save(cto, (s) => {
    const next = S.saveTask(s, { id: "calendar", projectId, title: "Build the calendar", owner: "Gio", status: "todo" });
    return S.saveTask(next, { id: "remind", projectId, title: "Send reminders", owner: "Gio", status: "todo", needs: ["calendar"] });
  });
  const early = await save(gio, (s) => S.moveTask(s, "remind", "done"));
  assert.deepEqual([early.status, /waits for|first/i.test(early.data.error)], [409, true], early.data.error);
  await save(gio, (s) => S.moveTask(s, "calendar", "done"));
  await save(gio, (s) => S.moveTask(s, "remind", "done"));
  assert.equal((await gio("POST", "/api/tasks/calendar/time", { day: K.today(), minutes: 600 })).status, 200);

  /* Quality: nothing reaches production without its tests, a QA sign-off and someone else's approval */
  const release = await put(gio, "releases", { projectId, build: "1.0", notes: ["Online booking"], rollback: "Deploy the old page again. Gio does it." });
  await step(gio, "releases", release, "test");
  await refused(409, null, hana, "POST", `/api/records/releases/${release}/do/sign`, {});
  await put(hana, "runs", { title: "Regression", releaseId: release, type: "regression", passed: 10 });
  await put(hana, "runs", { title: "Booking from start to end", releaseId: release, type: "e2e", passed: 3 });
  await step(hana, "releases", release, "sign", { note: "All passed" });
  await refused(403, null, gio, "POST", `/api/records/releases/${release}/do/approve`, {});
  await step(cto, "releases", release, "approve");
  await step(gio, "releases", release, "deploy");

  /* Support: a promise of how fast, then a ticket from the client to its close and rating */
  const agreement = await put(sam, "agreements", { title: "Maintenance", companyId: clinic, monthly: peso(2500), startOn: day(-1), endOn: day(364), urgentHours: 2, projectId });
  await step(sam, "agreements", agreement, "ask");
  await step(coo, "agreements", agreement, "approve");
  const { token } = await does(sam, "client-link", { companyId: clinic, name: "Front desk" });
  const theirs = (method, path, data) => client()(method, `/api/help${path}`, data, { Authorization: `Bearer ${token}` });
  const sent = await theirs("POST", "", { title: "Reminders are not sent", about: "Nothing since Monday", name: "Dr. Santos", priority: "urgent" });
  assert.equal(sent.status, 200, sent.data.error);
  const [ticket] = (await list(sam, "tickets")).rows;
  await step(sam, "tickets", ticket.id, "acknowledge");
  await step(sam, "tickets", ticket.id, "troubleshoot");
  await step(gio, "tickets", ticket.id, "resolve", { resolution: "The time zone was wrong" });
  await step(hana, "tickets", ticket.id, "verify");
  await step(sam, "tickets", ticket.id, "tell", { message: "Reminders are sent again." });
  assert.equal((await theirs("POST", `/${ticket.id}/rate`, { score: 5, words: "Fast, thank you" })).status, 200);
  await step(sam, "tickets", ticket.id, "close");

  /* Money: billed, paid, spent, and only the collected amount counts as revenue */
  const bank = await put(cfo, "accounts", { name: "Bank", opening: peso(100000), openedOn: day(-90) });
  const invoice = await put(cfo, "invoices", { title: "Clinic system", companyId: clinic, projectId, items: [{ what: "Build", qty: 1, price: peso(45000) }] });
  await step(cfo, "invoices", invoice, "issue");
  await put(cfo, "payments", { invoiceId: invoice, amount: peso(45000), paidOn: K.today(), accountId: bank });
  const expense = await put(cfo, "expenses", { title: "Server for the clinic", category: "hosting", amount: peso(2000), spentOn: K.today(), projectId });
  await step(cfo, "expenses", expense, "ask");
  await step(ceo, "expenses", expense, "approve");
  await step(cfo, "expenses", expense, "pay", { accountId: bank, paidOn: K.today() });

  /* Profit sharing: rules approved by two, a share-out approved by another, paid only against a signed agreement */
  const rules = await put(cfo, "pay_plans", { title: "Project sharing", commission: 10, shares: { developers: 40, management: 10, qa: 10, company: 40 } });
  await step(cfo, "pay_plans", rules, "ask");
  await step(cfo, "pay_plans", rules, "approve");
  await step(ceo, "pay_plans", rules, "approve");
  const share = await put(cfo, "pay_runs", { projectId, planId: rules, upTo: K.today() });
  await step(cfo, "pay_runs", share, "suggest");
  const people = (await show(cfo, "pay_runs", share)).parts.pay_people.rows.map((p) => `${p.userId} ${p.pool}`).sort();
  assert.deepEqual(people, [`${await idOf("Cara")} management`, `${await idOf("Hana")} qa`, `${gioId} developers`, `${feId} commission`].sort(), "from who managed, tested, built and won it");
  const counted = (await show(cfo, "pay_runs", share)).row;
  assert.deepEqual([counted.revenue, counted.expenses, counted.commission, counted.base], [peso(45000), peso(2000), peso(4500), peso(38500)]);
  await step(cfo, "pay_runs", share, "ask");
  await step(ceo, "pay_runs", share, "approve");
  const [payout] = (await list(gio, "pay_payouts")).rows;
  assert.equal(payout.amount, peso(15400), "40% of what is left");
  assert.equal((await list(gio, "pay_payouts")).total, 1, "only their own");
  const paper = await put(ceo, "pay_agreements", { title: "Sharing agreement", userId: gioId });
  assert.equal((await ceo("POST", `/api/records/pay_agreements/${paper}/files?name=signed.pdf`, "pdf")).status, 200);
  await step(ceo, "pay_agreements", paper, "sign", { signedOn: K.today() });
  await step(cfo, "pay_payouts", payout.id, "pay", { accountId: bank, paidOn: K.today() });

  /* The day's report, approved by the head of the department */
  const report = await does(gio, "start-report", { every: "day", day: K.today() });
  await put(gio, "reports", { version: (await show(gio, "reports", report.id)).row.version, done: ["Booking calendar is live"], issues: ["The clinic's internet is slow"] }, report.id);
  await step(gio, "reports", report.id, "send");
  await step(cto, "reports", report.id, "approve");

  /* A goal that counts itself */
  await put(ceo, "goals", { title: "First clinic client", year: Number(K.today().slice(0, 4)), measure: "won", target: { n: 1 } });

  /* The daily job runs through all of it */
  await nextDay();

  /* The dashboard and the assistant tell the same story, from the records */
  const board = await read(ceo, "dashboard");
  const last = (series) => series.at(-1) + (series.at(-2) ?? 0);
  assert.equal(last(board.money.over.collected), peso(45000));
  assert.equal(last(board.money.over.spent), peso(2000), "a share of profit is not a cost of running the company");
  const books = await read(cfo, "money-reports");
  assert.equal(books.current.expenses.find((r) => r.name === "share")?.amount, peso(15400), "the paid share has its own line in profit and loss");
  assert.equal(board.sales.clients, 1);
  assert.equal(board.delivery.active, 1);
  assert.equal(last(board.marketing.brought.inquiries), 1);
  assert.equal(last(board.marketing.brought.won), 1);
  assert.equal(board.support.satisfaction, 5);
  assert.equal(board.reports.total.reports, 1);
  assert.deepEqual(board.goals.rows.map((g) => [g.title, g.progress.value, g.progress.state]), [["First clinic client", 1, "reached"]]);
  const asked = await ceo("POST", "/api/assistant", { task: "week" });
  assert.equal(asked.status, 200, asked.data.error);
  const answer = (await ceo("GET", "/api/assistant")).data.answers.find((a) => a.id === asked.data.id);
  assert.match(answer.body, /45,000/, "the week's summary has the money that came in");
  await refused(403, null, gio, "GET", "/api/more/dashboard");
  await refused(403, null, gio, "GET", "/api/records/invoices");

  /* And who did what is in the log, which nobody can change */
  const logged = async (area, kind, to) => (await admin("GET", `/api/log?area=${area}`)).data.rows.find((l) => l.kind === kind && l.changes.status?.[1] === to)?.by;
  assert.equal(await logged("quality", "releases", "approved"), "Cara");
  assert.equal(await logged("pay", "pay_runs", "approved"), "Ben");
  assert.equal(await logged("pay", "pay_payouts", "paid"), "Cory");
});

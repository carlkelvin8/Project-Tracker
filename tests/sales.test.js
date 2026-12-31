const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const P = require("../public/period.js");
const { start, put, show, list, step, refused } = require("./help/tracker.js");

test("periods start and end where people expect, across months and years", () => {
  assert.deepEqual(["day", "week", "month", "quarter", "year"].map((by) => P.start(by, "2027-01-03")), ["2027-01-03", "2026-12-28", "2027-01-01", "2027-01-01", "2027-01-01"]);
  assert.deepEqual(["day", "week", "month", "quarter", "year"].map((by) => P.step(by, "2027-01-31", -1)), ["2027-01-30", "2027-01-18", "2026-12-01", "2026-10-01", "2026-01-01"]);
  assert.deepEqual(P.one("quarter", "2027-05-05"), { from: "2027-04-01", to: "2027-06-30", name: "Q2 2027", short: "Q2" });
  assert.equal(P.one("month", "2028-02-10").to, "2028-02-29");
  const { by, all } = P.span("nonsense", "2027-01-15");
  assert.deepEqual([by, all.length, all[0].from, all.at(-1).short], ["month", 12, "2026-02-01", "Jan 2027"]);
});

test("a deal goes along the stages, is followed up on, and becomes a client with a project", async (t) => {
  const { admin, join, idOf } = await start(t);
  const fe = await join("Fe", "marketing");
  const market = await put(fe, "markets", { name: "Clinics", rank: 1 });
  const smile = await put(fe, "companies", { name: "Smile", marketId: market });
  await refused(409, /already here/, fe, "POST", "/api/records/companies", { name: "smile" });
  const other = await put(fe, "companies", { name: "Bean" });
  const ana = await put(fe, "contacts", { name: "Dr. Ana", companyId: smile, main: true });
  const rey = await put(fe, "contacts", { name: "Rey", companyId: smile, main: true });
  assert.equal((await show(fe, "contacts", ana)).row.main, false, "one main contact for each business");
  await refused(400, /another business/, fe, "POST", "/api/records/deals", { title: "Booking", companyId: other, contactId: rey });
  const id = await put(fe, "deals", { title: "Booking", companyId: smile, contactId: rey, ownerId: await idOf("Fe"), value: 5000000, monthly: 250000, source: "facebook", inbound: true });
  const deal = async () => (await show(fe, "deals", id)).row;
  assert.deepEqual([(await deal()).nextOn, (await deal()).worth, (await deal()).rank], [S.addDays(K.today(), 7), 8000000, 1]);

  /* Any stage before the end can be chosen freely; the end takes its own step. */
  await put(fe, "deals", { version: 1, status: "discovery" }, id);
  await refused(409, /step of its own/, fe, "PATCH", `/api/records/deals/${id}`, { version: 2, status: "won" });
  await refused(409, /step of its own/, fe, "POST", "/api/records/deals", { title: "X", companyId: smile, status: "won" });
  /* What was said sets the next follow-up: the day they agreed on, or some days later. */
  const talk = await put(fe, "activities", { what: "Showed the calendar", kind: "demo", at: new Date().toISOString(), dealId: id, nextOn: "2027-08-02", nextStep: "Send the offer" });
  const said = (await show(fe, "activities", talk)).row;
  assert.deepEqual([said.companyId, said.contactId], [smile, rey]);
  assert.deepEqual([(await deal()).nextOn, (await deal()).nextStep], ["2027-08-02", "Send the offer"]);
  await admin("POST", "/api/settings", { key: "followUp", value: 10 });
  await put(fe, "activities", { what: "Called", at: new Date().toISOString(), dealId: id });
  assert.equal((await deal()).nextOn, S.addDays(K.today(), 10));
  await refused(400, /which business/, fe, "POST", "/api/records/activities", { what: "Called", at: new Date().toISOString() });

  await step(fe, "deals", id, "win", { value: 4500000, monthly: 250000 });
  assert.deepEqual([(await deal()).closedOn, (await deal()).nextOn, (await deal()).worth], [K.today(), null, 7500000]);
  assert.equal((await show(fe, "companies", smile)).row.status, "client");
  await refused(409, /step of its own/, fe, "PATCH", `/api/records/deals/${id}`, { version: (await deal()).version, status: "demo" });
  await step(fe, "deals", id, "onboard", { project: "Smile booking" });
  const { data } = await fe("GET", "/api/state");
  const project = data.projects.find((p) => p.name === "Smile booking");
  assert.deepEqual([project.client, project.id, (await deal()).projectId], ["Smile", (await deal()).projectId, project.id]);
  const tasks = data.tasks.filter((x) => x.projectId === project.id);
  assert.deepEqual([tasks.length, tasks[0].title, tasks[0].owner, tasks[0].source, tasks[0].due], [7, "Send the welcome email", "Fe", `deals:${id}`, S.addDays(K.today(), 1)]);
  await step(fe, "deals", id, "finish");

  const lost = await put(fe, "deals", { title: "Menu", companyId: other });
  await refused(400, /Why/, fe, "POST", `/api/records/deals/${lost}/do/lose`, { note: "Chose a cousin" });
  await step(fe, "deals", lost, "lose", { lostWhy: "rival", note: "Chose a cousin" });
  const { approvals, row } = await show(fe, "deals", lost);
  assert.deepEqual([approvals.length, row.lostWhy], [0, "rival"]);

  const results = (await fe("GET", "/api/more/sales?by=month")).data;
  const last = Object.fromEntries(Object.entries(results.over).map(([name, values]) => [name, values.at(-1)]));
  assert.deepEqual(last, { deals: 2, leads: 1, meetings: 1, won: 1, lost: 1, once: 4500000, yearly: 3000000, daysToWin: 0 });
  assert.deepEqual([results.sources[0], results.markets[0], results.lost], [{ name: "facebook", added: 1, won: 1, worth: 7500000 }, { name: "Clinics", added: 1, won: 1, worth: 7500000 }, [{ name: "rival", n: 1 }]]);
  assert.deepEqual(results.funnel.sort((a, b) => a.far - b.far), [{ far: 1, n: 1 }, { far: 12, n: 1 }]);
  await refused(403, null, await join("Dev", "developer"), "GET", "/api/more/sales");
});

test("prospects from a spreadsheet: new ones are added once, and what is wrong is said", async (t) => {
  const { join } = await start(t);
  const fe = await join("Fe", "marketing");
  await put(fe, "companies", { name: "Smile" });
  const rows = [{ company: "Bright", market: "Clinics", website: "bright.example", contact: "Dr. Uy", email: "uy@bright.example" }, { company: "bright", contact: "Lea", email: "lea@bright.example" },
    { company: "SMILE", phone: "123" }, { company: "" }, { company: "Molar", market: "clinics", website: "javascript:alert(1)", email: "not an email" }];
  const { data } = await fe("POST", "/api/more/prospects", { rows, deals: "Booking", origin: "Directory" });
  assert.deepEqual([data.added, data.contacts, data.deals, data.problems.map((p) => p.row)], [2, 2, 2, [1, 2, 3, 4, 4]]);
  const companies = (await list(fe, "companies", "sort=name")).rows;
  assert.deepEqual(companies.map((c) => [c.name, c.website, c.origin]), [["Bright", "https://bright.example", "Directory"], ["Molar", "", "Directory"], ["Smile", "", ""]]);
  assert.equal((await list(fe, "markets")).total, 1);
  const again = (await fe("POST", "/api/more/prospects", { rows })).data;
  assert.deepEqual([again.added, again.contacts, again.deals], [0, 0, 0]);
  await refused(400, /200/, fe, "POST", "/api/more/prospects", { rows: Array.from({ length: 201 }, () => rows[0]) });
  await refused(403, null, await join("Ian", "support"), "POST", "/api/more/prospects", { rows });
});

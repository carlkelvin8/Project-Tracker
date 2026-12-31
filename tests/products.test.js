const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");

test("a product is only proposed at first, and approved after research, by someone else who can approve", async (t) => {
  const { admin, join, give, idOf } = await start(t);
  const [dev, ceo] = [await join("Dev", "developer"), await join("Cy", "ceo")];
  /* Whatever is sent along, it starts as proposed. */
  const id = await put(dev, "products", { name: "Booking", status: "launched", rank: 1 });
  const { row } = await show(dev, "products", id);
  assert.deepEqual([row.status, row.can.actions], ["proposed", ["research"]]);
  await refused(409, /in the meantime|not possible/, dev, "POST", `/api/records/products/${id}/do/ask`, {});
  await refused(403, null, dev, "POST", `/api/records/products/${id}/do/drop`, { note: "x" });
  await step(dev, "products", id, "research");
  await step(dev, "products", id, "validate");
  await refused(409, /someone leads it, the problem and what it does are written down, market research.+and what possible customers say/, dev, "POST", `/api/records/products/${id}/do/ask`, {});
  await put(dev, "products", { version: 3, ownerId: await idOf("Dev"), problem: "Missed calls", offer: "Online booking" }, id);
  const study = await put(dev, "studies", { title: "Ten offices", productId: id, kind: "interview", asked: 10 });
  await put(dev, "studies", { title: "What others offer", productId: id, kind: "rival", found: "Two others" });
  assert.deepEqual((await show(dev, "products", id)).gate.checks.map(([, ok]) => ok), [true, true, true, false], "an interview without what was learned does not count");
  await put(dev, "studies", { version: 1, found: "Eight of ten want it" }, study);
  await step(dev, "products", id, "ask", { note: "See the interviews" });
  assert.deepEqual((await ceo("GET", "/api/waiting")).data.rows.map((r) => [r.name, r.by]), [["Booking", "Dev"]]);
  await refused(403, null, dev, "POST", `/api/records/products/${id}/do/approve`, {});
  /* With the right to approve too, but it was theirs */
  await give("Dev", "developer", "cto");
  await refused(403, /Someone else/, dev, "POST", `/api/records/products/${id}/do/approve`, {});
  await refused(403, null, admin, "POST", `/api/records/products/${id}/do/approve`, {});
  await step(ceo, "products", id, "approve", { note: "Go" });
  const after = await show(dev, "products", id);
  assert.deepEqual([after.row.status, after.approvals.map((a) => [a.by, a.step, a.note])], ["approved", [["Cy", "Approved", "Go"]]]);
  await step(ceo, "products", id, "pause", { note: "No one free" });
  await step(ceo, "products", id, "resume");
  assert.equal((await show(dev, "products", id)).row.status, "approved", "back to where it was");
});

test("a product is launched only when its first version, launch list, price and rules are ready", async (t) => {
  const { admin, join, give, idOf } = await start(t);
  await give("Ana", "ceo");
  const cto = await join("Cy", "cto");
  const id = await put(admin, "products", { name: "Till", ownerId: await idOf("Ana"), problem: "a", offer: "b", rules: "Receipts have to follow the tax rules" });
  for (const kind of ["market", "survey"]) await put(admin, "studies", { title: kind, productId: id, kind, found: "Yes" });
  for (const name of ["research", "validate", "ask"]) await step(admin, "products", id, name);
  await step(cto, "products", id, "approve");
  await step(cto, "products", id, "build");
  const launch = () => cto("POST", `/api/records/products/${id}/do/launch`, {});
  assert.match((await launch()).data.error, /first version is done \(0 of 0\), the launch list is done \(0 of 0\), an approved price, a release of it that passed QA is in production, and someone qualified confirmed/);

  const feature = await put(cto, "features", { title: "Sell", productId: id, first: true, weight: "must" });
  await put(cto, "features", { title: "Discounts", productId: id, weight: "later" });
  const offer = await put(admin, "offers", { name: "Basic", productId: id, price: 150000, status: "approved" });
  assert.equal((await show(cto, "offers", offer)).row.status, "draft");
  assert.equal((await cto("POST", "/api/more/launches", { product: id })).data.added, 9);
  assert.equal((await cto("POST", "/api/more/launches", { product: id })).data.added, 0);
  const { products } = (await cto("GET", "/api/more/roadmap?year=2027")).data;
  assert.deepEqual([products[0].first, products[0].firstDone], [1, 0]);

  await put(cto, "features", { version: 1, status: "done" }, feature);
  for (const item of (await list(cto, "launches")).rows) await put(cto, "launches", { version: 1, status: item.title === "Support is ready" ? "skipped" : "done" }, item.id);
  await step(admin, "offers", offer, "ask");
  await step(cto, "offers", offer, "approve");
  /* Its release is signed off by QA and approved by someone else, then deployed. */
  assert.match((await launch()).data.error, /First: a release of it that passed QA is in production and someone qualified/);
  const qa = await join("Hana", "qa");
  const release = await put(cto, "releases", { productId: id, build: "1.0", notes: ["Selling"], rollback: "Turn it off" });
  await step(cto, "releases", release, "test");
  await put(cto, "runs", { title: "All of it", releaseId: release, passed: 4 });
  await step(qa, "releases", release, "sign");
  await step(admin, "releases", release, "approve");
  await step(cto, "releases", release, "deploy");
  assert.match((await launch()).data.error, /First: someone qualified confirmed that it follows its rules\.$/);
  const { row } = await show(cto, "products", id);
  await put(cto, "products", { version: row.version, rulesMet: true, rulesBy: "The accountant, 5 Jan" }, id);
  assert.equal((await launch()).status, 200);

  /* An approved price stays as it is, until someone opens it again, and then it needs approval again. */
  assert.match((await admin("PATCH", `/api/records/offers/${offer}`, { version: 3, price: 1 })).data.error, /approved price does not change/);
  await step(admin, "offers", offer, "change");
  const { row: open, approvals } = await show(admin, "offers", offer);
  assert.deepEqual([open.status, open.price, approvals.map((a) => a.void)], ["draft", 150000, [true]]);
  await refused(409, /belong/, admin, "DELETE", `/api/records/products/${id}`);
});

test("milestones of a hidden project are hidden too, and a deleted project stays while they point to it", async (t) => {
  const { admin, join, nextDay, look } = await start(t);
  const dev = await join("Dev", "developer");
  await save(admin, (s) => S.saveProject(S.saveProject(s, { id: "p", name: "Site" }), { id: "q", name: "Secret", people: [] }));
  await put(dev, "milestones", { title: "Design approved", projectId: "p", due: K.today() });
  const secret = await put(admin, "milestones", { title: "Hidden", projectId: "q" });
  assert.deepEqual((await list(dev, "milestones")).rows.map((r) => r.title), ["Design approved"]);
  assert.equal((await dev("GET", `/api/records/milestones/${secret}`)).status, 404);
  assert.match((await dev("POST", "/api/records/milestones", { title: "X", projectId: "q" })).data.error, /not here any more/);
  await save(admin, (s) => ({ ...s, projects: s.projects.filter((p) => p.id !== "q") }));
  await look("update projects set deleted_at = '2020-01-01' where id = 'q'");
  assert.equal(await nextDay(), true);
  assert.equal((await look("select count(*)::integer as n from projects where id = 'q'"))[0].n, 1);
});

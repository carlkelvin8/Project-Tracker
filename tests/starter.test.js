/* A starter file: a company's first records, loaded by an admin, with the same checks as records typed in. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { start, list, refused } = require("./help/tracker.js");

const FILE = {
  about: "Made up for the test",
  settings: { firstDay: "2027-02-01" },
  markets: [{ name: "Bakeries", rank: 1, about: "Orders that do not get lost" }, { name: "Gyms", rank: 2 }],
  products: [{ name: "Order book", rank: 1, horizon: "now", status: "launched" }],
  pay_plans: [{ title: "First plan", basis: "net", commission: 5, shares: { company: 100 }, status: "approved" }],
  goals: [{ title: "Three clients", year: 2027, category: "clients", measure: "won", target: { n: 3, unit: "number" } }],
};

test("an admin loads a starter file once; it adds what is not there, and approves nothing", async (t) => {
  const { admin, join } = await start(t);
  const ceo = await join("Ben", "ceo");
  await refused(403, null, ceo, "POST", "/api/more/starter", FILE);

  const first = await admin("POST", "/api/more/starter", FILE);
  assert.equal(first.status, 200, first.data.error);
  assert.deepEqual([first.data.added, first.data.skipped], [{ markets: 2, products: 1, pay_plans: 1, goals: 1 }, 0]);
  assert.equal((await admin("GET", "/api/settings")).data.values.firstDay, "2027-02-01");
  assert.deepEqual((await list(admin, "products")).rows.map((p) => [p.name, p.status, p.rank]), [["Order book", "proposed", 1]]);
  assert.deepEqual((await list(admin, "pay_plans")).rows.map((p) => [p.title, p.status, p.commission]), [["First plan", "draft", 5]]);

  /* Again, and with a new one: only the new one comes in. */
  const again = (await admin("POST", "/api/more/starter", { ...FILE, markets: [...FILE.markets, { name: "Florists" }] })).data;
  assert.deepEqual([again.added, again.skipped], [{ markets: 1 }, 5]);

  /* What cannot be read or saved stops the whole file, so nothing comes in half. */
  await refused(400, /cannot add "users"/, admin, "POST", "/api/more/starter", { users: [] });
  await refused(400, /has to be a list/, admin, "POST", "/api/more/starter", { markets: { name: "One" } });
  await refused(400, /The product "Bad one"/, admin, "POST", "/api/more/starter", { markets: [{ name: "Cafes" }], products: [{ name: "Bad one", rank: 500 }] });
  assert.ok(!(await list(admin, "markets")).rows.some((m) => m.name === "Cafes"));
});

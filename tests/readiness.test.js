const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../public/store.js");
const K = require("../public/kinds.js");
const { start, put, show, list, refused } = require("./help/tracker.js");

test("the readiness checklist: the usual items once, a document where one is needed, and how far it is", async (t) => {
  const { admin, join, idOf, db } = await start(t);
  const [ben, cy] = [await join("Ben", "marketing"), await join("Cy")];
  const firstDay = S.addDays(K.today(), 1);
  await refused(403, /admin/, ben, "POST", "/api/settings", { key: "firstDay", value: firstDay });
  await refused(400, /not a date/, admin, "POST", "/api/settings", { key: "firstDay", value: "soon" });
  await admin("POST", "/api/settings", { key: "firstDay", value: firstDay });
  const own = await put(ben, "readiness", { title: "business CARDS", topic: "sales" });
  assert.equal((await ben("GET", "/api/more/readiness")).data.usual, 15);
  await refused(403, /position/, cy, "POST", "/api/more/readiness", {});
  assert.deepEqual([(await ben("POST", "/api/more/readiness", {})).data.added, (await ben("POST", "/api/more/readiness", {})).data.added], [15, 0]);
  const { rows, total } = await list(cy, "readiness", "sort=title");
  assert.deepEqual([total, rows.filter((r) => r.due === firstDay).length, rows.filter((r) => r.proof).length, rows[0].can.change], [16, 15, 3, false]);
  await refused(404, null, cy, "GET", "/api/more/constructor");

  const { id } = rows.find((r) => r.title === "Company profile PDF");
  const change = (row) => ben("PATCH", `/api/records/readiness/${id}`, row);
  assert.match((await change({ version: 1, status: "done" })).data.error, /needs a document/);
  assert.equal((await ben("POST", `/api/records/readiness/${id}/files?name=profile.pdf`, "pdf")).status, 200);
  assert.equal((await change({ version: 1, status: "done" })).status, 200);
  await put(ben, "readiness", { version: 1, status: "blocked", blocker: "No printer" }, own);
  assert.equal((await show(ben, "readiness", own)).row.blocker, "No printer");
  await put(ben, "readiness", { version: 2, status: "skipped" }, own);
  assert.equal((await show(ben, "readiness", own)).row.blocker, "", "nothing is in its way any more");
  const { topics } = (await cy("GET", "/api/more/readiness")).data;
  assert.deepEqual(topics.find((x) => x.topic === "sales"), { topic: "sales", total: 6, ready: 1, blocked: 0, late: 0 });

  /* A day before, whoever has one hears of it, and the approvers of what nobody has. */
  await put(admin, "readiness", { version: 1, ownerId: await idOf("Cy") }, rows.find((r) => r.title === "Website domain").id);
  await db.write((x) => x.remind());
  const heard = (await cy("GET", "/api/state")).data.notices.filter((n) => n.kind === "due");
  assert.deepEqual(heard.map((n) => [n.heading, n.comment.startsWith("Due ")]), [["Website domain", true]]);
});

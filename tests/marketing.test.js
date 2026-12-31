const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, put, show, list, step, refused } = require("./help/tracker.js");
const soon = () => new Date(Date.now() + 864e5).toISOString();

test("a post is made, approved by someone else, posted, and only then counted", async (t) => {
  const { join, db, idOf } = await start(t);
  const [fe, dan, dev] = [await join("Fe", "marketing"), await join("Dan", "cmo"), await join("Dev", "developer")];
  const id = await put(fe, "content", { title: "Ten calls a day", channel: "facebook", ownerId: await idOf("Fe") });
  const row = async () => (await show(fe, "content", id)).row;
  await refused(409, /text or a file and the day/, fe, "POST", `/api/records/content/${id}/do/ask`, {});
  await put(fe, "content", { version: 1, words: "How many calls did you miss today?", postAt: soon() }, id);
  await step(fe, "content", id, "ask");
  assert.deepEqual((await dan("GET", "/api/waiting")).data.rows.map((r) => [r.kind, r.name]), [["content", "Ten calls a day"]]);
  await refused(409, /Choose Change it/, fe, "PATCH", `/api/records/content/${id}`, { version: (await row()).version, words: "Other" });
  await refused(403, null, fe, "POST", `/api/records/content/${id}/do/approve`, {});
  await step(dan, "content", id, "back", { note: "Ask one question, not two" });
  await step(fe, "content", id, "ask");
  await step(dan, "content", id, "approve");
  /* Changing it takes a new approval. */
  await step(fe, "content", id, "change");
  assert.equal((await show(fe, "content", id)).approvals.at(-1).void, true);
  await refused(409, /being made now/, fe, "POST", `/api/records/content/${id}/do/post`, { postedAt: new Date().toISOString() });
  await step(fe, "content", id, "ask");
  await step(dan, "content", id, "approve");
  await refused(400, /still to come/, fe, "POST", `/api/records/content/${id}/do/post`, { postedAt: soon() });
  await step(fe, "content", id, "post", { postedAt: new Date().toISOString(), link: "https://facebook.example/1" });
  await step(fe, "content", id, "count", { reach: 900, reactions: 30, comments: 4, clicks: 11 });
  assert.deepEqual([(await row()).engaged, (await row()).reach, (await row()).countedOn, (await row()).status], [45, 900, K.today(), "posted"]);

  /* The database keeps the order too, for what the server might get wrong. */
  const me = { id: await idOf("Fe") };
  for (const status of ["approved", "posted"]) {
    await assert.rejects(db.write(async (x) => {
      await x.become(me);
      await x.run("insert into content (title, channel, format, status) values ('x', 'facebook', 'post', ?)", status);
    }), { code: "42501" }, status);
  }

  const reused = await fe("POST", "/api/more/reuse", { id, channels: ["linkedin", "instagram"] });
  assert.equal(reused.data.added, 2);
  const copies = (await show(fe, "content", id)).parts.content.rows;
  assert.deepEqual(copies.map((c) => [c.channel, c.status, c.words, c.postAt]).sort(), [["instagram", "writing", "How many calls did you miss today?", null], ["linkedin", "writing", "How many calls did you miss today?", null]]);
  await refused(400, /options/, fe, "POST", "/api/more/reuse", { id, channels: ["radio"] });
  await refused(403, null, dev, "GET", "/api/more/marketing");
  await refused(403, null, dev, "POST", "/api/more/reuse", { id, channels: ["linkedin"] });
});

test("a campaign and a work plan are counted by what they brought in, not by posts alone", async (t) => {
  const { admin, join, idOf } = await start(t);
  const [fe, dan, eva] = [await join("Fe", "marketing"), await join("Dan", "cmo"), await join("Eva", "cfo")];
  const today = K.today();
  const campaign = await put(fe, "campaigns", { name: "January", kind: "teaser", budget: 500000, startOn: S.addDays(today, -10), endOn: S.addDays(today, 10), channels: ["facebook", "email"] });
  await refused(409, /Someone leads it, what is in it for them, and what it should bring/i, fe, "POST", `/api/records/campaigns/${campaign}/do/ask`, {});
  await refused(400, /ends before it starts/, fe, "PATCH", `/api/records/campaigns/${campaign}`, { version: 1, endOn: S.addDays(today, -11) });
  await put(fe, "campaigns", { version: 1, ownerId: await idOf("Fe"), message: "No more missed calls", aimLeads: 5 }, campaign);
  await step(fe, "campaigns", campaign, "ask");
  await step(dan, "campaigns", campaign, "approve");

  const company = await put(fe, "companies", { name: "Smile" });
  const deal = (more) => put(fe, "deals", { title: "Booking", companyId: company, ...more });
  const first = await deal({ source: "facebook", inbound: true, campaignId: campaign });
  await deal({ source: "referral", inbound: true });
  await deal({ source: "event", campaignId: campaign });
  await put(fe, "deals", { version: 1, status: "qualified" }, first);
  await put(fe, "activities", { what: "Showed it", kind: "demo", at: new Date().toISOString(), dealId: first });
  await step(fe, "deals", first, "win", { value: 1000000, monthly: 100000 });
  const expected = { inquiries: 1, leads: 1, meetings: 1, won: 1, worth: 2200000, engaged: 0, reach: 0, posts: 0 };
  assert.deepEqual((await show(fe, "campaigns", campaign)).results, expected);
  assert.deepEqual((await show(fe, "campaigns", campaign)).parts.deals.total, 2);

  const plan = await put(fe, "workplans", { title: "This month", startOn: S.addDays(today, -5), endOn: today, goal: "New clinics", steps: ["Post twice a week"], aimLeads: 3 });
  assert.deepEqual((await show(fe, "workplans", plan)).results, expected);
  const { data } = await fe("GET", "/api/more/marketing?by=day");
  assert.deepEqual(Object.fromEntries(Object.entries(data.over).map(([name, values]) => [name, values.at(-1)])), expected);
  assert.deepEqual(data.channels.map((c) => [c.key, c.inquiries, c.won]), [["facebook", 1, 1]]);
  assert.deepEqual(data.campaigns.map((c) => [c.name, c.leads, c.worth]), [["January", 1, 2200000]]);

  /* Without a look at Sales there is nothing about deals, rather than zeros. */
  assert.equal((await admin("POST", "/api/rights", { position: "cfo", area: "sales", level: 0 })).status, 200);
  const less = (await eva("GET", "/api/more/marketing?by=day")).data;
  assert.deepEqual([less.hidden, Object.keys(less.over)], [true, ["engaged", "reach", "posts"]]);
  assert.deepEqual(Object.keys((await show(eva, "campaigns", campaign)).results), ["engaged", "reach", "posts"]);
  assert.equal((await list(eva, "campaigns")).rows[0].name, "January");
});

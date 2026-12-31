/* The assistant: who may ask what, what it says from the records alone, what goes to an AI, and what it never does. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, save, withSite, put, show, list, step, refused } = require("./help/tracker.js");

const peso = (n) => n * 100;
const today = K.today();
const page = async (call) => {
  const res = await call("GET", "/api/assistant");
  assert.equal(res.status, 200, res.data.error);
  return res.data;
};
/* Asks, and gives the answer that was kept */
async function ask(call, task, more = {}) {
  const res = await call("POST", "/api/assistant", { task, ...more });
  assert.equal(res.status, 200, `${task}: ${res.data.error}`);
  return (await page(call)).answers.find((a) => a.id === res.data.id);
}

test("each person is offered only what they may see, and gets back only their own answers", async (t) => {
  const { admin, join, idOf, look, nextDay } = await start(t);
  const [ceo, dev] = [await join("Ben", "ceo"), await join("Dana", "developer")];
  await save(admin, withSite);

  for (const task of ["company", "week", "followups", "marketing", "email", "reports"]) await refused(403, null, dev, "POST", "/api/assistant", { task });
  await refused(400, /not understood/, dev, "POST", "/api/assistant", { task: "nonsense" });
  assert.equal((await ask(dev, "risks")).task, "risks");
  assert.equal((await ask(dev, "bottlenecks")).task, "bottlenecks");
  assert.equal((await page(dev)).answers.length, 2);
  assert.equal((await page(ceo)).answers.length, 0, "nobody sees the answers of others");
  assert.equal((await page(dev)).choose, false);
  assert.equal((await page(ceo)).choose, true);

  /* An answer is shown only while the person may still see what it was made from. */
  const money = await ask(ceo, "company");
  assert.match(money.body, /## Money/);
  await admin("POST", `/api/people/${await idOf("Ben")}/positions`, { positions: ["developer"] });
  assert.deepEqual((await page(ceo)).answers.map((a) => a.id), []);

  const [mine] = (await page(dev)).answers;
  await refused(404, null, ceo, "DELETE", `/api/assistant/${mine.id}`);
  assert.equal((await dev("DELETE", `/api/assistant/${mine.id}`)).status, 200);
  assert.equal((await page(dev)).answers.length, 1);

  /* Old answers go for good. */
  await look("update assistant_answers set deleted_at = now() - interval '31 days' where id = $1", [mine.id]);
  await look("update assistant_answers set at = now() - interval '91 days' where task = 'company'");
  await nextDay();
  assert.deepEqual((await look("select task from assistant_answers order by id")).map((row) => row.task), ["risks"]);
});

test("without an AI, the answers are worded from the records", async (t) => {
  const { admin, join, idOf, look, outbox } = await start(t);
  const [ceo, cfo, cmo] = [await join("Ben", "ceo"), await join("Cory", "cfo"), await join("Mia", "cmo")];
  await save(admin, withSite);
  await look("update projects set phase = 'active' where id = 'p'");

  const dental = await put(cmo, "markets", { name: "Dental clinics", rank: 1, about: "Fewer missed appointments" });
  const coffee = await put(cmo, "markets", { name: "Coffee shops", rank: 2 });
  const smile = await put(cmo, "companies", { name: "Smile Corner", marketId: dental, city: "Cebu" });
  const bean = await put(cmo, "companies", { name: "Bean There", marketId: coffee });
  const santos = await put(cmo, "contacts", { name: "Lea Santos", callName: "Dr. Santos", companyId: smile, email: "lea@smile.test", role: "Owner" });
  const late = S.addDays(today, -4);
  await put(cmo, "deals", { title: "Loyalty app", companyId: bean, value: peso(900000), nextOn: late, nextStep: "Call them" });
  await put(cmo, "deals", { title: "Booking system", companyId: smile, contactId: santos, value: peso(30000), monthly: peso(2000), nextOn: late });
  await put(cmo, "deals", { title: "Website", companyId: bean, nextOn: S.addDays(today, 30) });

  const follow = await ask(cmo, "followups");
  const lines = follow.body.split("\n").filter((line) => line.startsWith("- "));
  assert.equal(lines.length, 2, "not the one that is a month away");
  assert.match(lines[0], /^- Smile Corner: Booking system, at prospect identified\. The follow-up was due .* Worth ₱54,000 in the first year/, "dental clinics come first");
  assert.match(lines[1], /^- Bean There: Loyalty app.*Next: Call them/);
  assert.equal(follow.byAi, false);
  assert.equal(follow.askedAi, false);

  const risk = await ask(ceo, "risks");
  assert.match(risk.body, /## Site: needs a plan/);
  assert.match(risk.body, /No plan yet for what to do if something goes wrong/);

  const invoice = await put(cfo, "invoices", { title: "Hosting", companyId: smile, dueOn: S.addDays(today, -3), items: [{ what: "Hosting", qty: 1, price: peso(2000) }] });
  await step(cfo, "invoices", invoice, "issue");
  const company = await ask(ceo, "company");
  assert.match(company.body, /^## What to do next\n- Collect the 1 invoice past due, ₱2,000\. \(CFO\)/);
  assert.match(company.body, /## Money\n- Collected ₱0, the same as before\./);
  const week = await ask(ceo, "week");
  assert.match(week.subject, /^Week of /);
  const stuck = await ask(ceo, "bottlenecks");
  assert.match(stuck.body, /## Deals with a late or no follow-up\n- Smile Corner|## Deals with a late or no follow-up\n- Bean There/);
  assert.match((await ask(cmo, "marketing")).body, /## What to try next[^]*Nothing is planned for the next two weeks[^]*Write for Dental clinics first: Fewer missed appointments/);
  assert.match((await ask(ceo, "reports")).body, /No approved report/);

  /* A draft for one person, which is then an email like any other: not sent */
  await refused(400, /Choose what the email is for/, cmo, "POST", "/api/assistant", { task: "email", contactId: santos });
  const draft = await ask(cmo, "email", { contactId: santos, purpose: "meeting", about: "I saw your new branch in Mandaue." });
  assert.match(draft.body, /^Subject: A short meeting about Smile Corner\n\nGood day, Dr\. Santos\.\n\nI saw your new branch in Mandaue\./);
  assert.match(draft.body, /our software/, "no product yet");
  assert.deepEqual(draft.refs, { contactId: santos });
  const saved = (await cmo("POST", `/api/assistant/${draft.id}/draft`)).data;
  const email = (await show(cmo, "messages", saved.id)).row;
  assert.deepEqual([email.status, email.contactId, email.subject, email.ownerId], ["draft", santos, "A short meeting about Smile Corner", await idOf("Mia")]);
  assert.equal(outbox.length, 0);
  await refused(404, null, cmo, "POST", `/api/assistant/${follow.id}/draft`);
  await put(cmo, "suppressions", { address: "lea@smile.test", why: "asked" });
  await refused(409, /no more emails/, cmo, "POST", "/api/assistant", { task: "email", contactId: santos, purpose: "follow" });

  /* A meeting, from its minutes and tasks */
  const meeting = await put(ceo, "meetings", { title: "Kickoff", kind: "other", startAt: new Date(Date.now() - 36e5).toISOString(), how: "online", people: [await idOf("Ben")], agenda: ["Targets"] });
  await refused(409, /no minutes/, ceo, "POST", "/api/assistant", { task: "minutes", meetingId: meeting });
  await put(ceo, "meetings", { version: (await show(ceo, "meetings", meeting)).row.version, notes: "We agreed on the targets.", decisions: ["Start with dental clinics"] }, meeting);
  await save(ceo, (s) => S.saveTask(s, { id: "m1", projectId: "p", title: "List clinics", owner: "Mia", source: `meetings:${meeting}` }));
  const minutes = await ask(ceo, "minutes", { meetingId: meeting });
  assert.match(minutes.body, /## Decided\n- Start with dental clinics\n\n## To do\n- List clinics \(Mia\)\./);

  /* Each request is in the activity log, and a client's name only for those who may see clients. */
  assert.equal((await admin("POST", "/api/rights", { position: "developer", area: "log", level: 1 })).status, 200);
  const asks = async (call) => (await call("GET", "/api/log")).data.rows.filter((row) => row.kind === "assistant_answers").map((row) => row.title);
  assert.ok((await asks(ceo)).includes("Draft an email: Lea Santos"));
  const dev = await join("Dana", "developer");
  await ask(cmo, "followups");
  const theirs = await asks(dev);
  assert.ok(theirs.includes("Who to follow up"));
  assert.ok(!theirs.some((title) => title.includes("Lea Santos")));
});

test("with an AI chosen, it writes from the records, and the built-in answer stays when it cannot", async (t) => {
  const asked = [];
  let fail = "";
  const ai = {
    models: async () => [{ id: "model-a", name: "Model A" }],
    write: async (request) => {
      asked.push(request);
      if (fail) throw new Error(fail);
      return { text: "## From the AI\n- Call them today.", model: request.model };
    },
    reasonOf: (error) => error.message,
  };
  const { admin, join, look } = await start(t, { ai });
  const [ceo, cmo, dev] = [await join("Ben", "ceo"), await join("Mia", "cmo"), await join("Dana", "developer")];
  const smile = await put(cmo, "companies", { name: "Smile Corner" });
  await put(cmo, "contacts", { name: "Lea Santos", companyId: smile, email: "lea@smile.test", phone: "0917 111 2222" });
  await put(cmo, "deals", { title: "Booking", companyId: smile, value: peso(1000) });

  /* Nothing goes to the AI before someone who may has chosen it. */
  assert.deepEqual((await page(ceo)).ai, { key: true, on: false, model: "", limit: 40, left: 40 });
  assert.equal((await ask(ceo, "followups")).askedAi, false);
  await refused(403, null, dev, "GET", "/api/assistant/models");
  await refused(403, null, dev, "POST", "/api/assistant/model", { model: "model-a" });
  await refused(400, /does not offer/, ceo, "POST", "/api/assistant/model", { model: "model-b" });
  assert.deepEqual((await ceo("GET", "/api/assistant/models")).data.models, [{ id: "model-a", name: "Model A" }]);
  assert.equal((await ceo("POST", "/api/assistant/model", { model: "model-a" })).status, 200);
  assert.equal(asked.length, 0);

  const answer = await ask(cmo, "followups", { focus: "Only Cebu" });
  assert.deepEqual([answer.byAi, answer.model, answer.body], [true, "model-a", "## From the AI\n- Call them today."]);
  assert.equal(asked.length, 1);
  assert.match(asked[0].system, /Never invent/);
  assert.match(asked[0].prompt, /Smile Corner/);
  assert.match(asked[0].prompt, /"Only Cebu"/);

  /* What the person may not see does not go along, nor do email addresses and phone numbers. */
  await ask(cmo, "email", { contactId: 1, purpose: "follow" });
  await ask(dev, "bottlenecks");
  assert.doesNotMatch(asked.at(-2).prompt, /lea@smile\.test|0917/);
  assert.match(asked.at(-2).prompt, /Lea Santos/);
  assert.doesNotMatch(asked.at(-1).prompt, /Smile Corner|quietDeals/, "a developer has no sales");

  fail = "The AI service is busy.";
  const fallback = await ask(cmo, "followups");
  assert.equal(fallback.byAi, false);
  assert.match(fallback.body, /Follow up in this order/);
  assert.equal(fallback.problem, "The AI service is busy. This one is worded from the records.");
  fail = "";

  /* A limit for the day, for everyone together */
  assert.equal((await admin("POST", "/api/settings", { key: "assistantDaily", value: (await look("select count(*)::integer as n from assistant_answers where asked_ai"))[0].n })).status, 200);
  const before = asked.length;
  const over = await ask(ceo, "followups");
  assert.equal(asked.length, before);
  assert.match(over.problem, /used up/);
  assert.equal((await page(ceo)).ai.left, 0);

  /* Turned off again */
  assert.equal((await ceo("POST", "/api/assistant/model", { model: "" })).status, 200);
  assert.equal((await page(ceo)).ai.on, false);
});

/* Email: nothing goes out before it was approved, nobody gets what they asked not to get, and what came back is kept. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const L = require("../public/letters.js");
const M = require("../mail.js");
const { settings } = require("../settings.js");
const { start, put, show, list, step, refused } = require("./help/tracker.js");

const day = (n) => K.dayOf(Date.now() + n * 864e5);
const past = () => new Date(Date.now() - 36e5).toISOString();
/* A company that can send: a mailbox that works, an address, some businesses with a contact each */
async function ready(t, people = 3) {
  const it = await start(t);
  const [dan, fe] = [await it.join("Dan", "cmo"), await it.join("Fe", "marketing")];
  await it.admin("POST", "/api/settings", { key: "companyAddress", value: "1 Rizal Street, Cebu City" });
  const box = await put(dan, "mailboxes", { name: "Fe Ramos", address: "fe@izi.test", host: "smtp.izi.test", role: "Marketing Officer", phone: "0917 000 0000", daily: 30 });
  assert.equal((await dan("POST", "/api/more/mailbox-password", { id: box, password: "s3cret words" })).status, 200);
  assert.equal((await dan("POST", `/api/mailboxes/${box}/try`)).status, 200);
  it.outbox.length = 0;
  const contacts = [];
  for (let i = 1; i <= people; i++) {
    const companyId = await put(fe, "companies", { name: `Clinic ${i}`, city: "Cebu", origin: "Their website" });
    contacts.push(await put(fe, "contacts", { name: `Lea Uy ${i}`, callName: `Dr. Uy ${i}`, companyId, email: `lea${i}@clinic.test`, role: "Owner" }));
  }
  const mailing = async (more = {}) => put(fe, "mailings", { title: "January", mailboxId: box, ownerId: await it.idOf("Fe"), startAt: past(), subject: "Calls at {business}", body: "Good day, {name}.\n\n{line}\n\nHow many calls does {business} miss in a week?", ...more });
  const choose = (id, who = contacts) => fe("POST", "/api/more/people", { mailing: id, contacts: who });
  const release = async (id) => {
    await step(fe, "mailings", id, "ask");
    await step(dan, "mailings", id, "approve");
  };
  const send = async () => (await it.client()("GET", "/api/send")).data.sent;
  /* As if the days until the next email went by */
  const wait = async () => {
    await it.look("update recipients set next_at = now() - interval '1 minute' where next_at is not null");
    await it.look("update messages set sent_at = sent_at - interval '7 days' where sent_at is not null");
  };
  return { ...it, dan, fe, box, contacts, mailing, choose, release, send, wait };
}

test("a campaign goes out only after someone else approved it, to each person by name", async (t) => {
  const it = await ready(t);
  const { dan, fe, outbox, box, contacts } = it;
  const id = await it.mailing({ startAt: null });
  await refused(409, /who looks|day and time it starts.*Someone to write to|day and time/i, fe, "POST", `/api/records/mailings/${id}/do/ask`, {});
  await put(fe, "mailings", { version: 1, startAt: past() }, id);
  assert.equal((await it.choose(id)).data.added, 3);
  assert.equal((await it.choose(id)).data.added, 0, "nobody is in it twice");
  const { rows } = await list(fe, "recipients", `mailingId=${id}`);
  await put(fe, "recipients", { version: 1, line: "I saw your new branch in Mandaue." }, rows[0].id);
  await step(fe, "mailings", id, "ask");
  assert.equal(await it.send(), 0, "nothing before approval");
  await refused(403, null, fe, "POST", `/api/records/mailings/${id}/do/approve`, {});
  assert.equal(outbox.length, 0);
  await step(dan, "mailings", id, "approve");
  assert.equal(await it.send(), 3);
  assert.equal(await it.send(), 0, "and never twice");
  assert.deepEqual(outbox.map((m) => m.to.address).sort(), ["lea1@clinic.test", "lea2@clinic.test", "lea3@clinic.test"]);
  const first = outbox.find((m) => m.to.address === "lea1@clinic.test");
  assert.equal(first.subject, "Calls at Clinic 1");
  assert.equal(first.text, `Good day, Dr. Uy 1.\n\nI saw your new branch in Mandaue.\n\nHow many calls does Clinic 1 miss in a week?\n\nFe Ramos\nMarketing Officer, IzipCore AI Solutions\n0917 000 0000 · fe@izi.test\nizipcore.com\n\nIzipCore AI Solutions, 1 Rizal Street, Cebu City\nDo you not want emails from us? One click is enough: https://tracker.test/api/stop/${first.id}`);
  assert.match(outbox.find((m) => m.to.address === "lea2@clinic.test").text, /^Good day, Dr\. Uy 2\.\n\nHow many/, "an empty line leaves no gap");
  assert.match(first.html, /<a href="https:\/\/tracker\.test\/api\/stop\/[\w-]+"/);
  assert.doesNotMatch(first.html, /<img/, "nothing in it that tells on people");
  assert.deepEqual([first.from.address, first.from.password, first.stop.endsWith(first.id)], ["fe@izi.test", "s3cret words", true]);
  /* It is all in the history of the contact, and the numbers follow. */
  const said = (await list(fe, "activities", `contactId=${contacts[0]}`)).rows;
  assert.deepEqual(said.map((a) => [a.kind, a.what, a.inbound]), [["email", "Calls at Clinic 1", false]]);
  const page = await show(fe, "mailings", id);
  assert.deepEqual([page.row.people, page.row.sentAll, page.row.answers, page.people.map((p) => p.status)], [3, 3, 0, ["writing", "writing", "writing"]]);
  assert.equal((await show(dan, "mailboxes", box)).row.sentToday, 3);
  assert.equal((await fe("GET", "/api/more/emails?by=day")).data.over.emails.at(-1), 3);
});

test("the database refuses what is not approved, and whoever asked for no emails, whoever tries", async (t) => {
  const it = await ready(t);
  const id = await it.mailing();
  await it.choose(id);
  const { rows } = await list(it.fe, "recipients");
  const insert = (more) => it.db.write((x) => x.insertAll("messages", [{ subject: "x", kind: "campaign", status: "sending", mailbox_id: it.box, contact_id: it.contacts[0], to_address: "lea1@clinic.test", mailing_id: id, recipient_id: rows[0].id, n: 1, ...more }]));
  await assert.rejects(insert(), /not approved/);
  await it.release(id);
  await it.admin("POST", "/api/records/suppressions", { address: "LEA1@clinic.test", why: "asked" });
  await assert.rejects(insert(), /gets no emails/);
  await assert.rejects(insert({ mailing_id: null, recipient_id: null, kind: "email" }), /gets no emails/);
  assert.equal((await show(it.fe, "contacts", it.contacts[0])).row.noEmail, true, "it is on the contact too");
  const second = { contact_id: it.contacts[1], to_address: "lea2@clinic.test", recipient_id: rows[1].id };
  await insert(second);
  await assert.rejects(insert(second), { code: "23505" }, "never the same one twice");
  /* As a person past the server: marketing can change a campaign, but not let it go. */
  const other = await it.mailing({ title: "Other" });
  const fe = { id: await it.idOf("Fe") };
  for (const status of ["running", "done"]) {
    await assert.rejects(it.db.write(async (x) => {
      await x.become(fe);
      await x.run("update mailings set status = ? where id = ?", status, other);
      if (status === "done") await x.run("update mailings set status = 'running' where id = ?", other);
    }), { code: "42501" }, status);
  }
  await assert.rejects(it.db.write(async (x) => {
    await x.become(fe);
    await x.all("select * from mailbox_keys");
  }), { code: "42501" });
  await it.look(`update recipients set status = 'writing', sent = 1 where id = ${rows[1].id}`);
  assert.equal(await it.send(), 1, "only the third is left to write to");
  assert.deepEqual(it.outbox.map((m) => m.to.address), ["lea3@clinic.test"]);
});

test("follow-ups wait until someone looked for answers that day, stop when they answer, and stay in the same conversation", async (t) => {
  const it = await ready(t);
  const { fe, dan, outbox } = it;
  const id = await it.mailing({ second: "One more thought for {business}.", third: "Last one, {name}." });
  assert.deepEqual([(await show(fe, "mailings", id)).row.secondAfter, (await show(fe, "mailings", id)).row.thirdAfter], [7, 7], "a week, unless someone chooses otherwise");
  await it.choose(id);
  await it.release(id);
  assert.equal(await it.send(), 3);
  assert.equal(await it.send(), 0, "not before their day");
  const [{ days }] = await it.look("select round(extract(epoch from next_at - last_at) / 86400)::integer as days from recipients limit 1");
  assert.equal(days, 7);
  await it.wait();
  assert.equal(await it.send(), 0, "not before someone looked");
  assert.equal((await show(fe, "mailings", id)).count.due, 3);
  const [one] = (await list(fe, "recipients")).rows;
  await step(fe, "recipients", one.id, "answer", { answer: "yes", said: "Tell me more." });
  await step(fe, "mailings", id, "check");
  assert.equal(await it.send(), 2);
  const again = outbox.filter((m) => m.subject.startsWith("Re: "));
  assert.deepEqual(again.map((m) => m.to.address), ["lea2@clinic.test", "lea3@clinic.test"]);
  assert.equal(again[0].answersTo, outbox.find((m) => m.to.address === "lea2@clinic.test").id);
  /* An interested one becomes a deal, with the campaign as where it came from. */
  const [deal] = (await list(fe, "deals")).rows;
  assert.deepEqual([deal.status, deal.source, deal.contactId, deal.nextOn], ["qualified", "email", it.contacts[0], day(1)]);
  assert.deepEqual((await list(fe, "activities", `contactId=${it.contacts[0]}`)).rows.map((a) => [a.inbound, a.result, a.said]), [[true, "good", "Tell me more."], [false, "", outbox.find((m) => m.to.address === "lea1@clinic.test").text.split("\n\nFe Ramos")[0]]]);
  await it.wait();
  await step(dan, "mailings", id, "check");
  assert.equal(await it.send(), 2);
  await it.wait();
  assert.equal(await it.send(), 0);
  const { row } = await show(fe, "mailings", id);
  assert.deepEqual([row.status, row.sentAll, row.answers], ["done", 7, 1]);
  assert.deepEqual((await list(fe, "recipients", "sort=name")).rows.map((r) => r.status), ["answered", "quiet", "quiet"]);
});

test("one click stops the emails: from the page, and from the button of a mail program", async (t) => {
  const it = await ready(t);
  const { fe, outbox } = it;
  const id = await it.mailing({ second: "One more thing." });
  await it.choose(id);
  await it.release(id);
  await it.send();
  const [first, second] = outbox;
  /* Programs that look at links beforehand do not stop anything. */
  const look = await fetch(`${it.base}/api/stop/${first.id}`, { redirect: "manual" });
  assert.deepEqual([look.status, look.headers.get("location")], [302, `/stop.html?${first.id}`]);
  assert.equal((await list(fe, "suppressions")).total, 0);
  const nobody = it.client();
  assert.deepEqual((await nobody("POST", `/api/stop/${first.id}`, "List-Unsubscribe=One-Click")).data, { address: "l•••@clinic.test" });
  assert.equal((await nobody("POST", `/api/stop/${first.id}`)).status, 200, "twice is fine");
  await refused(404, /Answer the email/, nobody, "POST", "/api/stop/something-else");
  assert.equal((await fetch(`${it.base}/stop.html`)).status, 200);
  const { rows } = await list(fe, "suppressions");
  assert.deepEqual(rows.map((r) => [r.address, r.why, r.status]), [[first.to.address, "link", "active"]]);
  await step(fe, "recipients", (await list(fe, "recipients", `q=${encodeURIComponent(second.to.name.replace("Dr.", "Lea"))}`)).rows[0].id, "answer", { answer: "bounced", said: "" });
  await it.wait();
  await step(fe, "mailings", id, "check");
  assert.equal(await it.send(), 1);
  assert.deepEqual((await list(fe, "recipients", "sort=name")).rows.map((r) => r.status).sort(), ["failed", "stopped", "writing"]);
  /* Only someone who can approve lifts one, and says why. It then goes for the contact too. */
  await refused(403, null, fe, "POST", `/api/records/suppressions/${rows[0].id}/do/lift`, { note: "They wrote again" });
  await refused(400, /Why they may/, it.dan, "POST", `/api/records/suppressions/${rows[0].id}/do/lift`, {});
  await refused(409, /stay on this list/, it.dan, "DELETE", `/api/records/suppressions/${rows[0].id}`);
  const contact = (await list(fe, "contacts", "noEmail=yes")).rows[0];
  await refused(409, /do-not-email list/, fe, "PATCH", `/api/records/contacts/${contact.id}`, { version: contact.version, noEmail: false });
  await step(it.dan, "suppressions", rows[0].id, "lift", { note: "They called and asked for the price" });
  assert.equal((await list(fe, "contacts", "noEmail=yes")).total, 0);
});

test("who cannot be in a campaign, and why", async (t) => {
  const it = await ready(t, 1);
  const { fe } = it;
  const company = async (more) => put(fe, "companies", { origin: "A card", city: "Cebu", ...more });
  const contact = async (more) => put(fe, "contacts", { name: "Rey", email: `rey${Math.random()}@b.test`, ...more });
  const a = await company({ name: "No source", origin: "" });
  const b = await company({ name: "Not a fit", status: "unfit" });
  const c = await company({ name: "No city", city: "" });
  await contact({ name: "One", companyId: a });
  await contact({ name: "Two", companyId: b });
  await contact({ name: "Three", companyId: c });
  await contact({ name: "Four", companyId: c, email: "" });
  await contact({ name: "Five", companyId: c, noEmail: true });
  const id = await it.mailing({ body: "Hi {name} in {city}, how is business?" });
  const { rows, cities } = (await fe("GET", `/api/more/pick?mailing=${id}`)).data;
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.contact.name, r.trouble])), {
    "Lea Uy 1": "", One: "It does not say where their details come from", Two: "Their business is not a fit", Three: "Nothing is known for {city}", Four: "No email address", Five: "Gets no more emails from us",
  });
  assert.deepEqual([cities, (await fe("GET", `/api/more/pick?mailing=${id}&city=cebu&q=uy`)).data.rows.length], [["Cebu"], 1]);
  assert.equal((await it.choose(id, rows.map((r) => r.id))).data.added, 5, "without an address there is nothing to add");
  await refused(409, /nobody in it who cannot get it \(4 now\)/, fe, "POST", `/api/records/mailings/${id}/do/ask`, {});
  for (const r of (await list(fe, "recipients")).rows.filter((x) => x.name !== "Lea Uy 1")) assert.equal((await fe("DELETE", `/api/records/recipients/${r.id}`)).status, 200);
  await it.release(id);
  await it.send();
  /* The same person is left alone for a while. */
  const next = await it.mailing({ title: "Next" });
  assert.deepEqual((await fe("GET", `/api/more/pick?mailing=${next}&q=uy`)).data.rows.map((r) => r.trouble), ["Was written to in another campaign lately"]);
  await refused(409, /before it is approved/, fe, "POST", "/api/more/people", { mailing: id, contacts: it.contacts });
  await refused(400, /no word \{nmae\}/, fe, "POST", "/api/records/mailings", { title: "Typo", body: "Hi {nmae}" });
});

test("pace, hours, and a mail server that says no", async (t) => {
  const it = await ready(t, 8);
  const { fe, dan, outbox, mail, config, box } = it;
  const id = await it.mailing();
  await it.choose(id);
  await it.release(id);
  const { clock } = config;
  config.clock = () => Date.parse("2027-01-09T02:00:00Z");
  assert.equal(await it.send(), 0, "not on a Saturday");
  config.clock = () => Date.parse("2027-01-05T14:00:00Z");
  assert.equal(await it.send(), 0, "nor at night");
  config.clock = clock;
  assert.equal(await it.send(), 5, "a few at a time");
  assert.equal(await it.send(), 0);
  /* Ten minutes back, but never into yesterday: the limit of a mailbox is for one day in Manila. */
  const later = () => it.look("update messages set sent_at = greatest(sent_at - interval '10 minutes', date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila'), send_at = null");
  await later();
  await put(dan, "mailboxes", { version: (await show(dan, "mailboxes", box)).row.version, daily: 5 }, box);
  assert.equal(await it.send(), 0, "no more than the mailbox may in a day");
  await put(dan, "mailboxes", { version: (await show(dan, "mailboxes", box)).row.version, daily: 50 }, box);
  /* The address is refused: it goes on the list, and the others go on. */
  mail.fail = (from, message) => (message.to.address === "lea6@clinic.test" ? { code: "EENVELOPE", rejected: [message.to.address], responseCode: 550, response: "550 No such user" } : undefined);
  assert.equal(await it.send(), 2);
  assert.deepEqual((await list(fe, "suppressions")).rows.map((r) => [r.address, r.why]), [["lea6@clinic.test", "bounced"]]);
  assert.equal((await list(fe, "recipients", "status=failed")).total, 1);
  assert.equal((await show(fe, "mailings", id)).row.status, "running", "answers can still come");
  /* Our own password is refused: everything waits, and whoever can put it right hears of it. */
  const one = await put(fe, "messages", { subject: "The price", contactId: it.contacts[0], body: "Here it is." });
  await step(fe, "messages", one, "send");
  mail.fail = { code: "EAUTH", response: "535 Bad password" };
  assert.equal(await it.send(), 0);
  assert.deepEqual([(await show(fe, "messages", one)).row.status, (await show(dan, "mailboxes", box)).row.status], ["planned", "broken"]);
  assert.ok((await dan("GET", "/api/state")).data.notices.some((n) => n.about === "mailboxes" && /password/.test(n.comment)));
  await refused(409, /did not accept/, dan, "POST", `/api/mailboxes/${box}/try`);
  mail.fail = undefined;
  assert.equal((await dan("POST", `/api/mailboxes/${box}/try`)).status, 200);
  assert.equal(await it.send(), 1);
  assert.equal(outbox.at(-1).subject, "The price");
});

test("an email to one person, and a proposal that someone else has to approve", async (t) => {
  const it = await ready(t, 2);
  const { fe, dan, outbox } = it;
  const companyId = (await show(fe, "contacts", it.contacts[0])).row.companyId;
  const dealId = await put(fe, "deals", { title: "Booking", companyId, contactId: it.contacts[0], value: 2500000, monthly: 250000 });
  const form = await put(fe, "templates", { name: "Proposal", use: "proposal", subject: "Our proposal for {business}", body: "Good day, {name}.\n\n{price} once and {monthly} a month." });
  const filled = (await fe("GET", `/api/more/letter?template=${form}&contact=${it.contacts[0]}&deal=${dealId}`)).data;
  assert.deepEqual([filled.subject, filled.body], ["Our proposal for Clinic 1", "Good day, Dr. Uy 1.\n\n₱25,000 once and ₱2,500 a month."]);
  await refused(400, /Choose the deal/, fe, "POST", "/api/records/messages", { subject: "x", body: "x", kind: "proposal", contactId: it.contacts[0] });
  await refused(400, /another business/, fe, "POST", "/api/records/messages", { subject: "x", body: "x", kind: "proposal", contactId: it.contacts[1], dealId });
  const id = await put(fe, "messages", { ...filled, contactId: it.contacts[0], dealId, kind: "proposal", followOn: day(5) });
  const { row } = await show(fe, "messages", id);
  assert.deepEqual([row.toAddress, row.mailboxId, row.can.actions], ["lea1@clinic.test", it.box, ["ask"]]);
  await refused(409, /not possible|on its way|draft/i, fe, "POST", `/api/records/messages/${id}/do/approve`, {});
  await step(fe, "messages", id, "ask");
  await refused(403, null, fe, "POST", `/api/records/messages/${id}/do/approve`, {});
  await step(dan, "messages", id, "approve");
  assert.equal(await it.send(), 1);
  const deal = (await show(fe, "deals", dealId)).row;
  assert.deepEqual([deal.status, deal.nextOn], ["proposal", day(5)]);
  assert.deepEqual((await list(fe, "activities")).rows.map((a) => [a.kind, a.dealId]), [["proposal", dealId]]);
  await step(fe, "messages", id, "answer", { answer: "later", said: "In March.", followOn: day(60) });
  assert.equal((await show(fe, "deals", dealId)).row.nextOn, day(60));
  assert.equal((await list(fe, "deals")).total, 1, "the deal that is there goes on");
  /* Whoever wrote to us before needs no link to stop. A word in braces that nobody filled in does not go out. */
  const reply = await put(fe, "messages", { subject: "Re: Booking", body: "Of course, {name}.", contactId: it.contacts[0] });
  await refused(409, /Every word in braces is filled in: \{name\}/i, fe, "POST", `/api/records/messages/${reply}/do/send`, {});
  await put(fe, "messages", { version: 1, body: "Of course." }, reply);
  await step(fe, "messages", reply, "send");
  await it.send();
  assert.deepEqual([outbox.at(-1).stop, /One click/.test(outbox.at(-1).text)], ["", false]);
  await refused(409, /on its way or sent/, fe, "PATCH", `/api/records/messages/${reply}`, { version: (await show(fe, "messages", reply)).row.version, body: "Other" });
  const other = await put(fe, "messages", { subject: "Re: your question", body: "Hello.", contactId: it.contacts[1] });
  await refused(409, /does not pretend/i, fe, "POST", `/api/records/messages/${other}/do/send`, {});
});

test("only an approved file goes along, the newest of its kind", async (t) => {
  const it = await ready(t, 1);
  const { fe, dan, outbox } = it;
  const add = async (title, words) => {
    const id = await put(fe, "brochures", { title, kind: "profile" });
    await refused(409, /its file/i, dan, "POST", `/api/records/brochures/${id}/do/use`, {});
    assert.equal((await fe("POST", `/api/records/brochures/${id}/files?name=${title}.pdf`, words)).status, 200);
    return id;
  };
  const old = await add("Profile", "old");
  await refused(403, null, fe, "POST", `/api/records/brochures/${old}/do/use`, {});
  const id = await it.mailing({ attach: ["profile"], attachTo: "1" });
  await it.choose(id);
  await refused(409, /approved file/, fe, "POST", `/api/records/mailings/${id}/do/ask`, {});
  await step(dan, "brochures", old, "use");
  const fresh = await add("New", "new");
  await step(dan, "brochures", fresh, "use");
  assert.equal((await show(fe, "brochures", old)).row.status, "old");
  await refused(409, null, fe, "POST", `/api/records/brochures/${fresh}/files?name=b.pdf`, "x");
  await it.release(id);
  await it.send();
  assert.deepEqual(outbox[0].attachments.map((a) => [a.filename, a.content.toString()]), [["New.pdf", "new"]]);
  /* One email can have files of its own, until it is on its way. */
  const one = await put(fe, "messages", { subject: "For you", body: "It is attached.", contactId: it.contacts[0], attach: ["profile"] });
  assert.equal((await fe("POST", `/api/records/messages/${one}/files?name=Proposal.pdf`, "for them")).status, 200);
  await refused(400, /do not belong to a template/, fe, "POST", `/api/records/templates/${await put(fe, "templates", { name: "T", body: "x" })}/files?name=a.pdf`, "x");
  await step(fe, "messages", one, "send");
  await refused(409, null, fe, "POST", `/api/records/messages/${one}/files?name=Late.pdf`, "x");
  await it.send();
  assert.deepEqual(outbox.at(-1).attachments.map((a) => [a.filename, a.content.toString()]), [["New.pdf", "new"], ["Proposal.pdf", "for them"]]);
});

test("the password of a mailbox: sealed, out of reach, and only for the server that it is for", async (t) => {
  const it = await ready(t, 1);
  const { fe, dan, admin, look, box, db } = it;
  const [{ sealed }] = await look("select sealed from mailbox_keys");
  assert.ok(!sealed.includes("s3cret") && !Buffer.from(sealed, "base64").toString("latin1").includes("s3cret"));
  await refused(403, null, fe, "POST", "/api/records/mailboxes", { name: "Mine", address: "x@izi.test", host: "smtp.izi.test" });
  await refused(403, null, fe, "POST", "/api/more/mailbox-password", { id: box, password: "x" });
  await refused(403, null, fe, "POST", `/api/mailboxes/${box}/try`);
  for (const host of ["localhost", "127.0.0.1", "db.internal", "smtp"]) await refused(400, /not the name of a mail server/, dan, "PATCH", `/api/records/mailboxes/${box}`, { version: (await show(dan, "mailboxes", box)).row.version, host });
  /* Pointed at another server, the password does not go along. */
  await put(dan, "mailboxes", { version: (await show(dan, "mailboxes", box)).row.version, host: "smtp.elsewhere.test" }, box);
  assert.equal((await show(dan, "mailboxes", box)).row.status, "new");
  await refused(409, /entered again/, dan, "POST", `/api/mailboxes/${box}/try`);
  assert.equal(it.outbox.length, 0);
  const everything = JSON.stringify([(await show(dan, "mailboxes", box)), (await admin("GET", "/api/log")).data]);
  assert.ok(!everything.includes("s3cret") && !everything.includes(sealed));
  await db.write((x) => x.addBackup("manual"));
  const [{ data }] = await look("select encode(data, 'base64') as data from backups order by id desc limit 1");
  assert.ok(!require("../backups.js").unpack(Buffer.from(data, "base64")).tables.mailbox_keys);
  it.config.secret = "";
  await refused(409, /SECRET_KEY/, dan, "POST", "/api/more/mailbox-password", { id: box, password: "x" });
});

test("a restored backup sends nothing by itself, and forgets nobody who asked for no emails", async (t) => {
  const it = await ready(t, 2);
  const { admin, fe, outbox } = it;
  const id = await it.mailing({ second: "Again." });
  await it.choose(id);
  await it.release(id);
  const { data } = await admin("POST", "/api/backups");
  await it.send();
  await it.client()("POST", `/api/stop/${outbox[0].id}`);
  assert.equal((await admin("POST", `/api/backups/${data.backups[0].id}/restore`)).status, 200);
  const { row } = await show(fe, "mailings", id);
  assert.deepEqual([row.status, /Sent folder/.test(row.problem)], ["paused", true]);
  assert.equal(await it.send(), 0);
  assert.deepEqual((await list(fe, "suppressions")).rows.map((r) => r.address), [outbox[0].to.address]);
  assert.equal((await list(fe, "contacts", "noEmail=yes")).total, 1);
});

test("whoever looks for answers is told when follow-ups wait for it", async (t) => {
  const it = await ready(t, 2);
  const id = await it.mailing({ second: "Again." });
  await it.choose(id);
  await it.release(id);
  await it.send();
  await it.wait();
  const [{ day: weekday }] = await it.look("select extract(dow from now() at time zone 'Asia/Manila')::integer as day");
  await it.db.write((x) => x.everyDay());
  const heard = (await it.fe("GET", "/api/state")).data.notices.filter((n) => n.kind === "due").map((n) => n.comment);
  assert.deepEqual(heard, weekday % 6 ? ["2 follow-ups wait until you looked for answers"] : []);
});

test("what a mail server says, in words, and what the settings from outside mean", () => {
  const reason = (error) => {
    const { problem, ...rest } = M.reasonOf(Object.assign(new Error("x"), error));
    return rest;
  };
  assert.deepEqual(reason({ code: "EAUTH" }), { mailbox: true });
  assert.deepEqual(reason({ code: "ETIMEDOUT" }), { mailbox: true, later: true });
  assert.deepEqual(reason({ code: "EENVELOPE", rejected: ["a"], rejectedErrors: [{ responseCode: 550, response: "550 no" }] }), { bounced: true });
  assert.deepEqual(reason({ code: "EENVELOPE", rejected: ["a"], rejectedErrors: [{ responseCode: 451 }] }), { later: true });
  assert.deepEqual(reason({ code: "EMESSAGE", responseCode: 554 }), {});
  const options = [465, 587].map((port) => M.optionsFor({ host: "smtp.a.test", port, login: "a", password: "b" }));
  assert.deepEqual(options.map((o) => [o.secure, o.requireTLS, o.tls]), [[true, true, { minVersion: "TLSv1.2" }], [false, true, { minVersion: "TLSv1.2" }]]);
  assert.deepEqual([{}, { SITE_URL: "http://localhost:3000" }, { SITE_URL: "https://a.test/x" }, { VERCEL_PROJECT_PRODUCTION_URL: "t.vercel.app" }].map((env) => settings(env).site), ["", "", "https://a.test", "https://t.vercel.app"]);
  assert.deepEqual([L.honest("Re: our call"), L.honest("FWD: x"), L.honest("Regular checks")], [false, false, true]);
  assert.equal(L.html({ body: "<b>&", sign: "", end: "", stop: "" }).includes("&lt;b&gt;&amp;"), true, "what people type stays text");
});

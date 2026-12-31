/* Erasing a person's data when they ask: everywhere, the activity log too, and again after a backup is restored. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { restore } = require("../commands.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");

const does = async (call, name, data) => {
  const res = await call("POST", `/api/more/${name}`, data);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
/* Anything of hers: her address, her full name, her number however it is written, or what she is called */
const HERS = "maria@santos\\.ph|Maria\\s+Santos|917[^0-9]{0,3}123[^0-9]{0,3}4567|Dr\\.?\\s+Santos";

/* Every column in the database that has one of those words in it */
async function mentions(it, words = HERS) {
  const columns = await it.look("select table_name as t, column_name as c from information_schema.columns where table_schema = current_schema() and data_type in ('text', 'jsonb', 'ARRAY')");
  const found = [];
  for (const { t, c } of columns) {
    const [{ n }] = await it.look(`select count(*)::integer as n from ${t} where "${c}"::text ~* $1`, [words]);
    if (n) found.push(`${t}.${c}`);
  }
  return found.sort();
}

async function clinic(t) {
  const it = await start(t);
  const { admin, client } = it;
  const sam = await it.join("Sam", "support");
  const company = await put(admin, "companies", { name: "Santos Dental Clinic", email: "maria@santos.ph", phone: "0917 123 4567" });
  const maria = await put(admin, "contacts", { name: "Maria Santos", companyId: company, role: "Owner", callName: "Dr. Santos", email: "maria@santos.ph", phone: "0917 123 4567", about: "Prefers mornings" });
  const jose = await put(admin, "contacts", { name: "Jose Reyes", companyId: company, email: "jose@santos.ph", about: "Works for Maria Santos" });
  const deal = await put(admin, "deals", { title: "Maria Santos, booking system", companyId: company, contactId: maria, needs: "Maria wants online booking", about: "Call her on +63 917 123 4567" });
  const talk = await put(admin, "activities", { what: "Called Maria about the demo", companyId: company, contactId: maria, dealId: deal, at: new Date().toISOString(), said: "She asked about pricing. Reach her at 09171234567." });
  const letter = await put(admin, "messages", { subject: "Your demo, Maria Santos", contactId: maria, body: "Hi Dr. Santos, see you Monday." });
  assert.equal((await admin("POST", `/api/records/contacts/${maria}/remarks`, { body: "Her daughter also works there" })).status, 200);
  assert.equal((await admin("POST", `/api/records/deals/${deal}/remarks`, { body: "Maria Santos asked for a discount" })).status, 200);
  assert.equal((await admin("POST", `/api/records/contacts/${maria}/files?name=id%20card.png`, PNG)).status, 200);
  assert.equal((await admin("POST", `/api/records/deals/${deal}/files?name=offer%20for%20Maria%20Santos.txt`, "offer")).status, 200);
  const ticket = await put(sam, "tickets", { title: "Dr. Santos cannot log in", companyId: company, fromName: "Maria Santos", fromEmail: "maria@santos.ph", fromPhone: "09171234567", about: "The page is blank for maria@santos.ph" });
  await save(admin, (s) => S.saveTask(S.saveProject(s, { id: "site", name: "Clinic site", client: "Maria Santos" }),
    { id: "logo", projectId: "site", title: "Logo", notes: "Ask Maria Santos (+63 917 123 4567) for it", comment: "Sent to maria@santos.ph" }));
  const { token } = await does(sam, "client-link", { companyId: company, name: "maria@santos.ph" });
  const theirs = (method, url, data) => client()(method, `/api/help${url}`, data, { Authorization: `Bearer ${token}` });
  const asked = await theirs("POST", "", { title: "Booking is down", name: "Maria Santos", email: "maria@santos.ph" });
  assert.equal(asked.status, 200, asked.data.error);
  assert.equal((await theirs("POST", `/${asked.data.id}/reply`, { name: "Maria Santos", body: "Still down this morning" })).status, 200);
  assert.equal((await theirs("POST", `/${asked.data.id}/files?name=screen.png`, PNG)).status, 200);
  /* Money records stay, as the law has them kept. */
  const spent = await put(admin, "expenses", { title: "Refund to Maria Santos", amount: 100000, spentOn: K.today(), vendor: "Maria Santos" });
  return { ...it, sam, company, maria, jose, deal, talk, letter, ticket, asked: asked.data.id, spent, theirs };
}

const erase = async (it, input = { contact: it.maria }, confirm = "maria@santos.ph") => {
  const res = await it.admin("POST", "/api/more/privacy", { ...input, confirm, reference: "Asked on the phone by Maria Santos" });
  assert.equal(res.status, 200, res.data.error);
  return res.data.done;
};

test("what would be erased is shown first, and only an admin who confirms can do it", async (t) => {
  const it = await clinic(t);
  const { admin, sam, maria } = it;
  await refused(403, null, sam, "POST", "/api/more/privacy-find", { contact: maria });
  await refused(403, null, sam, "POST", "/api/more/privacy", { contact: maria, confirm: "maria@santos.ph" });
  await refused(403, null, sam, "GET", "/api/more/privacy");
  await refused(400, /first and last name/, admin, "POST", "/api/more/privacy-find", { who: "Maria" });
  await refused(409, /staff account/, admin, "POST", "/api/more/privacy-find", { who: "sam@a.test" });

  const seen = await does(admin, "privacy-find", { contact: maria });
  assert.deepEqual([seen.label, seen.confirm, seen.suppress], ["Maria Santos", "maria@santos.ph", ["maria@santos.ph"]]);
  assert.deepEqual(seen.looked, ["maria@santos.ph", "0917 123 4567", "Maria Santos", "Dr. Santos"]);
  const places = Object.fromEntries(seen.places);
  assert.equal(places["Contact record"], 1);
  assert.equal(places["Emails to them"], 1);
  assert.equal(places["Conversation notes"], 1);
  assert.equal(places["Support requests"], 2);
  assert.equal(places["Business records"], 1);
  assert(places["Activity log lines"] > 5);
  assert.deepEqual(seen.kept, [["expense", 1]]);
  assert.deepEqual([seen.remove.sort(), seen.check, seen.portals], [["id card.png", "screen.png"], ["offer for Maria Santos.txt"], 1]);
  assert(seen.warnings.some((w) => /Santos Dental Clinic/.test(w)) === false, "the business is not named Maria Santos");

  await refused(400, /Type maria@santos\.ph/, admin, "POST", "/api/more/privacy", { contact: maria, confirm: "yes" });
  assert.equal((await show(admin, "contacts", maria)).row.name, "Maria Santos", "nothing happened yet");
});

test("erasing takes their data from everywhere, the activity log too, and keeps what the law keeps", async (t) => {
  const it = await clinic(t);
  const { admin, maria, jose, deal, talk, letter, ticket, asked, company } = it;
  const before = (await it.look("select count(*)::integer as n from audit"))[0].n;
  const done = await erase(it);
  assert(done.total > 10);

  /* What is left is the money record, what the law keeps of it in the log, and the address that gets no more email.
     The name of the file she is offered in is changed too, though the file itself is for the admin to look at. */
  assert.deepEqual(await mentions(it), ["audit.changes", "audit.title", "expenses.title", "expenses.vendor", "suppressions.address"]);
  assert.deepEqual(await it.look("select distinct kind from audit where concat(title, changes::text, note) ~* $1", [HERS]), [{ kind: "expenses" }]);

  const person = (await show(admin, "contacts", maria)).row;
  assert.deepEqual([person.name, person.email, person.phone, person.about, person.callName, person.noEmail], ["Erased person", "", "", "", "", true]);
  assert.equal((await show(admin, "contacts", jose)).row.about, "Works for [erased]");
  assert.equal((await show(admin, "companies", company)).row.name, "Santos Dental Clinic", "the business keeps its name");
  assert.equal((await show(admin, "deals", deal)).row.title, "[erased], booking system");
  assert.equal((await show(admin, "deals", deal)).row.needs, "[erased] wants online booking", "their first name goes from their own records");
  const talked = (await show(admin, "activities", talk)).row;
  assert.deepEqual([talked.what, talked.said], ["Called [erased] about the demo", "[erased]"]);
  const sent = (await show(admin, "messages", letter)).row;
  assert.deepEqual([sent.subject, sent.body, sent.toAddress, sent.status], ["[erased]", "[erased]", "", "cancelled"]);
  const reported = (await show(admin, "tickets", ticket)).row;
  assert.deepEqual([reported.fromName, reported.fromEmail, reported.fromPhone, reported.title], ["Erased person", "", "", "[erased] cannot log in"]);
  const theirs = await show(admin, "tickets", asked);
  assert.deepEqual([theirs.remarks[0].by, theirs.remarks[0].body, theirs.files.length], ["Erased person", "[erased]", 0]);
  assert.equal((await it.theirs("GET", "")).status, 401, "their link stops working");
  assert.deepEqual((await show(admin, "contacts", maria)).files, []);
  assert.deepEqual((await show(admin, "deals", deal)).files.map((f) => f.name), ["offer for [erased].txt"]);

  /* The log keeps its lines, and says what was done, without her name. */
  const after = (await it.look("select count(*)::integer as n from audit"))[0].n;
  assert.equal(after, before + 1);
  const [line] = await it.look("select what, title, note from audit order by id desc limit 1");
  assert.deepEqual([line.what, line.title], ["erased the data of", "one person"]);
  assert.match(line.note, /^\d+ places, at their request\. Reference: Asked on the phone by \[erased\]$/);
  const { rows } = (await admin("GET", "/api/more/privacy")).data;
  assert.deepEqual(rows.map((r) => [r.by, r.places, r.reference]), [["Ana", done.total, "Asked on the phone by [erased]"]]);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["at", "by", "places", "ref", "reference"]);

  /* Nobody writes to them again, and a list of prospects does not put them back. */
  assert.deepEqual((await list(admin, "suppressions")).rows.map((r) => [r.address, r.why]), [["maria@santos.ph", "asked"]]);
  const imported = await does(admin, "prospects", { rows: [{ company: "Another Clinic", contact: "M. Santos", email: "maria@santos.ph", phone: "0917 123 4567" }] });
  assert.deepEqual([imported.added, imported.contacts], [1, 0]);
  assert.match(imported.problems[0].words, /asked to be erased/);
  const again = await does(admin, "privacy-find", { who: "maria@santos.ph" });
  assert.equal(again.total, 0);
  await refused(409, /nothing about them/, admin, "POST", "/api/more/privacy", { who: "maria@santos.ph", confirm: "maria@santos.ph" });
});

test("restoring a backup from before brings nothing of theirs back", async (t) => {
  const it = await clinic(t);
  const { admin, maria, asked } = it;
  const [before] = (await admin("POST", "/api/backups")).data.backups;
  await erase(it);
  const res = await admin("POST", `/api/backups/${before.id}/restore`);
  assert.equal(res.status, 200, res.data.error);
  assert.deepEqual(await mentions(it), ["audit.changes", "audit.title", "expenses.title", "expenses.vendor", "suppressions.address"]);
  assert.equal((await show(admin, "contacts", maria)).row.name, "Erased person");
  assert.deepEqual((await show(admin, "tickets", asked)).files, []);
  const notes = await it.look("select what, title from audit where what like 'erased%' order by id");
  assert.deepEqual(notes.map((n) => [n.what, n.title]), [["erased the data of", "one person"], ["erased again the data of", "1 person"]]);

  /* Someone who comes back later is a new record, and what is there after the erasure stays. */
  const back = await put(admin, "contacts", { name: "Maria Santos", email: "maria@santos.ph" });
  const [later] = (await admin("POST", "/api/backups")).data.backups;
  assert.equal((await admin("POST", `/api/backups/${later.id}/restore`)).status, 200);
  assert.equal((await show(admin, "contacts", back)).row.name, "Maria Santos");
});

test("restoring a download into another tracker erases them there too", async (t) => {
  const it = await clinic(t);
  const [before] = (await it.admin("POST", "/api/backups")).data.backups;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tracker-")), "old.backup");
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true, maxRetries: 5 }));
  fs.writeFileSync(file, (await it.admin("GET", `/api/backups/${before.id}`, undefined, { raw: true })).data);
  await erase(it);
  /* The same tracker takes it back, as after a mistake, and knows what was erased. */
  await restore(it.db, file);
  assert.deepEqual(await mentions(it), ["audit.changes", "audit.title", "expenses.title", "expenses.vendor", "suppressions.address"]);
});

test("a name or number that someone else also has stays with them", async (t) => {
  const { admin, join } = await start(t);
  await join("Ben");
  const first = await put(admin, "contacts", { name: "Juan Dela Cruz", email: "juan@one.test", phone: "0918 000 1111" });
  const second = await put(admin, "contacts", { name: "Juan Dela Cruz", email: "jdc@two.test", phone: "0918 000 1111" });
  const note = await put(admin, "duties", { title: "Follow up Juan Dela Cruz", about: "Ben knows juan@one.test" });
  const asked = await does(admin, "privacy-find", { who: "Juan Dela Cruz" });
  assert.deepEqual(asked.candidates.map((c) => [c.contact, c.email]), [[first, "juan@one.test"], [second, "jdc@two.test"]]);
  const seen = await does(admin, "privacy-find", { contact: first });
  assert.equal(seen.warnings.length, 2, seen.warnings.join(" "));
  assert.match(seen.warnings.join(" "), /Juan Dela Cruz is also the name of another contact/);
  await does(admin, "privacy", { contact: first, confirm: "juan@one.test" });
  assert.equal((await show(admin, "contacts", second)).row.name, "Juan Dela Cruz");
  assert.equal((await show(admin, "contacts", second)).row.phone, "0918 000 1111");
  assert.deepEqual([(await show(admin, "duties", note)).row.title, (await show(admin, "duties", note)).row.about], ["Follow up Juan Dela Cruz", "Ben knows [erased]"]);
});

test("someone who is not a contact, only in a support request, is found by their address", async (t) => {
  const it = await start(t);
  const { admin } = it;
  const company = await put(admin, "companies", { name: "Bean Cafe" });
  const id = await put(admin, "tickets", { title: "Tablet", companyId: company, fromName: "Rosa Lim", fromEmail: "rosa@bean.test", about: "Rosa Lim says it restarts" });
  const [before] = (await admin("POST", "/api/backups")).data.backups;
  const seen = await does(admin, "privacy-find", { who: "ROSA@bean.test" });
  assert.deepEqual([seen.label, seen.confirm, seen.looked], ["Rosa Lim", "rosa@bean.test", ["rosa@bean.test", "Rosa Lim"]]);
  await does(admin, "privacy", { who: "rosa@bean.test", confirm: "rosa@bean.test" });
  const { row } = await show(admin, "tickets", id);
  assert.deepEqual([row.fromName, row.fromEmail, row.about], ["Erased person", "", "[erased] says it restarts"]);
  assert.deepEqual(await mentions(it, "rosa"), ["suppressions.address"]);
  assert.equal((await admin("POST", `/api/backups/${before.id}/restore`)).status, 200);
  assert.deepEqual(await mentions(it, "rosa"), ["suppressions.address"], "and again after a restore");
});

test("someone only mentioned by their address is found again after a restore too", async (t) => {
  const it = await start(t);
  const { admin } = it;
  const note = await put(admin, "duties", { title: "Write to lito.cruz@x.test about the lease." });
  const [before] = (await admin("POST", "/api/backups")).data.backups;
  await does(admin, "privacy", { who: "lito.cruz@x.test", confirm: "lito.cruz@x.test" });
  assert.equal((await show(admin, "duties", note)).row.title, "Write to [erased] about the lease.");
  assert.equal((await admin("POST", `/api/backups/${before.id}/restore`)).status, 200);
  assert.equal((await show(admin, "duties", note)).row.title, "Write to [erased] about the lease.");

  /* Only by name, with no record or address of theirs: said before, since a restore cannot find them again */
  await put(admin, "duties", { title: "Ask Nena Torres about the lease" });
  const seen = await does(admin, "privacy-find", { who: "Nena Torres" });
  assert.match(seen.warnings.join(" "), /would bring these mentions back/);
});

test("a request under their name from another address is pointed out first", async (t) => {
  const { admin } = await start(t);
  const company = await put(admin, "companies", { name: "Bean Cafe" });
  const juan = await put(admin, "contacts", { name: "Juan Dela Cruz", companyId: company, email: "juan@bean.test" });
  await put(admin, "tickets", { title: "Printer", companyId: company, fromName: "Juan Dela Cruz", fromEmail: "jdc@other.test", about: "Paper jam" });
  const seen = await does(admin, "privacy-find", { contact: juan });
  assert.match(seen.warnings.join(" "), /came from jdc@other\.test\. It is erased too/);
});

test("a name of one word goes from their own records, and stays elsewhere", async (t) => {
  const { admin } = await start(t);
  const company = await put(admin, "companies", { name: "Bean Cafe" });
  const rosa = await put(admin, "contacts", { name: "Rosa", companyId: company, email: "rosa@bean.test" });
  const talk = await put(admin, "activities", { what: "Coffee with Rosa", companyId: company, contactId: rosa, at: new Date().toISOString() });
  const note = await put(admin, "duties", { title: "Water the Rosa plant" });
  const seen = await does(admin, "privacy-find", { contact: rosa });
  assert.match(seen.warnings.join(" "), /Only one name is known/);
  await does(admin, "privacy", { contact: rosa, confirm: "rosa@bean.test" });
  assert.equal((await show(admin, "activities", talk)).row.what, "Coffee with [erased]");
  assert.equal((await show(admin, "duties", note)).row.title, "Water the Rosa plant");
});

test("days and ids that look like a phone number are left as they are", async (t) => {
  const { admin } = await start(t);
  const id = await put(admin, "contacts", { name: "Lito Cruz", phone: "202 701 05" });
  const note = await put(admin, "duties", { title: "Ring 20270105 about the invoice", about: "Lito Cruz, 2027-0105" });
  await save(admin, (s) => S.saveTask(S.saveProject(s, { id: "p", name: "Site" }), { id: "a", projectId: "p", title: "Ring Lito Cruz", due: "2027-01-05" }));
  await does(admin, "privacy", { contact: id, confirm: "Lito Cruz" });
  const task = (await admin("GET", "/api/state")).data.tasks[0];
  assert.deepEqual([task.title, task.due], ["Ring [erased]", "2027-01-05"]);
  assert.equal((await show(admin, "duties", note)).row.about, "[erased], [erased]");
});

/* Support: when a ticket is due, the steps it takes, agreements, access to production, and the client's own page. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");

const does = async (call, name, data) => {
  const res = await call("POST", `/api/more/${name}`, data);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const read = async (call, name) => {
  const res = await call("GET", `/api/more/${name}`);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const take = (call, kind, id, name, data = {}) => call("POST", `/api/records/${kind}/${id}/do/${name}`, data);
const day = (n) => S.addDays(K.today(), n);
const hours = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 36e5);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

async function team(t) {
  const all = await start(t);
  const [cto, coo, sam, hana, gio, fe] = [await all.join("Cara", "cto"), await all.join("Cody", "coo"), await all.join("Sam", "support"),
    await all.join("Hana", "qa"), await all.join("Gio", "developer"), await all.join("Fe", "marketing")];
  await save(all.admin, (s) => S.saveProject(s, { id: "site", name: "Clinic site" }));
  const smile = await put(all.admin, "companies", { name: "Smile Dental" });
  const bean = await put(all.admin, "companies", { name: "Bean Cafe" });
  const heard = async (call, about) => (await call("GET", "/api/state")).data.notices.filter((n) => n.about === about).map((n) => `${n.kind}: ${n.comment}`);
  return { ...all, cto, coo, sam, hana, gio, fe, smile, bean, heard };
}
/* What a client's browser sends: the key of their link, and nothing else */
const portalOf = (client, token) => (method, path, data, headers = {}) => client()(method, `/api/help${path}`, data, { Authorization: `Bearer ${token}`, ...headers });

test("an agreement in force promises faster answers, needs a second person, and renews only to a later day", async (t) => {
  const { admin, cto, coo, sam, fe, smile, idOf } = await team(t);
  await refused(403, null, fe, "GET", "/api/records/tickets");
  const id = await put(sam, "agreements", { title: "Maintenance, standard", companyId: smile, monthly: 500000, startOn: day(-10), endOn: day(30), urgentHours: 2 });
  assert.equal((await show(sam, "agreements", id)).row.ownerId, await idOf("Sam"));
  await refused(400, /before it starts/, sam, "POST", "/api/records/agreements", { title: "Wrong", companyId: smile, monthly: 1, startOn: day(0), endOn: day(-1) });
  await step(sam, "agreements", id, "ask");
  await refused(403, null, sam, "POST", `/api/records/agreements/${id}/do/approve`, {});
  await step(coo, "agreements", id, "approve");
  assert.equal((await show(admin, "companies", smile)).row.status, "client", "whoever pays every month is a client");
  await refused(409, /stays as it was approved/, coo, "PATCH", `/api/records/agreements/${id}`, { version: 3, monthly: 1 });
  await refused(400, /after the current one/, cto, "POST", `/api/records/agreements/${id}/do/renew`, { endOn: day(20) });
  await step(cto, "agreements", id, "renew", { endOn: day(395) });

  /* Urgent is due in the two hours the agreement promises; solving keeps the usual time. */
  const urgent = await put(sam, "tickets", { title: "Booking is down", companyId: smile, priority: "urgent" });
  let { row } = await show(sam, "tickets", urgent);
  assert.equal(row.agreementId, id);
  assert.deepEqual([hours(row.createdAt, row.answerBy), hours(row.createdAt, row.solveBy)], [2, 8]);
  await put(sam, "tickets", { version: 1, priority: "high" }, urgent);
  ({ row } = await show(sam, "tickets", urgent));
  assert.deepEqual([hours(row.createdAt, row.answerBy), hours(row.createdAt, row.solveBy)], [4, 24]);
  await step(coo, "agreements", id, "end", { note: "They stopped" });
  const after = await put(sam, "tickets", { title: "Slow page", companyId: smile });
  ({ row } = await show(sam, "tickets", after));
  assert.equal(row.agreementId, null);
  assert.equal(hours(row.createdAt, row.answerBy), 8);
});

test("a ticket is acknowledged, escalated, solved, checked by QA, told and closed", async (t) => {
  const { sam, hana, gio, cto, coo, smile, heard, idOf } = await team(t);
  const id = await put(coo, "tickets", { title: "Reminders are not sent", companyId: smile, fromName: "Dr. Santos", about: "Nothing since Monday" });
  assert.deepEqual(await heard(sam, "tickets"), ["reported: Normal ticket"], "support hears of what nobody has yet");
  assert.deepEqual(await heard(coo, "tickets"), [], "who reports it does not hear of it");
  await step(sam, "tickets", id, "acknowledge");
  let { row } = await show(sam, "tickets", id);
  assert.equal(row.assigneeId, await idOf("Sam"));
  assert(row.answeredAt);
  await step(sam, "tickets", id, "troubleshoot");

  /* Reporting it as a bug needs to know what it is about. */
  await refused(400, /Choose the product or project/, sam, "POST", `/api/records/tickets/${id}/do/escalate`, { developerId: await idOf("Gio"), bug: true, note: "Restarted the queue" });
  await put(sam, "tickets", { version: (await show(sam, "tickets", id)).row.version, projectId: "site" }, id);
  await step(sam, "tickets", id, "escalate", { developerId: await idOf("Gio"), bug: true, note: "Restarted the queue" });
  ({ row } = await show(cto, "tickets", id));
  const bug = (await show(cto, "bugs", row.bugId)).row;
  assert.deepEqual([bug.title, bug.severity, bug.environment, bug.projectId, bug.assigneeId], ["Reminders are not sent", "medium", "production", "site", await idOf("Gio")]);
  assert.deepEqual((await heard(gio, "tickets")).slice(0, 1), ["assigned: Escalated to you"]);

  await refused(400, /How it was solved/, gio, "POST", `/api/records/tickets/${id}/do/resolve`, {});
  await step(gio, "tickets", id, "resolve", { resolution: "The job runs again" });
  await refused(403, /Someone else/, gio, "POST", `/api/records/tickets/${id}/do/verify`, {});
  await refused(403, /someone in QA/, sam, "POST", `/api/records/tickets/${id}/do/verify`, {});
  await step(hana, "tickets", id, "unsolved", { note: "Still nothing at 9" });
  assert.equal((await show(sam, "tickets", id)).row.solvedAt, null);
  await step(gio, "tickets", id, "resolve", { resolution: "The time zone was wrong" });
  await step(hana, "tickets", id, "verify");
  await refused(400, /What to tell them/, sam, "POST", `/api/records/tickets/${id}/do/tell`, {});
  await step(sam, "tickets", id, "tell", { message: "Reminders are sent again since 8:00." });
  const page = await show(sam, "tickets", id);
  assert.deepEqual(page.remarks.filter((r) => r.shared).map((r) => r.body), ["Reminders are sent again since 8:00."]);
  await step(sam, "tickets", id, "close");
  await step(sam, "tickets", id, "reopen", { note: "Again today" });
  ({ row } = await show(sam, "tickets", id));
  assert.deepEqual([row.status, row.closedAt, row.toldAt, row.solvedAt], ["acknowledged", null, null, null]);
  assert(Date.parse(row.solveBy) > Date.now() + 71 * 36e5, "the time to solve it starts over");
  await refused(409, null, sam, "DELETE", `/api/records/tickets/${id}`, {});

  const overview = await read(cto, "support");
  assert.equal(overview.open.normal, 1);
  assert.equal(overview.month.answered, 1);
  assert.equal(overview.opened.at(-1), 1);
  assert.deepEqual((await read(gio, "my-tickets")).rows.map((r) => r.title), ["Reminders are not sent"]);
});

test("access to production is asked for, given by someone else, for some days, and marked when taken away", async (t) => {
  const { cto, coo, gio, sam, fe, look, nextDay, heard, idOf } = await team(t);
  const ask = (call, more) => call("POST", "/api/records/grants", { title: "Booking database", level: "write", reason: "Fix wrong dates", expiresOn: day(5), ...more });
  await refused(400, /At most 30 days/, gio, "POST", "/api/records/grants", { title: "Server", reason: "x", expiresOn: day(31) });
  await refused(400, /from today on/, gio, "POST", "/api/records/grants", { title: "Server", reason: "x", expiresOn: day(-1) });
  const res = await ask(gio);
  assert.equal(res.status, 200, res.data.error);
  const id = res.data.id;
  assert.equal((await show(gio, "grants", id)).row.personId, await idOf("Gio"));
  assert.deepEqual(await heard(cto, "grants"), ["waiting: Asked for access"]);
  /* Each sees their own; who approves access sees all. */
  assert.equal((await list(gio, "grants")).total, 1);
  assert.equal((await list(sam, "grants")).total, 0);
  assert.equal((await list(cto, "grants")).total, 1);
  await refused(403, null, gio, "POST", `/api/records/grants/${id}/do/approve`, {});
  const own = await ask(cto);
  await refused(403, /Someone else/, cto, "POST", `/api/records/grants/${own.data.id}/do/approve`, {});
  await step(coo, "grants", own.data.id, "approve");
  await step(cto, "grants", id, "approve");
  assert.equal((await show(gio, "grants", id)).row.approvedBy, await idOf("Cara"));
  await refused(409, /does not change/, cto, "PATCH", `/api/records/grants/${id}`, { version: 2, level: "admin" });
  const access = await read(cto, "access");
  assert.equal(access.now.length, 2);
  assert.equal((await read(fe, "access")).now.length, 0);

  /* When its time is over, the person and who approves access are told until it is marked. */
  await look("alter table grants disable trigger as_approved");
  await look("update grants set expires_on = current_date - 3 where id = $1", [id]);
  await look("alter table grants enable trigger as_approved");
  await nextDay();
  assert((await heard(gio, "grants")).some((n) => /^due: Its time is over/.test(n)));
  assert.equal((await read(cto, "access")).over.length, 1);
  await step(gio, "grants", id, "end");
  const { row } = await show(gio, "grants", id);
  assert.deepEqual([row.status, row.endedBy, row.endedOn], ["ended", await idOf("Gio"), K.today()]);
});

test("a ticket that nobody answered close to its time, and one past its time, are said once", async (t) => {
  const { admin, sam, coo, smile, look, nextDay, heard } = await team(t);
  const id = await put(coo, "tickets", { title: "Cannot sign in", companyId: smile, priority: "urgent" });
  const told = async () => (await heard(sam, "tickets")).filter((n) => n.startsWith("due:"));
  assert.equal((await admin("GET", "/api/send")).status, 200);
  assert.deepEqual(await told(), []);
  await look("update tickets set answer_by = now() + interval '5 minutes' where id = $1", [id]);
  await admin("GET", "/api/send");
  await admin("GET", "/api/send");
  assert.equal((await told()).length, 1);
  assert.match((await told())[0], /^due: Answer by /);
  await look("update tickets set solve_by = now() - interval '2 hours' where id = $1", [id]);
  await nextDay();
  await nextDay();
  assert.deepEqual((await told()).filter((n) => n.includes("past the time")).length, 1);
});

test("a client follows only their own requests from their link, writes back, sends pictures and rates", async (t) => {
  const { client, admin, sam, fe, hana, coo, smile, bean, heard, idOf } = await team(t);
  await refused(403, null, fe, "POST", "/api/more/client-link", { companyId: smile });
  await refused(400, /Choose the business/, sam, "POST", "/api/more/client-link", {});
  const { token } = await does(sam, "client-link", { companyId: smile, name: "Front desk" });
  assert.match(token, /^izh_[\w-]{43}$/);
  const theirs = portalOf(client, token);
  const phoned = await put(sam, "tickets", { title: "Printer of receipts", companyId: smile, about: "They sound upset, be careful" });
  await put(sam, "tickets", { title: "Our own note on their server", companyId: smile, onlyUs: true });
  const other = await put(sam, "tickets", { title: "Cafe tablet", companyId: bean });

  let res = await theirs("GET", "");
  assert.equal(res.status, 200, res.data.error);
  assert.equal(res.data.company, "Smile Dental");
  assert.deepEqual(res.data.tickets.map((x) => [x.title, x.state]), [["Printer of receipts", "Received"]]);
  assert.equal((await theirs("GET", `/${other}`)).status, 404);
  assert.equal((await theirs("GET", `/${phoned}`)).data.about, "", "what we wrote down stays with us");

  assert.match((await theirs("POST", "", { title: "Booking" })).data.error, /your name/);
  assert.match((await theirs("POST", "", { title: "Booking", name: "Rosa", email: "nope" })).data.error, /does not look right/);
  res = await theirs("POST", "", { title: "Booking page is blank", about: "Since this morning", priority: "urgent", name: "Rosa", email: "rosa@smile.test" });
  assert.equal(res.status, 200, res.data.error);
  const id = res.data.id;
  const made = await show(sam, "tickets", id);
  assert.deepEqual([made.row.channel, made.row.priority, made.row.fromName, made.row.status, made.row.companyId], ["portal", "urgent", "Rosa", "new", smile]);
  assert.equal(made.history.at(-1).by, "Rosa, client");
  assert((await heard(sam, "tickets")).includes("reported: From Smile Dental, urgent"));
  assert.equal((await theirs("GET", `/${id}`)).data.about, "Since this morning");

  /* Only what is shown to them shows, and by whom */
  await step(sam, "tickets", id, "acknowledge");
  assert.equal((await sam("POST", `/api/records/tickets/${id}/remarks`, { body: "Looks like their DNS" })).status, 200);
  assert.equal((await sam("POST", `/api/records/tickets/${id}/remarks`, { body: "We are looking at it.", shared: true })).status, 200);
  res = await theirs("GET", `/${id}`);
  assert.deepEqual(res.data.messages.map((m) => [m.body, m.ours, m.by]), [["We are looking at it.", true, "Sam, IzipCore AI Solutions"]]);
  assert.equal(res.data.state, "We have it");
  res = await theirs("POST", `/${id}/reply`, { name: "Rosa", body: "It also happens on the phone" });
  assert.equal(res.status, 200, res.data.error);
  assert.deepEqual((await show(sam, "tickets", id)).remarks.map((r) => r.by), ["Sam", "Sam", "Rosa"]);
  assert((await heard(sam, "tickets")).includes("comment: It also happens on the phone"));

  /* Pictures, by what they are and not by their name */
  assert.match((await theirs("POST", `/${id}/files?name=virus.png`, "MZ not a picture")).data.error, /Send a picture/);
  assert.match((await theirs("POST", `/${id}/files?name=sound.webp`, "RIFF0000WAVEfmt ")).data.error, /Send a picture/);
  res = await theirs("POST", `/${id}/files?name=${encodeURIComponent("..\\screen shot.exe")}`, PNG);
  assert.equal(res.status, 200, res.data.error);
  res = await theirs("GET", `/${id}`);
  assert.deepEqual(res.data.files.map((f) => [f.name, f.size]), [["screen shot.png", PNG.length]]);
  const file = res.data.files[0].id;
  let got = await theirs("GET", `/${id}/files/${file}`, undefined, { raw: true });
  assert.equal(got.status, 200);
  assert.deepEqual([...got.data], [...PNG]);
  assert.match(got.headers.get("content-disposition"), /^attachment/);
  const staffFiles = (await show(sam, "tickets", id)).files;
  assert.deepEqual(staffFiles.map((f) => [f.name, f.by, f.shared]), [["screen shot.png", "", true]]);
  await does(sam, "share-file", { id: file });
  assert.equal((await theirs("GET", `/${id}/files/${file}`)).status, 404);
  assert.equal((await theirs("GET", `/${id}`)).data.files.length, 0);
  assert.equal((await theirs("GET", `/${phoned}/files/${file}`)).status, 404);

  /* Told it is solved, they rate it, or say it is not, which opens it again. */
  assert.match((await theirs("POST", `/${id}/rate`, { score: 5 })).data.error, /cannot be rated now/);
  await step(sam, "tickets", id, "resolve", { resolution: "Certificate renewed" });
  await step(hana, "tickets", id, "verify");
  await step(sam, "tickets", id, "tell", { message: "Fixed, please try again." });
  assert.equal((await theirs("GET", `/${id}`)).data.state, "Solved");
  assert.match((await theirs("POST", `/${id}/rate`, { score: 9 })).data.error, /1 to 5/);
  assert.equal((await theirs("POST", `/${id}/rate`, { score: 1, words: "Took a day" })).status, 200);
  assert.equal((await theirs("POST", `/${id}/rate`, { score: 5 })).status, 409);
  assert((await heard(coo, "tickets")).includes("due: The client rated it 1 of 5"));
  assert.equal((await theirs("POST", `/${id}/reply`, { name: "Rosa", body: "Blank again", again: true })).status, 200);
  const { row } = await show(sam, "tickets", id);
  assert.deepEqual([row.status, row.toldAt, row.score], ["acknowledged", null, 1]);
  assert.equal(row.assigneeId, await idOf("Sam"));

  /* Without the right key there is nothing, and a revoked link stops. */
  assert.equal((await client()("GET", "/api/help")).status, 401);
  assert.equal((await portalOf(client, `izh_${"a".repeat(43)}`)("GET", "")).status, 401);
  assert.equal((await theirs("POST", "", { title: "x", name: "y" }, { origin: "https://elsewhere.example" })).status, 403);
  const links = (await read(sam, "client-links")).rows;
  assert.deepEqual(links.map((l) => [l.company, l.name, Boolean(l.usedAt), l.revokedAt]), [["Smile Dental", "Front desk", true, null]]);
  await refused(403, null, fe, "GET", "/api/more/client-links");
  await does(sam, "client-link-revoke", { id: links[0].id });
  assert.equal((await theirs("GET", "")).status, 401);
  assert.equal((await admin("GET", "/api/state")).status, 200);
});

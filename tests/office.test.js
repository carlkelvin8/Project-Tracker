const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { start, put, show, list, step, refused } = require("./help/tracker.js");
const today = K.today();
const at = (days, clock = "09:00") => K.momentAt(`${S.addDays(today, days)}T${clock}`);
const more = (call, name, query = "") => call("GET", `/api/more/${name}${query && `?${query}`}`).then((res) => {
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
});
const does = async (call, name, data) => {
  const res = await call("POST", `/api/more/${name}`, data);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const notices = async (call) => (await call("GET", "/api/state")).data.notices.map((n) => [n.kind, n.heading, n.comment]);

test("an announcement goes to those it is for, who confirm that they read it", async (t) => {
  const { admin, join, idOf, look } = await start(t);
  const [cto, dev, fe] = [await join("Cara", "cto"), await join("Gio", "developer"), await join("Fe", "marketing")];
  const [{ id: technology }] = await look("select id from departments where name = 'Technology'");
  await refused(403, null, dev, "POST", "/api/records/news", { title: "Hi", body: "All" });
  const id = await put(cto, "news", { title: "New servers", body: "They move on Friday.", departmentId: technology, confirm: true });
  /* A draft is only for those who write */
  await refused(404, null, dev, "GET", `/api/records/news/${id}`);
  assert.deepEqual([(await more(dev, "news")).rows.length, (await more(cto, "news")).waiting.length], [0, 1]);
  await step(cto, "news", id, "publish");
  await refused(409, /does not change any more/, cto, "PATCH", `/api/records/news/${id}`, { version: 2, body: "Saturday" });
  await refused(409, /is kept/, cto, "DELETE", `/api/records/news/${id}`);
  assert.deepEqual(await notices(dev), [["news", "New servers", ""]]);
  assert.deepEqual(await notices(fe), []);
  assert.deepEqual((await more(dev, "today")).news.map((n) => [n.title, n.confirm, n.for]), [["New servers", true, "Technology"]]);
  assert.deepEqual((await more(fe, "today")).news, []);
  assert.deepEqual((await more(fe, "news")).rows.map((n) => n.forMe), [false]);

  await does(cto, "remind-news", { id });
  assert.deepEqual((await notices(dev)).map(([kind]) => kind), ["due", "news"]);
  await does(dev, "read-news", { id });
  await does(dev, "read-news", { id });
  assert.deepEqual((await more(dev, "today")).news, []);
  const { readers } = await show(cto, "news", id);
  assert.deepEqual([readers.of, readers.n, readers.people, readers.read.map((r) => r.person)], [2, 1, [await idOf("Cara"), await idOf("Gio")], [await idOf("Gio")]]);
  assert.equal((await show(dev, "news", id)).readers.people, undefined);
  await refused(403, null, dev, "POST", "/api/more/remind-news", { id });
  await refused(400, /Fill in/, cto, "POST", `/api/records/news/${id}/do/withdraw`, {});
  await step(cto, "news", id, "withdraw", { note: "They stay where they are" });
  assert.deepEqual((await notices(dev))[0], ["news", "New servers", "Withdrawn: They stay where they are"]);
  assert.deepEqual((await more(admin, "news")).rows, []);
});

test("a memorandum gets its number when someone who can approve lets it go out", async (t) => {
  const { join, db, idOf } = await start(t);
  const [cto, ceo] = [await join("Cara", "cto"), await join("Bea", "ceo")];
  const id = await put(cto, "news", { title: "Working from home", kind: "memo", body: "Two days a week." });
  await refused(403, null, cto, "POST", `/api/records/news/${id}/do/publish`, {});
  await refused(403, null, cto, "POST", `/api/records/news/${id}/do/approve`, {});
  await step(cto, "news", id, "ask");
  assert.deepEqual((await ceo("GET", "/api/waiting")).data.rows.map((r) => r.name), ["Working from home"]);
  await step(ceo, "news", id, "back", { note: "Say from when" });
  await step(cto, "news", id, "ask");
  await step(ceo, "news", id, "approve");
  const own = await put(ceo, "news", { title: "Holidays", kind: "memo", body: "None yet." });
  await step(ceo, "news", own, "approve");
  const year = today.slice(0, 4);
  assert.deepEqual([(await show(cto, "news", id)).row.number, (await show(cto, "news", own)).row.number], [`${year}-001`, `${year}-002`]);
  await refused(403, null, cto, "POST", `/api/records/news/${id}/do/revoke`, { note: "No" });
  /* The database holds to it as well. */
  const me = { id: await idOf("Cara") };
  await assert.rejects(db.write(async (x) => {
    await x.become(me);
    await x.run("insert into news (title, kind, status) values ('x', 'memo', 'published')");
  }), { code: "42501" });
  await assert.rejects(db.write(async (x) => {
    await x.become(me);
    await x.run("insert into receipts (news_id, user_id) values (?, ?)", id, await x.get("select id from users where name = 'Bea'").then((u) => u.id));
  }), { code: "42501" });
});

test("regular meetings are put on the calendar by themselves, and each can still be moved", async (t) => {
  const { admin, join, idOf, nextDay, look } = await start(t);
  const [ceo, fe] = [await join("Bea", "ceo"), await join("Fe", "marketing")];
  const [bea, feId] = [await idOf("Bea"), await idOf("Fe")];
  await refused(403, null, fe, "POST", "/api/records/series", { title: "Mine", firstAt: at(1) });
  const id = await put(ceo, "series", { title: "Weekly meeting", firstAt: at(1), leadId: bea, notesId: feId, people: [], link: "https://meet.example/1", agenda: ["Numbers"] });
  const all = async () => (await list(ceo, "meetings", `all=1&seriesId=${id}&sort=startAt`)).rows;
  let rows = await all();
  assert.deepEqual(rows.map((m) => m.startAt), [1, 8, 15, 22, 29].map((n) => at(n)));
  assert.deepEqual([rows[0].people, rows[0].agenda, rows[0].link, rows[0].seriesDay], [[bea, feId], ["Numbers"], "https://meet.example/1", S.addDays(today, 1)]);
  /* One notice for all of them */
  assert.deepEqual((await notices(fe)).map(([kind, heading]) => [kind, heading]), [["invited", "Weekly meeting"]]);

  /* One moves, another is cancelled. The rest follow the series, and those two keep what is their own. */
  await put(ceo, "meetings", { version: 1, startAt: at(9, "14:00"), title: "With the client" }, rows[1].id);
  assert.match((await notices(fe))[0].join(), /^moved,With the client,Now /);
  await step(ceo, "meetings", rows[2].id, "cancel", { note: "Holiday" });
  await put(ceo, "series", { version: 1, firstAt: at(1, "10:30"), title: "Monday meeting", lasts: 45 }, id);
  rows = await all();
  assert.deepEqual(rows.map((m) => [m.title, m.startAt, m.lasts, m.status]), [["Monday meeting", at(1, "10:30"), 45, "planned"], ["With the client", at(9, "14:00"), 45, "planned"],
    ["Weekly meeting", at(15), 60, "cancelled"], ["Monday meeting", at(22, "10:30"), 45, "planned"], ["Monday meeting", at(29, "10:30"), 45, "planned"]]);

  /* A week later there is one more, and none twice. */
  await look("update meetings set deleted_at = now(), series_day = null where id = $1", [rows[4].id]);
  await nextDay();
  assert.deepEqual((await all()).map((m) => m.startAt), [at(1, "10:30"), at(9, "14:00"), at(15), at(22, "10:30"), at(29, "10:30")]);
  await step(ceo, "series", id, "end");
  assert.deepEqual((await all()).map((m) => m.status), ["cancelled"]);
  await nextDay();
  assert.equal((await all()).length, 1);
  await step(ceo, "series", id, "resume");
  assert.equal((await all()).length, 5);
  await refused(400, /before the first/, ceo, "PATCH", `/api/records/series/${id}`, { version: (await show(ceo, "series", id)).row.version, untilOn: today });

  const { added } = await does(admin, "usual-meetings", {});
  assert.equal(added, 3);
  const monthly = (await list(admin, "series", "all=1&kind=monthly")).rows[0];
  const days = (await list(admin, "meetings", `all=1&seriesId=${monthly.id}&sort=startAt`)).rows.map((m) => m.seriesDay);
  /* The first Friday of each month */
  assert(days.length >= 2 && days.every((day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 5 && Number(day.slice(8)) <= 7), days.join());
});

test("who comes, who came, the minutes, and what is still to be done", async (t) => {
  const { admin, join, idOf, look } = await start(t);
  const [ceo, fe, dev, other] = [await join("Bea", "ceo"), await join("Fe", "marketing"), await join("Gio", "developer"), await join("Ian", "support")];
  const [bea, feId, gio] = [await idOf("Bea"), await idOf("Fe"), await idOf("Gio")];
  /* Anyone can call a meeting, which they lead themselves. */
  const own = await put(fe, "meetings", { title: "Content", startAt: at(2), leadId: gio, people: [gio] });
  assert.deepEqual([(await show(fe, "meetings", own)).row.leadId, (await show(fe, "meetings", own)).row.people], [feId, [feId, gio]]);
  await refused(403, null, dev, "PATCH", `/api/records/meetings/${own}`, { version: 1, title: "Mine" });

  const id = await put(ceo, "meetings", { title: "Weekly meeting", startAt: at(1), leadId: bea, notesId: feId, people: [gio], how: "online", link: "https://meet.example/1" });
  await refused(403, /not in this meeting/, other, "POST", "/api/more/attend", { id, answer: "yes" });
  await refused(400, /Fill in "Why"/, dev, "POST", "/api/more/attend", { id, answer: "no" });
  await does(dev, "attend", { id, answer: "no", reason: "At the dentist" });
  await does(ceo, "attend", { id, answer: "yes" });
  assert.deepEqual((await notices(ceo))[0], ["decided", "Weekly meeting", "Cannot come: At the dentist"]);
  /* Why is for the one who leads it, not for everyone. */
  const reason = async (call) => (await show(call, "meetings", id)).attendance.find((a) => a.person === gio).reason;
  assert.deepEqual([await reason(ceo), await reason(dev), await reason(other)], ["At the dentist", "At the dentist", ""]);
  await refused(409, /did not start/, ceo, "POST", "/api/more/came", { id, states: { [gio]: "came" } });
  await refused(403, null, ceo, "POST", `/api/records/meetings/${id}/do/share`, {});

  await look("update meetings set start_at = now() - interval '2 hours' where id = $1", [id]);
  await refused(409, /is over/, dev, "POST", "/api/more/attend", { id, answer: "yes" });
  await refused(403, null, dev, "POST", "/api/more/came", { id, states: { [gio]: "came" } });
  assert.deepEqual((await more(fe, "today")).minutes.map((m) => m.title), ["Weekly meeting"]);
  assert.deepEqual((await show(fe, "meetings", id)).gate.checks.map(([, ok]) => ok), [false, false]);
  await refused(409, /Who came|who came/, fe, "POST", `/api/records/meetings/${id}/do/share`, {});
  /* Whoever takes the notes does all of that, without a right to the whole company. */
  await does(fe, "came", { id, states: { [bea]: "came", [feId]: "late", [gio]: "excused" } });
  await refused(400, null, fe, "POST", "/api/more/came", { id, states: { [gio]: "asleep" } });
  await put(fe, "meetings", { version: 1, notes: "We talked.", decisions: ["Post twice a week"] }, id);
  await step(fe, "meetings", id, "share");
  await refused(409, /Change the minutes/, fe, "PATCH", `/api/records/meetings/${id}`, { version: 3, notes: "Other" });
  await refused(409, /Change the minutes/, fe, "POST", "/api/more/came", { id, states: { [gio]: "came" } });
  assert.deepEqual((await notices(dev))[0], ["decided", "Weekly meeting", "Minutes shared"]);
  const { data } = await admin("GET", "/api/log?area=company");
  assert(data.rows.some((r) => r.what === "noted who came" && /Gio: excused/.test(r.note)));
  /* The meeting was two hours ago, which on the first night of January is still last year. */
  const [{ day }] = await look("select to_char(start_at at time zone 'Asia/Manila', 'YYYY-MM-DD') as day from meetings where id = $1", [id]);
  const { rows, meetings } = await more(dev, "attendance", `by=year&at=${day}`);
  assert.deepEqual([meetings, rows], [1, [{ person: bea, invited: 1, came: 1, late: 0, excused: 0, missed: 0 }, { person: feId, invited: 1, came: 0, late: 1, excused: 0, missed: 0 }, { person: gio, invited: 1, came: 0, late: 0, excused: 1, missed: 0 }]]);
  assert.deepEqual((await more(dev, "meetings")).done.map((m) => [m.title, m.decisions]), [["Weekly meeting", 1]]);
});

test("a meeting for those in it only shows to nobody else, in no list and no log", async (t) => {
  const { admin, join, idOf } = await start(t);
  const [ceo, fe, cfo, coo] = [await join("Bea", "ceo"), await join("Fe", "marketing"), await join("Eva", "cfo"), await join("Ben", "coo")];
  const id = await put(ceo, "meetings", { title: "Salaries", startAt: at(1), closed: true, people: [await idOf("Eva")] });
  assert.equal((await show(cfo, "meetings", id)).row.title, "Salaries");
  assert.equal((await show(admin, "meetings", id)).row.title, "Salaries");
  for (const call of [fe, coo]) {
    await refused(404, null, call, "GET", `/api/records/meetings/${id}`);
    assert.deepEqual([(await list(call, "meetings")).total, (await more(call, "meetings")).coming.length, (await call("GET", "/api/find?q=Salar")).data.rows.length], [0, 0, 0]);
    assert.deepEqual((await more(call, "calendar", `from=${today}&to=${S.addDays(today, 7)}`)).rows, []);
  }
  assert(!JSON.stringify((await coo("GET", "/api/log")).data).includes("Salaries"));
  const res = await ceo("POST", `/api/records/meetings/${id}/remarks`, { body: "@Ben, @Eva look at this" });
  assert.deepEqual([res.status, res.data.missed], [200, ["Ben"]]);
  assert.deepEqual((await notices(coo)).length, 0);
});

test("everyone in a meeting hears of it a few minutes before, once", async (t) => {
  const { admin, join, idOf, look } = await start(t);
  const [fe, dev] = [await join("Fe", "marketing"), await join("Gio", "developer")];
  const soon = new Date(Date.now() + 10 * 6e4).toISOString();
  const id = await put(admin, "meetings", { title: "Weekly meeting", startAt: soon, how: "face", place: "Office", people: [await idOf("Fe"), await idOf("Gio")] });
  await put(admin, "meetings", { title: "Later", startAt: at(3), people: [await idOf("Fe")] });
  await does(dev, "attend", { id, answer: "no", reason: "Away" });
  for (let i = 0; i < 2; i++) assert.equal((await fe("GET", "/api/send")).status, 200);
  const heard = async (call) => (await notices(call)).filter(([kind]) => kind === "soon");
  assert.deepEqual(await heard(fe), [["soon", "Weekly meeting", `At ${K.clockOf(soon).slice(11)}, Office`]]);
  assert.deepEqual(await heard(dev), []);
  await look("select 1");
});

test("the calendar has everything with a day that they can see", async (t) => {
  const { admin, join, idOf } = await start(t);
  const [cmo, fe, dev] = [await join("Dan", "cmo"), await join("Fe", "marketing"), await join("Gio", "developer")];
  await put(cmo, "events", { title: "Rizal Day", kind: "holiday", startOn: today });
  await refused(400, /ends before/, cmo, "POST", "/api/records/events", { title: "x", startOn: today, endOn: S.addDays(today, -1) });
  /* Anyone can say when they are away, for themselves. */
  await refused(403, /when you are away/, dev, "POST", "/api/records/events", { title: "Party", kind: "event", startOn: today });
  await put(dev, "events", { title: "Away", kind: "away", startOn: S.addDays(today, -1), endOn: S.addDays(today, 1), personId: await idOf("Fe") });
  await put(admin, "meetings", { title: "Weekly meeting", startAt: at(0, "23:30") });
  await put(cmo, "campaigns", { name: "January", startOn: today, endOn: S.addDays(today, 3) });
  await put(cmo, "content", { title: "Ten calls", channel: "facebook", postAt: at(0, "08:00") });
  await put(admin, "milestones", { title: "First version", due: today });
  const on = async (call, query = "") => (await more(call, "calendar", `from=${today}&to=${today}${query}`)).rows.map((r) => r.name);
  assert.deepEqual((await on(dev)).sort(), ["Away", "First version", "Rizal Day", "Weekly meeting"]);
  assert.deepEqual((await on(fe)).sort(), ["Away", "First version", "January", "Rizal Day", "Ten calls", "Weekly meeting"]);
  assert.deepEqual(await on(fe, "&kinds=events"), ["Away", "Rizal Day"]);
  assert.deepEqual(await on(fe, "&kinds=none"), []);
  const away = (await more(fe, "calendar", `from=${today}&to=${today}&kinds=events`)).rows.find((r) => r.what === "away");
  assert.deepEqual([away.who, away.day, away.until], [await idOf("Gio"), S.addDays(today, -1), S.addDays(today, 1)]);
  assert.deepEqual((await more(fe, "today")).dates.map((e) => e.title).sort(), ["Away", "Rizal Day"]);
  await refused(400, /not a month/, fe, "GET", "/api/more/calendar?from=2027-01-01&to=2028-01-01");
});

test("meetings that come back stay on the same weekday of the month, on the clock of the Philippines", () => {
  const { daysOf, planOf } = require("../desk/office.js");
  assert.deepEqual(daysOf("2027-01-04", "week", "2027-01-25"), ["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"]);
  assert.deepEqual(daysOf("2027-01-04", "two", "2027-02-01"), ["2027-01-04", "2027-01-18", "2027-02-01"]);
  assert.deepEqual(daysOf("2027-01-08", "month", "2027-04-30"), ["2027-01-08", "2027-02-12", "2027-03-12", "2027-04-09"]);
  /* A fifth Friday, or the last one where there is none */
  assert.deepEqual(daysOf("2027-01-29", "month", "2027-05-31"), ["2027-01-29", "2027-02-26", "2027-03-26", "2027-04-30", "2027-05-28"]);
  assert.deepEqual(daysOf("2027-01-04", "quarter", "2027-12-31"), ["2027-01-04", "2027-04-05", "2027-07-05", "2027-10-04"]);
  assert.equal(planOf({ status: "ended", every: "week", firstAt: at(1) }).size, 0);
  assert.deepEqual([...planOf({ status: "active", every: "week", firstAt: at(1, "00:30"), untilOn: S.addDays(today, 8) })], [[S.addDays(today, 1), at(1, "00:30")], [S.addDays(today, 8), at(8, "00:30")]]);
});

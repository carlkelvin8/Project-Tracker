/* Goals: what the tracker can count for them, how far they are, and who may see and note what. */
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { start, save, put, show, list, step, refused } = require("./help/tracker.js");

const today = K.today();
const year = Number(today.slice(0, 4));
const quarter = String(Math.ceil(Number(today.slice(5, 7)) / 3));
const read = async (call, name, query = "") => {
  const res = await call("GET", `/api/more/${name}${query && `?${query}`}`);
  assert.equal(res.status, 200, `${name}: ${res.data.error}`);
  return res.data;
};
const board = async (call) => Object.fromEntries((await read(call, "goals-board", `year=${year}`)).rows.map((r) => [r.title, r]));
/* This year's, due today: all of its time is gone, whatever day the tests run. */
const goal = (call, row) => put(call, "goals", { year, quarter: "", due: today, ...row });
const note = (call, goalId, row) => put(call, "checkins", { goalId, day: today, ...row });
async function company(t) {
  const all = await start(t);
  const [ceo, cfo, cmo, dev, fe] = [await all.join("Bea", "ceo"), await all.join("Dan", "cfo"), await all.join("Eva", "cmo"), await all.join("Gio", "developer"), await all.join("Fe", "marketing")];
  return { ...all, ceo, cfo, cmo, dev, fe };
}

test("a goal is measured from what the tracker has, against how much of its time is gone", async (t) => {
  const { admin, ceo, cmo, dev, idOf } = await company(t);
  await save(admin, (s) => {
    let next = S.saveProject(s, { id: "p", name: "Site" });
    for (const id of ["a", "b"]) next = S.saveTask(next, { id, projectId: "p", title: id, owner: "Gio", status: "todo" });
    return next;
  });
  await save(dev, (s) => S.moveTask(s, "a", "done"));
  const clinic = await put(cmo, "companies", { name: "Molar Studio", status: "prospect" });
  const deal = await put(cmo, "deals", { title: "Clinic system", companyId: clinic, value: 5_000_000, monthly: 100_000, ownerId: await idOf("Eva") });
  await step(cmo, "deals", deal, "win", { value: 5_000_000, monthly: 100_000 });
  const won = await goal(ceo, { title: "Win five clients", measure: "won", target: { n: 5, unit: "money" } });
  await goal(ceo, { title: "New contracts", category: "revenue", measure: "wonValue", target: { n: 100_000_000 } });
  await goal(ceo, { title: "Finish the work", category: "efficiency", measure: "tasks", target: { n: 1 } });
  const clients = await goal(ceo, { title: "Ten clients", measure: "clients", target: { n: 10 }, quarter, due: null });

  const rows = await board(ceo);
  /* The unit comes with what is counted, whatever was sent. */
  assert.deepEqual([rows["Win five clients"].unit, rows["Win five clients"].target, rows["New contracts"].unit, rows["New contracts"].money], ["number", { n: 5, unit: "number" }, "money", true]);
  assert.deepEqual(["Win five clients", "New contracts", "Finish the work", "Ten clients"].map((title) => rows[title].progress.value), [1, 6_200_000, 1, 1]);
  assert.deepEqual([rows["Finish the work"].progress.state, rows["Win five clients"].progress.state, rows["Win five clients"].progress.share, rows["Win five clients"].progress.pace], ["reached", "behind", 0.2, 1]);
  /* Where something stands is not measured against the time; what adds up is. */
  assert.deepEqual([rows["Ten clients"].progress.pace, rows["Ten clients"].progress.state], [null, "going"]);
  /* The same over its time, for a chart: by month for a year. Where something only stands now has none. */
  const { over } = await show(ceo, "goals", won);
  assert.equal(over.spans.length, 12);
  assert.equal(over.values[Number(today.slice(5, 7)) - 1], 1);
  assert.equal((await show(ceo, "goals", clients)).over, null);

  /* The dashboard of a goal is the same for everyone who may see it. */
  assert.deepEqual(Object.keys(await board(dev)).sort(), ["Finish the work", "Ten clients", "Win five clients"]);
});

test("pesos are for those who set goals, for finance and for whoever answers, and so is what is noted on them", async (t) => {
  const { ceo, cfo, dev, fe, idOf, look } = await company(t);
  const id = await goal(ceo, { title: "Collect the first million", category: "revenue", unit: "money", target: { n: 100_000_000 }, ownerId: await idOf("Gio") });
  await note(ceo, id, { value: { n: 25_000_000 }, note: "The first payment" });
  for (const call of [ceo, cfo, dev]) assert.equal((await board(call))["Collect the first million"].progress.value, 25_000_000);
  assert.deepEqual((await list(dev, "checkins")).rows.map((r) => r.note), ["The first payment"]);
  assert.deepEqual([await board(fe), (await list(fe, "checkins")).total], [{}, 0]);
  await refused(404, null, fe, "GET", `/api/records/goals/${id}`);
  /* When someone else answers for it, what was noted moves with it. */
  await put(ceo, "goals", { version: (await show(ceo, "goals", id)).row.version, ownerId: await idOf("Fe") }, id);
  assert.deepEqual([(await list(fe, "checkins")).total, (await list(dev, "checkins")).total], [1, 0]);
  assert.deepEqual(await look("select money, goal_owner_id from checkins"), [{ money: true, goal_owner_id: await idOf("Fe") }]);
});

test("a goal typed in by hand is noted by whoever answers for it, and closed by those who set goals", async (t) => {
  const { admin, ceo, dev, fe, idOf } = await company(t);
  const id = await goal(ceo, { title: "Answer support the same day", category: "efficiency", unit: "percent", target: { n: 90 }, startValue: { n: 60 }, ownerId: await idOf("Gio") });
  await refused(400, /up to 100/, ceo, "POST", "/api/records/goals", { title: "Too much", year, unit: "percent", target: { n: 120 } });
  await refused(403, null, dev, "POST", "/api/records/goals", { title: "Mine", year, target: { n: 1 } });
  assert.equal((await board(ceo))["Answer support the same day"].progress.state, "nodata");
  await refused(400, /where it stands/i, dev, "POST", "/api/records/checkins", { goalId: id, day: today, note: "Better" });
  await refused(400, /still to come/, dev, "POST", "/api/records/checkins", { goalId: id, day: S.addDays(today, 1), value: { n: 70 } });
  await refused(403, /whoever answers/, fe, "POST", "/api/records/checkins", { goalId: id, day: today, value: { n: 70 } });
  await note(dev, id, { value: { n: 75 } });
  const { progress } = await show(ceo, "goals", id);
  assert.deepEqual([progress.value, progress.share, progress.state], [75, 0.5, "going"]);
  await refused(403, null, dev, "POST", `/api/records/goals/${id}/do/met`, {});
  await step(ceo, "goals", id, "met");
  await refused(409, /closed/, dev, "POST", "/api/records/checkins", { goalId: id, day: today, value: { n: 95 } });
  assert.equal((await board(admin))["Answer support the same day"].progress.state, "met");
});

test("whoever has not noted a goal for a week hears of it once that week", async (t) => {
  const { ceo, dev, idOf, look, nextDay } = await company(t);
  const gio = await idOf("Gio");
  await goal(ceo, { title: "Quiet goal", unit: "number", target: { n: 10 }, ownerId: gio });
  await goal(ceo, { title: "Counted goal", measure: "tasks", target: { n: 10 }, ownerId: gio });
  const noted = await goal(ceo, { title: "Noted goal", unit: "number", target: { n: 10 }, ownerId: gio });
  await note(dev, noted, { value: { n: 3 } });
  /* Their deadline is near, which is said by itself. This is the other one. */
  const heard = async () => (await dev("GET", "/api/state")).data.notices.filter((n) => n.comment?.startsWith("Note how it is going")).map((n) => n.heading);
  await nextDay();
  assert.deepEqual(await heard(), [], "not in its first week");
  await look("update goals set created_at = now() - interval '10 days'");
  await nextDay();
  await nextDay();
  assert.deepEqual(await heard(), ["Quiet goal"]);
  /* Their own that fell behind are on their first page. One with nothing noted says nothing yet. */
  const { rows } = await read(dev, "my-goals");
  assert.deepEqual(rows.map((r) => [r.title, r.state]).sort(), [["Counted goal", "behind"], ["Noted goal", "behind"]]);
});

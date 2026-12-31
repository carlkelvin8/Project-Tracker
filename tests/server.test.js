const test = require("node:test");
const assert = require("node:assert/strict");
const { gzipSync } = require("node:zlib");
const S = require("../public/store.js");
const { start, save, withSite } = require("./help/tracker.js");

test("setup needs the code, and works once", async (t) => {
  const { client } = await start(t);
  const other = client();
  const person = { name: "Eve", email: "e@a.test", password: "password1" };
  assert.equal((await other("POST", "/api/setup", { ...person, code: "wrong" })).status, 403);
  assert.equal((await other("POST", "/api/setup", { ...person, code: "code" })).status, 403);
});

test("guessing the setup code is stopped after ten tries", async (t) => {
  const { client } = await start(t);
  const other = client();
  const person = { name: "Eve", email: "e@a.test", password: "password1" };
  for (let i = 0; i < 10; i++) assert.equal((await other("POST", "/api/setup", { ...person, code: `guess${i}` })).status, 403);
  assert.equal((await other("POST", "/api/setup", { ...person, code: "code" })).status, 429);
});

test("nothing is readable without signing in, and server files are never served", async (t) => {
  const { client } = await start(t);
  const out = client();
  for (const [method, path] of [["GET", "/api/state"], ["GET", "/api/rev"], ["GET", "/api/records/duties"], ["POST", "/api/records/duties"], ["GET", "/api/more/readiness"], ["GET", "/api/settings"], ["GET", "/api/log"], ["GET", "/api/find"], ["GET", "/api/export/duties"], ["GET", "/api/accountability"], ["GET", "/api/organization"], ["GET", "/api/waiting"], ["POST", "/api/changes"], ["POST", "/api/import"], ["POST", "/api/people"]]) {
    assert.equal((await out(method, path, method === "POST" ? {} : undefined)).status, 401, path);
  }
  for (const path of ["/db.js", "/server.js", "/data/tracker.db", "/assets/..%2fdb.js", "/package.json", "/desk/records.js", "//"]) {
    assert.equal((await out("GET", path)).status, 404, path);
  }
  assert.equal((await out("GET", "/")).status, 200);
});

test("wrong passwords are refused, then blocked", async (t) => {
  const { client } = await start(t);
  const out = client();
  for (let i = 0; i < 10; i++) {
    assert.equal((await out("POST", "/api/login", { email: "ana@a.test", password: "nope" })).status, 401);
  }
  assert.equal((await out("POST", "/api/login", { email: "ana@a.test", password: "password1" })).status, 429);
});

test("another site cannot make changes", async (t) => {
  const { admin } = await start(t);
  assert.equal((await admin("POST", "/api/changes", { ops: [] }, { origin: "https://evil.test" })).status, 403);
});

test("a temporary password must be changed before anything else", async (t) => {
  const { admin, client } = await start(t);
  const { data } = await admin("POST", "/api/people", { name: "Ben", email: "ben@a.test" });
  const ben = client();
  await ben("POST", "/api/login", { email: "BEN@a.test", password: data.password });
  assert.equal((await ben("GET", "/api/state")).data.projects, undefined);
  assert.equal((await ben("POST", "/api/changes", { ops: [] })).status, 403);
});

test("members share the data but not the admin's powers", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  assert.equal((await save(ben, withSite)).status, 200);
  const seen = (await admin("GET", "/api/state")).data;
  assert.equal(seen.tasks[0].title, "A");
  assert.deepEqual(seen.tasks[0].log.map((e) => e.comment || e.field), ["created", "Hi"]);
  assert.equal((await save(ben, (s) => S.removeProject(s, "p"))).status, 403);
  assert.equal((await ben("GET", "/api/state")).data.tasks.length, 1, "a refused change leaves nothing half done");
  assert.equal((await ben("POST", "/api/people", { name: "X", email: "x@a.test" })).status, 403);
  assert.equal((await ben("PATCH", "/api/people/1", { role: "member" })).status, 403);
  assert.equal((await ben("POST", "/api/import", "{}")).status, 403);
  assert.equal((await ben("GET", "/api/state")).data.people[0].email, undefined);
});

test("removing access signs the person out at once", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  assert.equal((await admin("PATCH", "/api/people/2", { active: false })).status, 200);
  assert.equal((await ben("GET", "/api/rev")).status, 401);
  assert.equal((await ben("GET", "/api/state")).status, 401);
  assert.equal((await ben("POST", "/api/login", { email: "ben@a.test", password: "password2" })).status, 401);
  assert.equal((await admin("PATCH", "/api/people/1", { active: false })).status, 400);
});

test("two people editing one task: the second is told", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  await save(admin, withSite);
  const old = (await ben("GET", "/api/state")).data;
  await save(admin, (s) => S.moveTask(s, "a", "doing"));
  const edit = S.saveTask(old, { ...old.tasks[0], title: "Mine" });
  const res = await ben("POST", "/api/changes", { ops: S.diff(old, edit) });
  assert.equal(res.status, 409);
  assert.equal(res.data.gone, false);
  assert.equal((await ben("GET", "/api/state")).data.tasks[0].title, "A");
  await save(admin, (s) => S.removeTask(s, "a"));
  assert.equal((await ben("POST", "/api/changes", { ops: S.diff(old, edit) })).data.gone, true);
});

test("an open page can tell that something changed, and what it has is the newest", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  const rev = async () => (await ben("GET", "/api/rev")).data.rev;
  const { data } = await ben("GET", "/api/state");
  assert.equal(await rev(), data.rev);
  await save(admin, withSite);
  assert.notEqual(await rev(), data.rev);
  assert.equal(await rev(), (await ben("GET", "/api/state")).data.rev);
});

test("undo brings back a project with its tasks and comments, and spares later work", async (t) => {
  const { admin } = await start(t);
  await save(admin, withSite);
  const gone = await save(admin, (s) => S.removeProject(s, "p"));
  assert.equal(gone.data.tasks.length, 0);
  await save(admin, (s) => S.saveProject(s, { id: "q", name: "Later" }));
  const back = await save(admin, (s) => S.revert(s, gone.before, gone.next));
  assert.equal(back.status, 200);
  assert.deepEqual(back.data.projects.map((p) => p.name).sort(), ["Later", "Site"]);
  assert.equal(back.data.tasks[0].log[1].comment, "Hi");

  const moved = await save(admin, (s) => S.moveTask(s, "a", "done"));
  await save(admin, (s) => S.saveTask(s, { ...s.tasks[0], notes: "newer" }));
  assert.equal((await save(admin, (s) => S.revert(s, moved.before, moved.next))).status, 409);
});

test("the board keeps its order, even after many moves into one gap", async (t) => {
  const { admin } = await start(t);
  await save(admin, (s) => ["a", "b", "c"].reduce((next, id) => S.saveTask(next, { id, projectId: "p", title: id }), S.saveProject(s, { id: "p", name: "P" })));
  let last;
  for (let i = 0; i < 70; i++) last = await save(admin, (s) => S.moveTask(s, s.tasks[2].id, "todo", s.tasks[1].id));
  assert.equal(last.status, 200);
  assert.deepEqual(last.data.tasks.map((x) => x.id), last.next.tasks.map((x) => x.id));
});

test("importing adds what is missing and replaces nothing", async (t) => {
  const { admin } = await start(t);
  await save(admin, withSite);
  const backup = JSON.stringify((await admin("GET", "/api/state")).data);
  await save(admin, (s) => S.saveTask(s, { ...s.tasks[0], title: "Newer" }));
  assert.deepEqual((await admin("POST", "/api/import", backup)).data.added, { projects: 0, tasks: 0 });
  await save(admin, (s) => S.removeProject(s, "p"));
  const res = await admin("POST", "/api/import", backup);
  assert.deepEqual(res.data.added, { projects: 1, tasks: 1 });
  assert.deepEqual([res.data.tasks[0].title, res.data.tasks[0].log.length], ["A", 2]);
  assert.equal((await admin("POST", "/api/import", "nope")).status, 400);
  await save(admin, (s) => S.removeProject(s, "p"));
  assert.equal((await admin("POST", "/api/import", gzipSync(backup))).data.added.projects, 1);
  assert.equal((await admin("POST", "/api/import", gzipSync(backup).subarray(0, 50))).status, 400);
});

test("comments and changes carry the name of whoever is signed in, not a name the browser sends", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  await save(admin, withSite);
  await save(ben, (s) => S.saveTask(s, { ...s.tasks[0], status: "doing", log: [{ at: "2020-01-01", by: "Ana", comment: "From Ben" }] }));
  const { log } = (await ben("GET", "/api/state")).data.tasks[0];
  assert.deepEqual(log.map((e) => [e.by, e.comment || e.field, e.mine]), [
    ["Ana", "created", undefined], ["Ana", "Hi", false], ["Ben", "status", undefined], ["Ben", "From Ben", true],
  ]);
});

test("people remove their own comments, and admins any", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  await save(admin, withSite);
  const edit = (s) => S.saveTask(s, { ...s.tasks[0], notes: "x", comment: "Mine" });
  const { data } = await save(ben, edit);
  const [anas, bens] = data.tasks[0].log.filter((e) => e.comment).map((e) => e.id);
  const touch = (s) => S.saveTask(s, { ...s.tasks[0], notes: s.tasks[0].notes + "." });
  assert.equal((await save(ben, touch, { removeComments: [anas] })).status, 403);
  assert.equal((await save(ben, touch, { removeComments: [bens] })).status, 200);
  const left = await save(admin, touch, { removeComments: [anas] });
  assert.equal(left.data.tasks[0].log.filter((e) => e.comment).length, 0);
});

test("a backup keeps the names in its history", async (t) => {
  const first = await start(t);
  await save(first.admin, withSite);
  const backup = JSON.stringify((await first.admin("GET", "/api/state")).data).replaceAll('"Ana"', '"Cora"');
  const second = await start(t);
  const res = await second.admin("POST", "/api/import", backup);
  assert.deepEqual(res.data.tasks[0].log.map((e) => e.by), ["Cora", "Cora"]);
});

test("files: added, read back, listed, and removed by the right people", async (t) => {
  const { admin, join, client } = await start(t);
  const ben = await join("Ben");
  await save(admin, withSite);
  const bytes = new Uint8Array([0, 255, 1, 2]);
  assert.equal((await admin("POST", `/api/tasks/a/files?name=${encodeURIComponent("../año (1).PNG")}`, bytes)).status, 200);
  const [file] = (await ben("GET", "/api/state")).data.tasks[0].files;
  assert.deepEqual(file, { id: 1, name: "año (1).PNG", size: 4, by: "Ana", mine: false });
  const res = await ben("GET", "/api/files/1");
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("content-length"), "4");
  assert.equal((await client()("GET", "/api/files/1")).status, 401);
  assert.equal((await ben("DELETE", "/api/files/1")).status, 403);
  assert.equal((await admin("DELETE", "/api/files/1")).status, 200);
  assert.equal((await ben("GET", "/api/files/1")).status, 404);
  const { log } = (await ben("GET", "/api/state")).data.tasks[0];
  assert.deepEqual(log.slice(-2).map((e) => [e.field, e.from, e.to]), [["file", "", "año (1).PNG"], ["file", "año (1).PNG", ""]]);
});

test("an uploaded web page downloads and does not open", async (t) => {
  const { admin } = await start(t);
  await save(admin, withSite);
  await admin("POST", "/api/tasks/a/files?name=x.html", "<script>alert(1)</script>");
  const { headers } = await admin("GET", "/api/files/1");
  assert.equal(headers.get("content-type"), "application/octet-stream");
  assert.match(headers.get("content-disposition"), /^attachment/);
});

test("a large file comes in parts, from one person, and up to 10 MB", async (t) => {
  const { admin, join, look, nextDay } = await start(t);
  const ben = await join("Ben");
  await save(admin, withSite);
  const MB = 1024 * 1024;
  const whole = Buffer.from(Uint8Array.from({ length: 9.5 * MB }, (_, i) => (i * 7) % 251));
  assert.equal((await admin("POST", "/api/tasks/a/files?name=big", whole)).status, 413);
  const { id } = (await admin("POST", "/api/uploads", whole.subarray(0, 4 * MB))).data;
  assert.equal((await ben("POST", `/api/uploads/${id}`, "x")).status, 404);
  assert.equal((await ben("POST", `/api/tasks/a/files?name=x&upload=${id}`, "x")).status, 404);
  assert.equal((await admin("POST", `/api/uploads/${id}`, whole.subarray(4 * MB, 8 * MB))).data.size, 8 * MB);
  assert.equal((await admin("POST", `/api/uploads/${id}`, whole.subarray(0, 3 * MB))).status, 413);
  await nextDay(); /* Leaves an upload alone while it is going on */
  assert.equal((await admin("POST", `/api/tasks/a/files?name=big.bin&upload=${id}`, whole.subarray(8 * MB))).status, 200);
  const [file] = (await ben("GET", "/api/state")).data.tasks[0].files;
  assert.deepEqual([file.id, file.size], [id, whole.length]);
  assert.ok((await ben("GET", `/api/files/${id}`, undefined, { raw: true })).data.equals(whole));
  assert.equal((await admin("POST", `/api/uploads/${id}`, "more")).status, 404, "it is finished");

  await admin("POST", "/api/uploads", "never finished");
  await look("update uploads set at = '2020-01-01'");
  await nextDay();
  assert.deepEqual((await look("select distinct file_id as id from pieces")).map((p) => p.id), [id]);
});

test("Undo keeps a deleted task's files", async (t) => {
  const { admin } = await start(t);
  await save(admin, withSite);
  await admin("POST", "/api/tasks/a/files?name=ok.txt", "hello");
  const gone = await save(admin, (s) => S.removeTask(s, "a"));
  assert.equal((await admin("GET", "/api/files/1")).status, 404);
  assert.equal((await admin("POST", "/api/tasks/a/files?name=late", "x")).status, 404);
  const back = await save(admin, (s) => S.revert(s, gone.before, gone.next));
  assert.equal(back.data.tasks[0].files.length, 1);
});

test("recovering an admin: new password, signed out, and no wait left from wrong tries", async (t) => {
  const { admin, client, db } = await start(t);
  const out = client();
  const login = (password) => out("POST", "/api/login", { email: "ana@a.test", password });
  for (let i = 0; i < 11; i++) await login("wrong");
  assert.equal((await login("password1")).status, 429);
  const { email, password } = await db.recover();
  assert.equal(email, "ana@a.test");
  assert.equal((await admin("GET", "/api/state")).status, 401);
  assert.equal((await login("password1")).status, 401);
  assert.equal((await login(password)).status, 200);
  assert.equal((await out("GET", "/api/state")).data.me.mustChange, true);
});

test("recovering asks which account when that is not clear, and can restore a member's access", async (t) => {
  const { admin, join, client, db } = await start(t);
  await join("Ben");
  await assert.rejects(db.recover("no@a.test"), /ben@a\.test/);
  await admin("PATCH", "/api/people/2", { active: false });
  const { password } = await db.recover("BEN@a.test");
  assert.equal((await client()("POST", "/api/login", { email: "ben@a.test", password })).status, 200);
  await assert.rejects(db.recover(), /Say which account/);
});

test("notifications: for the right people, once each, and never for what you did yourself", async (t) => {
  const { admin, join } = await start(t);
  const [ben, cy, dee] = [await join("Ben"), await join("Cy"), await join("Dee")];
  const seen = async (call) => (await call("GET", "/api/state")).data.notices.map((n) => [n.kind, n.by, n.comment, n.seen]);
  const say = (call, comment) => save(call, (s) => S.saveTask(s, { ...s.tasks[0], comment }));
  await save(admin, (s) => S.saveTask(S.saveProject(s, { id: "p", name: "Site" }), { id: "a", projectId: "p", title: "A", owner: "ben" }));
  assert.deepEqual(await seen(ben), [["assigned", "Ana", "", false]]);
  await ben("POST", "/api/notices/seen", {});
  await say(ben, "Is this for @Cy? Asking @cy and @Ben");
  assert.deepEqual(await seen(cy), [["mention", "Ben", "Is this for @Cy? Asking @cy and @Ben", false]]);
  await say(cy, "Yes");
  assert.deepEqual(await seen(ben), [["comment", "Cy", "Yes", false], ["assigned", "Ana", "", true]]);
  assert.deepEqual([await seen(admin), await seen(dee)], [[], []]);
  /* A removed comment takes its notifications with it. */
  await save(cy, (s) => S.saveTask(s, { ...s.tasks[0], notes: "x" }), { removeComments: [(await cy("GET", "/api/state")).data.tasks[0].log.at(-1).id] });
  assert.equal((await seen(ben)).length, 1);
  /* Handed on before Cy looked: only Dee hears of it. */
  await save(admin, (s) => S.saveTask(s, { ...s.tasks[0], owner: "Cy" }));
  await save(admin, (s) => S.saveTask(s, { ...s.tasks[0], owner: "Dee" }));
  assert.equal((await seen(cy)).filter(([kind]) => kind === "assigned").length, 0);
  assert.equal((await seen(dee)).length, 1);
  await save(admin, (s) => S.removeTask(s, "a"));
  assert.deepEqual(await seen(dee), []);
});

test("importing a backup notifies no one", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  await admin("POST", "/api/import", JSON.stringify({ projects: [{ id: "p", name: "P" }], tasks: [{ id: "a", projectId: "p", title: "A", owner: "Ben" }] }));
  assert.equal((await ben("GET", "/api/state")).data.tasks.length, 1);
  assert.deepEqual((await ben("GET", "/api/state")).data.notices, []);
});

test("a limited project does not exist for anyone else, whichever way they ask", async (t) => {
  const { admin, join } = await start(t);
  const [ben, cy] = [await join("Ben"), await join("Cy")];
  const state = async (call) => (await call("GET", "/api/state")).data;
  const id = async (name) => (await state(admin)).people.find((p) => p.name === name).id;
  await save(admin, (s) => S.saveProject(withSite(s), { id: "open", name: "Open" }));
  await ben("POST", "/api/tasks/a/files?name=plan.txt", "secret plan");
  const fileId = (await state(ben)).tasks[0].files[0].id;
  const { version } = (await state(ben)).tasks[0];
  await save(admin, (s) => S.saveProject(s, { ...s.projects[0], people: [] }));
  await save(admin, (s) => S.saveProject(s, { ...s.projects[0], people: [2, 2, "x"] }));
  assert.equal(await id("Ben"), 2);
  assert.deepEqual((await state(ben)).projects.map((p) => p.people), [[2], null]);
  await save(admin, (s) => S.saveProject(s, { ...s.projects[0], people: [idOf(s, "Cy")] }));
  assert.equal((await state(cy)).tasks.length, 1);

  /* Ben is out now, though he added a file and knows every id. */
  const seen = await state(ben);
  assert.deepEqual([seen.projects.map((p) => p.id), seen.tasks, JSON.stringify(seen).includes("Site")], [["open"], [], false]);
  const row = { id: "a", projectId: "p", title: "Mine", version };
  for (const op of [
    { type: "task", row }, { type: "task", row: { ...row, projectId: "open" } }, { type: "task", row: { ...row, id: "new" } },
    { type: "delete-task", id: "a" }, { type: "project", row: { id: "p", name: "Mine", version: 4 } },
  ]) assert.equal((await ben("POST", "/api/changes", { ops: [op] })).status, 409, JSON.stringify(op));
  assert.equal((await ben("GET", `/api/files/${fileId}`)).status, 404);
  assert.equal((await ben("DELETE", `/api/files/${fileId}`)).status, 404);
  assert.equal((await ben("POST", "/api/tasks/a/files?name=x", "x")).status, 404);
  assert.equal((await cy("GET", `/api/files/${fileId}`)).data.length > 0, true);
  assert.equal((await state(admin)).tasks[0].title, "A");

  /* No word of it reaches him either. */
  await save(admin, (s) => S.saveTask(s, { ...s.tasks[0], owner: "Ben", comment: "@Ben @Cy" }));
  assert.deepEqual([(await state(ben)).notices.length, (await state(cy)).notices.length], [0, 1]);
});
const idOf = (s, name) => s.people.find((p) => p.name === name).id;

test("only admins choose who sees a project", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  await save(admin, (s) => S.saveProject(s, { id: "p", name: "P", people: [2] }));
  assert.equal((await save(ben, (s) => S.saveProject(s, { ...s.projects[0], name: "Q", people: null }))).status, 200);
  await save(ben, (s) => S.saveProject(s, { id: "own", name: "Own", people: [] }));
  assert.deepEqual((await admin("GET", "/api/state")).data.projects.map((p) => [p.name, p.people]), [["Q", [2]], ["Own", null]]);
  /* In another tracker, person 2 is someone else. */
  const { data } = await admin("GET", "/api/state");
  const { admin: elsewhere } = await start(t);
  await elsewhere("POST", "/api/import", JSON.stringify(data));
  assert.deepEqual((await elsewhere("GET", "/api/state")).data.projects.map((p) => p.people), [[], null]);
});

test("time: added, timed, limited to what each person may see, and removed", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  const task = async (call, id = "a") => (await call("GET", "/api/state")).data.tasks.find((x) => x.id === id);
  await save(admin, (s) => S.saveTask(withSite(s), { id: "b", projectId: "p", title: "B" }));
  assert.equal((await ben("POST", "/api/tasks/a/time", { minutes: 90, day: "2026-03-01", note: "Draft" })).status, 200);
  await admin("POST", "/api/tasks/a/time", { minutes: 10, day: "nonsense" });
  for (const minutes of [0, -5, 1.5, 1441, "60"]) assert.equal((await ben("POST", "/api/tasks/a/time", { minutes })).status, 400);
  assert.equal((await ben("POST", "/api/tasks/nope/time", { minutes: 5 })).status, 404);
  assert.deepEqual([(await task(admin)).time.length, (await task(ben)).time.map((e) => [e.minutes, e.day, e.note]), (await task(ben)).spent], [2, [[90, "2026-03-01", "Draft"]], 100]);
  const anas = (await task(admin)).time.find((e) => e.by === "Ana");
  assert.equal((await ben("DELETE", `/api/time/${anas.id}`)).status, 403);

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await ben("POST", "/api/timer", { taskId: "a" });
  t.mock.timers.tick(25 * 60e3);
  const next = (await ben("POST", "/api/timer", { taskId: "b", day: "2026-03-02" })).data;
  assert.deepEqual([next.stopped, next.timer.taskId], [{ taskId: "a", minutes: 25, tooLong: false }, "b"]);
  t.mock.timers.tick(20e3);
  assert.deepEqual((await ben("POST", "/api/timer", {})).data.stopped.minutes, 0, "a wrong click");
  assert.equal((await task(ben, "b")).time.length, 0);
  await ben("POST", "/api/timer", { taskId: "b" });
  t.mock.timers.tick(3 * 864e5);
  const long = (await ben("POST", "/api/timer", {})).data;
  assert.deepEqual([long.stopped.minutes, long.stopped.tooLong, long.timer], [1440, true, null]);
  assert.equal((await ben("POST", "/api/timer", {})).data.stopped, undefined);

  await admin("DELETE", `/api/time/${(await task(admin)).time.find((e) => e.minutes === 90).id}`);
  assert.equal((await task(ben)).spent, 35);
  /* Saving the task leaves its time alone, and the estimate is in the history. */
  await save(ben, (s) => S.saveTask(s, { ...s.tasks[0], estimate: 120 }));
  assert.deepEqual([(await task(ben)).spent, (await task(ben)).estimate, (await task(ben)).log.at(-1).to], [35, 120, "2h"]);
  await save(admin, (s) => S.saveProject(s, { ...s.projects[0], people: [] }));
  assert.equal((await ben("POST", "/api/tasks/a/time", { minutes: 5 })).status, 404);
  assert.equal((await ben("POST", "/api/timer", { taskId: "a" })).status, 404);
});

test("text is packed for browsers that can unpack it, and plain for the rest", async (t) => {
  const { admin, client } = await start(t);
  const out = client();
  const packed = await out("GET", "/app.js", undefined, { "accept-encoding": "gzip" });
  const plain = await out("GET", "/app.js", undefined, { "accept-encoding": "identity" });
  assert.deepEqual([packed.headers.get("content-encoding"), plain.headers.get("content-encoding")], ["gzip", null]);
  assert.equal(packed.data, plain.data);
  assert.equal((await out("HEAD", "/app.js")).data, "");
  await admin("POST", "/api/import", JSON.stringify(S.example("2026-03-01")));
  const state = await admin("GET", "/api/state", undefined, { "accept-encoding": "gzip" });
  assert.deepEqual([state.headers.get("content-encoding"), state.data.projects.length], ["gzip", 3]);
});

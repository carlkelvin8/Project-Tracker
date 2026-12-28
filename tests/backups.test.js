const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { DatabaseSync } = require("node:sqlite");
const S = require("../public/store.js");
const { expired, unpack, pack } = require("../backups.js");
const { restore } = require("../commands.js");
const { start, save, withSite } = require("./help/tracker.js");

let last = 0;
const backup = (at, kind = "auto") => ({ id: (last += 1), at: new Date(at).toISOString(), kind });
function tempFolder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tracker-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
const state = async (call) => (await call("GET", "/api/state")).data;
const backUp = async (admin) => (await admin("POST", "/api/backups")).data.backups[0];

test("a year of daily backups thins out to days, weeks and months", () => {
  let kept = [];
  for (let day = 0; day < 365; day++) {
    kept.push(backup(Date.UTC(2026, 0, 1 + day, 3)));
    const drop = new Set(expired(kept));
    kept = kept.filter((b) => !drop.has(b.id));
  }
  const days = kept.map((b) => b.at.slice(0, 10));
  assert.deepEqual(days.slice(-7), ["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  assert.ok(days[0] <= "2026-07-31", `goes back months: ${days[0]}`);
  assert.ok(days.length <= 17 && days.length >= 12, String(days.length));
});

test("old backups are not thrown away just because the tracker was paused", () => {
  assert.deepEqual(expired([backup("2020-01-01T00:00:00Z"), backup("2026-01-01T00:00:00Z")]), []);
});

test("only the last ten made by hand are kept, and they do not crowd out the daily ones", () => {
  const manual = Array.from({ length: 12 }, (_, i) => backup(Date.UTC(2026, 0, 2, i), "manual"));
  assert.deepEqual(expired([backup("2026-01-01T00:00:00Z"), ...manual]), manual.slice(0, 2).map((b) => b.id));
});

test("the daily job makes one when it is due, however often it is called", async (t) => {
  const { admin, db, look } = await start(t);
  assert.deepEqual([await db.daily(), await db.daily()], [true, false]);
  await look("update meta set backup_tried = ''");
  assert.equal(await db.daily(), false);
  await look("update backups set at = '2020-01-01T00:00:00.000Z'");
  assert.equal(await db.daily(), true);
  assert.deepEqual((await admin("GET", "/api/backups")).data.backups.map((b) => b.kind), ["auto", "auto"]);
});

test("the daily job clears out what was deleted a month ago, but not a file that a backup still has", async (t) => {
  const { admin, db, look } = await start(t);
  await save(admin, withSite);
  for (const name of ["in-backup.txt", "gone.txt"]) {
    await admin("POST", `/api/tasks/a/files?name=${name}`, name);
    if (name === "in-backup.txt") await backUp(admin);
  }
  await save(admin, (s) => S.removeProject(s, "p"));
  await db.daily();
  assert.equal((await look("select * from tasks")).length, 1, "Undo still works");
  await look("update tasks set deleted_at = '2020-01-01'");
  await look("update projects set deleted_at = '2020-01-01'");
  await look("delete from backups where kind = 'auto'");
  await db.daily();
  assert.deepEqual([(await look("select * from tasks")).length, (await look("select * from projects")).length], [0, 0]);
  assert.deepEqual((await look("select convert_from(data, 'UTF8') as words from pieces")).map((p) => p.words), ["in-backup.txt"]);
});

test("restoring brings back work, files and comments, and can itself be taken back", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  await save(admin, withSite);
  await admin("POST", "/api/tasks/a/files?name=x.txt", "hello");
  const made = await backUp(admin);
  assert.deepEqual([made.kind, made.projects, made.tasks], ["manual", 1, 1]);

  const stale = await state(ben);
  await admin("DELETE", "/api/files/1");
  await save(admin, (s) => S.removeProject(s, "p"));
  await save(admin, (s) => S.saveProject(s, { id: "q", name: "Newer" }));
  const { status, data } = await admin("POST", `/api/backups/${made.id}/restore`);
  assert.equal(status, 200, data.error);
  assert.deepEqual(data.projects.map((p) => p.name), ["Site"]);
  assert.equal(data.tasks[0].log[1].comment, "Hi");
  assert.equal((await ben("GET", "/api/files/1")).data, "hello");
  assert.equal((await ben("POST", "/api/changes", { ops: S.diff(stale, S.moveTask(stale, "a", "done")) })).status, 409, "a page from before cannot save over it");
  /* New rows do not get the number of one that came back. */
  await ben("POST", "/api/tasks/a/files?name=y.txt", "new");
  assert.deepEqual((await state(ben)).tasks[0].files.map((f) => f.name), ["x.txt", "y.txt"]);

  const before = (await admin("GET", "/api/backups")).data.backups.find((b) => b.kind === "before-restore");
  const back = await admin("POST", `/api/backups/${before.id}/restore`);
  assert.deepEqual(back.data.projects.map((p) => p.name), ["Newer"]);
});

test("restoring keeps time, and clears notifications, which may be about things that are gone", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  await save(admin, (s) => S.saveTask(withSite(s), { id: "b", projectId: "p", title: "B", owner: "Ben", comment: "@Ben hi" }));
  await ben("POST", "/api/tasks/b/time", { minutes: 5 });
  assert.equal((await state(ben)).notices.length, 2);
  const { id } = await backUp(admin);
  assert.equal((await admin("POST", `/api/backups/${id}/restore`)).status, 200);
  const after = await state(ben);
  assert.deepEqual([after.tasks.length, after.notices.length, after.tasks[1].spent], [2, 0, 5]);
});

test("restoring does not give back access that was removed", async (t) => {
  const { admin, join } = await start(t);
  const ben = await join("Ben");
  const { id } = await backUp(admin);
  await admin("PATCH", "/api/people/2", { active: false });
  assert.equal((await admin("POST", `/api/backups/${id}/restore`)).status, 200);
  assert.equal((await ben("GET", "/api/state")).status, 401);
});

test("backups are for admins", async (t) => {
  const { admin, join, client } = await start(t);
  const ben = await join("Ben");
  const { id } = await backUp(admin);
  for (const [method, rest] of [["GET", ""], ["POST", ""], ["GET", `/${id}`], ["POST", `/${id}/restore`]]) {
    assert.equal((await ben(method, `/api/backups${rest}`)).status, 403);
    assert.equal((await client()(method, `/api/backups${rest}`)).status, 401);
  }
  assert.equal((await admin("GET", "/api/backups/999")).status, 404);
  assert.equal((await admin("POST", "/api/backups/999/restore")).status, 404);
});

test("a restore that fails halfway changes nothing", async (t) => {
  const { admin, look } = await start(t);
  await save(admin, withSite);
  const { id } = await backUp(admin);
  const [{ data }] = await look("select encode(data, 'base64') as data from backups");
  const broken = unpack(Buffer.from(data, "base64"));
  broken.tables.times = [{ id: 1, task_id: "nowhere", user_id: 1, day: "2026-01-01", minutes: 1, note: "" }];
  await look("update backups set data = $1", [pack(broken)]);
  t.mock.method(console, "error", () => {});
  assert.equal((await admin("POST", `/api/backups/${id}/restore`)).status, 500);
  assert.equal((await state(admin)).tasks.length, 1);
  assert.equal((await admin("GET", "/api/backups")).data.backups.length, 1);
});

test("admins are told when a backup fails or none was made, until there is a good one", async (t) => {
  const { admin, join, db, look } = await start(t);
  const ben = await join("Ben");
  const problem = async () => (await state(admin)).backupProblem;
  assert.equal(await problem(), "");
  await look("alter table backups rename to away");
  t.mock.method(console, "error", () => {});
  await assert.rejects(db.daily());
  await look("alter table away rename to backups");
  await look("alter table backups add constraint no check (kind <> 'auto')");
  await look("update meta set backup_tried = ''");
  assert.equal(await db.daily(), false);
  assert.match(await problem(), /did not work.*constraint/);
  assert.equal((await state(ben)).backupProblem, undefined);
  await look("alter table backups drop constraint no");
  await backUp(admin);
  assert.equal(await problem(), "");
  await look("update meta set created = '2020-01-01T00:00:00.000Z'");
  assert.match(await problem(), /cron job/);
});

/* Saves a download the way a browser does. */
async function saved(t, admin, name = "a.backup") {
  const { id } = await backUp(admin);
  const file = path.join(tempFolder(t), name);
  fs.writeFileSync(file, (await admin("GET", `/api/backups/${id}`, undefined, { raw: true })).data);
  return file;
}

test("a downloaded backup puts everything in another tracker, accounts and files too", async (t) => {
  const first = await start(t);
  const ben = await first.join("Ben");
  await save(first.admin, withSite);
  const big = Buffer.alloc(2.5 * 1024 * 1024, "0123456789");
  await ben("POST", "/api/tasks/a/files?name=big.txt", big);
  await ben("POST", "/api/tasks/a/time", { minutes: 5 });
  const file = await saved(t, first.admin);

  /* One that is in use: its work is not lost, and its own file 1 stays its own. */
  const second = await start(t);
  await save(second.admin, withSite);
  await second.admin("POST", "/api/tasks/a/files?name=own.txt", "own");
  assert.deepEqual(await restore(second.db, file), { projects: 1, tasks: 1, people: 2 });
  assert.equal((await second.admin("GET", "/api/state")).status, 401, "everyone signs in again");
  const call = second.client();
  assert.equal((await call("POST", "/api/login", { email: "ben@a.test", password: "password2" })).status, 200);
  const [task] = (await state(call)).tasks;
  assert.deepEqual([task.log.at(-1).to, task.spent, task.files.length], ["big.txt", 5, 1]);
  assert.equal((await call("GET", `/api/files/${task.files[0].id}`)).data, big.toString());
  await call("POST", "/api/tasks/a/files?name=next.txt", "next");
  assert.equal((await state(call)).tasks[0].files.length, 2);

  const boss = second.client();
  await boss("POST", "/api/login", { email: "ana@a.test", password: "password1" });
  const [before] = (await boss("GET", "/api/backups")).data.backups;
  assert.equal(before.kind, "before-restore");
  const kept = (await boss("GET", `/api/backups/${before.id}`, undefined, { raw: true })).data;
  assert.match(zlib.gunzipSync(kept).toString(), new RegExp(Buffer.from("own").toString("base64")));
});

test("a download that was cut off is refused, and changes nothing", async (t) => {
  const { admin, db } = await start(t);
  await save(admin, withSite);
  await admin("POST", "/api/tasks/a/files?name=x.txt", "hello");
  const file = await saved(t, admin);
  const whole = fs.readFileSync(file);
  const without = zlib.gzipSync(`${zlib.gunzipSync(whole).toString().split("\n")[0]}\n`); /* Ends neatly, before the file */
  for (const [data, words] of [[without, /not whole: "x.txt"/], [whole.subarray(0, 100), /not a whole backup/], [Buffer.from("hello"), /not a whole backup/]]) {
    fs.writeFileSync(file, data);
    await assert.rejects(restore(db, file), words);
  }
  assert.equal((await state(admin)).tasks.length, 1);
  await assert.rejects(restore(db, "/nowhere"), /no file/);
});

test("everything from the SQLite version comes along, also from its first versions", async (t) => {
  const file = path.join(tempFolder(t), "tracker.db");
  const old = new DatabaseSync(file);
  old.exec(`
    create table users (id integer primary key, email text, name text, role text, password text, must_change integer, active integer);
    create table projects (id text primary key, name text, client text, about text, phase text, due text, version integer, deleted_at text);
    create table tasks (id text primary key, project_id text, title text, notes text, owner text, status text, priority text, due text,
      repeat text, anchor integer, links text, checklist text, pos real, version integer, deleted_at text);
    create table log (id integer primary key, task_id text, at text, user_id integer, by_name text, comment text, field text, old text, new text);
    create table files (id integer primary key, task_id text, name text, size integer, at text, user_id integer, data blob);
  `);
  const { admin, db, client, look } = await start(t);
  const [{ password }] = await look("select password from users");
  old.prepare("insert into users values (1, 'ana@a.test', 'Ana', 'admin', ?, 0, 1)").run(password);
  old.exec("insert into users values (2, 'cy@a.test', 'Cy', 'member', 'x', 1, 0)");
  old.exec("insert into projects values ('z', 'First', '', '', 'active', '', 3, null), ('a', 'Second', '', '', 'active', '', 1, null), ('gone', 'Gone', '', '', 'active', '', 1, '2026-01-01')");
  old.exec(`insert into tasks values ('t', 'z', 'Año', '', 'Ana', 'todo', 'high', '2026-02-03', 'weekly', 0, '[]', '[{"text":"x","done":true}]', 1.5, 2, null)`);
  old.exec("insert into log values (4, 't', '2026-01-01T00:00:00.000Z', 1, '', 'Hello', '', '', '')");
  const data = Buffer.alloc(1.5 * 1024 * 1024, 7);
  old.prepare("insert into files values (9, 't', 'plan.pdf', ?, '2026-01-01', 1, ?)").run(data.length, data);
  old.close();

  assert.deepEqual(await restore(db, file), { projects: 2, tasks: 1, people: 2 });
  assert.equal((await admin("GET", "/api/state")).status, 401);
  const call = client();
  await call("POST", "/api/login", { email: "ana@a.test", password: "password1" });
  const now = await state(call);
  assert.deepEqual(now.projects.map((p) => [p.name, p.people]), [["First", null], ["Second", null]]);
  const [task] = now.tasks;
  assert.deepEqual([task.title, task.start, task.estimate, task.checklist, task.log[0].comment, task.files[0].size], ["Año", "", 0, [{ text: "x", done: true }], "Hello", data.length]);
  assert.deepEqual((await call("GET", `/api/files/${task.files[0].id}`, undefined, { raw: true })).data, data);
  assert.deepEqual(now.people.map((p) => p.active), [true, false]);
  assert.equal((await save(call, (s) => S.saveTask(s, { ...s.tasks[0], title: "Edited", comment: "Works" }))).status, 200);
});

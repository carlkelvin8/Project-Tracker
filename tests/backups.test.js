const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const S = require("../public/store.js");
const { open } = require("../db.js");
const { expired, nameFor, readName, replaceDatabase } = require("../backups.js");
const { start, tempFolder, save, withSite } = require("./help/tracker.js");

function folder(t) {
  const dir = tempFolder(t);
  return { file: path.join(dir, "tracker.db"), backupDir: path.join(dir, "backups") };
}
const backup = (iso, kind = "auto") => readName(nameFor(new Date(iso), kind));

test("a year of daily backups thins out to days, weeks and months", () => {
  let kept = [];
  for (let day = 0; day < 365; day++) {
    kept.push(backup(Date.UTC(2026, 0, 1 + day, 3)));
    const drop = new Set(expired(kept));
    kept = kept.filter((b) => !drop.has(b.name));
  }
  const days = kept.map((b) => b.at.slice(0, 10));
  assert.deepEqual(days.slice(-7), ["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"]);
  assert.ok(days[0] <= "2026-07-31", `goes back months: ${days[0]}`);
  assert.ok(days.length <= 17 && days.length >= 12, String(days.length));
});

test("old backups are not thrown away just because the server was off", () => {
  assert.deepEqual(expired([backup("2020-01-01T00:00:00Z"), backup("2026-01-01T00:00:00Z")]), []);
});

test("only the last ten made by hand are kept, and they do not crowd out the daily ones", () => {
  const manual = Array.from({ length: 12 }, (_, i) => backup(Date.UTC(2026, 0, 2, i), "manual"));
  assert.deepEqual(expired([backup("2026-01-01T00:00:00Z"), ...manual]), manual.slice(0, 2).map((b) => b.name));
});

test("the schedule makes one when it is due, and not again the same day", async (t) => {
  const { backups } = await start(t, folder(t));
  await backups.makeIfDue();
  await backups.makeIfDue();
  assert.deepEqual(backups.list().map((b) => b.kind), ["auto"]);
});

test("restoring brings back work, files and comments, and can itself be taken back", async (t) => {
  const { admin, join, backups } = await start(t, folder(t));
  const ben = await join("Ben");
  await save(admin, withSite);
  await admin("POST", "/api/tasks/a/files?name=x.txt", "hello");
  const { data: made } = await admin("POST", "/api/backups");
  const { name } = made.backups[0];
  assert.deepEqual((await admin("GET", `/api/backups/${name}/summary`)).data, { projects: 1, tasks: 1 });

  const stale = (await ben("GET", "/api/state")).data;
  await save(admin, (s) => S.removeProject(s, "p"));
  await save(admin, (s) => S.saveProject(s, { id: "q", name: "Newer" }));
  const { status, data } = await admin("POST", `/api/backups/${name}/restore`);
  assert.equal(status, 200, data.error);
  assert.deepEqual(data.projects.map((p) => p.name), ["Site"]);
  assert.equal(data.tasks[0].log[1].comment, "Hi");
  assert.equal((await ben("GET", "/api/files/1")).data, "hello");
  assert.equal((await ben("POST", "/api/changes", { ops: S.diff(stale, S.moveTask(stale, "a", "done")) })).status, 409, "a page from before cannot save over it");

  const before = backups.list().find((b) => b.kind === "before-restore");
  const back = await admin("POST", `/api/backups/${before.name}/restore`);
  assert.deepEqual(back.data.projects.map((p) => p.name), ["Newer"]);
});

test("restoring keeps time, and clears notifications, which may be about things that are gone", async (t) => {
  const { admin, join } = await start(t, folder(t));
  const ben = await join("Ben");
  await save(admin, (s) => S.saveTask(withSite(s), { id: "b", projectId: "p", title: "B", owner: "Ben", comment: "@Ben hi" }));
  await ben("POST", "/api/tasks/b/time", { minutes: 5 });
  assert.equal((await ben("GET", "/api/state")).data.notices.length, 2);
  const { data } = await admin("POST", "/api/backups");
  assert.equal((await admin("POST", `/api/backups/${data.backups[0].name}/restore`)).status, 200);
  const after = (await ben("GET", "/api/state")).data;
  assert.deepEqual([after.tasks.length, after.notices.length, after.tasks[1].spent], [2, 0, 5]);
});

test("restoring does not give back access that was removed", async (t) => {
  const { admin, join } = await start(t, folder(t));
  const ben = await join("Ben");
  const { data } = await admin("POST", "/api/backups");
  await admin("PATCH", "/api/people/2", { active: false });
  assert.equal((await admin("POST", `/api/backups/${data.backups[0].name}/restore`)).status, 200);
  assert.equal((await ben("GET", "/api/state")).status, 401);
});

test("backups are for admins, and only backups can be fetched", async (t) => {
  const places = folder(t);
  const { admin, join, client } = await start(t, places);
  const ben = await join("Ben");
  const { name } = (await admin("POST", "/api/backups")).data.backups[0];
  for (const [method, path] of [["GET", ""], ["POST", ""], ["GET", `/${name}`], ["GET", `/${name}/summary`], ["POST", `/${name}/restore`]]) {
    assert.equal((await ben(method, `/api/backups${path}`)).status, 403);
    assert.equal((await client()(method, `/api/backups${path}`)).status, 401);
  }
  assert.equal((await admin("GET", "/api/backups/..%2ftracker.db")).status, 404);
  assert.equal((await admin("GET", "/api/backups/tracker.db")).status, 404);
  assert.match((await admin("GET", `/api/backups/${name}`)).data, /^SQLite format 3/);
});

test("a damaged backup is refused and changes nothing", async (t) => {
  const places = folder(t);
  const { admin } = await start(t, places);
  await save(admin, withSite);
  const { name } = (await admin("POST", "/api/backups")).data.backups[0];
  fs.writeFileSync(path.join(places.backupDir, name), "not a database");
  assert.equal((await admin("POST", `/api/backups/${name}/restore`)).status, 500);
  assert.equal((await admin("GET", "/api/state")).data.tasks.length, 1);
  assert.deepEqual(fs.readdirSync(places.backupDir).filter((f) => f.includes("partial")), []);
});

test("a failed backup is reported to admins, and cleared by the next good one", async (t) => {
  const places = folder(t);
  const { admin, join, backups } = await start(t, places);
  const ben = await join("Ben");
  fs.rmSync(places.backupDir, { recursive: true });
  t.mock.method(console, "error", () => {});
  await backups.makeIfDue();
  assert.ok((await admin("GET", "/api/state")).data.backupProblem);
  assert.equal((await ben("GET", "/api/state")).data.backupProblem, undefined);
  fs.mkdirSync(places.backupDir);
  await backups.makeIfDue();
  assert.equal((await admin("GET", "/api/state")).data.backupProblem, "");
});

test("the restore command refuses while the tracker runs, then replaces everything", async (t) => {
  const places = folder(t);
  const { admin, server } = await start(t, places);
  await save(admin, withSite);
  const full = path.join(places.backupDir, (await admin("POST", "/api/backups")).data.backups[0].name);
  await save(admin, (s) => S.removeProject(s, "p"));
  assert.throws(() => replaceDatabase(places.file, full), /still running/);
  await new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  });
  const run = spawnSync(process.execPath, ["start.js", "restore", full], {
    cwd: path.join(__dirname, ".."), env: { ...process.env, DB_FILE: places.file }, encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /1 projects and 1 tasks/);
  assert.ok(fs.readdirSync(path.dirname(places.file)).some((f) => f.includes(".replaced-")));
  /* A broken database must not stop the rescue. */
  fs.writeFileSync(places.file, "garbage");
  assert.equal(replaceDatabase(places.file, full).tasks, 1);
});

test("a database from an earlier version still opens", (t) => {
  const { file } = folder(t);
  open(file).close();
  const old = new DatabaseSync(file);
  old.exec("insert into users (id, email, name, role, password) values (1, 'a@a.test', 'A', 'member', 'x'); alter table projects drop column people; alter table tasks drop column start; alter table tasks drop column estimate; insert into projects (id, name, client, about, phase, due, version) values ('p', 'P', '', '', 'active', '', 1)");
  old.close();
  const db = open(file);
  assert.equal(db.state({ id: 1, role: "member" }).projects[0].people, null);
  db.change({ id: 1, role: "member" }, [{ type: "task", row: { id: "a", projectId: "p", title: "A", start: "2026-01-02" } }]);
  assert.equal(db.state({ id: 1, role: "member" }).tasks[0].start, "2026-01-02");
  db.close();
});

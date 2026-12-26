const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../store.js");
const { createApp } = require("../server.js");

async function start(t) {
  const { server } = createApp({ file: ":memory:", setupCode: "code" });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie = "";
    return async (method, path, data, headers = {}) => {
      const raw = data === undefined || typeof data === "string" || data instanceof Uint8Array;
      const res = await fetch(base + path, { method, body: raw ? data : JSON.stringify(data), headers: { cookie, ...headers } });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      const type = res.headers.get("content-type") || "";
      return { status: res.status, headers: res.headers, data: type.includes("json") ? await res.json() : await res.text() };
    };
  };
  const admin = client();
  const made = await admin("POST", "/api/setup", { code: "code", name: "Ana", email: "ana@a.test", password: "password1" });
  assert.equal(made.status, 200);
  /* Adds a member who has already chosen their own password. */
  const join = async (name) => {
    const email = `${name.toLowerCase()}@a.test`;
    const { data } = await admin("POST", "/api/people", { name, email, role: "member" });
    const call = client();
    await call("POST", "/api/login", { email, password: data.password });
    assert.equal((await call("POST", "/api/password", { current: data.password, next: "password2" })).status, 200);
    return call;
  };
  return { client, admin, join };
}
/* Does what the page does: change the state it has, and send the difference. */
async function save(call, change, extra = {}) {
  const { data } = await call("GET", "/api/state");
  const next = change(data);
  const ops = S.diff(data, next).map((op) => (op.type === "task" ? { ...op, ...extra } : op));
  return { before: data, next, ...(await call("POST", "/api/changes", { ops })) };
}
const withSite = (s) => S.saveTask(S.saveProject(s, { id: "p", name: "Site" }), { id: "a", projectId: "p", title: "A", comment: "Hi" });

test("setup needs the code, and works once", async (t) => {
  const { client } = await start(t);
  const other = client();
  const person = { name: "Eve", email: "e@a.test", password: "password1" };
  assert.equal((await other("POST", "/api/setup", { ...person, code: "wrong" })).status, 403);
  assert.equal((await other("POST", "/api/setup", { ...person, code: "code" })).status, 403);
});

test("nothing is readable without signing in, and server files are never served", async (t) => {
  const { client } = await start(t);
  const out = client();
  for (const [method, path] of [["GET", "/api/state"], ["GET", "/api/events"], ["POST", "/api/changes"], ["POST", "/api/import"], ["POST", "/api/people"]]) {
    assert.equal((await out(method, path, method === "POST" ? {} : undefined)).status, 401, path);
  }
  for (const path of ["/db.js", "/server.js", "/data/tracker.db", "/assets/..%2fdb.js", "/package.json"]) {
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
  const openPage = ben("GET", "/api/events"); /* Ends when the server closes it */
  await new Promise((done) => setTimeout(done, 50));
  assert.equal((await admin("PATCH", "/api/people/2", { active: false })).status, 200);
  assert.equal((await openPage).status, 200);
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

test("files over the limit are refused, and Undo keeps a deleted task's files", async (t) => {
  const { admin } = await start(t);
  await save(admin, withSite);
  assert.equal((await admin("POST", "/api/tasks/a/files?name=big", new Uint8Array(10 * 1024 * 1024 + 1))).status, 413);
  await admin("POST", "/api/tasks/a/files?name=ok.txt", "hello");
  const gone = await save(admin, (s) => S.removeTask(s, "a"));
  assert.equal((await admin("GET", "/api/files/1")).status, 404);
  assert.equal((await admin("POST", "/api/tasks/a/files?name=late", "x")).status, 404);
  const back = await save(admin, (s) => S.revert(s, gone.before, gone.next));
  assert.equal(back.data.tasks[0].files.length, 1);
});

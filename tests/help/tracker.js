/* A running tracker for a test, and ways to use it as different people. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const S = require("../../public/store.js");
const { createApp } = require("../../server.js");

/* Runs the clean-up last in, first out. t.after() goes the other way, and Windows will not delete
   a folder while the server still has the database in it open. */
const cleanups = new WeakMap();
function cleanUp(t, work) {
  if (!cleanups.has(t)) {
    cleanups.set(t, []);
    t.after(async () => {
      for (const next of cleanups.get(t).reverse()) await next();
    });
  }
  cleanups.get(t).push(work);
}
function tempFolder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tracker-"));
  cleanUp(t, () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

async function start(t, options = {}) {
  const { server, backups, db } = createApp({ file: ":memory:", setupCode: "code", ...options });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  cleanUp(t, () => new Promise((done) => {
    server.close(done); /* Also fine when a test has closed it already */
    server.closeAllConnections();
  }));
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
  return { client, admin, join, backups, server, db };
}
/* Does what the page does: change the state it has, and send the difference. */
async function save(call, change, extra = {}) {
  const { data } = await call("GET", "/api/state");
  const next = change(data);
  const ops = S.diff(data, next).map((op) => (op.type === "task" ? { ...op, ...extra } : op));
  return { before: data, next, ...(await call("POST", "/api/changes", { ops })) };
}
const withSite = (s) => S.saveTask(S.saveProject(s, { id: "p", name: "Site" }), { id: "a", projectId: "p", title: "A", comment: "Hi" });

module.exports = { start, tempFolder, save, withSite };

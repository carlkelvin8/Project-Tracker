/* A running tracker for a test, and ways to use it as different people. */
const assert = require("node:assert/strict");
const http = require("node:http");
const S = require("../../public/store.js");
const { createApp } = require("../../server.js");
const { freshDatabase } = require("./database.js");

async function start(t) {
  const { db, drop, look, nextDay } = freshDatabase();
  const server = http.createServer(createApp({ db, setupCode: "code" }).handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(async () => {
    await new Promise((done) => {
      server.close(done);
      server.closeAllConnections();
    });
    await drop();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie = "";
    return async (method, path, data, { raw: asBytes, ...headers } = {}) => {
      const raw = data === undefined || typeof data === "string" || data instanceof Uint8Array;
      const res = await fetch(base + path, { method, body: raw ? data : JSON.stringify(data), headers: { cookie, ...headers } });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      const type = res.headers.get("content-type") || "";
      if (asBytes) return { status: res.status, headers: res.headers, data: Buffer.from(await res.arrayBuffer()) };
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
  return { client, admin, join, db, look, nextDay };
}
/* Does what the page does: change the state it has, and send the difference. */
async function save(call, change, extra = {}) {
  const { data } = await call("GET", "/api/state");
  const next = change(data);
  const ops = S.diff(data, next).map((op) => (op.type === "task" ? { ...op, ...extra } : op));
  return { before: data, next, ...(await call("POST", "/api/changes", { ops })) };
}
const withSite = (s) => S.saveTask(S.saveProject(s, { id: "p", name: "Site" }), { id: "a", projectId: "p", title: "A", comment: "Hi" });

module.exports = { start, save, withSite };

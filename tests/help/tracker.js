/* A running tracker for a test, and ways to use it as different people. */
const assert = require("node:assert/strict");
const http = require("node:http");
const S = require("../../public/store.js");
const { createApp } = require("../../server.js");
const { freshDatabase } = require("./database.js");
const { fakeMail } = require("./mail.js");

async function start(t, { ai } = {}) {
  const { db, drop, look, nextDay, config } = freshDatabase();
  const { mail, outbox } = fakeMail();
  const { handler, sending } = createApp({ db, setupCode: "code", mail, ai });
  const server = http.createServer(handler);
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
  /* Adds a member who has already chosen their own password, with these positions. */
  const join = async (name, ...positions) => {
    const email = `${name.toLowerCase()}@a.test`;
    const { data } = await admin("POST", "/api/people", { name, email, role: "member" });
    const call = client();
    await call("POST", "/api/login", { email, password: data.password });
    assert.equal((await call("POST", "/api/password", { current: data.password, next: "password2" })).status, 200);
    if (positions.length) await give(name, ...positions);
    return call;
  };
  const idOf = async (name) => (await admin("GET", "/api/state")).data.people.find((p) => p.name === name).id;
  const give = async (name, ...positions) => assert.equal((await admin("POST", `/api/people/${await idOf(name)}/positions`, { positions })).status, 200);
  return { client, admin, join, give, idOf, db, look, nextDay, config, outbox, mail, sending, base };
}
/* Does what the page does: change the state it has, and send the difference. */
async function save(call, change, extra = {}) {
  const { data } = await call("GET", "/api/state");
  const next = change(data);
  const ops = S.diff(data, next).map((op) => (op.type === "task" ? { ...op, ...extra } : op));
  return { before: data, next, ...(await call("POST", "/api/changes", { ops })) };
}
/* Adds a record, or changes one, and gives its id. It has to work; `refused` is for when it must not. */
async function put(call, kind, row, id) {
  const res = await call(id ? "PATCH" : "POST", `/api/records/${kind}${id ? `/${id}` : ""}`, row);
  assert.equal(res.status, 200, `${kind}: ${res.data.error}`);
  return res.data.id;
}
const show = async (call, kind, id) => {
  const res = await call("GET", `/api/records/${kind}/${id}`);
  assert.equal(res.status, 200, `${kind} ${id}: ${res.data.error}`);
  return res.data;
};
const list = async (call, kind, query = "") => {
  const res = await call("GET", `/api/records/${kind}${query && `?${query}`}`);
  assert.equal(res.status, 200, `${kind}: ${res.data.error}`);
  return res.data;
};
/* Takes a step, like "approve", from the version that is there now. */
async function step(call, kind, id, name, input = {}) {
  const res = await call("POST", `/api/records/${kind}/${id}/do/${name}`, input);
  assert.equal(res.status, 200, `${kind} ${id}, ${name}: ${res.data.error}`);
  return res.data;
}
async function refused(status, words, call, method, path, data) {
  const res = await call(method, path, data);
  assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(res.data).slice(0, 200)}`);
  if (words) assert.match(res.data.error, words);
  return res.data;
}
const withSite = (s) => S.saveTask(S.saveProject(s, { id: "p", name: "Site" }), { id: "a", projectId: "p", title: "A", comment: "Hi" });

module.exports = { start, save, withSite, put, show, list, step, refused };

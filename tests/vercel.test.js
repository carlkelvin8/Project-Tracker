const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createApp } = require("../server.js");
const { freshDatabase } = require("./help/database.js");
const { start } = require("./help/tracker.js");
const config = require("../vercel.json");

async function serve(t, handler) {
  const server = http.createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("Vercel sends the page with the same protection as the server here", async (t) => {
  const { admin } = await start(t);
  const { headers } = await admin("GET", "/");
  for (const { key, value } of config.headers[0].headers) assert.equal(headers.get(key), value, key);
});

test("a wait after wrong passwords is for one visitor, not for everyone behind Vercel", async (t) => {
  const { db, drop } = freshDatabase();
  t.after(drop);
  const base = await serve(t, createApp({ db, setupCode: "code", hosted: true }).handler);
  const post = (path, data, from) => fetch(base + path, { method: "POST", body: JSON.stringify(data), headers: { "x-forwarded-for": from, "x-forwarded-proto": "https" } });
  await post("/api/setup", { code: "code", name: "Ana", email: "ana@a.test", password: "password1" }, "1.1.1.1");
  const login = async (password, from) => (await post("/api/login", { email: "ana@a.test", password }, from));
  for (let i = 0; i < 10; i++) await login("wrong", "1.1.1.1");
  assert.equal((await login("password1", "1.1.1.1")).status, 429);
  const other = await login("password1", "2.2.2.2");
  assert.equal(other.status, 200);
  assert.match(other.headers.get("set-cookie"), /; Secure/);
});

test("a tracker without a setup code cannot be claimed", async (t) => {
  const { db, drop } = freshDatabase();
  t.after(drop);
  const base = await serve(t, createApp({ db, setupCode: undefined, hosted: true }).handler);
  for (const code of [undefined, "", "undefined"]) {
    const res = await fetch(`${base}/api/setup`, { method: "POST", body: JSON.stringify({ code, name: "Eve", email: "e@a.test", password: "password1" }) });
    assert.equal(res.status, 403);
    assert.match((await res.json()).error, /SETUP_CODE/);
  }
});

test("a missing setting is said in words", async (t) => {
  const before = { ...process.env };
  t.after(() => Object.assign(process.env, before));
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  const res = await fetch(`${await serve(t, require("../api/index.js"))}/api/state`);
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /DATABASE_URL is not set.*Transaction pooler/);
});

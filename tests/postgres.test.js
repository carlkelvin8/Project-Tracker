const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { settings, connect } = require("../postgres.js");
const { open } = require("../db.js");
const { newEnough } = require("../start.js");

test("which Node versions are new enough", () => {
  assert.deepEqual(["18.20.4", "22.9.0", "22.15.1", "22.16.0", "24.0.0"].map(newEnough), [false, false, false, true, true]);
});

test("the address from Supabase works as it is pasted, with any password", () => {
  const pooler = "aws-0-ap-southeast-1.pooler.supabase.com";
  const address = (password) => `postgresql://postgres.abc:${password}@${pooler}:6543/postgres?sslmode=require`;
  for (const [typed, password] of [["simple", "simple"], ["p@ss#1/x?y:z", "p@ss#1/x?y:z"], ["50%off", "50%off"], ["a%40b", "a@b"]]) {
    const { ssl, ...rest } = settings(` ${address(typed)}\n`);
    assert.deepEqual(rest, { user: "postgres.abc", password, host: pooler, port: 6543, database: "postgres" });
    assert.match(ssl.ca, /BEGIN CERTIFICATE/);
  }
  assert.equal(settings("postgres://a:b@localhost/x").ssl, false);
  assert.equal(settings("postgres://a:b@db.example.com/x").ssl, true);
  assert.throws(() => settings(undefined), /not set/);
  assert.throws(() => settings("https://abc.supabase.co"), /Transaction pooler/);
  assert.throws(() => settings(address("[YOUR-PASSWORD]")), /\[YOUR-PASSWORD\]/);
  assert.throws(() => settings("postgresql://postgres:x@db.abc.supabase.co:5432/postgres"), /direct address/);
});

test("a database that is not there is said to be out of reach", async () => {
  const db = open(connect("postgres://a:b@127.0.0.1:1/x"));
  await assert.rejects(db.read((t) => t.isEmpty()), (error) => error.unreachable && /cannot be reached/.test(error.message));
  await db.close();
});

/* ---- What only a real Postgres shows ---- */
const address = process.env.TEST_DATABASE_URL;
const real = { skip: !address && "TEST_DATABASE_URL is not set" };
/* A database of its own, as the commands always use the same schema. */
async function ownDatabase(t) {
  const name = `tracker_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const root = connect(address);
  const query = (text) => root.transaction("select 1; commit", ({ exec }) => exec(text)); /* Not inside a transaction */
  t.after(async () => {
    await query(`drop database ${name} with (force)`);
    await root.close();
  });
  await query(`create database ${name}`);
  return address.replace(/\/[^/?]+(\?.*)?$/, `/${name}$1`);
}

test("two servers can start at once on an empty database, and take turns", real, async (t) => {
  const url = await ownDatabase(t);
  const [one, two] = [open(connect(url)), open(connect(url))];
  assert.deepEqual(await Promise.all([one, two].map((db) => db.read((t) => t.isEmpty()))), [true, true]);
  const token = await one.setup({ name: "Ana", email: "ana@a.test", password: "password1" });
  const add = (db, id) => db.write(async (t) => t.change(await t.userOf(token), [{ type: "project", row: { id, name: id } }]));
  const before = await one.read(async (t) => t.state(await t.userOf(token)));
  await Promise.all(Array.from({ length: 20 }, (_, i) => add(i % 2 ? one : two, `p${i}`)));
  const [a, b] = await Promise.all([one, two].map((db) => db.read(async (t) => t.state(await t.userOf(token)))));
  assert.equal(a.projects.length, 20);
  assert.deepEqual(a, b);
  assert.equal(Number(a.rev) - Number(before.rev), 20);

  /* Many tries at the same moment do not get past the limit. */
  const tries = await Promise.allSettled(Array.from({ length: 24 }, (_, i) => (i % 2 ? one : two).login({ email: "ana@a.test", password: "wrong" }, "here")));
  const count = (status) => tries.filter((r) => r.reason.status === status).length;
  assert.deepEqual([count(401), count(429)], [10, 14]);
  await Promise.all([one.close(), two.close()]);
});

test("connections that were cut while nobody used them do not show", real, async (t) => {
  const url = await ownDatabase(t);
  const db = open(connect(url));
  await Promise.all([1, 2, 3].map(() => db.read((t) => t.isEmpty())));
  const other = connect(url);
  await other.transaction("begin", ({ exec }) => exec("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()"));
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(() => db.read((t) => t.isEmpty()))), [true, true, true, true]);
  await Promise.all([db.close(), other.close()]);
});

test("the commands: start, recover and restore", real, async (t) => {
  const url = await ownDatabase(t);
  const command = (args, until) => new Promise((done) => {
    const run = spawn(process.execPath, ["start.js", ...args], {
      cwd: path.join(__dirname, ".."), env: { ...process.env, DATABASE_URL: url, PORT: "39517", SETUP_CODE: "" },
    });
    let words = "";
    const more = (data) => {
      words += data;
      if (until?.test(words)) done({ words, run });
    };
    run.stdout.on("data", more);
    run.stderr.on("data", more);
    run.on("close", (code) => done({ code, words }));
  });
  assert.match((await command(["recover"])).words, /no accounts yet/);
  const { words, run } = await command([], /Password\s+\S+\s*\n/);
  const [, base] = /running at (http:\S+)/.exec(words);
  const post = (path, data) => fetch(base + path, { method: "POST", body: JSON.stringify(data) });
  assert.equal((await post("api/login", { email: "test@gmail.com", password: /Password\s+(\S+)/.exec(words)[1] })).status, 200);
  /* While the tracker runs */
  const recovered = await command(["recover"]);
  assert.equal(recovered.code, 0, recovered.words);
  assert.equal((await post("api/login", { email: "test@gmail.com", password: /Password\s+(\S+)/.exec(recovered.words)[1] })).status, 200);
  const failed = await command(["restore", "nowhere.backup"]);
  assert.deepEqual([failed.code, /no file/.test(failed.words)], [1, true]);
  run.kill();
});

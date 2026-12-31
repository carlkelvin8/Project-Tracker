/* An empty database for every tracker in the tests. It is Postgres running inside this process, or a real one
   when TEST_DATABASE_URL names it; each tracker gets a schema of its own in there. */
"use strict";
const test = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { connect, READ } = require("../../postgres.js");
const { open } = require("../../db.js");

/* The same as postgres.js makes, one transaction after another. */
function inProcess() {
  const started = PGlite.create({ parsers: READ });
  let queue = started;
  const transaction = (opening, work) => {
    const turn = queue.then(async () => {
      const pg = await started;
      const opened = await pg.exec(opening);
      try {
        const result = await work({
          opened: opened.at(-1).rows, exec: (text) => pg.exec(text), query: async (text, values) => (await pg.query(text, values)).rows,
        });
        await pg.exec("commit");
        return result;
      } catch (error) {
        await pg.exec("rollback");
        throw error;
      }
    });
    queue = turn.catch(() => {});
    return turn;
  };
  return { transaction, close: async () => (await started).close() };
}

let sql;
let count = 0;
test.after(() => sql?.close());
function freshDatabase() {
  sql ??= process.env.TEST_DATABASE_URL ? connect(process.env.TEST_DATABASE_URL) : inProcess();
  const schema = `test_${process.pid}_${(count += 1)}`;
  /* A working morning in Manila, whenever the tests run */
  const config = { site: "https://tracker.test", secret: "only for tests, long enough to use", clock: () => Date.parse("2027-01-05T02:00:00Z") };
  const db = open({ ...sql, close: () => {} }, { schema, config });
  const drop = () => sql.transaction("begin", ({ exec }) => exec(`drop schema if exists ${schema} cascade`));
  /* For a test that has to look at the tables, or break them */
  const look = (text, values) => sql.transaction("begin", async ({ query, exec }) => {
    await exec(`set local search_path to ${schema}`);
    return query(text, values);
  });
  /* As if a day went by since the last daily job */
  const nextDay = async () => {
    await look("update meta set backup_tried = ''");
    await look("delete from backups where kind = 'auto'");
    return db.daily();
  };
  return { db, drop, look, nextDay, config };
}

module.exports = { freshDatabase };

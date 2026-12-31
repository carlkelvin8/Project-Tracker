/* What a backup looks like outside the database, and which ones to keep. db.js makes them and puts them back.

   A backup is one packed line of JSON: { tracker: 1, at, tables: { users: [...], projects: [...], ... } }.
   A downloaded one goes on with a packed line for each piece of each file, { file, n, data }, and then the activity log,
   { audit: [...] }. Packed parts can simply follow each other, so sending a download takes no more memory than its
   largest part. */
"use strict";
const fs = require("node:fs");
const zlib = require("node:zlib");
const readline = require("node:readline");

const KEEP = { days: 7, weeks: 4, months: 6 };
const KEEP_OTHERS = 10; /* of each kind that is not on the schedule */

const PIECE = 1024 * 1024; /* Files are kept in pieces of this size, so that none of them has to fit in memory. */
const pack = (value) => zlib.gzipSync(`${JSON.stringify(value)}\n`);
const unpack = (data) => JSON.parse(zlib.gunzipSync(data));
const packPiece = (file, n, data) => pack({ file, n, data: data.toString("base64") });
const nameFor = (at) => `tracker-${at.slice(0, 16).replaceAll(":", "-")}.backup`;

/* Which to delete. Of the scheduled ones, the newest of each of the last 7 days, 4 weeks and 6 months
   that have one stay. Counting the days that have a backup, and not calendar days, means that a tracker
   that was paused for a month does not throw away everything it has. */
function expired(backups) {
  const newestFirst = [...backups].sort((a, b) => b.at.localeCompare(a.at));
  const autos = newestFirst.filter((b) => b.kind === "auto");
  const keep = new Set();
  const buckets = {
    days: (at) => at.slice(0, 10),
    weeks: (at) => Math.floor((Date.parse(at) / 864e5 + 3) / 7), /* Monday to Sunday */
    months: (at) => at.slice(0, 7),
  };
  for (const [unit, bucket] of Object.entries(buckets)) {
    const seen = new Set();
    for (const b of autos) {
      const key = bucket(b.at);
      if (seen.has(key) || seen.size >= KEEP[unit]) continue;
      seen.add(key);
      keep.add(b.id);
    }
  }
  for (const kind of ["manual", "before-restore"]) {
    for (const b of newestFirst.filter((x) => x.kind === kind).slice(0, KEEP_OTHERS)) keep.add(b.id);
  }
  return backups.filter((b) => !keep.has(b.id)).map((b) => b.id);
}

/* ---- Reading a backup from disk: a downloaded one, or a tracker.db from when the tracker kept its data in SQLite.
   Both give { tables, pieces }, where pieces is a loop over { file, n, data }, and { audit } for the activity log. ---- */
async function readDownload(path) {
  const lines = readline.createInterface({ input: fs.createReadStream(path).pipe(zlib.createGunzip()), crlfDelay: Infinity })[Symbol.asyncIterator]();
  const { value: first = "" } = await lines.next();
  const { tracker, tables } = JSON.parse(first);
  if (tracker !== 1) throw new Error("It was made by a newer version of the tracker.");
  async function* pieces() {
    for await (const line of lines) {
      const { file, n, data, audit } = JSON.parse(line);
      yield audit ? { audit } : { file, n, data: Buffer.from(data, "base64") };
    }
  }
  return { tables, pieces: pieces() };
}
function readSqlite(path) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  const has = (table) => db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(table);
  const rows = (table, columns = "*") => (has(table) ? db.prepare(`select ${columns} from ${table} order by rowid`).all() : []);
  if (!has("users")) throw new Error("It is a database, but not one of the tracker's.");
  const tables = {
    users: rows("users").map((u) => ({ ...u, must_change: Boolean(u.must_change), active: Boolean(u.active) })),
    projects: rows("projects"), tasks: rows("tasks"), log: rows("log"),
    files: rows("files", "id, task_id, name, size, at, user_id"), times: rows("times"),
  };
  function* pieces() {
    for (const { id } of tables.files) {
      const { data } = db.prepare("select data from files where id = ?").get(id);
      for (let n = 0; n * PIECE < data.length; n++) yield { file: id, n, data: Buffer.from(data.subarray(n * PIECE, (n + 1) * PIECE)) };
    }
    db.close();
  }
  return { tables, pieces: pieces() };
}
async function readBackup(path) {
  if (!fs.existsSync(path)) throw new Error(`There is no file at ${path}.`);
  const file = fs.openSync(path);
  const start = Buffer.alloc(15);
  fs.readSync(file, start);
  fs.closeSync(file);
  try {
    return start.toString() === "SQLite format 3" ? readSqlite(path) : await readDownload(path);
  } catch (error) {
    throw new Error(`${path} is not a whole backup. ${error.message}`);
  }
}

module.exports = { PIECE, expired, pack, unpack, packPiece, nameFor, readBackup };

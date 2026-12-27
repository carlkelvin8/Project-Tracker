/* Copies of the database: made on a schedule, checked, thinned out, and put back. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const NAME = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z-(auto|manual|before-restore)\.db$/;
const HOUR = 3600e3;
const KEEP = { days: 7, weeks: 4, months: 6 };
const KEEP_OTHERS = 10; /* of each kind that is not on the schedule */

const nameFor = (date, kind) => `${date.toISOString().replace(/[:.]/g, "-")}-${kind}.db`;
function readName(name) {
  const m = NAME.exec(name);
  return m && { name, at: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, kind: m[6] };
}

/* Which to delete. Of the scheduled ones, the newest of each of the last 7 days, 4 weeks and 6 months
   that have one stay. Counting the days that have a backup, and not calendar days, means that a server
   that was off for a month does not throw away everything it has. */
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
      keep.add(b.name);
    }
  }
  for (const kind of ["manual", "before-restore"]) {
    for (const b of newestFirst.filter((x) => x.kind === kind).slice(0, KEEP_OTHERS)) keep.add(b.name);
  }
  return backups.filter((b) => !keep.has(b.name)).map((b) => b.name);
}

/* Opens a copy and reads all of it. Throws if it is damaged or is something else. */
function inspect(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const result = db.prepare("pragma integrity_check").get().integrity_check;
    if (result !== "ok") throw new Error(`The copy is damaged: ${result}`);
    const count = (table) => db.prepare(`select count(*) as n from ${table} where deleted_at is null`).get().n;
    return { projects: count("projects"), tasks: count("tasks") };
  } finally {
    db.close();
  }
}

function createBackups({ db, dir, file }) {
  let problem = "";
  try {
    /* Only the last folder is made: if the ones above it are missing, a drive is probably unplugged. */
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    for (const name of fs.readdirSync(dir)) {
      if (NAME.test(name.replace(/\.partial(-\w+)?$/, "")) && name.includes(".partial")) fs.rmSync(path.join(dir, name));
    }
  } catch (error) {
    problem = `${error.message}.`; /* The tracker still runs; admins see this. */
  }
  /* The folder can go away while the server runs, such as when a drive is unplugged. It is not made again
     here: that would quietly put the backups on the wrong disk. */
  const reachable = () => fs.existsSync(dir);
  const list = () =>
    (reachable() ? fs.readdirSync(dir) : [])
      .map(readName)
      .filter(Boolean)
      .map((b) => ({ ...b, size: fs.statSync(path.join(dir, b.name)).size }))
      .sort((a, b) => b.at.localeCompare(a.at));

  /* One at a time. It gets its real name only after it passes the check, so a half-made one is never listed. */
  let queue = Promise.resolve();
  function make(kind) {
    const work = async () => {
      const name = nameFor(new Date(), kind);
      const partial = path.join(dir, `${name}.partial`);
      try {
        if (!reachable()) throw new Error(`The backup folder ${dir} cannot be reached`);
        await db.copyTo(partial);
        inspect(partial);
        fs.renameSync(partial, path.join(dir, name));
        problem = "";
      } catch (error) {
        problem = `${error.message}.`;
        console.error(`Backup failed: ${error.message}`);
        fs.rmSync(partial, { force: true });
        throw error;
      }
      for (const old of expired(list())) fs.rmSync(path.join(dir, old), { force: true });
      return name;
    };
    const done = queue.then(work);
    queue = done.catch(() => {});
    return done;
  }

  const lastAuto = () => list().find((b) => b.kind === "auto");
  async function makeIfDue() {
    try {
      const last = lastAuto();
      if (!last || problem || Date.now() - Date.parse(last.at) >= 24 * HOUR) await make("auto");
    } catch {
      /* make() has noted the problem. Admins see it, and it is tried again within the hour. */
    }
  }
  let timer;
  function schedule() {
    timer = setInterval(makeIfDue, HOUR);
    timer.unref();
    return makeIfDue();
  }

  const find = (name) => {
    const full = path.join(dir, name);
    return NAME.test(name) && fs.existsSync(full) ? full : undefined;
  };
  function sameDisk() {
    /* A synced folder may be on this disk, but there is another copy online. */
    if (/onedrive|dropbox|google ?drive|my drive|cloudstorage/i.test(dir)) return false;
    try {
      return fs.statSync(dir).dev === fs.statSync(file).dev;
    } catch {
      return false;
    }
  }
  /* Puts a backup's projects and tasks back. What is there now is backed up first. */
  async function restore(name) {
    const working = path.join(dir, `${nameFor(new Date(), "manual")}.partial`);
    try {
      fs.copyFileSync(find(name), working);
      inspect(working);
      await make("before-restore");
      db.restoreFrom(working);
    } finally {
      for (const end of ["", "-wal", "-shm", "-journal"]) fs.rmSync(working + end, { force: true });
    }
  }
  return { list, make, makeIfDue, schedule, find, sameDisk, restore, problem: () => problem, stop: () => clearInterval(timer) };
}

/* For when the server cannot start or the database is lost: puts a whole backup in its place, accounts too. */
function replaceDatabase(file, backup) {
  const counts = inspect(backup);
  let aside;
  if (fs.existsSync(file)) {
    let db;
    let alone = true;
    try {
      db = new DatabaseSync(file);
      /* SQLite allows this only when nothing else has the file open. It also folds the -wal file in. */
      alone = db.prepare("pragma journal_mode = delete").get().journal_mode === "delete";
    } catch (error) {
      if (/locked|busy/i.test(error.message)) alone = false; /* Anything else: it is damaged, which is why we are here. */
    } finally {
      db?.close();
    }
    if (!alone) throw new Error("The tracker is still running. Stop it first, then try again.");
    aside = `${file}.replaced-${nameFor(new Date(), "manual").slice(0, 24)}`;
    for (const end of ["", "-wal", "-shm"]) if (fs.existsSync(file + end)) fs.renameSync(file + end, aside + end);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(backup, file);
  return { ...counts, aside };
}

module.exports = { createBackups, replaceDatabase, inspect, expired, nameFor, readName };

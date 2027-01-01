/* What can be run on a computer: the tracker itself, `recover` and `restore`. All of them use the database
   that DATABASE_URL names, so they work on the hosted tracker too. */
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { connect } = require("./postgres.js");
const { open } = require("./db.js");
const { createApp } = require("./server.js");
const { readBackup } = require("./backups.js");
const { settings } = require("./settings.js");
const { connectAI } = require("./ai.js");

const FIRST_ADMIN = "test@gmail.com";
const OLD_DATA = path.join("data", "tracker.db"); /* Where it all was before it moved to Postgres */

/* Puts a whole backup in place, accounts too. What is there now becomes a backup first. */
async function restore(db, file) {
  const { tables, pieces } = await readBackup(file);
  const highest = Math.max(0, ...tables.files.map((f) => f.id));
  const { shift, logBefore } = await db.write(async (t) => {
    if (!(await t.isEmpty())) await t.addBackup("before-restore");
    return { shift: await t.reserveFiles(highest), logBefore: await t.lastLog() };
  });
  try {
    for await (const { file: id, n, data, audit } of pieces) await db.write((t) => (audit ? t.addToLog(audit) : t.addPiece(id + shift, n, data)));
    const files = tables.files.map((f) => ({ ...f, id: f.id + shift }));
    await db.write((t) => t.replaceAll({ tables: { ...tables, files }, logBefore }));
  } catch (error) {
    await db.write((t) => t.dropFromLog(logBefore));
    throw error;
  }
  const live = (rows) => rows.filter((row) => !row.deleted_at).length;
  return { projects: live(tables.projects), tasks: live(tables.tasks), people: tables.users.length };
}

async function start(db) {
  const setupCode = process.env.SETUP_CODE || crypto.randomBytes(6).toString("hex");
  const empty = await db.read((t) => t.isEmpty()); /* Also shows now, not later, if the database cannot be reached. */
  const { handler, tick } = createApp({ db, setupCode, ai: connectAI(process.env) });
  const server = http.createServer(handler);
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT) || 3000;
  await new Promise((done, failed) => server.once("error", failed).listen(port, host, done));
  const address = `http://${["127.0.0.1", "0.0.0.0"].includes(host) ? "localhost" : host}:${port}/`;
  console.log(`Project Tracker is running at ${address}`);
  if (empty && fs.existsSync(path.join(__dirname, OLD_DATA))) {
    console.log(`To bring everything from before, stop this, then run\n  npm run restore -- ${OLD_DATA}`);
  } else if (empty) {
    /* Nobody has to register: the first admin is made here. The password is new each time, and is not kept in the code. */
    const password = crypto.randomBytes(9).toString("base64url");
    await db.setup({ name: "Test", email: FIRST_ADMIN, password });
    console.log(`Sign in with this admin account. The password is shown only now:\n\n  Email     ${FIRST_ADMIN}\n  Password  ${password}\n`);
  }
  /* On Vercel, cron jobs do this. */
  const daily = () => db.daily().catch((error) => console.error(error));
  const timers = [setInterval(daily, 3600e3), setInterval(() => tick().catch((error) => console.error(error)), 300e3)];
  daily();
  const stop = () => {
    timers.forEach(clearInterval);
    server.close(() => db.close());
    server.closeAllConnections();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

async function main([command, argument]) {
  let db;
  try {
    db = open(connect(process.env.DATABASE_URL || process.env.POSTGRES_URL), { config: settings(process.env) });
    if (!command) return await start(db);
    if (command === "restore") {
      if (!argument) throw new Error(`Say which backup: npm run restore -- NAME.backup, or ${OLD_DATA}`);
      const { projects, tasks, people } = await restore(db, argument);
      console.log(`Restored ${projects} projects, ${tasks} tasks and ${people} accounts. Everyone has to sign in again.`);
    } else if (command === "recover") {
      const { name, email, password } = await db.recover(argument);
      console.log(`${name} is an admin and can sign in again:\n\n  Email     ${email}\n  Password  ${password}\n`);
      console.log("It works once: the tracker asks for a new password right after.");
    } else throw new Error(`There is no command "${command}".`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  await db?.close();
}

module.exports = { main, restore };

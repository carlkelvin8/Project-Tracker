/* Serves the page and its API. No packages to install: Node has the web server and SQLite built in. */
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { open, Refused, SESSION_DAYS } = require("./db.js");
const { createBackups, replaceDatabase, inspect } = require("./backups.js");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2",
  ".png": "image/png", ".webmanifest": "application/manifest+json; charset=utf-8",
};
/* Only these are public. The database and the server's own code are not. */
const PUBLIC = /^\/(index\.html|app\.js|store\.js|sw\.js|styles\.css|manifest\.webmanifest|assets\/(fonts\/|izi\/)?[\w-]+\.(svg|png|webp|woff2))$/;
const MB = 1024 * 1024;
const FILE_LIMIT = 10 * MB;
/* Pictures open in the browser. Everything else downloads, so an uploaded web page can never run here. */
const PICTURES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

function createApp({ file, setupCode, backupDir }) {
  const db = open(file);
  const backups = backupDir ? createBackups({ db, dir: backupDir, file }) : undefined;
  let restoring = false;
  const listeners = new Set();
  const tellEveryone = (which = () => true) => {
    for (const l of listeners) if (which(l)) l.res.write(`data: ${db.rev()}\n\n`);
  };
  const heartbeat = setInterval(() => {
    for (const { res } of listeners) res.write(": still here\n\n");
  }, 25000);
  heartbeat.unref();

  /* Ten wrong passwords from one place for one email, then a 15 minute wait. A new password ends the wait. */
  const misses = new Map();
  function countMiss(key) {
    const recent = (misses.get(key) || []).filter((at) => at > Date.now() - 15 * 60e3);
    misses.set(key, [...recent, Date.now()]);
    if (misses.size > 5000) misses.delete(misses.keys().next().value);
  }
  const blocked = (key) => (misses.get(key) || []).filter((at) => at > Date.now() - 15 * 60e3).length >= 10;

  const tokenOf = (req) => /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.cookie || "")?.[1];
  function cookie(req, token) {
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    return `session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? SESSION_DAYS * 86400 : 0}${secure}`;
  }
  async function body(req, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
    }
    if (size > limit) throw new Refused(413, `That is too big. The limit is ${limit / MB} MB.`);
    return Buffer.concat(chunks);
  }
  async function json(req) {
    try {
      const data = JSON.parse((await body(req, 4 * MB)).toString("utf8"));
      if (data && typeof data === "object") return data;
    } catch (error) {
      if (error instanceof Refused) throw error;
    }
    throw new Refused(400, "That request was not understood.");
  }
  /* Sends text, packed when that is worth it: a tracker with 5,000 tasks is 14 times smaller this way. */
  function sendText(res, status, text, headers) {
    const pack = text.length > 1400 && /\bgzip\b/.test(res.req.headers["accept-encoding"] ?? "");
    const data = pack ? zlib.gzipSync(text, { level: 1 }) : Buffer.from(text);
    res.writeHead(status, { ...headers, Vary: "Accept-Encoding", "Content-Length": data.length, ...(pack ? { "Content-Encoding": "gzip" } : {}) });
    res.end(res.req.method === "HEAD" ? undefined : data);
  }
  function send(res, status, data, headers = {}) {
    sendText(res, status, JSON.stringify(data), { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  }

  const stateFor = (user) =>
    user.role === "admin" ? { ...db.state(user), backupProblem: backups?.problem() ?? "" } : db.state(user);

  async function backupApi(req, res, user, method, name, action) {
    if (user.role !== "admin") throw new Refused(403, "Only an admin can do that.");
    if (!backups) throw new Refused(404, "There is nothing here.");
    const tryTo = async (work) => {
      try {
        return await work();
      } catch (error) {
        if (error instanceof Refused) throw error;
        throw new Refused(500, `That did not work. ${error.message}.`);
      }
    };
    if (!name && !action) {
      if (method === "POST") await tryTo(() => backups.make("manual"));
      return send(res, 200, { backups: backups.list(), sameDisk: backups.sameDisk(), problem: backups.problem() });
    }
    const full = backups.find(name);
    if (!full) throw new Refused(404, "That backup is not here any more.");
    if (method === "GET" && action === "summary") return send(res, 200, await tryTo(() => inspect(full)));
    if (method === "GET" && !action) {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream", "Content-Length": fs.statSync(full).size, "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="tracker-${name}"`,
      });
      return fs.createReadStream(full).on("error", () => res.destroy()).pipe(res);
    }
    if (method === "POST" && action === "restore") {
      restoring = true;
      try {
        await tryTo(() => backups.restore(name));
      } finally {
        restoring = false;
      }
      send(res, 200, stateFor(user));
      return tellEveryone();
    }
    throw new Refused(404, "There is nothing here.");
  }

  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    /* A page on another site cannot make a signed-in browser change anything here. */
    const origin = req.headers.origin;
    if (req.method !== "GET" && origin && URL.parse(origin)?.host !== req.headers.host) {
      throw new Refused(403, "That request came from another site.");
    }

    if (route === "POST /api/setup") {
      const input = await json(req);
      if (input.code !== setupCode) throw new Refused(403, "That setup code is not right. It is in the window where the server runs.");
      return send(res, 200, {}, { "Set-Cookie": cookie(req, await db.setup(input)) });
    }
    if (route === "POST /api/login") {
      const input = await json(req);
      const address = String(input.email).trim().toLowerCase();
      const key = `${req.socket.remoteAddress} ${address} ${db.passwordMark(address)}`;
      if (blocked(key)) throw new Refused(429, "Too many tries. Wait 15 minutes, then try again.");
      try {
        const token = await db.login(input);
        misses.delete(key);
        return send(res, 200, {}, { "Set-Cookie": cookie(req, token) });
      } catch (error) {
        if (error instanceof Refused) countMiss(key);
        throw error;
      }
    }

    const token = tokenOf(req);
    const user = db.userOf(token);
    if (!user) return send(res, 401, { error: "You are signed out. Sign in and try again.", setup: db.isEmpty() });
    if (route === "POST /api/logout") {
      db.logout(token);
      return send(res, 200, {}, { "Set-Cookie": cookie(req, "") });
    }
    if (route === "POST /api/password") {
      await db.changePassword(user, token, await json(req));
      return send(res, 200, {});
    }
    if (user.mustChange) {
      if (route === "GET /api/state") return send(res, 200, { me: user });
      throw new Refused(403, "Choose your own password first.");
    }

    if (restoring && req.method !== "GET") {
      throw new Refused(503, "A backup is being restored. Try again in a moment.");
    }

    if (route === "GET /api/state") return send(res, 200, stateFor(user));
    if (route === "GET /api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
      res.write(`data: ${db.rev()}\n\n`);
      const listener = { res, userId: user.id };
      listeners.add(listener);
      res.on("close", () => listeners.delete(listener));
      return;
    }
    if (route === "POST /api/changes") {
      const { ops } = await json(req);
      if (restoring) throw new Refused(503, "A backup is being restored. Try again in a moment.");
      db.change(user, ops);
      send(res, 200, stateFor(user));
      return tellEveryone();
    }
    if (route === "POST /api/notices/seen") {
      const { taskId } = await json(req);
      db.markSeen(user, typeof taskId === "string" ? taskId : undefined);
      send(res, 200, stateFor(user));
      return tellEveryone((l) => l.userId === user.id); /* Only their own other pages show it. */
    }
    if (route === "POST /api/import") {
      const added = db.importBackup(user, (await body(req, 20 * MB)).toString("utf8"));
      send(res, 200, { ...stateFor(user), added });
      return tellEveryone();
    }
    if (route === "POST /api/people") {
      send(res, 200, await db.addPerson(user, await json(req)));
      return tellEveryone();
    }
    const upload = /^POST \/api\/tasks\/([\w-]+)\/files$/.exec(route);
    if (upload) {
      db.addFile(user, upload[1], url.searchParams.get("name") ?? "", await body(req, FILE_LIMIT));
      send(res, 200, {});
      return tellEveryone();
    }
    if (route === "POST /api/timer") {
      const { taskId, day } = await json(req);
      const stopped = db.setTimer(user, typeof taskId === "string" ? taskId : undefined, day);
      send(res, 200, { ...stateFor(user), stopped });
      return tellEveryone();
    }
    const time = /^(?:POST \/api\/tasks\/([\w-]+)\/time|DELETE \/api\/time\/(\d+))$/.exec(route);
    if (time) {
      if (time[1]) db.addTime(user, time[1], await json(req));
      else db.removeTime(user, Number(time[2]));
      send(res, 200, stateFor(user));
      return tellEveryone();
    }
    const file = /^(GET|DELETE) \/api\/files\/(\d+)$/.exec(route);
    if (file?.[1] === "GET") {
      const { name, data } = db.readFile(user, Number(file[2]));
      const picture = PICTURES[path.extname(name).toLowerCase()];
      res.writeHead(200, {
        "Content-Type": picture ?? "application/octet-stream", "Content-Length": data.length, "Cache-Control": "private, no-store",
        "Content-Disposition": `${picture ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      });
      return res.end(data);
    }
    if (file) {
      db.removeFile(user, Number(file[2]));
      send(res, 200, {});
      return tellEveryone();
    }
    const backup = /^\/api\/backups(?:\/([\w-]+\.db)(?:\/(summary|restore))?)?$/.exec(url.pathname);
    if (backup) return backupApi(req, res, user, req.method, backup[1], backup[2]);
    const person = /^PATCH \/api\/people\/(\d+)$/.exec(route);
    if (person) {
      const id = Number(person[1]);
      send(res, 200, await db.changePerson(user, id, await json(req)));
      /* Their open pages reconnect, and find out what changed for them. */
      for (const l of listeners) {
        if (l.userId !== id) continue;
        listeners.delete(l); /* Writing to it after end() would stop the server. */
        l.res.end();
      }
      return tellEveryone();
    }
    throw new Refused(404, "There is nothing here.");
  }

  function page(req, res, url) {
    const name = url.pathname === "/" ? "/index.html" : url.pathname;
    if (!["GET", "HEAD"].includes(req.method) || !PUBLIC.test(name)) throw new Refused(404, "There is nothing here.");
    const full = path.join(__dirname, "public", name);
    if (!fs.existsSync(full)) throw new Refused(404, "There is nothing here.");
    const headers = { "Content-Type": TYPES[path.extname(name)], "Cache-Control": "no-cache" };
    if (/\.(html|js|css)$/.test(name)) return sendText(res, 200, fs.readFileSync(full, "utf8"), headers);
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(full).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) await api(req, res, url);
      else page(req, res, url);
    } catch (error) {
      if (!(error instanceof Refused)) console.error(error);
      if (res.headersSent) return res.end();
      if (error instanceof Refused) send(res, error.status, { error: error.message, ...error.extra });
      else send(res, 500, { error: "Something went wrong on the server. Try again." });
    }
  });
  server.once("close", () => {
    clearInterval(heartbeat);
    backups?.stop();
    db.close();
  });
  return { server, db, backups };
}

/* Run by start.js. */
async function main([command, argument]) {
  const file = process.env.DB_FILE || path.join(__dirname, "data", "tracker.db");
  const backupDir = process.env.BACKUP_DIR || path.join(path.dirname(file), "backups");
  process.umask(0o077); /* The data and its backups are for this account on the computer only. */
  if (command === "restore") {
    try {
      if (!argument) throw new Error("Say which backup: npm run restore -- data/backups/NAME.db");
      const { projects, tasks, aside } = replaceDatabase(file, argument);
      console.log(`Restored ${projects} projects and ${tasks} tasks, and the accounts as they were then.`);
      if (aside) console.log(`What was there before is kept at ${aside}`);
      process.exit(0);
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  }
  if (command === "recover") {
    let db;
    try {
      if (!fs.existsSync(file)) throw new Error(`There is no tracker data at ${file}.`);
      db = open(file);
      const { name, email, password } = await db.recover(argument);
      console.log(`${name} is an admin and can sign in again:\n\n  Email     ${email}\n  Password  ${password}\n`);
      console.log("It works once: the tracker asks for a new password right after. No restart is needed.");
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
    return db?.close();
  }
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT) || 3000;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const setupCode = crypto.randomBytes(6).toString("hex");
  const { server, db, backups } = createApp({ file, setupCode, backupDir });
  server.listen(port, host, () => {
    const address = `http://${["127.0.0.1", "0.0.0.0"].includes(host) ? "localhost" : host}:${port}/`;
    console.log(`Project Tracker is running at ${address}`);
    console.log(`Daily backups go to ${backupDir}`);
    backups.schedule();
    if (db.isEmpty()) console.log(`Create the first admin account here:\n  ${address}#/setup/${setupCode}`);
  });
  const stop = () => {
    server.close();
    server.closeAllConnections();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

module.exports = { createApp, main };

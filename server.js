/* Answers the page's requests. On Vercel, api/index.js hands them over and Vercel sends the page itself;
   on a computer, commands.js does, and the page comes from here too. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { Refused, SESSION_DAYS } = require("./db.js");
const { pack, unpack, packPiece, nameFor } = require("./backups.js");
const { answer } = require("./desk/routes.js");
const sendingWith = require("./desk/sending.js");
const askingWith = require("./desk/asking.js");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2",
  ".png": "image/png", ".webmanifest": "application/manifest+json; charset=utf-8",
};
/* What the page is made of. Vercel sends the same files, and nothing else from this repository. */
const PUBLIC = /^\/(((areas|kinds)\/)?[a-z]+\.(html|js|css|webmanifest)|assets\/(fonts\/|izi\/)?[\w-]+\.(svg|png|webp|woff2))$/;
const MB = 1024 * 1024;
const LIMIT = 4 * MB; /* Vercel takes at most 4.5 MB in one request. Larger files come in parts. */
/* Pictures open in the browser. Everything else downloads, so an uploaded web page can never run here. */
const PICTURES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

const tokenOf = (req) => /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.cookie || "")?.[1];
function cookie(req, token) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return { "Set-Cookie": `session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? SESSION_DAYS * 86400 : 0}${secure}` };
}
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= LIMIT) chunks.push(chunk);
  }
  if (size > LIMIT) throw new Refused(413, "That is too big to send at once.");
  return Buffer.concat(chunks);
}
function parse(data) {
  try {
    const value = JSON.parse(data.toString("utf8"));
    if (value && typeof value === "object") return value;
  } catch {
    /* Said below */
  }
  throw new Refused(400, "That request was not understood.");
}
/* The page packs what it imports, so that a large one fits in one request. */
function unpackImport(data) {
  if (data[0] !== 0x1f) return data;
  try {
    return zlib.gunzipSync(data, { maxOutputLength: 50 * MB });
  } catch {
    throw new Refused(400, "That file is damaged, or larger than 50 MB.");
  }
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
/* Sends parts as they come, at the pace of whoever takes them. */
async function sendParts(res, headers, parts) {
  res.writeHead(200, { "Cache-Control": "private, no-store", ...headers });
  try {
    await pipeline(Readable.from(parts, { objectMode: false, highWaterMark: 1 }), res);
  } catch (error) {
    if (error.code !== "ERR_STREAM_PREMATURE_CLOSE") throw error; /* That one only means that they stopped it. */
  }
}

/* `hosted`: behind Vercel, which puts the visitor's address in a header, and lets nobody else set it.
   `mail`: what talks to mail servers. Tests bring one that sends nothing.
   `ai`: what ai.js gives when the server has a key for the AI service. */
function createApp({ db, setupCode, hosted = false, mail = require("./mail.js"), ai = null }) {
  const sending = sendingWith({ db, mail });
  const asking = askingWith({ db, ai });
  /* What cannot wait for the daily job: meetings that start soon, and emails that were approved and are due */
  async function tick() {
    await db.soon();
    return sending.due();
  }
  const placeOf = (req) => (hosted ? req.headers["x-forwarded-for"]?.split(",")[0].trim() : req.socket.remoteAddress);

  async function* piecesOf(fileId) {
    for (let n = 0; ; n++) {
      const data = await db.read((t) => t.piece(fileId, n));
      if (!data) return;
      yield { n, data };
    }
  }

  /* The key of a client's link comes in a header, so that it does not end up in the logs of the address. */
  async function help(req, res, url) {
    const token = /^Bearer (izh_[\w-]{20,100})$/.exec(req.headers.authorization ?? "")?.[1];
    if (!token) throw new Refused(401, "This link does not work any more. Ask us for a new one.");
    const at = /^(GET|POST) \/api\/help(?:\/(\d{1,9})(?:\/(reply|rate|files)(?:\/(\d{1,9}))?)?)?$/.exec(`${req.method} ${url.pathname}`);
    if (!at) throw new Refused(404, "There is nothing here.");
    const [, method, id, what, fileId] = at;
    const input = async () => parse(await body(req));
    const answer = async (work) => send(res, 200, await db.write(work));
    if (!id) {
      /* Only notes that the link was opened, so it does not wait its turn behind changes. */
      if (method === "GET") return send(res, 200, await db.note((t) => t.portalList(token)));
      const given = await input();
      return answer((t) => t.portalNew(token, given));
    }
    if (!what && method === "GET") return send(res, 200, await db.read((t) => t.portalTicket(token, id)));
    if (what === "reply" && method === "POST" && !fileId) {
      const given = await input();
      return answer((t) => t.portalReply(token, id, given));
    }
    if (what === "rate" && method === "POST" && !fileId) {
      const given = await input();
      return answer((t) => t.portalRate(token, id, given));
    }
    if (what === "files" && method === "POST" && !fileId) {
      const data = await body(req);
      return answer((t) => t.portalFile(token, id, url.searchParams.get("name") ?? "", data));
    }
    if (what === "files" && method === "GET" && fileId) {
      const { id: found, name, size } = await db.read((t) => t.portalDownload(token, id, fileId));
      return sendParts(res, { "Content-Type": "application/octet-stream", ...(size < LIMIT ? { "Content-Length": size } : {}),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}` },
      (async function* () {
        for await (const { data } of piecesOf(found)) yield data;
      })());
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
    const token = tokenOf(req);
    const signedIn = async (t) => {
      const user = await t.userOf(token);
      if (!user) throw new Refused(401, "You are signed out. Sign in and try again.", { setup: await t.isEmpty() });
      return user;
    };
    const allowed = async (t) => {
      const user = await signedIn(t);
      if (user.mustChange) throw new Refused(403, "Choose your own password first.");
      return user;
    };
    const admin = async (t) => {
      const user = await allowed(t);
      if (user.role !== "admin") throw new Refused(403, "Only an admin can do that.");
      return user;
    };
    /* Makes a change, and answers with what the page shows after it. */
    const change = async (work) => {
      const data = await body(req);
      return send(res, 200, await db.write(async (t) => {
        const user = await allowed(t);
        const extra = await work(t, user, parse(data));
        return { ...(await t.state(user)), ...extra };
      }));
    };

    /* ---- Without being signed in ---- */
    if (route === "POST /api/setup") {
      const given = parse(await body(req));
      if (!setupCode) throw new Refused(403, "Set SETUP_CODE in the tracker's settings on Vercel first, then deploy it again.");
      if (given.code !== setupCode) throw new Refused(403, "That setup code is not right.");
      return send(res, 200, {}, cookie(req, await db.setup(given)));
    }
    if (route === "POST /api/login") {
      const given = parse(await body(req));
      return send(res, 200, {}, cookie(req, await db.login(given, placeOf(req))));
    }

    /* Called once a day by Vercel. Anyone can call it, and it does nothing when it is not due. */
    if (route === "GET /api/daily") return send(res, 200, { made: await db.daily() });
    /* Called by Vercel on working days, and by open pages every few minutes */
    if (route === "GET /api/send") return send(res, 200, { sent: await tick() });
    /* The link at the end of an email. Mail programs look at links by themselves, so only the button on that page stops the emails.
       The button that some of them show sends a POST right away. */
    const stop = /^(GET|POST) \/api\/stop\/([\w-]{1,80})$/.exec(route);
    if (stop?.[1] === "GET") {
      res.writeHead(302, { Location: `/stop.html?${stop[2]}`, "Cache-Control": "no-store" });
      return res.end();
    }
    /* Test results from a build machine, with a key that can only add them. See desk/quality.js. */
    if (route === "POST /api/ci/results") {
      const key = /^Bearer (izc_[\w-]{20,100})$/.exec(req.headers.authorization ?? "")?.[1];
      if (!key) throw new Refused(401, "Send the key as: Authorization: Bearer izc_...");
      const given = parse(await body(req));
      return send(res, 200, await db.write((t) => t.takeResults(key, given)));
    }
    /* A client's own page. See desk/support.js. */
    if (url.pathname === "/api/help" || url.pathname.startsWith("/api/help/")) return help(req, res, url);
    if (stop) {
      await body(req);
      const address = await db.write((t) => t.stopEmails(stop[2]));
      if (!address) throw new Refused(404, "This link is not whole. Answer the email with the word stop, and we take you off the list ourselves.");
      return send(res, 200, { address });
    }

    /* ---- Before choosing their own password ---- */
    if (route === "GET /api/state") {
      return send(res, 200, await db.read(async (t) => {
        const user = await signedIn(t);
        return user.mustChange ? { me: user } : t.state(user);
      }));
    }
    if (route === "POST /api/logout") {
      await db.note((t) => t.logout(token));
      return send(res, 200, {}, cookie(req, ""));
    }
    if (route === "POST /api/password") {
      const given = await body(req);
      const user = await db.read(signedIn);
      await db.changePassword(user, token, parse(given));
      return send(res, 200, {});
    }

    /* Open pages ask this every few seconds, and fetch the rest only when it has changed. */
    if (route === "GET /api/rev") return send(res, 200, await db.read(async (t) => ({ rev: t.revFor(await allowed(t)), work: t.work() })));

    if (route === "POST /api/changes") return change((t, user, { ops }) => t.change(user, ops));
    if (route === "POST /api/notices/seen") {
      return change((t, user, which) => t.markSeen(user, which));
    }
    if (route === "POST /api/timer") {
      return change(async (t, user, { taskId, day }) => ({ stopped: await t.setTimer(user, typeof taskId === "string" ? taskId : undefined, day) }));
    }
    if (route === "POST /api/import") {
      const data = unpackImport(await body(req));
      return send(res, 200, await db.write(async (t) => {
        const user = await admin(t);
        const added = await t.importProjects(user, data.toString("utf8"));
        return { ...(await t.state(user)), added };
      }));
    }
    const time = /^(?:POST \/api\/tasks\/([\w-]+)\/time|DELETE \/api\/time\/(\d{1,9}))$/.exec(route);
    if (time?.[1]) return change((t, user, entry) => t.addTime(user, time[1], entry));
    if (time) {
      return send(res, 200, await db.write(async (t) => {
        const user = await allowed(t);
        await t.removeTime(user, Number(time[2]));
        return t.state(user);
      }));
    }

    /* ---- People ---- */
    const person = /^(?:POST \/api\/people|PATCH \/api\/people\/(\d{1,9}))$/.exec(route);
    if (person) {
      const data = await body(req);
      return send(res, 200, await db.write(async (t) => {
        const user = await admin(t);
        return person[1] ? t.changePerson(user, Number(person[1]), parse(data)) : t.addPerson(user, parse(data));
      }));
    }

    /* ---- Files ---- */
    const part = /^POST \/api\/uploads(?:\/(\d{1,9}))?$/.exec(route);
    if (part) {
      const data = await body(req);
      return send(res, 200, await db.note(async (t) => t.addPart(await allowed(t), part[1] && Number(part[1]), data)));
    }
    const added = /^POST \/api\/(?:tasks\/([\w-]+)|records\/(\w+)\/(\d{1,9}))\/files$/.exec(route);
    if (added) {
      const data = await body(req);
      const upload = /^\d{1,9}$/.exec(url.searchParams.get("upload"));
      const owner = added[1] ? { taskId: added[1] } : { kind: added[2], recordId: Number(added[3]) };
      await db.write(async (t) => t.addFile(await allowed(t), owner, url.searchParams.get("name") ?? "", data, upload ? Number(upload[0]) : undefined));
      return send(res, 200, {});
    }
    const file = /^(GET|DELETE) \/api\/files\/(\d{1,9})$/.exec(route);
    if (file?.[1] === "GET") {
      const { id, name, size } = await db.read(async (t) => t.findFile(await allowed(t), Number(file[2])));
      const picture = PICTURES[path.extname(name).toLowerCase()];
      return sendParts(res, {
        "Content-Type": picture ?? "application/octet-stream",
        /* Vercel's limit of 4.5 MB is for answers that are sent whole, so a larger one goes without its size. */
        ...(size < LIMIT ? { "Content-Length": size } : {}),
        "Content-Disposition": `${picture ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      }, (async function* () {
        for await (const { data } of piecesOf(id)) yield data;
      })());
    }
    if (file) {
      await db.write(async (t) => t.removeFile(await allowed(t), Number(file[2])));
      return send(res, 200, {});
    }

    /* ---- Backups ---- */
    if (route === "GET /api/backups") {
      return send(res, 200, await db.read(async (t) => {
        await admin(t);
        return { backups: await t.backups() };
      }));
    }
    if (route === "POST /api/backups") {
      return send(res, 200, await db.write(async (t) => {
        await admin(t);
        await t.addBackup("manual");
        return { backups: await t.backups() };
      }));
    }
    const backup = /^(GET|POST) \/api\/backups\/(\d{1,9})(\/restore)?$/.exec(route);
    if (backup?.[1] === "POST" && backup[3]) {
      return send(res, 200, await db.write(async (t) => {
        const user = await admin(t);
        const { data } = await t.findBackup(Number(backup[2]));
        await t.addBackup("before-restore");
        await t.restore(unpack(data));
        return t.state(user);
      }));
    }
    if (backup?.[1] === "GET" && !backup[3]) {
      const { at, files, data } = await db.note(async (t) => {
        await admin(t);
        const found = await t.findBackup(Number(backup[2]));
        await t.noteAudit("backups", found.id, found.at.slice(0, 16).replace("T", " "), "downloaded a backup");
        return found;
      });
      return sendParts(res, {
        "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${nameFor(at)}"`,
      }, (async function* () {
        yield data;
        for (const id of files) for await (const piece of piecesOf(id)) yield packPiece(id, piece.n, piece.data);
        for (let last = 0; ;) {
          const lines = (await db.read((t) => t.logUpTo(at, last))).map((row) => row.line);
          if (!lines.length) return;
          yield pack({ audit: lines });
          last = lines.at(-1).id;
        }
      })());
    }
    const input = async () => {
      const data = await body(req);
      return data.length ? parse(data) : {};
    };
    const found = await answer({ db, route, url, allowed, input, sending, asking });
    if (!found) throw new Refused(404, "There is nothing here.");
    return send(res, 200, found);
  }

  function page(req, res, url) {
    const name = url.pathname === "/" ? "/index.html" : url.pathname;
    const full = path.join(__dirname, "public", name);
    if (!["GET", "HEAD"].includes(req.method) || !PUBLIC.test(name) || !fs.existsSync(full)) throw new Refused(404, "There is nothing here.");
    const headers = { "Content-Type": TYPES[path.extname(name)], "Cache-Control": "no-cache" };
    if (/\.(html|js|css)$/.test(name)) return sendText(res, 200, fs.readFileSync(full, "utf8"), headers);
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(full).pipe(res);
  }

  async function handler(req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = URL.parse(req.url, "http://localhost");
      if (!url) throw new Refused(404, "There is nothing here."); /* Like for "//" */
      if (url.pathname.startsWith("/api/")) await api(req, res, url);
      else page(req, res, url);
    } catch (error) {
      if (!(error instanceof Refused)) console.error(error);
      if (res.headersSent) return res.destroy(); /* So that what did arrive is not taken for the whole. */
      if (error instanceof Refused) send(res, error.status, { error: error.message, ...error.extra });
      else if (error.unreachable) send(res, 503, { error: "The tracker cannot reach its database. Supabase may have paused it, or its address or password is not right." });
      else send(res, 500, { error: "Something went wrong on the server. Try again." });
    }
  }
  return { handler, sending, tick };
}

module.exports = { createApp };

/* The connection to Postgres, which Supabase runs. Everything goes in short transactions, because Supabase's pooler
   may give the next one another connection. */
"use strict";
const { Pool, types } = require("pg");
const SUPABASE_CA = require("./supabase-ca.js");

const HOW = "In Supabase, choose Connect, then Transaction pooler, and copy the address there.";

/* How answers are read: days stay text like 2026-01-31, so that no time zone can move them, moments are what the browser
   writes, and amounts are plain numbers. They are whole centavos, which are exact up to 90 trillion pesos. */
const READ = { 20: Number, 1082: String, 1184: (value) => new Date(value).toISOString(), 1700: Number };
const reading = { getTypeParser: (type, format) => READ[type] ?? types.getTypeParser(type, format) };

/* Passwords are often pasted in as they are, so one with an @ or a # in it has to work too. */
function settings(address) {
  if (!address) throw new Error(`DATABASE_URL is not set. ${HOW}`);
  const m = /^postgres(?:ql)?:\/\/([^:/@]+):(.*)@([^@/:?]+)(?::(\d+))?\/([^?/]+)(\?.*)?$/.exec(address.trim());
  if (!m) throw new Error(`DATABASE_URL is not a Postgres address, like postgresql://user:password@host:6543/postgres. ${HOW}`);
  const plain = (value) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  const [user, password, host, port, database] = [plain(m[1]), plain(m[2]), m[3], Number(m[4]) || 5432, plain(m[5])];
  if (/^\[.*\]$/.test(password)) throw new Error("DATABASE_URL still has [YOUR-PASSWORD] in it. Put the database password there.");
  if (/^db\.\w+\.supabase\.co$/.test(host)) throw new Error(`DATABASE_URL is the direct address, which Vercel cannot reach. ${HOW}`);
  const local = /^(localhost|127\.0\.0\.1)$/.test(host) || /[?&]sslmode=disable\b/.test(m[6] ?? "");
  const ssl = local ? false : /\.supabase\.(com|co)$/.test(host) ? { ca: SUPABASE_CA } : true;
  return { user, password, host, port, database, ssl };
}

function connect(address) {
  const pool = new Pool({ ...settings(address), types: reading, max: 3, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10000 });
  pool.on("error", () => {}); /* An unused connection was closed. The next request opens another. */
  const usedBefore = new WeakSet();

  /* Starts with `opening`, a few statements in one trip. A connection that was closed while nobody used it shows
     only now, and nothing has happened yet, so another one can take over. */
  async function begin(opening) {
    for (;;) {
      const client = await pool.connect().catch((error) => {
        /* A refused connection has only a code. */
        throw Object.assign(new Error(`The database cannot be reached: ${error.message || error.code}.`), { unreachable: true });
      });
      try {
        return { client, opened: await client.query(opening) };
      } catch (error) {
        client.release(error);
        if (!usedBefore.has(client) || (error.severity && error.severity !== "FATAL")) throw error;
      }
    }
  }
  async function transaction(opening, work) {
    const { client, opened } = await begin(opening);
    let broken;
    try {
      const result = await work({
        opened: [opened].flat().at(-1).rows,
        exec: (text) => client.query(text),
        query: async (text, values) => (await client.query(text, values)).rows,
      });
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch((lost) => (broken = lost));
      throw error;
    } finally {
      usedBefore.add(client);
      client.release(broken);
    }
  }
  return { transaction, close: () => pool.end() };
}

module.exports = { connect, settings, READ };

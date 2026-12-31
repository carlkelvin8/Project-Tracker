/* What runs on Vercel. It sends the page in public/ by itself, and gives every request under /api/ to this function;
   vercel.json says so. */
"use strict";
const { connect } = require("../postgres.js");
const { open } = require("../db.js");
const { createApp } = require("../server.js");
const { settings } = require("../settings.js");
const { connectAI } = require("../ai.js");

function start() {
  try {
    /* POSTGRES_URL is what Vercel's own Supabase integration calls it. */
    const db = open(connect(process.env.DATABASE_URL || process.env.POSTGRES_URL), { config: settings(process.env) });
    return createApp({ db, setupCode: process.env.SETUP_CODE, hosted: true, ai: connectAI(process.env) }).handler;
  } catch (error) {
    /* A setting is missing or wrong. The page shows what it is, so nobody has to look for it in the log. */
    return (req, res) => {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error: error.message }));
    };
  }
}
module.exports = start();

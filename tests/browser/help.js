/* A tracker with its own empty database, and a real browser pointed at it. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { chromium } = require("playwright");
const { createApp } = require("../../server.js");
const { freshDatabase } = require("../help/database.js");

/* Waits until `read` gives `want`, or anything truthy without one. */
async function until(read, want) {
  let value;
  for (let i = 0; i < 120; i++) {
    value = await read();
    if (want === undefined ? value : value === want) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.equal(value, want ?? true);
}

function browserTest(name, steps) {
  test(name, { timeout: 60000 }, async (t) => {
    const { db, look } = freshDatabase();
    const server = http.createServer(createApp({ db, setupCode: "abc" }).handler);
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const browser = await chromium.launch();
    t.after(async () => {
      await browser.close();
      await new Promise((done) => {
        server.close(done);
        server.closeAllConnections();
      });
    });
    const errors = [];
    /* Each page is a separate person: they share no cookies. */
    const page = async ({ slow, ...options } = {}) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
      const p = await context.newPage();
      /* Coming back to a page makes it look for changes at once, so the tests need not wait for the clock. */
      if (!slow) await p.addInitScript(() => setInterval(() => window.dispatchEvent(new Event("focus")), 400));
      p.setDefaultTimeout(10000);
      p.on("pageerror", (error) => errors.push(error.message));
      return p;
    };
    const p = await page();
    const setup = async () => {
      await p.goto(`${url}#/setup/abc`);
      await p.fill("#gate-form [name=name]", "Ana");
      await p.fill("#gate-form [name=email]", "ana@example.com");
      await p.fill("#gate-form [name=password]", "password1");
      await p.click("#gate-form [type=submit]");
      await p.waitForSelector(".first [data-act=new-project]");
    };
    /* Signs a new member in, past choosing their own password. */
    const join = async (person, options) => {
      const password = await p.evaluate(async (body) => {
        const res = await fetch("/api/people", { method: "POST", body: JSON.stringify(body) });
        return (await res.json()).password;
      }, { name: person, email: `${person.toLowerCase()}@example.com` });
      const q = await page(options);
      await q.goto(url);
      await q.fill("#gate-form [name=email]", `${person.toLowerCase()}@example.com`);
      await q.fill("#gate-form [name=password]", password);
      await q.click("#gate-form [type=submit]");
      await q.fill("#gate-form [name=current]", password);
      await q.fill("#gate-form [name=next]", "password2");
      await q.click("#gate-form [type=submit]");
      await q.waitForSelector("body:not(.gated) main h1");
      return q;
    };
    await steps({ p, page, url, setup, join, db, look });
    assert.deepEqual(errors, []);
  });
}
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

module.exports = { browserTest, until, fits, assert };

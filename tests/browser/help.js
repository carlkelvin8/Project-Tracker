/* A tracker with its own empty database, and a real browser pointed at it. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { chromium } = require("playwright");
const { createApp } = require("../../server.js");
const { freshDatabase } = require("../help/database.js");
const { fakeMail } = require("../help/mail.js");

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

/* `ai` stands in for the AI service, as ai.js would give it. */
function browserTest(name, steps, { ai } = {}) {
  test(name, { timeout: 60000 }, async (t) => {
    const { db, look } = freshDatabase();
    const { mail, outbox } = fakeMail();
    const server = http.createServer(createApp({ db, setupCode: "abc", mail, ai }).handler);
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
    const page = async ({ slow, guide, ...options } = {}) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
      const p = await context.newPage();
      /* The first-visit guide would cover the page. It has a test of its own. */
      if (!guide) await context.addInitScript(() => (Storage.prototype.getItem = new Proxy(Storage.prototype.getItem, {
        apply: (get, store, [key]) => (key.startsWith("izipcore-tour:") ? "seen" : Reflect.apply(get, store, [key])),
      })));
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
    await steps({ p, page, url, setup, join, db, look, mail, outbox });
    assert.deepEqual(errors, []);
  });
}
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/* Words that are too close in color to what is behind them: 4.5 to 1, or 3 to 1 when they are large */
function faint() {
  const parse = (color) => {
    const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number);
    return [r, g, b, a];
  };
  const over = ([r, g, b, a], back) => [r, g, b].map((v, i) => v * a + back[i] * (1 - a));
  const light = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (el) => {
    const layers = [];
    for (let at = el; at; at = at.parentElement) {
      const color = parse(getComputedStyle(at).backgroundColor);
      layers.push(color);
      if (color[3] === 1) break;
    }
    return layers.reverse().reduce((back, layer) => over(layer, back), [255, 255, 255]);
  };
  const within = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
  const found = [];
  const look = (el, style, words) => {
    const back = behind(el);
    const [a, b] = [light(over(parse(style.color), back)), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && style.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) found.push(`${ratio.toFixed(2)} ${el.tagName}.${el.className} "${words.trim().slice(0, 30)}"`);
  };
  let seen = 0;
  for (const el of within.querySelectorAll("*")) {
    if (!el.checkVisibility() || el.closest(".sr-only, .skip, option") || el.matches("[type=radio], [type=checkbox]")) continue;
    const words = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("").trim() || el.value;
    if (words && typeof words === "string") { look(el, getComputedStyle(el), words); seen++; }
    if (el.placeholder) look(el, getComputedStyle(el, "::placeholder"), el.placeholder);
  }
  return { seen, found };
}

module.exports = { browserTest, until, fits, faint, assert };

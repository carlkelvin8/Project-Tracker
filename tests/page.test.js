/* The files of the page: every one is served, loaded, and kept for when the server is out of reach. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PUBLIC = path.join(__dirname, "../public");
const [html, stop, help] = ["index.html", "stop.html", "help.html"].map((name) => fs.readFileSync(path.join(PUBLIC, name), "utf8"));
const usedIn = (page) => [...page.matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g)].map((m) => m[1]);
const used = usedIn(html);

test("what the page loads is kept by the worker, and everything there is gets loaded", () => {
  const worker = fs.readFileSync(path.join(PUBLIC, "sw.js"), "utf8");
  const kept = JSON.parse(/const PAGE = (\[[^\]]+\])/.exec(worker)[1]);
  const files = ["", "kinds/", "areas/"].flatMap((folder) => fs.readdirSync(path.join(PUBLIC, folder)).filter((name) => /\.(js|css)$/.test(name)).map((name) => folder + name)).filter((name) => name !== "sw.js");
  assert.deepEqual([...new Set([...used, ...usedIn(stop), ...usedIn(help)])].sort(), files.sort());
  for (const name of used) assert.ok(kept.includes(name), `${name} is not in PAGE of sw.js`);
  for (const name of kept.filter((n) => n !== "./")) assert.ok(fs.existsSync(path.join(PUBLIC, name)), name);
});

test("no script or handler inside the page itself, which the browser is told to refuse", () => {
  for (const page of [html, stop, help]) assert.doesNotMatch(page, /<script(?! src=)|\son[a-z]+="/);
});

/* Every page of every area, with a record of each kind on it: it can be read in both themes, fits on a phone, and its
   form opens. New areas and kinds are covered without a change here. */
const { browserTest, until, fits, faint, assert } = require("./help.js");
const { sample } = require("../help/sample.js");
const K = require("../../public/kinds.js");

for (const colorScheme of ["light", "dark"]) {
  browserTest(`every area and kind in the ${colorScheme} theme, and on a phone`, async ({ p, setup, db }) => {
    await p.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await setup();
    await p.evaluate(() => fetch("/api/people/1/positions", { method: "POST", body: JSON.stringify({ positions: ["ceo", "cfo"] }) }));
    await p.evaluate(() => fetch("/api/changes", { method: "POST", body: JSON.stringify({ ops: [{ type: "project", row: { id: "p", name: "Site" } }] }) }));
    const ids = {};
    for (const kind of Object.keys(K.KINDS)) ids[kind] = await db.write((t) => sample(t, kind));
    await p.reload();
    await p.waitForSelector(".card");
    const pages = await p.evaluate(() => [...document.querySelectorAll("#nav > a[data-area], #nav .nav-group a")].map((a) => a.getAttribute("href")));
    const bad = [];
    const settled = () => until(() => p.locator(".loading").count(), 0);
    const check = async (where) => {
      const { seen, found } = await p.evaluate(faint);
      assert(seen > 2, `${where} is empty`);
      bad.push(...found.map((words) => `${where}: ${words}`));
    };
    const go = async (hash) => {
      await p.evaluate((to) => (location.hash = to), hash);
      await p.waitForTimeout(40);
      await settled();
      assert.equal(await p.locator(".alert[role=alert]").count(), 0, `${hash}: ${await p.locator("main").innerText()}`);
    };
    /* The menu stays in sight, however far down a page someone scrolled. */
    const follows = async (where) => {
      const menu = await p.evaluate(() => {
        scrollTo(0, 100000);
        const { top } = document.querySelector(".side").getBoundingClientRect();
        scrollTo(0, 0);
        return top;
      });
      assert(Math.abs(menu) < 1, `${where}: the menu scrolls away, to ${menu}`);
    };
    const seen = new Set();
    for (const first of pages.filter((href) => !["#/people", "#/backups"].includes(href))) {
      await go(first);
      const all = [first, ...(await p.evaluate(() => [...document.querySelectorAll(".sub a:not([aria-current])")].map((a) => a.getAttribute("href"))))];
      for (const href of all) {
        if (href !== first) await go(href);
        seen.add(href);
        await check(href);
        for (const as of await p.evaluate(() => [...document.querySelectorAll("[data-act=show-as]")].map((b) => b.dataset.id).reverse())) {
          await p.click(`[data-act=show-as][data-id=${as}]`);
          await settled();
          await check(`${href} as a ${as}`);
        }
        await follows(href);
        await p.setViewportSize({ width: 390, height: 844 });
        assert(await fits(p), `${href} is too wide for a phone`);
        await follows(`${href} on a phone`);
        await p.setViewportSize({ width: 1280, height: 800 });
      }
    }
    assert(seen.size >= 5, [...seen].join());
    for (const [kind, k] of Object.entries(K.KINDS)) {
      await go(`#/${k.home ?? k.area}/${kind}/${ids[kind]}`);
      const where = `one ${k.one}`;
      await p.waitForSelector(".record h1");
      await p.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
      await check(where);
      await p.setViewportSize({ width: 390, height: 844 });
      assert(await fits(p), `${where} is too wide for a phone`);
      if (await p.locator("[data-act=edit-record]").count()) {
        await p.click("[data-act=edit-record]");
        assert(await p.evaluate(() => document.querySelector("#record-dialog").scrollWidth <= document.querySelector("#record-dialog").clientWidth), `the form of ${where} is too wide`);
        await p.setViewportSize({ width: 1280, height: 800 });
        const tabs = await p.locator("#record-form [role=tab]").count();
        for (let i = 0; i < Math.max(1, tabs); i++) {
          if (tabs) await p.click(`#record-tab-${i}`);
          await check(`form of ${where}, ${i}`);
        }
        /* A compact form, never a long one */
        const height = await p.evaluate(() => document.querySelector("#record-dialog").scrollHeight);
        assert(height <= 760, `the form of ${where} is ${height} pixels high`);
        await p.click("#record-form [data-act=close]");
      }
      await p.setViewportSize({ width: 1280, height: 800 });
    }
    assert.deepEqual(bad, []);
  });
}

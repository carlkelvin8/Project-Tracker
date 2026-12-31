const { browserTest, until, faint, assert } = require("./help.js");

const theme = (p) => p.evaluate(() => document.documentElement.dataset.theme);
const pick = (p, name) => p.click(`.theme label:has-text("${name}")`);

browserTest("light or dark: as the device is, or as picked", async ({ p, page, url, setup }) => {
  await p.emulateMedia({ colorScheme: "dark" });
  /* Already dark when there is nothing on the page yet */
  await p.addInitScript(() => {
    new MutationObserver((_, seen) => {
      if (!document.body) return;
      window.first = document.documentElement.dataset.theme;
      seen.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await setup();
  assert.equal(await p.evaluate(() => window.first), "dark");
  assert.equal(await p.isChecked('[name=theme][value=""]'), true);
  await p.emulateMedia({ colorScheme: "light" });
  await until(() => theme(p), "light");

  await pick(p, "Dark");
  assert.equal(await theme(p), "dark");
  const bar = () => p.evaluate(() => [document.querySelector("meta[name=theme-color]").content,
    getComputedStyle(document.documentElement).getPropertyValue("--sheet").trim()]);
  assert.equal(new Set(await bar()).size, 1, "the bar around the page has the color of the menu");
  const other = await p.context().newPage();
  await other.goto(url);
  assert.equal(await theme(other), "dark", "kept");
  await other.waitForSelector("#who:has-text('Ana')");
  await pick(other, "Light");
  await until(() => theme(p), "light");
  assert.equal(await p.isChecked("[name=theme][value=light]"), true);
  assert.equal(new Set(await bar()).size, 1);
  await pick(p, "Auto");
  await p.emulateMedia({ colorScheme: "dark" });
  await until(() => theme(p), "dark");

  /* Paper stays white */
  await p.emulateMedia({ media: "print", colorScheme: "dark" });
  assert.deepEqual(await p.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]),
    ["rgb(255, 255, 255)", "rgb(11, 16, 41)"]);

  const phone = await page({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
  await phone.goto(url);
  await phone.waitForSelector("#gate-form");
  assert.equal(await theme(phone), "dark", "before signing in too");
});

for (const colorScheme of ["light", "dark"]) {
  browserTest(`everything can be read in the ${colorScheme} theme`, async ({ p, setup, join }) => {
    await p.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const bad = [];
    const check = async (where) => {
      const { seen, found } = await p.evaluate(faint);
      assert(seen > 2, `${where} is empty`);
      bad.push(...found.map((words) => `${where}: ${words}`));
    };
    await setup();
    assert.equal(await theme(p), colorScheme);
    await check("first");
    await p.click("[data-act=example]");
    await p.waitForSelector(".card");
    await check("toast and overview");
    const q = await join("Ben");
    /* One task in each state, late ones, a comment for Ana, and time spent */
    await q.evaluate(async () => {
      const { tasks } = await (await fetch("/api/state")).json();
      const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
      const ops = ["todo", "doing", "review", "done"].flatMap((status, i) => [0, 1].map((late) => {
        const { log, files, time, spent, ...row } = tasks[i * 2 + late];
        return { type: "task", comments: ["@Ana look"], row: { ...row, status, priority: late ? "high" : "low", start: day(-9), due: day(late ? -2 : 1), estimate: 60 } };
      }));
      const res = await fetch("/api/changes", { method: "POST", body: JSON.stringify({ ops }) });
      if (!res.ok) throw new Error(await res.text());
    });
    await until(() => p.textContent("#bell-count"), "8");
    const project = await p.getAttribute(".card", "href");
    const headings = new Set();
    const views = ["#/", project, project.replace("/p/", "/r/"), "#/inbox", "#/mine", "#/tasks", "#/calendar", "#/timeline", "#/time", "#/people", "#/backups"];
    for (const view of views) {
      await p.evaluate((hash) => (location.hash = hash), view);
      await p.waitForTimeout(60);
      headings.add(view.slice(0, 4) + (await p.textContent("main h1")));
      await check(view);
    }
    assert.equal(headings.size, views.length);
    await p.evaluate((hash) => (location.hash = hash), project);
    await p.click(".task-title");
    for (const tab of ["notes", "checklist", "links", "activity", "time"]) {
      await p.click(`#tab-${tab}`);
      if (tab === "checklist") await p.click("[data-act=add-item]");
      await check(`task, ${tab}`);
    }
    await p.click("#task-form [data-act=close]");
    await p.click("[data-act=edit-project]");
    await check("project form");
    await p.click("#project-form [data-act=close]");
    await p.evaluate(() => (location.hash = "#/people"));
    await p.click("[data-act=positions]");
    await check("positions form");
    await p.click("#positions-form [data-act=close]");
    await p.click("[data-act=password]");
    await check("password form");
    assert.deepEqual(bad, []);
  });
}

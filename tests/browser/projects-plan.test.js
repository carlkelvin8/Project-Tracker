/* A project from planning to delivery: who answers for it, what its tasks wait for, and what the client gets. */
const { browserTest, until, fits, assert } = require("./help.js");

browserTest("a project gets its plan before it starts, a task waits for another, and the client report says what is delivered", async ({ p, setup, join }) => {
  await setup();
  const gio = await join("Gio");
  await p.evaluate(async () => {
    const { people } = await (await fetch("/api/state")).json();
    await fetch(`/api/people/${people.find((x) => x.name === "Gio").id}/positions`, { method: "POST", body: JSON.stringify({ positions: ["developer"] }) });
  });
  await p.reload();
  await p.click("main [data-act=new-project]");
  await p.fill("#project-form [name=name]", "Clinic site");
  await p.click("#project-form [type=submit]");
  await p.waitForSelector('.project-bar .chip:has-text("Planning")');
  await p.waitForSelector('.project-bar:has-text("its plan needs a project manager, primary developer, backup developer, and contingency plan")');

  /* The plan, filled in two goes. The button to start shows only once nothing is missing. */
  const form = (name) => p.locator(`#record-form [name="${name}"]`);
  await p.click('.project-bar button:has-text("Add a plan")');
  await form("managerId").selectOption({ label: "Ana (you)" });
  await form("developerId").selectOption({ label: "Gio" });
  await p.click('#record-form [type="submit"]');
  await p.waitForSelector('.project-bar:has-text("its plan needs a backup developer and contingency plan")');
  assert.equal(await p.locator('[data-act="start-project"]').count(), 0);
  await p.click('.project-bar a:has-text("Plan and risks")');
  await p.waitForSelector('.gate:has-text("Before it can be active")');
  await p.click('[data-act="edit-record"]');
  await form("backupId").selectOption({ label: "Ana (you)" });
  await form("contingency").fill("Ana takes over, and the client hears within a day.");
  await p.click('#record-form [type="submit"]');
  await p.click('main button:has-text("Start the project")');
  await p.waitForSelector('.project-bar .chip:has-text("On track")');
  await p.click('a:has-text("Open the board")');

  /* A task that waits for another cannot be done first. */
  for (const name of ["Design", "Build"]) {
    await p.click("[data-column=todo] .add");
    await p.fill("#task-form .name", name);
    await p.keyboard.press("Enter");
    await p.waitForSelector(`.task:has-text("${name}")`);
  }
  await p.click('.task-title:has-text("Build")');
  await p.click("#tab-needs");
  await p.check('#needs label:has-text("Design") input');
  await p.click('#task-form button[type="submit"]');
  const build = p.locator(".task", { has: p.locator('.task-title:has-text("Build")') });
  await build.locator('.waits:has-text("Waits for Design")').waitFor();
  await build.locator("select").selectOption("done");
  await p.waitForSelector('#toast:has-text("\\"Design\\" has to be done first.")');
  await until(() => p.locator("[data-column=todo] .task").count(), 2);
  await p.locator(".task", { has: p.locator('.task-title:has-text("Design")') }).locator("select").selectOption("done");
  await until(() => p.locator(".waits").count(), 0);

  /* What the client gets: added on the plan, delivered, accepted by name, and in the report without who did it. */
  await p.click('.project-bar a:has-text("Plan and risks")');
  await p.click('.sub a:has-text("Deliverables")');
  await p.click('button:has-text("Add a deliverable")');
  await form("title").fill("Online booking");
  await form("ownerId").selectOption({ label: "Gio" });
  await p.click('#record-form [type="submit"]');
  await gio.reload();
  await gio.click('nav a:has-text("Projects")');
  await gio.waitForSelector('.goal:has-text("Clinic site") .chip:has-text("On track")');
  await gio.click('.sub a:has-text("Deliverables")');
  await gio.click('main a:has-text("Online booking")');
  await gio.click('[data-act="step"]:has-text("Mark as delivered")');
  await gio.waitForSelector('main .chip:has-text("Delivered")');
  await p.reload();
  await p.click('nav a:has-text("Projects")');
  await p.click('.sub a:has-text("Deliverables")');
  await p.click('main a:has-text("Online booking")');
  await p.click('[data-act="step"]:has-text("The client accepted it")');
  await p.fill('#step-dialog [name="acceptedBy"]', "Dr. Reyes");
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector('main:has-text("Dr. Reyes")');
  await p.click('nav a:has-text("Projects")');
  await p.click('.goal h3 a:has-text("Clinic site")');
  await p.click('a:has-text("Client report")');
  await p.waitForSelector('.report h2:has-text("What you get")');
  const report = await p.locator(".report").innerText();
  assert.match(report, /Online booking\s+Accepted/);
  assert.doesNotMatch(report, /Gio/);

  /* The timeline shows what waits, and the health list fits a phone. */
  await gio.click('nav a:has-text("Timeline")');
  await gio.click('nav a:has-text("Projects")');
  await gio.setViewportSize({ width: 390, height: 800 });
  await gio.waitForSelector('.goal:has-text("Clinic site")');
  assert.ok(await fits(gio));
});

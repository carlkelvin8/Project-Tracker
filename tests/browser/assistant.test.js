/* The assistant in a browser: the tasks a person may ask for, answers from the records and from an AI, a draft email that
   waits to be sent the usual way, and choosing the model. */
const { browserTest, until, fits, faint, assert } = require("./help.js");

const ai = {
  models: async () => [{ id: "model-a", name: "Model A" }],
  write: async ({ model }) => ({ text: "## Look first\n- **Site** has no plan.\n- Ask <script>alert(1)</script> nothing.", model }),
  reasonOf: (error) => error.message,
};

browserTest("people ask the assistant for what they may see, and an AI writes once an admin picks a model", async ({ p, setup, join, look }) => {
  await setup();
  const mia = await join("Mia");
  const dana = await join("Dana");
  await p.evaluate(async () => {
    const call = async (path, body) => (await fetch(path, { method: "POST", body: JSON.stringify(body) })).json();
    const state = await (await fetch("/api/state")).json();
    const id = (name) => state.people.find((x) => x.name === name).id;
    await call(`/api/people/${id("Mia")}/positions`, { positions: ["cmo"] });
    await call(`/api/people/${id("Dana")}/positions`, { positions: ["developer"] });
    await call("/api/changes", { ops: window.Store.diff(state, window.Store.saveProject(state, { id: "site", name: "Site" })) });
    const company = (await call("/api/records/companies", { name: "Smile <b>Corner</b>" })).id;
    await call("/api/records/contacts", { name: "Lea Santos", callName: "Dr. Santos", companyId: company, email: "lea@smile.test" });
    await call("/api/records/deals", { title: "Booking system", companyId: company, nextOn: "2026-01-05", nextStep: "Call her" });
  });
  await look("update projects set phase = 'active' where id = 'site'");
  for (const q of [p, mia, dana]) await q.reload();

  const asks = (q) => q.locator(".asks button b").allInnerTexts();
  await dana.click('#nav a[data-area="assistant"]');
  await dana.waitForSelector(".asks button");
  assert.deepEqual(await asks(dana), ["What slows us down", "Project risks", "Sum up a meeting"]);

  await mia.click('#nav a[data-area="assistant"]');
  await mia.click('.asks button:has-text("Who to follow up")');
  await mia.waitForSelector('.answer[open] .written li:has-text("Smile <b>Corner</b>: Booking system")');
  await mia.waitForSelector('.answer[open] .chip:text-is("From the records")');

  /* An email: whom, what for, and a line about them */
  await mia.click('.asks button:has-text("Draft an email")');
  await mia.click("#step-dialog [data-find=contactId]");
  await mia.click("#found-contactId li:has-text('Lea Santos')");
  await mia.click('#step-dialog label:has-text("Ask for a meeting")');
  await mia.fill("#step-dialog [name=about]", "I saw your new branch.");
  await mia.click("#step-dialog [type=submit]");
  await until(() => mia.locator("dialog[open]").count(), 0);
  await mia.waitForSelector('.answer[open] h2:has-text("Draft an email: Lea Santos")');
  await mia.click('.answer[open] button:has-text("Save as a draft email")');
  await mia.waitForSelector('h1:has-text("A short meeting about Smile")');
  await mia.waitForSelector('.chip:text-is("Draft")');

  /* Only an admin or an approver chooses the model. */
  await p.click('#nav a[data-area="assistant"]');
  await p.waitForSelector('.assist-state:has-text("until a model is chosen")');
  assert.equal(await mia.locator('[data-act="assist-model"]').count(), 0);
  await p.click('[data-act="assist-model"]');
  await p.click('#step-dialog label:has-text("Model A")');
  await p.click("#step-dialog [type=submit]");
  await p.waitForSelector('.assist-state:has-text("AI writing is on. 40 of 40")');

  await p.click('.asks button:has-text("Project risks")');
  await p.fill("#step-dialog [name=focus]", "Plans");
  await p.click("#step-dialog [type=submit]");
  await until(() => p.locator("dialog[open]").count(), 0);
  await p.waitForSelector('.answer[open] .chip:text-is("Written by AI")');
  await p.waitForSelector('.answer[open] .written h3:text-is("Look first")');
  assert.equal(await p.locator(".answer[open] .written b").innerText(), "Site");
  assert.match(await p.locator(".answer[open] .written").innerText(), /<script>alert\(1\)<\/script>/);
  assert.equal(await p.locator(".answer[open] .written script").count(), 0);

  const bad = [];
  for (const colorScheme of ["light", "dark"]) {
    await p.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const width of [1280, 390]) {
      await p.setViewportSize({ width, height: 844 });
      assert(await fits(p), `too wide at ${width}`);
      bad.push(...(await p.evaluate(faint)).found.map((words) => `${colorScheme} ${width}: ${words}`));
    }
    await p.click('.asks button:has-text("Draft an email")');
    await p.waitForSelector("#step-dialog[open]");
    assert(await fits(p), "the form is too wide for a phone");
    bad.push(...(await p.evaluate(faint)).found.map((words) => `${colorScheme} form: ${words}`));
    await p.click('#step-dialog [data-act="close"]');
  }
  assert.deepEqual(bad, []);

  await p.click('.answer[open] button:has-text("Delete")');
  await p.waitForSelector('.blank:has-text("Nothing asked yet")');
}, { ai });

/* Erasing a contact's data from their page, and finding someone by their address under Settings. */
const { browserTest, assert, until } = require("./help.js");

browserTest("an admin erases a contact from their page, after seeing what would go and typing to confirm", async ({ p, setup }) => {
  await setup();
  const id = await p.evaluate(async () => {
    const post = async (url, body) => (await fetch(url, { method: "POST", body: JSON.stringify(body) })).json();
    const company = (await post("/api/records/companies", { name: "Santos Dental Clinic" })).id;
    const contact = (await post("/api/records/contacts", { name: "Maria Santos", companyId: company, email: "maria@santos.ph", phone: "0917 123 4567" })).id;
    await post("/api/records/activities", { what: "Called Maria Santos", companyId: company, contactId: contact, at: new Date().toISOString(), said: "Reach her at maria@santos.ph" });
    return contact;
  });
  await p.evaluate((n) => (location.hash = `#/sales/contacts/${n}`), id);
  await p.waitForSelector('.plan [data-act="privacy-of"]');
  assert.equal(await p.locator('.plan [data-act="write-email"]').count(), 1, "the other buttons are still there");
  await p.click('.plan [data-act="privacy-of"]');
  await p.waitForSelector('h2:has-text("What would be erased")');
  assert.equal(await p.locator(".record .name").innerText(), "Maria Santos");
  assert(!(await p.evaluate(() => location.href)).includes("maria"), "no name in the address of the page");
  await p.click('[data-act="privacy-erase"]');
  await p.fill("#step-dialog [name=confirm]", "maria");
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector('#step-dialog :text("Type maria@santos.ph to confirm.")');
  assert((await p.evaluate(() => document.querySelector("#step-dialog").scrollHeight)) <= 760);
  await p.fill("#step-dialog [name=confirm]", "maria@santos.ph");
  await p.click('#step-dialog [type="submit"]');
  await p.waitForSelector('.notice:has-text("Erased from")');
  await p.waitForSelector('.part:has-text("Erased before")');
  await p.evaluate((n) => (location.hash = `#/sales/contacts/${n}`), id);
  await p.waitForSelector('.record h1:has-text("Erased person")');
  assert.equal(await p.locator('[data-act="privacy-of"]').count(), 0, "nothing left to erase");

  /* By address, from Settings */
  await p.evaluate(() => (location.hash = "#/settings/privacy"));
  await p.fill('[data-find="privacy"] [name=who]', "maria@santos.ph");
  /* What was typed stays when the page is drawn again, as when someone else changes something. */
  await p.evaluate(() => fetch("/api/records/duties", { method: "POST", body: JSON.stringify({ title: "Something new" }) }));
  await p.waitForTimeout(900);
  assert.equal(await p.inputValue('[data-find="privacy"] [name=who]'), "maria@santos.ph");
  await p.click('[data-find="privacy"] [type=submit]');
  await p.waitForSelector('.blank:has-text("Nothing here about them")');
  await p.fill('[data-find="privacy"] [name=who]', "Maria");
  await p.click('[data-find="privacy"] [type=submit]');
  await p.waitForSelector('.alert:has-text("first and last name")');
});

browserTest("members do not see the privacy page", async ({ p, setup, join }) => {
  await setup();
  const ben = await join("Ben");
  await ben.evaluate(() => (location.hash = "#/settings/privacy"));
  await until(async () => ben.locator('[data-find="privacy"]').count(), 0);
  assert.equal(await ben.locator('a[href="#/settings/privacy"]').count(), 0);
});

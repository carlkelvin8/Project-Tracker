/* Loading a starter file from the Settings page. */
const { browserTest, assert } = require("./help.js");

browserTest("an admin picks a starter file under Settings, and hears what came in", async ({ p, setup }) => {
  await setup();
  await p.evaluate(() => (location.hash = "#/settings"));
  const choose = async (data) => {
    const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click('[data-act="starter"]')]);
    await chooser.setFiles({ name: "starter.json", mimeType: "application/json", buffer: Buffer.from(data) });
  };
  await choose("{ not json");
  await p.waitForSelector('#toast:has-text("could not be read")');
  await choose(JSON.stringify({ markets: [{ name: "Bakeries", rank: 1 }], products: [{ name: "Order book" }, { name: "Stock list" }] }));
  await p.waitForSelector('#toast:has-text("Added 1 market and 2 products.")');
  await choose(JSON.stringify({ markets: [{ name: "Bakeries" }] }));
  await p.waitForSelector('#toast:has-text("Nothing was added. 1 there already.")');
  assert.equal(await p.locator("dialog[open]").count(), 0);
});

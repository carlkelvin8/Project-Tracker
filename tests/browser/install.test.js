const { browserTest, until, assert } = require("./help.js");

browserTest("installable, opens without the server, and notifies outside the page", async ({ p, setup, join }) => {
  await setup();
  const cdp = await p.context().newCDPSession(p);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter((e) => e.errorId !== "in-incognito"), []);

  await until(() => p.context().serviceWorkers().length, 1);
  const [worker] = p.context().serviceWorkers();
  await until(() => p.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  /* The test browser cannot show notifications, so this notes what would have been shown. */
  await worker.evaluate(() => {
    self.shown = [];
    ServiceWorkerRegistration.prototype.showNotification = async (title, { body }) => self.shown.push(`${title}: ${body}`);
  });
  const shown = () => worker.evaluate(() => self.shown.join());
  await p.evaluate(() => {
    Object.defineProperty(document, "hidden", { get: () => true });
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
  });
  const q = await join("Ben");
  const say = (id, comment) => q.evaluate(([id, comment]) => fetch("/api/changes", { method: "POST", body: JSON.stringify({ ops: [
    { type: "project", row: { id, name: "Site" } }, { type: "task", row: { id, projectId: id, title: "Launch" }, comments: [comment] }] }) }), [id, comment]);
  /* Not while the tracker is in front of them in some window */
  await say("a", "@Ana one");
  await until(() => p.textContent("#bell-count"), "1");
  await p.waitForTimeout(300);
  assert.equal(await shown(), "");
  await worker.evaluate(() => (Clients.prototype.matchAll = async () => []));
  await say("b", "@Ana two");
  await until(shown, 'Ben mentioned you in "Launch": @Ana two');

  /* What is kept on the device: the page, and nothing from the projects */
  const kept = await worker.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).map((r) => new URL(r.url).pathname));
  assert(kept.includes("/app.js"));
  assert(!kept.some((path) => path.startsWith("/api")));
  await p.context().setOffline(true);
  await p.reload();
  await p.waitForSelector("text=The server is not answering");
  await p.context().setOffline(false);
  await p.waitForSelector(".card");
});

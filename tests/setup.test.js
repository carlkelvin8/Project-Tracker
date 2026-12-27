const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseEnv } = require("node:util");
const { newEnough } = require("../start.js");
const { candidates, withSetting, useFolder, FOLDER } = require("../setup.js");
const { createBackups } = require("../backups.js");
const { start } = require("./help/tracker.js");

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("which Node versions are new enough", () => {
  assert.deepEqual(["18.20.4", "22.9.0", "22.15.1", "22.16.0", "24.0.0"].map(newEnough), [false, false, false, true, true]);
});

test("the choice is saved so that Node reads the same path back, and other settings stay", () => {
  for (const dir of ["G:\\My Drive\\new folder", "/Users/ana/Ana's Drive", '/a "b" #c', "/x/$HOME"]) {
    const once = withSetting("PORT=4000\r\nBACKUP_DIR=old\r\n", "BACKUP_DIR", dir);
    assert.deepEqual({ ...parseEnv(withSetting(once, "BACKUP_DIR", dir)) }, { PORT: "4000", BACKUP_DIR: dir });
  }
});

test("finds synced folders in the home folder", (t) => {
  const home = folder(t);
  fs.mkdirSync(path.join(home, "Google Drive"));
  fs.mkdirSync(path.join(home, "Library/CloudStorage/GoogleDrive-x/My Drive"), { recursive: true });
  assert.deepEqual(candidates({ home, platform: "darwin", env: {} }).slice(0, 2),
    [path.join(home, "Google Drive"), path.join(home, "Library/CloudStorage/GoogleDrive-x/My Drive")]);
});

test("moving to a new folder brings the earlier backups, and doing it twice changes nothing", async (t) => {
  const home = folder(t);
  const from = path.join(home, "backups");
  const { admin } = await start(t, { file: path.join(home, "t.db"), backupDir: from });
  const { data } = await admin("POST", "/api/backups");
  const drive = path.join(home, "My Drive");
  fs.mkdirSync(drive);
  const envFile = path.join(home, ".env");
  const first = useFolder(`"${drive}"`, { envFile, from });
  assert.deepEqual(first, { dir: path.join(drive, FOLDER), copied: 1 });
  assert.deepEqual(fs.readdirSync(first.dir), [data.backups[0].name]);
  assert.equal(useFolder(first.dir, { envFile, from: first.dir }).dir, first.dir);
  assert.equal(parseEnv(fs.readFileSync(envFile, "utf8")).BACKUP_DIR, first.dir);
});

test("a folder that is not there is refused and saves nothing", (t) => {
  const home = folder(t);
  const envFile = path.join(home, ".env");
  assert.throws(() => useFolder(path.join(home, "nope"), { envFile, from: home }), /no folder/);
  assert.equal(fs.existsSync(envFile), false);
});

test("an unplugged drive is reported, not made again on the wrong disk", (t) => {
  const dir = path.join(folder(t), "drive", FOLDER);
  const backups = createBackups({ db: {}, dir, file: "" });
  assert.ok(backups.problem());
  assert.equal(fs.existsSync(path.dirname(dir)), false);
});

/* npm run setup: picks a folder for the backups that is not on the same disk as the data. */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline/promises");
const { inspect, readName } = require("./backups.js");

const FOLDER = "IzipCore Tracker Backups";

const inside = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => !e.name.startsWith(".") && (e.isDirectory() || e.isSymbolicLink()))
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
};
const isFolder = (dir) => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

/* Synced folders first, then other drives. */
function candidates({ home = os.homedir(), platform = process.platform, env = process.env } = {}) {
  const synced = [
    env.OneDrive, ...["Google Drive", "My Drive", "OneDrive", "Dropbox"].map((name) => path.join(home, name)),
    ...inside(path.join(home, "Library", "CloudStorage")).map((dir) => (isFolder(path.join(dir, "My Drive")) ? path.join(dir, "My Drive") : dir)),
  ];
  const drives = [];
  if (platform === "win32") {
    for (const letter of "DEFGHIJKLMNOPQRSTUVWXYZ") {
      const root = `${letter}:\\`;
      if (isFolder(`${root}My Drive`)) synced.push(`${root}My Drive`);
      else drives.push(root);
    }
  } else {
    const user = path.basename(home);
    drives.push(...inside("/Volumes").filter((dir) => fs.realpathSync(dir) !== "/"), ...inside(`/media/${user}`), ...inside(`/run/media/${user}`));
  }
  return [...new Set([...synced, ...drives].filter((dir) => dir && isFolder(dir)))];
}

/* Sets one line of a .env file and leaves the others. */
function withSetting(text, key, value) {
  const quote = ["'", "`", '"'].find((q) => !value.includes(q));
  if (!quote || /[\r\n]/.test(value)) throw new Error("That folder's name has characters that cannot be saved.");
  const lines = text.split(/\r?\n/).filter((line) => line.trim() && !new RegExp(`^\\s*(export\\s+)?${key}\\s*=`).test(line));
  return [...lines, `${key}=${quote}${value}${quote}`, ""].join("\n");
}

/* Makes the folder, proves it can be written to, saves the choice, and brings the earlier backups along. */
function useFolder(chosen, { envFile, from }) {
  const typed = chosen.trim().replace(/^(["'])(.*)\1$/, "$2").replace(/^~(?=$|[\\/])/, os.homedir());
  const parent = path.resolve(typed);
  if (!typed || !isFolder(parent)) throw new Error(`There is no folder at ${parent}. Check the name, and that the drive is plugged in.`);
  const dir = path.basename(parent) === FOLDER ? parent : path.join(parent, FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  const trial = path.join(dir, `.trial-${process.pid}`);
  fs.writeFileSync(trial, "ok");
  fs.rmSync(trial);

  let copied = 0;
  if (isFolder(from) && fs.realpathSync(from) !== fs.realpathSync(dir)) {
    for (const name of fs.readdirSync(from).filter(readName)) {
      const target = path.join(dir, name);
      if (fs.existsSync(target)) continue;
      fs.copyFileSync(path.join(from, name), `${target}.partial`);
      inspect(`${target}.partial`);
      fs.renameSync(`${target}.partial`, target);
      copied += 1;
    }
  }
  const old = fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : "";
  fs.writeFileSync(envFile, withSetting(old, "BACKUP_DIR", dir));
  return { dir, copied };
}

async function main(given) {
  const file = process.env.DB_FILE || path.join(__dirname, "data", "tracker.db");
  const from = process.env.BACKUP_DIR || path.join(path.dirname(file), "backups");
  console.log(`Node ${process.versions.node} is fine.`);
  console.log(`Backups go to ${from} now.\n`);
  let chosen = given;
  if (!chosen) {
    const found = candidates();
    if (found.length) {
      console.log("Where should they go? These were found:");
      found.forEach((dir, i) => console.log(`  ${i + 1}. ${dir}`));
    } else console.log("No synced folder or other drive was found.");
    const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
    ask.on("SIGINT", () => process.exit(1));
    const answer = (await ask.question(`Type ${found.length ? "a number, or " : ""}the full path of a folder. Press Enter to change nothing: `)).trim();
    ask.close();
    if (!answer) return console.log("Nothing changed.");
    chosen = found[Number(answer) - 1] ?? answer;
  }
  try {
    const { dir, copied } = useFolder(chosen, { envFile: path.join(__dirname, ".env"), from });
    console.log(`\nBackups will go to ${dir}`);
    if (copied) console.log(`Copied the ${copied} made so far. The old ones are still in ${from}`);
    console.log("Start the tracker with npm start. If it is running, stop it first.");
  } catch (error) {
    console.error(`\nNothing was saved. ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { main, candidates, withSetting, useFolder, FOLDER };

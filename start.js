/* The way in for every command: checks Node, reads .env, then runs what was asked.
   The check has to work on an old Node, so nothing newer than that comes before it. */
"use strict";
var NEEDS = [22, 16];
function newEnough(version) {
  var parts = version.split(".").map(Number);
  return parts[0] > NEEDS[0] || (parts[0] === NEEDS[0] && parts[1] >= NEEDS[1]);
}
if (require.main === module) {
  if (!newEnough(process.versions.node)) {
    console.error("The tracker needs Node " + NEEDS.join(".") + " or later. This computer has " + process.versions.node + ".");
    console.error("Install the LTS version from https://nodejs.org, open a new terminal, and run this again.");
    process.exit(1);
  }
  /* Node still calls its SQLite experimental, and says so on every start. */
  var warn = process.emitWarning;
  process.emitWarning = function (warning) {
    if (!/SQLite is an experimental/.test(String(warning))) warn.apply(process, arguments);
  };
  var env = require("path").join(__dirname, ".env");
  if (require("fs").existsSync(env)) process.loadEnvFile(env); /* What the terminal sets wins over the file. */
  try {
    require("pg");
  } catch (error) {
    console.error("Run npm install in this folder first.");
    process.exit(1);
  }
  require("./commands.js").main(process.argv.slice(2));
}
module.exports = { newEnough: newEnough };

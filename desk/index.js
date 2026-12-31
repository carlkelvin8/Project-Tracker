/* Puts together what can be done with the company's records inside one transaction. Each module in here gets `t`, all
   that there is, and adds to it. Under `kinds` it says what a kind needs beyond the usual:
     columns                  more to read with each row, as SQL
     page(row, { user })      more to send with its page
     before, after            around saving
     steps, afterStep         around a step to another status, by the name of the step
   Under `counts` it says what can be counted from its records: see desk/period.js. `reads` and `writes` have what else the page asks for, at /api/more/ and their name: (user, input) => an answer. */
"use strict";
const { records } = require("./records.js");

const MODULES = [require("./period.js"), require("./organization.js"), require("./reminders.js"), require("./readiness.js"), require("./products.js"), require("./sales.js"), require("./marketing.js")];
/* Tables that are not kinds of records, for backups. The first list comes back when a backup is restored in the app;
   the second stays as it is, like accounts, so that nobody gets back a right that was taken away. */
const EXTRA = ["moves", "remarks", "approvals"];
const STAYS = ["positions", "rights", "holds", "settings"];

function desk(t) {
  const special = {};
  t.reads = {};
  t.writes = {};
  t.counts = {};
  Object.assign(t, records(t, special));
  for (const module of MODULES) {
    const { kinds = {}, reads = {}, writes = {}, counts = {}, ...more } = module(t);
    Object.assign(special, kinds);
    Object.assign(t.reads, reads);
    Object.assign(t.writes, writes);
    for (const [area, list] of Object.entries(counts)) for (const [name, sql] of Object.entries(list)) t.counts[name] = { area, sql };
    Object.assign(t, more);
  }
  /* Modules add to this what a restored backup must not set off, like emails that were sent since. */
  t.afterRestore = async () => {
    for (const work of Object.values(special).map((s) => s.afterRestore).filter(Boolean)) await work();
  };
  return t;
}

module.exports = { desk, EXTRA, STAYS };

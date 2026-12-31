/* Puts together what can be done with the company's records inside one transaction. Each module in here gets `t`, all
   that there is, and adds to it. Under `kinds` it says what a kind needs beyond the usual:
     columns                  more to read with each row, as SQL
     page(row, { user })      more to send with its page
     before, after            around saving
     always()                 after one was added, changed, deleted or put back
     steps, afterStep         around a step to another status, by the name of the step
     words(row), quiet(row)   what people read under its name when they are told of it, and whether they are not
     aroundRestore            before a backup is restored; gives back what to do after, so that nothing starts that should not
   `everyDay` runs once a day, and `soon` every few minutes while someone has the tracker open: { due: whether there is something to do, work }.
   Under `measures` it says what the tracker can count for one person: by name, a query for (day, person, value).
   Under `gauges` it has what goals and the dashboard count for the company: by the names in K.GAUGES, (from, to) => a number.
   Under `counts` it says what can be counted from its records: see desk/period.js. `reads` and `writes` have what else the page asks for, at /api/more/ and their name: (user, input) => an answer. */
"use strict";
const { records } = require("./records.js");

const MODULES = [require("./period.js"), require("./organization.js"), require("./reminders.js"), require("./office.js"), require("./reports.js"), require("./readiness.js"), require("./products.js"), require("./sales.js"), require("./marketing.js"), require("./email.js"), require("./goals.js"), require("./projects.js"), require("./quality.js"), require("./support.js"), require("./finance.js"), require("./pay.js"), require("./dashboard.js"), require("./assistant.js"), require("./starter.js"), require("./privacy.js")];
/* Tables that are not kinds of records, for backups. The first list comes back when a backup is restored in the app;
   the second stays as it is, like accounts, so that nobody gets back a right that was taken away. */
const EXTRA = ["moves", "remarks", "approvals", "receipts", "attendance", "movements", "invoice_numbers", "assistant_answers"];
const STAYS = ["positions", "rights", "holds", "settings"];

function desk(t) {
  const special = {};
  t.reads = {};
  t.writes = {};
  t.counts = {};
  t.measures = {};
  t.gauges = {};
  const daily = [];
  const often = [];
  Object.assign(t, records(t, special));
  for (const module of MODULES) {
    const { kinds = {}, reads = {}, writes = {}, counts = {}, measures = {}, gauges = {}, everyDay, soon, ...more } = module(t);
    Object.assign(special, kinds);
    Object.assign(t.reads, reads);
    Object.assign(t.writes, writes);
    for (const [area, list] of Object.entries(counts)) for (const [name, sql] of Object.entries(list)) t.counts[name] = { area, sql };
    Object.assign(t.measures, measures);
    Object.assign(t.gauges, gauges);
    Object.assign(t, more);
    if (everyDay) daily.push(everyDay);
    if (soon) often.push(soon);
  }
  t.everyDay = async () => {
    for (const work of daily) await work();
  };
  t.soonDue = async () => {
    for (const { due } of often) if (await due()) return true;
    return false;
  };
  t.doSoon = async () => {
    for (const { due, work } of often) if (await due()) await work();
  };
  t.aroundRestore = async () => {
    const after = [];
    for (const { aroundRestore } of Object.values(special)) if (aroundRestore) after.push(await aroundRestore());
    return async () => {
      for (const work of after) await work();
    };
  };
  return t;
}

module.exports = { desk, EXTRA, STAYS };

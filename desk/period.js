/* Numbers over time. `spans` is what public/period.js gives.

   What there is to count, each module says under `counts`: by area, and by name, a query for (day, value), or for (day,
   value, channel, campaign) when one of those can have brought it in. Every number on a report, a goal or the dashboard
   comes from these, so that the same name is the same number everywhere. */
"use strict";
const P = require("../public/period.js");
const S = require("../public/store.js");
const K = require("../public/kinds.js");

module.exports = (t) => {
  /* What the page asks for: by day, week, month, quarter or year, up to the one that has `at` */
  const periodOf = (asked) => P.span(asked.get("by"), S.validDate(asked.get("at")) || K.today());
  /* The day of a moment, in the Philippines */
  const day = (column) => `(${column} at time zone '${K.ZONE}')::date`;
  /* Each task that is finished, with the day it last was */
  const finished = `select t.id, ${day("max(l.at::timestamptz)")} as day from tasks t join log l on l.task_id = t.id and l.field = 'status' and l.new = 'done' where t.status = 'done' and t.deleted_at is null group by t.id`;

  /* The rows behind these names, as far as this person can see them */
  function rows(user, names) {
    const seen = names.filter((name) => K.level(user, t.counts[name].area) >= 1);
    return seen.length ? seen.map((name) => `select '${name}' as name, * from (${t.counts[name].sql}) as x (day, value, channel, campaign)`).join(" union all ") : undefined;
  }
  const none = (user, names, zero) => Object.fromEntries(names.filter((name) => K.level(user, t.counts[name].area) >= 1).map((name) => [name, zero()]));

  /* { name: [the sum for each span] }. A name that they may not see is not in it. */
  async function counted(user, names, spans, { where = "true", values = [] } = {}) {
    const found = none(user, names, () => spans.map(() => 0));
    const from = rows(user, names);
    const sums = from ? await t.all(`with spans as (select (s->>0)::integer as n, (s->>1)::date as a, (s->>2)::date as z from jsonb_array_elements(?::jsonb) as s)
      select n, name, sum(value)::float8 as value from (${from}) as e join spans on day between a and z where ${where} group by 1, 2`, JSON.stringify(spans.map((s, i) => [i, s.from, s.to])), ...values) : [];
    for (const { n, name, value } of sums) found[name][n] = value;
    return found;
  }
  /* The same for one stretch of time, or all of it, split by channel or campaign: [{ key, name: sum, … }] */
  async function split(user, names, by, { from = "1900-01-01", to = "2900-01-01", where = "true", values = [] } = {}) {
    const all = rows(user, names);
    const sums = all ? await t.all(`select ${by}::text as key, name, sum(value)::float8 as value from (${all}) as e where day between ?::date and ?::date and ${where} group by 1, 2`, from, to, ...values) : [];
    const found = new Map();
    for (const { key, name, value } of sums) (found.get(key) ?? found.set(key, { key, ...none(user, names, () => 0) }).get(key))[name] = value;
    return [...found.values()];
  }
  async function total(user, names, options) {
    const [row = none(user, names, () => 0)] = await split(user, names, "''", options);
    delete row.key;
    return row;
  }
  return { periodOf, day, finished, counted, split, total };
};

/* Numbers over time. `spans` is what public/period.js gives. */
"use strict";
const P = require("../public/period.js");
const S = require("../public/store.js");
const K = require("../public/kinds.js");

module.exports = (t) => {
  /* What the page asks for: by day, week, month, quarter or year, up to the one that has `at` */
  const periodOf = (asked) => P.span(asked.get("by"), S.validDate(asked.get("at")) || K.today());
  /* The day of a moment, in the Philippines */
  const day = (column) => `(${column} at time zone '${K.ZONE}')::date`;
  /* `text` is a query for a day, a name and a value. Gives { name: [the sum for each span] }. */
  async function over(spans, text, ...values) {
    const rows = await t.all(`with spans as (select (s->>0)::integer as n, (s->>1)::date as a, (s->>2)::date as z from jsonb_array_elements(?::jsonb) as s)
      select n, x.name, sum(x.value)::float8 as value from (${text}) as x (day, name, value) join spans on x.day between a and z group by 1, 2`,
      JSON.stringify(spans.map((s, i) => [i, s.from, s.to])), ...values);
    const found = {};
    for (const { n, name, value } of rows) (found[name] ??= spans.map(() => 0))[n] = value;
    return found;
  }
  return { periodOf, day, over };
};

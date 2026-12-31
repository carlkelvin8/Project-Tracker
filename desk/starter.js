/* A company's own first records, from a file that stays out of the code: an admin loads it. Each record goes through the
   same checks as one typed in, so a file cannot approve anything, and what is there already is skipped. */
"use strict";
const K = require("../public/kinds.js");
const { Refused } = require("../refused.js");
const { noAccess, snake } = require("./records.js");

/* What a file may add, in the order in which they can be used */
const LISTS = ["markets", "products", "pay_plans", "goals"];
const MOST = 100;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

module.exports = (t) => {
  const { get } = t;
  async function starter(user, input) {
    if (user.role !== "admin") throw noAccess();
    if (!object(input)) throw new Refused(400, "That is not a starter file.");
    const { about, settings = {}, ...lists } = input; /* `about` is a note in the file for people. */
    const other = Object.keys(lists).find((key) => !LISTS.includes(key));
    if (other) throw new Refused(400, `A starter file cannot add "${other}". It can add ${LISTS.join(", ")} and settings.`);
    if (!object(settings)) throw new Refused(400, "The settings in the file are not understood.");
    for (const [key, value] of Object.entries(settings)) await t.saveSetting(user, { key, value });
    const added = {};
    let skipped = 0;
    for (const kind of LISTS) {
      const rows = lists[kind] ?? [];
      if (!Array.isArray(rows) || rows.length > MOST || !rows.every(object)) throw new Refused(400, `"${kind}" has to be a list of at most ${MOST}.`);
      const { title, one } = K.KINDS[kind];
      for (const row of rows) {
        const name = String(row[title] ?? "").trim();
        const year = kind === "goals" ? Number(row.year) || 0 : null; /* The same goal can be set again for another year. */
        const there = await get(`select 1 from ${kind} where deleted_at is null and lower(${snake(title)}) = lower(?)${year === null ? "" : ` and year = ${year}`}`, name);
        if (there) {
          skipped += 1;
          continue;
        }
        await t.save(user, kind, row).catch((error) => {
          if (error instanceof Refused) error.message = `The ${one} "${name}": ${error.message}`;
          throw error;
        });
        added[kind] = (added[kind] ?? 0) + 1;
      }
    }
    await t.touched();
    return { added, skipped };
  }
  return { writes: { starter } };
};

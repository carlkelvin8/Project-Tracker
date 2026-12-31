/* Makes a whole row of any kind, with something in every field, and whatever it points to. */
"use strict";
const K = require("../../public/kinds.js");

const VALUES = { text: "Sample", long: "Some words", phone: "0917 000 0000", link: "https://example.com/", date: "2027-01-15",
  moment: "2027-01-15T01:00:00.000Z", money: 150000, number: 3, percent: 25, flag: true, lines: ["One", "Two"], person: 1, people: [1], project: "p" };

let count = 0;
/* `add` puts a row in its table and gives its id. `t` is a transaction of the server's. */
async function sample(t, kind, more = {}, seen = []) {
  const row = {};
  for (const f of Object.values(K.KINDS[kind].fields)) {
    if (f.type === "choice") row[f.name] = f.start ?? f.of[0][0];
    else if (f.type === "many") row[f.name] = f.of.map(([key]) => key);
    else if (f.type === "custom") row[f.name] = f.sample ?? f.start ?? null;
    else if (f.sample !== undefined) row[f.name] = f.sample;
    else if (f.type === "ref") row[f.name] = seen.includes(f.to) || f.to === kind ? null : await sample(t, f.to, {}, [...seen, kind]);
    else row[f.name] = f.type === "email" ? `a${(count += 1)}@sample.test` : VALUES[f.type];
  }
  return t.put({ id: 1 }, kind, { ...row, ...more });
}

module.exports = { sample };

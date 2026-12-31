/* Once a day: tells people what is due, from the fields that have `remind` in the kinds. */
"use strict";
const K = require("../public/kinds.js");
const { snake, dayIn } = require("./records.js");

const LATE = 3; /* Days in which a reminder still goes out, for when the daily run was skipped */
const words = (day, label, at) => `${label} ${at ? K.inWords(at) : new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;

module.exports = (t) => {
  /* Notes them down, and gives those that nobody was reminded of yet. `rows` is a query for kind, id, field, day, before. */
  const fresh = (rows, today) => t.all(`insert into reminders (kind, record_id, field, day, before)
    select * from (${rows}) as r (kind, record_id, field, day, before) where day - before between ?::date - ${LATE} and ?::date
    on conflict do nothing returning kind, record_id as id, field, day`, today, today);

  async function remind(today = K.today()) {
    for (const [kind, k] of Object.entries(K.KINDS)) {
      const open = k.final ? `and x.status <> all (string_to_array('${k.final.join(",")}', ','))` : "";
      for (const f of Object.values(k.fields).filter((field) => field.remind)) {
        const due = await fresh(`select '${kind}', x.id::text, '${f.name}', ${dayIn(`x.${snake(f.name)}`, f)}, b
          from ${kind} x cross join unnest(array[${f.remind.join(",")}]) as b where x.deleted_at is null and x.${snake(f.name)} is not null ${open}`, today);
        const days = new Map(due.map((r) => [Number(r.id), r.day])); /* One reminder for each, even if two came together */
        if (!days.size) continue;
        const who = f.remindWho ?? [k.own ?? k.who[0]];
        const many = who.filter((name) => k.fields[name].type === "people").map((name) => ` || ${snake(name)}`).join("");
        const rows = await t.all(`select id, ${snake(k.title)} as name, array_remove(array[${who.filter((name) => k.fields[name].type !== "people").map(snake).join(", ")}]::integer[]${many}, null) as people${f.type === "moment" ? `, ${snake(f.name)} as at` : ""} from ${kind}
          where id = any (array(select jsonb_array_elements_text(?::jsonb)::integer))`, JSON.stringify([...days.keys()]));
        for (const row of rows) {
          const people = row.people.length ? row.people : await t.peopleWith(k.area, 3); /* Nobody's yet, so those who can give it to someone */
          await t.tell(people, "due", kind, row.id, row.name, words(days.get(row.id), f.reminds ?? f.label, row.at));
        }
      }
    }
    await t.remindOfTasks((await fresh(`select 'tasks', id, 'due', due::date, 0 from tasks where deleted_at is null and status <> 'done' and due <> ''`, today)).map((r) => [r.id, words(r.day, "Due on")]));
  }
  return { remind };
};

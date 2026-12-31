/* Positions and what they may do, and who answers for what. */
"use strict";
const K = require("../public/kinds.js");
const { Refused } = require("../refused.js");
const { snake } = require("./records.js");

module.exports = (t) => {
  const { all, get, run } = t;
  const adminOnly = (user) => {
    if (user.role !== "admin") throw new Refused(403, "Only an admin can do that.");
  };

  async function organization() {
    return {
      positions: await all('select key, name, department_id as "departmentId" from positions order by place, name'),
      rights: await all("select position, area, level from rights"),
    };
  }
  /* These change what people may do, so they run as the server, after asking for an admin. The log says who it was. */
  async function setPositions(user, id, input) {
    adminOnly(user);
    if (!Array.isArray(input.positions)) throw new Refused(400, "That change was not understood.");
    if (!(await get("select 1 as here from users where id = ?", id))) throw new Refused(404, "That person is not here any more.");
    const wanted = JSON.stringify(input.positions.map(String));
    await run("delete from holds where user_id = ? and position not in (select jsonb_array_elements_text(?::jsonb))", id, wanted);
    await run(`insert into holds (user_id, position) select ?, p.key from positions p where p.key <> 'everyone' and p.key in (select jsonb_array_elements_text(?::jsonb))
      on conflict do nothing`, id, wanted);
    await t.changed();
    await t.touched();
  }
  async function setRight(user, { position, area, level }) {
    adminOnly(user);
    if (!Number.isInteger(level) || level < 0 || level > 3 || !K.AREAS.some(([key]) => key === area)
      || !(await get("select 1 as here from positions where key = ?", String(position)))) throw new Refused(400, "That change was not understood.");
    if (position === "everyone" && level > 1) throw new Refused(400, "Everyone can be given at most a look. Changing and approving take a position.");
    if (level) await run("insert into rights values (?, ?, ?) on conflict (position, area) do update set level = excluded.level where rights.level <> excluded.level", position, area, level);
    else await run("delete from rights where position = ? and area = ?", position, area);
    await t.changed();
    await t.touched();
  }
  async function savePosition(user, { key, name, departmentId }) {
    adminOnly(user);
    const clean = K.clean({ type: "text", label: "Name", required: true, max: 60 }, name);
    const department = Number.isInteger(departmentId) ? departmentId : null;
    if (department && !(await get("select 1 as here from departments where id = ? and deleted_at is null", department))) throw new Refused(400, "That department is not here any more.");
    if (key) await run("update positions set name = ?, department_id = ? where key = ? and key <> 'everyone'", clean, department, String(key));
    else {
      const base = clean.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "position";
      const taken = new Set((await all("select key from positions")).map((p) => p.key));
      let made = base;
      for (let n = 2; taken.has(made); n++) made = `${base}-${n}`;
      await run("insert into positions (key, name, place, department_id) values (?, ?, (select max(place) + 1 from positions), ?)", made, clean, department);
    }
    await t.changed();
    await t.touched();
  }
  async function removePosition(user, key) {
    adminOnly(user);
    const { n } = await get("select count(*)::integer as n from holds where position = ?", key);
    if (n) throw new Refused(409, `${n} ${n === 1 ? "person still has" : "people still have"} this position. Take it from them first.`);
    if (key === "everyone") throw new Refused(400, "This one is for everyone who signs in, so it stays.");
    await run("delete from positions where key = ?", key);
    await t.changed();
    await t.touched();
  }

  /* What each person answers for: everything open with their name on it, and how much of that is late. Only what the
     person who asks may see is counted, because the database says so. */
  async function accountability(user, today) {
    const parts = Object.values(K.KINDS).filter((k) => k.who && K.canOpen(user, k.key)).map((k) => {
      const open = k.final ? `t.status <> all (string_to_array('${k.final.join(",")}', ','))` : "true";
      return `select '${k.key}' as kind, t.${snake(k.who[0])} as person, count(*)::integer as open,
        ${k.dates && k.final ? `(count(*) filter (where t.${snake(k.dates)}::date < '${today}'::date))` : "0"}::integer as late
        from ${k.key} t where t.deleted_at is null and ${open} and t.${snake(k.who[0])} is not null group by 2`;
    });
    return { rows: parts.length ? await all(parts.join(" union all ")) : [] };
  }
  /* The same for one person, by name */
  async function answersFor(user, id) {
    const parts = Object.values(K.KINDS).filter((k) => k.who && K.canOpen(user, k.key)).map((k) => `select '${k.key}' as kind, t.id, t.${snake(k.title)} as name, ${k.fields.status ? "t.status" : "''"} as status,
        ${k.dates ? `t.${snake(k.dates)}::date` : "null::date"} as due, ${k.who[1] ? `t.${snake(k.who[0])} is distinct from $1` : "false"} as backup
        from ${k.key} t where t.deleted_at is null and ${k.final ? `t.status <> all (string_to_array('${k.final.join(",")}', ','))` : "true"}
        and (${k.who.slice(0, 2).map((name) => `t.${snake(name)} = $1`).join(" or ")})`);
    return { rows: parts.length ? await all(`${parts.join(" union all ").replaceAll("$1", `${Number.parseInt(id, 10) || 0}`)} order by due nulls last, name limit 300`) : [] };
  }

  /* ---- Settings. `can` has those that this person may change. ---- */
  async function settings(user) {
    const stored = Object.fromEntries((await all("select key, value from settings")).map((s) => [s.key, s.value]));
    const seen = Object.values(K.SETTINGS).filter((f) => user.role === "admin" || K.level(user, f.area) >= 1).map((f) => f.name);
    return { values: Object.fromEntries(seen.map((key) => [key, stored[key] ?? K.SETTINGS[key].start ?? null])), can: seen.filter((key) => K.canSet(user, key)) };
  }
  async function saveSetting(user, { key, value }) {
    const f = Object.hasOwn(K.SETTINGS, String(key)) ? K.SETTINGS[key] : undefined;
    if (!f) throw new Refused(400, "That change was not understood.");
    if (!K.canSet(user, key)) throw new Refused(403, "Only an admin, or someone who can approve in that area, can change this.");
    let clean;
    try {
      clean = K.clean(f, value);
    } catch (error) {
      if (error instanceof K.Wrong) throw new Refused(400, error.message, { field: error.field });
      throw error;
    }
    await t.asServer(() => run("insert into settings values (?, ?::jsonb) on conflict (key) do update set value = excluded.value where settings.value <> excluded.value", key, JSON.stringify(clean)));
    await t.touched();
    return {};
  }

  /* Who leads a department counts for what they may do, which every open page has to know. */
  const kinds = { departments: { always: () => t.asServer(t.changed) } };

  return { kinds, settings, saveSetting, organization, setPositions, setRight, savePosition, removePosition, accountability, answersFor };
};

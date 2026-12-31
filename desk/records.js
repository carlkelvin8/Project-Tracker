/* Everything that is done with the company's records: lists, pages, saving, and moving them along. What each kind holds
   is in public/kinds.js, and what only some kinds need is in the other files in this folder.

   It runs as the person who asks (`become`), under a database role that sees only what their positions allow. So a
   mistake in here can show an error, but not somebody else's data. */
"use strict";
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");

const PAGE = 50; /* Rows in one page of a list */
const MOST = 500; /* On a board, or in a calendar */
const snake = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const like = (words) => `%${words.replace(/[\\%_]/g, "\\$&")}%`;
const known = (kind) => {
  if (!Object.hasOwn(K.KINDS, kind)) throw new Refused(404, "There is nothing here.");
  return K.KINDS[kind];
};
const noAccess = () => new Refused(403, "Your position does not give you access to that. An admin can change it under People.");
/* The same words for deleted and hidden, so that they do not tell which it is */
const notHere = (k) => new Refused(404, `This ${k.one} was deleted, or you can no longer see it.`, { gone: true });
/* The day a column has, in the Philippines when it is a moment */
const dayIn = (column, f) => (f.type === "moment" ? `(${column} at time zone '${K.ZONE}')::date` : column);
const listed = (words) => new Intl.ListFormat("en").format(words);
/* What has to be there before something can go on, as [words, whether it is]. The page shows the same list. */
const need = (heading, checks) => {
  const missing = checks.filter(([, ok]) => !ok).map(([words]) => words[0].toLowerCase() + words.slice(1));
  if (missing.length) throw new Refused(409, `${heading} First: ${listed(missing)}.`);
};

const refs = (k) => Object.values(k.fields).filter((f) => f.type === "ref");

/* `special` has what some kinds need beyond this: see desk/index.js. */
function records({ all, get, run, workAtStart }, special) {
  const extra = (kind) => special[kind] ?? {};
  const columns = (kind) => ["t.id", "t.version", 't.created_at as "createdAt"', 't.created_by as "createdBy"', 't.updated_at as "updatedAt"',
    ...Object.keys(K.KINDS[kind].fields).map((name) => `t.${snake(name)} as "${name}"`), ...(extra(kind).columns ?? [])].join(", ");

  /* ---- As whom ---- */
  /* From here to the end of the transaction, the database lets through only what this person may do. */
  let isPerson = false;
  async function become(user) {
    isPerson = true;
    await get("select set_config('tracker.person', ?, true), set_config('role', 'tracker_app', true)", String(user.id));
  }
  /* For the few things the server does on someone's behalf. After an error the whole transaction is over anyway. */
  async function asServer(work) {
    if (!isPerson) return work();
    await run("reset role");
    isPerson = false;
    const result = await work();
    await run("set local role tracker_app");
    isPerson = true;
    return result;
  }
  /* The other way around: one thing as the person, in the middle of what the server does */
  async function asPerson(user, work) {
    await become(user);
    const result = await work();
    await run("reset role");
    isPerson = false;
    return result;
  }
  /* The version of the records. Pages look again when it goes up. */
  let work = workAtStart;
  const touched = async () => ({ work } = await get("select touched() as work"));
  const tell = (people, what, about, id, heading, words = "") => {
    const ids = [...new Set(people.filter(Number.isInteger))];
    return ids.length ? run("select tell(array(select jsonb_array_elements_text(?::jsonb)::integer), ?, ?, ?, ?, ?)", JSON.stringify(ids), what, about, id, heading, words.slice(0, 300)) : undefined;
  };
  const peopleWith = async (area, lowest) => (await all("select people_with(?, ?) as id", area, lowest)).map((p) => p.id);

  /* ---- Lists ---- */
  function open(user, kind) {
    const k = known(kind);
    if (!K.canOpen(user, kind)) throw noAccess();
    return k;
  }
  /* `asked` is a Map or URLSearchParams with the filters. Names in it that mean nothing here are left alone. */
  function conditions(user, k, asked) {
    const where = [asked.get("gone") ? "t.deleted_at is not null" : "t.deleted_at is null"];
    const values = [];
    const add = (condition, ...more) => {
      where.push(condition);
      values.push(...more);
    };
    for (const f of Object.values(k.fields)) {
      const given = asked.get(f.name);
      const column = `t.${snake(f.name)}`;
      if (given === null || given === undefined || given === "") continue;
      if (given === "none") add(["many", "people"].includes(f.type) ? `cardinality(${column}) = 0` : f.type === "choice" ? `${column} = ''` : `${column} is null`);
      else if (f.type === "choice") add(`${column} = any (string_to_array(?, ','))`, String(given));
      else if (["ref", "person"].includes(f.type)) add(`${column} = ?::integer`, Number.isInteger(Number(given)) ? Number(given) : 0);
      else if (f.type === "people") add(`?::integer = any (${column})`, Number.isInteger(Number(given)) ? Number(given) : 0);
      else if (f.type === "many") add(`? = any (${column})`, String(given));
      else if (f.type === "flag") add(given === "yes" ? column : `not ${column}`);
      else if (f.type === "project") add(`${column} = ?`, String(given));
    }
    if (k.final && asked.get("open")) add(`t.status <> all (string_to_array(?, ','))`, k.final.join(","));
    if (asked.get("mine")) {
      const who = [...(k.who ?? []), ...(k.own ? [k.own] : [])];
      if (who.length) add(`(${who.map((name) => `t.${snake(name)} = ?::integer`).join(" or ")})`, ...who.map(() => user.id));
    }
    for (const [name, sign] of [["from", ">="], ["to", "<="]]) {
      const day = S.validDate(asked.get(name));
      if (day && k.dates) add(`${dayIn(`t.${snake(k.dates)}`, k.fields[k.dates])} ${sign} ?::date`, day);
    }
    const words = String(asked.get("q") ?? "").trim().slice(0, 100);
    if (words) {
      const search = k.search ?? [k.title];
      add(`(${search.map((name) => `t.${snake(name)} ilike ?`).join(" or ")})`, ...search.map(() => like(words)));
    }
    return { where: where.join(" and "), values };
  }
  /* The name of what a field points to, to sort by */
  const nameOf = (f, column) => {
    const from = { person: ["users", "name"], project: ["projects", "name"] }[f?.type] ?? (f?.type === "ref" ? [f.to, snake(K.KINDS[f.to].title)] : undefined);
    return from && `(select lower(x.${from[1]}) from ${from[0]} x where x.id = ${column})`;
  };
  function ordering(k, given) {
    const [, down, name] = /^(-?)(\w+)$/.exec(given || k.sort || `-id`) ?? [];
    const own = { id: "t.id", createdAt: "t.created_at", updatedAt: "t.updated_at" };
    const f = Object.hasOwn(k.fields, name ?? "") ? k.fields[name] : undefined;
    if (!f && !Object.hasOwn(own, name ?? "")) return "t.id desc";
    let column = own[name] ?? `t.${snake(name)}`;
    if (f?.type === "choice") column = `array_position(string_to_array('${f.of.map(([key]) => key).join(",")}', ','), ${column})`; /* In the order of the choices */
    if (["text", "email"].includes(f?.type)) column = `lower(${column})`;
    column = nameOf(f, column) ?? column;
    return `${column} ${down ? "desc nulls last" : "asc nulls last"}, t.id desc`;
  }
  async function list(user, kind, asked = new Map(), most) {
    const k = open(user, kind);
    const limit = most ?? (asked.get("all") ? MOST : PAGE);
    const page = Math.max(1, Math.min(10000, Number.parseInt(asked.get("page"), 10) || 1));
    const { where, values } = conditions(user, k, asked);
    const rows = await all(`select ${columns(kind)}, count(*) over()::integer as "of" from ${kind} t where ${where}
      order by ${ordering(k, asked.get("sort"))} limit ${limit} offset ${(page - 1) * limit}`, ...values);
    const total = rows[0]?.of ?? (page > 1 ? (await get(`select count(*)::integer as n from ${kind} t where ${where}`, ...values)).n : 0);
    for (const row of rows) delete row.of;
    return { kind, rows: rows.map((row) => shown(user, kind, row)), total, page, size: limit, names: await names([[k, rows]]), can: { add: K.canAdd(user, kind) } };
  }
  /* What a person may do with it goes with each row, so that the page does not have to guess. */
  const shown = (user, kind, row) => ({ ...row, can: { change: K.canChange(user, kind, row), remove: K.canRemove(user, kind, row), actions: K.actionsFor(user, kind, row) } });

  /* The names of what the rows point to: { companies: { 3: "Smile Dental" } }. One that they may not see is left out. */
  async function names(groups) {
    const wanted = new Map();
    for (const [k, rows] of groups) {
      for (const f of refs(k)) {
        const ids = wanted.get(f.to) ?? wanted.set(f.to, new Set()).get(f.to);
        for (const row of rows) if (row[f.name]) ids.add(row[f.name]);
      }
    }
    const parts = [...wanted].filter(([, ids]) => ids.size);
    if (!parts.length) return {};
    const found = await all(parts.map(([kind]) => `select '${kind}' as kind, id, ${snake(K.KINDS[kind].title)} as name from ${kind} where id = any (array(select jsonb_array_elements_text(?::jsonb)::integer))`).join(" union all "),
      ...parts.map(([, ids]) => JSON.stringify([...ids])));
    const result = {};
    for (const { kind, id, name } of found) (result[kind] ??= {})[id] = name;
    return result;
  }
  /* Also of what was chosen before: [kind, column] of each change in the log that has the number of a record */
  const inChanges = (kind, history) => (K.KINDS[kind] ? history.flatMap(({ changes }) => refs(K.KINDS[kind]).flatMap((f) => (changes[snake(f.name)] ?? []).filter(Boolean).map((id) => [{ fields: { x: f } }, [{ [f.name]: id }]]))) : []);
  /* For the boxes in which a record is picked by typing part of its name, and for the search over everything */
  async function find(user, kinds, words, most) {
    const asked = kinds.filter((kind) => Object.hasOwn(K.KINDS, kind) && K.canOpen(user, kind));
    const typed = String(words ?? "").trim().slice(0, 100);
    if (!asked.length) return [];
    const each = most ? 300 : asked.length > 1 ? 5 : 12;
    return all(asked.map((kind) => {
      const k = K.KINDS[kind];
      const title = snake(k.title);
      const search = (k.search ?? [k.title]).map(snake);
      return `(select '${kind}' as kind, id, ${title} as name from ${kind} where deleted_at is null${typed ? ` and (${search.map((c) => `${c} ilike ?`).join(" or ")})` : ""}
        order by ${typed ? `(${title} ilike ?) desc,` : ""} lower(${title}) limit ${each})`;
    }).join(" union all "), ...asked.flatMap((kind) => (typed ? [...(K.KINDS[kind].search ?? [0]).map(() => like(typed)), `${like(typed).slice(1)}`] : [])));
  }

  /* The same list as rows of words, for a spreadsheet */
  async function exported(user, kind, asked) {
    const k = open(user, kind);
    const { rows, names: found } = await list(user, kind, asked, 5000);
    const nameBy = async (table) => new Map((await all(`select id, name from ${table}`)).map((row) => [row.id, row.name]));
    const [people, projects] = [await nameBy("users"), await nameBy("projects")];
    const cell = (f, value) => {
      if (K.isEmpty(value)) return "";
      if (f.type === "choice") return K.label(f.of, value);
      if (f.type === "many") return value.map((v) => K.label(f.of, v)).join(", ");
      if (f.type === "money") return (value / 100).toFixed(2);
      if (f.type === "person") return people.get(value) ?? "";
      if (f.type === "people") return value.map((id) => people.get(id) ?? "").join(", ");
      if (f.type === "project") return projects.get(value) ?? "";
      if (f.type === "ref") return found[f.to]?.[value] ?? "";
      if (f.type === "flag") return value ? "Yes" : "No";
      if (f.type === "lines") return value.join("\n");
      if (f.words) return f.words(value);
      return typeof value === "object" ? JSON.stringify(value) : value;
    };
    const fields = Object.values(k.fields);
    await run("select note_audit(?, ?, '', '', 'downloaded a list', ?)", k.area, kind, `${rows.length} ${rows.length === 1 ? k.one : k.many}`);
    return { name: `${k.many.replaceAll(" ", "-")}-${K.today()}.csv`, lines: [fields.map((f) => f.label), ...rows.map((row) => fields.map((f) => cell(f, row[f.name])))] };
  }

  /* ---- One record ---- */
  async function one(user, kind, id, { gone = false } = {}) {
    const k = open(user, kind);
    const row = await get(`select ${columns(kind)} from ${kind} t where t.id = ? and t.deleted_at is ${gone ? "not null" : "null"}`, id);
    if (!row) throw notHere(k);
    return row;
  }
  const historyOf = (kind, id) => all(`select a.at, coalesce(u.name, a.by_name) as by, a.what, a.changes, a.note from audit a
    left join users u on u.id = a.user_id where a.kind = ? and a.record_id = ? order by a.id desc limit 100`, kind, String(id));
  async function page(user, kind, id) {
    const row = await one(user, kind, id);
    const k = K.KINDS[kind];
    const parts = {};
    for (const [part, by, sort] of k.parts ?? []) {
      if (!K.canOpen(user, part)) continue;
      parts[part] = await list(user, part, new Map([[by, id], ["sort", sort ?? ""]]), K.KINDS[part].most ?? 100);
      if (K.KINDS[part].parentStates && !K.KINDS[part].parentStates.includes(row.status)) parts[part].can = { add: false };
    }
    const history = await historyOf(kind, id);
    return {
      kind, row: shown(user, kind, row), names: await names([[k, [row]], ...inChanges(kind, history)]), parts,
      files: await all(`select f.id, f.name, f.size, f.at, f.shared, coalesce(u.name, '') as by, f.user_id = ? as mine from files f left join users u on u.id = f.user_id
        where f.kind = ? and f.record_id = ? order by f.id`, user.id, kind, id),
      remarks: await all(`select r.id, r.at, coalesce(u.name, r.by_name) as by, r.body, r.shared, r.user_id = ? as mine from remarks r left join users u on u.id = r.user_id
        where r.kind = ? and r.record_id = ? order by r.id`, user.id, kind, id),
      approvals: await all(`select a.at, u.name as by, a.step, a.note, a.void from approvals a join users u on u.id = a.user_id
        where a.kind = ? and a.record_id = ? order by a.id`, kind, id),
      history,
      ...(await extra(kind).page?.(row, user)),
    };
  }

  /* ---- Saving ---- */
  function cleaned(k, input, old) {
    const row = {};
    for (const f of Object.values(k.fields)) {
      /* `flow` changes only through steps, and `set` only by the server. */
      const given = Object.hasOwn(input, f.name) && !f.flow && !f.set;
      try {
        row[f.name] = given ? K.clean(f, input[f.name]) : old ? old[f.name] : K.clean(f, f.start);
      } catch (error) {
        if (error instanceof K.Wrong) throw new Refused(400, error.message, { field: error.field });
        throw error;
      }
    }
    return row;
  }
  /* The same for a few fields that are not all of a record: { name: field } */
  function checked(fields = {}, input) {
    try {
      return Object.fromEntries(Object.entries(fields).map(([name, f]) => [name, K.clean({ ...f, name }, input[name])]));
    } catch (error) {
      if (error instanceof K.Wrong) throw new Refused(400, error.message, { field: error.field });
      throw error;
    }
  }
  /* What a row points to has to be there, and they have to be able to see it. */
  async function checkRefs(k, row, old) {
    const same = (f) => old && JSON.stringify(old[f.name]) === JSON.stringify(row[f.name]);
    const gone = (f) => new Refused(400, `What you chose for "${f.label}" is not here any more. Choose again.`, { field: f.name });
    for (const f of Object.values(k.fields)) {
      const value = row[f.name];
      if (K.isEmpty(value) || same(f)) continue;
      if (f.type === "ref" && !(await get(`select 1 as here from ${f.to} where id = ? and deleted_at is null`, value))) throw gone(f);
      if (f.type === "project" && !(await get("select 1 as here from projects where id = ? and deleted_at is null", value))) throw gone(f);
      if (f.type === "person" && !(await get("select 1 as here from users where id = ? and active", value))) throw gone(f);
      if (f.type === "people") {
        const { n } = await get("select count(*)::integer as n from users where id = any (array(select jsonb_array_elements_text(?::jsonb)::integer))", JSON.stringify(value));
        if (n !== value.length) throw gone(f);
      }
    }
  }
  /* The policies say no with this code. The checks in here come first, so it means one of them is missing. */
  const refusal = (k) => (error) => {
    if (error.code === "42501") throw new Refused(403, `You cannot do that with this ${k.one}.`);
    throw error;
  };
  const written = (k, row) => JSON.stringify(Object.fromEntries(Object.keys(k.fields).map((name) => [snake(name), row[name]])));
  /* Puts a whole row in place, without asking whether that is allowed. The database still does. */
  async function put(user, kind, row, id) {
    const k = K.KINDS[kind];
    const names = Object.keys(k.fields).map(snake).join(", ");
    const text = written(k, row).replaceAll("\\u0000", ""); /* Postgres refuses these. */
    if (id) {
      await run(`update ${kind} set (${names}, version, updated_at) = (select ${names}, ${kind}.version + 1, now() from jsonb_populate_record(null::${kind}, ?::jsonb)) where id = ?`, text, id).catch(refusal(k));
      return id;
    }
    const made = await get(`insert into ${kind} (${names}, created_by) select ${names}, ?::integer from jsonb_populate_record(null::${kind}, ?::jsonb) returning id`, user?.id ?? null, text).catch(refusal(k));
    return made.id;
  }
  /* Only the fields in `input` change; the rest stays as it was. */
  async function save(user, kind, input, id) {
    const k = open(user, kind);
    const old = id ? await one(user, kind, id) : undefined;
    if (old && input.version !== old.version) {
      throw new Refused(409, `Someone else changed this ${k.one} in the meantime.`, { latest: old });
    }
    if (old ? !K.canChange(user, kind, old) : !K.canAdd(user, kind)) {
      throw old && k.sealed?.includes(old.status) ? new Refused(409, k.sealedWords ?? `This ${k.one} is ${K.label(k.fields.status.of, old.status).toLowerCase()}, so it cannot be changed.`) : noAccess();
    }
    const row = cleaned(k, input, old);
    for (const f of Object.values(k.fields)) {
      const was = old ? old[f.name] : f.start;
      if (f.locked && row[f.name] !== was && [row[f.name], was].some((value) => f.locked.includes(value))) {
        throw new Refused(409, `"${K.label(f.of, f.locked.includes(was) ? was : row[f.name])}" takes a step of its own. Use its button.`, { field: f.name });
      }
    }
    /* Without a right to the area, a record can only be their own. */
    if (k.own && K.level(user, k.area) < 2) row[k.own] = old ? old[k.own] : user.id;
    else if (k.own && !row[k.own]) row[k.own] = user.id;
    await checkRefs(k, row, old);
    const context = { user, input, old };
    await extra(kind).before?.(row, context);
    const saved = await put(user, kind, row, id);
    await extra(kind).after?.({ ...row, id: saved }, context);
    await tellNew(user, kind, saved, row, old);
    await extra(kind).always?.();
    await touched();
    return { id: saved };
  }
  /* Whoever is newly named in a field that says so hears of it. */
  async function tellNew(user, kind, id, row, old) {
    const k = K.KINDS[kind];
    const before = (f) => [old?.[f.name] ?? []].flat();
    if (k.quietWhile?.includes(row.status) || extra(kind).quiet?.(row)) return;
    const fields = Object.values(k.fields).filter((f) => f.tell);
    for (const what of new Set(fields.map((f) => f.tell))) {
      const people = fields.filter((f) => f.tell === what).flatMap((f) => [row[f.name] ?? []].flat().filter((p) => !before(f).includes(p)));
      await tell(people, what === true ? "assigned" : what, kind, id, row[k.title], extra(kind).words?.(row));
    }
  }
  async function remove(user, kind, id) {
    const row = await one(user, kind, id);
    const k = K.KINDS[kind];
    if (!K.canRemove(user, kind, row)) throw k.remove === false || k.sealed?.includes(row.status) ? new Refused(409, k.keepWords ?? `This ${k.one} is kept, so it cannot be deleted.`) : noAccess();
    const used = [];
    await asServer(async () => {
      for (const { kind: from, column } of K.pointers(kind).filter((p) => !k.takes?.includes(p.kind))) {
        const { n } = await get(`select count(*)::integer as n from ${from} where ${column} = ? and deleted_at is null`, id);
        if (n) used.push(`${n} ${n === 1 ? K.KINDS[from].one : K.KINDS[from].many}`);
      }
    });
    if (used.length) throw new Refused(409, `${listed(used)} still belong${used.length === 1 && used[0].startsWith("1 ") ? "s" : ""} to this ${k.one}. Delete or move ${used.length === 1 && used[0].startsWith("1 ") ? "it" : "those"} first.`);
    await extra(kind).beforeRemove?.(row, { user });
    await run(`update ${kind} set deleted_at = now(), version = version + 1 where id = ?`, id).catch(refusal(k));
    /* What goes with it: deleted at the same moment, so that putting it back brings them too */
    for (const { kind: part, column } of K.pointers(kind).filter((p) => k.takes?.includes(p.kind))) {
      await run(`update ${part} set deleted_at = now(), version = version + 1 where ${column} = ? and deleted_at is null`, id).catch(refusal(K.KINDS[part]));
    }
    await asServer(() => run("delete from notices where about = ? and record_id = ?", kind, id));
    await extra(kind).always?.();
    await touched();
    return { id };
  }
  async function putBack(user, kind, id) {
    const row = await one(user, kind, id, { gone: true });
    const k = K.KINDS[kind];
    if (!K.canChange(user, kind, row)) throw noAccess();
    for (const { kind: part, column } of K.pointers(kind).filter((p) => k.takes?.includes(p.kind))) {
      await run(`update ${part} set deleted_at = null, version = version + 1 where ${column} = ? and deleted_at = (select deleted_at from ${kind} where id = ?)`, id, id).catch(refusal(K.KINDS[part]));
    }
    await run(`update ${kind} set deleted_at = null, version = version + 1 where id = ?`, id).catch(refusal(k));
    await extra(kind).always?.();
    await touched();
    return { id };
  }

  /* ---- Steps: from one status to the next, some of which need someone who can approve ---- */
  /* Who brought it to the status it is in now */
  const broughtBy = async (kind, row) => (await get("select user_id as id from moves where kind = ? and record_id = ? and now = ? order by id desc limit 1", kind, row.id, row.status))?.id;
  async function act(user, kind, id, name, input) {
    const row = await one(user, kind, id);
    const k = K.KINDS[kind];
    const action = Object.hasOwn(k.actions ?? {}, name) ? k.actions[name] : undefined;
    if (!action) throw new Refused(404, "There is nothing here.");
    if (input.version !== undefined && input.version !== row.version) throw new Refused(409, `Someone else changed this ${k.one} in the meantime. Look at it again first.`);
    if (action.from && !action.from.includes(row.status)) throw new Refused(409, `This ${k.one} is ${K.label(k.fields.status.of, row.status).toLowerCase()} now, so that is not possible any more.`);
    if (!K.canAct(user, kind, row, name)) throw noAccess();
    if (action.another && (await setting("another")) && [row.createdBy, row[k.own], await broughtBy(kind, row)].includes(user.id)) {
      throw new Refused(403, `Someone else has to do this, because this ${k.one} is yours.`);
    }
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 2000) : "";
    if (action.words && !note) throw new Refused(400, `Fill in "${action.words}".`, { field: "note" });
    const asked = checked(action.ask, input);
    const next = { ...row, ...Object.fromEntries(Object.entries(asked).filter(([key]) => Object.hasOwn(k.fields, key))), ...(action.to ? { status: action.to } : {}) };
    await checkRefs(k, next, row);
    const context = { user, old: row, note, asked, input };
    await extra(kind).steps?.[name]?.(next, context);
    await put(user, kind, next, id);
    if (action.reopens) await run("update approvals set void = true where kind = ? and record_id = ? and not void", kind, id);
    if (action.step) {
      await run("insert into approvals (kind, record_id, version, user_id, step, note) values (?, ?, ?, ?, ?, ?)", kind, id, row.version + 1, user.id, action.step, note);
    }
    await extra(kind).afterStep?.[name]?.(next, context);
    await tellStep(user, kind, next, action, note);
    await touched();
    return { id };
  }
  async function tellStep(user, kind, row, action, note) {
    const k = K.KINDS[kind];
    if (K.waitsIn(kind).includes(row.status)) {
      if (!k.queue) await tell(await peopleWith(k.area, 3), "waiting", kind, row.id, row[k.title], K.label(k.fields.status.of, row.status));
    } else if (action.hush ? note : action.step || action.tell) {
      const people = [row.createdBy, ...[...(k.who ?? []), ...(k.told ?? [])].flatMap((name) => row[name]), k.own && row[k.own]];
      await tell(people, "decided", kind, row.id, row[k.title], [action.done ?? K.label(k.fields.status.of, row.status), note].filter(Boolean).join(": "));
    }
  }
  /* What waits for this person's approval, oldest first */
  async function waiting(user) {
    const kinds = Object.keys(K.KINDS).filter((kind) => K.waitsIn(kind).length && !K.KINDS[kind].queue && K.level(user, K.KINDS[kind].area) >= 3);
    if (!kinds.length) return [];
    /* Where two have to approve, it no longer waits for the one who did. */
    const done = (kind) => (K.KINDS[kind].approvers ? ` and not exists (select 1 from approvals a where a.kind = '${kind}' and a.record_id = ${kind}.id and a.user_id = ${Number(user.id)} and a.step = 'Approved' and not a.void)` : "");
    return all(`select w.*, u.name as by from (${kinds.map((kind) => `select '${kind}' as kind, id, ${snake(K.KINDS[kind].title)} as name, status, updated_at as since, created_by from ${kind}
      where deleted_at is null and status = any (string_to_array('${K.waitsIn(kind).join(",")}', ','))${done(kind)}`).join(" union all ")}) w left join users u on u.id = w.created_by order by w.since limit 200`);
  }

  /* ---- Comments ---- */
  async function addRemark(user, kind, id, input) {
    const row = await one(user, kind, id);
    const k = K.KINDS[kind];
    const body = typeof input.body === "string" ? input.body.trim() : "";
    if (!body || body.length > 4000) throw new Refused(400, "Write a comment of at most 4,000 characters.");
    const shared = input.shared === true && Boolean(k.shares);
    const before = (await all("select distinct user_id as id from remarks where kind = ? and record_id = ? and user_id is not null", kind, id)).map((r) => r.id);
    await run("insert into remarks (kind, record_id, user_id, body, shared) values (?, ?, ?, ?, ?)", kind, id, user.id, body, shared);
    const active = await all("select id, name, role, level_in(?, id) as level from users where active", k.area);
    const people = active.filter((p) => K.canSee({ ...p, rights: { [k.area]: p.level } }, kind, row));
    const meant = S.mentions(body, active.map((p) => p.name)).map((m) => active.find((p) => p.name === m.name));
    const named = meant.filter((p) => people.includes(p)).map((p) => p.id);
    const others = [row.createdBy, ...(k.who ?? []).map((name) => row[name]), k.own && row[k.own], ...before].filter((p) => p && !named.includes(p) && people.some((x) => x.id === p));
    await tell(named, "mention", kind, id, row[k.title], body);
    await tell(others, "comment", kind, id, row[k.title], body);
    await extra(kind).afterRemark?.(row, { user, body, shared });
    await touched();
    return { id, missed: [...new Set(meant.filter((p) => !people.includes(p)).map((p) => p.name))] };
  }
  async function removeRemark(user, id) {
    const found = await get("select kind, record_id as record, user_id as by from remarks where id = ?", id);
    if (!found) return {};
    if (found.by !== user.id && user.role !== "admin") throw new Refused(403, "You can remove only your own comments.");
    await run("delete from remarks where id = ?", id);
    await run("select note_audit(?, ?, ?, '', 'comment removed', '')", K.KINDS[found.kind].area, found.kind, String(found.record));
    await touched();
    return {};
  }

  /* Whether they can add files to it, or take them away */
  async function openForFiles(user, kind, id) {
    const row = await one(user, kind, id);
    const k = K.KINDS[kind];
    if (k.files === false) throw new Refused(400, `Files do not belong to ${/^[aeiou]/i.test(k.one) ? "an" : "a"} ${k.one}.`);
    if (!K.canChange(user, kind, row) && !k.filesWhile?.(user, row)) throw k.sealed?.includes(row.status) ? new Refused(409, `This ${k.one} cannot be changed any more, and neither can its files.`) : noAccess();
  }

  /* ---- The activity log ---- */
  async function log(user, asked) {
    if (K.level(user, "log") < 1) throw noAccess();
    const where = ["true"];
    const values = [];
    const add = (condition, value) => {
      where.push(condition);
      values.push(value);
    };
    if (asked.get("area")) add("a.area = ?", asked.get("area"));
    if (Number(asked.get("person"))) add("a.user_id = ?::integer", Number(asked.get("person")));
    if (Number(asked.get("before"))) add("a.id < ?::bigint", Number(asked.get("before")));
    for (const [name, sign] of [["from", ">="], ["to", "<="]]) {
      if (S.validDate(asked.get(name))) add(`(a.at at time zone '${K.ZONE}')::date ${sign} ?::date`, asked.get(name));
    }
    const rows = await all(`select a.id, a.at, coalesce(u.name, a.by_name) as by, a.area, a.kind, a.record_id as record, a.title, a.what, a.changes, a.note
      from audit a left join users u on u.id = a.user_id where ${where.join(" and ")} order by a.id desc limit ${PAGE + 1}`, ...values);
    return { rows: rows.slice(0, PAGE), more: rows.length > PAGE, names: await names(rows.flatMap((row) => inChanges(row.kind, [row]))) };
  }

  /* What was deleted before then goes for good, with everything on it, once nothing points to it any more. */
  async function clearRecords(before) {
    for (const kind of Object.keys(K.KINDS)) {
      const free = K.pointers(kind).map(({ kind: from, column }) => ` and id not in (select ${column} from ${from} where ${column} is not null)`).join("");
      const gone = (await all(`delete from ${kind} where deleted_at < ?::timestamptz${free} returning id`, before)).map((row) => row.id);
      if (!gone.length) continue;
      for (const table of ["remarks", "approvals", "moves", "files"]) await run(`delete from ${table} where kind = ? and record_id = any (array(select jsonb_array_elements_text(?::jsonb)::integer))`, kind, JSON.stringify(gone));
    }
  }

  /* ---- Settings for everyone. Until someone changes one, it is what the kinds say. ---- */
  const setting = async (key) => (await get("select value from settings where key = ?", key))?.value ?? K.SETTINGS[key].start ?? null;

  return { become, asServer, asPerson, openForFiles, clearRecords, touched, work: () => work, tell, peopleWith, list, exported, names, find, one, page, save, put, checked, remove, putBack, act, waiting, addRemark, removeRemark, log, setting };
}

module.exports = { records, snake, dayIn, noAccess, notHere, known, need };

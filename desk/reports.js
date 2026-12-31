/* Daily and weekly reports: what the tracker puts in by itself, who is expected to send one, and all of them together. */
"use strict";
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { snake, noAccess, need } = require("./records.js");

const BACK = 60; /* A report can be started for so many days ago. */
const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
const weekOf = (day) => P.start("week", day);
const words = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const named = ({ every, day }) => (every === "week" ? `week of ${words(day)}` : words(day));
/* The last day on which a report is on time: the next working day, and for a week the Monday after it */
function lastDay({ every, day }) {
  if (every === "week") return S.addDays(day, 7);
  let next = S.addDays(day, 1);
  while ([0, 6].includes(weekday(next))) next = S.addDays(next, 1);
  return next;
}
/* Lines that say the same are there once. */
const merged = (...lists) => [...new Map(lists.flat().map((line) => [line.toLowerCase(), line])).values()].slice(0, 200);
const summed = (rows) => rows.reduce((all, row) => {
  for (const [key, n] of Object.entries(row)) all[key] = (all[key] ?? 0) + n;
  return all;
}, {});
/* The same number from several reports, by its name */
function added(lists) {
  const all = new Map();
  for (const n of lists.flat()) {
    const had = all.get(n.name.toLowerCase());
    if (!had) all.set(n.name.toLowerCase(), { ...n });
    else Object.assign(had, { value: had.value + n.value, goal: had.goal === null || n.goal === null ? (had.goal ?? n.goal) : had.goal + n.goal });
  }
  return [...all.values()].slice(0, 30);
}

module.exports = (t) => {
  const { all, get, run } = t;
  const COLUMNS = ["id", ...Object.keys(K.KINDS.reports.fields).map((name) => `r.${snake(name)} as "${name}"`)].join(", ").replace(/^id/, "r.id");
  const SENT = "r.status in ('waiting', 'approved')";

  /* ---- Who has to report on which days: everyone with a position, on each working day since the company is in operation,
     except on holidays and while they are away ---- */
  async function calendar(from, to) {
    const first = await t.setting("firstDay");
    const every = await t.setting("reportsEvery");
    const not = await t.setting("reportsNot");
    return t.asServer(async () => {
      const people = await all("select u.id, u.name, min(h.since) as since, department_of(u.id) as department from users u join holds h on h.user_id = u.id where u.active group by u.id order by lower(u.name)");
      const free = await all(`select title, start_on as "from", coalesce(end_on, start_on) as "to", person_id as person from events where deleted_at is null
        and (kind = 'holiday' or (kind = 'away' and person_id is not null)) and start_on <= ?::date and coalesce(end_on, start_on) >= ?::date`, to, from);
      const off = (person, day) => free.find((e) => e.from <= day && e.to >= day && (e.person === null || e.person === person.id));
      const works = (person, day) => Boolean(first) && day >= first && day >= person.since && !not.includes(person.id) && ![0, 6].includes(weekday(day)) && !off(person, day);
      const expected = (person, r) => every !== "none" && ["both", r.every].includes(every) && (r.every === "day" ? works(person, r.day) : [0, 1, 2, 3, 4].some((n) => works(person, S.addDays(r.day, n))));
      const due = (person, a, z) => {
        const list = [];
        for (let day = a; day <= z; day = S.addDays(day, 1)) {
          for (const r of [{ every: "day", day }, ...(day === weekOf(day) ? [{ every: "week", day }] : [])]) if (expected(person, r)) list.push(r);
        }
        return list;
      };
      /* The last day of a week on which someone is there. That week's report is due then. */
      const lastOf = (person, monday) => [4, 3, 2, 1, 0].map((n) => S.addDays(monday, n)).find((day) => !off(person, day)) ?? monday;
      return { people, off, expected, due, lastOf };
    });
  }

  /* ---- What the tracker knows about someone's day or week ---- */
  const isTheirs = "t.deleted_at is null and lower(t.owner) = lower(u.name)";
  /* The day a task was finished, for the last time */
  const FINISHED = `select t.id, ${t.day("max(l.at::timestamptz)")} as day from tasks t join log l on l.task_id = t.id and l.field = 'status' and l.new = 'done' where t.status = 'done' and t.deleted_at is null group by t.id`;
  const measures = {
    tasks: `select f.day, u.id, 1 from (${FINISHED}) f join tasks t on t.id = f.id join users u on ${isTheirs}`,
    minutes: "select x.day::date, x.user_id, x.minutes from times x",
  };
  const count = async (person, from, to) => Object.fromEntries((await t.asServer(() => all(`select name, sum(value)::float8 as value from (${Object.entries(t.measures).map(([name, sql]) => `select '${name}' as name, * from (${sql}) as x (day, person, value)`).join(" union all ")}) as e
    where person = ? and day between ?::date and ?::date group by name having sum(value) <> 0`, person, from, to))).map((r) => [r.name, r.value]));

  async function fromWork(person, from, to) {
    const seen = "join projects p on p.id = t.project_id and p.id = any (my_projects())";
    const line = (row) => `${row.title}${row.project ? ` (${row.project})` : ""}`.slice(0, 300);
    return t.asServer(async () => {
      const own = (what, order, more = "") => all(`select t.title, p.name as project, t.status, t.due from tasks t ${seen} join users u on u.id = ? and ${isTheirs} ${more} where ${what} order by ${order} limit 100`, person);
      const done = await all(`select t.title, p.name as project from (${FINISHED}) f join tasks t on t.id = f.id ${seen} join users u on u.id = ? and ${isTheirs} where f.day between ?::date and ?::date order by f.day, t.title limit 100`, person, from, to);
      const open = await own("t.status <> 'done'", "t.due = '', t.due, t.title");
      const blocked = await all("select title, blocker from readiness where owner_id = ? and status = 'blocked' and deleted_at is null order by id limit 20", person);
      const today = K.today();
      return {
        done: done.map(line), doing: open.filter((x) => ["doing", "review"].includes(x.status)).map(line),
        todo: open.filter((x) => x.status === "todo" && x.due && x.due <= S.addDays(to, 7)).slice(0, 10).map(line),
        issues: [...open.filter((x) => x.due && x.due < today).map((x) => `${line(x)}: late since ${words(x.due)}`), ...blocked.map((x) => `${x.title}: ${x.blocker || "blocked"}`)],
      };
    });
  }
  /* For all of a department: what its people sent. With one name behind each line, so that it is clear who can say more. */
  async function fromPeople(row) {
    const sent = await gather(row.day, row.every === "day" ? row.day : S.addDays(row.day, 6), { days: row.every === "day", department: row.departmentId, wholes: false, status: "('waiting', 'approved')" });
    const names = new Map((await all("select id, name from users")).map((u) => [u.id, u.name.split(" ")[0]]));
    sent.sort((a, b) => names.get(a.ownerId).localeCompare(names.get(b.ownerId)) || a.day.localeCompare(b.day));
    const lines = (name) => merged(sent.flatMap((r) => r[name].map((line) => `${line.slice(0, 250)} (${names.get(r.ownerId)})`)));
    return { ...Object.fromEntries(K.REPORT.map((name) => [name, lines(name)])), numbers: added(sent.map((r) => r.numbers)), counted: summed(sent.map((r) => r.counted)) };
  }
  async function facts(row) {
    if (row.whole) return fromPeople(row);
    const to = row.every === "day" ? row.day : S.addDays(row.day, 6);
    const work = await fromWork(row.ownerId, row.day, to);
    const counted = await count(row.ownerId, row.day, to);
    if (row.every === "day") return { ...work, counted };
    /* A week starts from what was said on its days. What was next or pending then is there only from the last one. */
    const days = await all(`select ${COLUMNS} from reports r where r.owner_id = ? and r.every = 'day' and not r.whole and r.deleted_at is null and r.day between ?::date and ?::date order by r.day`, row.ownerId, row.day, to);
    const last = days.at(-1);
    const [done, issues, wins] = ["done", "issues", "wins"].map((name) => merged(days.flatMap((d) => d[name]), work[name] ?? []));
    const finished = new Set(done.map((line) => line.toLowerCase()));
    const open = (name) => merged(last?.[name] ?? [], work[name] ?? []).filter((line) => !finished.has(line.toLowerCase()));
    return { done, issues, wins, doing: open("doing"), todo: open("todo"), next: last?.next ?? [], numbers: added(days.map((d) => d.numbers)), counted };
  }

  /* ---- Writing one ---- */
  async function begin(user, input) {
    const asked = t.checked({ every: { ...K.KINDS.reports.fields.every, required: true }, day: K.fields.date("Day", { required: true }), departmentId: K.fields.ref("Department", "departments") }, input);
    const day = asked.every === "week" ? weekOf(asked.day) : asked.day;
    if (day > K.today()) throw new Refused(400, "That day is still to come.");
    if (day < S.addDays(K.today(), -BACK)) throw new Refused(400, "That is too long ago to report on.");
    const whole = Boolean(asked.departmentId);
    if (whole && !user.leads.includes(asked.departmentId)) throw new Refused(403, "Only whoever leads a department reports for all of it.");
    const there = await get("select id from reports where owner_id = ? and every = ? and day = ?::date and deleted_at is null and (case when whole then department_id else 0 end) = ?", user.id, asked.every, day, asked.departmentId ?? 0);
    if (there) return there;
    const { department } = await get("select department_of(?) as department", user.id);
    const name = whole ? (await get("select name from departments where id = ?", asked.departmentId)).name : user.name;
    const row = { ...K.newRow("reports"), title: `${name}, ${named({ every: asked.every, day })}`, every: asked.every, day, whole, ownerId: user.id, departmentId: asked.departmentId ?? department };
    const id = await t.put(user, "reports", { ...row, ...(await facts(row)) });
    await t.touched();
    return { id };
  }
  const mayWrite = (user, row) => row.ownerId === user.id && ["draft", "back"].includes(row.status);
  async function page(row, user) {
    /* What they said would come next, the time before */
    const before = await get(`select r.id, r.day, r.next from reports r where r.owner_id = ? and r.every = ? and r.whole = ? and r.department_id is not distinct from ?::integer and r.day < ?::date and r.deleted_at is null and r.status <> 'draft' order by r.day desc limit 1`,
      row.ownerId, row.every, row.whole, row.departmentId, row.day);
    if (!mayWrite(user, row)) return { before };
    const now = await facts(row);
    const has = new Set(K.REPORT.flatMap((name) => row[name]).map((line) => line.toLowerCase()));
    /* A number that someone keeps track of comes back by its name. */
    const kept = added((await all("select numbers from reports where owner_id = ? and every = ? and whole = ? and deleted_at is null and id <> ? order by day desc limit 5", row.ownerId, row.every, row.whole, row.id)).map((r) => r.numbers));
    return {
      before, counted: now.counted, finished: now.done, fresh: Object.fromEntries(K.REPORT.map((name) => [name, (now[name] ?? []).filter((line) => !has.has(line.toLowerCase()) || (name === "done" && !row.done.includes(line)))])),
      kept: kept.filter((n) => !row.numbers.some((x) => x.name.toLowerCase() === n.name.toLowerCase())).map(({ name, goal }) => ({ name, goal })),
    };
  }
  const kinds = {
    reports: {
      page,
      steps: {
        send: async (row) => {
          need("It cannot be sent yet.", [["What was done, what is going on, or what is in the way", K.REPORT.some((name) => row[name].length)]]);
          Object.assign(row, { sentAt: row.sentAt ?? new Date().toISOString(), counted: (await facts(row)).counted });
        },
        take: (row) => Object.assign(row, { sentAt: null }),
      },
    },
  };

  /* ---- Someone's own week ---- */
  async function mine(user, asked) {
    const today = K.today();
    const from = weekOf(S.validDate(asked.get("at")) || today);
    const start = S.addDays(weekOf(today), -28);
    const to = S.addDays(from, 6);
    const cal = await calendar([start, from].sort()[0], [to, today].sort()[1]);
    const me = cal.people.find((p) => p.id === user.id) ?? { id: user.id, since: "9999-12-31" };
    const own = await all("select r.id, r.every, r.day, r.status, r.whole, r.department_id as \"departmentId\" from reports r where r.owner_id = ? and r.deleted_at is null and r.day between ?::date and ?::date", user.id, [start, from].sort()[0], [to, today].sort()[1]);
    const of = (every, day, department) => own.find((r) => r.every === every && r.day === day && (department ? r.whole && r.departmentId === department : !r.whole));
    const cell = (r) => ({ ...r, expected: cal.expected(me, r), report: of(r.every, r.day) });
    return {
      from,
      days: [0, 1, 2, 3, 4, 5, 6].map((n) => S.addDays(from, n)).map((day) => ({ ...cell({ every: "day", day }), off: cal.off(me, day)?.title })).filter((d, i) => i < 5 || d.report || d.day === today),
      week: cell({ every: "week", day: from }),
      departments: (await all("select id, name from departments where id = any (array(select jsonb_array_elements_text(?::jsonb)::integer)) order by name", JSON.stringify(user.leads))).map((d) => ({ ...d, report: of("week", from, d.id) })),
      missing: [...cal.due(me, start, S.addDays(today, -1)).filter((r) => (r.every === "day" ? r.day < today : S.addDays(r.day, 6) < today) && weekOf(r.day) !== from && !["waiting", "approved"].includes(of(r.every, r.day)?.status)).map((r) => ({ ...r, id: of(r.every, r.day)?.id }))],
    };
  }

  /* ---- What waits to be looked at: heads get what comes from their department, and whoever can approve everyone's gets what no head
     can: that of the heads themselves, of whole departments, and of those without one ---- */
  async function waitingFor(user) {
    const everyone = K.level(user, "reports") >= 3;
    if (!everyone && !user.leads.length) return { mine: [], others: [] };
    const rows = await all(`select ${COLUMNS}, r.version, d.name as department, d.head_id as head, exists (select 1 from users u where u.id = d.head_id and u.active) as led from reports r left join departments d on d.id = r.department_id
      where r.status = 'waiting' and r.deleted_at is null and (r.owner_id <> ? or not ?::boolean) order by r.day, lower(r.title) limit 200`, user.id, await t.setting("another"));
    const isMine = (r) => (r.led && r.head !== r.ownerId && !r.whole ? r.head === user.id : everyone);
    return { mine: rows.filter(isMine), others: everyone ? rows.filter((r) => !isMine(r)) : [] };
  }
  async function look(user, asked) {
    const { mine: own, others } = await waitingFor(user);
    /* With the kind, so that the page can take a step on one of them */
    return { kind: "reports", rows: asked.get("view") === "all" ? [...own, ...others] : own, others: others.length };
  }
  async function approveAll(user, { ids }) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(Number.isInteger)) throw new Refused(400, "That change was not understood.");
    for (const id of new Set(ids)) await t.act(user, "reports", id, "approve", {});
    return { approved: new Set(ids).size };
  }

  /* ---- All of them together ---- */
  /* The approved reports of a time, without counting anything twice: a week's report stands for its days, and one about a whole
     department for its people. `days` is for a single day, for which only the daily ones count. */
  async function gather(from, to, { days = false, department, wholes = true, status = "('approved')", columns = COLUMNS } = {}) {
    const rows = await all(`select ${columns} from reports r where r.status in ${status} and r.deleted_at is null and r.day between ?::date and ?::date ${days ? "and r.every = 'day'" : ""}
      ${wholes ? "" : "and not r.whole"} and (?::integer is null or r.department_id = ?::integer) order by r.day desc, r.id`, days ? from : weekOf(from), to, department ?? null, department ?? null);
    const there = new Set(rows.map((r) => `${r.every} ${r.day} ${r.whole ? `all ${r.departmentId}` : r.ownerId}`));
    const covered = (r) => {
      if (r.whole && r.every === "week") return false;
      if (there.has(`week ${weekOf(r.day)} all ${r.departmentId}`)) return true;
      return !r.whole && r.every === "day" && (there.has(`week ${weekOf(r.day)} ${r.ownerId}`) || there.has(`day ${r.day} all ${r.departmentId}`));
    };
    return rows.filter((r) => r.day >= from && !covered(r));
  }
  const seesAll = (user) => K.level(user, "reports") >= 1;
  async function together(user, asked) {
    if (!seesAll(user) && !user.leads.length) throw noAccess();
    const { by, all: spans } = t.periodOf(asked);
    const now = spans.at(-1);
    const today = K.today();
    const departments = (await all("select id, name from departments where deleted_at is null order by name")).filter((d) => seesAll(user) || user.leads.includes(d.id));
    const wanted = Number(asked.get("department")) || undefined;
    const department = departments.some((d) => d.id === wanted) ? wanted : seesAll(user) ? undefined : departments[0].id;
    const days = by === "day";
    const until = [now.to, today].sort()[0];
    const cal = await calendar(weekOf(now.from), now.to);

    /* Who sent what */
    const sent = await all(`select r.id, r.every, r.day, r.status, r.owner_id as "ownerId", ${t.day("r.sent_at")} as "sentOn", r.counted, cardinality(r.issues) as issues from reports r where ${SENT} and not r.whole and r.deleted_at is null and r.day between ?::date and ?::date`, now.from, now.to);
    const of = new Map(sent.map((r) => [`${r.ownerId} ${r.every} ${r.day}`, r]));
    const people = cal.people.filter((p) => !department || p.department === department).filter((p) => seesAll(user) || user.leads.includes(p.department)).map((p) => {
      const due = cal.due(p, now.from, until).filter((r) => (r.every === "day" ? true : !days && cal.lastOf(p, r.day) <= today)).map((r) => ({ ...r, sent: of.get(`${p.id} ${r.every} ${r.day}`) }));
      const own = sent.filter((r) => r.ownerId === p.id && (!days || r.every === "day"));
      return {
        id: p.id, department: p.department, sent: own.length, waiting: own.filter((r) => r.status === "waiting").length, due: due.length, there: due.filter((r) => r.sent).length,
        late: due.filter((r) => r.sent && r.sent.sentOn > lastDay(r)).length, missing: due.filter((r) => !r.sent && lastDay(r) < today).map(({ every, day }) => ({ every, day })),
        done: own.reduce((n, r) => n + (r.counted.tasks ?? 0), 0), issues: own.reduce((n, r) => n + r.issues, 0),
      };
    });

    /* What they say */
    const rows = await gather(now.from, now.to, { days, department });
    const lines = (name) => rows.flatMap((r) => r[name].map((text) => ({ text, id: r.id, by: r.ownerId, whole: r.whole, department: r.departmentId, day: r.day, every: r.every }))).slice(0, 200);
    /* The same over time, from the numbers alone */
    const over = await gather(spans[0].from, now.to, { days, department, columns: `r.id, r.every, r.day, r.whole, r.owner_id as "ownerId", r.department_id as "departmentId", r.counted, cardinality(r.issues)::integer as issues, cardinality(r.done)::integer as done` });
    const each = (value) => spans.map((s) => over.filter((r) => r.day >= s.from && r.day <= s.to).reduce((n, r) => n + value(r), 0));
    return {
      now, departments, department: department ?? null, started: Boolean(await t.setting("firstDay")), people, issues: lines("issues"), wins: lines("wins"), next: days || by === "week" ? lines("next") : [], reports: rows.length,
      wholes: rows.filter((r) => r.whole).map((r) => ({ id: r.id, title: r.title })), numbers: added(rows.map((r) => r.numbers)), counted: summed(rows.map((r) => r.counted)),
      over: { done: each((r) => r.done), tasks: each((r) => r.counted.tasks ?? 0), issues: each((r) => r.issues) },
    };
  }

  /* ---- On the first page, and on time ---- */
  async function firstPage(user) {
    const today = K.today();
    const start = S.addDays(today, -14);
    const cal = await calendar(weekOf(start), today);
    const me = cal.people.find((p) => p.id === user.id);
    const there = await all("select r.id, r.every, r.day, r.status, r.title from reports r where r.owner_id = ? and not r.whole and r.deleted_at is null and r.day >= ?::date", user.id, weekOf(start));
    const open = me ? cal.due(me, weekOf(start), today).map((r) => ({ ...r, id: there.find((x) => x.every === r.every && x.day === r.day)?.id, status: there.find((x) => x.every === r.every && x.day === r.day)?.status }))
      .filter((r) => !["waiting", "approved", "back"].includes(r.status) && lastDay(r) >= today) : [];
    return {
      open: open.filter((r) => r.every === "day" || cal.lastOf(me, r.day) <= today),
      back: await all("select id, title from reports where owner_id = ? and status = 'back' and deleted_at is null order by day", user.id),
      look: (await waitingFor(user)).mine.length,
    };
  }

  /* In the morning: what can still be sent today, from the days before. This and the next run as the server. */
  const unsent = async (cal, from, today, isDue) => {
    const sent = new Set((await all(`select r.owner_id || ' ' || r.every || ' ' || r.day as key from reports r where ${SENT} and not r.whole and r.deleted_at is null and r.day >= ?::date`, from)).map((r) => r.key));
    return cal.people.map((p) => [p, cal.due(p, from, today).filter((r) => isDue(r, p) && !sent.has(`${p.id} ${r.every} ${r.day}`))]).filter(([, list]) => list.length);
  };
  const asOne = (list) => new Intl.ListFormat("en").format(list.map(named));
  const once = async (what, today) => (await all("insert into reminders (kind, record_id, field, day, before) values ('reports', '0', ?, ?::date, 0) on conflict do nothing returning 1 as here", what, today)).length > 0;
  async function everyDay() {
    const today = K.today();
    const from = S.addDays(weekOf(today), -7);
    if ([0, 6].includes(weekday(today)) || !(await once("morning", today))) return;
    for (const [person, list] of await unsent(await calendar(from, today), from, today, (r) => lastDay(r) === today && r.day < today)) await t.tell([person.id], "due", "reports", null, `Your report${list.length > 1 ? "s" : ""}: ${asOne(list)}`, "It can still be sent today.");
  }
  const soon = {
    due: async () => {
      const at = await t.setting("reportsAt");
      const today = K.today();
      if (!at || (await t.setting("reportsEvery")) === "none" || !(await t.setting("firstDay")) || [0, 6].includes(weekday(today)) || K.clockOf(Date.now()).slice(11, 13) < at) return false;
      return !(await get("select 1 as here from reminders where kind = 'reports' and field = 'today' and day = ?::date", today));
    },
    work: async () => {
      const today = K.today();
      if (!(await once("today", today))) return;
      const cal = await calendar(weekOf(today), S.addDays(weekOf(today), 6));
      for (const [person, list] of await unsent(cal, weekOf(today), today, (r, p) => (r.every === "day" ? r.day : cal.lastOf(p, r.day)) === today)) {
        await t.tell([person.id], "due", "reports", null, `Your report${list.length > 1 ? "s" : ""}: ${asOne(list)}`, "Two minutes are enough. The tracker already put in what it knows.");
      }
    },
  };

  return { kinds, measures, soon, everyDay, gather, reads: { "my-reports": mine, "reports-to-look-at": look, together, "reports-today": firstPage }, writes: { "start-report": begin, "approve-reports": approveAll } };
};

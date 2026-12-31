/* What the company tells its people and when it meets: who was told what and read it, meetings that come back by themselves,
   who came, and one calendar for all of it. */
"use strict";
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { snake, dayIn, noAccess, need } = require("./records.js");

const AHEAD = { week: 35, two: 56, month: 100, quarter: 200 }; /* For so many days, meetings that come back are on the calendar. */
const SOON = 15; /* So many minutes before a meeting, everyone in it hears of it once more. */
const COMMON = ["title", "kind", "lasts", "how", "link", "place", "leadId", "notesId", "people", "closed", "agenda"];

/* ---- The days on which something comes back. By month and quarter it stays on the same one, like the first Monday; and where a
   month has no fifth, it is the last. ---- */
const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
function sameDay(first, months) {
  const from = P.step("month", first, months);
  const day = S.addDays(from, ((weekday(first) - weekday(from) + 7) % 7) + 7 * (Math.ceil(Number(first.slice(8)) / 7) - 1));
  return day.slice(0, 7) === from.slice(0, 7) ? day : S.addDays(day, -7);
}
function daysOf(first, every, until) {
  const nth = { week: (n) => S.addDays(first, 7 * n), two: (n) => S.addDays(first, 14 * n), month: (n) => sameDay(first, n), quarter: (n) => sameDay(first, 3 * n) }[every];
  const days = [];
  for (let day = first; day <= until; day = nth(days.length)) days.push(day);
  return days;
}
/* A regular meeting's own days and moments, as far ahead as they are planned */
function planOf(series) {
  const [first, clock] = K.clockOf(series.firstAt).split("T");
  const until = [S.addDays(K.today(), AHEAD[series.every]), series.untilOn].filter(Boolean).sort()[0];
  return new Map(series.status === "active" ? daysOf(first, series.every, until).map((day) => [day, K.momentAt(`${day}T${clock}`)]) : []);
}

/* What a small company usually needs, for a start */
const USUAL = [
  { title: "Weekly meeting", kind: "weekly", every: "week", how: "online", lasts: 60, at: "09:00", first: (today) => P.step("week", today, 1), agenda: ["What was done last week", "What is in the way", "The numbers of last week", "What comes first this week"] },
  { title: "Monthly meeting", kind: "monthly", every: "month", how: "face", lasts: 120, at: "14:00", first: (today) => S.addDays(P.step("month", today, 1), (5 - weekday(P.step("month", today, 1)) + 7) % 7), agenda: ["Results of each department", "Clients and projects", "Money in and out", "Decisions"] },
  { title: "Quarterly planning", kind: "planning", every: "quarter", how: "face", lasts: 240, at: "09:00", first: (today) => S.addDays(P.step("quarter", today, 1), (8 - weekday(P.step("quarter", today, 1))) % 7), agenda: ["What the last quarter brought", "What we learned", "Goals for the next quarter", "Who does what"] },
];

module.exports = (t) => {
  const { all, get, run } = t;
  const inIt = (row) => [...new Set([row.leadId, row.notesId, ...row.people].filter(Boolean))].sort((a, b) => a - b);
  /* Those who lead it or take notes are in it too. */
  const join = (row) => (row.people = inIt(row));

  /* ---- Meetings that come back ---- */
  const columns = (kind) => Object.keys(K.KINDS[kind].fields).map((name) => `${snake(name)} as "${name}"`).join(", ");
  /* Puts those on the calendar that are not there yet. This runs as the server, which sees all of them. */
  async function plan(by, series) {
    const there = new Set((await all("select series_day as day from meetings where series_id = ?", series.id)).map((m) => m.day));
    const now = new Date().toISOString();
    for (const [day, startAt] of planOf(series)) {
      if (there.has(day) || startAt < now) continue;
      await t.put(by, "meetings", { ...K.newRow("meetings"), ...Object.fromEntries(COMMON.map((name) => [name, series[name]])), startAt, seriesId: series.id, seriesDay: day });
    }
  }
  /* After it changed: those to come follow, except in what someone set for one of them alone. */
  async function follow(by, now, old) {
    const days = planOf(now);
    const [, was] = K.clockOf(old.firstAt).split("T");
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    for (const m of await all(`select id, ${columns("meetings")} from meetings where series_id = ? and status = 'planned' and start_at > now() and deleted_at is null`, now.id)) {
      if (!days.has(m.seriesDay)) {
        await run("update meetings set deleted_at = now(), series_day = null, version = version + 1 where id = ?", m.id);
        continue;
      }
      const moved = Date.parse(m.startAt) !== Date.parse(K.momentAt(`${m.seriesDay}T${was}`));
      await t.put(by, "meetings", { ...m, ...Object.fromEntries(COMMON.filter((name) => same(m[name], old[name])).map((name) => [name, now[name]])), ...(moved ? {} : { startAt: days.get(m.seriesDay) }) }, m.id);
    }
  }
  async function everyDay() {
    for (const row of await all(`select id, created_by as "createdBy", ${columns("series")} from series where status = 'active' and deleted_at is null`)) {
      await plan(row.createdBy ? { id: row.createdBy } : undefined, row);
    }
  }
  const whenItIs = (series) => `${K.label(K.EVERY, series.every)}, from ${K.inWords(series.firstAt)}`;

  /* ---- News ---- */
  /* Whether someone is in a department: with one of its positions, or as its head */
  const isIn = (person, department) => `(exists (select 1 from holds h join positions p on p.key = h.position where h.user_id = ${person} and p.department_id = ${department}) or exists (select 1 from departments d where d.id = ${department} and d.head_id = ${person}))`;
  const peopleIn = async (department) => (await all(`select u.id from users u cross join (select ?::integer as id) as x where u.active and (x.id is null or ${isIn("u.id", "x.id")}) order by u.id`, department ?? null)).map((u) => u.id);
  const tellAll = async (user, row, words) => t.tell(await peopleIn(row.departmentId), "news", "news", row.id, row.title, words);
  const publish = (row, { user }) => Object.assign(row, { publishedAt: new Date().toISOString(), publishedBy: user.id });

  async function shareChecks(row) {
    const { n } = await get("select count(*)::integer as n from attendance where meeting_id = ? and state <> '' and user_id = any (array(select jsonb_array_elements_text(?::jsonb)::integer))", row.id, JSON.stringify(row.people));
    return [["Who came, for everyone in it", n === row.people.length], ["The minutes or a decision", Boolean(row.notes || row.decisions.length)]];
  }

  const kinds = {
    news: {
      page: async (row, user) => {
        if (row.status !== "published") return {};
        const people = await peopleIn(row.departmentId);
        const read = await all("select user_id as person, at from receipts where news_id = ? order by at", row.id);
        const mine = read.some((r) => r.person === user.id);
        return { readers: { people: K.level(user, "company") >= 2 ? people : undefined, read: K.level(user, "company") >= 2 ? read : undefined, of: people.length, n: read.filter((r) => people.includes(r.person)).length, mine, ask: people.includes(user.id) && !mine } };
      },
      steps: {
        publish,
        approve: async (row, context) => {
          publish(row, context);
          const year = K.today().slice(0, 4);
          const { last } = await get("select coalesce(max(substring(number from 6)::integer), 0) as last from news where number ~ ('^' || ? || '-[0-9]+$')", year);
          row.number = `${year}-${String(last + 1).padStart(3, "0")}`;
        },
      },
      afterStep: {
        publish: (row, { user }) => tellAll(user, row, ""), approve: (row, { user }) => tellAll(user, row, `Memorandum ${row.number}`),
        withdraw: (row, { user, note }) => tellAll(user, row, `Withdrawn: ${note}`), revoke: (row, { user, note }) => tellAll(user, row, `Memorandum ${row.number} is withdrawn: ${note}`),
      },
    },
    series: {
      words: whenItIs,
      before: (row) => {
        join(row);
        if (row.untilOn && row.untilOn < K.dayOf(row.firstAt)) throw new Refused(400, "The last one is before the first one.", { field: "untilOn" });
      },
      after: async (row, { user, old }) => {
        await t.asServer(async () => {
          if (old) await follow(user, row, old);
          await plan(user, row);
        });
        if (old && (old.firstAt !== row.firstAt || old.every !== row.every)) await t.tell(row.people, "moved", "series", row.id, row.title, whenItIs(row));
      },
      afterStep: { end: (row, { user, old }) => t.asServer(() => follow(user, row, old)), resume: (row, { user }) => t.asServer(() => plan(user, row)) },
    },
    meetings: {
      words: (row) => K.inWords(row.startAt), quiet: (row) => row.startAt < new Date().toISOString(),
      page: async (row, user) => {
        const runs = K.canChange(user, "meetings", { ...row, status: "planned" });
        const there = await all("select user_id as person, answer, reason, state from attendance where meeting_id = ?", row.id);
        const before = row.seriesId ? await all('select id, status, start_at as "startAt" from meetings where series_id = ? and start_at < ?::timestamptz and deleted_at is null order by start_at desc limit 30', row.seriesId, row.startAt) : [];
        return {
          runs, attendance: there.map((a) => (runs || a.person === user.id ? a : { ...a, reason: "" })), /* Why someone cannot come is not for everyone. */
          earlier: before.map((m) => m.id), last: before.find((m) => m.status === "done"),
          ...(runs && row.status === "planned" && row.startAt < new Date().toISOString() ? { gate: { name: "Before the minutes are shared", checks: await shareChecks(row) } } : {}),
        };
      },
      before: join,
      after: async (row, { old }) => {
        if (old && Date.parse(old.startAt) !== Date.parse(row.startAt) && row.startAt > new Date().toISOString()) await t.tell(row.people, "moved", "meetings", row.id, row.title, `Now ${K.inWords(row.startAt)}`);
      },
      steps: {
        share: async (row) => need("The minutes cannot be shared yet.", await shareChecks(row)),
      },
    },
    events: {
      before: (row, { user }) => {
        if (K.level(user, "company") < 2 && row.kind !== "away") throw new Refused(403, "You can add when you are away. Other dates are added by those who can change things for the whole company.");
        if (row.endOn && row.endOn < row.startOn) throw new Refused(400, "It ends before it starts.", { field: "endOn" });
        if (row.kind !== "away") row.personId = null;
      },
    },
  };

  /* ---- Who read it, who comes, who came ---- */
  async function readNews(user, { id }) {
    const row = await t.one(user, "news", Number(id) || 0);
    if (row.status !== "published") throw new Refused(409, "This does not hold any more.");
    await run("insert into receipts (news_id, user_id) values (?, ?) on conflict do nothing", row.id, user.id);
    await t.touched();
    return {};
  }
  async function remindNews(user, { id }) {
    const row = await t.one(user, "news", Number(id) || 0);
    if (K.level(user, "company") < 2) throw noAccess();
    if (row.status !== "published") throw new Refused(409, "This does not hold any more.");
    const read = new Set((await all("select user_id as id from receipts where news_id = ?", row.id)).map((r) => r.id));
    const left = (await peopleIn(row.departmentId)).filter((person) => !read.has(person));
    await t.tell(left, "due", "news", row.id, row.title, "Read this, and confirm that you did");
    return { told: left.filter((person) => person !== user.id).length };
  }
  const STATES = ["came", "late", "excused", "missed"];
  const mark = (meeting, person, values) => run(`insert into attendance (meeting_id, user_id, ${Object.keys(values)}) values (?, ?, ${Object.keys(values).map(() => "?")}) on conflict (meeting_id, user_id) do update set ${Object.keys(values).map((name) => `${name} = excluded.${name}`)}`, meeting, person, ...Object.values(values));
  async function attend(user, { id, answer, reason }) {
    const row = await t.one(user, "meetings", Number(id) || 0);
    if (!row.people.includes(user.id)) throw new Refused(403, "You are not in this meeting.");
    if (row.status !== "planned" || Date.parse(row.startAt) + row.lasts * 6e4 < Date.now()) throw new Refused(409, "This meeting is over.");
    if (!["yes", "no"].includes(answer)) throw new Refused(400, "Say whether you come.");
    const words = t.checked({ reason: K.fields.text("Why", { max: 300 }) }, { reason }).reason;
    if (answer === "no" && !words) throw new Refused(400, 'Fill in "Why".', { field: "reason" });
    await mark(row.id, user.id, { answer, reason: answer === "no" ? words : "" });
    if (answer === "no") await t.tell([row.leadId], "decided", "meetings", row.id, row.title, `Cannot come: ${words}`);
    await t.touched();
    return {};
  }
  async function came(user, { id, states }) {
    const row = await t.one(user, "meetings", Number(id) || 0);
    if (!K.canChange(user, "meetings", row)) throw row.status === "planned" ? noAccess() : new Refused(409, K.KINDS.meetings.sealedWords);
    if (Date.parse(row.startAt) > Date.now()) throw new Refused(409, "It did not start yet.");
    const given = Object.entries(states && typeof states === "object" ? states : {}).map(([person, state]) => [Number(person), state]);
    if (!given.length || given.some(([person, state]) => !row.people.includes(person) || !STATES.includes(state))) throw new Refused(400, "That change was not understood.");
    for (const [person, state] of given) await mark(row.id, person, { state });
    const names = new Map((await all("select id, name from users")).map((u) => [u.id, u.name]));
    await run("select note_audit(?, 'meetings', ?, ?, 'noted who came', ?)", row.closed ? "closed" : "company", String(row.id), row.title, given.map(([person, state]) => `${names.get(person)}: ${state}`).join(", "));
    await t.touched();
    return {};
  }
  async function usual(user) {
    if (!K.canAdd(user, "series")) throw noAccess();
    const people = (await all("select id from users where active order by id")).map((u) => u.id);
    const today = K.today();
    for (const { at, first, ...more } of USUAL) await t.save(user, "series", { ...K.newRow("series"), ...more, firstAt: K.momentAt(`${first(today)}T${at}`), leadId: user.id, people });
    return { added: USUAL.length };
  }

  /* ---- What people look at ---- */
  const DAY = t.day("m.start_at");
  const listOf = (user, where, ...values) => all(`select n.id, n.title, n.kind, n.number, n.status, n.body, n.confirm, n.published_at as at, n.published_by as by, n.department_id as "departmentId", (select name from departments d where d.id = n.department_id) as "for",
    (select count(*)::integer from files f where f.kind = 'news' and f.record_id = n.id) as files, exists (select 1 from receipts r where r.news_id = n.id and r.user_id = ${Number(user.id)}) as mine, (n.department_id is null or ${isIn(Number(user.id), "n.department_id")}) as "forMe",
    (select count(*)::integer from receipts r where r.news_id = n.id) as read from news n where n.deleted_at is null and ${where}`, ...values);
  async function news(user) {
    return { rows: await listOf(user, "n.status = 'published' order by n.published_at desc limit 40"), waiting: K.level(user, "company") >= 2 ? await listOf(user, "n.status in ('draft', 'waiting') order by n.id desc") : [] };
  }
  const COLUMNS = `m.id, m.title, m.start_at as "startAt", m.lasts, m.how, m.place, m.link, m.lead_id as "leadId", m.notes_id as "notesId", m.closed, coalesce(me() = any (m.people), false) as "inIt", cardinality(m.decisions) as decisions,
    coalesce((select a.answer from attendance a where a.meeting_id = m.id and a.user_id = me()), '') as answer, (select count(*)::integer from attendance a where a.meeting_id = m.id and a.answer = 'yes') as yes`;
  const meet = (where, ...values) => all(`select ${COLUMNS} from meetings m where m.deleted_at is null and ${where}`, ...values);
  const OVER = "m.start_at + make_interval(mins => m.lasts) < now()";
  const meetings = async () => ({
    coming: await meet(`m.status = 'planned' and not (${OVER}) order by m.start_at limit 60`), over: await meet(`m.status = 'planned' and ${OVER} order by m.start_at desc limit 30`),
    done: await meet("m.status = 'done' order by m.start_at desc limit 12"),
  });
  /* For the first page: what they have not read, the meetings they are in, and who is not there today */
  async function today(user) {
    const day = K.today();
    return {
      news: (await listOf(user, `n.status = 'published' and (n.until_on is null or n.until_on >= ?::date) and n.published_at > now() - interval '60 days' order by n.published_at desc limit 20`, day)).filter((n) => n.forMe && !n.mine).slice(0, 5),
      meetings: await meet(`m.status = 'planned' and me() = any (m.people) and not (${OVER}) and ${DAY} <= ?::date order by m.start_at limit 6`, S.addDays(day, 1)),
      minutes: await meet(`m.status = 'planned' and me() in (m.lead_id, m.notes_id) and ${OVER} order by m.start_at limit 10`),
      dates: await all('select id, title, kind, start_on as "startOn", end_on as "endOn", person_id as "personId" from events where deleted_at is null and start_on <= ?::date and coalesce(end_on, start_on) >= ?::date order by kind, id limit 20', day, day),
    };
  }
  /* Everything with a day, of all the kinds that say so, from what this person can see */
  async function calendar(user, asked) {
    const [from, to] = [S.validDate(asked.get("from")), S.validDate(asked.get("to"))];
    if (!from || !to || to < from || to > S.addDays(from, 62)) throw new Refused(400, "That is not a month.");
    const kinds = Object.values(K.KINDS).filter((k) => k.calendar && K.canOpen(user, k.key));
    const wanted = asked.get("kinds")?.split(",");
    const parts = kinds.filter((k) => !wanted || wanted.includes(k.key)).map((k) => {
      const { on, until, what, who, hide = [] } = k.calendar;
      const f = k.fields[on];
      const day = dayIn(`x.${snake(on)}`, f);
      const end = until ? `coalesce(x.${snake(until)}, ${day})` : day;
      return `select '${k.key}' as kind, x.id, x.${snake(k.title)} as name, ${k.fields.status ? "x.status" : "''"} as status, ${what ? `x.${snake(what)}` : "''"} as what, ${who ? `x.${snake(who)}` : "null::integer"} as who, ${f.type === "moment" ? `x.${snake(on)}` : "null::timestamptz"} as at, ${day} as day, ${end} as until
        from ${k.key} x where x.deleted_at is null and x.${snake(on)} is not null ${hide.length ? `and x.status <> all (string_to_array('${hide.join(",")}', ','))` : ""} and ${day} <= '${to}'::date and ${end} >= '${from}'::date`;
    });
    return { rows: parts.length ? await all(`${parts.join(" union all ")} order by day, at nulls first, name limit 1000`) : [], kinds: kinds.map((k) => k.key) };
  }
  /* Who came to the meetings of a week, a month, or longer. Those that are closed count only for who can see them. */
  async function attendance(user, asked) {
    if (K.level(user, "company") < 1) throw noAccess();
    const now = t.periodOf(asked).all.at(-1);
    return {
      now, meetings: (await get(`select count(*)::integer as n from meetings m where m.status = 'done' and m.deleted_at is null and ${DAY} between ?::date and ?::date`, now.from, now.to)).n,
      rows: await all(`select p.id as person, count(*)::integer as invited, ${STATES.map((state) => `count(*) filter (where a.state = '${state}')::integer as ${state}`)} from meetings m cross join unnest(m.people) as p (id) left join attendance a on a.meeting_id = m.id and a.user_id = p.id
        where m.status = 'done' and m.deleted_at is null and ${DAY} between ?::date and ?::date group by p.id order by p.id`, now.from, now.to),
    };
  }

  /* ---- A few minutes before a meeting. This runs as the server. ---- */
  const SOON_DUE = `m.status = 'planned' and m.deleted_at is null and m.start_at between now() and now() + interval '${SOON} minutes'`;
  const soonDue = async () => Boolean(await get(`select 1 as here from meetings m where ${SOON_DUE} and not exists (select 1 from reminders r where r.kind = 'meetings' and r.record_id = m.id::text and r.field = 'soon' and r.day = ${DAY}) limit 1`));
  async function remindSoon() {
    const due = await all(`insert into reminders (kind, record_id, field, day, before) select 'meetings', m.id::text, 'soon', ${DAY}, 0 from meetings m where ${SOON_DUE} on conflict do nothing returning record_id::integer as id`);
    for (const { id } of due) {
      const m = await get("select title, start_at as at, place, people, array(select user_id from attendance where meeting_id = meetings.id and answer = 'no') as away from meetings where id = ?", id);
      await t.tell(m.people.filter((person) => !m.away.includes(person)), "soon", "meetings", id, m.title, `At ${K.clockOf(m.at).slice(11)}${m.place ? `, ${m.place}` : ""}`);
    }
    return due.length;
  }

  return { kinds, reads: { news, meetings, today, calendar, attendance }, writes: { "read-news": readNews, "remind-news": remindNews, attend, came, "usual-meetings": usual }, peopleIn, soonDue, remindSoon, everyDay };
};
Object.assign(module.exports, { daysOf, planOf });

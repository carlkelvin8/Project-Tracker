/* Goals: how far each is, from what the tracker can count or from what was noted, and against how much of its time is gone. */
"use strict";
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess } = require("./records.js");

const clamp = (n) => Math.max(0, Math.min(1, n));
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
/* The days a goal is about, and its deadline */
function frame(goal) {
  const q = Number(goal.quarter) || 0;
  const from = `${String(goal.year).padStart(4, "0")}-${String(q ? 3 * q - 2 : 1).padStart(2, "0")}-01`;
  const to = P.step("day", P.step(q ? "quarter" : "year", from, 1), -1);
  return { from, to, due: goal.due ?? to };
}

module.exports = (t) => {
  const { all, get, run } = t;

  /* ---- What the tracker counts by itself: each from the first day to the last. See K.GAUGES. ---- */
  const counted = (name) => async (from, to) => (await get(`select coalesce(sum(value), 0)::float8 as n from (${t.counts[name].sql}) as x (day, value, channel, campaign) where day between ?::date and ?::date`, from, to)).n;
  const share = async (text, ...values) => {
    const { part, whole } = await get(text, ...values);
    return whole ? Math.round((part / whole) * 1000) / 10 : null;
  };
  const gauges = {
    won: counted("won"), wonValue: counted("worth"), prospects: counted("deals"), leads: counted("leads"), inquiries: counted("inquiries"), meetings: counted("meetings"),
    posts: counted("posts"), reach: counted("reach"), engaged: counted("engaged"), emails: counted("emails"), replies: counted("replies"),
    conversion: (from, to) => share("select count(*) filter (where status <> 'lost')::float8 as part, count(*)::float8 as whole from deals where deleted_at is null and closed_on between ?::date and ?::date", from, to),
    clients: async () => (await get("select count(*)::float8 as n from companies where status = 'client' and deleted_at is null")).n,
    kept: () => share("select count(*) filter (where status = 'client')::float8 as part, count(*)::float8 as whole from companies where status in ('client', 'past') and deleted_at is null"),
    tasks: async (from, to) => (await get(`select count(*)::float8 as n from (${t.finished}) f where f.day between ?::date and ?::date`, from, to)).n,
    /* With `mine`, only on the projects of whoever asks */
    onTime: (from, to, mine) => share(`select count(*) filter (where f.day <= t.due::date)::float8 as part, count(*)::float8 as whole from (${t.finished}) f join tasks t on t.id = f.id where t.due <> '' and f.day between ?::date and ?::date${mine ? " and t.project_id = any ((select my_projects())::text[])" : ""}`, from, to),
    milestones: async (from, to) => (await get(`select count(*)::float8 as n from milestones x join (select record_id, min(at) as at from moves where kind = 'milestones' and now = 'done' group by record_id) m on m.record_id = x.id
      where x.status = 'done' and x.deleted_at is null and ${t.day("m.at")} between ?::date and ?::date`, from, to)).n,
  };

  /* ---- How far a goal is ---- */
  const noted = async (goal, until) => (await get("select value from checkins where goal_id = ? and deleted_at is null and value is not null and day <= ?::date order by day desc, id desc limit 1", goal.id, until))?.value.n ?? null;
  const gaugeOf = (goal) => (goal.measure ? K.GAUGES[goal.measure] : undefined);
  /* Something that adds up is measured against the time that is gone; where something stands is not. */
  const flows = (goal) => (gaugeOf(goal) ? gaugeOf(goal)[3] === "flow" : goal.target?.unit !== "percent");
  async function progress(goal, today = K.today()) {
    const { from, due } = frame(goal);
    const until = due < today ? due : today;
    const value = !gaugeOf(goal) ? await noted(goal, today) : from > today ? null : await t.asServer(() => t.gauges[goal.measure](from, until));
    const target = goal.target?.n;
    const start = goal.startValue?.n ?? 0;
    let done = 0;
    if (value !== null && target !== undefined) done = target < start ? clamp((start - value) / (start - target)) : target === start ? Number(value >= target) : clamp((value - start) / (target - start));
    const pace = flows(goal) ? clamp(today < from ? 0 : days(from, until) / Math.max(1, days(from, due))) : null;
    const state = goal.status !== "open" ? goal.status
      : value !== null && done >= 1 ? "reached"
      : today > due ? "overdue"
      : today < from ? "later"
      : value === null ? "nodata"
      : pace === null ? "going"
      : done >= pace - 0.02 ? "ontrack" : done >= pace - 0.15 ? "atrisk" : "behind";
    return { value, share: Math.round(done * 1000) / 1000, pace: pace === null ? null : Math.round(pace * 1000) / 1000, state, from, due };
  }
  /* The same over its time, by week or by month, for a chart. Nothing for where something only stands now. */
  async function overTime(goal, today) {
    if (gaugeOf(goal) && !flows(goal)) return null;
    const { from, to } = frame(goal);
    const by = goal.quarter ? "week" : "month";
    const spans = [];
    for (let day = P.start(by, from); day <= to; day = P.step(by, day, 1)) spans.push(P.one(by, day));
    const values = [];
    for (const span of spans) {
      const end = [span.to, to, today].sort()[0];
      if (span.from > today) values.push(null);
      else values.push(gaugeOf(goal) ? await t.asServer(() => t.gauges[goal.measure](from, end)) : await noted(goal, end));
    }
    return { spans, values };
  }

  const COLUMNS = "id, version, title, category, year, quarter, due, owner_id as \"ownerId\", department_id as \"departmentId\", measure, unit, start_value as \"startValue\", target, status, money";
  const ORDER = K.KINDS.goals.fields.category.of.map(([key]) => key);
  /* ---- All goals of a year, with how far each is ---- */
  async function board(user, asked) {
    if (K.level(user, "goals") < 1) throw noAccess();
    const today = K.today();
    const years = (await all("select distinct year from goals where deleted_at is null order by year")).map((r) => r.year);
    const year = Number.parseInt(asked.get("year"), 10) || (years.find((y) => y >= Number(today.slice(0, 4))) ?? years.at(-1) ?? Number(today.slice(0, 4)));
    const quarter = ["year", "1", "2", "3", "4"].includes(asked.get("quarter")) ? asked.get("quarter") : "all";
    const rows = await all(`select ${COLUMNS} from goals where deleted_at is null and year = ? and (?::text = 'all' or quarter = ?) order by quarter, due nulls last, lower(title)`, year, quarter, quarter === "year" ? "" : quarter);
    rows.sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
    for (const row of rows) row.progress = await progress(row, today);
    return { kind: "goals", rows, year, quarter, years };
  }
  /* Someone's own, for the first page: those that need them */
  async function mine(user) {
    const rows = await all(`select ${COLUMNS} from goals where owner_id = ? and status = 'open' and deleted_at is null order by due nulls last`, user.id);
    const found = [];
    for (const row of rows) {
      const { state } = await progress(row);
      if (["behind", "overdue"].includes(state)) found.push({ id: row.id, title: row.title, state });
    }
    return { rows: found };
  }

  /* Once a week at most: whoever answers for a goal that is counted by hand, and was not noted for a week, hears of it. */
  async function everyDay() {
    const today = K.today();
    const silent = await all(`select g.id, g.title, g.year, g.quarter, g.due, g.owner_id from goals g join users u on u.id = g.owner_id and u.active
      where g.status = 'open' and g.deleted_at is null and g.measure = '' and ${t.day("g.created_at")} <= ?::date - 7
      and not exists (select 1 from checkins c where c.goal_id = g.id and c.deleted_at is null and c.day > ?::date - 7)`, today, today);
    for (const goal of silent) {
      const { from, due } = frame(goal);
      if (today < from || today > due) continue;
      const first = await all("insert into reminders (kind, record_id, field, day, before) values ('goals', ?, 'checkin', ?::date, 0) on conflict do nothing returning 1 as here", String(goal.id), P.start("week", today));
      if (first.length) await t.tell([goal.owner_id], "due", "goals", goal.id, goal.title, "Note how it is going. A line is enough.");
    }
  }

  const kinds = {
    goals: {
      before: (row) => {
        const unit = gaugeOf(row)?.[1] ?? row.unit;
        row.unit = unit;
        for (const name of ["target", "startValue"]) if (row[name]) row[name] = { n: row[name].n, unit };
        if (unit === "percent" && [row.target, row.startValue].some((f) => f && f.n > 100)) throw new Refused(400, "A percent goes up to 100.", { field: "target" });
        row.money = unit === "money";
        if (row.due && row.due < frame(row).from) throw new Refused(400, "The deadline is before its time starts.", { field: "due" });
      },
      /* Its notes are seen by the same people as the goal. */
      after: (row) => run("update checkins set money = ?, goal_owner_id = ?, version = version + 1 where goal_id = ? and (money, goal_owner_id) is distinct from (?::boolean, ?::integer)", row.money, row.ownerId, row.id, row.money, row.ownerId),
      page: async (row, user) => {
        const today = K.today();
        return { progress: await progress(row, today), over: await overTime(row, today), mayNote: row.status === "open" && (K.level(user, "goals") >= 2 || row.ownerId === user.id) };
      },
    },
    checkins: {
      before: async (row, { user }) => {
        const goal = await get(`select ${COLUMNS} from goals where id = ? and deleted_at is null`, row.goalId);
        if (!goal) throw new Refused(404, "That goal is not there.");
        if (K.level(user, "goals") < 2 && goal.ownerId !== user.id) throw new Refused(403, "How a goal is going is noted by whoever answers for it, or by those who set goals.");
        if (goal.status !== "open") throw new Refused(409, "This goal is closed. Open it again to add to it.");
        if (!goal.measure && !row.value) throw new Refused(400, "Say where it stands now.", { field: "value" });
        if (row.day > K.today()) throw new Refused(400, "That day is still to come.", { field: "day" });
        if (row.value) row.value = { n: row.value.n, unit: goal.unit };
        row.money = goal.money;
        row.goalOwnerId = goal.ownerId;
        row.title = `${goal.title}: ${row.value ? K.figureWords(row.value) : "a note"}`.slice(0, 200);
      },
    },
  };

  return { kinds, gauges, goalProgress: progress, everyDay, reads: { "goals-board": board, "my-goals": mine } };
};

/* Projects: who answers for each, how it is doing, and what it owes and has to keep up. */
"use strict";
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess, notHere } = require("./records.js");

const list = (words) => new Intl.ListFormat("en").format(words);
/* How many of something there are, in words */
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

module.exports = (t) => {
  const { all, get, run } = t;
  const PLAN = `select id, project_id as "projectId", manager_id as "managerId", developer_id as "developerId", backup_id as "backupId", contingency, checks from plans`;
  const planOf = (projectId, except = 0) => get(`${PLAN} where project_id = ? and deleted_at is null and id <> ?::integer order by id limit 1`, projectId, except);
  /* People who left the company do not count as someone who answers. */
  const here = async () => new Set((await all("select id from users where active")).map((u) => u.id));
  const still = (plan, people) => plan && { ...plan, ...Object.fromEntries(["managerId", "developerId", "backupId"].map((name) => [name, people.has(plan[name]) ? plan[name] : null])) };

  /* How each project that can be seen is doing, and why. With `only`, just that one. */
  async function health(only) {
    const today = K.today();
    const soon = S.addDays(today, 14);
    const where = only ? " and id = ?" : "";
    const projects = await all(`select id, name, client, phase, due from projects where deleted_at is null${where} order by added`, ...(only ? [only] : []));
    if (!projects.length) return [];
    const people = await here();
    const plans = new Map();
    for (const plan of await all(`${PLAN} where deleted_at is null order by id desc`)) plans.set(plan.projectId, still(plan, people));
    const tasks = await all("select id, project_id, status, due, needs from tasks where deleted_at is null");
    const by = (rows) => rows.reduce((found, row) => found.set(row.id, row.n), new Map());
    const count = async (table, condition, ...values) => by(await all(`select project_id as id, count(*)::integer as n from ${table} where deleted_at is null and ${condition} group by 1`, ...values));
    const lateItems = await count("deliverables", "status in ('planned', 'doing') and due < ?::date", today);
    const lateMiles = await count("milestones", "status in ('planned', 'doing') and due < ?::date and project_id is not null", today);
    const happened = await count("risks", "status = 'happened'");
    const serious = await count("risks", "status = 'open' and likelihood = 'high' and impact = 'high'");
    const lateUpkeep = await count("upkeep", "status = 'active' and next < ?::date", today);
    return projects.map((project) => {
      const mine = tasks.filter((x) => x.project_id === project.id);
      const byId = new Map(mine.map((x) => [x.id, x]));
      const open = mine.filter((x) => x.status !== "done");
      const overdue = open.filter((x) => x.due && x.due < today).length;
      /* What it waits for is due after it is */
      const crossed = open.filter((x) => x.due && JSON.parse(x.needs).some((id) => byId.get(id)?.status !== "done" && byId.get(id)?.due > x.due)).length;
      const done = mine.length - open.length;
      const plan = plans.get(project.id);
      const missing = K.planMissing(plan);
      const late = [
        project.due && project.due < today && "Past its due date",
        lateItems.get(project.id) && `${many(lateItems.get(project.id), "deliverable")} late`,
        lateMiles.get(project.id) && `${many(lateMiles.get(project.id), "milestone")} late`,
      ].filter(Boolean);
      const risky = [
        overdue && `${many(overdue, "task")} overdue`,
        happened.get(project.id) && `${many(happened.get(project.id), "risk")} happened`,
        serious.get(project.id) && many(serious.get(project.id), "serious risk"),
        crossed && `${many(crossed, "task")} due before what it waits for`,
        project.due >= today && project.due <= soon && mine.length && done / mine.length < 0.7 && `Due soon, with ${Math.round((done / mine.length) * 100)}% done`,
        lateUpkeep.get(project.id) && `${many(lateUpkeep.get(project.id), "maintenance job")} late`,
      ].filter(Boolean);
      const state = project.phase === "complete" ? (lateUpkeep.get(project.id) ? "risk" : "done")
        : project.phase === "hold" ? "hold" : project.phase === "planning" ? "planning"
        : late.length ? "late" : risky.length ? "risk" : missing.length ? "plan" : "ok";
      const unsaid = K.PLAN_NEEDS.filter(([, words]) => missing.includes(words)).map((need) => need[2]);
      const reasons = project.phase === "complete" ? risky.filter((words) => words.endsWith("late")) : [...late, ...risky, ...(project.phase === "active" && unsaid.length ? [`No ${list(unsaid)}`] : [])];
      return { ...project, state, reasons, missing, done, total: mine.length, planId: plan?.id ?? null, managerId: plan?.managerId ?? null, developerId: plan?.developerId ?? null, backupId: plan?.backupId ?? null };
    });
  }

  /* One who can change projects, or manages this one */
  const manages = (user, plan) => K.level(user, "delivery") >= 2 || Boolean(plan?.managerId === user.id);
  async function start(user, { id }) {
    const project = typeof id === "string" && (await get("select * from projects where id = ? and deleted_at is null", id));
    if (!project) throw notHere(K.KINDS.plans);
    const plan = await planOf(project.id);
    if (!manages(user, plan)) throw noAccess();
    if (project.phase === "active") return {};
    /* Saved the usual way, which also holds it to what its plan needs. See db.js. */
    await t.asServer(() => t.change(user, [{ type: "project", row: { ...project, people: project.people && JSON.parse(project.people), phase: "active" } }]));
    return {};
  }
  /* What a client may see of a project besides its tasks: what they get and when, and the points on the way */
  async function report(user, asked) {
    const id = asked.get("id") ?? "";
    if (!(await get("select 1 as here from projects where id = ? and deleted_at is null", id))) throw notHere(K.KINDS.plans);
    return {
      deliverables: await all("select title, status, due, delivered_on as \"deliveredOn\" from deliverables where project_id = ? and deleted_at is null and status <> 'dropped' order by due nulls last, id", id),
      milestones: await all("select title, status, due from milestones where project_id = ? and deleted_at is null and status <> 'dropped' order by due nulls last, id", id),
    };
  }
  /* The points on the way of every project, for the timeline */
  const points = async () => ({ rows: await all(`select m.id, m.title, m.project_id as "projectId", m.due, m.status from milestones m join projects p on p.id = m.project_id and p.deleted_at is null
    where m.deleted_at is null and m.due is not null and m.status <> 'dropped' order by m.due, m.id`) });
  /* For the page of a project, and the list of how all are doing */
  const overview = async (user, asked) => ({ rows: await health(asked.get("id") || undefined) });
  /* Those that need the person who answers for them */
  async function mine(user) {
    const rows = (await health()).filter((p) => [p.managerId, p.developerId].includes(user.id) && ["late", "risk", "plan"].includes(p.state));
    return { rows: rows.map(({ id, name, state, reasons, planId }) => ({ id, name, state, reason: reasons[0] ?? "", planId })) };
  }

  /* Once a week at most, a project manager hears that a project of theirs is late, or has no whole plan. Without a manager, those who can approve projects do. */
  async function everyDay() {
    const week = P.start("week", K.today());
    for (const project of await health()) {
      if (project.phase !== "active" || !["late", "plan"].includes(project.state)) continue;
      const first = await all("insert into reminders (kind, record_id, field, day, before) values ('projects', ?, ?, ?::date, 0) on conflict do nothing returning 1 as here", project.id, project.state, week);
      if (!first.length) continue;
      const people = project.managerId ? [project.managerId] : await t.peopleWith("delivery", 3);
      const words = project.state === "late" ? `Behind: ${project.reasons.slice(0, 2).join(", ")}` : `Its plan needs ${list(project.missing.map((w) => w.toLowerCase()))}`;
      if (project.planId) await t.tell(people, "due", "plans", project.planId, project.name, words);
      else await t.tell(people, "due", "plans", null, project.name, words);
    }
  }

  const PIECES = ["deliverables", "risks", "documents", "upkeep"];
  /* A piece is about the project its plan is about. */
  const tied = async (row) => {
    const plan = await get('select project_id as "projectId" from plans where id = ? and deleted_at is null', row.planId);
    if (!plan) throw new Refused(400, "That plan is not there any more.", { field: "planId" });
    row.projectId = plan.projectId;
  };
  const kinds = {
    plans: {
      before: async (row, { old }) => {
        const project = await get("select name, phase from projects where id = ? and deleted_at is null", row.projectId);
        if (!project) throw new Refused(400, "Choose the project.", { field: "projectId" });
        if (await planOf(row.projectId, old?.id ?? 0)) throw new Refused(409, "That project has a plan already.", { field: "projectId" });
        if (row.backupId && row.backupId === row.developerId) throw new Refused(400, "The backup developer has to be someone else.", { field: "backupId" });
        row.title = project.name;
        if (old && old.projectId !== row.projectId) throw new Refused(400, "A plan stays with its project.", { field: "projectId" });
        const lost = old && project.phase === "active" && K.PLAN_NEEDS.find(([name]) => old[name] && !row[name]);
        if (lost) throw new Refused(409, `An active project keeps what its plan needs. Put it on hold first, or fill in "${lost[1]}".`, { field: lost[0] });
      },
      beforeRemove: async (row) => {
        const project = await get("select phase from projects where id = ? and deleted_at is null", row.projectId);
        if (project?.phase === "active") throw new Refused(409, "An active project keeps its plan. Put the project on hold first.");
        for (const table of PIECES) if (await get(`select 1 as here from ${table} where plan_id = ? and deleted_at is null limit 1`, row.id)) throw new Refused(409, "Delete what belongs to the plan first: its deliverables, risks, documents and maintenance.");
      },
      page: async (row) => {
        const [project] = await health(row.projectId);
        const milestones = await all('select id, title, status, due, owner_id as "ownerId" from milestones where project_id = ? and deleted_at is null and status <> \'dropped\' order by due nulls last, id', row.projectId);
        const missing = K.planMissing(row);
        const gate = !project ? undefined
          : ["planning", "hold"].includes(project.phase) ? { name: "Before it can be active", checks: K.PLAN_NEEDS.map(([, words]) => [words, !missing.includes(words)]) }
          : project.phase === "active" && missing.length ? { name: "What an active project has to have", checks: K.PLAN_NEEDS.map(([, words]) => [words, !missing.includes(words)]) }
          : { name: "Ready to go live", checks: [...K.GO_LIVE.map(([key, words]) => [words, row.checks.includes(key)]),
            ["A release that passed QA is approved or in production", Boolean(await get("select 1 as here from releases where project_id = ? and status in ('approved', 'deployed') and deleted_at is null limit 1", row.projectId))]] };
        return { project, milestones, gate };
      },
    },
    ...Object.fromEntries(PIECES.map((kind) => [kind, { before: tied }])),
  };
  Object.assign(kinds.deliverables, {
    steps: {
      deliver: (row) => Object.assign(row, { deliveredOn: K.today() }),
      accept: (row) => Object.assign(row, { acceptedOn: K.today() }),
      back: (row) => Object.assign(row, { deliveredOn: null }),
      reopen: (row) => Object.assign(row, { deliveredOn: null, acceptedOn: null, acceptedBy: "" }),
    },
  });
  Object.assign(kinds.upkeep, {
    steps: {
      /* On to the next time after today, keeping its day */
      done: (row) => {
        const today = K.today();
        const add = (n) => ({ week: () => S.addDays(row.next, 7 * n), month: () => shift(row.next, n), quarter: () => shift(row.next, 3 * n), year: () => shift(row.next, 12 * n) })[row.every]();
        let n = 1;
        while (add(n) <= today) n += 1;
        Object.assign(row, { lastDone: today, next: add(n) });
      },
    },
  });

  const gauges = {
    delivered: async (from, to) => (await get("select count(*)::float8 as n from deliverables where status = 'accepted' and deleted_at is null and accepted_on between ?::date and ?::date", from, to)).n,
  };

  return { kinds, gauges, everyDay, projectHealth: health, reads: { "projects-health": overview, "project-report": report, "project-points": points, "my-projects": mine }, writes: { "start-project": start }, planOf };
};

/* The same day some months on, or the last day of that month when it is shorter */
function shift(day, months) {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

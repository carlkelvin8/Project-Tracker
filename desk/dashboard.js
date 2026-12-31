/* The dashboard: the company's numbers on one page. Each is counted from the records the way goals and reports count
   them, so that the same name is the same number everywhere. A part shows only to whoever may see its area. Money, sales,
   marketing and support are the company's totals; projects and their tasks are those the person can see, so that a
   private project stays private. */
"use strict";
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { noAccess } = require("./records.js");

const sum = (rows, value) => rows.reduce((n, row) => n + value(row), 0);
/* Goals that need someone first */
const GOAL_ORDER = ["overdue", "behind", "atrisk", "nodata", "going", "ontrack", "later", "reached", "met", "missed", "dropped"];

module.exports = (t) => {
  const { all, get } = t;
  const moments = (column) => `select ${t.day(`x.${column}`)}, 1, null::text, null::integer from tickets x where x.deleted_at is null and x.${column} is not null`;
  const counts = {
    /* Counted by the server, which alone reads the history of tasks, and kept to the projects of whoever asks */
    delivery: { finished: `select f.day, 1, null::text, null::integer from (${t.finished}) f join tasks x on x.id = f.id where x.project_id = any ((select my_projects())::text[])` },
    support: { opened: moments("created_at"), solved: moments("solved_at") },
  };

  /* Each line once, from the newest report that has it */
  const lines = (rows, name, departments) => {
    const found = new Map();
    for (const r of rows) {
      for (const text of r[name]) {
        if (!found.has(text.toLowerCase())) found.set(text.toLowerCase(), { text, id: r.id, by: r.ownerId, department: r.whole ? departments.get(r.departmentId) : undefined });
      }
    }
    return [...found.values()].slice(0, 8);
  };

  async function dashboard(user, asked) {
    if (K.level(user, "dashboard") < 1) throw noAccess();
    const sees = (area) => K.level(user, area) >= 1;
    const { by, all: spans } = t.periodOf(asked);
    const now = spans.at(-1);
    const before = spans.at(-2);
    const today = K.today();
    /* The company's totals, as goals count them. Only for areas they see. */
    const company = (work) => t.asServer(work);
    const gauge = (name, span = now) => company(() => t.gauges[name](span.from, span.to));
    /* [the time before, this time] */
    const both = async (name) => [await gauge(name, before), await gauge(name)];
    const counted = (names, options) => company(() => t.counted(user, names, spans, options));
    const out = { by };

    if (sees("finance")) {
      const overdue = await company(() => get("select count(*)::integer as n, coalesce(sum(total - paid), 0)::float8 as amount from invoices where deleted_at is null and status = 'issued' and due_on < ?::date", today));
      out.money = { over: await counted(["collected", "spent"]), mrr: await gauge("mrr"), cash: await gauge("cash"), owed: await gauge("receivable"), overdue };
    }
    if (sees("sales")) {
      const open = await company(() => all("select status, count(*)::integer as n from deals where deleted_at is null and status = any (string_to_array(?, ',')) group by status", K.OPEN_STAGES.join(",")));
      out.sales = {
        over: await counted(["deals", "leads", "won", "lost"]),
        prospects: sum(open, (r) => r.n), qualified: sum(open.filter((r) => r.status !== K.KINDS.deals.stages[0]), (r) => r.n),
        clients: await gauge("clients"), conversion: await both("conversion"), kept: await gauge("kept"),
      };
    }
    if (sees("marketing")) {
      out.marketing = { over: await counted(["posts", "engaged"]) };
      /* What came of it is counted from the deals, for those who see those */
      if (sees("sales")) {
        out.marketing.brought = await counted(["inquiries", "leads", "meetings", "won", "worth"], { where: t.fromMarketing });
        out.marketing.channels = await company(() => t.split(user, ["inquiries", "leads", "meetings", "won"], "channel", { from: now.from, to: now.to, where: t.fromMarketing }));
      }
    }
    if (sees("delivery")) {
      /* As the person sees them: a private project stays private */
      const projects = await t.projectHealth();
      const phase = (name) => projects.filter((p) => p.phase === name).length;
      const order = ["late", "risk", "plan"];
      out.delivery = {
        active: phase("active"), complete: phase("complete"),
        trouble: projects.filter((p) => order.includes(p.state)).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))
          .slice(0, 8).map(({ id, name, state, reasons }) => ({ id, name, state, reasons })),
        over: await counted(["finished"]), onTime: await company(() => t.gauges.onTime(now.from, now.to, true)),
      };
    }
    if (sees("products")) {
      out.products = await all(`select p.id, p.name, p.status, p.launch_on as "launchOn", ${t.productProgress},
          (select count(*) from milestones m where m.product_id = p.id and m.status <> 'dropped' and m.deleted_at is null)::integer as milestones,
          (select count(*) from milestones m where m.product_id = p.id and m.status = 'done' and m.deleted_at is null)::integer as reached
        from products p where p.deleted_at is null and p.status <> 'dropped' order by p.rank nulls last, lower(p.name) limit 12`);
    }
    if (sees("support")) {
      const open = await company(() => all(`select priority, count(*)::integer as n from tickets where deleted_at is null and status in ${t.unsolvedTickets} group by 1`));
      const late = (await company(() => get(`select count(*)::integer as n from tickets where deleted_at is null and status in ${t.unsolvedTickets} and solve_by < now()`))).n;
      out.support = { open: Object.fromEntries(open.map((r) => [r.priority, r.n])), late, over: await counted(["opened", "solved"]), satisfaction: await gauge("satisfaction"), inTime: await gauge("inTime") };
    }
    if (sees("goals")) {
      /* Without a time asked for, the year in which there are goals next */
      const board = await t.reads["goals-board"](user, new URLSearchParams(asked.get("at") ? { year: now.to.slice(0, 4) } : {}));
      const open = board.rows.filter((r) => r.status === "open");
      out.goals = {
        year: board.year, open: open.length, met: board.rows.filter((r) => r.status === "met").length,
        rows: open.sort((a, b) => GOAL_ORDER.indexOf(a.progress.state) - GOAL_ORDER.indexOf(b.progress.state)).slice(0, 6),
      };
    }
    if (K.canOpen(user, "milestones")) {
      out.milestones = await all(`select id, title, due, status from milestones where deleted_at is null and status in ('planned', 'doing') and due <= ?::date order by due, id limit 8`, S.addDays(today, 30));
    }
    if (sees("reports")) {
      /* What was approved, a department's whole report standing for those of its people */
      const rows = await t.gather(now.from, now.to, { days: by === "day" });
      const departments = await all("select id, name from departments where deleted_at is null order by name");
      const total = (list) => ({
        reports: list.length, tasks: sum(list, (r) => r.counted.tasks ?? 0), minutes: sum(list, (r) => r.counted.minutes ?? 0),
        done: sum(list, (r) => r.done.length), issues: sum(list, (r) => r.issues.length),
      });
      const names = new Map(departments.map((d) => [d.id, d.name]));
      out.reports = {
        departments: departments.map((d) => ({ name: d.name, ...total(rows.filter((r) => r.departmentId === d.id)) })).filter((d) => d.reports),
        total: total(rows), issues: lines(rows, "issues", names), wins: lines(rows, "wins", names), numbers: t.addNumbers(rows.map((r) => r.numbers)).slice(0, 10),
      };
    }
    return out;
  }

  return { counts, reads: { dashboard } };
};

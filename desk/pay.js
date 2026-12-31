/* Profit sharing: what a project brought in, cut into pools by an approved plan and split among the people in each, then
   owed and paid one by one. Everything is worked out from recorded payments and expenses; nobody types it in. */
"use strict";
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");

const portion = (amount, percent) => Number((BigInt(amount) * BigInt(Math.round(percent * 100))) / 10000n);
const slice = (amount, weight, total) => Number((BigInt(amount) * BigInt(weight)) / BigInt(total));
const sum = (rows) => rows.reduce((n, r) => n + r.amount, 0);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const dayWords = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });

/* The commission comes off first, then each pool takes its percent of what the plan cuts from, and the people in a pool
   share it by their weights. What rounding leaves, and pools with nobody in them, stay with the company. */
function split(plan, revenue, expenses, people) {
  const net = revenue - expenses;
  const commission = portion(plan.commissionOn === "gross" ? revenue : Math.max(0, net), plan.commission);
  const base = Math.max(0, (plan.basis === "gross" ? revenue : net) - commission);
  const amounts = new Map(people.map((p) => [p.id, 0]));
  const pools = [["commission", plan.commission, plan.commissionOn, commission], ...K.SHARE_POOLS.map((pool) => [pool, plan.shares[pool] ?? 0, plan.basis, portion(base, plan.shares[pool] ?? 0)])];
  const lines = pools.filter(([, percent]) => percent).map(([pool, percent, of, amount]) => {
    const members = people.filter((p) => p.pool === pool);
    const total = members.reduce((n, p) => n + p.weight, 0);
    let given = 0;
    for (const p of members) {
      amounts.set(p.id, slice(amount, p.weight, total));
      given += amounts.get(p.id);
    }
    return { pool, percent, of, amount, people: members.length, given };
  });
  const shared = [...amounts.values()].reduce((n, a) => n + a, 0);
  return { revenue, expenses, commission, base, kept: net - shared, lines, amounts };
}

module.exports = (t) => {
  const { all, get, run } = t;

  const SHARE_OUT = 'select id, project_id as "projectId", plan_id as "planId", up_to::text as "upTo", status from pay_runs';
  const planOf = (id) => get('select title, basis, commission::float8 as commission, commission_on as "commissionOn", shares, payout_days as "payoutDays", status from pay_plans where id = ?', id);
  const peopleOf = (id) => all('select id, user_id as "userId", pool, weight from pay_people where run_id = ? and deleted_at is null order by id', id);

  /* What the project brought in and cost up to a day that no other share-out has. Asked as the server, for whoever may work
     it out, as not all of them see Finance. */
  async function moneyOf(share) {
    const free = (column) => `not exists (select 1 from pay_runs r where r.id <> ?::integer and r.status in ('waiting', 'approved', 'paid') and r.deleted_at is null and x.id = any (r.${column}))`;
    const payments = await all(`select x.id, x.title, x.paid_on::text as day, x.amount::float8 as amount, x.status from payments x
      where x.project_id = ? and x.status = 'received' and x.deleted_at is null and x.paid_on <= ?::date and ${free("payment_ids")} order by x.paid_on, x.id`, share.projectId, share.upTo, share.id);
    const expenses = await all(`select x.id, x.title, x.paid_on::text as day, x.amount::float8 as amount, x.status from expenses x
      where x.project_id = ? and x.status = 'paid' and x.category <> 'share' and x.deleted_at is null and x.paid_on <= ?::date and ${free("expense_ids")} order by x.paid_on, x.id`, share.projectId, share.upTo, share.id);
    return { payments, expenses };
  }
  /* What it counted when it was sent for approval, to show and to check */
  const listed = (table, ids) => all(`select id, title, paid_on::text as day, amount::float8 as amount, status from ${table} where id = any (array(select jsonb_array_elements_text(?::jsonb)::integer)) order by paid_on, id`, JSON.stringify(ids ?? []));

  /* Works out a draft again, and keeps what it came to with it and with each person. */
  async function recount(id) {
    const share = await get(`${SHARE_OUT} where id = ? and status = 'draft' and deleted_at is null`, id);
    if (!share) return undefined;
    const people = await peopleOf(id);
    const { payments, expenses } = await moneyOf(share);
    const result = split(await planOf(share.planId), sum(payments), sum(expenses), people);
    for (const p of people) {
      const amount = result.amounts.get(p.id);
      await run("update pay_people set amount = ?, version = version + 1, updated_at = now() where id = ? and amount <> ?", amount, p.id, amount);
    }
    const payeeIds = [...new Set(people.filter((p) => result.amounts.get(p.id) > 0).map((p) => p.userId))].sort((a, b) => a - b);
    const values = { revenue: result.revenue, expenses: result.expenses, commission: result.commission, base: result.base, kept: result.kept,
      breakdown: result.lines, paymentIds: payments.map((p) => p.id), expenseIds: expenses.map((e) => e.id), payeeIds };
    const columns = { revenue: values.revenue, expenses: values.expenses, commission: values.commission, base: values.base, kept: values.kept,
      breakdown: values.breakdown, payment_ids: values.paymentIds, expense_ids: values.expenseIds, payee_ids: values.payeeIds };
    const names = Object.keys(columns).join(", ");
    const unchanged = Object.keys(columns).map((n) => `x.${n} is not distinct from pay_runs.${n}`).join(" and ");
    /* Only a count that comes out differently changes the share-out, so no open page is put off for nothing. */
    await run(`update pay_runs set (${names}, version, updated_at) = (select ${names}, pay_runs.version + 1, now() from jsonb_populate_record(null::pay_runs, ?::jsonb))
      where id = ? and not exists (select 1 from jsonb_populate_record(null::pay_runs, ?::jsonb) x where ${unchanged})`, JSON.stringify(columns), id, JSON.stringify(columns));
    return values;
  }
  async function recountDrafts() {
    for (const { id } of await all("select id from pay_runs where status = 'draft' and deleted_at is null order by id")) await recount(id);
  }

  /* Who worked on the project, from what the tracker knows. Only the pools the plan uses, and nobody twice in one. */
  async function suggest(share, user) {
    const plan = await planOf(share.planId);
    const wanted = (pool) => (pool === "commission" ? plan.commission > 0 : (plan.shares[pool] ?? 0) > 0);
    const there = new Set((await peopleOf(share.id)).map((p) => `${p.userId} ${p.pool}`));
    const names = new Map((await all("select id, name from users where active")).map((u) => [u.id, u.name]));
    const found = [];
    const offer = (userId, pool, weight, note) => {
      if (!names.has(userId) || !wanted(pool) || there.has(`${userId} ${pool}`)) return;
      there.add(`${userId} ${pool}`);
      found.push({ userId, pool, weight: Math.max(1, Math.round(weight)), note });
    };
    const project = await get('select manager_id as "managerId", developer_id as "developerId" from plans where project_id = ? and deleted_at is null order by id limit 1', share.projectId);
    offer(project?.managerId, "management", 1, "Project manager");
    const testers = await all("select tester_id as id, count(*)::integer as n from runs where project_id = ? and tester_id is not null and deleted_at is null and (ran_on is null or ran_on <= ?::date) group by 1 order by 1", share.projectId, share.upTo);
    for (const r of testers) offer(r.id, "qa", r.n, plural(r.n, "test run"));
    const qa = new Set((await all("select user_id as id from holds where position = 'qa'")).map((r) => r.id));
    const logged = await all("select x.user_id as id, sum(x.minutes)::float8 as minutes from times x join tasks k on k.id = x.task_id where k.project_id = ? and x.day <= ? group by 1 order by 2 desc, 1", share.projectId, share.upTo);
    const hours = (minutes) => `${Math.round(minutes / 6) / 10} hours logged`;
    for (const r of logged) if (qa.has(r.id) && !testers.length) offer(r.id, "qa", r.minutes / 60, hours(r.minutes));
    const developers = logged.filter((r) => !qa.has(r.id));
    for (const r of developers) offer(r.id, "developers", r.minutes / 60, hours(r.minutes));
    if (!developers.length) offer(project?.developerId, "developers", 1, "Primary developer");
    const tickets = await all("select assignee_id as id, count(*)::integer as n from tickets where project_id = ? and assignee_id is not null and deleted_at is null group by 1 order by 1", share.projectId);
    for (const r of tickets) offer(r.id, "support", r.n, plural(r.n, "ticket"));
    const deal = await get('select d.owner_id as "ownerId", c.owner_id as "campaignOwner" from deals d left join campaigns c on c.id = d.campaign_id where d.project_id = ? and d.deleted_at is null order by d.id limit 1', share.projectId);
    offer(deal?.ownerId, "commission", 1, "Won the deal");
    offer(deal?.campaignOwner, "marketing", 1, "Ran the campaign it came from");
    for (const p of found) await t.put(user, "pay_people", { ...K.newRow("pay_people"), ...p, runId: share.id, title: `${names.get(p.userId)}, ${K.label(K.POOLS, p.pool)}` });
  }

  const inPlan = async (share) => {
    if ((await planOf(share.planId))?.status !== "approved") throw new Refused(409, "Its sharing plan is not approved any more. Send it back, or choose another plan.");
  };
  const stillOpen = async (runId) => {
    const share = await get("select status from pay_runs where id = ? and deleted_at is null", runId);
    if (!share) throw new Refused(404, "That share-out is not there.");
    if (share.status !== "draft") throw new Refused(409, "Who gets what does not change after it was sent for approval.");
  };

  const kinds = {
    pay_plans: {
      steps: {
        /* The first of two approvals leaves it waiting for the second. */
        approve: async (next, { user, old }) => {
          const given = (await all("select user_id as id from approvals where kind = 'pay_plans' and record_id = ? and step = 'Approved' and not void", old.id)).map((r) => r.id);
          if (given.includes(user.id)) throw new Refused(409, "You approved it already. Someone else has to as well.");
          const able = await t.peopleWith("pay", 3);
          if (!given.some((id) => able.includes(id))) next.status = "waiting";
        },
      },
      page: async (row) => {
        if (row.status !== "waiting") return {};
        const given = (await all("select user_id as id from approvals where kind = 'pay_plans' and record_id = ? and step = 'Approved' and not void", row.id)).map((r) => r.id);
        const able = await t.peopleWith("pay", 3);
        return { approving: { given: given.length, others: able.filter((id) => !given.includes(id)) } };
      },
    },
    pay_runs: {
      before: async (row, { old }) => {
        const plan = await get("select status from pay_plans where id = ? and deleted_at is null", row.planId);
        if (!plan || (plan.status !== "approved" && old?.planId !== row.planId)) throw new Refused(400, "Choose a sharing plan that is approved.", { field: "planId" });
        if (row.upTo > K.today()) throw new Refused(400, "Share out money up to today at the latest.", { field: "upTo" });
        if (!row.title) row.title = `${(await get("select name from projects where id = ?", row.projectId))?.name ?? "Project"}, up to ${dayWords(row.upTo)}`.slice(0, 160);
      },
      after: (row) => t.asServer(() => recount(row.id)),
      steps: {
        ask: async (next) => {
          Object.assign(next, await t.asServer(() => recount(next.id)));
          await inPlan(next);
          if (next.revenue <= 0) throw new Refused(409, "Nothing was collected from this project up to that day that is not shared already.");
          if (!next.payeeIds.length) throw new Refused(409, "Nobody gets anything yet. Add who worked on it with Suggest people, or add them by hand.");
        },
        approve: async (next, { user, old }) => {
          await inPlan(old);
          const [payments, expenses] = await t.asServer(async () => [await listed("payments", old.paymentIds), await listed("expenses", old.expenseIds)]);
          if (sum(payments.filter((p) => p.status === "received")) !== old.revenue || sum(expenses.filter((e) => e.status === "paid")) !== old.expenses) {
            throw new Refused(409, "A payment or cost counted in it changed since it was asked for. Send it back and count the money again.");
          }
          next.approvedBy = user.id;
          next.payOn = old.payOn ?? S.addDays(K.today(), (await planOf(old.planId)).payoutDays);
        },
        cancel: async (next) => {
          if (await get("select 1 as here from pay_payouts where run_id = ? and status = 'paid' limit 1", next.id)) throw new Refused(409, "Some of it was paid already. Reverse those expenses under Finance first.");
        },
      },
      afterStep: {
        suggest: (next, { user }) => t.asServer(async () => {
          await suggest(next, user);
          await recount(next.id);
        }),
        recount: (next) => t.asServer(() => recount(next.id)),
        approve: async (next) => {
          for (const p of await all('select id, user_id as "userId", amount::float8 as amount, title, due_on::text as "dueOn" from pay_payouts where run_id = ? and status = \'due\'', next.id)) {
            await t.tell([p.userId], "decided", "pay_payouts", p.id, p.title, `Your share: ${K.peso(p.amount)}, due ${p.dueOn}`);
          }
        },
      },
      /* Those who manage it see what was counted and what is missing; everyone in it sees the breakdown and their part. */
      page: async (row, user) => {
        const mine = (await get("select coalesce(sum(amount), 0)::float8 as n from pay_people where run_id = ? and user_id = ? and deleted_at is null", row.id, user.id)).n;
        if (K.level(user, "pay") < 1) return { mine };
        return t.asServer(async () => {
          const counted = row.status === "draft" ? await moneyOf(row) : { payments: await listed("payments", row.paymentIds), expenses: await listed("expenses", row.expenseIds) };
          const stale = row.status === "draft" && (sum(counted.payments) !== row.revenue || sum(counted.expenses) !== row.expenses);
          const missing = ["paid", "cancelled"].includes(row.status) ? [] : (await all(`select u.name from users u where u.id = any (array(select jsonb_array_elements_text(?::jsonb)::integer))
              and not exists (select 1 from pay_agreements a where a.user_id = u.id and a.status in ('signed', 'ended') and a.deleted_at is null and (a.ends_on is null or a.ends_on >= ?::date))
            order by u.name`, JSON.stringify(row.payeeIds), row.upTo)).map((r) => r.name);
          return { mine, counted, stale, missing };
        });
      },
    },
    pay_people: {
      before: async (row, { old }) => {
        await stillOpen(row.runId);
        if (old && old.runId !== row.runId) throw new Refused(400, "A part stays with its share-out.");
        if (await get("select 1 as here from pay_people where run_id = ? and user_id = ? and pool = ? and id <> ?::integer and deleted_at is null", row.runId, row.userId, row.pool, old?.id ?? 0)) {
          throw new Refused(409, "They are in that pool already.", { field: "userId" });
        }
        row.title = `${(await get("select name from users where id = ?", row.userId))?.name}, ${K.label(K.POOLS, row.pool)}`;
      },
      beforeRemove: (row) => stillOpen(row.runId),
      always: () => t.asServer(recountDrafts),
    },
    pay_payouts: {
      steps: {
        /* The expense is recorded first, as it is what the payout is paid from. */
        pay: async (next, { user, old }) => {
          const share = await get('select status, title, project_id as "projectId", approved_by as "approvedBy", up_to::text as "upTo" from pay_runs where id = ?', old.runId);
          if (share?.status !== "approved") throw new Refused(409, "Its share-out is not approved.");
          if (old.userId === user.id && (await t.setting("another"))) throw new Refused(403, "Someone else has to pay your own share.");
          const payee = (await get("select name from users where id = ?", old.userId))?.name ?? "them";
          const agreed = await get("select 1 as here from pay_agreements where user_id = ? and status in ('signed', 'ended') and deleted_at is null and signed_on <= ?::date and (ends_on is null or ends_on >= ?::date) limit 1",
            old.userId, next.paidOn, share.upTo);
          if (!agreed) throw new Refused(409, `There is no signed agreement with ${payee} for this money. Add it under Agreements and mark it signed first.`);
          await t.inAccount(next.accountId, next.paidOn, "paidOn");
          next.expenseId = await t.asServer(() => t.put(user, "expenses", { ...K.newRow("expenses"), title: `Share, ${payee}, ${share.title}`.slice(0, 160), category: "share", amount: old.amount,
            spentOn: next.paidOn, paidOn: next.paidOn, vendor: payee, projectId: share.projectId, accountId: next.accountId, status: "paid", approvedBy: share.approvedBy, payoutId: old.id }));
        },
      },
      afterStep: { pay: (next) => t.tell([next.userId], "decided", "pay_payouts", next.id, next.title, `Paid: ${K.peso(next.amount)}`) },
    },
    pay_agreements: {
      steps: {
        sign: async (next, { user, old }) => {
          if (old.userId === user.id) throw new Refused(403, "Someone else records your own agreement.");
          if (next.signedOn > K.today()) throw new Refused(400, "That day has not come yet.", { field: "signedOn" });
          if (!(await get("select 1 as here from files where kind = 'pay_agreements' and record_id = ? limit 1", old.id))) throw new Refused(409, "Attach the signed copy first, under Signed copy.");
        },
        end: (next, { old }) => {
          if (next.endsOn < old.signedOn) throw new Refused(400, "It cannot end before it was signed.", { field: "endsOn" });
        },
      },
      afterStep: { sign: (next) => t.tell([next.userId], "decided", "pay_agreements", next.id, next.title, "Recorded as signed") },
    },
  };

  /* ---- The first page: one's own part, and for those who manage it, what waits and what is not shared yet ---- */
  async function overview(user) {
    const level = K.level(user, "pay");
    const today = K.today();
    const mine = await all(`select id, title, amount::float8 as amount, due_on::text as "dueOn", status, paid_on::text as "paidOn" from pay_payouts
      where user_id = ? and status <> 'cancelled' and deleted_at is null order by status, due_on desc limit 100`, user.id);
    const agreed = Boolean(await get("select 1 as here from pay_agreements where user_id = ? and status = 'signed' and deleted_at is null and (ends_on is null or ends_on >= ?::date) limit 1", user.id, today));
    const plans = await all(`select id, title, basis, commission::float8 as commission, commission_on as "commissionOn", shares, payout_days as "payoutDays"
      from pay_plans where status = 'approved' and deleted_at is null order by id desc`);
    const view = { mine, agreed, plans };
    if (level < 1) return view;
    const due = await all(`select p.id, p.user_id as "userId", p.title, p.amount::float8 as amount, p.due_on::text as "dueOn" from pay_payouts p
      where p.status = 'due' and p.deleted_at is null order by p.due_on, p.id limit 200`);
    const waiting = await all(`select 'pay_plans' as kind, id, title from pay_plans where status = 'waiting' and deleted_at is null
      union all select 'pay_runs', id, title from pay_runs where status = 'waiting' and deleted_at is null`);
    const unshared = level < 2 ? [] : await t.asServer(() => all(`select p.id, p.name, sum(x.amount)::float8 as amount from payments x join projects p on p.id = x.project_id and p.deleted_at is null
      where x.status = 'received' and x.deleted_at is null and not exists (select 1 from pay_runs r where r.status in ('waiting', 'approved', 'paid') and r.deleted_at is null and x.id = any (r.payment_ids))
      group by p.id, p.name order by 3 desc, p.name limit 20`));
    return { ...view, manage: { due, waiting, unshared } };
  }

  return { kinds, reads: { "pay-overview": overview } };
};
module.exports.split = split;

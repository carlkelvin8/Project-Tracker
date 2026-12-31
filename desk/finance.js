/* Money: what is billed and paid, what is spent and approved, what is paid for again and again, the accounts and their
   ledger, clients' subscriptions, and the reports made from all of it. What is expected is always kept apart from what
   came in. */
"use strict";
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess, notHere } = require("./records.js");

const MONTHS = { month: 1, quarter: 3, year: 12 };
/* The same day some months later, or the last day of that month when it is shorter */
const monthsLater = (day, n) => {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.toISOString().slice(0, 8)}${String(Math.min(d, last)).padStart(2, "0")}`;
};
const monthName = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const isMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value ?? "");

/* Lists for the numbers over time. See desk/period.js: (day, value, channel, campaign). */
const COLLECTED = "select p.paid_on, p.amount, null::text, null::integer from payments p where p.status = 'received' and p.deleted_at is null";
const SPENT = "select e.paid_on, e.amount, null::text, null::integer from expenses e where e.status = 'paid' and e.category <> 'share' and e.deleted_at is null";
/* What is billed every month on a day: agreements in force and subscriptions */
const AGREEMENTS = "a.deleted_at is null and a.status = 'active' and a.monthly > 0 and (a.start_on is null or a.start_on <= ?::date) and (a.end_on is null or a.end_on >= ?::date or a.renews = 'auto')";
const SUBSCRIPTIONS = "s.deleted_at is null and s.status = 'active' and s.monthly > 0 and s.started_on <= ?::date";

module.exports = (t) => {
  const { all, get, run } = t;
  const see = (user) => {
    if (K.level(user, "finance") < 1) throw noAccess();
  };
  const once = async (kind, id, field, day) => (await all("insert into reminders (kind, record_id, field, day, before) values (?, ?, ?, ?::date, 0) on conflict do nothing returning 1 as here", kind, String(id), field, day)).length > 0;

  /* Money goes into or out of an account only from the day it was opened: what came before is in what it started with. */
  async function inAccount(id, day, field) {
    const account = await get("select name, opened_on::text as opened from accounts where id = ? and deleted_at is null", id);
    if (!account) throw new Refused(400, "Choose an account from the list.", { field: "accountId" });
    if (day < account.opened) throw new Refused(400, `"${account.name}" starts on ${account.opened}. What came before is already in what it started with.`, { field });
    if (day > K.today()) throw new Refused(400, "That day has not come yet.", { field });
  }
  async function fillPayment(row) {
    await inAccount(row.accountId, row.paidOn, "paidOn");
    let from = "";
    if (row.invoiceId) {
      const invoice = await get(`select i.status, i.number, i.company_id as "companyId", i.type, i.project_id as "projectId", (i.total - i.paid)::float8 as owed, c.name as company
        from invoices i left join companies c on c.id = i.company_id where i.id = ? and i.deleted_at is null`, row.invoiceId);
      if (!invoice) throw new Refused(400, "That invoice is not there any more.", { field: "invoiceId" });
      if (invoice.status !== "issued") throw new Refused(400, invoice.status === "paid" ? "That invoice is paid in full already." : "Only an issued invoice can be paid.", { field: "invoiceId" });
      if (row.amount > invoice.owed) throw new Refused(400, `Only ${K.peso(invoice.owed)} is still owed on it.`, { field: "amount" });
      Object.assign(row, { companyId: invoice.companyId, type: invoice.type, projectId: invoice.projectId });
      from = [invoice.number, invoice.company].filter(Boolean).join(", ");
    } else if (row.companyId) {
      from = (await get("select name from companies where id = ?", row.companyId))?.name ?? "";
    }
    if (!row.title) row.title = from || K.label(K.REVENUE_TYPES, row.type);
  }

  /* The database holds these rules too. Asked here first, so that the reason is said. */
  const kinds = {
    accounts: {
      before: async (row, { old }) => {
        if (old && (row.opening !== old.opening || row.openedOn !== old.openedOn) && (await get("select 1 as here from movements where account_id = ? limit 1", old.id))) {
          throw new Refused(409, "Money has moved in this account, so what it started with stays.", { field: "opening" });
        }
      },
    },
    invoices: {
      steps: {
        void: async (next) => {
          if (await get("select 1 as here from payments where invoice_id = ? and status = 'received' and deleted_at is null limit 1", next.id)) throw new Refused(409, "Reverse its payments first.");
        },
        issue: async (next) => {
          if (K.lineTotal(next.items) <= 0) throw new Refused(409, "Add what it is for first, in the Lines tab.");
          if (!next.dueOn) next.dueOn = S.addDays(K.today(), await t.setting("dueDays"));
        },
      },
    },
    payments: { before: async (row, { old }) => { if (!old) await fillPayment(row); } },
    expenses: {
      before: (row) => {
        if (row.category === "share") throw new Refused(400, "A share of profit is paid from its share-out, under Profit sharing.", { field: "category" });
      },
      steps: {
        approve: (next, { user }) => { next.approvedBy = user.id; },
        reject: (next) => { next.approvedBy = null; },
        redo: (next) => { next.approvedBy = null; },
        pay: (next) => inAccount(next.accountId, next.paidOn, "paidOn"),
      },
    },
    tools: {
      before: (row) => {
        if (row.category === "share") throw new Refused(400, "A share of profit is not a tool or service.", { field: "category" });
      },
      steps: {
        /* One payment of an approved tool: an expense, paid right away when it costs about what was approved */
        charge: async (next, { user, old, asked }) => {
          await inAccount(asked.accountId, asked.paidOn, "paidOn");
          const more = asked.charged > Math.round(old.amount * 1.1);
          const row = { ...K.newRow("expenses"), title: `${old.name}, ${monthName(old.nextOn.slice(0, 7))}`, category: old.category, amount: asked.charged, spentOn: asked.paidOn,
            vendor: old.vendor, toolId: old.id, accountId: asked.accountId, status: more ? "draft" : "paid", paidOn: more ? null : asked.paidOn };
          const id = await t.put(user, "expenses", row);
          if (more) {
            await t.put(user, "expenses", { ...row, status: "waiting" }, id);
            await t.tell(await t.peopleWith("finance", 3), "waiting", "expenses", id, row.title, `${K.peso(asked.charged)}, more than usual, so it needs approval`);
          }
          next.nextOn = monthsLater(old.nextOn, MONTHS[old.every]);
        },
      },
    },
    transfers: {
      before: async (row, { old }) => {
        if (old) return;
        if (row.fromId === row.toId) throw new Refused(400, "Choose two different accounts.", { field: "toId" });
        await inAccount(row.fromId, row.movedOn, "movedOn");
        await inAccount(row.toId, row.movedOn, "movedOn");
        if (!row.title) {
          const names = new Map((await all("select id, name from accounts where id in (?, ?)", row.fromId, row.toId)).map((a) => [a.id, a.name]));
          row.title = `${names.get(row.fromId)} to ${names.get(row.toId)}`.slice(0, 160);
        }
      },
      steps: { approve: (next, { user }) => { next.approvedBy = user.id; } },
    },
    subscriptions: {
      before: async (row) => {
        const offer = row.offerId ? await get("select price::float8 as price, per, product_id as \"productId\" from offers where id = ? and deleted_at is null", row.offerId) : undefined;
        if (offer && offer.productId !== row.productId) throw new Refused(400, "That price plan is for another product.", { field: "offerId" });
        if (!row.monthly && offer && offer.per !== "once") row.monthly = offer.per === "year" ? Math.round(offer.price / 12) : offer.price;
        if (!row.monthly) throw new Refused(400, 'Fill in "Every month", or choose a price plan paid monthly or yearly.', { field: "monthly" });
      },
      steps: { stop: (next) => { next.endedOn = K.today(); } },
    },
  };

  /* ---- The monthly invoices of agreements in force and subscriptions, drafted once each ---- */
  async function drafts(month, { user = null, onlyNew = false } = {}) {
    const first = `${month}-01`;
    const last = S.addDays(monthsLater(first, 1), -1);
    const due = await all(`select 'agreements' as kind, a.id, a.title, a.company_id as "companyId", a.project_id as "projectId", a.monthly::float8 as monthly from agreements a
        where ${AGREEMENTS} and not exists (select 1 from invoices i where i.agreement_id = a.id and i.period = ? and i.status <> 'void' and i.deleted_at is null)
      union all select 'subscriptions', s.id, s.title, s.company_id, null, s.monthly::float8 from subscriptions s
        where ${SUBSCRIPTIONS} and not exists (select 1 from invoices i where i.subscription_id = s.id and i.period = ? and i.status <> 'void' and i.deleted_at is null)
      order by 1, 2`, last, first, month, last, month);
    const made = [];
    for (const d of due) {
      if (onlyNew && !(await once(d.kind, d.id, "invoice", first))) continue;
      const agreement = d.kind === "agreements";
      const what = `${d.title}, ${monthName(month)}`;
      made.push(await t.put(user, "invoices", { ...K.newRow("invoices"), title: what.slice(0, 160), companyId: d.companyId, type: agreement ? "maintenance" : "subscription", projectId: d.projectId,
        [agreement ? "agreementId" : "subscriptionId"]: d.id, period: month, items: [{ what: what.slice(0, 300), qty: 1, price: d.monthly }] }));
    }
    return made;
  }
  async function draftMonth(user, input) {
    if (K.level(user, "finance") < 2) throw noAccess();
    const month = isMonth(input.month) ? input.month : K.today().slice(0, 7);
    const made = await drafts(month, { user });
    if (made.length) await t.touched();
    return { made: made.length, month };
  }
  async function everyDay() {
    const today = K.today();
    const made = await drafts(today.slice(0, 7), { onlyNew: true });
    if (made.length) await t.tell(await t.peopleWith("finance", 3), "due", "invoices", made[0], "Monthly invoices", `${made.length} drafted for ${monthName(today.slice(0, 7))}: check and issue them`);
    const week = P.start("week", today);
    for (const invoice of await all("select id, title from invoices where deleted_at is null and status = 'issued' and due_on < ?::date", today)) {
      if (await once("invoices", invoice.id, "overdue", week)) await t.tell(await t.peopleWith("finance", 3), "due", "invoices", invoice.id, invoice.title, "Payment is late. Follow it up.");
    }
  }

  /* ---- Numbers ---- */
  const between = async (list, from, to) => (await get(`select coalesce(sum(value), 0)::float8 as n from (${list}) as x (day, value, channel, campaign) where day between ?::date and ?::date`, from, to)).n;
  const recurring = async (day) => (await get(`select (coalesce((select sum(a.monthly) from agreements a where ${AGREEMENTS}), 0) + coalesce((select sum(s.monthly) from subscriptions s where ${SUBSCRIPTIONS}), 0))::float8 as n`, day, day, day)).n;
  const owed = async () => (await get("select coalesce(sum(total - paid), 0)::float8 as n from invoices where deleted_at is null and status = 'issued'")).n;
  const held = async () => (await get("select coalesce(sum(balance), 0)::float8 as n from accounts where deleted_at is null")).n;
  const byName = (column, table, date, where) => (from, to) => all(`select ${column} as name, sum(amount)::float8 as amount from ${table} where ${where} and deleted_at is null and ${date} between ?::date and ?::date group by 1 order by 2 desc`, from, to);
  const revenueBy = byName("type", "payments", "paid_on", "status = 'received'");
  const spentBy = byName("category", "expenses", "paid_on", "status = 'paid'");

  /* The money page: a period against the one before it, what is in the accounts, what is owed, and what waits */
  async function money(user, asked) {
    see(user);
    const { all: spans } = t.periodOf(asked);
    const [before, now] = spans.slice(-2);
    const today = K.today();
    return {
      before, now, over: await t.counted(user, ["collected", "spent"], spans),
      accounts: await all("select id, name, kind, balance::float8 as balance from accounts where deleted_at is null order by (kind = 'reserve'), name"),
      mrr: await recurring(today), owed: await owed(),
      aging: await all(`select case when due_on >= ?::date then 'current' when due_on >= ?::date - 30 then 'month' when due_on >= ?::date - 60 then 'two' else 'older' end as age,
        count(*)::int as n, sum(total - paid)::float8 as amount from invoices where deleted_at is null and status = 'issued' group by 1`, today, today, today),
      late: await all(`select i.id, i.number, i.title, c.name as company, i.due_on::text as "dueOn", (i.total - i.paid)::float8 as owed from invoices i left join companies c on c.id = i.company_id
        where i.deleted_at is null and i.status = 'issued' and i.due_on < ?::date order by i.due_on limit 10`, today),
      drafts: (await get("select count(*)::int as n from invoices where deleted_at is null and status = 'draft'")).n,
      soon: await all(`select id, name, amount::float8 as amount, next_on::text as "nextOn" from tools where deleted_at is null and status = 'active' and next_on <= ?::date order by next_on limit 10`, S.addDays(today, 30)),
    };
  }

  /* Profit and loss of the period, cash in and out each month, and the months ahead */
  async function reports(user, asked) {
    see(user);
    const { all: spans } = t.periodOf(asked);
    const [before, now] = spans.slice(-2);
    const statement = async (span) => ({ revenue: await revenueBy(span.from, span.to), expenses: await spentBy(span.from, span.to) });
    const today = K.today();
    const month = `${today.slice(0, 7)}-01`;
    const flow = await all(`with m as (select (?::date - make_interval(months => n))::date as first from generate_series(0, 11) as n)
      select to_char(m.first, 'YYYY-MM') as month,
        coalesce(sum(v.amount) filter (where v.amount > 0 and v.kind <> 'transfer'), 0)::float8 as "in",
        coalesce(-sum(v.amount) filter (where v.amount < 0 and v.kind <> 'transfer'), 0)::float8 as "out",
        ((select coalesce(sum(a.opening), 0) from accounts a where a.deleted_at is null and a.opened_on < (m.first + interval '1 month')::date)
          + (select coalesce(sum(x.amount), 0) from movements x where x.on_date < (m.first + interval '1 month')::date))::float8 as closing
      from m left join movements v on v.on_date >= m.first and v.on_date < (m.first + interval '1 month')::date group by m.first order by m.first`, month);
    const deals = K.level(user, "sales") >= 1 ? await get(`select count(*)::int as n, coalesce(sum(coalesce(value, 0) + 12 * coalesce(monthly, 0)), 0)::float8 as worth from deals where deleted_at is null and status = any (string_to_array('${K.OPEN_STAGES.join(",")}', ','))`) : null;
    return { before, now, current: await statement(now), previous: await statement(before), flow, ahead: await ahead(), pipeline: deals, cash: await held() };
  }

  /* Six months ahead, from what is known: unpaid invoices by when they are due, what is billed every month and not yet,
     approved expenses not yet paid, the tools on their days, and other spending as in the last three whole months. */
  async function ahead() {
    const today = K.today();
    const first = `${today.slice(0, 7)}-01`;
    const months = [0, 1, 2, 3, 4, 5].map((n) => monthsLater(first, n).slice(0, 7));
    const rows = new Map(months.map((month) => [month, { month, invoiced: 0, recurring: 0, approved: 0, tools: 0, other: 0 }]));
    const within = (day) => rows.get(day < first ? months[0] : day.slice(0, 7));
    for (const invoice of await all("select coalesce(due_on, ?::date)::text as due, (total - paid)::float8 as owed from invoices where deleted_at is null and status = 'issued'", today)) {
      const row = within(invoice.due);
      if (row) row.invoiced += invoice.owed;
    }
    for (const month of months) {
      const start = `${month}-01`;
      const end = S.addDays(monthsLater(start, 1), -1);
      rows.get(month).recurring = (await get(`select coalesce(sum(monthly), 0)::float8 as n from (
          select a.monthly from agreements a where ${AGREEMENTS} and not exists (select 1 from invoices i where i.agreement_id = a.id and i.period = ? and i.status in ('issued', 'paid') and i.deleted_at is null)
          union all select s.monthly from subscriptions s where ${SUBSCRIPTIONS} and not exists (select 1 from invoices i where i.subscription_id = s.id and i.period = ? and i.status in ('issued', 'paid') and i.deleted_at is null)
        ) as x`, end, start, month, end, month)).n;
    }
    rows.get(months[0]).approved = (await get("select coalesce(sum(amount), 0)::float8 as n from expenses where deleted_at is null and status = 'approved'")).n;
    /* Shares of profit that are approved and not yet paid, in the month they are due, for those who may see them */
    for (const share of await all("select due_on::text as due, amount::float8 as amount from pay_payouts where deleted_at is null and status = 'due'")) {
      const row = within(share.due);
      if (row) row.approved += share.amount;
    }
    const horizon = S.addDays(monthsLater(first, 6), -1);
    for (const tool of await all("select amount::float8 as amount, every, next_on::text as \"nextOn\" from tools where deleted_at is null and status = 'active'")) {
      for (let day = tool.nextOn; day <= horizon; day = monthsLater(day, MONTHS[tool.every])) within(day).tools += tool.amount;
    }
    const other = (await get("select coalesce(sum(amount), 0)::float8 / 3 as n from expenses where deleted_at is null and status = 'paid' and tool_id is null and category <> 'share' and paid_on >= ?::date and paid_on < ?::date", monthsLater(first, -3), first)).n;
    for (const month of months.slice(1)) rows.get(month).other = Math.round(other / 100) * 100; /* In whole pesos */
    let balance = await held();
    return [...rows.values()].map((row) => {
      balance += row.invoiced + row.recurring - row.approved - row.tools - row.other;
      return { ...row, balance };
    });
  }

  /* How a product's subscriptions are doing. The amounts are for those who see finance. */
  async function subscriptionStats(user, asked) {
    const money = K.level(user, "finance") >= 1;
    if (!money && K.level(user, "products") < 2) throw noAccess();
    const row = await t.asServer(() => get(`select (count(*) filter (where status = 'active'))::int as active, (count(*) filter (where status = 'ended'))::int as ended,
      coalesce(sum(monthly) filter (where status = 'active'), 0)::float8 as monthly from subscriptions where deleted_at is null and product_id = ?`, Number(asked.get("product")) || 0));
    return { active: row.active, ended: row.ended, ...(money ? { monthly: row.monthly } : {}) };
  }

  /* An invoice with everything it takes to print it */
  async function invoicePrint(user, asked) {
    see(user);
    const id = Number(asked.get("id")) || 0;
    const invoice = await get(`select i.number, i.title, i.status, i.items, i.total::float8 as total, i.paid::float8 as paid, i.about, i.issued_on::text as "issuedOn", i.due_on::text as "dueOn",
      c.name as company, c.legal_name as "legalName", c.bill_to as "billTo", c.tin, c.address, c.city, c.country from invoices i left join companies c on c.id = i.company_id where i.id = ? and i.deleted_at is null`, id);
    if (!invoice) throw notHere(K.KINDS.invoices);
    const payments = await all("select paid_on::text as \"paidOn\", amount::float8 as amount, method, reference from payments where invoice_id = ? and status = 'received' and deleted_at is null order by paid_on, id", id);
    return { ...invoice, payments, from: await t.setting("companyName"), payTo: await t.setting("payTo") };
  }

  const counts = { finance: { collected: COLLECTED, spent: SPENT } };
  const gauges = {
    revenue: (from, to) => between(COLLECTED, from, to),
    spending: (from, to) => between(SPENT, from, to),
    profit: async (from, to) => (await between(COLLECTED, from, to)) - (await between(SPENT, from, to)),
    mrr: () => recurring(K.today()),
    cash: held,
    receivable: owed,
  };

  return {
    kinds, counts, gauges, everyDay, inAccount,
    reads: { money, "money-reports": reports, "invoice-print": invoicePrint, "subscription-stats": subscriptionStats },
    writes: { "draft-invoices": draftMonth },
  };
};

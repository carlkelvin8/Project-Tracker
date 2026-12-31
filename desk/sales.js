/* The pipeline: what happens around a deal, prospects from a spreadsheet, and how sales are going. */
"use strict";
const crypto = require("node:crypto");
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess } = require("./records.js");

module.exports = (t) => {
  const { all, get, run } = t;
  const worth = (d = "t") => `(coalesce(${d}.value, 0) + 12 * coalesce(${d}.monthly, 0))`;
  const nextDay = async () => S.addDays(K.today(), await t.setting("followUp"));
  const bump = "version = version + 1, updated_at = now()";
  const nameOf = async (table, id) => (id ? (await get(`select name from ${table} where id = ?`, id))?.name : undefined) ?? "";

  const kinds = {
    companies: {
      before: async (row, { old }) => {
        const same = await get("select id, name from companies where lower(name) = lower(?) and deleted_at is null and id <> ? limit 1", row.name, old?.id ?? 0);
        if (same) throw new Refused(409, `${same.name} is already here. If this is another branch, add its place to the name.`, { field: "name" });
      },
    },
    contacts: {
      /* Whoever asked for no emails is on a list that only someone who can approve emails can lift. */
      before: async (row, { old }) => {
        if (!old?.noEmail || row.noEmail || !row.email) return;
        const listed = await t.asServer(() => get("select 1 as here from suppressions where lower(address) = lower(?) and status = 'active' and deleted_at is null", row.email));
        if (listed) throw new Refused(409, "This address is on the do-not-email list. Someone who can approve emails has to lift it there first.", { field: "noEmail" });
      },
      after: (row) => (row.main && row.companyId ? run(`update contacts set main = false, ${bump} where company_id = ? and id <> ? and main`, row.companyId, row.id) : undefined),
    },
    deals: {
      columns: [`${worth()} as worth`, "(select m.rank from companies c join markets m on m.id = c.market_id where c.id = t.company_id) as rank"],
      before: async (row, { old }) => {
        const contact = row.contactId && row.contactId !== old?.contactId && (await get("select company_id as company from contacts where id = ?", row.contactId));
        if (contact?.company && contact.company !== row.companyId) throw new Refused(400, "That contact is at another business.", { field: "contactId" });
        if (!old && !row.nextOn) row.nextOn = await nextDay();
      },
      steps: {
        win: async (row) => Object.assign(row, { closedOn: K.today(), nextOn: null, nextStep: "", lostWhy: "" }),
        lose: async (row) => Object.assign(row, { closedOn: K.today(), nextOn: null, nextStep: "" }),
        reopen: async (row) => Object.assign(row, { closedOn: null, lostWhy: "", nextOn: await nextDay() }),
        /* The project gets the tasks every new client starts with, a day apart. */
        onboard: async (row, { user, asked }) => {
          if (!asked.project || row.projectId) return;
          row.projectId = crypto.randomUUID();
          const owner = await nameOf("users", row.ownerId);
          const tasks = (await t.setting("onboarding")).map((title, i) => ({ type: "task", row: { id: crypto.randomUUID(), projectId: row.projectId, title: title.slice(0, 200), owner, due: S.addDays(K.today(), i + 1), pos: (i + 1) * 1024, source: `deals:${row.id}` } }));
          const client = await nameOf("companies", row.companyId);
          await t.asServer(async () => {
            await t.change(user, [{ type: "project", row: { id: row.projectId, name: asked.project, client } }, ...tasks]);
            /* With its plan started: the client and what they bought are known. Who runs it is for the team to say. */
            await t.put(user, "plans", { ...K.newRow("plans"), title: asked.project, projectId: row.projectId, companyId: row.companyId, dealId: row.id, productId: row.productId });
          });
        },
      },
      afterStep: { win: (row) => run(`update companies set status = 'client', ${bump} where id = ? and status <> 'client'`, row.companyId) },
    },
    activities: {
      /* What a deal says about itself goes along, and it is followed up on again some days later. */
      before: async (row) => {
        if (row.dealId) {
          const deal = await get('select company_id as "companyId", contact_id as "contactId" from deals where id = ?', row.dealId);
          row.companyId = deal.companyId;
          row.contactId ??= deal.contactId;
        } else if (row.contactId) row.companyId ??= (await get("select company_id as id from contacts where id = ?", row.contactId)).id;
        if (row.dealId) row.nextOn ??= await nextDay();
        else Object.assign(row, { nextOn: null, nextStep: "" });
        if (!row.companyId && !row.contactId) throw new Refused(400, "Say which business, contact or deal it was about.", { field: "companyId" });
      },
      after: async (row, { old }) => {
        if (old || !row.dealId) return;
        await run(`update deals set next_on = ?::date, next_step = ?, ${bump} where id = ? and status = any (string_to_array('${K.OPEN_STAGES.join(",")}', ','))`,
          row.nextOn, row.nextStep, row.dealId);
      },
    },
  };

  /* ---- Prospects from a spreadsheet ---- */
  const MOST = 200;
  const COLUMNS = { company: 160, market: 80, city: 80, website: 1000, phone: 60, contact: 120, role: 80, email: 200, origin: 200 };
  async function prospects(user, { rows, deals, origin }) {
    if (!K.canAdd(user, "companies")) throw noAccess();
    if (!Array.isArray(rows) || !rows.length || rows.length > MOST) throw new Refused(400, `Send 1 to ${MOST} rows at a time.`);
    const done = { added: 0, contacts: 0, deals: 0, problems: [] };
    const markets = new Map((await all("select id, lower(name) as name from markets where deleted_at is null")).map((m) => [m.name, m.id]));
    const companies = new Map((await all("select id, lower(name) as name from companies where deleted_at is null")).map((c) => [c.name, c.id]));
    const emails = new Set((await all("select lower(email) as email from contacts where email <> '' and deleted_at is null")).map((c) => c.email));
    const erased = await t.erasedAddresses();
    const next = await nextDay();
    for (const [i, given] of rows.entries()) {
      const row = Object.fromEntries(Object.entries(COLUMNS).map(([name, max]) => [name, String(given?.[name] ?? "").trim().slice(0, max)]));
      const problem = (words) => done.problems.push({ row: i, words });
      if (!row.company) { problem("No name of a business"); continue; }
      if (row.website && !/^https?:/i.test(row.website)) row.website = `https://${row.website}`;
      if (row.website && !S.validLink(row.website)) { problem(`"${row.website}" is not a web address, so it was left out`); row.website = ""; }
      if (row.email && !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(row.email)) { problem(`"${row.email}" is not an email address, so it was left out`); row.email = ""; }
      /* The business may still be added, without the person who asked to be erased. */
      if (row.email && erased.has(t.addressMark(row.email))) { problem("The person asked to be erased, so they were not added"); Object.assign(row, { contact: "", email: "", phone: "", role: "" }); }
      const known = companies.get(row.company.toLowerCase());
      let marketId = markets.get(row.market.toLowerCase()) ?? null;
      if (row.market && !marketId) markets.set(row.market.toLowerCase(), (marketId = await t.put(user, "markets", { ...K.newRow("markets"), name: row.market })));
      const from = row.origin || String(origin ?? "").trim().slice(0, 200);
      const companyId = known ?? (await t.put(user, "companies", { ...K.newRow("companies"), name: row.company, marketId, city: row.city, website: row.website, phone: row.phone, email: row.contact ? "" : row.email, origin: from, ownerId: user.id }));
      if (known) problem("Already here");
      else {
        companies.set(row.company.toLowerCase(), companyId);
        done.added++;
      }
      let contactId = null;
      if (row.contact && !(row.email && emails.has(row.email.toLowerCase()))) {
        contactId = await t.put(user, "contacts", { ...K.newRow("contacts"), name: row.contact, companyId, role: row.role, email: row.email, phone: row.phone, main: !known, origin: from });
        if (row.email) emails.add(row.email.toLowerCase());
        done.contacts++;
      }
      if (deals && !known) {
        await t.put(user, "deals", { ...K.newRow("deals"), title: String(deals).trim().slice(0, 160) || "First offer", companyId, contactId, ownerId: user.id, nextOn: next });
        done.deals++;
      }
    }
    await t.touched();
    return done;
  }

  /* ---- What can be counted ---- */
  const LINE = K.KINDS.deals.stages;
  const closed = "d.deleted_at is null and d.closed_on is not null";
  const deals = (when, value, where) => `select ${when}, ${value}, d.source, d.campaign_id from deals d where ${where}`;
  const won = (value, where = "true") => deals("d.closed_on", value, `${closed} and d.status <> 'lost' and ${where}`);
  const counts = {
    sales: {
      deals: deals(t.day("d.created_at"), "1", "d.deleted_at is null"),
      inquiries: deals(t.day("d.created_at"), "1", "d.deleted_at is null and d.inbound"),
      /* On the day it first was further than a prospect */
      leads: `select ${t.day("m.at")}, 1, d.source, d.campaign_id from deals d join (select record_id as id, min(at) as at from moves where kind = 'deals' and now = any (string_to_array('${LINE.slice(1).join(",")}', ',')) group by 1) m using (id) where d.deleted_at is null`,
      meetings: `select ${t.day("a.at")}, 1, d.source, d.campaign_id from activities a left join deals d on d.id = a.deal_id where a.kind in ('meeting', 'demo') and a.deleted_at is null and a.at <= now()`,
      won: won("1"), once: won("d.value", "d.value is not null"), yearly: won("12 * d.monthly", "d.monthly is not null"), worth: won(worth("d")), daysToWin: won(`d.closed_on - ${t.day("d.created_at")}`),
      lost: deals("d.closed_on", "1", `${closed} and d.status = 'lost'`),
    },
  };

  /* ---- How sales are going ---- */
  async function sales(user, asked) {
    if (K.level(user, "sales") < 1) throw noAccess();
    const { all: spans } = t.periodOf(asked);
    const [before, now] = spans.slice(-2);
    const within = `between '${now.from}'::date and '${now.to}'::date`;
    const line = LINE.join(",");
    const by = async (name, from) => all(`select ${name} as name, count(*)::integer as added, (count(*) filter (where d.status in ('won', 'onboarding', 'done')))::integer as won,
      coalesce(sum(${worth("d")}) filter (where d.status in ('won', 'onboarding', 'done')), 0)::float8 as worth from deals d ${from} where d.deleted_at is null and ${t.day("d.created_at")} ${within} group by 1 order by 4 desc, 2 desc limit 12`);
    const lost = `${closed} and d.status = 'lost' and d.closed_on ${within}`;
    return {
      before, now, over: await t.counted(user, ["deals", "leads", "meetings", "won", "lost", "once", "yearly", "daysToWin"], spans),
      /* Of the deals added in this time, how far each has come */
      funnel: await all(`select far, count(*)::integer as n from (select max(array_position(string_to_array('${line}', ','), m.now)) as far from moves m join deals d on d.id = m.record_id and d.deleted_at is null
        where m.kind = 'deals' and ${t.day("d.created_at")} ${within} group by m.record_id) as x where far is not null group by far`),
      open: await all(`select status, count(*)::integer as n, sum(${worth("d")})::float8 as worth, sum(${worth("d")} * coalesce(d.chance, (?::jsonb->>d.status)::integer) / 100.0)::float8 as likely
        from deals d where d.deleted_at is null and d.status = any (string_to_array('${K.OPEN_STAGES.join(",")}', ',')) group by status`, JSON.stringify(K.CHANCE)),
      sources: await by("d.source", ""), markets: await by("coalesce(k.name, '')", "join companies c on c.id = d.company_id left join markets k on k.id = c.market_id"),
      people: await by("coalesce(u.name, '')", "left join users u on u.id = d.owner_id"),
      lost: await all(`select lost_why as name, count(*)::integer as n from deals d where ${lost} group by 1 order by 2 desc`),
      talks: await all(`select coalesce(u.name, '') as name, a.kind, count(*)::integer as n from activities a left join users u on u.id = a.owner_id where a.deleted_at is null and ${t.day("a.at")} ${within} group by 1, 2`),
    };
  }

  const measures = {
    talks: `select ${t.day("a.at")}, a.owner_id, 1 from activities a where a.deleted_at is null and a.kind <> 'note' and a.owner_id is not null`,
    won: "select d.closed_on, d.owner_id, 1 from deals d where d.deleted_at is null and d.closed_on is not null and d.status <> 'lost' and d.owner_id is not null",
  };

  return { kinds, counts, measures, reads: { sales }, writes: { prospects } };
};

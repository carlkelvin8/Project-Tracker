/* What a product needs before it can be approved, and before it can be launched. The roadmap over all of them. */
"use strict";
const K = require("../public/kinds.js");
const { noAccess, need } = require("./records.js");

const USUAL = [
  ["Something people can try", "A trial account or a recording, with made-up data."],
  ["Page on the website", "What it does, for whom, what it costs, and how to ask for a demo."],
  ["Product overview PDF", "One page to send along with a proposal."],
  ["Terms and privacy notice", "What clients agree to, what happens to their data, and how it is deleted."],
  ["Guide for new clients", "How to start, step by step, with pictures."],
  ["Support is ready", "Who answers, how fast, and what to do about the usual problems."],
  ["Launch campaign", "Teasers and launch posts are written and approved under Marketing."],
  ["Backups and monitoring", "Its data is backed up, a restore was tried, and someone hears of it when it stops working."],
  ["First businesses to offer it to", "Under Sales, with a contact person for each."],
];

module.exports = (t) => {
  const { all, get } = t;
  const progress = `(select count(*) from features f where f.product_id = p.id and f.first and f.status <> 'dropped' and f.deleted_at is null)::integer as first,
    (select count(*) from features f where f.product_id = p.id and f.first and f.status = 'done' and f.deleted_at is null)::integer as "firstDone"`;

  async function toApprove(product) {
    const found = new Set((await all("select distinct kind from studies where product_id = ? and found <> '' and deleted_at is null", product.id)).map((s) => s.kind));
    return [
      ["Someone leads it", Boolean(product.ownerId)],
      ["The problem and what it does are written down", Boolean(product.problem && product.offer)],
      ["Market research, with what was learned", found.has("market") || found.has("rival")],
      ["What possible customers say, from interviews, a survey or a trial", ["interview", "survey", "trial"].some((kind) => found.has(kind))],
    ];
  }
  async function toLaunch(product) {
    const { first, firstDone } = await get(`select ${progress} from products p where p.id = ?`, product.id);
    const list = await get("select count(*)::integer as n, (count(*) filter (where status in ('done', 'skipped')))::integer as done from launches where product_id = ? and deleted_at is null", product.id);
    const price = await get("select 1 as here from offers where product_id = ? and status = 'approved' and deleted_at is null limit 1", product.id);
    return [
      [`Everything in the first version is done (${firstDone} of ${first})`, first > 0 && first === firstDone],
      [`The launch list is done (${list.done} of ${list.n})`, list.n > 0 && list.done === list.n],
      ["An approved price", Boolean(price)],
      ["A release of it that passed QA is in production", Boolean(await get("select 1 as here from releases where product_id = ? and status = 'deployed' and deleted_at is null limit 1", product.id))],
      ...(product.rules ? [["Someone qualified confirmed that it follows its rules", product.rulesMet && Boolean(product.rulesBy)]] : []),
    ];
  }
  const usualFor = async (id) => {
    const there = new Set((await all("select lower(title) as title from launches where product_id = ? and deleted_at is null", id)).map((r) => r.title));
    return USUAL.filter(([title]) => !there.has(title.toLowerCase()));
  };

  return {
    productProgress: progress,
    kinds: {
      products: {
        page: async (row, user) => ({
          ...(["proposed", "researching", "validating", "waiting"].includes(row.status) ? { gate: { name: "Before it can be approved", checks: await toApprove(row) } } : {}),
          ...(["approved", "building"].includes(row.status) ? { gate: { name: "Before it can be launched", checks: await toLaunch(row) } } : {}),
          usual: K.canAdd(user, "launches") ? (await usualFor(row.id)).length : 0,
        }),
        steps: {
          ask: async (row) => need("It cannot be approved yet.", await toApprove(row)),
          approve: async (row) => need("It cannot be approved yet.", await toApprove(row)),
          launch: async (row) => need("It cannot be launched yet.", await toLaunch(row)),
          resume: async (row) => {
            row.status = (await get("select was from moves where kind = 'products' and record_id = ? and now = 'paused' order by id desc limit 1", row.id))?.was || "proposed";
          },
        },
      },
    },
    reads: {
      roadmap: async (user, asked) => {
        if (!K.canOpen(user, "products")) throw noAccess();
        /* Without a year, the one in which something is planned next */
        const { next } = await get(`select extract(year from min(day))::integer as next from (select due as day from milestones where status in ('planned', 'doing') and deleted_at is null and product_id is not null
          union all select launch_on from products where status not in ('launched', 'dropped') and deleted_at is null) as x where day >= ?::date`, K.today());
        const year = /^20\d\d$/.test(asked.get("year") ?? "") ? asked.get("year") : (next ?? K.today().slice(0, 4));
        return {
          year: Number(year),
          products: await all(`select p.id, p.name, p.status, p.rank, p.horizon, p.launch_on as "launchOn", ${progress} from products p
            where p.deleted_at is null and p.status <> 'dropped' order by p.rank nulls last, lower(p.name)`),
          milestones: K.canOpen(user, "milestones") ? await all(`select id, title, product_id as "productId", due, status from milestones
            where deleted_at is null and product_id is not null and status <> 'dropped' and (due is null or due between ?::date and ?::date) order by due nulls last, id`, `${year}-01-01`, `${year}-12-31`) : [],
        };
      },
    },
    writes: {
      /* Adds what is not on the launch list of a product yet. */
      launches: async (user, { product }) => {
        const row = await t.one(user, "products", Number(product) || 0);
        if (!K.canAdd(user, "launches")) throw noAccess();
        const items = await usualFor(row.id);
        for (const [title, about] of items) await t.put(user, "launches", { ...K.newRow("launches"), title, about, productId: row.id });
        await t.touched();
        return { added: items.length };
      },
    },
  };
};

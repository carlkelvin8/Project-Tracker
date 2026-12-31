/* Marketing: what a plan, a campaign or a post needs before it can be approved, using it again elsewhere, and what came of
   it all. That is counted from the inquiries, leads, meetings and deals it brought in, not only from what was posted. */
"use strict";
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess, need } = require("./records.js");

module.exports = (t) => {
  const { all, get } = t;
  const NAMES = ["inquiries", "leads", "meetings", "won", "worth", "engaged", "reach", "posts"];
  /* What marketing brought in: through one of its channels, or by a campaign */
  const OURS = `(channel = any (string_to_array('${K.CHANNELS.map(([key]) => key).join(",")}', ',')) or campaign is not null)`;
  const posted = "x.status = 'posted' and x.deleted_at is null";
  const engaged = "coalesce(x.reactions, 0) + coalesce(x.comments, 0) + coalesce(x.shares, 0) + coalesce(x.clicks, 0)";
  const count = (value, where = "") => `select ${t.day("x.posted_at")}, ${value}, x.channel, x.campaign_id from content x where ${posted} ${where}`;
  const counts = { marketing: { posts: count("1"), reach: count("x.reach", "and x.reach is not null"), engaged: count(engaged) } };

  const between = (row) => {
    if (row.startOn && row.endOn && row.endOn < row.startOn) throw new Refused(400, "It ends before it starts.", { field: "endOn" });
  };
  const hasAim = (row) => Object.keys(row).some((name) => name.startsWith("aim") && row[name]);
  const kinds = {
    campaigns: {
      before: between,
      page: async (row, user) => ({ results: await t.total(user, NAMES, { where: "campaign = ?", values: [row.id] }) }),
      steps: {
        ask: (row) => need("It cannot be approved yet.", [["Someone leads it", row.ownerId], ["The days it runs", row.startOn && row.endOn], ["Where it runs", row.channels.length], ["What is in it for them", row.message], ["What it should bring", hasAim(row)]]),
      },
    },
    workplans: {
      before: between,
      page: async (row, user) => ({ results: await t.total(user, NAMES, { from: row.startOn, to: row.endOn, where: OURS }) }),
      steps: { ask: (row) => need("It cannot be approved yet.", [["What it should achieve", row.goal], ["What will be done", row.steps.length], ["What it should bring", hasAim(row)]]) },
    },
    content: {
      columns: [`${engaged.replaceAll("x.", "t.")} as engaged`],
      steps: {
        ask: async (row) => {
          const file = row.words || (await get("select 1 as here from files where kind = 'content' and record_id = ? limit 1", row.id));
          need("It cannot be approved yet.", [["Its text or a file", file], ["The day to post it on", row.postAt]]);
        },
        post: (row) => {
          if (Date.parse(row.postedAt) > Date.now() + 6e5) throw new Refused(400, "That is still to come.", { field: "postedAt" });
        },
        count: (row) => Object.assign(row, { countedOn: K.today() }),
        reopen: (row) => Object.assign(row, { postAt: null }),
      },
    },
  };

  /* The same thing for other channels. Each copy is changed to fit, and needs its own approval. */
  async function reuse(user, { id, channels }) {
    const row = await t.one(user, "content", Number(id) || 0);
    if (!K.canAdd(user, "content")) throw noAccess();
    const wanted = t.checked({ channels: K.fields.many("Where", K.CHANNELS, { required: true }) }, { channels }).channels;
    const { title, format, campaignId, productId, words, brief } = row;
    for (const channel of wanted) await t.put(user, "content", { ...K.newRow("content"), title, format, campaignId, productId, words, brief, channel, ownerId: user.id, status: "writing", fromId: row.id });
    await t.touched();
    return { added: wanted.length };
  }

  /* For one day it is the daily report, for a week the weekly one. */
  async function marketing(user, asked) {
    if (K.level(user, "marketing") < 1) throw noAccess();
    const { all: spans } = t.periodOf(asked);
    const now = spans.at(-1);
    const campaigns = await t.split(user, NAMES, "campaign", { from: now.from, to: now.to, where: "campaign is not null" });
    const names = (await t.names([[{ fields: { x: { name: "x", type: "ref", to: "campaigns" } } }, campaigns.map((c) => ({ x: Number(c.key) }))]])).campaigns ?? {};
    const pieces = (where, order, ...values) => all(`select x.id, x.title, x.channel, x.status, x.post_at as "postAt", x.posted_at as "postedAt", x.owner_id as "ownerId", x.reach, x.counted_on as "countedOn", ${engaged} as engaged
      from content x where x.deleted_at is null and ${where} order by ${order} limit 20`, ...values);
    return {
      now, over: await t.counted(user, NAMES, spans, { where: OURS }), hidden: K.level(user, "sales") < 1,
      channels: await t.split(user, NAMES, "channel", { from: now.from, to: now.to, where: OURS }),
      campaigns: campaigns.map((c) => ({ ...c, name: names[c.key] ?? "Hidden or deleted" })),
      posted: await pieces(`x.status = 'posted' and ${t.day("x.posted_at")} between ?::date and ?::date`, "engaged desc, x.id desc", now.from, now.to),
      late: await pieces("x.status not in ('posted', 'dropped') and x.post_at < now()", "x.post_at"),
      next: await pieces(`x.status not in ('posted', 'dropped') and x.post_at >= now() and ${t.day("x.post_at")} <= ?::date`, "x.post_at", S.addDays(K.today(), 7)),
      /* What did best in the last three months and was not used again since */
      again: await pieces(`x.status = 'posted' and x.posted_at > now() - interval '90 days' and ${engaged} > 0 and not exists (select 1 from content y where y.from_id = x.id and y.deleted_at is null)`, "engaged desc, x.id desc"),
    };
  }

  const measures = { posts: `select ${t.day("x.posted_at")}, x.owner_id, 1 from content x where ${posted} and x.owner_id is not null` };

  return { kinds, counts, measures, fromMarketing: OURS, reads: { marketing }, writes: { reuse } };
};

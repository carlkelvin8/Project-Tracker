/* What only the readiness checklist needs: its summary, a list to start from, and no "ready" without the document. */
"use strict";
const K = require("../public/kinds.js");
const { Refused } = require("../refused.js");
const { noAccess } = require("./records.js");

/* [name, topic, what ready means, whether it needs a document] */
const USUAL = [
  ["Website domain", "web", "Registered in the name of the company, renewed by itself, and at least two people can sign in to where it is registered."],
  ["Company website", "web", "Open on the company's domain over https, with what you offer, how to reach you, and a privacy notice."],
  ["Professional email accounts", "web", "An address on the company's domain for each person, with two-step sign-in. SPF, DKIM and DMARC are set, so that mail arrives."],
  ["Email signatures", "web", "Everyone uses the same one: name, position, company, phone and website."],
  ["Email proposal templates", "sales", "One for each product, checked by whoever approves them. They are under Email, Templates."],
  ["Company profile PDF", "sales", "Who you are, what you do and how to reach you, in the company's look.", true],
  ["Product overview PDFs", "sales", "One page for each product: whom it helps, with what, and the next step.", true],
  ["Business cards", "sales", "Printed for everyone who meets clients.", true],
  ["Marketing calendar", "sales", "The first month is planned under Marketing, with someone for each post."],
  ["Prospect database", "sales", "Businesses to reach first are under Sales, with a contact person and where the details come from."],
  ["Cold email campaigns", "sales", "The first one is written and approved. Everyone in it can say that they do not want more."],
  ["Profit-sharing agreement", "company", "Approved by the executives, and signed by everyone it is about.", true],
  ["Internal documentation", "company", "How you work, where things are, and who to ask, where everyone can read it."],
  ["Product development roadmap", "work", "Each product has a lead, milestones with dates, and what the first version has."],
  ["Support workflow", "work", "Clients know how to ask for help. Someone answers, someone steps in, and there are times to answer by."],
  ["QA standards", "work", "What has to be tested before anything goes to clients, and who signs it off."],
];

module.exports = (t) => {
  const missing = async () => {
    const there = new Set((await t.all("select lower(title) as title from readiness where deleted_at is null")).map((r) => r.title));
    return USUAL.filter(([title]) => !there.has(title.toLowerCase()));
  };
  return {
    kinds: {
      readiness: {
        before: async (row, { old }) => {
          const files = old && (await t.get("select 1 as here from files where kind = 'readiness' and record_id = ? limit 1", old.id));
          if (row.status === "done" && row.proof && !files) throw new Refused(409, `"${row.title}" needs a document. Add it first, then mark this as ready.`, { field: "status" });
          if (row.status !== "blocked") row.blocker = "";
        },
      },
    },
    reads: {
      readiness: async (user) => {
        if (!K.canOpen(user, "readiness")) throw noAccess();
        return {
          firstDay: await t.setting("firstDay"),
          topics: await t.all(`select topic, count(*)::integer as total, (count(*) filter (where status = 'done'))::integer as ready,
            (count(*) filter (where status = 'blocked'))::integer as blocked, (count(*) filter (where status <> 'done' and due < ?::date))::integer as late
            from readiness where deleted_at is null and status <> 'skipped' group by topic`, K.today()),
          usual: K.canAdd(user, "readiness") ? (await missing()).length : 0,
        };
      },
    },
    writes: {
      /* Adds what is not there yet of the list above. */
      readiness: async (user) => {
        if (!K.canAdd(user, "readiness")) throw noAccess();
        const due = await t.setting("firstDay");
        const items = await missing();
        for (const [title, topic, about, proof = false] of items) await t.put(user, "readiness", { ...K.newRow("readiness"), title, topic, about, proof, due });
        await t.touched();
        return { added: items.length };
      },
    },
  };
};

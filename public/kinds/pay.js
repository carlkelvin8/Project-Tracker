/* Profit sharing and commissions: the rules for sharing, share-outs of what a project brought in, who gets what, what
   is owed and paid, and the written agreements behind it. Nothing is paid until executives approve it. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, money, number, percent, choice, project, ref } = K.fields;

  K.POOLS = [["commission", "Commission"], ["developers", "Developers"], ["management", "Project management"], ["qa", "Quality assurance"],
    ["support", "Technical support"], ["marketing", "Marketing"], ["company", "Company (retained)"]];
  K.SHARE_POOLS = K.POOLS.map(([key]) => key).filter((key) => key !== "commission");

  /* A percent for each pool, together 100. A pool without one is left out. */
  function cleanShares(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Give each pool a percent.");
    const shares = {};
    let total = 0;
    for (const key of K.SHARE_POOLS) {
      const n = Number(value[key] ?? 0);
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`${K.label(K.POOLS, key)} has to be from 0 to 100.`);
      const hundredths = Math.round(n * 100);
      if (hundredths) shares[key] = hundredths / 100;
      total += hundredths;
    }
    if (total !== 10000) throw new Error(`The shares add up to ${total / 100}%. They have to make 100%.`);
    return shares;
  }
  K.sharesText = (shares) => K.SHARE_POOLS.filter((key) => shares?.[key]).map((key) => `${K.label(K.POOLS, key)} ${shares[key]}%`).join(", ");

  /* What the server works out, kept with the share-out as it was */
  const worked = (label, words) => ({ type: "custom", label, set: true, hide: true, start: [], clean: (value) => value, words });
  const count = (one) => (value) => (value?.length ? `${value.length} ${one}${value.length === 1 ? "" : "s"}` : "");

  K.add({
    pay_plans: {
      area: "pay", one: "sharing plan", many: "sharing plans", title: "title", open: true, approvers: 2, waits: ["waiting"], showFinal: true,
      sees: (me, row) => K.level(me, "pay") >= 1 || ["approved", "retired"].includes(row.status),
      sealed: ["waiting", "approved", "retired"], sealedWords: "A plan that was sent for approval does not change. Make a new one from it.", removeWhile: ["draft"],
      fields: {
        title: text("Plan", { required: true, max: 120, placeholder: "Like: project sharing 2027" }),
        basis: choice("Pools are cut from", [["net", "Net profit"], ["gross", "Gross revenue"]], { start: "net", pills: true }),
        commission: percent("Commission, percent", { start: 0, placeholder: "For whoever brought the client" }),
        commissionOn: choice("Commission is cut from", [["gross", "Gross revenue"], ["net", "Net profit"]], { start: "gross" }),
        payoutDays: number("Paid within, days", { start: 15, min: 0, max: 365 }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["approved", "Approved", "good"], ["retired", "Retired"]], { start: "draft", flow: true }),
        shares: { type: "custom", label: "Shares", editor: "shares", start: { company: 100 }, sample: { developers: 40, company: 60 }, clean: cleanShares, words: (value) => K.sharesText(value) },
        about: long("Notes", { placeholder: "What counts, what does not, and anything agreed" }),
      },
      facts: ["basis", "commission", "commissionOn", "payoutDays", "status"], tabs: [["Shares", ["shares"]], ["Notes", ["about"]]],
      columns: ["title", "basis", "commission", "status"], filters: ["status"], sort: "-createdAt",
      empty: "The rules for sharing what projects bring in: the percent for each pool, and the commission. Two executives approve a plan before it is used.",
      actions: {
        ask: { label: "Ask for approval", from: ["draft"], to: "waiting", main: true, note: "What the approvers should know" },
        approve: { label: "Approve", from: ["waiting"], to: "approved", level: 3, step: "Approved", main: true },
        back: { label: "Send back", from: ["waiting"], to: "draft", level: 3, step: "Sent back", words: "What should change", reopens: true },
        retire: { label: "Retire it", from: ["approved"], to: "retired", level: 3, step: "Retired", words: "Why it is retired" },
      },
    },
    pay_runs: {
      area: "pay", one: "share-out", many: "share-outs", title: "title", open: true, waits: ["waiting"], takes: ["pay_people"], final: ["paid", "cancelled"], showFinal: true,
      sees: (me, row) => K.level(me, "pay") >= 1 || (["approved", "paid"].includes(row.status) && Boolean(row.payeeIds?.includes(me.id))),
      sealed: ["waiting", "approved", "paid", "cancelled"], sealedWords: "A share-out that was sent for approval does not change.", removeWhile: ["draft"],
      fields: {
        title: text("Share-out", { max: 160, placeholder: "Filled in from the project and the date" }),
        projectId: project("Project", { required: true }), planId: ref("Sharing plan", "pay_plans", { required: true }),
        upTo: date("Money up to", { required: true }), payOn: date("Pay on", { missing: "Set when approved" }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["approved", "Approved", "look"], ["paid", "Paid", "good"], ["cancelled", "Cancelled"]], { start: "draft", flow: true }),
        revenue: money("Collected", { set: true, start: 0 }), expenses: money("Project costs", { set: true, start: 0 }), commission: money("Commission", { set: true, start: 0 }),
        base: money("Cut into pools", { set: true, start: 0 }), kept: money("Left for the company", { set: true, start: 0, negative: true }),
        breakdown: worked("Breakdown", (lines) => (lines ?? []).map((l) => `${K.label(K.POOLS, l.pool)} ${K.peso(l.amount)}`).join(", ")),
        paymentIds: worked("Payments counted", count("payment")), expenseIds: worked("Costs counted", count("cost")), payeeIds: worked("Paid people", count("person")),
        approvedBy: person("Approved by", { set: true, missing: "Not yet", sample: null }), about: long("Notes"),
      },
      facts: ["projectId", "planId", "upTo", "payOn", "status"], factsMore: ["approvedBy"], tabs: [["Notes", ["about"]]],
      start: () => ({ upTo: K.today() }),
      columns: ["title", "projectId", "revenue", "kept", "status"], filters: ["status", "projectId", "planId"], sort: "-createdAt",
      parts: [["pay_people", "runId", "pool", "Who gets what"], ["pay_payouts", "runId", "dueOn", "Payouts"]],
      empty: "What a project brought in, shared by an approved plan. Each person sees their own part once it is approved.",
      actions: {
        suggest: { label: "Suggest people", from: ["draft"] },
        recount: { label: "Count the money again", from: ["draft"] },
        ask: { label: "Ask for approval", from: ["draft"], to: "waiting", main: true, note: "What the approver should know" },
        approve: { label: "Approve", from: ["waiting"], to: "approved", level: 3, another: true, step: "Approved", main: true },
        back: { label: "Send back", from: ["waiting"], to: "draft", level: 3, step: "Sent back", words: "What should change", reopens: true },
        cancel: { label: "Cancel it", from: ["waiting", "approved"], to: "cancelled", level: 3, step: "Cancelled", words: "Why it is cancelled" },
      },
    },
    pay_people: {
      area: "pay", one: "person's part", many: "people's parts", title: "title", open: true, files: false, quick: false, parentStates: ["draft"],
      sees: (me, row) => K.level(me, "pay") >= 1 || row.userId === me.id,
      fields: {
        title: text("Part", { set: true }), runId: ref("Share-out", "pay_runs", { required: true, parent: true }),
        userId: person("Person", { required: true }), pool: choice("Pool", K.POOLS.filter(([key]) => key !== "company"), { start: "developers" }),
        weight: number("Weight", { start: 1, min: 1, max: 1000000, placeholder: "Like hours or points" }), amount: money("Gets", { set: true, start: 0 }),
        note: text("Based on", { max: 200, placeholder: "Like: 32 hours on the project" }),
      },
      facts: ["runId", "userId", "pool", "weight"], tabs: [["Note", ["note"]]],
      columns: ["userId", "pool", "weight", "amount", "note"], partColumns: ["userId", "pool", "weight", "amount", "note"], filters: ["pool", "userId"], sort: "pool",
      empty: "Who worked on it, in which pool, and with what weight. The pool's money is split by the weights.",
    },
    pay_payouts: {
      area: "pay", one: "payout", many: "payouts", title: "title", open: true, only: true, remove: false, files: false, needs: 3, dates: "dueOn", final: ["paid", "cancelled"], showFinal: true,
      sees: (me, row) => K.level(me, "pay") >= 1 || row.userId === me.id,
      fields: {
        title: text("Payout", { set: true }), runId: ref("Share-out", "pay_runs", { set: true }), userId: person("To", { set: true }), amount: money("Amount", { set: true }),
        dueOn: date("Due", { remind: [3, 0], remindWho: [], reminds: "Payout due:" }),
        status: choice("State", [["due", "Due", "warn"], ["paid", "Paid", "good"], ["cancelled", "Cancelled"]], { start: "due", flow: true }),
        accountId: ref("Paid from", "accounts", { set: true }), paidOn: date("Paid on", { set: true, missing: "Not yet" }), expenseId: ref("Expense", "expenses", { set: true, hide: true }),
      },
      facts: ["runId", "userId", "amount", "dueOn", "status", "paidOn", "accountId"],
      columns: ["userId", "title", "amount", "dueOn", "status", "paidOn"], partColumns: ["userId", "amount", "dueOn", "status", "paidOn"],
      filters: ["status", "userId"], sort: "dueOn", search: ["title"],
      empty: "What is owed from approved share-outs, and when it was paid.",
      actions: {
        pay: { label: "Mark as paid", from: ["due"], to: "paid", level: 3, main: true, step: "Paid", ask: { accountId: ref("From account", "accounts", { required: true }), paidOn: date("Paid on", { required: true }) } },
      },
    },
    pay_agreements: {
      area: "pay", one: "agreement", many: "agreements", title: "title", open: true, filesName: "Signed copy",
      sees: (me, row) => K.level(me, "pay") >= 1 || (row.userId === me.id && row.status !== "draft"),
      sealed: ["signed", "ended"], sealedWords: "A signed agreement does not change. End it and add a new one.", removeWhile: ["draft"],
      fields: {
        title: text("Agreement", { required: true, max: 160, placeholder: "Like: profit sharing agreement 2027" }), userId: person("With", { required: true }),
        signedOn: date("Signed on", { set: true, missing: "Not yet" }), endsOn: date("Ends on", { missing: "No end" }),
        status: choice("State", [["draft", "Draft"], ["signed", "Signed", "good"], ["ended", "Ended"]], { start: "draft", flow: true }), about: long("Notes"),
      },
      facts: ["userId", "signedOn", "endsOn", "status"], tabs: [["Notes", ["about"]]],
      columns: ["title", "userId", "signedOn", "endsOn", "status"], filters: ["status", "userId"], sort: "-createdAt",
      empty: "The written agreements behind profit sharing. Nothing is paid to anyone without a signed one, with its copy attached.",
      actions: {
        sign: { label: "Mark as signed", from: ["draft"], to: "signed", level: 3, main: true, step: "Signed", ask: { signedOn: date("Signed on", { required: true }) } },
        end: { label: "End it", from: ["signed"], to: "ended", level: 3, step: "Ended", words: "Why it ends", ask: { endsOn: date("Ends on", { required: true }) } },
      },
    },
  });
})(this);

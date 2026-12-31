/* What the assistant says without an AI: worded from the records, so it costs nothing and makes nothing up. Each takes
   what desk/assistant.js gathered, and gives lines: "## Heading" and "- one point". */
"use strict";
const K = require("../public/kinds.js");
const L = require("../public/letters.js");

const peso = (amount) => K.peso(Math.round(amount * 100));
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const lower = (text) => String(text).toLowerCase();
/* "2026-12-30" reads better as "Dec 30, 2026". Only for dates from the records, not for words someone typed. */
const on = (day) => String(day).replace(/\b(\d{4})-(\d\d)-(\d\d)\b/g, (all, y, m, d) => new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", dateStyle: "medium" }));
const change = ({ before, now }, show = String) => (before === now ? `${show(now)}, the same as before` : `${show(now)}, ${now > before ? "up" : "down"} from ${show(before)}`);
const section = (title, lines) => {
  const found = lines.filter(Boolean);
  return found.length ? [`## ${title}`, ...found.map((line) => `- ${line}`), ""] : [];
};
const text = (...parts) => parts.flat(Infinity).join("\n").trim();
const list = (items) => new Intl.ListFormat("en").format(items);
const unique = (items) => [...new Set(items)];

/* The company's numbers, with what to do about them first */
function overview(f) {
  const out = [];
  const todo = [];
  const { money, sales, marketing, projects, products, support, goals, reports, milestonesSoon } = f;
  if (money) {
    out.push(section("Money", [
      `Collected ${change(money.collected, peso)}.`, `Spent ${change(money.spent, peso)}.`,
      `Net ${money.netProfit.now < 0 ? "loss" : "profit"} of ${peso(Math.abs(money.netProfit.now))}.`,
      money.monthlyRecurring > 0 && `Monthly recurring revenue of ${peso(money.monthlyRecurring)}.`,
      `${peso(money.stillToCome)} still to come, ${peso(money.inTheAccounts)} in the accounts.`,
      money.pastDue.invoices > 0 && `${n(money.pastDue.invoices, "invoice")} past due, ${peso(money.pastDue.amount)}.`,
    ]));
    if (money.pastDue.invoices) todo.push(`Collect the ${n(money.pastDue.invoices, "invoice")} past due, ${peso(money.pastDue.amount)}. (CFO)`);
    if (money.netProfit.now < 0) todo.push("More was spent than collected. Look at the expenses and the tools paid for. (CFO)");
  }
  if (sales) {
    out.push(section("Sales", [
      `${n(sales.openProspects, "open prospect")}, ${sales.qualifiedLeads} of them past the first stage.`,
      `${n(sales.activeClients, "active client")}.`,
      `Won ${change(sales.won)}. Lost ${sales.lost.now}.`,
      sales.conversionPercent.now !== null && `${Math.round(sales.conversionPercent.now)}% of the deals that closed were won.`,
    ]));
    if (!sales.openProspects) todo.push("There are no open prospects. Add dental clinics to the pipeline first. (Marketing and sales)");
    else if (!sales.newDeals.now) todo.push("No new prospect was added. Find new ones. (Marketing)");
  }
  if (marketing) {
    out.push(section("Marketing", [
      `${n(marketing.posts.now, "post")}, with ${marketing.engagement.now} reactions, comments, shares and clicks.`,
      marketing.inquiries && `Brought ${n(marketing.inquiries.now, "inquiry", "inquiries")}, ${n(marketing.leads.now, "lead")}, ${n(marketing.meetings.now, "meeting")} and ${n(marketing.won.now, "win")}.`,
    ]));
    if (marketing.inquiries && marketing.posts.now && !marketing.inquiries.now) todo.push("The posts brought no inquiries. Try another message or channel. (CMO)");
  }
  if (projects) {
    out.push(section("Projects", [
      `${n(projects.active, "active project")}, ${projects.completed} completed.`,
      `${n(projects.tasksFinished.now, "task")} finished${projects.onTimePercent === null ? "" : `, ${Math.round(projects.onTimePercent)}% on time`}.`,
      ...projects.inTrouble.map((p) => `${p.project}: ${lower(p.state)}. ${p.because.slice(0, 3).join(", ")}.`),
    ]));
    if (projects.inTrouble.length) todo.push(`Get ${list(projects.inTrouble.slice(0, 3).map((p) => p.project))} back on track. (Project managers)`);
  }
  if (products) out.push(section("Products", products.map((p) => `${p.product}: ${lower(p.stage)}, ${lower(p.firstVersion)}.`)));
  if (support) {
    const open = Object.values(support.open).reduce((a, b) => a + b, 0);
    out.push(section("Support", [
      `${n(open, "open ticket")}${support.open.urgent ? `, ${support.open.urgent} urgent` : ""}, ${support.pastTheirTime} past their time.`,
      `${support.opened.now} opened, ${support.solved.now} solved.`,
      support.ratingOutOf5 !== null && `Clients rate the help ${support.ratingOutOf5} of 5.`,
    ]));
    if (support.pastTheirTime) todo.push(`Solve the ${n(support.pastTheirTime, "ticket")} past ${support.pastTheirTime === 1 ? "its" : "their"} time. (Support)`);
  }
  if (goals?.open) {
    out.push(section(`Goals for ${goals.year}`, [`${n(goals.open, "open goal")}, ${goals.met} met.`,
      ...goals.needAttention.map((g) => `${g.goal}: ${lower(g.state)}, ${g.percentDone}% done${g.owner ? ` (${g.owner})` : ""}.`)]));
    if (goals.needAttention.length) todo.push(`Look at ${n(goals.needAttention.length, "goal")} that ${goals.needAttention.length === 1 ? "needs" : "need"} attention. (${list(unique(goals.needAttention.map((g) => g.owner || "no one yet")))})`);
  }
  if (milestonesSoon?.length) out.push(section("Due in the next 30 days", milestonesSoon.map((m) => `${m.milestone}, ${on(m.due)}.`)));
  if (reports) {
    out.push(section("From the approved reports", [...reports.blockers.slice(0, 5).map((b) => `Blocker: ${b}`), ...reports.wins.slice(0, 5).map((w) => `Done well: ${w}`),
      ...(reports.next ?? []).slice(0, 5).map((x) => `Next: ${x}`)]));
    if (reports.blockers.length) todo.push("Go through the blockers from the reports and give each one to someone.");
  }
  return text(section("What to do next", todo.length ? todo.slice(0, 5) : ["Nothing in the records needs action now."]), out);
}

function reports(f) {
  if (!f.approved) return "No approved report in the last two weeks. A report counts once someone approves it.";
  const per = (name) => unique(f.entries.flatMap((e) => e[name].map((line) => `${line} (${e.by}${e.department ? `, ${e.department}` : ""})`)));
  return text(
    section("In short", [`${n(f.approved, "approved report")}${f.departments.length ? ` from ${list(f.departments)}` : ""}, ${on(f.from)} to ${on(f.to)}.`]),
    section("Blockers", per("issues").slice(0, 10)),
    section("Done well", per("wins").slice(0, 8)),
    section("Finished", per("done").slice(0, 12)),
    section("Coming next", per("next").slice(0, 8)),
  );
}

function bottlenecks(f) {
  const waiting = f.waitingForYourApproval ?? [];
  const out = [
    section("Waiting for your approval", waiting.slice(0, 8).map((w) => `${w.name} (${w.what}${w.from ? `, from ${w.from}` : ""}).`)),
    section("Projects in trouble", (f.projectsInTrouble ?? []).map((p) => `${p.project}: ${p.because.slice(0, 3).join(", ")}.`)),
    section("Overdue tasks", (f.overdueTasks ?? []).slice(0, 10).map((x) => `${x.task} in ${x.project}, due ${on(x.due)}, ${x.owner || "no one has it"}.`)),
    section("Tickets past their time", (f.ticketsPastTheirTime ?? []).map((x) => `${x.ticket}, ${x.priority}, ${x.assignee || "no one has it"}.`)),
    section("Serious bugs still open", (f.seriousBugs ?? []).map((b) => `${b.bug}, ${b.severity}, ${b.assignee || "no one has it"}.`)),
    section("Releases not out yet", (f.releasesWaiting ?? []).map((r) => `${r.release}, ${lower(r.state)}${r.plannedOn ? `, planned for ${on(r.plannedOn)}` : ""}.`)),
    section("Deals with a late or no follow-up", (f.quietDeals ?? []).slice(0, 10).map((d) => `${d.business}: ${d.deal}, ${d.followUpOn ? `due ${on(d.followUpOn)}` : "none set"}, ${d.owner || "no one assigned"}.`)),
    section("Checklist items stuck", (f.checklistStuck ?? []).slice(0, 10).map((i) => `${i.item}${i.blocker ? `: ${i.blocker}` : `, due ${on(i.due)}`}${i.owner ? ` (${i.owner})` : ""}.`)),
    section("Blockers from the reports", (f.reportBlockers ?? []).slice(0, 8)),
  ];
  /* Who has the most late work on their plate */
  const load = new Map();
  for (const x of [...(f.overdueTasks ?? []).map((t) => t.owner), ...(f.ticketsPastTheirTime ?? []).map((t) => t.assignee), ...(f.quietDeals ?? []).map((d) => d.owner)]) {
    if (x) load.set(x, (load.get(x) ?? 0) + 1);
  }
  out.push(section("Who has the most late work", [...load].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([who, count]) => `${who}: ${count} things. Ask what would help, or move some of it.`)));
  return text(out) || "Nothing is late or stuck in what you can see.";
}

function risks(f) {
  const out = f.projects.map((p) => {
    const own = f.risks.filter((r) => r.project === p.project);
    return section(`${p.project}: ${lower(p.state)}`, [
      ...p.because.map((x) => `${x}.`),
      !p.contingencyPlan && "No plan yet for what to do if something goes wrong.",
      !p.backup && "No backup developer.",
      ...own.map((r) => `Risk: ${r.risk} (${r.likelihood} likelihood, ${r.impact} impact${r.happened ? ", it happened" : ""}). ${r.ifItHappens ? `If it does: ${r.ifItHappens}` : "Nothing is written for if it does."}`),
    ]);
  }).filter((lines) => lines.length);
  const late = section("Milestones past their date", f.lateMilestones.map((m) => `${m.milestone} (${m.project}), ${on(m.due)}.`));
  return text(out, late) || "No project you can see has trouble or an open risk recorded.";
}

function followups(f) {
  if (!f.deals.length) return "No open deal waits for a follow-up in the next seven days.";
  return text(section("Follow up in this order", f.deals.map((d) => `${d.business}: ${d.deal}, at ${lower(d.stage)}. ${on(d.why)}.${d.nextStep ? ` Next: ${d.nextStep}.` : " Set the next step."}${d.firstYearValue ? ` Worth ${peso(d.firstYearValue)} in the first year.` : ""} (${d.owner || "no one assigned"})`)));
}

function marketing(f) {
  const counted = ["won", "meetings", "leads", "inquiries"];
  const total = (c) => counted.reduce((sum, name) => sum + (c[name] ?? 0), 0);
  const channels = [...f.byChannel].sort((a, b) => (b.won - a.won) || (b.meetings - a.meetings) || (b.leads - a.leads) || (b.inquiries - a.inquiries));
  const best = channels.find((c) => total(c) > 0);
  const quiet = channels.filter((c) => c.posts > 0 && !total(c));
  const ideas = [
    best && `Put more into ${best.channel}: it brought ${n(best.inquiries, "inquiry", "inquiries")}, ${n(best.leads, "lead")}, ${n(best.meetings, "meeting")} and ${n(best.won, "win")}.`,
    ...quiet.map((c) => `${c.channel}: ${n(c.posts, "post")} and no inquiry. Try a product teaser that ends with one clear question.`),
    !f.comingUp.length && "Nothing is planned for the next two weeks. Plan at least two posts a week.",
    f.postsWithoutNumbers > 0 && `Enter the numbers of ${n(f.postsWithoutNumbers, "posted item")}, so their results count.`,
    !f.campaigns.some((c) => c.state === "Approved") && "No campaign is running. Start one for the first market.",
    f.markets?.[0] && `Write for ${f.markets[0].market} first${f.markets[0].needs ? `: ${f.markets[0].needs}` : ""}.`,
    !best && "Nothing has been brought in yet. Note on each deal where it came from, so this can be judged.",
  ];
  return text(
    section("What to try next", ideas),
    section(`By channel since ${on(f.since)}`, channels.map((c) => `${c.channel}: ${n(c.posts ?? 0, "post")}, ${c.inquiries} inquiries, ${c.leads} leads, ${c.meetings} meetings, ${c.won} won.`)),
    section("Campaigns", f.campaigns.map((c) => `${c.campaign} (${lower(c.state)}): ${c.inquiries} inquiries, ${c.leads} leads, ${c.meetings} meetings, ${c.won} won.`)),
    section("Planned", f.comingUp.map((c) => `${c.title}, ${c.channel}, ${on(c.on)}.`)),
  );
}

/* Plain drafts, for when there is no template that fits. Words in braces are filled in like in any email. */
const DRAFTS = {
  intro: ["A question about {business}", "Good day, {name}.\n\n{line}\n\nWe build {product} for businesses like {business}, so the daily work takes less of your team's time.\n\nWould a short call next week be useful?"],
  follow: ["Following up, {business}", "Good day, {name}.\n\n{line}\n\nI wanted to follow up on {product} for {business}.\n\nIs this still something you would like to look at?"],
  meeting: ["A short meeting about {business}", "Good day, {name}.\n\n{line}\n\nCould we show you {product} and hear how {business} works today? 20 minutes is enough.\n\nWhich day next week suits you?"],
  proposal: ["The proposal for {business}", "Good day, {name}.\n\n{line}\n\nI hope you had time to look at the proposal for {product}.\n\nIs there anything you would like us to change or explain?"],
  thanks: ["Thank you, {name}", "Good day, {name}.\n\n{line}\n\nThank you for your time. It helps us understand what {business} needs.\n\nIs there anything you would like us to prepare next?"],
};
/* Which kind of template fits what the email is for */
const USE = { intro: "first", follow: "follow", proposal: "proposal" };

function email(f) {
  const template = f.templates.find((t) => t.use === USE[f.purposeKey]);
  const [subject, body] = template ? [template.subject || DRAFTS[f.purposeKey][0], template.body] : DRAFTS[f.purposeKey];
  const facts = { ...L.factsOf({ contact: { name: f.contact.name, role: f.contact.position }, company: { name: f.contact.business, city: f.contact.city }, product: f.product || "our software", mailbox: { name: f.sender }, line: f.about }), name: f.contact.addressAs };
  return { subject: L.fill(subject, facts), text: L.fill(body, facts) };
}

function minutes(f) {
  const lines = f.notes.split("\n").map((line) => line.trim()).filter(Boolean);
  return text(
    section(f.meeting, [`${on(f.on)}${f.lead ? `, led by ${f.lead}` : ""}.`]),
    section("Decided", f.decisions),
    section("To do", f.tasks.map((x) => `${x.task} (${x.owner || "no one yet"}${x.due ? `, by ${on(x.due)}` : ""}${x.done ? ", done" : ""}).`)),
    section("Talked about", f.agenda),
    section("From the minutes", lines.slice(0, 8)),
  ) || "There are no minutes yet.";
}

const WAYS = { company: overview, week: overview, reports, bottlenecks, risks, followups, marketing, email, minutes };
function advise(task, facts) {
  const found = WAYS[task](facts);
  return typeof found === "string" ? { text: found } : found;
}

module.exports = { advise };

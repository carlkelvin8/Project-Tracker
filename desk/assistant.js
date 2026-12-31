/* The assistant. What each task reads is gathered here as the person who asks, so it holds nothing they may not see, and
   only as much as the task needs. Email addresses and phone numbers are not part of it. The AI itself is called from
   asking.js, while nothing holds the database. Nothing here sends or changes anything but the person's own answers. */
"use strict";
const K = require("../public/kinds.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess, notHere } = require("./records.js");
const { advise } = require("./advice.js");
const { asking } = require("./prompts.js");

const TASKS = new Map(K.ASSISTS.map((task) => [task.key, task]));
const clip = (value, most = 400) => {
  const words = String(value ?? "").trim();
  return words.length > most ? `${words.slice(0, most)}…` : words;
};
const pesos = (centavos) => (centavos === null || centavos === undefined ? null : Math.round(Number(centavos)) / 100);
const pair = (series) => series && { before: series.at(-2), now: series.at(-1) };
const money = (series) => series && { before: pesos(series.at(-2)), now: pesos(series.at(-1)) };
const id = (value) => (Number.isInteger(value) && value > 0 && value < 1e9 ? value : null);
const ANSWER = { task: "That change was not understood.", gone: "That answer is not here any more." };
/* A draft's first line can be its subject */
function splitDraft(body) {
  const [first, ...rest] = String(body).trim().split("\n");
  const found = /^\s*\**\s*subject\s*\**\s*:\s*\**\s*(.*?)\**\s*$/i.exec(first ?? "");
  return found && found[1] ? { subject: clip(found[1], 150), body: rest.join("\n").trim() } : { subject: "Following up", body: String(body).trim() };
}

module.exports = (t) => {
  const { all, get, run } = t;
  const sees = (user, area) => K.level(user, area) >= 1;
  const people = async () => new Map((await all("select id, name from users")).map((u) => [u.id, u.name]));
  const DAY = () => t.day("at");

  /* ---- What each task reads ---- */

  /* The dashboard's numbers in words. Amounts are in pesos. */
  async function overview(user, by, at) {
    const asked = new URLSearchParams(at ? { by, at } : { by });
    const d = await t.reads.dashboard(user, asked);
    const spans = t.periodOf(asked).all;
    const who = await people();
    const areas = ["dashboard"];
    const facts = { period: { now: spans.at(-1).name, before: spans.at(-2).name } };
    const part = (area, key, value) => {
      areas.push(area);
      facts[key] = value;
    };
    if (d.money) {
      const { over, overdue } = d.money;
      part("finance", "money", {
        collected: money(over.collected), spent: money(over.spent), netProfit: money(over.collected.map((n, i) => n - over.spent[i])), monthlyRecurring: pesos(d.money.mrr),
        inTheAccounts: pesos(d.money.cash), stillToCome: pesos(d.money.owed), pastDue: { invoices: overdue.n, amount: pesos(overdue.amount) },
      });
    }
    if (d.sales) {
      part("sales", "sales", {
        openProspects: d.sales.prospects, qualifiedLeads: d.sales.qualified, activeClients: d.sales.clients, conversionPercent: pair(d.sales.conversion), clientsKeptPercent: d.sales.kept,
        newDeals: pair(d.sales.over.deals), becameQualified: pair(d.sales.over.leads), won: pair(d.sales.over.won), lost: pair(d.sales.over.lost),
      });
    }
    if (d.marketing) {
      const { over, brought, channels = [] } = d.marketing;
      part("marketing", "marketing", {
        posts: pair(over.posts), engagement: pair(over.engaged),
        ...(brought && { inquiries: pair(brought.inquiries), leads: pair(brought.leads), meetings: pair(brought.meetings), won: pair(brought.won),
          byChannel: channels.map(({ key, ...counted }) => ({ channel: K.label(K.SOURCES, key) || "Not known", ...counted })) }),
      });
    }
    if (d.delivery) {
      part("delivery", "projects", {
        active: d.delivery.active, completed: d.delivery.complete, tasksFinished: pair(d.delivery.over.finished), onTimePercent: d.delivery.onTime,
        inTrouble: d.delivery.trouble.map((p) => ({ project: p.name, state: K.PROJECT_STATES[p.state][0], because: p.reasons })),
      });
    }
    if (d.products) {
      part("products", "products", d.products.map((p) => ({
        product: p.name, stage: K.label(K.KINDS.products.fields.status.of, p.status), firstVersion: p.first ? `${p.firstDone} of ${p.first} features done` : "No features chosen yet",
        milestones: p.milestones ? `${p.reached} of ${p.milestones} reached` : "None yet", launchOn: p.launchOn,
      })));
    }
    if (d.support) {
      part("support", "support", {
        open: d.support.open, pastTheirTime: d.support.late, opened: pair(d.support.over.opened), solved: pair(d.support.over.solved),
        ratingOutOf5: d.support.satisfaction === null ? null : Math.round(d.support.satisfaction * 10) / 10, solvedInTimePercent: d.support.inTime,
      });
    }
    if (d.goals) {
      part("goals", "goals", {
        year: d.goals.year, open: d.goals.open, met: d.goals.met,
        needAttention: d.goals.rows.filter((g) => ["overdue", "behind", "atrisk", "nodata"].includes(g.progress.state))
          .map((g) => ({ goal: g.title, state: K.GOAL_STATES[g.progress.state][0], percentDone: Math.round(g.progress.share * 100), due: g.progress.due, owner: who.get(g.ownerId) ?? "" })),
      });
    }
    if (d.milestones) part(K.KINDS.milestones.area, "milestonesSoon", d.milestones.map((m) => ({ milestone: m.title, due: m.due })));
    if (d.reports) {
      part("reports", "reports", { approved: d.reports.total.reports, tasksDone: d.reports.total.tasks, blockers: d.reports.issues.map((i) => clip(i.text, 200)), wins: d.reports.wins.map((w) => clip(w.text, 200)) });
      const rows = await t.gather(spans.at(-1).from, spans.at(-1).to);
      facts.reports.next = [...new Set(rows.flatMap((r) => r.next))].slice(0, 10).map((line) => clip(line, 200));
    }
    return { areas, facts };
  }

  async function company(user) {
    return { subject: "", ...(await overview(user, "month")) };
  }
  /* The week so far, or early in a week, the one before */
  async function week(user) {
    const today = K.today();
    const early = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7 < 3;
    const found = await overview(user, "week", early ? S.addDays(today, -7) : today);
    return { subject: found.facts.period.now, ...found };
  }

  async function reports() {
    const [from, to] = [S.addDays(K.today(), -13), K.today()];
    const rows = (await t.gather(from, to)).slice(0, 60);
    const who = await people();
    const departments = new Map((await all("select id, name from departments")).map((d) => [d.id, d.name]));
    const lines = (list) => list.slice(0, 8).map((line) => clip(line, 200));
    return {
      areas: ["reports"], subject: "",
      facts: {
        from, to, approved: rows.length, departments: [...new Set(rows.map((r) => departments.get(r.departmentId)).filter(Boolean))],
        entries: rows.map((r) => ({ by: who.get(r.ownerId) ?? "", department: departments.get(r.departmentId) ?? "", period: r.every, day: r.day, done: lines(r.done), issues: lines(r.issues), wins: lines(r.wins), next: lines(r.next) })),
      },
    };
  }

  /* Deals whose follow-up is late or not set, or due in the next week: late ones first, then those without, then by the
     priority of their market, then by what they are worth and how likely they are */
  async function followUps() {
    const today = K.today();
    const who = await people();
    const rows = await all(`select d.title as deal, d.status, d.value::float8 as value, d.monthly::float8 as monthly, d.chance, d.next_on as "nextOn", d.next_step as "nextStep", d.owner_id as "ownerId",
        c.name as business, c.city, m.name as market, m.rank,
        (select a.what from activities a where a.deal_id = d.id and a.deleted_at is null order by a.at desc limit 1) as "lastWhat",
        (select ${t.day("max(a.at)")} from activities a where a.deal_id = d.id and a.deleted_at is null) as "lastOn"
      from deals d join companies c on c.id = d.company_id left join markets m on m.id = c.market_id and m.deleted_at is null
      where d.deleted_at is null and d.status = any (string_to_array(?, ',')) and (d.next_on is null or d.next_on <= ?::date)`, K.OPEN_STAGES.join(","), S.addDays(today, 7));
    const urgency = (d) => (d.nextOn && d.nextOn < today ? 0 : !d.nextOn ? 1 : 2);
    const firstYear = (d) => (d.value ?? 0) + 12 * (d.monthly ?? 0);
    const weight = (d) => firstYear(d) * ((d.chance ?? K.CHANCE[d.status]) / 100);
    rows.sort((a, b) => urgency(a) - urgency(b) || (a.rank ?? 99) - (b.rank ?? 99) || weight(b) - weight(a));
    return rows.slice(0, 10).map((d) => ({
      business: d.business, city: d.city, market: d.market ?? "", deal: d.deal, stage: K.label(K.STAGES, d.status), owner: who.get(d.ownerId) ?? "",
      why: !d.nextOn ? "No follow-up date is set" : d.nextOn < today ? `The follow-up was due ${d.nextOn}` : `Follow-up due ${d.nextOn}`,
      nextStep: clip(d.nextStep, 200), firstYearValue: pesos(firstYear(d)) || null, lastContact: d.lastOn ? `${d.lastOn}: ${clip(d.lastWhat, 150)}` : "Nothing noted yet",
    }));
  }
  async function followups() {
    return { areas: ["sales"], subject: "", facts: { today: K.today(), deals: await followUps() } };
  }

  async function bottlenecks(user) {
    const today = K.today();
    const who = await people();
    const areas = [];
    const facts = { today };
    const named = (rows, ...columns) => rows.map((row) => {
      for (const column of columns) {
        row[column.replace("Id", "")] = who.get(row[column]) ?? "";
        delete row[column];
      }
      return row;
    });
    if (sees(user, "delivery")) {
      areas.push("delivery");
      facts.overdueTasks = await all(`select x.title as task, p.name as project, x.owner, x.due from tasks x join projects p on p.id = x.project_id and p.deleted_at is null
        where x.deleted_at is null and x.status <> 'done' and x.due <> '' and x.due < ? order by x.due, x.title limit 30`, today);
      facts.projectsInTrouble = (await t.projectHealth()).filter((p) => ["late", "risk", "plan"].includes(p.state)).map((p) => ({ project: p.name, because: p.reasons }));
    }
    if (sees(user, "support")) {
      areas.push("support");
      facts.ticketsPastTheirTime = named(await all(`select title as ticket, priority, assignee_id as "assigneeId" from tickets where deleted_at is null and status in ${t.unsolvedTickets}
        and (solve_by < now() or (answered_at is null and answer_by < now())) order by solve_by limit 20`), "assigneeId");
    }
    if (sees(user, "quality")) {
      areas.push("quality");
      facts.seriousBugs = named(await all(`select title as bug, severity, assignee_id as "assigneeId" from bugs where deleted_at is null and status in ('new', 'confirmed', 'fixing', 'fixed')
        and severity in ('critical', 'high') order by severity, id limit 20`), "assigneeId");
      facts.releasesWaiting = (await all(`select title as release, status, planned_on as "plannedOn" from releases where deleted_at is null
        and (status in ('testing', 'verified') or (status = 'planned' and planned_on < ?::date)) order by planned_on nulls last limit 10`, today))
        .map((r) => ({ release: r.release, state: K.label(K.KINDS.releases.fields.status.of, r.status), plannedOn: r.plannedOn }));
    }
    if (sees(user, "sales")) {
      areas.push("sales");
      facts.quietDeals = named(await all(`select d.title as deal, c.name as business, d.next_on as "followUpOn", d.owner_id as "ownerId" from deals d join companies c on c.id = d.company_id
        where d.deleted_at is null and d.status = any (string_to_array(?, ',')) and (d.next_on is null or d.next_on < ?::date) order by d.next_on nulls last limit 20`, K.OPEN_STAGES.join(","), today), "ownerId");
    }
    if (sees(user, "readiness")) {
      areas.push("readiness");
      facts.checklistStuck = named(await all(`select title as item, due, blocker, owner_id as "ownerId" from readiness where deleted_at is null and status not in ('done', 'skipped')
        and (status = 'blocked' or due < ?::date) order by due nulls last limit 20`, today), "ownerId");
    }
    if (sees(user, "reports")) {
      areas.push("reports");
      facts.reportBlockers = [...new Set((await t.gather(S.addDays(today, -13), today)).flatMap((r) => r.issues))].slice(0, 10).map((line) => clip(line, 200));
    }
    const waiting = await t.waiting(user);
    areas.push(...waiting.map((w) => K.KINDS[w.kind].area));
    facts.waitingForYourApproval = waiting.slice(0, 15).map((w) => ({ name: clip(w.name, 100), what: K.KINDS[w.kind].one, from: w.by ?? "" }));
    return { areas, subject: "", facts };
  }

  async function risks() {
    const who = await people();
    const health = (await t.projectHealth()).filter((p) => p.phase !== "complete");
    const names = new Map(health.map((p) => [p.id, p.name]));
    const plans = new Map((await all('select id, contingency from plans where deleted_at is null')).map((p) => [p.id, p.contingency]));
    const rank = (column) => `case ${column} when 'high' then 0 when 'medium' then 1 else 2 end`;
    const rows = await all(`select title as risk, project_id as "projectId", status, likelihood, impact, owner_id as "ownerId", prevent, fallback from risks
      where deleted_at is null and status <> 'closed' order by (status = 'happened') desc, ${rank("impact")}, ${rank("likelihood")}, id limit 40`);
    const found = rows.filter((r) => names.has(r.projectId)).map((r) => ({
      project: names.get(r.projectId), risk: r.risk, happened: r.status === "happened", likelihood: r.likelihood, impact: r.impact,
      watchedBy: who.get(r.ownerId) ?? "", soThatItDoesNot: clip(r.prevent, 300), ifItHappens: clip(r.fallback, 300),
    }));
    const troubled = health.filter((p) => ["late", "risk", "plan"].includes(p.state) || found.some((r) => r.project === p.name));
    const lateMilestones = await all(`select m.title as milestone, p.name as project, m.due from milestones m join projects p on p.id = m.project_id and p.deleted_at is null
      where m.deleted_at is null and m.status in ('planned', 'doing') and m.due < ?::date order by m.due limit 20`, K.today());
    return {
      areas: ["delivery"], subject: "",
      facts: {
        projects: troubled.map((p) => ({
          project: p.name, state: K.PROJECT_STATES[p.state][0], because: p.reasons, due: p.due, tasksDone: `${p.done} of ${p.total}`,
          manager: who.get(p.managerId) ?? "", developer: who.get(p.developerId) ?? "", backup: who.get(p.backupId) ?? "",
          contingencyPlan: clip(plans.get(p.planId), 600),
        })),
        risks: found, lateMilestones,
      },
    };
  }

  async function marketing(user) {
    const today = K.today();
    const since = S.addDays(today, -89);
    const counted = ["inquiries", "leads", "meetings", "won"];
    const brought = (by) => t.asServer(() => t.split(user, counted, by, { from: since, to: today, where: t.fromMarketing }));
    const [channels, campaigns] = [await brought("channel"), await brought("campaign")];
    const posts = await t.asServer(() => t.split(user, ["posts"], "channel", { from: since, to: today }));
    const byChannel = new Map();
    const channel = (key) => byChannel.get(key) ?? byChannel.set(key, { channel: K.label(K.SOURCES, key) || "Not known", posts: 0, ...Object.fromEntries(counted.map((name) => [name, 0])) }).get(key);
    for (const { key, ...n } of channels) Object.assign(channel(key), n);
    for (const { key, posts: n } of posts) channel(key).posts = n;
    const results = new Map(campaigns.map(({ key, ...n }) => [Number(key), n]));
    const found = (await all(`select id, name, status, channels, budget::float8 as budget from campaigns where deleted_at is null and status <> 'stopped' order by start_on desc nulls last limit 10`))
      .map((c) => ({ campaign: c.name, state: K.label(K.KINDS.campaigns.fields.status.of, c.status), where: c.channels.map((key) => K.label(K.SOURCES, key) || key), budget: pesos(c.budget),
        ...Object.fromEntries(counted.map((name) => [name, results.get(c.id)?.[name] ?? 0])) }));
    const comingUp = await all(`select title, channel, ${t.day("post_at")} as on from content where deleted_at is null and status not in ('posted', 'dropped')
      and post_at between now() and now() + interval '14 days' order by post_at limit 20`);
    const postsWithoutNumbers = (await get("select count(*)::integer as n from content where deleted_at is null and status = 'posted' and counted_on is null and posted_at < now() - interval '3 days'")).n;
    const markets = sees(user, "sales") ? await all("select name as market, rank, about as needs from markets where deleted_at is null order by rank nulls last, name limit 8") : [];
    return {
      areas: ["marketing", ...(sees(user, "sales") ? ["sales"] : [])], subject: "",
      facts: {
        since, byChannel: [...byChannel.values()], campaigns: found, comingUp: comingUp.map((c) => ({ ...c, channel: K.label(K.SOURCES, c.channel) || c.channel })), postsWithoutNumbers,
        markets: markets.map((m) => ({ ...m, needs: clip(m.needs, 300) })),
      },
    };
  }

  async function email(user, input) {
    const contactId = id(input.contactId);
    const contact = contactId && (await get('select id, name, call_name as "callName", role, company_id as "companyId", email, no_email as "noEmail" from contacts where id = ? and deleted_at is null', contactId));
    if (!contact) throw new Refused(400, "Choose the contact.", { field: "contactId" });
    const purpose = K.PURPOSES.find(([key]) => key === input.purpose);
    if (!purpose) throw new Refused(400, "Choose what the email is for.", { field: "purpose" });
    const stopped = contact.noEmail || (contact.email && (await t.asServer(() => get("select 1 as here from suppressions where lower(address) = lower(?) and status = 'active' and deleted_at is null", contact.email))));
    if (stopped) throw new Refused(409, "They asked for no more emails, so none is drafted for them.", { field: "contactId" });
    const business = contact.companyId && (await get(`select c.name, c.city, c.size, c.about, c.market_id as "marketId", m.name as market, m.about as needs from companies c
      left join markets m on m.id = c.market_id where c.id = ? and c.deleted_at is null`, contact.companyId));
    const deal = await get(`select d.title, d.status, d.needs, d.next_step as "nextStep", d.product_id as "productId", p.name as product, p.offer from deals d left join products p on p.id = d.product_id
      where d.deleted_at is null and (d.contact_id = ? or d.company_id = ?) and d.status = any (string_to_array(?, ',')) order by (d.contact_id = ?) desc, d.id desc limit 1`,
      contact.id, contact.companyId ?? 0, K.OPEN_STAGES.join(","), contact.id);
    const product = deal?.product ? { name: deal.product, offer: deal.offer, id: deal.productId }
      : await get("select id, name, offer from products where deleted_at is null and status not in ('dropped', 'paused') order by rank nulls last, id limit 1");
    const history = await all(`select ${t.day("at")} as on, kind, what, result, said, inbound from activities where deleted_at is null and (contact_id = ? or company_id = ?) order by at desc limit 5`, contact.id, contact.companyId ?? 0);
    const templates = await all(`select use, subject, body from templates where deleted_at is null and (market_id is null or market_id = ?) and (product_id is null or product_id = ?)
      order by (market_id is not null)::integer + (product_id is not null)::integer desc, id desc`, business?.marketId ?? 0, product?.id ?? 0);
    return {
      areas: ["sales", ...(templates.length ? ["email"] : [])], subject: contact.name, refs: { contactId: contact.id },
      facts: {
        purpose: purpose[1], purposeKey: purpose[0], about: clip(input.about, 300), sender: user.name, company: await t.setting("companyName"),
        contact: { name: contact.name, addressAs: contact.callName || contact.name, position: contact.role, business: business?.name ?? "", city: business?.city ?? "", businessSize: business?.size ?? "", aboutThem: clip(business?.about, 600) },
        market: business?.market ?? "", whatSuchBusinessesNeed: clip(business?.needs, 600),
        deal: deal ? { about: deal.title, stage: K.label(K.STAGES, deal.status), theyNeed: clip(deal.needs, 600), nextStep: clip(deal.nextStep, 200) } : null,
        product: product?.name ?? "", whatTheProductOffers: clip(product?.offer, 600),
        history: history.map((a) => ({ on: a.on, kind: a.kind, what: clip(a.what, 150), result: a.result, theySaidOrWeNoted: clip(a.said, 400), theyStarted: a.inbound })),
        templates: templates.slice(0, 3),
      },
    };
  }

  async function minutes(user, input) {
    const meetingId = id(input.meetingId);
    const meeting = meetingId && (await get(`select id, title, ${t.day("start_at")} as on, lead_id as "leadId", people, agenda, notes, decisions from meetings where id = ? and deleted_at is null`, meetingId));
    if (!meeting) throw new Refused(400, "Choose the meeting.", { field: "meetingId" });
    if (!meeting.notes.trim() && !meeting.decisions.length) throw new Refused(409, "That meeting has no minutes or decisions yet.", { field: "meetingId" });
    const who = await people();
    const tasks = await all("select title as task, owner, due, status from tasks where source = ? and deleted_at is null order by pos", `meetings:${meeting.id}`);
    return {
      areas: ["company"], subject: meeting.title, refs: { meetingId: meeting.id },
      facts: {
        meeting: meeting.title, on: meeting.on, lead: who.get(meeting.leadId) ?? "", who: meeting.people.map((p) => who.get(p)).filter(Boolean), agenda: meeting.agenda,
        notes: clip(meeting.notes, 12000), decisions: meeting.decisions, tasks: tasks.map((x) => ({ task: x.task, owner: x.owner, due: x.due, done: x.status === "done" })),
      },
    };
  }

  const GATHER = { company, week, reports, bottlenecks, risks, followups, marketing, email, minutes };

  /* ---- Asking, and the answers ---- */

  const chosenModel = async () => (await get("select value from settings where key = 'assistantModel'"))?.value ?? "";
  /* Everyone's together, by the day in the Philippines */
  const usedToday = async () => (await t.asServer(() => get(`select count(*)::integer as n from assistant_answers where asked_ai and ${DAY()} = ?::date`, K.today()))).n;
  const mayChoose = (user) => user.role === "admin" || K.level(user, "assistant") >= 3;

  async function assistantPage(user, hasKey) {
    if (K.level(user, "assistant") < 1) throw noAccess();
    const model = await chosenModel();
    const limit = await t.setting("assistantDaily");
    const answers = await all(`select id, at, task, subject, focus, by_ai as "byAi", model, asked_ai as "askedAi", problem, body, refs from assistant_answers
      where user_id = ? and deleted_at is null order by id desc limit 20`, user.id);
    return { ai: { key: hasKey, on: Boolean(hasKey && model && limit > 0), model, limit, left: Math.max(0, limit - (await usedToday())) }, choose: mayChoose(user), answers };
  }

  /* Keeps the answer the tracker words itself, and says what to ask the AI, if it is to write it. */
  async function assistantAsk(user, input, hasKey) {
    const task = TASKS.get(input?.task);
    if (!task) throw new Refused(400, ANSWER.task);
    if (!K.canAssist(user, task)) throw noAccess();
    const focus = clip(typeof input.focus === "string" ? input.focus : "", 500);
    const { areas, facts, subject, refs = {} } = await GATHER[task.key](user, input);
    const made = advise(task.key, facts);
    const body = task.key === "email" ? `Subject: ${made.subject}\n\n${made.text}` : made.text;
    const model = hasKey ? await chosenModel() : "";
    const limit = model ? await t.setting("assistantDaily") : 0;
    const useAi = Boolean(model) && limit > 0 && (await usedToday()) < limit;
    const problem = model && limit > 0 && !useAi ? "Today's AI answers are used up. This one is worded from the records." : "";
    const row = await get(`insert into assistant_answers (user_id, task, subject, focus, areas, refs, asked_ai, problem, body)
      values (?, ?, ?, ?, array(select jsonb_array_elements_text(?::jsonb)), ?::jsonb, ?, ?, ?) returning id`,
      user.id, task.key, subject, focus, JSON.stringify([...new Set(areas)]), JSON.stringify(refs), useAi, problem, body);
    /* The log keeps who asked, and what went to the AI. A name from a record is shown only to those who may see its area. */
    await run("select note_audit(?, 'assistant_answers', ?, ?, ?, ?)", refs.contactId ? "sales" : refs.meetingId ? "company" : "log", String(row.id),
      subject ? `${task.name}: ${subject}` : task.name, useAi ? "asked the AI" : "asked the assistant",
      useAi ? `The AI got records from ${[...new Set(areas)].map((area) => K.label(K.AREAS, area)).join(", ")}.` : "");
    await t.touched();
    return { id: row.id, work: t.work(), ...(useAi && { prompt: { model, ...asking(task.key, facts, focus) } }) };
  }

  async function assistantSettle(user, answerId, result) {
    if (result.problem) await run("update assistant_answers set problem = ? where id = ? and user_id = ?", `${result.problem} This one is worded from the records.`, answerId, user.id);
    else await run("update assistant_answers set by_ai = true, model = ?, body = ? where id = ? and user_id = ?", result.model, result.text, answerId, user.id);
    await t.touched();
  }

  const answerOf = async (user, answerId) => {
    const row = await get("select id, task, body, refs from assistant_answers where id = ? and user_id = ? and deleted_at is null", answerId, user.id);
    if (!row) throw new Refused(404, ANSWER.gone);
    return row;
  };
  async function assistantDelete(user, answerId) {
    await answerOf(user, answerId);
    await run("update assistant_answers set deleted_at = now() where id = ?", answerId);
    await t.touched();
    return {};
  }
  /* A draft becomes an email that has not been sent. A person sends it, with the same checks and approvals as any other. */
  async function assistantDraft(user, answerId) {
    const row = await answerOf(user, answerId);
    if (row.task !== "email") throw notHere(K.KINDS.messages);
    return t.save(user, "messages", { ...splitDraft(row.body), contactId: row.refs.contactId, ownerId: user.id });
  }

  /* An answer is a copy of records as they were. It goes for good 30 days after someone removes it, and after 90 days anyway. */
  async function everyDay() {
    await run("delete from assistant_answers where deleted_at < now() - interval '30 days' or at < now() - interval '90 days'");
  }

  async function assistantModels(user) {
    if (!mayChoose(user)) throw noAccess();
    return chosenModel();
  }
  async function assistantSetModel(user, model) {
    if (!mayChoose(user)) throw noAccess();
    if (model) await t.asServer(() => run("insert into settings values ('assistantModel', ?::jsonb) on conflict (key) do update set value = excluded.value", JSON.stringify(model)));
    else await t.asServer(() => run("delete from settings where key = 'assistantModel'"));
    await t.touched();
  }

  return { assistantPage, assistantAsk, assistantSettle, assistantDelete, assistantDraft, assistantModels, assistantSetModel, everyDay };
};

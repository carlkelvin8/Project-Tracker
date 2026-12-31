/* The dashboard: the company's numbers on one page, counted from the records. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const S = window.Store;
  const { esc, plural, dateText } = window.UI;
  const ABOUT = "The company's numbers, counted from the records. You see the parts your position allows.";

  const last = (list, back = 1) => list.at(-back);
  const two = (list) => ({ value: last(list), before: last(list, 2) });
  const added = (rows, value) => rows.reduce((n, row) => n + value(row), 0);

  function tiles({ money, sales, delivery, support }, now) {
    const list = [];
    if (sales) {
      list.push({ name: "Prospects", value: sales.prospects, words: "open in the pipeline", href: "#/sales" },
        { name: "Qualified leads", value: sales.qualified, words: `${last(sales.over.leads)} new in ${now.name}`, href: "#/sales" },
        { name: "Active clients", value: sales.clients, words: sales.kept === null ? "" : `${C.FORMATS.percent.full(sales.kept)} of clients kept`, href: "#/sales/companies" },
        { name: "Conversion", value: sales.conversion[1], before: sales.conversion[0], format: "percent", words: "won, of those decided" });
    }
    if (money) {
      const profit = money.over.collected.map((v, i) => v - money.over.spent[i]);
      list.push({ name: "Revenue collected", ...two(money.over.collected), format: "money", words: `${K.peso(money.owed)} still to come`, href: "#/finance" },
        { name: "Expenses", ...two(money.over.spent), format: "money", good: "down" },
        { name: "Net profit", ...two(profit), format: "money", words: `${K.peso(money.cash)} in the accounts` },
        { name: "Monthly recurring", value: money.mrr, format: "money", words: "agreements and subscriptions" });
    }
    if (delivery) {
      const onTime = delivery.onTime === null ? "" : `, ${C.FORMATS.percent.full(delivery.onTime)} of tasks on time`;
      list.push({ name: "Active projects", value: delivery.active, words: `${delivery.complete} completed${onTime}`, href: "#/delivery" });
    }
    if (support) {
      const words = [support.open.urgent && `${support.open.urgent} urgent`, support.late ? `${support.late} past their time` : "None past their time", support.inTime !== null && `${C.FORMATS.percent.full(support.inTime)} solved in time`,
        support.satisfaction !== null && `rated ${support.satisfaction.toLocaleString("en", { maximumFractionDigits: 1 })} of 5`].filter(Boolean).join(", ");
      list.push({ name: "Open tickets", value: added(Object.values(support.open), (n) => n), words, href: "#/support" });
    }
    return list.length ? `<dl class="hero blueprint tiles">${list.map(C.tile).join("")}</dl>` : "";
  }

  /* What is late or behind, each with where to look */
  function attention({ money, delivery, support, goals, milestones }, today) {
    const list = [];
    const add = ([word, tone], href, title, why) => list.push(`<li><span class="chip tone-${tone}">${esc(word)}</span> <a href="${esc(href)}">${esc(title)}</a>${why ? ` <span class="quiet-text">${esc(why)}</span>` : ""}</li>`);
    for (const p of delivery?.trouble ?? []) add(K.PROJECT_STATES[p.state], `#/p/${encodeURIComponent(p.id)}`, p.name, p.reasons.join(", "));
    if (support?.late) add(["Late", "bad"], "#/support", `${plural(support.late, "ticket")} past the time to solve`);
    if (money?.overdue.n) add(["Overdue", "bad"], "#/finance", `${plural(money.overdue.n, "invoice")} past due`, K.peso(money.overdue.amount));
    for (const g of goals?.rows ?? []) if (["overdue", "behind"].includes(g.progress.state)) add(K.GOAL_STATES[g.progress.state], D.hrefOf("goals", g.id), g.title, "Goal");
    for (const m of milestones ?? []) if (m.due < today) add(["Past due", "bad"], D.hrefOf("milestones", m.id), m.title, `Milestone, due ${dateText(m.due)}`);
    return list.length ? `<section class="part attention"><div class="head"><h2>Needs attention <small>${list.length}</small></h2></div><ul class="rows plain">${list.join("")}</ul></section>` : "";
  }

  function charts({ money, sales, marketing, delivery, support }, spans, now) {
    const list = [];
    if (money) {
      const profit = money.over.collected.map((v, i) => v - money.over.spent[i]);
      list.push(C.overTime({ title: "Collected and spent", about: "Money that came in and went out, not what is expected", spans, format: "money", series: [{ name: "Collected", slot: 2, values: money.over.collected }, { name: "Spent", slot: 3, values: money.over.spent }], none: "No money came in or went out yet." }),
        C.overTime({ title: "Net profit", about: "Collected, less what was spent, before profit sharing", spans, format: "money", series: [{ name: "Net profit", values: profit }], none: "No money came in or went out yet." }));
    }
    if (sales) {
      list.push(C.overTime({ title: "New deals and leads", spans, series: [{ name: "New deals", values: sales.over.deals }, { name: "Qualified leads", slot: 2, values: sales.over.leads }], none: "No deal was added yet." }),
        C.overTime({ title: "Won and lost", spans, series: [{ name: "Won", slot: 2, values: sales.over.won }, { name: "Lost", slot: 3, values: sales.over.lost }], none: "No deal was decided yet." }));
    }
    if (marketing?.brought) {
      const { brought, channels } = marketing;
      list.push(C.overTime({ title: "What marketing brought", about: "Counted from the deals that came from marketing, not from how much was posted", spans, series: [{ name: "Inquiries", values: brought.inquiries }, { name: "Qualified leads", slot: 2, values: brought.leads }, { name: "Meetings", slot: 3, values: brought.meetings }, { name: "Won", slot: 4, values: brought.won }], none: "Nothing came from marketing yet." }),
        C.ranked({ title: "Marketing by channel", about: `Qualified leads in ${now.name}`, rows: channels.map((c) => ({ name: K.label(K.SOURCES, c.key) || "Not known", value: c.leads, words: `${plural(c.inquiries, "inquiry", "inquiries")}, ${plural(c.meetings, "meeting")}, ${c.won} won` })).sort((a, b) => b.value - a.value), none: "No lead came from marketing in this time." }));
    } else if (marketing) {
      list.push(C.overTime({ title: "Engagement", about: "Reactions, comments, shares and clicks, on the day each was posted", spans, series: [{ name: "Engagement", slot: 3, values: marketing.over.engaged }], none: "No numbers were entered yet." }));
    }
    if (delivery) list.push(C.overTime({ title: "Tasks finished", about: "On the projects you can see", spans, series: [{ name: "Finished", values: delivery.over.finished }], none: "No task was finished yet." }));
    if (support) list.push(C.overTime({ title: "Tickets opened and solved", spans, series: [{ name: "Opened", values: support.over.opened }, { name: "Solved", slot: 2, values: support.over.solved }], none: "No ticket was opened yet." }));
    return list.length ? `<div class="charts">${list.join("")}</div>` : "";
  }

  const productHtml = (p) => {
    const facts = [p.first ? `${p.firstDone} of ${plural(p.first, "first-version feature")} done` : "No first-version features yet", p.milestones && `${p.reached} of ${plural(p.milestones, "milestone")} reached`, p.launchOn && `Launch planned ${dateText(p.launchOn)}`].filter(Boolean);
    return `<li class="goal"><div class="goal-head"><h3><a href="${D.hrefOf("products", p.id)}">${esc(p.name)}</a></h3>${D.chip(K.KINDS.products.fields.status, p.status)}</div>
      <p class="goal-about">${esc(facts.join(", "))}</p>${p.first ? `<div class="meter" role="img" aria-label="${p.firstDone} of ${p.first} first-version features done"><i style="width:${Math.round((p.firstDone / p.first) * 100)}%"></i></div>` : ""}</li>`;
  };
  const products = ({ products: rows }) => (rows ? `<section class="part"><div class="head"><h2>Products</h2><a class="btn quiet no-print" href="#/products">The portfolio</a></div>
    ${rows.length ? `<ul class="goals two">${rows.map(productHtml).join("")}</ul>` : '<p class="blank thin">No product yet.</p>'}</section>` : "");

  function goalsAndDates({ goals, milestones }, today) {
    const coming = (milestones ?? []).filter((m) => m.due >= today);
    return `${goals ? `<section class="part"><div class="head"><h2>Goals for ${goals.year} <small>${goals.met} met, ${goals.open} open</small></h2><a class="btn quiet no-print" href="#/goals">All goals</a></div>
      ${goals.rows.length ? D.goalList(goals.rows, "two") : '<p class="blank thin">No goal is open for this year.</p>'}</section>` : ""}
      ${coming.length ? `<section class="part"><div class="head"><h2>Milestones in the next 30 days</h2></div><ul class="rows plain">${coming.map((m) => `<li><a href="${D.hrefOf("milestones", m.id)}">${esc(m.title)}</a> <span class="quiet-text">Due ${esc(dateText(m.due))}</span></li>`).join("")}</ul></section>` : ""}`;
  }

  /* ---- The approved reports of the time, put together ---- */
  function reports({ reports: found }, now) {
    if (!found) return "";
    const { departments, total, issues, wins, numbers } = found;
    const whose = (line) => `<a href="${D.hrefOf("reports", line.id)}">${esc(line.department ?? D.personName(line.by))}</a>`;
    const list = (title, box, rows, none) => `<section class="part said" data-box="${box}"><div class="head"><h2>${title}</h2></div>${rows.length ? `<ul>${rows.map((line) => `<li><p>${D.linked(line.text)}</p>${whose(line)}</li>`).join("")}</ul>` : `<p class="blank thin">${none}</p>`}</section>`;
    return `<section class="part"><div class="head"><h2>From the approved reports of ${esc(now.name)}</h2><a class="btn quiet no-print" href="#/reports/together">Put together</a></div>
      ${total.reports ? `<div class="charts wide"><figure class="chart"><figcaption><h3>By department</h3></figcaption>${C.table("Department", ["Reports", "Tasks finished", "Time", "Accomplishments", "Issues"], departments.map((d) => [d.name, d.reports.toLocaleString("en"), d.tasks.toLocaleString("en"), S.minutesText(d.minutes) || "0", d.done.toLocaleString("en"), d.issues.toLocaleString("en")]))}</figure>
        ${numbers.length ? `<figure class="chart"><figcaption><h3>Numbers</h3><p>As people typed them in, added up</p></figcaption>${C.table("What", ["Total", "Goal"], numbers.map((n) => [n.name, n.value.toLocaleString("en"), n.goal === null ? "None" : n.goal.toLocaleString("en")]))}</figure>` : ""}</div>
        <div class="saids">${list("Issues and blockers", "issues", issues, "Nothing was in the way.")}${list("Accomplishments", "wins", wins, "Nothing yet.")}</div>` : '<p class="blank thin">No report was approved for this time yet.</p>'}</section>`;
  }

  function dashboardView({ query }) {
    const by = query.get("by") ?? "month";
    const at = query.get("at") ?? "";
    return `${D.head("Dashboard", ABOUT, '<button type="button" class="btn quiet no-print" data-act="print">Print</button>')}
      ${C.periodBar(query, K.today())}${D.withData(`/api/more/dashboard?by=${by}&at=${at}`, (data) => {
        const { all: spans } = window.Period.span(by, at || K.today());
        const now = spans.at(-1);
        const today = K.today();
        const parts = [tiles(data, now), attention(data, today), charts(data, spans, now), products(data), goalsAndDates(data, today), reports(data, now)].filter(Boolean);
        return parts.join("") || '<p class="blank">There is nothing to show for your position yet. An admin can change what you see under Rights.</p>';
      }, { tasks: true })}`;
  }

  D.area("dashboard", "", [{ key: "overview", name: "Dashboard", view: dashboardView, can: (me) => K.level(me, "dashboard") >= 1 }]);
})();

/* Goals: what the company wants to reach in a year or a quarter, how far each is, and the pace it would need. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { esc, plural, groupBy, dateText } = window.UI;
  const { button } = D;
  const { fields } = K.KINDS.goals;
  const unitOf = (form) => {
    const measure = form.elements.measure?.value;
    return (measure ? K.GAUGES[measure]?.[1] : form.elements.unit?.value) ?? undefined;
  };
  const HINTS = { number: "A number, like 10", money: "Pesos, like 250,000", percent: "A percent, like 90" };

  /* A target, or where a goal stands: typed as a number, kept with its unit. Pesos are kept in centavos. */
  D.editors.figure = {
    html: (value, f) => `<input type="text" inputmode="decimal" name="${f.name}" data-unit="${esc(value?.unit ?? "")}" value="${value?.n === undefined ? "" : esc(value.unit === "money" ? (value.n / 100).toLocaleString("en") : value.n.toLocaleString("en"))}" placeholder="${esc(f.placeholder ?? "")}" aria-label="${esc(f.label)}" autocomplete="off" />`,
    read: (el) => {
      const input = el.querySelector("input");
      const text = input.value.trim();
      if (!text) return null;
      const unit = unitOf(el.closest("form")) || input.dataset.unit || "number";
      const n = unit === "money" ? K.parseMoney(text) : Number(text.replace(/[,%\s]/g, ""));
      return { n: n === undefined || Number.isNaN(n) ? "?" : n, unit };
    },
    start: (el, form) => {
      const input = el.querySelector("input");
      const hint = () => (input.placeholder = HINTS[unitOf(form) || input.dataset.unit] ?? input.placeholder);
      if (!input.placeholder) hint();
      form.addEventListener("change", (event) => ["measure", "unit"].includes(event.target.name) && hint());
    },
  };

  const chip = (state) => {
    const [name, tone] = K.GOAL_STATES[state];
    return `<span class="chip tone-${tone}">${esc(name)}</span>`;
  };
  const figure = (n, unit) => (n === null || n === undefined ? "Nothing yet" : K.figureWords({ n, unit }));
  /* How far it is, with a mark where it should be by now */
  const meter = ({ share, pace }) => `<div class="meter" role="img" aria-label="${Math.round(share * 100)}% of the way${pace === null ? "" : `, ${Math.round(pace * 100)}% of the time gone`}"><i style="width:${Math.round(share * 100)}%"></i>${pace === null ? "" : `<u style="left:${Math.min(99.5, pace * 100)}%"></u>`}</div>`;
  const by = (row) => [row.ownerId ? D.personName(row.ownerId) : "No one answers for it", row.quarter ? `Q${row.quarter}` : "The year", `by ${dateText(row.progress.due)}`, row.measure ? `counted from ${K.GAUGES[row.measure][0].toLowerCase()}` : ""].filter(Boolean).join(", ");
  const goalHtml = (row) => `<li class="goal"><div class="goal-head"><h3><a href="${D.hrefOf("goals", row.id)}">${esc(row.title)}</a></h3>${chip(row.progress.state)}</div>
    <p class="goal-about">${esc(by(row))}</p>${meter(row.progress)}
    <p class="goal-figures"><b>${esc(figure(row.progress.value, row.unit))}</b> of ${esc(figure(row.target?.n, row.unit))}${row.startValue?.n ? `, from ${esc(figure(row.startValue.n, row.unit))}` : ""}</p></li>`;

  D.goalList = (rows, css = "") => `<ul class="goals ${css}">${rows.map(goalHtml).join("")}</ul>`;

  /* ---- The goals of a year, or of one quarter ---- */
  const QUARTERS = [["all", "All"], ["year", "The whole year"], ["1", "Q1"], ["2", "Q2"], ["3", "Q3"], ["4", "Q4"]];
  const boardView = ({ query }) => {
    const quarter = query.get("quarter") ?? "all";
    const add = K.canAdd(D.app.me, "goals") ? button("new-record", "New goal", { kind: "goals", preset: JSON.stringify({ ...(query.get("year") ? { year: Number(query.get("year")) } : {}), quarter: /^[1-4]$/.test(quarter) ? quarter : "" }) }, "primary") : "";
    return `${D.head("Goals", "What the company wants to reach, who answers for it, and how far it is.", add)}
      ${D.withData(`/api/more/goals-board?year=${query.get("year") ?? ""}&quarter=${quarter}`, ({ rows, year, years }) => {
        const turn = (to, words) => `<button type="button" class="btn quiet" data-act="goals-when" data-year="${to}" aria-label="${words}"${to < Math.min(2026, ...years) || to > Math.max(year + 1, ...years) ? " disabled" : ""}><i aria-hidden="true"></i></button>`;
        const bar = `<div class="period no-print"><div class="switch" role="group" aria-label="Time frame">${QUARTERS.map(([key, name]) => `<button type="button" data-act="goals-when" data-quarter="${key}" aria-pressed="${key === quarter}">${name}</button>`).join("")}</div>
          <div class="turn">${turn(year - 1, "The year before")}<b role="status">${year}</b>${turn(year + 1, "The year after")}</div></div>`;
        if (!rows.length) return `${bar}<div class="blank"><p>No goals for this time yet. A goal has a target, a deadline and someone who answers for it.</p>${add}</div>`;
        const count = (...states) => rows.filter((r) => states.includes(r.progress.state)).length;
        const well = count("reached", "ontrack", "met", "going");
        const counted = rows.length - count("dropped");
        return `${bar}${D.banner({ big: `${well} of ${plural(counted, "goal")} on track`, part: counted ? well / counted : 0, words: `${count("reached", "met")} reached so far`,
          facts: [["Behind", count("behind")], ["A bit behind", count("atrisk")], ["Past the deadline", count("overdue", "missed")], ["No numbers yet", count("nodata", "later")]] })}
          ${[...groupBy(rows, (r) => r.category)].map(([category, list]) => `<section class="part"><div class="head"><h2>${esc(K.label(fields.category.of, category))} <small>${list.length}</small></h2></div>${D.goalList(list)}</section>`).join("")}`;
      }, { tasks: true })}`;
  };

  /* ---- One goal: how far it is, over its time, and what was noted ---- */
  D.more.goals = {
    followsTasks: true,
    without: () => ["startValue"],
    top: ({ row, progress, over }) => {
      const start = row.startValue?.n ? `, from ${figure(row.startValue.n, row.unit)}` : "";
      const note = row.measure ? `Counted by the tracker from ${K.GAUGES[row.measure][0].toLowerCase()}.` : "Typed in by whoever answers for it.";
      return `<section class="goal-now"><div class="goal-head"><p class="goal-figures"><b>${esc(figure(progress.value, row.unit))}</b> of ${esc(figure(row.target?.n, row.unit))}${esc(start)}</p>${chip(progress.state)}</div>${meter(progress)}
        <p class="goal-about">${esc(`${Math.round(progress.share * 100)}% of the way${progress.pace === null ? "" : `, with ${Math.round(progress.pace * 100)}% of the time gone`}. Due ${dateText(progress.due)}. ${note}`)}</p></section>
        ${over && over.values.some((v) => v !== null) ? C.overTime({ title: "Over its time", about: flowsWords(row), spans: over.spans, series: [{ name: "So far", values: over.values }], as: "line", format: row.unit === "money" ? "money" : row.unit === "percent" ? "percent" : "count", aim: row.target ? { name: "Target", value: row.target.n } : undefined }) : ""}`;
    },
    sections: (data) => (data.row.measure ? "" : D.partHtml("checkins", "goalId", { ...data, parts: { ...data.parts, checkins: { ...data.parts.checkins, can: { add: data.mayNote } } } }, "Notes along the way")),
  };
  const flowsWords = (row) => (row.measure ? "Added up from the start of its time" : "What was noted, as it stood at the end of each stretch");

  Object.assign(D.actions, {
    "goals-when": (el) => D.adjust(el.dataset.year ? { year: el.dataset.year } : { quarter: el.dataset.quarter === "all" ? "" : el.dataset.quarter }),
  });

  D.area("goals", "Company", [
    { key: "progress", name: "Progress", view: boardView, can: (me) => K.level(me, "goals") >= 1 },
    { key: "goals", kind: "goals", name: "All goals" },
  ]);

  /* On the first page: a person's own goals that need them */
  D.overview.push(() => {
    const { data } = D.load("/api/more/my-goals", { tasks: true });
    return (data?.rows ?? []).map((g) => `<p class="alert soft"><span><b>Your goal</b> ${esc(g.title)} ${g.state === "overdue" ? "is past its deadline." : "is behind."}</span><a class="link" href="${D.hrefOf("goals", g.id)}">Look at it</a></p>`).join("");
  });
})();

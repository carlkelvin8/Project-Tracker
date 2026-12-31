/* Reports: someone's own week, the sheet they fill in, what waits to be looked at, and all of them together. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const P = window.Period;
  const { $, esc, plural, options, dateText, whenText, groupBy } = window.UI;
  const { button } = D;
  const { fields } = K.KINDS.reports;
  const leads = (me) => me.leads.length > 0;
  const seesOthers = (me) => K.level(me, "reports") >= 1 || leads(me);
  const looks = (me) => K.level(me, "reports") >= 3 || leads(me);
  const named = ({ every, day }) => (every === "week" ? `week of ${dateText(day)}` : dateText(day));
  const weekday = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });

  /* ---- What a report says, in six boxes ---- */
  const boxes = (row, { filled } = {}) => `<div class="boxes">${K.REPORT.filter((name) => !filled || row[name].length).map((name) => `<section data-box="${name}"><h3>${esc(fields[name].label)} ${row[name].length ? `<small>${row[name].length}</small>` : ""}</h3>
      ${row[name].length ? `<ul>${row[name].map((line) => `<li>${D.linked(line)}</li>`).join("")}</ul>` : '<p class="quiet-text">Nothing</p>'}</section>`).join("")}</div>`;
  const counted = (all) => Object.entries(all).map(([key, n]) => ({ name: K.MEASURES[key]?.[0] ?? key, words: C.FORMATS[K.MEASURES[key]?.[1] ?? "count"].full(n) }));
  const typed = (list) => list.map((n) => ({ name: n.name, words: n.value.toLocaleString("en"), goal: n.goal }));
  const figures = (list) => (list.length ? `<dl class="figures">${list.map((n) => `<div><dt>${esc(n.name)}</dt><dd>${esc(n.words)}${n.goal === null || n.goal === undefined ? "" : ` <small>of ${esc(n.goal.toLocaleString("en"))}</small>`}</dd></div>`).join("")}</dl>` : "");
  const sheet = (row) => `<article class="paper report-sheet"><p class="paper-name">${esc(D.setting("companyName"))}<b>${row.every === "week" ? "Weekly" : "Daily"} report</b></p>${figures([...counted(row.counted), ...typed(row.numbers)])}${boxes(row)}</article>`;

  /* ---- Writing one, right on its page ---- */
  const writes = (row) => row.can.change;
  const more = new Map(); /* How many empty lines for numbers someone asked for, by report */
  function numbersHtml({ row, kept }) {
    const rows = [...row.numbers, ...kept.map((n) => ({ ...n, value: "" })), ...Array.from({ length: more.get(row.id) ?? 0 }, () => ({ name: "", value: "", goal: null }))];
    const cell = (i, name, value, label, css = "") => `<input type="text" name="${name}" class="${css}" data-keep="${name} ${row.id} ${i}" value="${esc(value ?? "")}" aria-label="${label}" placeholder="${label}" maxlength="80"${name === "n-name" ? "" : ' inputmode="decimal"'} autocomplete="off" />`;
    return `<fieldset class="numbers"><legend>Numbers</legend>${rows.map((n, i) => `<div>${cell(i, "n-name", n.name, "What it counts, like calls")}${cell(i, "n-value", n.value, "How many", "num")}<span>of</span>${cell(i, "n-goal", n.goal, "Goal", "num")}</div>`).join("")}${button("more-numbers", rows.length ? "Add another number" : "Add a number", { id: row.id })}</fieldset>`;
  }
  function form(data) {
    const { row, fresh } = data;
    const news = K.REPORT.reduce((n, name) => n + fresh[name].length, 0);
    const them = news === 1 ? "it" : "them";
    return `${news ? `<div class="next"><p><b>${plural(news, "more thing")} to put in.</b> The tracker heard of ${them} after you started.</p>${button("refill", `Put ${them} in`, { id: row.id })}</div>` : ""}
      <form class="report-form" data-id="${row.id}"><div class="paper report-sheet"><p class="paper-name">${row.every === "week" ? (row.whole ? "The week of all of the department" : "Your week") : "Your day"}<b>${esc(row.every === "week" ? `Week of ${dateText(row.day)}` : `${weekday(row.day)}, ${dateText(row.day)}`)}</b></p>
        ${figures(counted(data.counted))}
        <div class="boxes">${K.REPORT.map((name) => `<label data-box="${name}"><b>${esc(fields[name].label)}</b><textarea name="${name}" data-keep="${name} ${row.id}" rows="4" placeholder="${esc(fields[name].placeholder)}">${esc(row[name].join("\n"))}</textarea></label>`).join("")}</div>
        ${numbersHtml(data)}</div>
      <p class="form-error" role="alert"></p>
      <div class="actions">${row.can.remove ? button("drop-report", "Delete", { id: row.id }, "danger") : ""}<button type="submit" class="btn quiet" value="save">Save for later</button><button type="submit" class="btn primary" value="send">Send it</button></div></form>`;
  }
  D.more.reports = {
    ownForm: true,
    followsTasks: true,
    top: (data) => (writes(data.row) ? form(data) : sheet(data.row)),
    side: ({ before }) => (before?.next.length ? `<section class="planned"><h2>Said before</h2><p class="quiet-text">What would come next, from <a href="${D.hrefOf("reports", before.id)}">${esc(dateText(before.day))}</a></p><ul>${before.next.map((line) => `<li>${D.linked(line)}</li>`).join("")}</ul></section>` : ""),
    buttons: ({ row }) => (writes(row) ? "" : '<button type="button" class="btn outline" data-act="print">Print</button>'),
  };
  const linesOf = (text) => text.split("\n").map((line) => line.replace(/^\s*[-*•]\s+/, "").trim()).filter(Boolean);
  function read(el) {
    const values = Object.fromEntries(K.REPORT.map((name) => [name, linesOf(el.elements[name].value)]));
    const number = (box) => (box.value.trim() ? Number(box.value.replace(/[,\s₱%]/g, "")) : null);
    values.numbers = [...el.querySelectorAll(".numbers > div")].map((line) => ({ name: $("[name=n-name]", line).value.trim(), value: number($("[name=n-value]", line)), goal: number($("[name=n-goal]", line)) })).filter((n) => n.value !== null);
    return values;
  }
  const save = (row, values) => D.send("PATCH", `/api/records/reports/${row.id}`, { version: row.version, ...values });
  document.addEventListener("submit", async (event) => {
    const el = event.target.closest?.(".report-form");
    if (!el) return;
    event.preventDefault();
    const { row } = D.load(`/api/records/reports/${el.dataset.id}`).data;
    const send = event.submitter?.value === "send";
    const res = await D.app.sending(el, async () => {
      const saved = await save(row, read(el));
      return saved.ok && send ? D.send("POST", `/api/records/reports/${row.id}/do/send`, {}) : saved;
    });
    if (!res.ok) return ($(".form-error", el).textContent = res.error ?? "");
    more.delete(row.id);
    D.app.toast(send ? "Sent. Thank you." : "Saved. Only you see it until you send it.");
    D.app.render();
  });

  /* ---- Someone's own week, as a strip of days ---- */
  function cellHtml(cell, today, { heading, big, css = "", department } = {}) {
    const ahead = cell.day > today;
    const said = cell.report ? `<a href="${D.hrefOf("reports", cell.report.id)}">${D.chip(fields.status, cell.report.status)}</a>` : cell.off ? `<p>${esc(cell.off)}</p>` : ahead ? "<p>Still to come</p>"
      : button("start-report", "Write it", { every: cell.every, day: cell.day, ...(department ? { department } : {}) }, cell.expected || department ? "sheet" : "outline");
    return `<li class="${css}${cell.day === today && cell.every === "day" ? " today" : ""}"><h3>${esc(heading)}<b>${esc(big)}</b></h3>${said}</li>`;
  }
  const mineView = ({ query }) => {
    const today = K.today();
    const from = P.start("week", S.validDate(query.get("at")) || today);
    const turn = (n, words) => `<button type="button" class="btn quiet" data-act="period" data-at="${S.addDays(from, 7 * n)}" aria-label="${words}"${S.addDays(from, 7 * n) > today ? " disabled" : ""}><i aria-hidden="true"></i></button>`;
    return `${D.head("My reports", "What you did, what is in the way, and what comes next. The tracker puts in what it knows.", `<div class="turn">${turn(-1, "The week before")}<b role="status">${esc(P.one("week", from).name)}</b>${turn(1, "The week after")}</div>`)}
      ${D.withData(`/api/more/my-reports?at=${from}`, ({ days, week, departments, missing }) => `
        <ol class="strip blueprint">${days.map((d) => cellHtml(d, today, { heading: weekday(d.day), big: Number(d.day.slice(8)) })).join("")}${cellHtml(week, today, { heading: "All of the", big: "Week", css: "long" })}
          ${departments.map((d) => cellHtml({ every: "week", day: from, report: d.report }, today, { heading: "The week of", big: d.name, css: "long", department: d.id })).join("")}</ol>
        ${missing.length ? `<section class="part"><div class="head"><h2>Not sent <small>${missing.length}</small></h2></div><p class="hint">Choose one to write it now.</p><p class="unsent">${missing.map((r) => (r.id ? `<a class="btn quiet" href="${D.hrefOf("reports", r.id)}">${esc(D.title(named(r)))}</a>` : button("start-report", D.title(named(r)), { every: r.every, day: r.day }))).join("")}</p></section>` : ""}`)}
      <section class="part"><div class="head"><h2>All of mine</h2></div>${D.withData(`/api/records/reports?ownerId=${D.app.me.id}&sort=-day&page=${query.get("page") ?? 1}`, (found) => (found.rows.length ? `${D.tableHtml(K.KINDS.reports, found, { columns: ["title", "every", "status", "sentAt"] })}${D.pager(found)}` : '<p class="blank">Your reports will be here. Write today\'s first.</p>'))}</section>`;
  };

  /* ---- What waits to be looked at ---- */
  const card = (r) => `<li class="paper report-sheet"><div class="paper-name"><a href="${D.hrefOf("reports", r.id)}">${esc(r.title)}</a><span class="actions no-print">${button("step", "Send back", { kind: "reports", id: r.id, step: "back" }, "outline")}${button("approve-reports", "Approve", { ids: r.id }, "sheet")}</span></div>
      ${figures([...counted(r.counted), ...typed(r.numbers)])}${boxes(r, { filled: true })}<p class="paper-end">${esc([r.every === "week" ? "Weekly" : "Daily", r.department, `sent ${whenText(r.sentAt)}`].filter(Boolean).join(", "))}</p></li>`;
  const lookView = ({ query }) => D.withData(`/api/more/reports-to-look-at?view=${query.get("view") ?? ""}`, ({ rows, others }) => {
    const every = K.level(D.app.me, "reports") >= 3;
    const ways = every ? `<div class="switch" role="group" aria-label="Show">${[["mine", "For me"], ["all", "Everyone's"]].map(([id, name]) => `<button type="button" data-act="show-as" data-id="${id}" aria-pressed="${(query.get("view") ?? "mine") === id}">${name}</button>`).join("")}</div>` : "";
    return `${D.head("To look at", every ? "Reports of heads, of whole departments, and of people without a head. The others go to the head of their department." : "What the people of your department sent.", `${ways}${rows.length > 1 ? button("approve-reports", `Approve all ${rows.length}`, { ids: rows.map((r) => r.id).join(",") }, "primary") : ""}`)}
      ${rows.length ? `<ol class="report-cards">${rows.map(card).join("")}</ol>` : `<p class="blank">Nothing waits for you.${others ? ` ${plural(others, "report")} ${others === 1 ? "waits" : "wait"} for the heads of departments.` : ""}</p>`}`;
  });

  /* ---- All of them together ---- */
  const togetherView = ({ query }) => {
    const by = query.get("by") ?? "week";
    const { me } = D.app;
    const mayPick = (D.load("/api/records/departments?all=1").data?.rows ?? []).filter((d) => K.level(me, "reports") >= 1 || me.leads.includes(d.id));
    const department = Number(query.get("department")) || (K.level(me, "reports") >= 1 ? "" : mayPick[0]?.id);
    const pick = mayPick.length > 1 ? `<label class="pick"><span class="sr-only">Department</span><select data-filter="department">${options([...(K.level(me, "reports") >= 1 ? [["", "Every department"]] : []), ...mayPick.map((d) => [d.id, d.name])], department)}</select></label>` : "";
    return `${D.head("All together", "What the approved reports say. A week's report stands for its days, and that of a department for its people.", '<button type="button" class="btn quiet no-print" data-act="print">Print</button>')}
      ${C.periodBar(query, K.today(), "week", pick)}${D.withData(`/api/more/together?by=${by}&at=${query.get("at") ?? ""}&department=${query.get("department") ?? ""}`, (data) => {
        const { people, departments } = data;
        const { all: spans } = P.span(by, query.get("at") || K.today());
        const sum = (name) => people.reduce((n, p) => n + (Array.isArray(p[name]) ? p[name].length : p[name]), 0);
        const departmentName = (id) => departments.find((d) => d.id === id)?.name ?? "No department";
        const whose = (line) => `<a href="${D.hrefOf("reports", line.id)}">${esc(line.whole ? departmentName(line.department) : D.personName(line.by))}, ${esc(named(line))}</a>`;
        const list = (name, rows, none) => `<section class="part said" data-box="${name}"><div class="head"><h2>${esc(fields[name].label)} ${rows.length ? `<small>${rows.length}</small>` : ""}</h2></div>${rows.length ? `<ul>${rows.map((line) => `<li><p>${D.linked(line.text)}</p>${whose(line)}</li>`).join("")}</ul>` : `<p class="blank thin">${none}</p>`}</section>`;
        const [due, there] = [sum("due"), sum("there")];
        const rows = (group) => [...groupBy(people, (p) => p.department)].filter(([id]) => group === undefined || id === group).sort(([a], [b]) => departmentName(a).localeCompare(departmentName(b)));
        const line = (name, own) => [name, ...["sent", "due", "late", "missing", "done", "issues"].map((key) => own.reduce((n, p) => n + (key === "missing" ? p.missing.length : p[key]), 0).toLocaleString("en"))];
        const missing = people.filter((p) => p.missing.length);
        return `${D.banner({ big: due ? `${there} of ${plural(due, "report")} in` : `${plural(sum("sent"), "report")} in`, part: due ? there / due : undefined, words: `${due ? Math.round((there / due) * 100) : 0}% of what was expected by now`, facts: [["Approved", data.reports], ["To look at", sum("waiting")], ["Late", sum("late")], ["Not sent", sum("missing")], ...counted(data.counted).map((n) => [n.name, n.words])] })}
          ${data.started ? "" : `<p class="hint after">Nobody is expected to report yet. That starts on the first day of operations${K.canSet(D.app.me, "firstDay") ? ', which you can set under <a href="#/settings">Settings</a>' : ""}.</p>`}
          <div class="saids">${list("issues", data.issues, "Nothing was in the way.")}${list("wins", data.wins, "Nothing yet.")}${data.next.length || by === "week" || by === "day" ? list("next", data.next, "Nothing yet.") : ""}</div>
          <div class="charts">${C.overTime({ title: "Finished, and in the way", about: "Lines under Completed, and under Issues and blockers", spans, series: [{ name: "Completed", values: data.over.done }, { name: "Issues", slot: 3, values: data.over.issues }], none: "No report was approved yet." })}
            ${data.numbers.length ? `<figure class="chart"><figcaption><h3>Numbers</h3><p>As people typed them in, added up</p></figcaption>${C.table("What", ["Total", "Goal"], data.numbers.map((n) => [n.name, n.value.toLocaleString("en"), n.goal === null ? "None" : n.goal.toLocaleString("en")]))}</figure>` : ""}</div>
          <section class="part"><div class="head"><h2>By ${data.department ? "person" : "department"}</h2></div>${people.length ? C.table(data.department ? "Person" : "Department", ["Sent", "Expected", "Late", "Not sent", "Tasks finished", "Issues"], data.department ? people.map((p) => line(D.personName(p.id), [p])) : rows().map(([id, own]) => line(departmentName(id), own))) : '<p class="blank thin">No one is in it yet.</p>'}</section>
          ${missing.length ? `<section class="part"><div class="head"><h2>Not sent</h2></div><dl class="small-facts">${missing.map((p) => `<div><dt>${esc(D.personName(p.id))}</dt><dd>${esc(p.missing.slice(0, 12).map(named).join(", "))}${p.missing.length > 12 ? `, and ${p.missing.length - 12} more` : ""}</dd></div>`).join("")}</dl></section>` : ""}`;
      })}`;
  };

  D.area("reports", "Company", [
    { key: "mine", name: "My reports", view: mineView, can: () => true }, { key: "look", name: "To look at", view: lookView, can: looks },
    { key: "together", name: "All together", view: togetherView, can: seesOthers }, { key: "reports", kind: "reports", name: "All reports", can: seesOthers },
  ]);

  /* ---- On the first page: what still has to be sent, from two in the afternoon on, and what waits to be looked at ---- */
  D.overview.push(() => {
    const { data } = D.load("/api/more/reports-today");
    if (!data) return "";
    const today = K.today();
    const open = data.open.filter((r) => (r.every === "day" ? r.day : S.addDays(r.day, 6)) < today || K.clockOf(Date.now()).slice(11, 13) >= "14");
    const line = (words, act) => `<p class="alert soft"><span>${words}</span>${act}</p>`;
    return `${data.back.map((r) => line(`<b>Sent back to you:</b> ${esc(r.title)}`, `<a class="link" href="${D.hrefOf("reports", r.id)}">Change it</a>`)).join("")}
      ${open.map((r) => line(`<b>Your report</b> for ${r.every === "day" && r.day === today ? "today" : r.every === "week" && P.start("week", today) === r.day ? "this week" : esc(named(r))} is not sent yet.`, r.id ? `<a class="link" href="${D.hrefOf("reports", r.id)}">Go on with it</a>` : `<button type="button" class="link" data-act="start-report" data-every="${r.every}" data-day="${r.day}">Write it</button>`)).join("")}
      ${data.look ? line(`<b>${plural(data.look, "report")}</b> to look at.`, '<a class="link" href="#/reports/look">Look at them</a>') : ""}`;
  });

  Object.assign(D.actions, {
    "start-report": async (el) => {
      el.disabled = true;
      const res = await D.send("POST", "/api/more/start-report", { every: el.dataset.every, day: el.dataset.day, ...(el.dataset.department ? { departmentId: Number(el.dataset.department) } : {}) });
      el.disabled = false;
      if (res.ok) location.hash = D.hrefOf("reports", res.id);
      else D.app.toast(res.error);
    },
    "more-numbers": (el) => {
      const id = Number(el.dataset.id);
      more.set(id, (more.get(id) ?? 0) + 1);
      D.app.render();
      [...document.querySelectorAll(".numbers [name=n-name]")].at(-1).focus();
    },
    /* Adds what the tracker found since. What is finished now leaves the boxes for what is not. */
    refill: async (el) => {
      const { row, fresh, finished } = D.load(`/api/records/reports/${el.dataset.id}`).data;
      const now = read($(".report-form"));
      const over = new Set(finished.map((line) => line.toLowerCase()));
      for (const name of K.REPORT) {
        const has = new Set(now[name].map((line) => line.toLowerCase()));
        now[name] = [...now[name].filter((line) => !["doing", "todo"].includes(name) || !over.has(line.toLowerCase())), ...fresh[name].filter((line) => !has.has(line.toLowerCase()))];
      }
      const res = await save(row, now);
      if (!res.ok) return D.app.toast(res.error);
      for (const name of K.REPORT) $(".report-form").elements[name].value = $(".report-form").elements[name].defaultValue;
      D.app.render();
    },
    "drop-report": async (el) => {
      const id = Number(el.dataset.id);
      const res = await D.send("DELETE", `/api/records/reports/${id}`);
      if (!res.ok) return D.app.toast(res.error);
      history.replaceState(null, "", "#/reports/mine");
      D.app.toast("Report deleted.", () => D.sendOrSay("POST", `/api/records/reports/${id}/restore`));
      D.app.render();
    },
    "approve-reports": async (el) => {
      const res = await D.send("POST", "/api/more/approve-reports", { ids: el.dataset.ids.split(",").map(Number) });
      D.app.toast(res.ok ? `${plural(res.approved, "report")} approved.` : res.error);
      D.app.render();
    },
  });
})();

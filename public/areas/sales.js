/* Sales: who to follow up with, a deal's page, prospects from a spreadsheet, and how sales are going. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { esc, plural, options, dateText, whenText } = window.UI;
  const stageOf = K.KINDS.deals.fields.status;

  /* ---- Follow-ups: every open deal by the day someone has to do something ---- */
  function followView({ query }) {
    const me = D.app.me.id;
    const who = query.get("who") ?? "";
    const about = "Every open deal has a day on which someone gets back to them, so that none goes quiet. The markets you rank first come first.";
    const pick = `<label class="pick">Whose <select data-filter="who">${options([["", "Everyone's"], [me, "Mine"], ...D.app.state.people.filter((p) => p.active && p.id !== me).map((p) => [p.id, p.name])], who)}</select></label>`;
    return `${D.head("Follow-ups", about, pick)}${D.withData(`/api/records/deals?all=1&open=1&sort=nextOn${who ? `&ownerId=${encodeURIComponent(who)}` : ""}`, ({ rows, names }) => {
      if (!rows.length) return '<p class="blank">No open deals here. Add one under Pipeline.</p>';
      const today = K.today();
      const week = S.addDays(today, 7);
      const groups = [["Late", (d) => d.nextOn && d.nextOn < today], ["Today", (d) => d.nextOn === today], ["In the next 7 days", (d) => d.nextOn > today && d.nextOn <= week], ["Later", (d) => d.nextOn > week], ["No day set", (d) => !d.nextOn]];
      const line = (d) => `<li><div><a href="${D.hrefOf("deals", d.id)}">${esc(d.title)}</a><span>${D.refLink("companies", d.companyId, names.companies?.[d.companyId])}${d.ownerId ? `, ${esc(D.personName(d.ownerId))}` : ""}</span></div>
        <p>${esc(d.nextStep || "Get back to them")}</p>${D.chip(stageOf, d.status)}<span class="due${d.nextOn && d.nextOn < today ? " late" : ""}">${d.nextOn ? esc(dateText(d.nextOn)) : ""}</span>
        ${d.can.change ? `<span class="actions"><button type="button" class="btn quiet" data-act="log-talk" data-id="${d.id}">Log</button><button type="button" class="btn quiet" data-act="later" data-id="${d.id}">Later</button></span>` : ""}</li>`;
      const byMarket = (a, b) => (a.rank ?? 100) - (b.rank ?? 100);
      return groups.map(([name, fits]) => [name, rows.filter(fits).sort(byMarket)]).filter(([, list]) => list.length).map(([name, list]) => `<section class="part"><div class="head"><h2>${name} <small>${list.length}</small></h2></div><ul class="rows follow">${list.map(line).join("")}</ul></section>`).join("");
    })}`;
  }

  /* ---- What was said, newest first ---- */
  const kindOf = K.KINDS.activities.fields;
  D.more.activities = {
    list: ({ rows, names }) => `<ol class="talk">${rows.map((a) => `<li><div>${D.chip(kindOf.kind, a.kind)}<a href="${D.hrefOf("activities", a.id)}">${esc(a.what)}</a>${a.result ? D.chip(kindOf.result, a.result) : ""}</div>
      ${a.said ? `<p>${D.linked(a.said)}</p>` : ""}<small>${esc(whenText(a.at))}${a.ownerId ? `, ${esc(D.personName(a.ownerId))}` : ""}${a.contactId && names.contacts?.[a.contactId] ? ` with ${esc(names.contacts[a.contactId])}` : ""}</small></li>`).join("")}</ol>`,
  };
  D.more.deals = {
    top: ({ row }) => (K.OPEN_STAGES.includes(row.status) ? `<div class="next${row.nextOn && row.nextOn < K.today() ? " late" : ""}"><p><b>${row.nextOn ? `${row.nextOn < K.today() ? "Was due" : "Next"} ${esc(dateText(row.nextOn))}` : "No follow-up set"}</b> ${esc(row.nextStep)}</p>
      ${row.can.change ? `<div class="actions"><button type="button" class="btn primary" data-act="log-talk" data-id="${row.id}">Log a call or meeting</button><button type="button" class="btn quiet" data-act="later" data-id="${row.id}">Another day</button></div>` : ""}</div>` : ""),
    sections: (data) => (data.parts.activities ? D.partHtml("activities", "dealId", data) : ""),
  };
  const dealOf = (el) => D.rowInSight("deals", Number(el.dataset.id));

  /* ---- Prospects from a spreadsheet: choose the file, see what goes where, add them ---- */
  const FIELDS = [["company", "Name of the business", /^(company|business|clinic|name|client|account|establishment)/i], ["market", "Market", /market|industry|type|category|segment/i], ["city", "City", /city|location|town|area/i], ["website", "Website", /web|site|url/i],
    ["contact", "Contact person", /contact|person|owner|first ?name/i], ["role", "Position", /role|position|title/i], ["email", "Email", /e-?mail/i], ["phone", "Phone", /phone|mobile|tel|cell|number/i], ["origin", "Where the details come from", /source|origin|found/i]];
  let sheet; /* { name, head, rows, at: { field: column }, deals, origin, busy, done } */
  function importView() {
    if (!K.canAdd(D.app.me, "companies")) return '<h1>Add from a spreadsheet</h1><p class="blank">Your position does not let you add businesses.</p>';
    const start = D.head("Add from a spreadsheet", "Each row becomes a business, with a contact person if there is one. Those that are already here are left as they are.", `<button type="button" class="btn ${sheet ? "quiet" : "primary"}" data-act="pick-sheet">${sheet ? "Choose another file" : "Choose a CSV file"}</button>`);
    if (!sheet) return `${start}<p class="blank">In Excel or Google Sheets, save or download the sheet as CSV. The first row has to have the names of the columns.</p>`;
    if (sheet.done) {
      const { added, contacts, deals, problems } = sheet.done;
      return `${start}<div class="notice" role="status"><p><b>${plural(added, "business", "businesses")} added</b>, with ${plural(contacts, "contact")}${deals ? ` and ${plural(deals, "deal")}` : ""}. <a href="#/sales/companies?sort=-id">See them</a></p></div>
        ${problems.length ? `<section class="part"><div class="head"><h2>Rows to look at <small>${problems.length}</small></h2></div><ul class="rows plain">${problems.slice(0, 100).map((p) => `<li>Row ${p.row + 2}, ${esc(sheet.rows[p.row]?.[sheet.at.company] || "no name")}: ${esc(p.words)}</li>`).join("")}</ul></section>` : ""}`;
    }
    const cell = (row, key) => (sheet.at[key] === undefined ? "" : (row[sheet.at[key]] ?? ""));
    const used = FIELDS.filter(([key]) => sheet.at[key] !== undefined);
    return `${start}<section class="part"><div class="head"><h2>${esc(sheet.name)} <small>${plural(sheet.rows.length, "row")}</small></h2></div>
      <div class="pairs">${FIELDS.map(([key, name]) => `<label>${esc(name)} <select data-column="${key}">${options([["", "Not in it"], ...sheet.head.map((h, i) => [i, h || `Column ${i + 1}`])], sheet.at[key] ?? "")}</select></label>`).join("")}</div>
      ${used.length ? `<div class="sheet-box" tabindex="0" role="region" aria-label="The first rows"><table class="list"><thead><tr>${used.map(([, name]) => `<th scope="col">${esc(name)}</th>`).join("")}</tr></thead><tbody>${sheet.rows.slice(0, 5).map((row) => `<tr>${used.map(([key, name], i) => (i ? `<td data-label="${esc(name)}">${esc(cell(row, key))}</td>` : `<th scope="row">${esc(cell(row, key))}</th>`)).join("")}</tr>`).join("")}</tbody></table></div>` : ""}
      <div class="pairs two"><label>Where these details come from <input data-sheet="origin" maxlength="200" value="${esc(sheet.origin)}" placeholder="Like a directory, or cards from an event" /></label>
        <label>Start a deal with each, called <input data-sheet="deals" maxlength="160" value="${esc(sheet.deals)}" placeholder="Leave empty for no deals" /></label></div>
      <div class="actions"><button type="button" class="btn primary" data-act="send-sheet"${sheet.at.company === undefined || sheet.busy ? " disabled" : ""}>${sheet.busy ? esc(sheet.busy) : `Add ${plural(sheet.rows.length, "row")}`}</button>${sheet.at.company === undefined ? '<p class="hint">Choose which column has the name of the business.</p>' : ""}</div></section>`;
  }
  function pickSheet() {
    const box = Object.assign(document.createElement("input"), { type: "file", accept: ".csv,.tsv,.txt,text/csv" });
    box.addEventListener("change", async () => {
      const [head, ...rows] = window.UI.parseCsv(await box.files[0].text());
      if (!rows.length) return D.app.toast("There are no rows under the first one in that file.");
      const at = {};
      for (const [key, , fits] of FIELDS) {
        const i = head.findIndex((h, n) => fits.test(h) && !Object.values(at).includes(n));
        if (i >= 0) at[key] = i;
      }
      sheet = { name: box.files[0].name, head, rows, at, deals: "", origin: "" };
      D.app.render();
    });
    box.click();
  }
  async function sendSheet() {
    const done = { added: 0, contacts: 0, deals: 0, problems: [] };
    const SIZE = 100;
    for (let from = 0; from < sheet.rows.length; from += SIZE) {
      sheet.busy = `Adding ${from + 1} to ${Math.min(from + SIZE, sheet.rows.length)}`;
      D.app.render();
      const rows = sheet.rows.slice(from, from + SIZE).map((row) => Object.fromEntries(FIELDS.filter(([key]) => sheet.at[key] !== undefined).map(([key]) => [key, row[sheet.at[key]] ?? ""])));
      const res = await D.send("POST", "/api/more/prospects", { rows, deals: sheet.deals, origin: sheet.origin });
      if (!res.ok) {
        D.app.toast(`${done.added ? `${done.added} were added. ` : ""}${res.error}`);
        sheet.busy = "";
        return D.app.render();
      }
      for (const name of ["added", "contacts", "deals"]) done[name] += res[name];
      done.problems.push(...res.problems.map((p) => ({ ...p, row: p.row + from })));
    }
    Object.assign(sheet, { busy: "", done });
    D.app.render();
  }
  document.addEventListener("change", ({ target }) => {
    if (target.dataset.column) {
      if (target.value === "") delete sheet.at[target.dataset.column];
      else sheet.at[target.dataset.column] = Number(target.value);
      D.app.render();
    } else if (target.dataset.sheet) sheet[target.dataset.sheet] = target.value;
  });
  D.more.companies = { tools: () => (K.canAdd(D.app.me, "companies") ? '<a class="btn quiet" href="#/sales/import">From a spreadsheet</a>' : "") };

  /* ---- How sales are going ---- */
  function resultsView({ query }) {
    const url = `/api/more/sales?by=${query.get("by") ?? "month"}&at=${query.get("at") ?? ""}`;
    return `${D.head("Results", "Counted from the deals and what was logged with them.")}${C.periodBar(query, K.today())}${D.withData(url, ({ now, over, funnel, open, sources, markets, people, lost, talks }) => {
      const { all: spans } = window.Period.span(query.get("by") ?? "month", query.get("at") || K.today());
      const last = (name, n = 1) => over[name].at(-n);
      const rate = (n) => (last("won", n) + last("lost", n) ? (last("won", n) / (last("won", n) + last("lost", n))) * 100 : null);
      const two = (name) => ({ value: last(name), before: last(name, 2) });
      const wonWorth = over.once.map((v, i) => v + over.yearly[i]);
      const tiles = [{ name: "New deals", ...two("added") }, { name: "Qualified leads", ...two("qualified") }, { name: "Meetings and demos", ...two("meetings") }, { name: "Won", ...two("won") },
        { name: "Conversion", value: rate(1), before: rate(2), format: "percent", words: "won, of those decided" }, { name: "Won, first year", value: wonWorth.at(-1), before: wonWorth.at(-2), format: "money" },
        { name: "Days to win", value: last("won") ? Math.round(last("days") / last("won")) : null, before: last("won", 2) ? Math.round(last("days", 2) / last("won", 2)) : undefined, good: "down" }];
      const reached = K.KINDS.deals.stages.map((key, i) => ({ name: K.label(stageOf.of, key), value: funnel.filter((f) => f.far >= i + 1).reduce((n, f) => n + f.n, 0) })).slice(0, 10);
      const stages = K.OPEN_STAGES.map((key) => ({ key, ...open.find((o) => o.status === key) })).filter((o) => o.n);
      const total = (name) => open.reduce((n, o) => n + o[name], 0);
      const group = (rows, name) => rows.map((r) => ({ name: name(r.name), value: r.added, words: r.won ? `${r.won} won, ${K.peso(r.worth)}` : "" }));
      const talkers = [...new Set(talks.map((x) => x.name))].map((name) => ({ name: name || "No one", value: talks.filter((x) => x.name === name).reduce((n, x) => n + x.n, 0), words: talks.filter((x) => x.name === name).map((x) => plural(x.n, K.label(kindOf.kind.of, x.kind).toLowerCase())).join(", ") }));
      return `<dl class="hero blueprint tiles">${tiles.map(C.tile).join("")}</dl>
        <div class="charts">${C.overTime({ title: "Won and lost", spans, series: [{ name: "Won", slot: 2, values: over.won }, { name: "Lost", slot: 3, values: over.lost }], none: "No deal was decided yet." })}
          ${C.overTime({ title: "What was won, for the first year", spans, as: "stack", format: "money", series: [{ name: "Paid once", values: over.once }, { name: "Every month, times 12", slot: 2, values: over.yearly }], none: "Nothing was won yet." })}
          ${C.overTime({ title: "New deals and leads", spans, series: [{ name: "New deals", values: over.added }, { name: "Qualified leads", slot: 2, values: over.qualified }] })}
          ${C.ranked({ title: "Open deals by stage", about: open.length ? `${plural(total("n"), "deal")} worth ${K.peso(total("worth"))} in the first year. Going by how likely each stage is, ${K.peso(Math.round(total("likely")))} of it.` : "", rows: stages.map((o) => ({ name: K.label(stageOf.of, o.key), value: o.worth || 0, words: plural(o.n, "deal") })), format: "money", none: "There are no open deals with a price." })}
          ${C.ranked({ title: "How far they came", about: `Of the deals added in ${now.name}`, rows: reached[0].value ? reached : [] })}
          ${C.ranked({ title: "Where they came from", about: `Deals added in ${now.name}`, rows: group(sources, (key) => K.label([["", "Not known"], ...K.SOURCES], key)) })}
          ${C.ranked({ title: "By market", about: `Deals added in ${now.name}`, rows: group(markets, (name) => name || "No market") })}
          ${C.ranked({ title: "By person", about: `Deals added in ${now.name}`, rows: group(people, (name) => name || "No one") })}
          ${C.ranked({ title: "Calls, emails and meetings", about: `Logged in ${now.name}`, rows: talkers.sort((a, b) => b.value - a.value) })}
          ${C.ranked({ title: "Why deals were lost", about: `Closed in ${now.name}`, rows: lost.map((l) => ({ name: K.label(K.KINDS.deals.fields.lostWhy.of, l.name), value: l.n })), slot: 3, none: "None was lost." })}</div>`;
    })}`;
  }

  D.area("sales", "Growth", [
    { key: "deals", kind: "deals", name: "Pipeline" }, { key: "follow", name: "Follow-ups", view: followView }, { key: "companies", kind: "companies" }, { key: "contacts", kind: "contacts" },
    { key: "activities", kind: "activities" }, { key: "results", name: "Results", view: resultsView }, { key: "markets", kind: "markets" }, { key: "import", name: "From a spreadsheet", view: importView, aside: true },
  ]);
  Object.assign(D.actions, {
    "log-talk": (el) => {
      const d = dealOf(el);
      if (d) D.openForm("activities", undefined, { preset: { dealId: d.id, companyId: d.companyId, contactId: d.contactId }, names: namesOf(d), after: () => D.app.toast("Logged.") });
    },
    later: (el) => {
      const d = dealOf(el);
      if (!d) return;
      const { nextOn, nextStep } = K.KINDS.deals.fields;
      D.ask({ heading: "Follow up on another day", name: d.title, button: "Save", fields: [{ ...nextOn, required: true }, nextStep], base: { nextOn: D.app.inDays("followUp"), nextStep: d.nextStep },
        send: (values) => D.send("PATCH", `/api/records/deals/${d.id}`, { ...values, version: d.version }).then((res) => (D.app.render(), res)) });
    },
    "pick-sheet": pickSheet,
    "send-sheet": sendSheet,
    period: (el) => D.adjust(el.dataset.by ? { by: el.dataset.by } : { at: el.dataset.at }),
  });
  /* The names that go with a deal, from the answer it is in */
  const namesOf = (d) => ({ deals: { [d.id]: d.title }, ...D.namesInSight("deals", d.id) });
})();

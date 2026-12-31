/* The pages for the company's records: lists, boards and single records, drawn from what kinds.js says about each kind.
   sheet.js has the forms, and areas/ what only some areas need. app.js starts this, and gives it `app`, its own side. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const { $, esc, plural, options, listed, dateText, whenText, sizeText, commentHtml, monthName, monthHtml, groupBy } = window.UI;
  /* areas/ adds to `more`, by kind:
       top(data), sections(data), side(data)   more to show on its page
       buttons(data), partTools(data)          more buttons on its page, or next to its list on the page of what it belongs to
       tools(route)                            more buttons above its list
       list(found)                             its own way to show it on the page of what it belongs to
       above(route)                            more between its heading and its filters
       without(data)                           names of fields that its page leaves out, because one of the above shows them
       ownForm                                 its page has the form itself, so there is no Edit button
       followsTasks                            its page shows what comes from tasks, so it is asked again when those change
       beforeStep(row, name)                   before a step is taken, for what was typed on its page and not saved yet. Not taken if it gives back false
       afterStep(name)                         what to do on this side after a step was taken */
  /* and to `overview` a function each, for what belongs on the first page of the tracker. */
  const D = (window.Desk = { areas: new Map(), more: {}, actions: {}, overview: [] });
  /* One more thing on a page of a kind, after what is there already, like a button on every contact */
  D.also = (kind, name, draw) => {
    const more = (D.more[kind] ??= {});
    const had = more[name];
    more[name] = (data) => `${had?.(data) ?? ""}${draw(data)}`;
  };
  let app;

  /* ---- Addresses: #/sales/companies/12, or #/sales/companies?status=client ---- */
  /* A page of an area shows a kind of record, or has a `view` of its own. `can` says who sees that one. */
  D.area = (key, group, pages, name = K.label(K.AREAS, key)) => D.areas.set(key, { key, group, name, pages });
  const GROUPS = ["Company", "Growth", "Delivery", "Money", "Admin"]; /* An area without one of these is at the top of the menu */
  const pagesOf = (area) => area.pages.filter((p) => (p.can ? p.can(app.me) : p.kind ? K.canOpen(app.me, p.kind) : K.level(app.me, area.key) >= 1));
  const areaOf = (kind) => K.KINDS[kind].home ?? K.KINDS[kind].area;
  const hrefOf = (kind, id, query) => `#/${areaOf(kind)}/${kind}${id ? `/${id}` : ""}${query ? `?${query}` : ""}`;
  function routeOf(hash) {
    const [, key, page, id, query] = /^#\/([a-z]+)(?:\/([a-z_]+))?(?:\/(\d{1,9}))?(?:\?(.*))?$/.exec(hash) ?? [];
    const area = D.areas.get(key);
    if (!area) return undefined;
    const pages = pagesOf(area);
    /* A kind that has no list of its own still has a page for each record. */
    const part = Object.hasOwn(K.KINDS, page ?? "") && areaOf(page) === key && K.canOpen(app.me, page) ? { key: page, kind: page } : undefined;
    return { view: "desk", area, page: page ? (pages.find((p) => p.key === page) ?? part) : pages[0], id: id && Number(id), query: new URLSearchParams(query) };
  }
  /* The same page with other filters, without a step in the browser's history for each */
  function adjust(changes) {
    const { query } = routeOf(location.hash);
    if (!("page" in changes)) query.delete("page");
    for (const [name, value] of Object.entries(changes)) {
      if (value === "" || value === undefined) query.delete(name);
      else query.set(name, value);
    }
    history.replaceState(null, "", `${location.hash.split("?")[0]}${query.size ? `?${query}` : ""}`);
    app.render();
  }

  /* ---- What the server says at an address. The page shows what it knows, asks again when something changed since, and
     is drawn once more when the answer is there. ---- */
  const known = new Map();
  let work = 0;
  function sawWork(n) {
    if (!(n > work)) return false;
    work = n;
    return true;
  }
  /* `tasks`: what is there also comes from tasks and projects, so it is asked again when those change. */
  function load(url, { tasks } = {}) {
    const had = known.get(url) ?? { work: -1 };
    known.delete(url); /* The last used goes to the end. */
    known.set(url, had);
    if (known.size > 60) known.delete(known.keys().next().value);
    if ((had.work < work || (tasks && had.rev < app.rev)) && !had.busy) {
      had.busy = true;
      const rev = app.rev;
      app.api("GET", url).then((res) => {
        had.rev = rev;
        had.busy = false;
        if (res.status === 401) return app.reload();
        sawWork(res.work);
        had.work = res.work ?? work; /* After an error too, so that it is not asked over and over */
        had.error = res.ok ? "" : res.error;
        if (res.ok || res.status) had.data = res.ok ? res : undefined; /* Without an answer, the old one is better than nothing. */
        app.render();
      });
    }
    return had;
  }
  const LOADING = '<div class="loading" role="status"><span class="sr-only">Loading</span><i></i><i></i><i></i><i></i></div>';
  function withData(url, draw, how) {
    const { data, error } = load(url, how);
    if (data) return draw(data);
    return error ? `<div class="alert" role="alert"><p><b>This is not here to show.</b> ${esc(error)}</p>
      <button type="button" class="link" data-act="load-again" data-url="${esc(url)}">Try again</button></div>` : LOADING;
  }
  /* Changes something, and says what went wrong if it did. */
  async function send(method, path, data) {
    const res = await app.api(method, path, data);
    if (res.ok) sawWork(res.work);
    return res;
  }
  async function sendOrSay(method, path, data) {
    const res = await send(method, path, data);
    if (!res.ok) app.toast(res.error);
    app.render();
    return res;
  }

  /* What the server does between its daily jobs, it does when someone has the tracker open: emails that were approved and are
     due go out, and people hear of a meeting a few minutes before it starts. */
  const letGo = () => app.api("GET", "/api/send").then((res) => res.sent && app.look());
  setInterval(() => app?.me && !app.isGated() && !document.hidden && letGo(), 300e3);

  /* ---- Values ---- */
  const personOf = (id) => app.state.people.find((p) => p.id === id);
  const personName = (id) => personOf(id)?.name ?? "Someone who left";
   const chip = (f, value) => {
    const [, name, tone] = f.of.find(([key]) => key === value) ?? [value, value];
    return `<span class="chip ${tone ? `tone-${tone}` : ""}">${esc(name)}</span>`;
  };
  const refLink = (kind, id, name) =>
    (name === undefined ? '<span class="quiet-text">Hidden or deleted</span>' : K.canOpen(app.me, kind) ? `<a href="${hrefOf(kind, id)}">${esc(name)}</a>` : esc(name));
  /* Whether its day has passed while it is still open */
  const isLate = (k, f, row) => Boolean(k.final && k.dates === f.name && row[f.name] && !k.final.includes(row.status)
    && (f.type === "date" ? row[f.name] < K.today() : Date.parse(row[f.name]) < Date.now()));
  const linked = (text) => esc(text).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  function show(f, value, names = {}, k, row) {
    if (K.isEmpty(value)) return "";
    if (f.show) return f.show(value, row, names);
    switch (f.type) {
      case "choice": return chip(f, value);
      case "many": return value.map((key) => `<span class="chip">${esc(K.label(f.of, key))}</span>`).join(" ");
      case "person": return esc(personName(value));
      case "people": return esc(value.map(personName).join(", "));
      case "ref": return refLink(f.to, value, names[f.to]?.[value]);
      case "project": {
        const project = app.state.projects.find((p) => p.id === value);
        return project ? `<a href="#/p/${esc(encodeURIComponent(value))}">${esc(project.name)}</a>` : '<span class="quiet-text">Hidden or deleted</span>';
      }
      case "date": case "moment": {
        const words = esc((f.type === "date" ? dateText : whenText)(value));
        return k && isLate(k, f, row) ? `<span class="due late">${esc(f.late ?? "Overdue")}, ${words}</span>` : words;
      }
      case "money": return esc(K.peso(value));
      case "percent": return `${value}%`;
      case "number": return esc(value.toLocaleString());
      case "flag": return esc(value ? (f.yes ?? "Yes") : (f.no ?? "No"));
      case "link": return `<a href="${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(new URL(value).hostname)}</a>`;
      case "email": return `<a href="mailto:${esc(value)}">${esc(value)}</a>`;
      case "phone": return `<a href="tel:${esc(value.replace(/[^\d+]/g, ""))}">${esc(value)}</a>`;
      case "lines": return esc(value.join(", "));
      default: return esc(value);
    }
  }
  const NUMBERS = ["money", "number", "percent"];
  const EXTRA = { createdAt: { name: "createdAt", label: "Added", type: "moment" }, updatedAt: { name: "updatedAt", label: "Changed", type: "moment" } };
  const fieldOf = (k, name) => k.fields[name] ?? k.columnsMore?.[name] ?? EXTRA[name];

  /* ---- The pages of an area, one of which is open ---- */
  function subnav({ area, page }) {
    /* One that is reached from a button on another page shows up only while it is open. */
    const pages = pagesOf(area).filter((p) => !p.aside || p === page);
    if (pages.length < 2) return "";
    return `<nav class="sub" data-scroll="sub" aria-label="${esc(area.name)}">${pages.map((p) =>
      `<a href="#/${area.key}/${p.key}"${p.key === page?.key ? ' aria-current="page"' : ""}>${esc(p.name ?? title(K.KINDS[p.kind].many))}</a>`).join("")}</nav>`;
  }
  const title = (words) => words[0].toUpperCase() + words.slice(1);
  /* A button that does `act`, with what that needs to know */
  const button = (act, words, data = {}, css = "quiet") => `<button type="button" class="btn ${css}" data-act="${act}" ${Object.entries(data).map(([name, value]) => `data-${name}="${esc(value)}"`).join(" ")}>${esc(words)}</button>`;
  const head = (heading, about, actions = "") => `<header class="page-head"><div><h1>${esc(heading)}</h1>${about ? `<p class="about">${esc(about)}</p>` : ""}</div>
    <div class="actions">${actions}</div></header>`;
  function view(route) {
    const { page, id } = route;
    if (!page) return `<h1>${esc(route.area.name)}</h1><p class="blank">There is nothing here, or your position does not give you access to it. An admin can change that under Rights.</p>`;
    if (id && page.kind) return recordView(route);
    return `${id ? "" : subnav(route)}${page.view ? page.view(route) : listView(route)}`;
  }

  /* ---- Lists ---- */
  /* What the list asks the server: the filters in the address, and without a status, only what is still open. */
  function asked(k, query, { board } = {}) {
    const params = new URLSearchParams([...query].filter(([name, value]) => value && name !== "view"));
    if (k.final && !k.showFinal && !board && !params.has("status")) params.set("open", 1);
    if (params.get("status") === "any") params.delete("status");
    if (board) params.set("all", 1);
    return params;
  }
  function filterBox(k, f, query, names) {
    const value = query.get(f.name) ?? "";
    const pairs = {
      choice: () => (f.name === "status" && k.final && !k.showFinal ? [["", "Open"], ["any", "Any"], ...f.of] : [["", "Any"], ...f.of.map(([key, name]) => [key || "none", name])]),
      many: () => [["", "Any"], ...f.of],
      person: () => [["", "Anyone"], ["none", "No one"], [app.me.id, "Me"], ...app.state.people.filter((p) => p.active && p.id !== app.me.id).map((p) => [p.id, p.name])],
      project: () => [["", "Any"], ...app.state.projects.map((p) => [p.id, p.name])],
      flag: () => [["", "Any"], ["yes", "Yes"], ["no", "No"]],
      ref: () => [["", "Any"], ["none", "None"], ...Object.entries({ ...names[f.to], ...(value && value !== "none" && !names[f.to]?.[value] ? { [value]: "This one" } : {}) }).sort((a, b) => a[1].localeCompare(b[1]))],
    }[f.type === "people" ? "person" : f.type]();
    return `<label>${esc(f.label)} <select data-filter="${f.name}">${options(pairs, value)}</select></label>`;
  }
  /* Every name there is to filter by, not only those on this page */
  const filterNames = (k) => {
    const names = {};
    for (const f of (k.filters ?? []).map((name) => k.fields[name]).filter((x) => x.type === "ref")) {
      names[f.to] = Object.fromEntries((load(`/api/find?kinds=${f.to}&most=1`).data?.rows ?? []).map((r) => [r.id, r.name]));
    }
    return names;
  };
  function listView(route) {
    const { page, query } = route;
    const k = K.KINDS[page.kind];
    const board = k.board && (query.get("view") ?? (k.boardFirst ? "board" : "list")) === "board";
    const url = `/api/records/${k.key}?${asked(k, query, { board })}`;
    const { data } = load(url);
    const filtered = [...query.keys()].some((name) => !["view", "sort", "page"].includes(name));
    const filters = (k.filters ?? []).filter((name) => !(board && name === k.board));
    const names = filterNames(k);
    const buttons = `${D.more[k.key]?.tools?.(route) ?? ""}
      ${k.board ? `<div class="switch" role="group" aria-label="Show as">${[["board", "Board"], ["list", "List"]].map(([key, name]) => `<button type="button" data-act="show-as" data-id="${key}" aria-pressed="${(key === "board") === Boolean(board)}">${name}</button>`).join("")}</div>` : ""}
      ${data?.total ? `<button type="button" class="btn quiet" data-act="export-list" data-url="${esc(`/api/export/${k.key}?${asked(k, query, { board })}`)}">Download</button>` : ""}
      ${K.canAdd(app.me, k.key) ? `<button type="button" class="btn primary" data-act="new-record" data-kind="${k.key}">Add ${article(k.one)}</button>` : ""}`;
    return `${head(page.name ?? title(k.many), k.about, buttons)}${D.more[k.key]?.above?.(route) ?? ""}
      <div class="filters sieve"><label class="grow">Search <input type="search" data-filter="q" value="${esc(query.get("q") ?? "")}" placeholder="${esc(k.searchWords ?? "Type a word")}" /></label>
        ${filters.length ? `<div>${filters.map((name) => filterBox(k, k.fields[name], query, names)).join("")}</div>` : ""}</div>
      ${withData(url, (found) => {
        if (found.rows.length) return board ? boardHtml(k, found) : `${tableHtml(k, found, { sort: query.get("sort") ?? k.sort })}${pager(found)}`;
        return filtered ? '<p class="blank" role="status">Nothing matches. Change the search or the filters.</p>' : emptyHtml(k, found);
      })}`;
  }
  /* A big sheet above a list: a headline, how far along it is, and a few numbers. `part` is from 0 to 1. */
  const banner = ({ big, part, words, facts = [] }) => `<section class="hero blueprint banner"><div class="banner-top"><h2 class="big">${esc(big)}</h2>
      ${part === undefined ? "" : `<div class="dim" role="img" aria-label="${esc(words)}"><div class="dim-track"><i style="width:${Math.round(part * 100)}%"></i></div><span>${esc(words)}</span></div>`}</div>
    ${facts.length ? `<dl class="block">${facts.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : ""}</section>`;
  const article = (word) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
  function emptyHtml(k, { can }) {
    return `<div class="blank"><p>${esc(k.empty ?? `No ${k.many} yet.`)}</p>${can.add
      ? `<button type="button" class="btn primary" data-act="new-record" data-kind="${k.key}">Add ${article(k.one)}</button>` : ""}</div>`;
  }
  const rowName = (k, row) => row[k.title] || title(k.one);
  function tableHtml(k, { rows, names }, { sort, columns = k.columns, without } = {}) {
    const shown = columns.filter((name) => name !== without).map((name) => fieldOf(k, name));
    const by = (sort ?? "").replace("-", "");
    const th = (f) => (sort === undefined || k.columnsMore?.[f.name] || ["many", "people", "lines", "custom"].includes(f.type) ? `<th scope="col"${NUMBERS.includes(f.type) ? ' class="num"' : ""}>${esc(f.label)}</th>`
      : `<th scope="col"${NUMBERS.includes(f.type) ? ' class="num"' : ""}${by === f.name ? ` aria-sort="${sort.startsWith("-") ? "descending" : "ascending"}"` : ""}><button type="button" data-act="sort" data-id="${f.name}">${esc(f.label)}</button></th>`);
    const td = (f, row) => {
      if (f.name === k.title) return `<th scope="row"><a href="${hrefOf(k.key, row.id)}">${esc(rowName(k, row))}</a></th>`;
      const html = k.inline && f.name === "status" && row.can.change ? inlineStatus(k, f, row) : show(f, row[f.name], names, k, row);
      return `<td${NUMBERS.includes(f.type) ? ' class="num"' : ["person", "date", "moment"].includes(f.type) ? ' class="keep"' : ""}${html ? "" : ' data-none=""'} data-label="${esc(f.label)}">${html || (f.missing ? `<span class="quiet-text">${esc(f.missing)}</span>` : "")}</td>`;
    };
    return `<div class="sheet-box" tabindex="0" role="region" aria-label="${esc(title(k.many))}" data-scroll="${k.key}"><table class="list"><thead><tr>${shown.map(th).join("")}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${shown.map((f) => td(f, row)).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  /* A chip that is a menu, to change it right in the list */
  const inlineStatus = (k, f, row) => `<select class="chip tone-${f.of.find(([key]) => key === row.status)[2] ?? ""}" data-bring="${row.id}" data-kind="${k.key}" aria-label="${esc(`${f.label} of ${rowName(k, row)}`)}">${options(f.of, row.status)}</select>`;
  function pager({ rows, total, page, size }) {
    const from = (page - 1) * size;
    return `<div class="pager"><p role="status">${total <= size ? plural(total, "row") : `${(from + 1).toLocaleString()} to ${(from + rows.length).toLocaleString()} of ${total.toLocaleString()}`}</p>
      ${total > size ? `<button type="button" class="btn quiet" data-act="turn" data-id="${page - 1}"${page > 1 ? "" : " disabled"}>Previous</button>
        <button type="button" class="btn quiet" data-act="turn" data-id="${page + 1}"${from + rows.length < total ? "" : " disabled"}>Next</button>` : ""}</div>`;
  }

  /* ---- Boards: one column for each status. Cards are dragged, or moved with the menu on each. ---- */
  /* To where a person may bring it, as [status, the step that does it]. A field without steps can go anywhere. */
  function waysOf(k, row) {
    const f = k.fields[k.board ?? "status"];
    const steps = row.can.actions.filter((name) => k.actions[name].to && k.actions[name].to !== row.status).map((name) => [k.actions[name].to, name]);
    if (f.flow || f.locked?.includes(row[f.name])) return steps;
    return [...(row.can.change ? f.of.map(([key]) => [key]).filter(([key]) => key !== row[f.name] && !f.locked?.includes(key)) : []), ...steps];
  }
  function boardHtml(k, { rows, names, total }) {
    const f = k.fields[k.board];
    const sums = k.boardSum && fieldOf(k, k.boardSum);
    return `${total > rows.length ? `<p class="hint after">Only the first ${rows.length} of ${total.toLocaleString()} are on the board. Use the filters to see the others.</p>` : ""}
      <div class="board wide" data-scroll="${k.key}" style="--n:${f.of.length}">${f.of.map(([key, name]) => {
        const here = rows.filter((row) => row[k.board] === key);
        const sum = sums && here.reduce((all, row) => all + (row[sums.name] ?? 0), 0);
        return `<section class="column" data-stage="${key}" data-kind="${k.key}" aria-label="${esc(name)}"><h2>${esc(name)} <small>${here.length}</small></h2>
          ${sum ? `<p class="column-sum">${esc(K.peso(sum))}</p>` : ""}<ul>${here.map((row) => cardHtml(k, row, names)).join("")}</ul></section>`;
      }).join("")}</div>`;
  }
  function cardHtml(k, row, names) {
    const ways = waysOf(k, row);
    const f = k.fields[k.board];
    const facts = (k.card ?? k.columns).filter((name) => ![k.title, k.board].includes(name)).map((name) => show(fieldOf(k, name), row[name], names, k, row)).filter(Boolean);
    return `<li class="task" data-card="${row.id}"${ways.length ? ' draggable="true"' : ""}><a class="task-title" href="${hrefOf(k.key, row.id)}" draggable="false">${esc(rowName(k, row))}</a>
      <div class="task-meta">${facts.map((html) => `<span class="owner">${html}</span>`).join("")}</div>
      ${ways.length ? `<select data-bring="${row.id}" data-kind="${k.key}" aria-label="Move ${esc(rowName(k, row))}">${options([["", K.label(f.of, row[k.board])], ...ways.map(([to]) => [to, K.label(f.of, to)])], "")}</select>` : ""}</li>`;
  }
  /* Brings a record to another status: through the step that leads there, or just so */
  async function bring(kind, id, to) {
    const k = K.KINDS[kind];
    const row = rowInSight(kind, id);
    const way = row && waysOf(k, row).find(([status]) => status === to);
    if (!way) return app.render();
    if (way[1]) return D.step(kind, row, way[1]);
    const f = k.fields[k.board ?? "status"];
    const was = row[f.name];
    const res = await sendOrSay("PATCH", `/api/records/${kind}/${id}`, { version: row.version, [f.name]: to });
    if (res.ok) {
      app.toast(`${rowName(k, row)}: ${K.label(f.of, to)}.`, () => sendOrSay("PATCH", `/api/records/${kind}/${id}`, { version: row.version + 1, [f.name]: was }));
    }
  }
  /* A row that the page shows now, from whichever answer it is in */
  function inSight(kind, id) {
    for (const { data } of [...known.values()].reverse()) {
      if (data?.row && data.kind === kind && data.row.id === id) return data;
      for (const list of [data, ...Object.values(data?.parts ?? {})].filter((l) => l?.kind === kind && l.rows)) {
        const row = list.rows.find((r) => r.id === id);
        if (row) return { row, names: list.names };
      }
    }
    return undefined;
  }
  const rowInSight = (kind, id) => inSight(kind, id)?.row;
  const namesInSight = (kind, id) => inSight(kind, id)?.names ?? {};

  /* ---- One record: a sheet with its facts in the title block, then what belongs to it ---- */
  function stagesHtml(k, row) {
    const f = k.fields.status;
    const line = k.stages ?? [];
    const at = line.indexOf(row.status);
    if (at < 0) return "";
    const ways = new Map(waysOf(k, row));
    return `<div class="stage-line${line.length > 9 ? " long" : ""}" style="--n:${line.length}" role="group" aria-label="${esc(f.label)}: ${esc(K.label(f.of, row.status))}, ${at + 1} of ${line.length}">
      ${line.map((key, i) => `<button type="button" class="${i < at ? "past" : i === at ? "now" : ""}" ${ways.has(key) ? `data-act="bring" data-kind="${k.key}" data-id="${row.id}" data-to="${key}"` : "disabled"}><span>${esc(K.label(f.of, key))}</span></button>`).join("")}</div>`;
  }
  function recordView(route) {
    const { page, id } = route;
    const k = K.KINDS[page.kind];
    return withData(`/api/records/${k.key}/${id}`, (data) => {
      const { row, names } = data;
      const more = D.more[k.key] ?? {};
      const facts = [...(k.facts ?? []), ...(k.factsMore ?? [])].map((name) => fieldOf(k, name)).filter((f) => f.name !== k.title && !f.hide && (!f.when || f.when(row)) && !(f.name === "status" && k.stages?.includes(row.status)))
        .map((f) => [f, show(f, row[f.name], names, k, row)]).filter(([f, html]) => html || f.missing);
      const parent = Object.values(k.fields).find((f) => f.parent && row[f.name]);
      const texts = (k.tabs ?? []).flatMap(([, list]) => list).filter((name) => ![k.facts, k.factsMore].some((list) => list?.includes(name))).map((name) => k.fields[name]).filter((f) => !K.isEmpty(row[f.name]) && !f.hide && !more.without?.(data).includes(f.name));
      const prose = texts.filter((f) => ["long", "lines", "custom"].includes(f.type));
      const small = texts.filter((f) => !prose.includes(f) && (row[f.name] !== false || f.no));
      /* With `tabbed`, what belongs to it is behind tabs, with room for the tables. */
      const parts = (k.parts ?? []).filter(([part]) => data.parts[part] && !k.partsElsewhere?.includes(part));
      const open = k.tabbed && parts.find(([part]) => part === route.query.get("part"));
      const nameOf = ([part, , , name]) => name ?? title(K.KINDS[part].many);
      const tab = (part, name, total) => `<a href="${hrefOf(k.key, id, part && `part=${part}`)}"${part === (open ? open[0] : "") ? ' aria-current="page"' : ""}>${esc(name)}${total ? ` <small>${total}</small>` : ""}</a>`;
      const tabs = k.tabbed && parts.length ? `<nav class="sub" data-scroll="parts" aria-label="Parts of this ${esc(k.one)}">${tab("", "About")}${parts.map((p) => tab(p[0], nameOf(p), data.parts[p[0]].total)).join("")}</nav>` : "";
      const main = `${more.top?.(data) ?? ""}${data.gate ? gateHtml(data.gate) : ""}
        ${prose.map((f) => `<section class="words"><h2>${esc(f.label)}</h2>${f.type === "lines" ? `<ul>${row[f.name].map((line) => `<li>${linked(line)}</li>`).join("")}</ul>` : f.show ? f.show(row[f.name], row, names) : `<p>${linked(row[f.name])}</p>`}</section>`).join("")}
        ${small.length ? `<dl class="small-facts">${small.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${show(f, row[f.name], names, k, row)}</dd></div>`).join("")}</dl>` : ""}
        ${more.sections?.(data) ?? ""}
        ${k.tabbed ? "" : parts.map(([part, by, , name]) => partHtml(part, by, data, name)).join("")}
        ${k.tasks ? tasksHtml(k, data) : ""}`;
      return `<nav class="crumbs" aria-label="Where this is"><a href="${hrefOf(k.key)}">${esc(D.areas.get(areaOf(k.key))?.pages.find((p) => p.kind === k.key)?.name ?? title(k.many))}</a>
          ${parent ? show(parent, row[parent.name], names) : ""}</nav>
        <article class="record"><header class="plan blueprint"><h1>${esc(rowName(k, row))}</h1>${stagesHtml(k, row)}
          ${facts.length ? `<dl class="specs facts-block">${facts.map(([f, html]) => `<div${f.type === "many" ? ' class="wide"' : ""}><dt>${esc(f.label)}</dt><dd>${html || `<span class="none">${esc(f.missing)}</span>`}</dd></div>`).join("")}</dl>` : ""}
          <div class="actions">${row.can.change && !more.ownForm ? `<button type="button" class="btn sheet" data-act="edit-record" data-kind="${k.key}" data-id="${row.id}">Edit</button>` : ""}
            ${row.can.actions.filter((name) => !k.actions[name].hide).map((name) => `<button type="button" class="btn ${k.actions[name].main ? "sheet" : "outline"}" data-act="step" data-kind="${k.key}" data-id="${row.id}" data-step="${name}">${esc(k.actions[name].label)}</button>`).join("")}
            ${more.buttons?.(data) ?? ""}</div></header>
          ${row.can.actions.some((name) => k.actions[name].level === 3) || !K.waitsIn(k.key).includes(row.status) ? "" : `<p class="alert soft">This waits for ${k.led ? `the head of the department, or for someone who can approve all ${esc(k.many)}` : `approval by someone who can approve in ${esc(k.area === "company" ? "what is for the whole company" : K.label(K.AREAS, k.area).toLowerCase())}`}.</p>`}
          ${tabs}${open ? `<div class="one-column">${partHtml(open[0], open[1], data, open[3])}</div>` : `<div class="record-body"><div>${main}</div>
          <aside>${more.side?.(data) ?? ""}${filesHtml(k, data)}${remarksHtml(k, data)}${historyHtml(k, data)}</aside></div>`}</article>`;
    }, { tasks: D.more[k.key]?.followsTasks });
  }
  /* What has to be there before it can go on: { name, checks: [[words, whether it is there]] }. What is missing comes first. */
  const gateHtml = ({ name, checks }) => `<section class="gate"><h2>${esc(name)} <small>${checks.filter(([, ok]) => ok).length} of ${checks.length}</small></h2>
    <ul>${[...checks].sort((a, b) => a[1] - b[1]).map(([words, ok]) => `<li class="${ok ? "ok" : ""}">${esc(words)}<span class="sr-only">, ${ok ? "done" : "not yet"}</span></li>`).join("")}</ul></section>`;
  function partHtml(part, by, data, heading) {
    const k = K.KINDS[part];
    const found = data.parts[part];
    const preset = JSON.stringify({ [by]: data.row.id });
    const name = K.KINDS[data.kind].title;
    return `<section class="part"><div class="head"><h2>${esc(heading ?? title(k.many))} ${found.total ? `<small>${found.total}</small>` : ""}</h2>
      <div class="actions">${D.more[part]?.partTools?.(data) ?? ""}${found.can.add ? `<button type="button" class="btn quiet" data-act="new-record" data-kind="${part}" data-preset="${esc(preset)}" data-names="${esc(JSON.stringify({ [data.kind]: { [data.row.id]: data.row[name] } }))}">Add ${article(k.one)}</button>` : ""}</div></div>
      ${found.rows.length ? (D.more[part]?.list?.(found, data) ?? tableHtml(k, found, { columns: k.partColumns ?? k.columns, without: by })) : `<p class="blank thin">${esc(heading ? "Nothing yet." : (k.partEmpty ?? `No ${k.many} yet.`))}</p>`}</section>`;
  }
  /* ---- A month, with what the server says is on its days. The month is in the address. ---- */
  function monthView({ query }, { name, about, url, on, add, none, key, above = "", buttons = "" }) {
    const month = /^\d{4}-\d{2}$/.test(query.get("month") ?? "") ? query.get("month") : K.today().slice(0, 7);
    const days = S.monthDays(month);
    const turn = (n, words) => `<button type="button" class="btn quiet" data-act="turn-month" data-id="${n ? window.Period.step("month", `${month}-01`, n).slice(0, 7) : ""}">${words}</button>`;
    return `${head(name, about, `${buttons}${turn(-1, "Previous")}${turn(0, "This month")}${turn(1, "Next")}`)}
      ${above}<div class="month-head"><h2 aria-live="polite">${esc(monthName(month))}</h2>${key ? `<ul class="legend">${key.map(([words, tone]) => `<li><i class="tone-${tone ?? "plain"}"></i>${esc(words)}</li>`).join("")}</ul>` : ""}</div>
      ${withData(url(days[0], days.at(-1)), (data) => monthHtml(month, { now: K.today(), on: on(data), add, none }))}`;
  }

  /* ---- The tasks that belong to the records of an area, by who does them ---- */
  function tasksView(area, about, name = "Tasks") {
    const kinds = Object.keys(K.KINDS).filter((kind) => areaOf(kind) === area);
    const tasks = app.state.tasks.filter((t) => t.status !== "done" && kinds.includes(t.source?.split(":")[0]));
    const people = [...groupBy(tasks, (t) => t.owner)].sort(([a], [b]) => (a === "") - (b === "") || a.localeCompare(b));
    return `${head(name, about)}${people.length ? people.map(([name, own]) => `<section class="part"><div class="head"><h2>${esc(name || "No one yet")} <small>${own.length}</small></h2></div>
      <ul class="rows">${own.sort((a, b) => (a.due || "9").localeCompare(b.due || "9")).map(app.taskRow).join("")}</ul></section>`).join("") : '<p class="blank">Nothing is open. Add tasks on the page of what they are for.</p>'}`;
  }

  /* What has to be done about it is a task on a project's board, so that people have one list of their work. */
  function tasksHtml(k, { row, earlier }) {
    const source = `${k.key}:${row.id}`;
    const tasks = app.state.tasks.filter((t) => t.source === source);
    /* What is still open from the ones before it, like the last weekly meetings */
    const left = earlier ? app.state.tasks.filter((t) => t.status !== "done" && earlier.some((id) => t.source === `${k.key}:${id}`)) : [];
    return `${left.length ? `<section class="part"><div class="head"><h2>Still open from before <small>${left.length}</small></h2></div><ul class="rows">${left.map(app.taskRow).join("")}</ul></section>` : ""}
      <section class="part"><div class="head"><h2>${esc(k.tasksName ?? "Tasks")} ${tasks.length ? `<small>${tasks.length}</small>` : ""}</h2>
      ${app.state.projects.length ? `<button type="button" class="btn quiet" data-act="new-task" data-status="todo" data-source="${source}">Add a task</button>` : ""}</div>
      ${tasks.length ? `<ul class="rows">${tasks.map(app.taskRow).join("")}</ul>` : `<p class="blank thin">${esc(app.state.projects.length ? "Nothing to do for this yet." : "Tasks belong to a project. Add a project first.")}</p>`}</section>`;
  }
  const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
  function filesHtml(k, { row, files }) {
    if (k.files === false) return "";
    const can = row.can.change || k.anyoneFiles;
    if (!files.length && !can) return "";
    return `<section><div class="head"><h2>${esc(k.filesName ?? "Files")}</h2>${can ? `<button type="button" class="btn quiet" data-act="add-record-files" data-kind="${k.key}" data-id="${row.id}">Add files</button>` : ""}</div>
      ${files.length ? `<ul class="files">${files.map((f) => `<li>${PICTURE.test(f.name) ? `<a href="/api/files/${f.id}" target="_blank" rel="noopener"><img src="/api/files/${f.id}" alt="" loading="lazy" /></a>` : ""}
        <div><a href="/api/files/${f.id}" ${PICTURE.test(f.name) ? 'target="_blank" rel="noopener"' : "download"}>${esc(f.name)}</a><p>${sizeText(f.size)}${f.by ? `, ${esc(f.by)}` : k.shares ? ", from the client" : ""}${f.shared ? ", shared with the client" : ""}</p></div>
        ${D.more[k.key]?.fileTools?.(f, row) ?? ""}${can && (f.mine || app.isAdmin()) ? `<button type="button" data-act="remove-record-file" data-id="${f.id}" aria-label="Remove ${esc(f.name)}">Remove</button>` : ""}</li>`).join("")}</ul>` : `<p class="quiet-text">${esc(k.filesEmpty ?? "None yet. Up to 10 MB each.")}</p>`}</section>`;
  }
  const activeNames = () => app.state.people.filter((p) => p.active).map((p) => p.name);
  function remarksHtml(k, { row, remarks }) {
    const key = `${k.key} ${row.id}`;
    return `<section><h2>Comments</h2>
      <form class="remark" data-kind="${k.key}" data-id="${row.id}"><textarea data-keep="remark ${key}" rows="2" maxlength="4000" aria-label="Add a comment. Type @ to notify someone" placeholder="Add a comment. Type @ to notify someone." role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="remark-names"></textarea>
        <ul id="remark-names" class="names" role="listbox" aria-label="People to notify" hidden></ul>
        <div class="actions">${k.shares ? `<label class="check"><input type="checkbox" name="shared" /> ${esc(k.shares)}</label>` : ""}<button type="submit" class="btn quiet">Send</button></div></form>
      <ol class="remarks">${[...remarks].reverse().map((r) => `<li${r.shared ? ' class="shared"' : ""}><p>${commentHtml(r.body, activeNames())}</p><div><span><b>${esc(r.by)}</b>, <time datetime="${esc(r.at)}">${esc(whenText(r.at))}</time>${r.shared ? ", with the client" : ""}</span>
        ${r.mine || app.isAdmin() ? `<button type="button" data-act="remove-remark" data-id="${r.id}">Remove</button>` : ""}</div></li>`).join("")}</ol></section>`;
  }

  /* ---- What changed, in words ---- */
  /* For what the log has that is not a kind of record */
  const OTHERS = {
    users: { one: "account", fields: { name: "Name", email: "Email", role: "Role", active: "Can sign in", password: "Password", must_change: "Has to choose a password" } },
    projects: { one: "project", fields: { name: "Name", client: "Client", about: "What it is", phase: "Phase", due: "Due date", people: "Who can see it" } },
    tasks: { one: "task", fields: {} }, holds: { one: "position", fields: {} }, positions: { one: "position", fields: { name: "Name", place: "Order", department_id: "Department" } },
    rights: { one: "right", fields: { level: "Level" } }, settings: { one: "setting", fields: { value: "Value" } }, backups: { one: "backup", fields: {} },
  };
  const camel = (name) => name.replace(/_([a-z])/g, (all, c) => c.toUpperCase());
  function changeText(kind, column, value, names = {}) {
    const f = K.KINDS[kind]?.fields[camel(column)];
    if (K.isEmpty(value)) return "nothing";
    if (!f) return typeof value === "object" ? JSON.stringify(value) : String(value);
    /* The log keeps only the start of a long list, as text, so it cannot be read as one. */
    if (typeof value === "string" && ["people", "many", "lines", "custom"].includes(f.type)) return f.type === "custom" ? "a new version" : "a long list";
    if (f.type === "person") return personName(value);
    if (f.type === "people") return listed(value.map(personName));
    if (f.type === "choice") return K.label(f.of, value);
    if (f.type === "many") return listed(value.map((v) => K.label(f.of, v)));
    if (f.type === "money") return K.peso(value);
    if (f.type === "date") return dateText(value);
    if (f.type === "moment") return whenText(value);
    if (f.type === "flag") return value ? "yes" : "no";
    if (f.type === "ref") return names[f.to]?.[value] ?? `${K.KINDS[f.to].one} ${value}`;
    if (f.type === "project") return app.state.projects.find((p) => p.id === value)?.name ?? "a project";
    if (f.type === "lines") return value.join(", ");
    return f.words ? f.words(value) : typeof value === "object" ? "a new version" : String(value);
  }
  const labelOf = (kind, column) => K.KINDS[kind]?.fields[camel(column)]?.label ?? OTHERS[kind]?.fields[column] ?? title(column.replaceAll("_", " "));
  const HIDDEN = ["user_id", "position", "area", "key", "record_id"];
  function changesHtml({ kind, what, changes, note }, names) {
    const lines = Object.entries(changes).filter(([name]) => !HIDDEN.includes(name)).map(([name, [was, now]]) => (what === "changed"
      ? `<b>${esc(labelOf(kind, name))}</b> from ${esc(changeText(kind, name, was, names))} to ${esc(changeText(kind, name, now, names))}` : `<b>${esc(labelOf(kind, name))}</b> ${esc(changeText(kind, name, now ?? was, names))}`));
    return `${note ? `<p>${esc(note)}</p>` : ""}${lines.length ? `<ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul>` : ""}`;
  }
  function historyHtml(k, { history, approvals, names }) {
    return `${approvals.length ? `<section><h2>Approvals</h2><ol class="remarks">${approvals.map((a) => `<li><p><b>${esc(a.step)}</b>${a.note ? `: ${esc(a.note)}` : ""}</p><div><span><b>${esc(a.by)}</b>, ${esc(whenText(a.at))}${a.void ? ". It changed after this, so it does not count any more" : ""}</span></div></li>`).join("")}</ol></section>` : ""}
      <details class="history" data-fold="history"><summary>History</summary><ol>${history.map((h) => `<li><p><b>${esc(h.by || "The tracker")}</b> ${esc(h.what)}, <time datetime="${esc(h.at)}">${esc(whenText(h.at))}</time></p>${changesHtml({ ...h, kind: k.key }, names)}</li>`).join("")}</ol></details>`;
  }

  /* What the company set, once it is known */
  const setting = (key) => load("/api/settings").data?.values[key] ?? K.SETTINGS[key].start ?? null;

  /* ---- What waits for this person, on the overview ---- */
  function waitingHtml() {
    const { data } = load("/api/waiting");
    if (!data?.rows.length) return "";
    return `<section><div class="head"><h2>Waiting for your approval <small>${data.rows.length}</small></h2></div><ul class="rows waiting">${data.rows.map((r) => {
      const k = K.KINDS[r.kind];
      return `<li><a href="${hrefOf(r.kind, r.id)}"><span><b>${esc(r.name || title(k.one))}</b> ${esc(k.one)}${r.by ? ` by ${esc(r.by)}` : ""}</span>${chip(k.fields.status, r.status)}<time datetime="${esc(r.since)}">${esc(whenText(r.since))}</time></a></li>`;
    }).join("")}</ul></section>`;
  }

  /* ---- What people do on these pages ---- */
  const ofButton = (el) => [el.dataset.kind, Number(el.dataset.id)];
  Object.assign(D.actions, {
    "load-again": (el) => {
      known.delete(el.dataset.url);
      app.render();
    },
    sort: (el) => {
      const { page, query } = routeOf(location.hash);
      const now = query.get("sort") ?? K.KINDS[page.kind].sort;
      adjust({ sort: now === el.dataset.id ? `-${el.dataset.id}` : el.dataset.id });
    },
    turn: (el) => {
      adjust({ page: el.dataset.id });
      scrollTo(0, 0);
    },
    "show-as": (el) => adjust({ view: el.dataset.id }),
    "turn-month": (el) => adjust({ month: el.dataset.id }),
    /* Another day, week or month for the numbers on the page; or the same one, by something else */
    period: (el) => adjust(el.dataset.by ? { by: el.dataset.by } : { at: el.dataset.at }),
    "export-list": async (el) => {
      el.disabled = true;
      const res = await app.api("GET", el.dataset.url);
      el.disabled = false;
      if (!res.ok) return app.toast(res.error);
      window.UI.download(window.UI.csv(res.lines), res.name, "text/csv");
    },
    bring: (el) => bring(...ofButton(el), el.dataset.to),
    step: (el) => {
      const [kind, id] = ofButton(el);
      const row = rowInSight(kind, id);
      if (row) D.step(kind, row, el.dataset.step);
    },
    "new-record": (el) => D.openForm(el.dataset.kind, undefined, { preset: JSON.parse(el.dataset.preset ?? "{}"), names: JSON.parse(el.dataset.names ?? "{}") }),
    "edit-record": (el) => {
      const [kind, id] = ofButton(el);
      const { data } = [...known.values()].reverse().find((k) => k.data?.kind === kind && k.data.row?.id === id) ?? {};
      if (data) D.openForm(kind, data.row, { names: data.names });
    },
    "add-record-files": (el) => {
      const box = document.createElement("input");
      Object.assign(box, { type: "file", multiple: true });
      box.addEventListener("change", async () => {
        for (const file of box.files) {
          app.toast(`Adding ${file.name}.`);
          const res = await app.sendFile(`/api/records/${el.dataset.kind}/${el.dataset.id}`, file);
          if (!res.ok) return app.toast(`"${file.name}" was not added. ${res.error}`);
          sawWork(res.work);
        }
        app.toast(`${plural(box.files.length, "file")} added.`);
        app.render();
      });
      box.click();
    },
    "remove-record-file": (el) => sendOrSay("DELETE", `/api/files/${el.dataset.id}`),
    "remove-remark": (el) => sendOrSay("DELETE", `/api/remarks/${el.dataset.id}`),
  });

  let searching;
  /* app.js hands over what happens inside its <main>, and gets back whether it was for a page of these. */
  function onInput({ target }) {
    if (target.dataset.filter !== "q") return;
    clearTimeout(searching);
    searching = setTimeout(() => adjust({ q: target.value.trim() }), 250);
  }
  function onChange({ target }) {
    if (target.dataset.filter && target.dataset.filter !== "q") adjust({ [target.dataset.filter]: target.value });
    else if (target.dataset.bring && target.value) bring(target.dataset.kind, Number(target.dataset.bring), target.value);
  }
  async function onSubmit(event) {
    const form = event.target.closest(".remark");
    if (!form) return false;
    event.preventDefault();
    const box = $("textarea", form);
    const button = $("[type=submit]", form);
    if (!box.value.trim() || button.disabled) return true;
    button.disabled = true;
    const res = await send("POST", `/api/records/${form.dataset.kind}/${form.dataset.id}/remarks`, { body: box.value, shared: form.elements.shared?.checked });
    button.disabled = false;
    if (!res.ok) app.toast(res.error);
    else {
      /* The page may have been drawn again in the meantime. */
      for (const el of document.querySelectorAll(`[data-keep="${CSS.escape(box.dataset.keep)}"]`)) el.value = "";
      box.value = "";
      if (res.missed?.length) app.toast(`${listed(res.missed)} cannot see this, so they were not told.`);
    }
    app.render();
    return true;
  }
  /* After the page was drawn */
  function drawn(main) {
    const box = $(".remark textarea", main);
    if (box) window.UI.mentions(box, $("#remark-names", main), () => activeNames().filter((name) => name !== app.me.name));
  }

  /* On a phone, the open tab of a row of tabs can be past the edge. */
  function showCurrent(main) {
    for (const row of main.querySelectorAll(".sub")) {
      const [here, box] = [$("[aria-current]", row)?.getBoundingClientRect(), row.getBoundingClientRect()];
      if (here && (here.left < box.left || here.right > box.right)) row.scrollLeft += here.left - box.left - 40;
    }
  }

  D.overview.push(waitingHtml);
  Object.assign(D, {
    overviewHtml: () => D.overview.map((part) => part()).join(""),
    start: (own) => {
      app = D.app = own;
      /* A day some days from now, as many as a setting says */
      app.inDays = (key) => S.addDays(K.today(), setting(key));
    },
    /* The groups in the menu, with a link for each area that has something for this person */
    menu: () => {
      const groups = new Map(GROUPS.map((name) => [name, []]));
      for (const area of D.areas.values()) if (area.group && pagesOf(area).length) groups.get(area.group).push(area);
      return new Map([...groups].filter(([, areas]) => areas.length));
    },
    top: () => [...D.areas.values()].filter((area) => !area.group && pagesOf(area).length),
    routeOf, view, areaOf, button, listView, adjust, load, withData, send, sendOrSay, sawWork, hrefOf, show, chip, refLink, personName, title, article, head, banner, gateHtml, monthView, tasksView, tableHtml, pager, partHtml, changesHtml, labelOf, OTHERS, today: K.today,
    letGo, setting, bring, rowInSight, namesInSight, onInput, onChange, onSubmit, drawn, showCurrent, isLate, linked, rowName, fieldOf,
  });
})();

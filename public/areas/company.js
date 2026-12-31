/* The team: who is in it, what each person answers for, who may do what, and the log of every change. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const { $, esc, plural, options, dateText, whenText } = window.UI;
  const positionName = (key) => D.app.state.positions.find((p) => p.key === key)?.name ?? key;
  const isLate = (row) => row.due && row.due < D.today();
  const myTasks = (person) => D.app.state.tasks.filter((t) => t.status !== "done" && t.owner.toLowerCase() === person.name.toLowerCase());
  const lateTask = (t) => t.due && t.due < D.today();

  /* ---- Everyone, by department ---- */
  function teamView(route) {
    if (route.id) return personView(route.id);
    return `${D.head("Team", "Who is here, what they do, and how much has their name on it.")}${D.withData("/api/organization", ({ positions }) =>
      D.withData("/api/records/departments?all=1&sort=id", ({ rows: departments }) => D.withData(`/api/accountability?today=${D.today()}`, ({ rows }) => {
        const people = D.app.state.people.filter((p) => p.active);
        const placed = departments.map((d) => ({ ...d, keys: positions.filter((p) => p.departmentId === d.id).map((p) => p.key) }))
          .map((d) => ({ ...d, people: people.filter((p) => p.id === d.headId || p.positions.some((key) => d.keys.includes(key))) }));
        const others = people.filter((p) => !placed.some((d) => d.people.includes(p)));
        const line = (p, keys) => {
          const tasks = myTasks(p);
          const mine = rows.filter((r) => r.person === p.id);
          const sum = (name) => mine.reduce((n, r) => n + r[name], 0);
          const late = sum("late") + tasks.filter(lateTask).length;
          return `<li><a href="#/company/team/${p.id}"><b>${esc(p.name)}</b><span>${esc(p.positions.filter((key) => !keys || keys.includes(key)).map(positionName).join(", ") || "No position yet")}</span>
            <small>${sum("open") + tasks.length} open${late ? `, <b class="due late">${late} late</b>` : ""}</small></a></li>`;
        };
        const box = (name, about, head, list) => `<section class="team-box"><h2>${esc(name)}</h2>${about ? `<p>${esc(about)}</p>` : ""}
          ${head ? `<p class="lead">Led by <b>${esc(D.personName(head))}</b></p>` : ""}${list || '<p class="quiet-text">No one here yet.</p>'}</section>`;
        return `<div class="team">${placed.map((d) => box(d.name, d.about, d.headId, d.people.length && `<ul>${d.people.map((p) => line(p, d.keys)).join("")}</ul>`)).join("")}
          ${others.length ? box("No department", "", null, `<ul>${others.map((p) => line(p)).join("")}</ul>`) : ""}</div>`;
      })))}`;
  }

  /* ---- Everything that one person answers for ---- */
  function personView(id) {
    const person = D.app.state.people.find((p) => p.id === id);
    if (!person) return '<h1>Not found</h1><p class="blank">There is no one with this number. <a href="#/company/team">Go to the team</a></p>';
    return D.withData(`/api/accountability?person=${id}`, ({ rows }) => {
      const tasks = myTasks(person);
      const own = rows.filter((r) => !r.backup);
      const late = own.filter((r) => isLate(r) && r.kind !== "duties").length + tasks.filter(lateTask).length;
      const facts = [["Positions", person.positions.map(positionName).join(", ") || "None yet"], ["Open now", own.filter((r) => r.kind !== "duties").length + tasks.length], ["Late", late],
        ["Answers for", plural(own.filter((r) => r.kind === "duties").length, "responsibility", "responsibilities")]];
      const list = (found) => `<ul class="rows waiting">${found.map((r) => `<li><a href="${D.hrefOf(r.kind, r.id)}"><span><b>${esc(r.name || D.title(K.KINDS[r.kind].one))}</b></span>
        ${r.status ? D.chip(K.KINDS[r.kind].fields.status, r.status) : "<i></i>"}<span class="due${isLate(r) ? " late" : ""}">${r.due ? esc(dateText(r.due)) : ""}</span></a></li>`).join("")}</ul>`;
      const kinds = [...new Set(own.map((r) => r.kind))].sort((a, b) => (b === "duties") - (a === "duties"));
      const backup = rows.filter((r) => r.backup);
      return `<nav class="crumbs" aria-label="Where this is"><a href="#/company/team">Team</a></nav><article class="record">
        <header class="plan blueprint"><h1>${esc(person.name)}</h1><dl class="specs facts-block">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl></header>
        <div class="one-column">${kinds.map((kind) => `<section class="part"><div class="head"><h2>${esc(D.title(K.KINDS[kind].many))}</h2></div>${list(own.filter((r) => r.kind === kind))}</section>`).join("")}
          ${tasks.length ? `<section class="part"><div class="head"><h2>Tasks</h2></div><ul class="rows">${tasks.map(D.app.taskRow).join("")}</ul></section>` : ""}
          ${backup.length ? `<section class="part"><div class="head"><h2>Steps in for others</h2></div>${list(backup)}</section>` : ""}
          ${rows.length + tasks.length ? "" : '<p class="blank">Nothing has their name on it yet.</p>'}</div></article>`;
    });
  }

  /* ---- Who may do what ---- */
  function rightsView() {
    const admin = D.app.isAdmin();
    return `${D.head("Rights", "What each position can do in each area. Someone with several positions can do what any of them can. Admins see and change everything, but approving takes a position, for them too.",
      admin ? '<button type="button" class="btn primary" data-act="new-position">Add a position</button>' : "")}
      ${D.withData("/api/organization", ({ positions, rights }) => {
        const level = (position, area) => rights.find((r) => r.position === position && r.area === area)?.level ?? 0;
        const cell = (p, [area, name]) => {
          const now = level(p.key, area);
          const words = K.LEVELS[now];
          return `<td class="level-${now}">${admin ? `<select data-right="${p.key} ${area}" data-id="right-${p.key}-${area}" aria-label="${esc(`${p.name}, ${name}`)}">${options((p.key === "everyone" ? K.LEVELS.slice(0, 2) : K.LEVELS).map((l, i) => [i, l]), now)}</select>` : esc(words)}</td>`;
        };
        return `<div class="sheet-box" tabindex="0" role="region" aria-label="Rights" data-scroll="rights"><table class="list rights"><thead><tr><th scope="col">Area</th>${positions.map((p) => `<th scope="col">${admin && p.key !== "everyone"
          ? `<button type="button" data-act="edit-position" data-id="${esc(p.key)}">${esc(p.name)}</button>` : esc(p.name)}</th>`).join("")}</tr></thead>
          <tbody>${K.AREAS.map((area) => `<tr><th scope="row">${esc(area[1])}<small>${esc(area[2])}</small></th>${positions.map((p) => cell(p, area)).join("")}</tr>`).join("")}</tbody></table></div>`;
      })}`;
  }
  const change = async (method, path, data) => {
    const res = await D.app.api(method, path, data);
    if (res.ok) D.app.take(res);
    return res;
  };
  document.addEventListener("change", async ({ target }) => {
    if (!target.dataset.right) return;
    const [position, area] = target.dataset.right.split(" ");
    const res = await change("POST", "/api/rights", { position, area, level: Number(target.value) });
    D.app.toast(res.ok ? `${positionName(position)}, ${K.label(K.AREAS, area)}: ${K.LEVELS[target.value].toLowerCase()}.` : res.error);
    if (!res.ok) D.app.render();
  });
  const positionForm = $("#position-form");
  function openPosition(key) {
    const { positions } = D.load("/api/organization").data;
    const p = positions.find((x) => x.key === key);
    const departments = D.load("/api/records/departments?all=1&sort=id").data?.rows ?? [];
    positionForm.dataset.key = key ?? "";
    $("h2", positionForm).textContent = p ? "Edit position" : "Add a position";
    positionForm.elements.name.value = p?.name ?? "";
    positionForm.elements.departmentId.innerHTML = options([["", "None"], ...departments.map((d) => [d.id, d.name])], p?.departmentId ?? "");
    $(".danger", positionForm).hidden = !p;
    $(".form-error", positionForm).textContent = "";
    $("#position-dialog").showModal();
  }
  positionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { name, departmentId } = positionForm.elements;
    const res = await D.app.sending(positionForm, () => change("POST", "/api/positions", { key: positionForm.dataset.key || undefined, name: name.value, departmentId: Number(departmentId.value) || undefined }));
    if (res.ok) $("#position-dialog").close();
    else $(".form-error", positionForm).textContent = res.error ?? "";
  });

  /* ---- The log ---- */
  function logSentence(row) {
    const other = D.OTHERS[row.kind];
    if (row.kind === "holds") {
      const who = D.personName(Number(row.record));
      return row.what === "added" ? `gave ${esc(who)} the position <b>${esc(positionName(row.title))}</b>` : `took the position <b>${esc(positionName(row.title))}</b> from ${esc(who)}`;
    }
    if (row.kind === "rights") return `${esc(row.what)} the right of ${esc(positionName(row.record))} in <b>${esc(K.label(K.AREAS, row.title))}</b>`;
    if (row.kind === "settings") return `${esc(row.what)} the setting <b>${esc(K.SETTINGS[row.title]?.label ?? (row.title === "assistantModel" ? "The AI that writes" : row.title))}</b>`;
    if (row.kind === "assistant_answers") return `${esc(row.what)} for <b>${esc(row.title)}</b>`;
    if (row.kind === "users" && !["added", "changed"].includes(row.what)) return row.record === String(D.app.me.id) || row.by === row.title ? esc(row.what) : `${esc(row.what)}: <b>${esc(row.title)}</b>`;
    const k = K.KINDS[row.kind];
    const name = esc(row.title || `${k?.one ?? other?.one} ${row.record}`);
    const alive = k && row.record && K.canOpen(D.app.me, row.kind) && row.what !== "deleted";
    return `${esc(row.what)} ${row.record ? `${esc(k?.one ?? other?.one ?? row.kind)} <b>${alive ? `<a href="${D.hrefOf(row.kind, Number(row.record))}">${name}</a>` : name}</b>` : `<b>${esc(k?.many ?? row.title)}</b>`}`;
  }
  function logView({ query }) {
    const value = (name) => query.get(name) ?? "";
    const areas = K.AREAS.filter(([key]) => K.level(D.app.me, key) >= 1);
    return `${D.head("Activity log", "Every change, by whom and when. No one can change or remove what is in here.")}
      <div class="filters sieve"><div><label>Area <select data-filter="area">${options([["", "All I can see"], ...areas.map(([key, name]) => [key, key === "log" ? "Accounts, rights and sign-ins" : name])], value("area"))}</select></label>
        <label>Person <select data-filter="person">${options([["", "Everyone"], ...D.app.state.people.map((p) => [p.id, p.name])], value("person"))}</select></label>
        <label>From <input type="date" data-filter="from" value="${esc(value("from"))}" /></label><label>To <input type="date" data-filter="to" value="${esc(value("to"))}" /></label></div></div>
      ${D.withData(`/api/log?${query}`, ({ rows, more, names }) => `${rows.length ? `<ol class="rows log">${rows.map((row) => `<li><time datetime="${esc(row.at)}">${esc(whenText(row.at))}</time>
        <div><p><b>${esc(row.by || "The tracker")}</b> ${logSentence(row)}</p>${D.changesHtml(row, names)}</div></li>`).join("")}</ol>` : '<p class="blank">Nothing here with these filters.</p>'}
        ${more || value("before") ? `<div class="pager"><p></p><button type="button" class="btn quiet" data-act="log-from" data-id=""${value("before") ? "" : " disabled"}>Newest</button>
          <button type="button" class="btn quiet" data-act="log-from" data-id="${rows.at(-1)?.id ?? ""}"${more ? "" : " disabled"}>Older</button></div>` : ""}`)}`;
  }

  D.area("company", "Company", [
    { key: "team", name: "Team", view: teamView },
    { key: "duties", name: "Responsibilities", kind: "duties" },
    { key: "departments", name: "Departments", kind: "departments" },
    { key: "rights", name: "Rights", view: rightsView },
  ], "Team");
  D.area("log", "Admin", [{ key: "changes", name: "Changes", view: logView }]);

  Object.assign(D.actions, {
    "new-position": () => openPosition(),
    "edit-position": (el) => openPosition(el.dataset.id),
    "remove-position": async () => {
      const res = await change("DELETE", `/api/positions/${positionForm.dataset.key}`);
      if (res.ok) $("#position-dialog").close();
      else $(".form-error", positionForm).textContent = res.error;
    },
    "log-from": (el) => {
      D.adjust({ before: el.dataset.id });
      scrollTo(0, 0);
    },
  });
})();

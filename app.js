(function () {
  "use strict";
  const S = window.Store;
  const KEY = "izipcore-project-tracker";
  const $ = (selector, within = document) => within.querySelector(selector);
  const main = $("#main");

  let state = S.empty();
  let unreadable = false;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) state = S.parse(saved);
  } catch {
    unreadable = true;
  }
  const filters = { query: "", status: "open", priority: "", owner: "" };
  let month = S.isoDate(new Date()).slice(0, 7);
  const today = () => S.isoDate(new Date());

  /* ---- Helpers ---- */
  const esc = (value) =>
    String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const options = (pairs, selected) =>
    pairs.map(([k, v]) => `<option value="${esc(k)}"${k === selected ? " selected" : ""}>${esc(v)}</option>`).join("");
  const tasksOf = (id) => state.tasks.filter((t) => t.projectId === id);
  const projectOf = (id) => state.projects.find((p) => p.id === id);

  function dateText(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const sameYear = y === new Date().getFullYear();
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      month: "short", day: "numeric", year: sameYear ? undefined : "numeric",
    });
  }
  function dueLabel(task) {
    if (!task.due) return "";
    const now = today();
    if (S.isOverdue(task, now)) return `<span class="due late">Overdue, ${esc(dateText(task.due))}</span>`;
    const words = task.due === now ? "Today" : task.due === S.addDays(now, 1) ? "Tomorrow" : dateText(task.due);
    return `<span class="due">${esc(words)}</span>`;
  }

  /* ---- Saving ---- */
  function commit(next, message) {
    const before = state;
    state = next;
    $("#toast").replaceChildren(); /* An older Undo would also take back this change. */
    persist();
    render();
    if (message) {
      toast(message, () => {
        state = before;
        persist();
        render();
      });
    }
  }
  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      toast("This browser would not save the change. Export a backup before you close the page.");
    }
  }
  let toastTimer;
  function toast(message, undo) {
    const box = $("#toast");
    clearTimeout(toastTimer);
    box.replaceChildren(message);
    if (undo) {
      const button = document.createElement("button");
      button.textContent = "Undo";
      button.onclick = () => {
        box.replaceChildren();
        undo();
      };
      box.append(button);
    }
    toastTimer = setTimeout(() => box.replaceChildren(), 8000);
  }

  /* ---- Views ---- */
  const route = () => {
    const hash = location.hash;
    if (hash.startsWith("#/p/")) return { view: "project", id: decodeURIComponent(hash.slice(4)) };
    if (hash.startsWith("#/r/")) return { view: "report", id: decodeURIComponent(hash.slice(4)) };
    return { view: { "#/tasks": "tasks", "#/calendar": "calendar" }[hash] || "overview" };
  };

  function nav(current) {
    const link = (href, text, on, count) =>
      `<a href="${esc(href)}"${on ? ' aria-current="page"' : ""}><span>${esc(text)}</span>${
        count === undefined ? "" : `<small aria-label="${count} open">${count}</small>`
      }</a>`;
    const open = (tasks) => tasks.filter((t) => t.status !== "done").length;
    $("#nav").innerHTML =
      link("#/", "Overview", current.view === "overview") +
      link("#/tasks", "All tasks", current.view === "tasks", open(state.tasks)) +
      link("#/calendar", "Calendar", current.view === "calendar") +
      (state.projects.length
        ? `<select class="jump" aria-label="Go to a project">${options(
            [["", "Go to a project"], ...state.projects.map((p) => [p.id, p.name])], current.id || "")}</select>`
        : "") +
      `<div class="nav-projects"><h2>Projects</h2>${state.projects
        .map((p) => link(`#/p/${encodeURIComponent(p.id)}`, p.name, current.id === p.id, open(tasksOf(p.id))))
        .join("")}<button type="button" data-act="new-project">Add a project</button></div>`;
  }

  function bar(p) {
    return `<div class="bar" role="progressbar" aria-label="Tasks done" aria-valuenow="${p.percent}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p.percent}%"></i></div>`;
  }

  function taskRow(t) {
    const project = projectOf(t.projectId);
    return `<li class="row">
      <button type="button" class="row-title" data-act="edit-task" data-id="${esc(t.id)}">${esc(t.title)}</button>
      <span class="row-meta">${esc(project.name)}${t.owner ? `, ${esc(t.owner)}` : ""}</span>
      <span class="row-tags">${t.priority === "high" ? '<span class="chip high">High</span>' : ""}<span class="chip ${t.status}">${S.label(S.STATUSES, t.status)}</span></span>
      ${dueLabel(t) || '<span class="due none">No date</span>'}
    </li>`;
  }

  function overview() {
    if (!state.projects.length) {
      return `<section class="hero blueprint first">
        <div><h1>Put your first project on the board</h1>
        <p>Add a project, break it into tasks, and move each one from to do to done.</p>
        <div class="actions"><button type="button" class="btn sheet" data-act="new-project">Add a project</button>
        <button type="button" class="link" data-act="example">Try it with example projects</button></div></div>
        <img src="assets/izi/izi-superhero.webp" width="440" height="409" alt="" /></section>`;
    }
    const now = today();
    const all = S.progress(state.tasks);
    const late = state.tasks.filter((t) => S.isOverdue(t, now)).length;
    const soon = S.dueSoon(state.tasks, now, 7);
    const ahead = soon.length - late;
    const headline = late
      ? `${plural(late, "task")} overdue`
      : ahead
        ? `${plural(ahead, "task")} due this week`
        : "Nothing due this week";
    const facts = [
      ["Active projects", state.projects.filter((p) => p.phase === "active").length],
      ["Open tasks", all.total - all.done],
      ["Due in 7 days", ahead],
      ["Overdue", late],
    ];
    return `<section class="hero blueprint">
        <div class="hero-top"><h1>${headline}</h1>
        <img src="assets/izi/izi-${late || ahead ? "working" : "sleepy"}.webp" width="256" height="256" alt="" /></div>
        <div class="dim" role="img" aria-label="${all.done} of ${all.total} tasks done">
          <div class="dim-track"><i style="width:${all.percent}%"></i></div>
          <span>${all.total ? `${all.done} of ${plural(all.total, "task")} done` : "No tasks yet"}</span>
        </div>
        <dl class="block">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      </section>
      <section><div class="head"><h2>Projects</h2>
        <button type="button" class="btn primary" data-act="new-project">Add a project</button></div>
        <div class="cards">${state.projects.map(projectCard).join("")}</div></section>
      <section><div class="head"><h2>Late and due in 7 days</h2></div>
        ${soon.length ? `<ul class="rows">${soon.map(taskRow).join("")}</ul>` : '<p class="blank">Nothing is late, and nothing is due in the next 7 days.</p>'}</section>
      ${S.owners(state).length ? workloadSection(now) : ""}`;
  }

  function workloadSection(now) {
    const rows = S.workload(state.tasks, now);
    if (!rows.length) return "";
    const most = Math.max(...rows.map((r) => r.open));
    return `<section><div class="head"><h2>Who has what</h2></div><ul class="rows load">${rows
      .map(
        (r) => `<li><button type="button" data-act="show-owner" data-owner="${esc(r.owner ? `is:${r.owner}` : "none")}">
          <span>${esc(r.owner || "No owner")}</span>
          <span class="bar"><i style="width:${(r.open / most) * 100}%"></i></span>
          <span>${r.open} open${r.late ? `, <b class="due late">${r.late} overdue</b>` : ""}</span></button></li>`,
      )
      .join("")}</ul></section>`;
  }

  function calendarView() {
    const now = today();
    const [y, m] = month.split("-").map(Number);
    const title = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const cells = S.monthDays(month).map((day) => {
      const date = new Date(...day.split("-").map((n, i) => (i === 1 ? n - 1 : +n)));
      const tasks = state.tasks.filter((t) => t.due === day);
      const ends = state.projects.filter((p) => p.due === day);
      const css = [day.slice(0, 7) === month ? "" : "outside", day === now ? "today" : "", tasks.length + ends.length ? "" : "free"];
      const spoken = date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
      return `<li class="${css.join(" ")}">
        <button type="button" class="day" data-act="new-task" data-status="todo" data-due="${day}" aria-label="Add a task due ${esc(spoken)}"><span>${date.getDate()}</span><em>${esc(spoken)}</em></button>
        ${ends.map((p) => `<a class="event ends" href="#/p/${esc(encodeURIComponent(p.id))}">${esc(p.name)} due</a>`).join("")}
        ${tasks.map((t) => `<button type="button" class="event ${S.isOverdue(t, now) ? "late" : t.status}" data-act="edit-task" data-id="${esc(t.id)}">${esc(t.title)}</button>`).join("")}</li>`;
    });
    const week = S.monthDays(month).slice(0, 7).map((day) =>
      new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" }));
    return `<header class="page-head"><h1>${esc(title)}</h1><div class="actions">
        <button type="button" class="btn quiet" data-act="month" data-step="-1">Previous</button>
        <button type="button" class="btn quiet" data-act="month" data-step="0">This month</button>
        <button type="button" class="btn quiet" data-act="month" data-step="1">Next</button></div></header>
      <p class="hint">Choose a day to add a task on it.</p>
      <div class="week" aria-hidden="true">${week.map((d) => `<span>${esc(d)}</span>`).join("")}</div>
      ${[...state.tasks, ...state.projects].some((x) => x.due.startsWith(month)) ? "" : '<p class="blank phone-only">Nothing is due this month.</p>'}
      <ol class="month">${cells.join("")}</ol>`;
  }

  /* For the client: no owners, notes, links or priorities. */
  function reportView(id) {
    const p = projectOf(id);
    if (!p) return projectView(id);
    const tasks = tasksOf(id);
    const done = S.progress(tasks);
    const part = (name, keys) => {
      const rows = tasks.filter((t) => keys.includes(t.status));
      return rows.length
        ? `<h2>${name}</h2><ul>${rows.map((t) => `<li><span>${esc(t.title)}</span>${t.due && t.status !== "done" ? `<span>${esc(dateText(t.due))}</span>` : ""}</li>`).join("")}</ul>`
        : "";
    };
    return `<div class="actions no-print"><a class="btn quiet" href="#/p/${esc(encodeURIComponent(id))}">Back to the board</a>
        <button type="button" class="btn primary" data-act="print">Print or save as PDF</button>
        <p>Owners, notes, comments, links and priorities are left out.</p></div>
      <article class="report"><p>Progress report, ${esc(dateText(today()))}</p><h1>${esc(p.name)}</h1>
        <p class="facts">${[p.client, S.label(S.PHASES, p.phase), p.due && `Due ${dateText(p.due)}`].filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join("")}</p>
        ${p.about ? `<p class="about">${esc(p.about)}</p>` : ""}
        <div class="overall">${bar(done)}<span>${done.total ? `${done.done} of ${done.total} done` : "No tasks yet"}</span></div>
        ${part("Finished", ["done"])}${part("Under way", ["doing", "review"])}${part("Coming up", ["todo"])}
        <footer>IzipCore</footer></article>`;
  }

  function projectCard(p) {
    const tasks = tasksOf(p.id);
    const done = S.progress(tasks);
    const late = tasks.filter((t) => S.isOverdue(t, today())).length;
    return `<a class="card" href="#/p/${esc(encodeURIComponent(p.id))}">
      <span class="chip ${p.phase}">${S.label(S.PHASES, p.phase)}</span>
      <h3>${esc(p.name)}</h3>
      ${p.client ? `<p>${esc(p.client)}</p>` : ""}
      <div class="card-foot">${bar(done)}
        <p><span>${done.total ? `${done.done} of ${done.total} done` : "No tasks yet"}</span>
        ${late ? `<span class="due late">${late} overdue</span>` : p.due ? `<span>Due ${esc(dateText(p.due))}</span>` : ""}</p></div>
    </a>`;
  }

  function projectView(id) {
    const p = projectOf(id);
    if (!p) {
      return `<h1>Project not found</h1><p class="blank">It may have been deleted. <a href="#/">Go to the overview</a></p>`;
    }
    const tasks = tasksOf(id);
    const done = S.progress(tasks);
    const facts = [p.client, S.label(S.PHASES, p.phase), p.due && `Due ${dateText(p.due)}`].filter(Boolean);
    return `<header class="page-head"><div><h1>${esc(p.name)}</h1>
        <p class="facts">${facts.map((f) => `<span>${esc(f)}</span>`).join("")}</p>
        ${p.about ? `<p class="about">${esc(p.about)}</p>` : ""}</div>
        <div class="actions"><a class="btn quiet" href="#/r/${esc(encodeURIComponent(id))}">Client report</a>
        <button type="button" class="btn quiet" data-act="edit-project" data-id="${esc(id)}">Edit project</button>
        <button type="button" class="btn primary" data-act="new-task" data-status="todo">Add a task</button></div></header>
      <div class="overall">${bar(done)}<span>${done.total ? `${done.done} of ${done.total} done` : "No tasks yet"}</span></div>
      <div class="board">${S.STATUSES.map(([key, name]) => {
        const list = tasks.filter((t) => t.status === key);
        return `<section class="column" data-column="${key}" aria-label="${name}">
          <h2>${name} <small>${list.length}</small></h2>
          <ul>${list.map(boardCard).join("")}</ul>
          <button type="button" class="add" data-act="new-task" data-status="${key}" aria-label="Add a task to ${name}">Add a task</button>
        </section>`;
      }).join("")}</div>`;
  }

  function boardCard(t) {
    return `<li class="task" draggable="true" data-task="${esc(t.id)}">
      <button type="button" class="task-title" data-act="edit-task" data-id="${esc(t.id)}">${esc(t.title)}</button>
      ${t.notes ? `<p>${esc(t.notes)}</p>` : ""}
      <div class="task-meta">${t.priority === "medium" ? "" : `<span class="chip ${t.priority}">${S.label(S.PRIORITIES, t.priority)}</span>`}
        ${dueLabel(t)}${t.owner ? `<span class="owner">${esc(t.owner)}</span>` : ""}
        ${t.checklist.length ? `<span class="owner">${t.checklist.filter((i) => i.done).length} of ${t.checklist.length} checked</span>` : ""}
        ${t.log.some((e) => e.comment) ? `<span class="owner">${plural(t.log.filter((e) => e.comment).length, "comment")}</span>` : ""}
        ${t.repeat ? `<span class="owner">${S.label(S.REPEATS, t.repeat)}</span>` : ""}
        ${t.links.map((l) => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer">${esc(new URL(l).hostname)}</a>`).join("")}</div>
      <select data-move="${esc(t.id)}" aria-label="Status of ${esc(t.title)}">${options(S.STATUSES, t.status)}</select>
    </li>`;
  }

  function tasksView() {
    return `<header class="page-head"><h1>All tasks</h1>
        <div class="actions"><button type="button" class="btn primary" data-act="new-task" data-status="todo">Add a task</button></div></header>
      <div class="filters">
        <label>Search <input type="search" data-filter="query" value="${esc(filters.query)}" placeholder="Task, owner or project" /></label>
        <label>Status <select data-filter="status">${options([["", "Any"], ["open", "Not done"], ...S.STATUSES], filters.status)}</select></label>
        <label>Owner <select data-filter="owner">${options([["", "Anyone"], ["none", "No owner"], ...S.owners(state).map((o) => [`is:${o}`, o])], filters.owner)}</select></label>
        <label>Priority <select data-filter="priority">${options([["", "Any"], ...S.PRIORITIES], filters.priority)}</select></label>
      </div><div id="results">${results()}</div>`;
  }
  function results() {
    const found = S.filterTasks(state, filters);
    if (found.length) return `<p class="count" role="status">${plural(found.length, "task")}</p><ul class="rows">${found.map(taskRow).join("")}</ul>`;
    return `<p class="blank" role="status">${state.tasks.length ? "No tasks match. Change the search or the filters." : "No tasks yet. Add one to get started."}</p>`;
  }

  function render() {
    const current = route();
    /* Rebuilding the page drops focus, so find the same control again afterwards. */
    const el = document.activeElement;
    const mark = el && ["data-move", "data-id", "data-filter"].find((a) => el.hasAttribute(a));
    const again = mark && `[${mark}="${CSS.escape(el.getAttribute(mark))}"]`;
    nav(current);
    /* An owner whose last task went away is no longer in the menu, so stop filtering by them. */
    if (filters.owner.startsWith("is:") && !S.owners(state).includes(filters.owner.slice(3))) filters.owner = "";
    const views = { project: projectView, report: reportView, tasks: tasksView, calendar: calendarView, overview };
    main.innerHTML = views[current.view](current.id);
    document.title = `${current.view === "overview" ? "Overview" : $("h1", main).textContent} | IzipCore Project Tracker`;
    if (again) $(again, main)?.focus();
  }

  /* ---- Dialogs ---- */
  const picks = (form, name, pairs) => {
    $(`[data-picks="${name}"]`, form).innerHTML = pairs
      .map(([k, v]) => `<label><input type="radio" name="${name}" value="${k}" /><span>${v}</span></label>`)
      .join("");
  };
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  function showTab(name) {
    for (const tab of tabs) {
      const on = tab.id === `tab-${name}`;
      tab.setAttribute("aria-selected", on);
      tab.tabIndex = on ? 0 : -1;
      $(`#${tab.getAttribute("aria-controls")}`).hidden = !on;
    }
  }
  $(".tabs").addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(event.target) + step + tabs.length) % tabs.length];
    showTab(next.id.slice(4));
    next.focus();
  });
  /* What the closed tabs hold, so nothing in them goes unnoticed. */
  function countTabs() {
    const items = [...$("#checklist").children].filter((li) => li.children[1].value.trim());
    const links = $("#task-form").elements.links.value.split("\n").filter((l) => l.trim()).length;
    const comments = (editing.log || []).filter((e) => e.comment).length;
    $("#tab-checklist small").textContent = items.length
      ? `${items.filter((li) => li.children[0].checked).length}/${items.length}` : "";
    $("#tab-links small").textContent = links || "";
    $("#tab-activity small").textContent = comments || "";
  }
  $("#task-form").addEventListener("input", countTabs);

  let editing = null;
  function openForm(kind, row) {
    const dialog = $(`#${kind}-dialog`);
    const form = $("form", dialog);
    editing = row;
    if (kind === "project") {
      picks(form, "phase", S.PHASES);
      form.elements.from.innerHTML = options([
        ["", "An empty board"],
        ...S.TEMPLATES.map(([key, name]) => [`template:${key}`, `${name} template`]),
        ...state.projects.map((p) => [`project:${p.id}`, `Copy the tasks of ${p.name}`]),
      ]);
      $("#from-field").hidden = Boolean(row.id);
    } else {
      form.elements.repeat.innerHTML = options(S.REPEATS);
      $("#owners").innerHTML = S.owners(state).map((o) => `<option value="${esc(o)}"></option>`).join("");
      $("#checklist").replaceChildren();
      for (const item of row.checklist || []) addItem(item);
      showLog();
      form.elements.projectId.innerHTML = options(state.projects.map((p) => [p.id, p.name]));
      picks(form, "status", S.STATUSES);
      picks(form, "priority", S.PRIORITIES);
    }
    for (const field of form.elements) {
      if (field.type === "radio") field.checked = field.value === row[field.name];
      else if (field.name) field.value = field.name === "links" ? (row.links || []).join("\n") : (row[field.name] ?? "");
    }
    if (kind === "task") {
      showTab("notes");
      countTabs();
    }
    form.elements.links?.setCustomValidity("");
    $("h2", dialog).textContent = `${row.id ? "Edit" : "Add a"} ${kind}`;
    $(".danger", dialog).hidden = !row.id;
    dialog.showModal();
    /* Browsers may scroll a long name to its end; start at the beginning. */
    $(".name", dialog).setSelectionRange(0, 0);
    $(".name", dialog).scrollLeft = 0;
  }
  const FIELDS = { title: "Name", projectId: "Project", status: "Status", owner: "Owner", priority: "Priority", due: "Due date", repeat: "Repeat" };
  function logText({ field, from, to }) {
    if (field === "created") return "Task added";
    const pairs = { status: S.STATUSES, priority: S.PRIORITIES, repeat: S.REPEATS }[field];
    const show = (value) => (pairs ? S.label(pairs, value) : value ? (field === "due" ? dateText(value) : value) : "none");
    return `${FIELDS[field]} changed from ${show(from)} to ${show(to)}`;
  }
  function showLog() {
    const log = editing.log || [];
    $("#log").innerHTML = log
      .map((entry, i) => {
        const when = new Date(entry.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        return `<li${entry.comment ? ' class="comment"' : ""}><p>${esc(entry.comment || logText(entry))}</p>
          <div><time datetime="${esc(entry.at)}">${esc(when)}</time>${entry.comment ? `<button type="button" data-act="remove-comment" data-at="${i}">Remove</button>` : ""}</div></li>`;
      })
      .reverse()
      .join("");
  }
  function addItem({ text = "", done = false } = {}) {
    const li = document.createElement("li");
    li.innerHTML = `<input type="checkbox" aria-label="Checked" /><input type="text" aria-label="Checklist item" maxlength="200" /><button type="button" data-act="remove-item">Remove</button>`;
    li.children[0].checked = done;
    li.children[1].value = text;
    $("#checklist").append(li);
    return li.children[1];
  }
  $("#checklist").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.target.type !== "text") return;
    event.preventDefault();
    if (event.target.value.trim()) addItem().focus();
  });
  $("#task-form").elements.links.addEventListener("input", (event) => event.target.setCustomValidity(""));
  for (const kind of ["project", "task"]) {
    const form = $(`#${kind}-form`);
    const nameField = kind === "project" ? form.elements.name : form.elements.namedItem("title");
    nameField.addEventListener("input", () => nameField.setCustomValidity(""));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!nameField.value.trim()) {
        nameField.setCustomValidity("Give it a name.");
        nameField.reportValidity();
        return;
      }
      const row = { ...editing, ...Object.fromEntries(new FormData(form)) };
      if (kind === "task") {
        row.links = row.links.split("\n").map((l) => l.trim()).filter(Boolean);
        const bad = row.links.find((l) => !S.validLink(l));
        if (bad) {
          showTab("links");
          form.elements.links.setCustomValidity(`"${bad}" is not a web link. Start it with https://`);
          form.elements.links.reportValidity();
          return;
        }
        row.checklist = [...$("#checklist").children].map((li) => ({ done: li.children[0].checked, text: li.children[1].value }));
        form.closest("dialog").close();
        return commitTask(S.saveTask(state, row));
      }
      form.closest("dialog").close();
      let next = S.saveProject(state, row);
      if (!row.id) next = S.startFrom(next, next.projects.at(-1).id, row.from);
      commit(next);
      if (!row.id) location.hash = `#/p/${encodeURIComponent(state.projects.at(-1).id)}`;
    });
  }

  /* A finished repeating task adds its next one; say so, because it may be out of sight. */
  function commitTask(next) {
    const known = new Set(state.tasks.map((t) => t.id));
    const added = next.tasks.filter((t) => !known.has(t.id)).at(-1);
    const repeated = added?.repeat && added.status === "todo" && next.tasks.some((t) => t.id !== added.id && t.title === added.title && t.status === "done" && state.tasks.find((o) => o.id === t.id)?.status !== "done");
    commit(next, repeated ? `Done. The next one is due ${dateText(added.due)}.` : undefined);
  }

  /* ---- Actions ---- */
  const actions = {
    "new-project": () => openForm("project", { phase: "active" }),
    "edit-project": (el) => openForm("project", projectOf(el.dataset.id)),
    "new-task": (el) => {
      if (!state.projects.length) {
        toast("Add a project first. Every task belongs to one.");
        return openForm("project", { phase: "active" });
      }
      openForm("task", {
        projectId: route().id || state.projects[0].id, status: el.dataset.status, priority: "medium", due: el.dataset.due,
      });
    },
    "edit-task": (el) => openForm("task", state.tasks.find((t) => t.id === el.dataset.id)),
    "delete-task": (el) => {
      el.closest("dialog").close();
      commit(S.removeTask(state, editing.id), "Task deleted.");
    },
    "delete-project": (el) => {
      el.closest("dialog").close();
      const count = tasksOf(editing.id).length;
      const next = S.removeProject(state, editing.id);
      if (route().id === editing.id) history.replaceState(null, "", "#/");
      commit(next, count ? `Project and ${plural(count, "task")} deleted.` : "Project deleted.");
    },
    tab: (el) => showTab(el.id.slice(4)),
    "add-item": () => addItem().focus(),
    "remove-item": (el) => {
      el.closest("li").remove();
      countTabs();
      $('[data-act="add-item"]').focus();
    },
    /* Takes effect when the task is saved, like every other change in the form. */
    "remove-comment": (el) => {
      editing = { ...editing, log: editing.log.filter((_, i) => i !== Number(el.dataset.at)) };
      showLog();
      countTabs();
      $("#task-form").elements.comment.focus();
    },
    "show-owner": (el) => {
      Object.assign(filters, { query: "", status: "open", priority: "", owner: el.dataset.owner });
      location.hash = "#/tasks";
    },
    month: (el) => {
      const step = Number(el.dataset.step);
      const [y, m] = month.split("-").map(Number);
      month = (step ? S.isoDate(new Date(y, m - 1 + step, 1)) : today()).slice(0, 7);
      render();
      $(`[data-act="month"][data-step="${step}"]`).focus();
    },
    print: () => window.print(),
    close: (el) => el.closest("dialog").close(),
    example: () => commit(S.example(today()), "Example projects added."),
    export: () => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }));
      link.download = `project-tracker-${today()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },
    import: () => $("#file").click(),
  };
  document.addEventListener("click", (event) => {
    const el = event.target.closest("[data-act]");
    if (el) actions[el.dataset.act](el);
  });
  /* The hash is the route, so the skip link must not change it. */
  $(".skip").addEventListener("click", (event) => {
    event.preventDefault();
    main.focus();
  });
  $("#file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const next = S.parse(await file.text());
      commit(next, `Backup imported: ${plural(next.projects.length, "project")}. It replaced what was here.`);
    } catch {
      toast("That file is not a tracker backup. Choose a .json file exported from here.");
    }
  });
  main.addEventListener("change", (event) => {
    const id = event.target.dataset.move;
    if (id) commitTask(S.moveTask(state, id, event.target.value));
  });
  $("#nav").addEventListener("change", (event) => {
    if (event.target.value) location.hash = `#/p/${encodeURIComponent(event.target.value)}`;
  });
  main.addEventListener("input", (event) => {
    const name = event.target.dataset.filter;
    if (!name) return;
    filters[name] = event.target.value;
    $("#results").innerHTML = results();
  });

  /* ---- Drag and drop. The status menu on each card does the same without a mouse. ---- */
  let dragged = null;
  const clearDrop = () => main.querySelectorAll(".over, .before").forEach((el) => el.classList.remove("over", "before"));
  function dropPoint(column, y) {
    return [...column.querySelectorAll(".task")].find((card) => {
      const box = card.getBoundingClientRect();
      return card.dataset.task !== dragged && y < box.top + box.height / 2;
    });
  }
  main.addEventListener("dragstart", (event) => {
    const card = event.target.closest?.(".task");
    if (!card) return;
    dragged = card.dataset.task;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragged);
    card.classList.add("dragging");
  });
  main.addEventListener("dragover", (event) => {
    const column = dragged && event.target.closest(".column");
    clearDrop();
    if (!column) return;
    event.preventDefault();
    column.classList.add("over");
    dropPoint(column, event.clientY)?.classList.add("before");
  });
  main.addEventListener("drop", (event) => {
    const column = dragged && event.target.closest(".column");
    if (!column) return;
    event.preventDefault();
    const before = dropPoint(column, event.clientY);
    const id = dragged;
    dragged = null;
    commitTask(S.moveTask(state, id, column.dataset.column, before?.dataset.task));
  });
  main.addEventListener("dragend", (event) => {
    dragged = null;
    clearDrop();
    event.target.classList?.remove("dragging");
  });

  window.addEventListener("hashchange", () => {
    render();
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  });
  /* Another tab saved: take its version, so this one does not overwrite it later. */
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY && event.key !== null) return;
    try {
      state = event.newValue ? S.parse(event.newValue) : S.empty();
      render();
    } catch {
      /* Keep what is on screen. */
    }
  });

  render();
  if (unreadable) {
    try {
      localStorage.setItem(`${KEY}-unreadable`, localStorage.getItem(KEY));
    } catch {
      /* Storage is blocked; there is nothing to keep. */
    }
    toast("The saved projects could not be read, so the tracker started empty.");
  }
})();

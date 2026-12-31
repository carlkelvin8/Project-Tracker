(function () {
  "use strict";
  const S = window.Store;
  const D = window.Desk;
  const { $, esc, plural, options, dateText, whenText, sizeText, commentHtml, csv, download, remember, mentions, monthName, monthHtml } = window.UI;
  const KEY = "izipcore-project-tracker";
  const main = $("#main");

  /* `me` is null while signed out. `rev` is the version of the data this page shows. */
  let state = { ...S.empty(), people: [], positions: [] };
  let me = null;
  let rev = 0;
  let notices = [];
  let timer = null; /* { taskId, started } while mine is running */
  let gate = "loading";
  const isAdmin = () => me?.role === "admin";
  const filters = { query: "", status: "open", priority: "", owner: "" };
  let month = S.isoDate(new Date()).slice(0, 7);
  const today = () => S.isoDate(new Date());

  /* ---- Helpers ---- */
  const tasksOf = (id) => state.tasks.filter((t) => t.projectId === id);
  const projectOf = (id) => state.projects.find((p) => p.id === id);
  /* The tasks a task still waits for */
  const waitsFor = (task) => (task.needs ?? []).map((id) => state.tasks.find((t) => t.id === id)).filter((t) => t && t.status !== "done");
  function waitsLabel(task) {
    const open = task.status === "done" ? [] : waitsFor(task);
    return open.length ? `<span class="due waits">Waits for ${esc(open.length === 1 ? open[0].title : plural(open.length, "task"))}</span>` : "";
  }

  function dueLabel(task) {
    if (!task.due) return "";
    const now = today();
    if (S.isOverdue(task, now)) return `<span class="due late">Overdue, ${esc(dateText(task.due))}</span>`;
    const words = task.due === now ? "Today" : task.due === S.addDays(now, 1) ? "Tomorrow" : dateText(task.due);
    return `<span class="due">${esc(words)}</span>`;
  }

  /* ---- Talking to the server ---- */
  async function api(method, path, data) {
    try {
      const res = await fetch(path, { method, body: data === undefined || typeof data === "string" || data instanceof Blob ? data : JSON.stringify(data) });
      return { ok: res.ok, status: res.status, ...(await res.json()) };
    } catch {
      return { ok: false, status: 0, error: "The server did not answer. Check that you are connected, then try again." };
    }
  }
  function take(data) {
    me = data.me;
    D.sawWork(data.work);
    if (me.mustChange) gate = "password";
    else {
      gate = "";
      rev = data.rev;
      backupProblem = data.backupProblem ?? "";
      const last = Math.max(0, ...notices.map((n) => n.id));
      const fresh = notices.loaded ? data.notices.filter((n) => n.id > last && !n.seen) : [];
      notices = Object.assign(data.notices, { loaded: true });
      state = { version: 1, projects: data.projects, tasks: data.tasks, people: data.people, positions: data.positions };
      timer = data.timer;
      showTimer();
      if (fresh.length) announce(fresh);
    }
    render();
  }
  let retry;
  let offlineWords = "";
  async function load() {
    const res = await api("GET", "/api/state");
    if (res.ok) {
      take(res);
      lookLater();
    } else if (res.status === 401) {
      me = null;
      gate = res.setup ? "setup" : "login";
      render();
    } else if (gate) {
      const words = res.status ? res.error : "Check that you are connected.";
      if (gate !== "offline" || words !== offlineWords) {
        gate = "offline";
        offlineWords = words;
        render();
      }
      clearTimeout(retry);
      retry = setTimeout(() => inTurn(load), 4000);
    }
  }
  /* One thing at a time: each change starts from the state the last one left. */
  let queue = Promise.resolve();
  const inTurn = (work) => (queue = queue.then(work, work));

  /* Asks whether anyone changed something: every 5 seconds while this page is in use, less often when it is not,
     and at once when someone comes back to it. */
  let nextLook;
  let looking = false;
  let lastUse = Date.now();
  let stale = false;
  function lookLater() {
    clearTimeout(nextLook);
    nextLook = setTimeout(look, document.hidden ? 60e3 : Date.now() - lastUse > 60e3 ? 30e3 : 5e3);
  }
  async function look() {
    if (gate || looking) return;
    looking = true;
    const had = rev;
    const res = await api("GET", "/api/rev");
    looking = false;
    /* When `rev` moved while this was on its way, the answer may be the older of the two. */
    if (res.status === 401 || (res.ok && res.rev !== rev && had === rev)) {
      if (dragged) stale = true; /* Rebuilding the board now would drop the card. */
      else await inTurn(load);
    } else if (res.ok && D.sawWork(res.work) && !dragged && ["desk", "overview"].includes(route().view)) render(); /* It asks for the records again. */
    lookLater();
  }
  function used() {
    const back = Date.now() - lastUse > 60e3;
    lastUse = Date.now();
    if (back) look();
  }
  for (const event of ["pointerdown", "keydown", "wheel"]) window.addEventListener(event, used, { passive: true });
  window.addEventListener("focus", look);
  document.addEventListener("visibilitychange", () => (document.hidden ? lookLater() : look()));

  /* ---- Saving ---- */
  /* `change` gets the current state and returns the next one. `message` may be text, or a function of the two.
     When someone else was first, it is made once more, on top of what they did. With `quiet`, the caller does that,
     and shows the error. */
  function commit(change, message, { quiet = false, removeComments = [] } = {}) {
    const attempt = async (last) => {
      const before = state;
      const next = change(before);
      const ops = S.diff(before, next);
      if (!ops.length) {
        render();
        return { ok: true };
      }
      if (removeComments.length) ops.find((op) => op.type === "task").removeComments = removeComments;
      $("#toast").replaceChildren();
      const res = await api("POST", "/api/changes", { ops });
      if (res.ok) {
        take(res);
        const words = typeof message === "function" ? message(before, next) : message;
        if (words) toast(words, () => commit((now) => S.revert(now, before, next)));
        return res;
      }
      if (res.status === 409 || !quiet) await load();
      if (quiet) return res;
      if (res.status === 409 && !last) return attempt(true);
      toast(res.status === 409 ? `${res.error} Your change was not saved. Look at the new version and try again.` : res.error);
      return res;
    };
    return inTurn(() => attempt(false));
  }
  let toastTimer;
  function toast(message, undo, label = "Undo") {
    const box = $("#toast");
    clearTimeout(toastTimer);
    box.replaceChildren(message);
    if (undo) {
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = () => {
        box.replaceChildren();
        undo();
      };
      box.append(button);
    }
    toastTimer = setTimeout(() => box.replaceChildren(), 8000);
  }

  /* ---- Installing, and notifications outside the page. Browsers allow both only over https or on this computer. ---- */
  let worker;
  let installer;
  const canAsk = () => Boolean(worker) && "Notification" in window && Notification.permission === "default";
  if (navigator.serviceWorker && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then((ready) => {
      worker = ready;
      if (!gate && route().view === "inbox") render();
    }, () => {}); /* Without it, everything else still works. */
    navigator.serviceWorker.addEventListener("message", ({ data }) => {
      const n = notices.find((notice) => notice.id === data.open);
      if (n && !document.querySelector("dialog[open]")) openNotice(n);
      else location.hash = "#/inbox";
    });
  }
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installer = event;
    $("#install").hidden = false;
  });
  window.addEventListener("appinstalled", () => ($("#install").hidden = true));
  window.addEventListener("online", () => inTurn(load));

  /* ---- Notifications ---- */
  const unseen = () => notices.filter((n) => !n.seen);
  const noticeTask = (n) => state.tasks.find((t) => t.id === n.taskId);
  const noticeName = (n) => (n.about ? n.heading || D.title(window.Kinds.KINDS[n.about].one) : noticeTask(n).title);
  /* "Ana gave you [Payroll]", or "[Payroll] waits for your approval": the words before the name, and those after it */
  function noticeWords(n) {
    if (n.kind === "due") return ["Reminder: ", ""];
    if (n.kind === "soon") return ["", " starts in a few minutes"];
    if (n.kind === "news") return ["New: ", ""];
    const by = { assigned: "gave you", mention: "mentioned you in", comment: "commented on", decided: "decided on", invited: "invited you to", moved: "moved", reported: "reported" }[n.kind];
    return by && n.by ? [`${n.by} ${by} `, ""] : ["", { waiting: " waits for your approval", assigned: " is yours", invited: ": you are in it", moved: " was moved", reported: " was reported", comment: " has a new message" }[n.kind] ?? ""];
  }
  const noticeText = (n) => noticeWords(n).join(`"${noticeName(n)}"`);
  /* Says so where people are working, unless something they may want to undo is showing. */
  function announce(fresh) {
    if (document.hidden && worker && Notification.permission === "granted") {
      for (const n of fresh.slice(0, 3)) {
        worker.active?.postMessage({ id: n.id, title: noticeText(n), body: n.comment });
      }
    }
    if ($("#toast").childNodes.length) return;
    const [n] = fresh;
    if (fresh.length > 1) toast(`${fresh.length} new notifications.`, () => (location.hash = "#/inbox"), "Show");
    else toast(`${noticeText(n)}.`, () => openNotice(n), "Open");
  }
  function openNotice(n) {
    if (n.about) {
      markSeen({ about: n.about, recordId: n.recordId });
      location.hash = n.recordId ? D.hrefOf(n.about, n.recordId) : `#/${D.areaOf(n.about)}`;
      return;
    }
    const task = noticeTask(n);
    if (task) openForm("task", task, ["assigned", "due"].includes(n.kind) ? "notes" : "activity");
    else toast("That task is not here any more.");
  }
  /* `which` is { taskId }, or { about, recordId }, or nothing for all of them. */
  function markSeen(which = {}) {
    if (!unseen().some((n) => Object.entries(which).every(([key, value]) => n[key] === value))) return;
    inTurn(async () => {
      const res = await api("POST", "/api/notices/seen", which);
      if (res.ok) take(res);
    });
  }
  function inboxView() {
    return `<header class="page-head"><h1>Notifications</h1>
        <div class="actions">${canAsk() ? '<button type="button" class="btn quiet" data-act="allow-notices">Also notify me outside the tracker</button>' : ""}
        ${unseen().length ? '<button type="button" class="btn quiet" data-act="seen-all">Mark all as read</button>' : ""}</div></header>
      ${notices.length
        ? `<ul class="rows inbox">${notices.map((n) => `<li class="${n.seen ? "" : "new"}"><button type="button" data-act="open-notice" data-id="${n.id}">
            <span>${n.seen ? "" : '<span class="sr-only">Unread. </span>'}${noticeWords(n).map(esc).join(`<b>${esc(noticeName(n))}</b>`)}</span>
            <time datetime="${esc(n.at)}">${esc(whenText(n.at))}</time>
            ${n.comment ? `<q>${commentHtml(n.comment, names())}</q>` : ""}</button></li>`).join("")}</ul>`
        : '<p class="blank">Nothing yet. You will hear about it here when someone gives you something to do, writes @ and your name in a comment, comments on what is yours, invites you to a meeting, or needs your approval, when there is news, and when something of yours is due.</p>'}`;
  }
  const names = (project = {}) => state.people.filter((p) => p.active && S.canSee(p, project)).map((p) => p.name);

  /* ---- Views ---- */
  const route = () => {
    const hash = location.hash;
    if (hash.startsWith("#/p/")) return { view: "project", id: decodeURIComponent(hash.slice(4)) };
    if (hash.startsWith("#/r/")) return { view: "report", id: decodeURIComponent(hash.slice(4)) };
    if (hash.startsWith("#/timeline/")) return { view: "timeline", id: decodeURIComponent(hash.slice(11)) };
    if (hash === "#/people" && isAdmin()) return { view: "people" };
    if (hash === "#/backups" && isAdmin()) return { view: "backups" };
    return D.routeOf(hash) ?? { view: { "#/inbox": "inbox", "#/mine": "mine", "#/tasks": "tasks", "#/calendar": "calendar", "#/timeline": "timeline", "#/time": "time" }[hash] || "overview" };
  };

  function nav(current) {
    const link = (href, text, on, count, area) =>
      `<a href="${esc(href)}"${area ? ` data-area="${esc(area)}"` : ""}${on ? ' aria-current="page"' : ""}><span>${esc(text)}</span>${
        count === undefined ? "" : `<small aria-label="${count} open">${count}</small>`
      }</a>`;
    const open = (tasks) => tasks.filter((t) => t.status !== "done").length;
    const groups = D.menu();
    if (isAdmin()) {
      groups.set("Admin", [...(groups.get("Admin") ?? []), { href: "#/people", name: "People", on: current.view === "people" }, { href: "#/backups", name: "Backups", on: current.view === "backups" }]);
    }
    $("#nav").innerHTML =
      link("#/", "Overview", current.view === "overview") +
      D.top().map((a) => link(`#/${a.key}`, a.name, a === current.area, undefined, a.key)).join("") +
      link("#/mine", "My tasks", current.view === "mine", open(state.tasks.filter((t) => t.owner.toLowerCase() === me.name.toLowerCase()))) +
      link("#/tasks", "All tasks", current.view === "tasks", open(state.tasks)) +
      link("#/calendar", "Calendar", current.view === "calendar") +
      link("#/timeline", "Timeline", current.view === "timeline" && !current.id) +
      link("#/time", "Time", current.view === "time") +
      [...groups].map(([name, areas]) => `<details class="nav-group" data-group="${esc(name)}"${folded.has(name) && !areas.some((a) => a.on ?? a === current.area) ? "" : " open"}><summary>${esc(name)}</summary>${areas
        .map((a) => link(a.href ?? `#/${a.key}`, a.name, a.on ?? a === current.area)).join("")}</details>`).join("") +
      (state.projects.length
        ? `<select class="jump" aria-label="Go to a project">${options(
            [["", "Go to a project"], ...state.projects.map((p) => [p.id, p.name])], current.id || "")}</select>`
        : "") +
      `<div class="nav-projects"><h2>Projects</h2>${state.projects
        .map((p) => link(`#/p/${encodeURIComponent(p.id)}`, p.name, current.id === p.id, open(tasksOf(p.id))))
        .join("")}<button type="button" data-act="new-project">Add a project</button></div>`;
  }

  /* Groups of the menu that this person closed, in this browser */
  const folded = new Set(JSON.parse(localStorage.getItem("folded") ?? "[]"));
  $("#nav").addEventListener("toggle", ({ target }) => {
    if (target.open) folded.delete(target.dataset.group);
    else folded.add(target.dataset.group);
    localStorage.setItem("folded", JSON.stringify([...folded]));
  }, true);

  function bar(p) {
    return `<div class="bar" role="progressbar" aria-label="Tasks done" aria-valuenow="${p.percent}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p.percent}%"></i></div>`;
  }

  function taskRow(t) {
    const project = projectOf(t.projectId);
    return `<li class="row">
      <button type="button" class="row-title" data-act="edit-task" data-id="${esc(t.id)}">${esc(t.title)}</button>
      <span class="row-meta">${esc(project.name)}${t.owner ? `, ${esc(t.owner)}` : ""} ${waitsLabel(t)}</span>
      <span class="row-tags">${t.priority === "high" ? '<span class="chip high">High</span>' : ""}<span class="chip ${t.status}">${S.label(S.STATUSES, t.status)}</span></span>
      ${dueLabel(t) || '<span class="due none">No date</span>'}
    </li>`;
  }

  function overview() {
    if (!state.projects.length) {
      return `${D.overviewHtml()}<section class="hero blueprint first">
        <div><h1>Put your first project on the board</h1>
        <p>Add a project, break it into tasks, and move each one from to do to done.</p>
        <div class="actions"><button type="button" class="btn sheet" data-act="new-project">Add a project</button>
        ${isAdmin() ? '<button type="button" class="link" data-act="example">Try it with example projects</button>' : ""}</div></div>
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
    return `${problemNote()}<section class="hero blueprint">
        <div class="hero-top"><h1>${headline}</h1>
        <img src="assets/izi/izi-${late || ahead ? "working" : "sleepy"}.webp" width="256" height="256" alt="" /></div>
        <div class="dim" role="img" aria-label="${all.done} of ${all.total} tasks done">
          <div class="dim-track"><i style="width:${all.percent}%"></i></div>
          <span>${all.total ? `${all.done} of ${plural(all.total, "task")} done` : "No tasks yet"}</span>
        </div>
        <dl class="block">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      </section>
      ${D.overviewHtml()}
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
    const on = (day) => `${state.projects.filter((p) => p.due === day).map((p) => `<a class="event ends" href="#/p/${esc(encodeURIComponent(p.id))}">${esc(p.name)} due</a>`).join("")}${
      state.tasks.filter((t) => t.due === day).map((t) => `<button type="button" class="event ${S.isOverdue(t, now) ? "late" : t.status}" data-act="edit-task" data-id="${esc(t.id)}">${esc(t.title)}</button>`).join("")}`;
    return `<header class="page-head"><h1>${esc(monthName(month))}</h1><div class="actions">
        <button type="button" class="btn quiet" data-act="month" data-step="-1">Previous</button>
        <button type="button" class="btn quiet" data-act="month" data-step="0">This month</button>
        <button type="button" class="btn quiet" data-act="month" data-step="1">Next</button></div></header>
      <p class="hint">Choose a day to add a task on it.</p>
      ${monthHtml(month, { now, on, add: (day, spoken) => `data-act="new-task" data-status="todo" data-due="${day}" aria-label="Add a task due ${spoken}"`, none: "Nothing is due this month." })}`;
  }

  /* ---- Time ---- */
  const spentText = (t) => (t.estimate ? `${S.minutesText(t.spent)} of ${S.minutesText(t.estimate)}` : S.minutesText(t.spent));
  const sheet = { kind: "week", day: today(), person: undefined };
  const sheetPerson = () => (isAdmin() ? (sheet.person ?? "") : me.name);
  function timeView() {
    const { from, to, columns } = S.period(sheet.kind, sheet.day);
    const found = S.timesheet(state, columns, sheetPerson());
    const cell = (minutes) => `<td>${minutes ? S.minutesText(minutes) : ""}</td>`;
    const dayName = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
    const heads = columns.map(([a, b]) => (sheet.kind === "week" ? dayName(a) : a === b ? Number(a.slice(8)) : `${Number(a.slice(8))} to ${Number(b.slice(8))}`));
    const title = sheet.kind === "week" ? `${dateText(from)} to ${dateText(to)}`
      : new Date(`${from}T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const everyone = [...new Set([...state.people.filter((p) => p.active).map((p) => p.name), ...state.tasks.flatMap((t) => t.time.map((e) => e.by))])];
    const most = found.people[0]?.[1];
    return `<header class="page-head"><div><h1>Time</h1><p class="facts"><span>${esc(title)}</span><span>${S.minutesText(found.total)} in all</span></p></div><div class="actions">
        ${isAdmin() ? `<select id="sheet-person" aria-label="Person">${options([["", "Everyone"], ...everyone.map((n) => [n, n])], sheetPerson())}</select>` : ""}
        <div class="switch" role="group" aria-label="Period">${["week", "month"].map((k) => `<button type="button" data-act="sheet-kind" data-kind="${k}" aria-pressed="${k === sheet.kind}">${k === "week" ? "Week" : "Month"}</button>`).join("")}</div>
        <button type="button" class="btn quiet" data-act="sheet-step" data-step="-1">Previous</button>
        <button type="button" class="btn quiet" data-act="sheet-step" data-step="1">Next</button>
        <button type="button" class="btn primary" data-act="sheet-csv"${found.total ? "" : " disabled"}>Download</button></div></header>
      ${found.total ? `<div class="sheet-box" tabindex="0" role="region" aria-label="Timesheet"><table class="timesheet"><thead><tr><th scope="col">Task</th>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}<th scope="col">Total</th></tr></thead>
        ${found.groups.map((g) => `<tbody><tr class="sum"><th scope="rowgroup">${esc(g.project.name)}</th>${g.cells.map(cell).join("")}${cell(g.total)}</tr>
          ${g.rows.map((r) => `<tr><th scope="row"><button type="button" data-act="edit-task" data-id="${esc(r.task.id)}" data-tab="time">${esc(r.task.title)}</button></th>${r.cells.map(cell).join("")}${cell(r.total)}</tr>`).join("")}</tbody>`).join("")}
        <tfoot><tr><th scope="row">All</th>${found.cells.map(cell).join("")}${cell(found.total)}</tr></tfoot></table></div>
      ${isAdmin() && !sheetPerson() ? `<section class="group"><h2>By person</h2><ul class="rows load">${found.people.map(([name, minutes]) => `<li><button type="button" data-act="sheet-person" data-person="${esc(name)}">
        <span>${esc(name)}</span><span class="bar"><i style="width:${(minutes / most) * 100}%"></i></span><span>${S.minutesText(minutes)}</span></button></li>`).join("")}</ul></section>` : ""}`
        : '<p class="blank">No time here yet. Open a task and go to Time, to start a timer or to add time you already spent.</p>'}`;
  }
  function sheetCsv() {
    const { from, to, columns } = S.period(sheet.kind, sheet.day);
    const rows = S.timesheet(state, columns, sheetPerson()).entries.map((e) => {
      const p = projectOf(e.task.projectId);
      return [e.day, e.by, p.client, p.name, e.task.title, e.note, (e.minutes / 60).toFixed(2)];
    });
    download(csv([["Date", "Person", "Client", "Project", "Task", "Note", "Hours"], ...rows]), `time-${from}-to-${to}.csv`, "text/csv");
  }

  const elapsed = () => Math.max(0, Math.floor((Date.now() - Date.parse(timer.started)) / 60e3));
  const clock = () => `${Math.floor(elapsed() / 60)}:${String(elapsed() % 60).padStart(2, "0")}`;
  function showTimer() {
    const box = $("#timer");
    box.hidden = !timer;
    if (!timer) return;
    box.children[0].textContent = state.tasks.find((t) => t.id === timer.taskId)?.title ?? "A task that is not here any more";
    box.children[1].textContent = clock();
    if (editing?.id === timer.taskId) $("#timer-button").textContent = `Stop the timer, ${clock()}`;
  }
  setInterval(showTimer, 10000);
  /* Starts one on a task, or without a task, stops the one that runs. */
  const setTimer = (taskId) => inTurn(async () => {
    const res = await api("POST", "/api/timer", { taskId, day: today() });
    if (!res.ok) return timeError(res.error);
    take(res);
    showTimes();
    const { stopped } = res;
    if (!stopped) return;
    const task = state.tasks.find((t) => t.id === stopped.taskId);
    toast(!stopped.minutes ? "Timer stopped. Less than a minute is not counted."
      : `${stopped.tooLong ? "The timer ran for more than a day, so only 24h was added" : `${S.minutesText(stopped.minutes)} added`}${task ? ` to "${task.title}"` : ""}.`,
    task && stopped.minutes ? () => openForm("task", task, "time") : undefined, "Open");
  });
  /* In the open form if there is one, because it covers the messages at the bottom. */
  function timeError(words) {
    if ($("#task-dialog").open) $("#task-form .form-error").textContent = words;
    else toast(words);
    return words;
  }
  /* Time is saved right away, not with the rest of the form. */
  function showTimes() {
    if (!editing) return;
    const task = state.tasks.find((t) => t.id === editing.id);
    $("#time-later").hidden = Boolean(task);
    $("#time-now").hidden = !task;
    if (!task) return;
    const running = timer?.taskId === task.id;
    $("#timer-button").textContent = running ? `Stop the timer, ${clock()}` : "Start a timer";
    $("#timer-button").classList.toggle("running", running);
    $("#time-total").textContent = task.spent || task.estimate ? `${spentText(task)}${isAdmin() || task.time.reduce((a, e) => a + e.minutes, 0) === task.spent ? "" : ", by everyone"}` : "";
    $("#times").innerHTML = task.time.map((e) => `<li><div><b>${S.minutesText(e.minutes)}</b> ${esc(e.note)}<p>${esc(dateText(e.day))}, ${esc(e.by)}</p></div>
      <button type="button" data-act="remove-time" data-id="${e.id}" aria-label="Remove ${S.minutesText(e.minutes)} on ${esc(dateText(e.day))}">Remove</button></li>`).join("");
    countTabs();
  }
  /* Returns whether it went through; the form stays open if not. */
  async function addTime() {
    const [amount, day, note] = ["amount", "day", "note"].map((id) => $(`#time-${id}`));
    const minutes = S.parseMinutes(amount.value);
    const res = minutes
      ? await inTurn(() => api("POST", `/api/tasks/${encodeURIComponent(editing.id)}/time`, { minutes, day: day.value, note: note.value }))
      : { error: "Write the time like 1h 30m, 45m or 1:30." };
    if (!res.ok) {
      showTab("time");
      amount.focus();
      timeError(res.error);
      return false;
    }
    $("#task-form .form-error").textContent = "";
    amount.value = note.value = "";
    take(res);
    showTimes();
    return true;
  }
  $(".time-add").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
    event.preventDefault(); /* It would save and close the whole form. */
    addTime();
  });

  /* ---- Timeline ---- */
  const ZOOMS = { weeks: { width: 26, atLeast: 56 }, months: { width: 9, atLeast: 154 } }; /* Pixels for a day, and days to show */
  const line = { zoom: "weeks", finished: true };
  function datesText(t) {
    if (t.start && t.due && t.start !== t.due) return `${dateText(t.start)} to ${dateText(t.due)}, ${S.daysBetween(t.start, t.due) + 1} days`;
    return t.due ? `Due ${dateText(t.due)}` : t.start ? `Started ${dateText(t.start)}, no due date` : "No dates";
  }
  const waitsText = (t) => {
    const open = t.status === "done" ? [] : waitsFor(t);
    return open.length ? `Waits for ${open.map((other) => other.title).join(", ")}` : "";
  };
  const taskFacts = (t) => [datesText(t), S.label(S.STATUSES, t.status), S.isOverdue(t, today()) && "Overdue", t.owner, waitsText(t)].filter(Boolean);
  function timelineView(id) {
    if (id && !projectOf(id)) return projectView(id);
    const now = today();
    const { width, atLeast } = ZOOMS[line.zoom];
    const points = (D.load("/api/more/project-points", { tasks: true }).data?.rows ?? []).filter((m) => (!id || m.projectId === id) && (line.finished || m.status !== "done"));
    const plan = S.timeline(state, now, { projectId: id, finished: line.finished, atLeast, extra: points.map((m) => m.due) });
    const place = (at, length = 1) => `style="--at:${at};--len:${length}"`;
    const months = [];
    for (let at = 0; at < plan.days; at += 1) {
      const day = S.addDays(plan.from, at);
      if (at && !day.endsWith("-01")) continue;
      const [y, m] = day.split("-").map(Number);
      months.push({ at, name: new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }) });
    }
    months.forEach((m, i) => (m.length = (months[i + 1]?.at ?? plan.days) - m.at));
    const weeks = Array.from({ length: plan.days / 7 }, (_, i) => `<span ${place(i * 7)}>${Number(S.addDays(plan.from, i * 7).slice(8))}</span>`);
    const row = ({ task: t, at, length }) => {
      const late = S.isOverdue(t, now);
      return `<li><button type="button" class="g-name" data-act="edit-task" data-id="${esc(t.id)}">${esc(t.title)}<span class="sr-only">. ${esc(taskFacts(t).join(", "))}</span></button>
        <div class="g-lane" aria-hidden="true">${at === undefined ? '<em class="g-none">No dates</em>'
          : `<div class="g-bar ${t.status}${late ? " late" : ""}" data-act="edit-task" data-bar="${esc(t.id)}" ${place(at, length)}><i data-part="start"></i><i data-part="due"></i></div>
             <em ${place(at + length)}>${esc([[late && "Overdue", t.owner].filter(Boolean).join(", "), waitsText(t)].filter(Boolean).join(". "))}</em>`}</div></li>`;
    };
    /* A milestone is a diamond on its day, under the tasks of its project. */
    const point = (m) => {
      const [reached, late] = [m.status === "done", m.status !== "done" && m.due < now];
      const at = S.daysBetween(plan.from, m.due);
      return `<li class="g-point"><a class="g-name" href="${D.hrefOf("milestones", m.id)}">${esc(m.title)}<span class="sr-only">. Milestone, ${esc(dateText(m.due))}${late ? ", late" : reached ? ", reached" : ""}</span></a>
        <div class="g-lane" aria-hidden="true"><i class="g-mark${reached ? " done" : late ? " late" : ""}" ${place(at)}></i><em ${place(at + 1)}>${esc(dateText(m.due))}${late ? ", late" : ""}</em></div></li>`;
    };
    const pointsOf = (projectId) => points.filter((m) => m.projectId === projectId);
    const shown = plan.groups.filter((g) => g.rows.length || g.due !== undefined || pointsOf(g.project.id).length);
    return `<header class="page-head"><h1>Timeline</h1><div class="actions">
        <select id="line-project" aria-label="Project">${options([["", "All projects"], ...state.projects.map((p) => [p.id, p.name])], id ?? "")}</select>
        <div class="switch" role="group" aria-label="Zoom">${Object.keys(ZOOMS).map((z) => `<button type="button" data-act="zoom" data-zoom="${z}" aria-pressed="${z === line.zoom}">${z === "weeks" ? "Weeks" : "Months"}</button>`).join("")}</div>
        <button type="button" class="btn quiet" data-act="line-today">Today</button></div></header>
      ${shown.length ? `<div class="gantt" tabindex="0" role="region" aria-label="Timeline, scrolls sideways" data-from="${plan.from}" data-key="${esc(`${line.zoom} ${id ?? ""}`)}" style="--day:${width}px;--days:${plan.days};--today:${plan.today}">
        <div class="g-head" aria-hidden="true"><div class="g-name"></div><div class="g-lane"><div>${months.map((m) => `<b ${place(m.at, m.length)}><span>${esc(m.name)}</span></b>`).join("")}</div><div>${weeks.join("")}</div></div></div>
        ${shown.map(({ project: p, rows, due }) => `<section><h2><a class="g-name" href="#/p/${esc(encodeURIComponent(p.id))}">${esc(p.name)}</a>
          <span class="g-lane">${due === undefined ? "" : `<i class="g-end" ${place(due)}></i><em ${place(due + 1)}>Project due ${esc(dateText(p.due))}</em>`}</span></h2>
          <ul>${rows.map(row).join("")}${pointsOf(p.id).map(point).join("")}</ul></section>`).join("")}
        <div class="g-today" aria-hidden="true"></div></div>
      <div class="g-key"><ul>${S.STATUSES.map(([key, name]) => `<li><i class="g-bar ${key}"></i>${name}</li>`).join("")}<li><i class="g-bar doing late"></i>Overdue</li>${points.length ? '<li><i class="g-mark"></i>Milestone</li>' : ""}<li><i class="g-now"></i>Today</li></ul>
        <button type="button" class="link" data-act="line-finished">${line.finished ? "Hide" : "Show"} finished tasks</button></div>
      <p class="hint after mouse-only">Drag a bar to move a task. Drag either end to change when it starts or is due.</p>`
        : '<p class="blank">Nothing has a date yet. Give a task a start or due date and it appears here.</p>'}`;
  }
  /* The page is rebuilt on every change; this puts the timeline back where it was, or at today the first time. */
  const linePlace = () => {
    const el = $(".gantt");
    return el && { key: el.dataset.key, from: el.dataset.from, left: el.scrollLeft, top: el.scrollTop };
  };
  function putLine(was) {
    const el = $(".gantt");
    if (!el) return;
    const { width } = ZOOMS[line.zoom];
    if (was?.key === el.dataset.key) {
      el.scrollLeft = was.left + S.daysBetween(el.dataset.from, was.from) * width;
      el.scrollTop = was.top;
    } else el.scrollLeft = S.daysBetween(el.dataset.from, today()) * width - 140;
  }
  const tip = $("#tip");
  function showTip(bar, t) {
    tip.innerHTML = `<b>${esc(t.title)}</b>${taskFacts(t).map((f) => `<span>${esc(f)}</span>`).join("")}`;
    tip.hidden = false;
    const box = bar.getBoundingClientRect();
    const middle = Math.max($(".gantt").getBoundingClientRect().left, box.left) + 12;
    tip.style.left = `${Math.max(8, Math.min(middle, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${box.top - tip.offsetHeight - 8 > 0 ? box.top - tip.offsetHeight - 8 : box.bottom + 8}px`;
  }
  const taskOfBar = (bar) => state.tasks.find((t) => t.id === bar.dataset.bar);
  main.addEventListener("pointerover", (event) => {
    const bar = event.target.closest("[data-bar]");
    if (dragged) return;
    if (bar) showTip(bar, taskOfBar(bar));
    else tip.hidden = true;
  });
  main.addEventListener("pointerleave", () => (tip.hidden = !dragged));
  main.addEventListener("scroll", () => (tip.hidden = true), true);
  /* With a finger, dragging scrolls the timeline, so there the form is the way to change dates. */
  main.addEventListener("pointerdown", (event) => {
    const bar = event.target.closest("[data-bar]");
    if (!bar || event.button || event.pointerType === "touch") return;
    event.preventDefault();
    const task = taskOfBar(bar);
    const part = event.target.dataset.part ?? "move";
    const { from } = $(".gantt").dataset;
    let days = 0;
    let moved = task;
    dragged = task.id;
    bar.setPointerCapture(event.pointerId);
    const move = ({ clientX }) => {
      days = Math.round((clientX - event.clientX) / ZOOMS[line.zoom].width);
      moved = days ? S.reschedule(task, part, days, today()) : task;
      const [first, last] = S.span(moved, today());
      bar.style.setProperty("--at", S.daysBetween(from, first));
      bar.style.setProperty("--len", S.daysBetween(first, last) + 1);
      bar.classList.toggle("moving", moved !== task);
      showTip(bar, moved);
    };
    const end = ({ type }) => {
      bar.removeEventListener("pointermove", move);
      dragged = null;
      tip.hidden = true;
      if (type === "pointerup" && moved !== task) {
        ignoreClick = true;
        setTimeout(() => (ignoreClick = false));
        const { start, due } = moved;
        commit((now) => {
          const latest = now.tasks.find((t) => t.id === task.id);
          return latest ? S.saveTask(now, { ...latest, start, due }) : now;
        }, `${task.title}: ${datesText(moved)}.`);
      } else if (moved !== task) render();
      if (stale) inTurn(load);
      stale = false;
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end, { once: true });
    bar.addEventListener("pointercancel", end, { once: true });
  });
  let ignoreClick = false; /* The one that follows a drag */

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
        <p>Owners, notes, comments, files, links, priorities and time are left out.</p></div>
      <article class="report"><p>Progress report, ${esc(dateText(today()))}</p><h1>${esc(p.name)}</h1>
        <p class="facts">${[p.client, S.label(S.PHASES, p.phase), p.due && `Due ${dateText(p.due)}`].filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join("")}</p>
        ${p.about ? `<p class="about">${esc(p.about)}</p>` : ""}
        <div class="overall">${bar(done)}<span>${done.total ? `${done.done} of ${done.total} done` : "No tasks yet"}</span></div>
        ${D.reportParts?.(id) ?? ""}
        ${part("Finished", ["done"])}${part("Under way", ["doing", "review"])}${part("Coming up", ["todo"])}
        <footer>IzipCore</footer></article>`;
  }

  function projectCard(p) {
    const tasks = tasksOf(p.id);
    const done = S.progress(tasks);
    const late = tasks.filter((t) => S.isOverdue(t, today())).length;
    return `<a class="card" href="#/p/${esc(encodeURIComponent(p.id))}">
      <span><span class="chip ${p.phase}">${S.label(S.PHASES, p.phase)}</span>${p.people ? ' <span class="chip">Limited</span>' : ""}</span>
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
    const facts = [p.client, S.label(S.PHASES, p.phase), p.due && `Due ${dateText(p.due)}`, p.people && `Seen by ${seenBy(p.people)}`].filter(Boolean);
    return `<header class="page-head"><div><h1>${esc(p.name)}</h1>
        <p class="facts">${facts.map((f) => `<span>${esc(f)}</span>`).join("")}</p>
        ${p.about ? `<p class="about">${esc(p.about)}</p>` : ""}</div>
        <div class="actions"><a class="btn quiet" href="#/timeline/${esc(encodeURIComponent(id))}">Timeline</a>
        <a class="btn quiet" href="#/r/${esc(encodeURIComponent(id))}">Client report</a>
        <button type="button" class="btn quiet" data-act="edit-project" data-id="${esc(id)}">Edit project</button>
        <button type="button" class="btn primary" data-act="new-task" data-status="todo">Add a task</button></div></header>
      ${D.projectBar?.(p) ?? ""}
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

  const seenBy = (ids) => {
    if (!ids) return "everyone";
    const people = state.people.filter((p) => p.active && p.role !== "admin" && ids.includes(p.id)).map((p) => p.name);
    return people.length ? new Intl.ListFormat("en").format([...people, "admins"]) : "admins only";
  };

  function boardCard(t) {
    return `<li class="task" draggable="true" data-task="${esc(t.id)}">
      <button type="button" class="task-title" data-act="edit-task" data-id="${esc(t.id)}">${esc(t.title)}</button>
      ${t.notes ? `<p>${esc(t.notes)}</p>` : ""}
      <div class="task-meta">${t.priority === "medium" ? "" : `<span class="chip ${t.priority}">${S.label(S.PRIORITIES, t.priority)}</span>`}
        ${dueLabel(t)}${waitsLabel(t)}${t.owner ? `<span class="owner">${esc(t.owner)}</span>` : ""}
        ${t.checklist.length ? `<span class="owner">${t.checklist.filter((i) => i.done).length} of ${t.checklist.length} checked</span>` : ""}
        ${t.log.some((e) => e.comment) ? `<span class="owner">${plural(t.log.filter((e) => e.comment).length, "comment")}</span>` : ""}
        ${t.files.length ? `<span class="owner">${plural(t.files.length, "file")}</span>` : ""}
        ${t.spent || t.estimate ? `<span class="${t.estimate && t.spent > t.estimate ? "due late" : "owner"}">${spentText(t)}</span>` : ""}
        ${t.repeat ? `<span class="owner">${S.label(S.REPEATS, t.repeat)}</span>` : ""}
        ${t.links.map((l) => `<a href="${esc(l)}" target="_blank" rel="noopener noreferrer">${esc(new URL(l).hostname)}</a>`).join("")}</div>
      <select data-move="${esc(t.id)}" aria-label="Status of ${esc(t.title)}">${options(S.STATUSES, t.status)}</select>
    </li>`;
  }

  function mineView() {
    const groups = S.tasksFor(state.tasks, me.name, today());
    return `<header class="page-head"><h1>My tasks</h1>
        <div class="actions"><button type="button" class="btn primary" data-act="new-task" data-status="todo" data-owner="${esc(me.name)}">Add a task for me</button></div></header>
      ${groups.length
        ? groups.map((g) => `<section class="group"><h2>${g.label} <small>${g.tasks.length}</small></h2><ul class="rows">${g.tasks.map(taskRow).join("")}</ul></section>`).join("")
        : `<p class="blank">Nothing is waiting for you. Tasks appear here when their owner is ${esc(me.name)}.</p>`}`;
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

  const positionNames = (p) => state.positions.filter(({ key }) => p.positions.includes(key)).map(({ name }) => name).join(", ");
  function peopleView() {
    return `<header class="page-head"><h1>People</h1><div class="actions">
        <button type="button" class="btn primary" data-act="new-person">Add a person</button></div></header>
      ${state.people.filter((p) => p.active && p.role === "admin").length < 2 ? `<p class="alert soft"><b>You are the only admin.</b> Make someone you trust an admin too, so that one of you can reset the other's password.</p>` : ""}
      <ul class="rows people everyone">${state.people.map((p) => `<li class="${p.active ? "" : "off"}">
        <div><b>${esc(p.name)}</b><p>${esc(p.email)}</p></div>
        <button type="button" data-act="positions" data-id="${p.id}" aria-label="Positions of ${esc(p.name)}">${esc(positionNames(p) || "Give a position")}</button>
        ${p.id === me.id ? `<p>You, ${p.role}</p>` : p.active
          ? `<select data-role="${p.id}" aria-label="Role of ${esc(p.name)}">${options([["member", "Member"], ["admin", "Admin"]], p.role)}</select>
             <button type="button" data-act="reset-person" data-id="${p.id}">Reset password</button>
             <button type="button" class="off-button" data-act="person-off" data-id="${p.id}">Remove access</button>`
          : `<p>No access</p><button type="button" data-act="person-on" data-id="${p.id}">Give access back</button>`}</li>`).join("")}</ul>`;
  }

  /* ---- Backups ---- */
  let backupInfo = null; /* Not part of the state: loaded when the page is opened */
  let backupProblem = "";
  const KINDS = { auto: "Daily", manual: "Made by an admin", "before-restore": "Made before a restore" };
  function problemNote() {
    return backupProblem
      ? `<p class="alert" role="alert"><b>Backups need a look.</b> ${esc(backupProblem)}</p>` : "";
  }
  function backupsView() {
    if (!backupInfo) loadBackups();
    const { backups = [] } = backupInfo ?? {};
    const last = backups[0];
    return `<header class="page-head"><div><h1>Backups</h1>
        <p class="about">${!backupInfo ? "Loading" : last ? `Last one ${esc(whenText(last.at))}.` : "None yet."}</p></div>
        <div class="actions"><button type="button" class="btn primary" data-act="backup-now">Back up now</button></div></header>
      ${problemNote()}
      ${last ? `<p class="alert soft"><b>These are in the same database as the tracker.</b> They undo mistakes, but if the database itself is lost, so are they. Download one now and then, and keep it somewhere else.</p>` : ""}
      ${backups.length ? `<ul class="rows people">${backups.map((b) => `<li>
        <div><b>${esc(whenText(b.at))}</b><p>${KINDS[b.kind]}</p></div><p>${sizeText(b.size)}</p>
        <a href="/api/backups/${b.id}" download>Download</a>
        <button type="button" data-act="restore" data-id="${b.id}">Restore</button></li>`).join("")}</ul>` : ""}
      <p class="hint after">One is made every day. The newest of each of the last 7 days, 4 weeks and 6 months is kept. They hold everything, accounts included, so keep downloads private.</p>`;
  }
  async function loadBackups(method = "GET") {
    const res = await api(method, "/api/backups");
    if (!res.ok) return toast(res.error);
    backupInfo = res;
    if (method === "POST") backupProblem = "";
    if (route().view === "backups") render();
    return res;
  }
  $("#restore-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const res = await sending(form, () => inTurn(async () => {
      const done = await api("POST", `/api/backups/${form.dataset.id}/restore`);
      if (done.ok) {
        backupInfo = null;
        take(done);
      }
      return done;
    }));
    if (settle(form, res)) toast(`Restored the backup from ${whenText(form.dataset.at)}.`);
  });

  /* ---- Before the tracker: first set-up, signing in, choosing a password ---- */
  const GATES = {
    login: {
      title: "Sign in", button: "Sign in", path: "/api/login",
      text: "Use the email and password for your tracker account.",
      fields: [["email", "Email", "email", "username"], ["password", "Password", "password", "current-password"]],
    },
    setup: {
      title: "Set up the tracker", button: "Create the admin account", path: "/api/setup",
      text: "This first account is the admin. You add everyone else after this.",
      fields: [["name", "Your name", "text", "name"], ["email", "Email", "email", "username"],
        ["password", "Password, 8 or more characters", "password", "new-password"], ["code", "Setup code", "text", "off"]],
    },
    password: {
      title: "Choose your password", button: "Save and continue", path: "/api/password",
      text: "The one you were given was only for the first time.",
      fields: [["current", "The password you were given", "password", "current-password"], ["next", "New password, 8 or more characters", "password", "new-password"]],
    },
  };
  function gateView() {
    if (gate === "loading") return "";
    if (gate === "file") {
      return `<section class="hero blueprint first"><div><h1>Open the tracker at its own address</h1>
        <p>Projects are in a shared database now, so this file does nothing by itself. Projects from before can still be exported here, and imported there.</p>
        <div class="actions">${localStorage.getItem(KEY) ? '<button type="button" class="btn sheet" data-act="export-old">Export the projects saved in this browser</button>' : ""}</div></div></section>`;
    }
    if (gate === "offline") {
      return `<section class="hero blueprint first"><div><h1>The server is not answering</h1><p>${esc(offlineWords)} This page tries again every few seconds.</p>
        <button type="button" class="btn sheet" data-act="reload">Try again</button></div></section>`;
    }
    const { title, text, fields, button } = GATES[gate];
    const code = location.hash.startsWith("#/setup/") ? location.hash.slice(8) : "";
    return `<form id="gate-form" class="hero blueprint first"><div><h1>${title}</h1><p>${text}</p>
        <div class="specs two">${fields.map(([name, label, type, fill]) =>
          `<label>${label} <input name="${name}" type="${type}" autocomplete="${fill}" required${name === "next" || (gate === "setup" && name === "password") ? ' minlength="8"' : ""} value="${name === "code" ? esc(code) : ""}" /></label>`).join("")}</div>
        <p class="gate-error" role="alert"></p>
        <button type="submit" class="btn sheet">${button}</button>
        ${gate === "login" ? `<details><summary>Forgot your password?</summary><p>Ask an admin to reset it under People. If you are the only admin, whoever set the tracker up can run <b>npm run recover</b>. The README says how.</p></details>` : ""}</div>
        <img src="assets/izi/izi-${gate === "login" ? "developer" : "superhero"}.webp" width="440" height="440" alt="" /></form>`;
  }

  function render() {
    document.body.classList.toggle("gated", Boolean(gate));
    if (gate) {
      document.title = `${GATES[gate]?.title ?? "Project Tracker"} | IzipCore Project Tracker`;
      /* Leave the form alone when only a background check brought us here again. */
      if (!$("#gate-form") || $("#gate-form").dataset.gate !== gate) {
        main.innerHTML = gateView();
        const form = $("#gate-form");
        if (form) {
          form.dataset.gate = gate;
          $("input", form).focus();
        }
      }
      return;
    }
    $("#who").textContent = `Signed in as ${me.name}`;
    $("#import").hidden = !isAdmin();
    const current = route();
    const putBack = remember(main);
    nav(current);
    const count = unseen().length;
    $("#bell-count").textContent = count || "";
    navigator.setAppBadge?.(count).catch(() => {}); /* On the icon, once installed */
    $("#bell").setAttribute("aria-label", count ? `Notifications, ${count} unread` : "Notifications");
    if (current.view === "inbox") $("#bell").setAttribute("aria-current", "page");
    else $("#bell").removeAttribute("aria-current");
    /* An owner whose last task went away is no longer in the menu, so stop filtering by them. */
    if (filters.owner.startsWith("is:") && !S.owners(state).includes(filters.owner.slice(3))) filters.owner = "";
    const views = { project: projectView, report: reportView, inbox: inboxView, mine: mineView, tasks: tasksView, calendar: calendarView, timeline: timelineView, time: timeView, people: peopleView, backups: backupsView, overview };
    const place = linePlace();
    tip.hidden = true;
    main.innerHTML = current.view === "desk" ? D.view(current) : views[current.view](current.id);
    D.drawn(main);
    putLine(place);
    document.title = `${count ? `(${count}) ` : ""}${current.view === "overview" ? "Overview" : ($("h1", main)?.textContent ?? current.area.name)} | IzipCore Project Tracker`;
    putBack();
    D.showCurrent(main);
  }

  /* ---- Dialogs ---- */
  const picks = (form, name, pairs) => {
    $(`[data-picks="${name}"]`, form).innerHTML = pairs
      .map(([k, v]) => `<label><input type="radio" name="${name}" value="${k}" /><span>${v}</span></label>`)
      .join("");
  };
  const tabs = [...$("#task-form").querySelectorAll('[role="tab"]')];
  function showTab(name) {
    for (const tab of tabs) {
      const on = tab.id === `tab-${name}`;
      tab.setAttribute("aria-selected", on);
      tab.tabIndex = on ? 0 : -1;
      $(`#${tab.getAttribute("aria-controls")}`).hidden = !on;
    }
  }
  $("#task-form .tabs").addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(event.target) + step + tabs.length) % tabs.length];
    showTab(next.id.slice(4));
    next.focus();
  });
  /* What the closed tabs hold, so nothing in them goes unnoticed. */
  /* What this task can wait for: the other tasks of the project that is chosen. Those done are at the end. */
  function showNeeds(chosen) {
    const project = $("#task-form").elements.projectId.value;
    const others = tasksOf(project).filter((t) => t.id !== editing.id).sort((a, b) => (a.status === "done") - (b.status === "done"));
    $("#needs").innerHTML = others.map((t) => `<li><label><input type="checkbox" value="${esc(t.id)}"${chosen.includes(t.id) ? " checked" : ""} /><span>${esc(t.title)}</span><small>${esc(S.label(S.STATUSES, t.status))}</small></label></li>`).join("");
    $("#no-needs").hidden = Boolean(others.length);
  }
  const chosenNeeds = () => [...$("#needs").querySelectorAll("input:checked")].map((box) => box.value);
  function countTabs() {
    const items = [...$("#checklist").children].filter((li) => li.children[1].value.trim());
    $("#tab-needs small").textContent = chosenNeeds().length || "";
    const links = $("#task-form").elements.links.value.split("\n").filter((l) => l.trim()).length;
    const comments = (editing.log || []).filter((e) => e.comment).length;
    $("#tab-checklist small").textContent = items.length
      ? `${items.filter((li) => li.children[0].checked).length}/${items.length}` : "";
    $("#tab-links small").textContent = links + shownFiles().length || "";
    $("#tab-activity small").textContent = comments || "";
    const { spent } = state.tasks.find((t) => t.id === editing.id) ?? {};
    $("#tab-time small").textContent = spent ? S.minutesText(spent) : "";
  }
  $("#task-form").addEventListener("input", countTabs);
  $("#task-form").elements.projectId.addEventListener("change", () => {
    showNeeds(chosenNeeds());
    countTabs();
  });
  $("#task-form").elements.start.addEventListener("input", ({ target }) => ($("#task-form").elements.due.min = target.value));

  let editing = null;
  function openForm(kind, row, tab = "notes") {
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
      $("#access-field").hidden = !isAdmin();
      const chosen = row.people ?? null;
      const others = state.people.filter((p) => p.active && p.role !== "admin");
      $("#access").innerHTML = [["", "Everyone"], ...others.map((p) => [p.id, p.name])]
        .map(([id, name]) => `<label><input type="checkbox" value="${id}"${(id ? chosen?.includes(id) : !chosen) ? " checked" : ""} /><span>${esc(name)}</span></label>`).join("");
      $("#access-words").textContent = seenBy(chosen);
    } else {
      form.elements.repeat.innerHTML = options(S.REPEATS);
      $("#owners").innerHTML = [...new Set([...names(projectOf(row.projectId)), ...S.owners(state)])].map((o) => `<option value="${esc(o)}"></option>`).join("");
      $("#checklist").replaceChildren();
      for (const item of row.checklist || []) addItem(item);
      showLog();
      form.elements.projectId.innerHTML = options(state.projects.map((p) => [p.id, p.name]));
      picks(form, "status", S.STATUSES);
      picks(form, "priority", S.PRIORITIES);
    }
    for (const field of form.elements) {
      if (field.type === "radio") field.checked = field.value === row[field.name];
      else if (field.name) field.value = field.name === "links" ? (row.links || []).join("\n") : field.name === "estimate" ? (row.estimate ? S.minutesText(row.estimate) : "") : (row[field.name] ?? "");
    }
    if (kind === "task") {
      form.elements.due.min = form.elements.start.value;
      showNeeds(row.needs ?? []);
      showTab(tab);
      countTabs();
      naming.close();
    }
    form.elements.links?.setCustomValidity("");
    form.elements.estimate?.setCustomValidity("");
    $("h2", dialog).textContent = `${row.id ? "Edit" : "Add a"} ${kind}`;
    $(".danger", dialog).hidden = !row.id || (kind === "project" && !isAdmin());
    $(".form-error", dialog).textContent = "";
    removed = [];
    newFiles = [];
    goneFiles = [];
    if (kind === "task") {
      showFiles();
      $("#time-amount").value = $("#time-note").value = "";
      $("#time-day").value = today();
      showTimes();
    }
    dialog.showModal();
    /* Browsers may scroll a long name to its end; start at the beginning. */
    $(".name", dialog).setSelectionRange(0, 0);
    $(".name", dialog).scrollLeft = 0;
    if (kind === "task" && row.id) markSeen({ taskId: row.id });
  }

  /* "Everyone" and the people under it exclude each other. With nothing chosen, only admins see it. */
  function chosenPeople() {
    const [all, ...people] = $("#access").querySelectorAll("input");
    return all.checked ? null : people.filter((box) => box.checked).map((box) => Number(box.value));
  }
  $("#access").addEventListener("change", ({ target }) => {
    const [all, ...people] = $("#access").querySelectorAll("input");
    if (target !== all) all.checked = false;
    else if (all.checked) for (const box of people) box.checked = false;
    $("#access-words").textContent = seenBy(chosenPeople());
  });

  const commentBox = $("#task-form").elements.comment;
  const naming = mentions(commentBox, $("#mentions"), () => names(projectOf($("#task-form").elements.projectId.value)).filter((n) => n !== me.name));

  /* ---- Files. Like the rest of the form, they are added and removed when the task is saved. ---- */
  const FILE_LIMIT = 10 * 1024 * 1024;
  let newFiles = [];
  let goneFiles = [];
  const shownFiles = () => [...(editing.files || []).filter((f) => !goneFiles.includes(f.id)), ...newFiles];
  function showFiles() {
    $("#files").innerHTML = shownFiles()
      .map((f) => {
        const waiting = f instanceof File;
        const name = waiting ? `<b>${esc(f.name)}</b>` : `<a href="/api/files/${f.id}" ${/\.(png|jpe?g|gif|webp)$/i.test(f.name) ? 'target="_blank" rel="noopener"' : "download"}>${esc(f.name)}</a>`;
        const remove = waiting || f.mine || isAdmin()
          ? `<button type="button" data-act="remove-file" ${waiting ? `data-new="${newFiles.indexOf(f)}"` : `data-id="${f.id}"`} aria-label="Remove ${esc(f.name)}">Remove</button>` : "";
        return `<li><div>${name}<p>${sizeText(f.size)}, ${waiting ? "added when you save" : esc(f.by)}</p></div>${remove}</li>`;
      })
      .join("");
  }
  $("#new-files").addEventListener("change", (event) => {
    const picked = [...event.target.files];
    event.target.value = "";
    const big = picked.filter((f) => f.size > FILE_LIMIT).map((f) => f.name);
    newFiles.push(...picked.filter((f) => f.size <= FILE_LIMIT));
    $("#task-form .form-error").textContent = big.length ? `Over 10 MB, so not added: ${big.join(", ")}.` : "";
    showFiles();
    countTabs();
  });
  /* Large files go in parts, because the server takes at most this much at once. `owner` is the address of what gets it. */
  const PART = 4 * 1024 * 1024;
  async function sendFile(owner, file) {
    if (file.size > FILE_LIMIT) return { ok: false, error: "The limit is 10 MB." };
    let upload = "";
    let from = 0;
    for (; file.size - from > PART; from += PART) {
      const res = await api("POST", `/api/uploads${upload && `/${upload}`}`, file.slice(from, from + PART));
      if (!res.ok) return res;
      upload = res.id;
    }
    return api("POST", `${owner}/files?name=${encodeURIComponent(file.name)}&upload=${upload}`, file.slice(from));
  }
  /* Returns what went wrong, if anything. What was not sent stays in the form for another try. */
  async function sendFiles(taskId) {
    for (const id of [...goneFiles]) {
      const res = await api("DELETE", `/api/files/${id}`);
      if (!res.ok) return res.error;
      goneFiles = goneFiles.filter((gone) => gone !== id);
    }
    for (const file of [...newFiles]) {
      const res = await sendFile(`/api/tasks/${encodeURIComponent(taskId)}`, file);
      if (!res.ok) return `The task is saved, but "${file.name}" was not added. ${res.error}`;
      newFiles = newFiles.filter((f) => f !== file);
    }
    return "";
  }

  let removed = []; /* Comments taken off in the open form */
  const FIELDS = { title: "Name", projectId: "Project", status: "Status", owner: "Owner", priority: "Priority", start: "Start date", due: "Due date", estimate: "Estimate", repeat: "Repeat" };
  function logText({ field, from, to }) {
    if (field === "created") return "Task added";
    if (field === "file") return to ? `File added: ${to}` : `File removed: ${from}`;
    const pairs = { status: S.STATUSES, priority: S.PRIORITIES, repeat: S.REPEATS }[field];
    const show = (value) => (pairs ? S.label(pairs, value) : value ? (["start", "due"].includes(field) ? dateText(value) : value) : "none");
    return `${FIELDS[field]} changed from ${show(from)} to ${show(to)}`;
  }
  function showLog() {
    const log = editing.log || [];
    $("#log").innerHTML = log
      .map((entry, i) => {
        const when = new Date(entry.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        return `<li${entry.comment ? ' class="comment"' : ""}><p>${entry.comment ? commentHtml(entry.comment, names()) : esc(logText(entry))}</p>
          <div><span>${entry.by ? `<b>${esc(entry.by)}</b>, ` : ""}<time datetime="${esc(entry.at)}">${esc(when)}</time></span>${entry.comment && (entry.mine || isAdmin()) ? `<button type="button" data-act="remove-comment" data-at="${i}">Remove</button>` : ""}</div></li>`;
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
  for (const name of ["links", "estimate"]) {
    $("#task-form").elements[name].addEventListener("input", (event) => event.target.setCustomValidity(""));
  }
  for (const kind of ["project", "task"]) {
    const form = $(`#${kind}-form`);
    const nameField = kind === "project" ? form.elements.name : form.elements.namedItem("title");
    nameField.addEventListener("input", () => nameField.setCustomValidity(""));
    form.addEventListener("submit", async (event) => {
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
        row.estimate = S.parseMinutes(row.estimate);
        if (!row.estimate && form.elements.estimate.value.trim()) {
          form.elements.estimate.setCustomValidity("Write it like 2h 30m, 45m or 1:30.");
          form.elements.estimate.reportValidity();
          return;
        }
        /* Time that was typed but not added yet */
        if ($("#time-amount").value.trim() && !(await addTime())) return;
        row.checklist = [...$("#checklist").children].map((li) => ({ done: li.children[0].checked, text: li.children[1].value }));
        row.needs = chosenNeeds();
        row.id = editing.id || S.newId();
        const res = await sending(form, async () => {
          const saved = await saveRow("tasks", row, (values) =>
            commit((now) => S.saveTask(now, values), repeatMessage, { quiet: true, removeComments: removed }));
          if (!saved.ok || !(newFiles.length + goneFiles.length)) return saved;
          const error = await sendFiles(row.id);
          await inTurn(load);
          if (!error) return saved;
          /* The task itself went through, so saving again must not repeat the comment. */
          editing = state.tasks.find((t) => t.id === row.id) ?? editing;
          form.elements.comment.value = "";
          removed = [];
          showLog();
          showFiles();
          countTabs();
          showTab("links");
          return { ok: false, error };
        });
        return settle(form, res);
      }
      const id = row.id || S.newId();
      if (isAdmin()) row.people = chosenPeople();
      const res = await sending(form, () => saveRow("projects", { ...row, id }, (values) =>
        commit((now) => {
          const next = S.saveProject(now, values);
          return row.id ? next : S.startFrom(next, id, row.from);
        }, undefined, { quiet: true })));
      if (settle(form, res) && !row.id) location.hash = `#/p/${encodeURIComponent(id)}`;
    });
  }

  /* Saves what is in a form. When someone else saved the same row while it was open, both changes are kept if they
     are about different things. */
  async function saveRow(key, row, save) {
    const base = editing;
    let res = await save(row);
    for (let tries = 0; res.status === 409 && tries < 3; tries++) {
      const merged = S.merge(base.id && base, row, state[key].find((r) => r.id === base.id));
      if (!merged) break;
      res = await save(merged);
    }
    return res;
  }
  /* Stops a second click while the first is on its way. */
  async function sending(form, work) {
    const button = $('[type="submit"]', form);
    if (button.disabled) return { ok: false };
    button.disabled = true;
    const res = await work();
    button.disabled = false;
    return res;
  }
  /* Closes the form once it is saved. If not, it stays open with everything typed in it. */
  function settle(form, res) {
    if (res.ok) {
      form.closest("dialog").close();
      return true;
    }
    let words = res.error ?? "";
    if (res.status === 409 && ["project-form", "task-form"].includes(form.id)) {
      const latest = [...state.projects, ...state.tasks].find((row) => row.id === editing.id);
      if (latest) {
        editing = { ...editing, version: latest.version, log: latest.log };
        words += " What you typed is still here. Save again to replace their version, or cancel to see it.";
      } else {
        editing = { ...editing, id: undefined, version: 0, log: [] };
        words += " Save again to add it as a new one.";
      }
    }
    $(".form-error", form).textContent = words;
    return false;
  }

  /* A finished repeating task adds its next one; say so, because it may be out of sight. */
  function repeatMessage(before, next) {
    const known = new Set(before.tasks.map((t) => t.id));
    const added = next.tasks.filter((t) => !known.has(t.id)).at(-1);
    const repeated = added?.repeat && added.status === "todo" && next.tasks.some((t) => t.id !== added.id && t.title === added.title && t.status === "done" && before.tasks.find((o) => o.id === t.id)?.status !== "done");
    return repeated ? `Done. The next one is due ${dateText(added.due)}.` : undefined;
  }

  /* ---- Signing in, and people ---- */
  main.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (form.id !== "gate-form") return D.onSubmit(event);
    const res = await sending(form, () => api("POST", GATES[gate].path, Object.fromEntries(new FormData(form))));
    if (!res.ok) {
      if (res.error) $(".gate-error", form).textContent = res.error;
      return;
    }
    if (location.hash.startsWith("#/setup/")) history.replaceState(null, "", "#/");
    inTurn(load);
  });
  $("#password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const res = await sending(form, () => api("POST", "/api/password", Object.fromEntries(new FormData(form))));
    if (settle(form, res)) toast("Password changed. Your other devices are signed out.");
  });
  $("#person-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const person = Object.fromEntries(new FormData(form));
    const res = await sending(form, () => api("POST", "/api/people", person));
    if (settle(form, res)) showPassword(person.name, res.password);
  });
  /* Something that is shown only once, to copy */
  function showSecret(heading, secret, words) {
    $("#secret-heading").textContent = heading;
    $("#secret").textContent = secret;
    $("#secret-words").textContent = words;
    $("#secret-dialog").showModal();
  }
  const showPassword = (name, password) => showSecret(`Temporary password for ${name}`, password, "Send it to them privately. It is shown only now, and they choose their own when they sign in.");
  async function changePerson(id, change, message) {
    const res = await api("PATCH", `/api/people/${id}`, change);
    await inTurn(load);
    if (!res.ok || message) toast(res.error ?? message);
    return res;
  }
  const personOf = (el) => state.people.find((p) => p.id === Number(el.dataset.id));

  const downloadJson = (content) => download(content, `project-tracker-${today()}.json`, "application/json");

  /* ---- Actions ---- */
  const actions = {
    "new-project": () => openForm("project", { phase: "planning" }),
    "edit-project": (el) => openForm("project", projectOf(el.dataset.id)),
    "new-task": (el) => {
      if (!state.projects.length) {
        toast("Add a project first. Every task belongs to one.");
        return openForm("project", { phase: "planning" });
      }
      openForm("task", {
        projectId: projectOf(route().id)?.id ?? state.projects[0].id, status: el.dataset.status, priority: "medium", due: el.dataset.due, owner: el.dataset.owner, source: el.dataset.source,
      });
    },
    "edit-task": (el) => openForm("task", state.tasks.find((t) => t.id === (el.dataset.id ?? el.dataset.bar)), el.dataset.tab),
    "open-notice": (el) => openNotice(notices.find((n) => n.id === Number(el.dataset.id))),
    "seen-all": () => markSeen(),
    "allow-notices": async () => {
      const answer = await Notification.requestPermission();
      render();
      toast(answer === "granted" ? "On. You will see them as long as the tracker is open, also in the background."
        : "Your browser is blocking them. You can change that in its settings for this site.");
    },
    install: async (el) => {
      await installer.prompt();
      el.hidden = true; /* The browser offers it again by itself if they said no. */
    },
    "delete-task": (el) => {
      el.closest("dialog").close();
      const { id } = editing;
      commit((now) => S.removeTask(now, id), "Task deleted.");
    },
    "delete-project": (el) => {
      el.closest("dialog").close();
      const { id } = editing;
      const count = tasksOf(id).length;
      if (route().id === id) history.replaceState(null, "", "#/");
      commit((now) => S.removeProject(now, id), count ? `Project and ${plural(count, "task")} deleted.` : "Project deleted.");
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
      removed.push(editing.log[Number(el.dataset.at)].id);
      editing = { ...editing, log: editing.log.filter((_, i) => i !== Number(el.dataset.at)) };
      showLog();
      countTabs();
      $("#task-form").elements.comment.focus();
    },
    "add-files": () => $("#new-files").click(),
    "remove-file": (el) => {
      if (el.dataset.new) newFiles.splice(Number(el.dataset.new), 1);
      else goneFiles.push(Number(el.dataset.id));
      showFiles();
      countTabs();
      $('[data-act="add-files"]').focus();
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
    timer: (el) => setTimer(el.id !== "timer-button" || timer?.taskId === editing.id ? undefined : editing.id),
    "open-timer": () => {
      const task = state.tasks.find((t) => t.id === timer.taskId);
      if (task) openForm("task", task, "time");
    },
    "add-time": () => addTime(),
    "remove-time": (el) => inTurn(async () => {
      const res = await api("DELETE", `/api/time/${el.dataset.id}`);
      if (!res.ok) return timeError(res.error);
      take(res);
      showTimes();
      $("#time-amount").focus();
    }),
    "sheet-kind": (el) => {
      sheet.kind = el.dataset.kind;
      render();
      $(`[data-kind="${sheet.kind}"]`).focus();
    },
    "sheet-step": (el) => {
      const { from, to } = S.period(sheet.kind, sheet.day);
      sheet.day = el.dataset.step === "1" ? S.addDays(to, 1) : S.addDays(from, -1);
      render();
      $(`[data-act="sheet-step"][data-step="${el.dataset.step}"]`).focus();
    },
    "sheet-person": (el) => {
      sheet.person = el.dataset.person;
      render();
      $("#sheet-person").focus();
    },
    "sheet-csv": () => sheetCsv(),
    zoom: (el) => {
      line.zoom = el.dataset.zoom;
      render();
      $(`[data-zoom="${line.zoom}"]`).focus();
    },
    "line-today": () => putLine(),
    "line-finished": () => {
      line.finished = !line.finished;
      render();
      $('[data-act="line-finished"]')?.focus();
    },
    print: () => window.print(),
    close: (el) => el.closest("dialog").close(),
    example: () => commit((now) => ({ ...now, ...S.example(today()) }), "Example projects added."),
    menu: () => openMenu(!$(".side").classList.contains("open")),
    reload: () => inTurn(load),
    logout: async () => {
      await api("POST", "/api/logout");
      location.hash = "#/";
      location.reload();
    },
    password: () => {
      const dialog = $("#password-dialog");
      $("form", dialog).reset();
      $(".form-error", dialog).textContent = "";
      dialog.showModal();
    },
    "backup-now": async (el) => {
      el.disabled = true;
      const res = await loadBackups("POST");
      el.disabled = false;
      if (res) toast("Backed up.");
    },
    restore: (el) => {
      const { id, at, projects, tasks } = backupInfo.backups.find((b) => b.id === Number(el.dataset.id));
      const dialog = $("#restore-dialog");
      Object.assign($("form", dialog).dataset, { id, at });
      $("#restore-when").textContent = whenText(at);
      $("#restore-what").textContent = `${plural(projects, "project")} and ${plural(tasks, "task")}. There are ${plural(state.projects.length, "project")} and ${plural(state.tasks.length, "task")} now.`;
      $(".form-error", dialog).textContent = "";
      dialog.showModal();
    },
    "new-person": () => {
      const dialog = $("#person-dialog");
      const form = $("form", dialog);
      form.reset();
      picks(form, "role", [["member", "Member"], ["admin", "Admin"]]);
      form.elements.role.value = "member";
      $(".form-error", dialog).textContent = "";
      dialog.showModal();
    },
    "reset-person": async (el) => {
      const { id, name } = personOf(el);
      const res = await changePerson(id, { reset: true });
      if (res.ok) showPassword(name, res.password);
    },
    "person-off": (el) => {
      const { id, name } = personOf(el);
      changePerson(id, { active: false }, `${name} can no longer sign in. Their tasks and comments stay.`);
    },
    "person-on": (el) => {
      const { id, name } = personOf(el);
      changePerson(id, { active: true }, `${name} can sign in again.`);
    },
    positions: (el) => {
      const p = personOf(el);
      const dialog = $("#positions-dialog");
      $("form", dialog).dataset.id = p.id;
      $("#positions-who").textContent = p.name;
      $("#positions").innerHTML = state.positions.filter(({ key }) => key !== "everyone")
        .map(({ key, name }) => `<label><input type="checkbox" value="${esc(key)}"${p.positions.includes(key) ? " checked" : ""} /><span>${esc(name)}</span></label>`).join("");
      $(".form-error", dialog).textContent = "";
      dialog.showModal();
    },
    "copy-secret": async (el) => {
      try {
        await navigator.clipboard.writeText($("#secret").textContent);
        el.textContent = "Copied";
        setTimeout(() => (el.textContent = "Copy"), 2000);
      } catch {
        /* Not allowed without https; select it, so Ctrl+C works. */
        getSelection().selectAllChildren($("#secret"));
      }
    },
    "export-old": () => downloadJson(localStorage.getItem(KEY)),
    export: () => downloadJson(JSON.stringify({ version: 1, projects: state.projects, tasks: state.tasks.map(({ files, time, spent, source, ...t }) => t) }, null, 2)),
    import: () => $("#file").click(),
    ...D.actions,
  };
  /* On a phone, the menu opens under the top bar. */
  function openMenu(open) {
    $(".side").classList.toggle("open", open);
    $('[data-act="menu"]').setAttribute("aria-expanded", open);
  }
  document.addEventListener("click", (event) => {
    const el = event.target.closest("[data-act]");
    if (el && !ignoreClick) actions[el.dataset.act](el);
  });
  /* The hash is the route, so the skip link must not change it. */
  $(".skip").addEventListener("click", (event) => {
    event.preventDefault();
    main.focus();
  });
  $("#positions-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const positions = [...form.querySelectorAll("input:checked")].map((box) => box.value);
    const res = await sending(form, () => inTurn(() => api("POST", `/api/people/${form.dataset.id}/positions`, { positions })));
    if (res.ok) take(res);
    settle(form, res);
  });
  $("#file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    inTurn(async () => {
      const packed = await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob();
      const res = await api("POST", "/api/import", packed);
      if (!res.ok) return toast(res.error);
      take(res);
      const { projects, tasks } = res.added;
      toast(projects || tasks
        ? `Added ${plural(projects, "project")} and ${plural(tasks, "task")} from the backup.`
        : "Everything in that backup is already here.");
    });
  });
  main.addEventListener("change", (event) => {
    if (event.target.id === "sheet-person") {
      sheet.person = event.target.value;
      render();
      $("#sheet-person").focus();
    }
    if (event.target.id === "line-project") location.hash = event.target.value ? `#/timeline/${encodeURIComponent(event.target.value)}` : "#/timeline";
    const id = event.target.dataset.move;
    const { value } = event.target;
    if (id) commit((now) => S.moveTask(now, id, value), repeatMessage);
    const person = event.target.dataset.role;
    if (person) changePerson(person, { role: value }, "Role changed.");
    if (route().view === "desk") D.onChange(event);
  });
  $("#nav").addEventListener("change", (event) => {
    if (event.target.value) location.hash = `#/p/${encodeURIComponent(event.target.value)}`;
  });
  main.addEventListener("input", (event) => {
    if (route().view === "desk") return D.onInput(event);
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
    dragged = card.dataset.task ?? card.dataset.card;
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
    if (column.dataset.column) dropPoint(column, event.clientY)?.classList.add("before");
  });
  main.addEventListener("drop", (event) => {
    const column = dragged && event.target.closest(".column");
    if (!column) return;
    event.preventDefault();
    const id = dragged;
    if (column.dataset.stage) return D.bring(column.dataset.kind, Number(id), column.dataset.stage);
    const before = dropPoint(column, event.clientY);
    dragged = null;
    commit((now) => S.moveTask(now, id, column.dataset.column, before?.dataset.task), repeatMessage);
  });
  main.addEventListener("dragend", (event) => {
    dragged = null;
    clearDrop();
    event.target.classList?.remove("dragging");
    if (stale) inTurn(load);
    stale = false;
  });

  const pathOf = (url) => url.split("#")[1]?.split("?")[0];
  window.addEventListener("hashchange", ({ oldURL, newURL }) => {
    if (gate) return;
    backupInfo = null;
    openMenu(false);
    /* Reading about it is seeing it. */
    const { view, page, id } = route();
    if (view === "desk" && id) markSeen({ about: page?.kind, recordId: id });
    render();
    if (pathOf(oldURL) === pathOf(newURL)) return; /* Another tab of the same page */
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  });
  D.start({
    api, toast, render, sending, sendFile, taskRow, isAdmin, showSecret,
    reload: () => inTurn(load), look, take, isGated: () => Boolean(gate), openTask: (task) => openForm("task", task),
    get state() { return state; },
    get me() { return me; },
    get rev() { return rev; },
  });
  if (location.protocol === "file:") {
    gate = "file";
    render();
  } else inTurn(load);
})();

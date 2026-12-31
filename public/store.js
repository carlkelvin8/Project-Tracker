/* Data rules for the tracker. No DOM in here, so Node can test it. */
(function (root) {
  "use strict";

  const STATUSES = [
    ["todo", "To do"],
    ["doing", "In progress"],
    ["review", "Review"],
    ["done", "Done"],
  ];
  const PRIORITIES = [
    ["high", "High"],
    ["medium", "Medium"],
    ["low", "Low"],
  ];
  const PHASES = [
    ["planning", "Planning"],
    ["active", "Active"],
    ["hold", "On hold"],
    ["complete", "Complete"],
  ];

  const REPEATS = [
    ["", "Does not repeat"],
    ["daily", "Every day"],
    ["weekly", "Every week"],
    ["monthly", "Every month"],
  ];
  /* Starting points for a new project. Any existing project can be copied as one too. */
  const TEMPLATES = [
    ["website", "Website", ["Agree the page list", "Collect text and photos", "Design the homepage", "Build the pages", "Test on phones", "Launch"]],
    ["app", "Mobile app", ["Interview users", "Sketch the main flow", "Design the screens", "Build the first version", "Test with users", "Submit to the app stores"]],
    ["campaign", "Marketing campaign", ["Set the goal and budget", "Choose the channels", "Write the posts", "Design the visuals", "Get approval", "Publish", "Review the results"]],
  ];

  const keys = (pairs) => pairs.map(([key]) => key);
  const oneOf = (pairs, value, fallback) => (keys(pairs).includes(value) ? value : fallback);
  const label = (pairs, key) => (pairs.find(([k]) => k === key) || ["", ""])[1];
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const empty = () => ({ version: 1, projects: [], tasks: [] });

  /* Dates are plain YYYY-MM-DD strings in the user's own time zone, so they compare as text. */
  function isoDate(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  function addDays(iso, days) {
    const [y, m, d] = iso.split("-").map(Number);
    return isoDate(new Date(y, m - 1, d + days));
  }
  function validDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value || "") && addDays(value, 0) === value ? value : "";
  }

  const dayNumber = (iso) => Date.parse(`${iso}T00:00:00Z`) / 864e5;
  const daysBetween = (a, b) => dayNumber(b) - dayNumber(a);

  /* "1h 30m", "1:30", "90m", "1.5h" and "1.5" are all 90. Anything else is 0. */
  function parseMinutes(value) {
    const typed = String(value).trim().toLowerCase().replace(",", ".");
    const clock = /^(\d+):([0-5]\d)$/.exec(typed);
    if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
    if (/^\d+(\.\d+)?$/.test(typed)) return Math.round(Number(typed) * 60);
    const parts = /^(?:(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?))?\s*(?:(\d+)\s*(?:m|mins?|minutes?))?$/.exec(typed);
    return parts ? Math.round(Number(parts[1] ?? 0) * 60) + Number(parts[2] ?? 0) : 0;
  }
  function minutesText(minutes) {
    const [h, m] = [Math.floor(minutes / 60), minutes % 60];
    return [h && `${h}h`, (m || !h) && `${m}m`].filter(Boolean).join(" ");
  }

  const lastDay = (y, m) => new Date(y, m, 0).getDate();
  /* The next date after `today` in a repeat. `anchor` is the day of the month first chosen,
     so a task due on the 31st goes 31 Jan, 28 Feb, 31 Mar and does not get stuck on the 28th. */
  function nextDue(due, repeat, today, anchor) {
    let [y, m, d] = due.split("-").map(Number);
    const wanted = anchor && Math.min(anchor, lastDay(y, m)) === d ? anchor : d;
    let next = due;
    do {
      if (repeat === "monthly") {
        m += 1;
        if (m > 12) [y, m] = [y + 1, 1];
        next = isoDate(new Date(y, m - 1, Math.min(wanted, lastDay(y, m))));
      } else next = addDays(next, repeat === "weekly" ? 7 : 1);
    } while (next <= today);
    return { due: next, anchor: repeat === "monthly" ? wanted : 0 };
  }
  /* Only web links: anything else, such as javascript:, is not safe to click. */
  function validLink(value) {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  }
  const list = (value) => (Array.isArray(value) ? value : []);

  /* A task's log holds comments, { at, comment }, and changes, { at, field, from, to }. Oldest first. */
  const LOGGED = ["title", "projectId", "status", "owner", "priority", "start", "due", "estimate", "repeat"];
  function cleanLog(log) {
    return list(log)
      .filter((e) => e && !Number.isNaN(Date.parse(e.at)) && (text(e.comment) || [...LOGGED, "needs", "created", "file"].includes(e.field)))
      .map((e) => ({
        ...(e.id ? { id: e.id } : {}),
        ...(text(e.by) ? { by: text(e.by) } : {}),
        at: e.at,
        ...(text(e.comment) ? { comment: text(e.comment) } : { field: e.field, from: text(e.from), to: text(e.to) }),
      }));
  }
  function changes(state, old, task) {
    const at = new Date().toISOString();
    if (!old) return [{ at, field: "created", from: "", to: "" }];
    /* Keep the project's name, not its id: the project may be gone when someone reads this. */
    const shown = (field, value) =>
      field === "projectId" ? (state.projects.find((p) => p.id === value)?.name ?? "")
      : field === "estimate" ? (value ? minutesText(value) : "") : value;
    const entries = LOGGED.filter((field) => old[field] !== task[field]).map((field) => ({
      at, field, from: shown(field, old[field]), to: shown(field, task[field]),
    }));
    /* What it waits for, by name, because those tasks may be gone later */
    const [was, is] = [old.needs ?? [], task.needs ?? []];
    if (was.join() !== is.join()) {
      const names = (ids) => ids.map((id) => (state.tasks ?? []).find((t) => t.id === id)?.title).filter(Boolean).join(", ");
      entries.push({ at, field: "needs", from: names(was), to: names(is) });
    }
    return entries;
  }

  function cleanProject(p) {
    return {
      id: text(p.id) || newId(),
      name: text(p.name),
      client: text(p.client),
      about: text(p.about),
      phase: oneOf(PHASES, p.phase, "planning"),
      due: validDate(p.due),
      /* null: everyone. Otherwise the ids of the people who can see it, besides admins. */
      people: Array.isArray(p.people) ? [...new Set(p.people.filter(Number.isInteger))].sort((a, b) => a - b) : null,
      version: Number.isInteger(p.version) ? p.version : 0,
    };
  }
  const canSee = (person, project) => person.role === "admin" || !project.people || project.people.includes(person.id);
  function cleanTask(t) {
    const [start, due] = [validDate(t.start), validDate(t.due)];
    return {
      id: text(t.id) || newId(),
      projectId: text(t.projectId),
      title: text(t.title),
      notes: text(t.notes),
      owner: text(t.owner),
      status: oneOf(STATUSES, t.status, "todo"),
      priority: oneOf(PRIORITIES, t.priority, "medium"),
      start: start && due && start > due ? "" : start,
      due,
      estimate: Number.isInteger(t.estimate) && t.estimate > 0 && t.estimate < 1e6 ? t.estimate : 0, /* In minutes */
      repeat: oneOf(REPEATS, t.repeat, ""),
      anchor: Number.isInteger(t.anchor) && t.anchor > 0 && t.anchor < 32 ? t.anchor : 0,
      source: /^[a-z]+:\d{1,9}$/.test(t.source) ? t.source : "", /* The record it came from, like meetings:12 */
      needs: [...new Set(list(t.needs).filter((id) => typeof id === "string" && id && id !== t.id))].slice(0, 30), /* Tasks that have to be done first */
      links: list(t.links).map(validLink).filter(Boolean),
      checklist: list(t.checklist)
        .map((item) => ({ text: text(item?.text), done: item?.done === true }))
        .filter((item) => item.text),
      log: cleanLog(t.log),
      /* Kept by the server: how often the row was saved, and its place on the board. */
      version: Number.isInteger(t.version) ? t.version : 0,
      pos: Number.isFinite(t.pos) ? t.pos : 0,
    };
  }

  /* Reads saved or imported JSON. Throws when it is not a tracker file; drops broken rows. */
  function parse(json) {
    const data = JSON.parse(json);
    if (!data || !Array.isArray(data.projects) || !Array.isArray(data.tasks)) {
      throw new Error("Not a project tracker file");
    }
    const unique = (rows) => [...new Map(rows.map((row) => [row.id, row])).values()];
    const isRow = (row) => row && typeof row === "object";
    const projects = unique(data.projects.filter(isRow).map(cleanProject).filter((p) => p.name));
    const known = new Set(projects.map((p) => p.id));
    const tasks = unique(data.tasks.filter(isRow).map(cleanTask).filter((t) => t.title && known.has(t.projectId)));
    return { version: 1, projects, tasks };
  }

  function upsert(rows, row) {
    return rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];
  }
  const saveProject = (state, p) => ({ ...state, projects: upsert(state.projects, cleanProject(p)) });
  /* "ana" becomes "Ana" when Ana has an account or tasks, so one person is not counted twice. */
  function sameOwner(state, owner) {
    const names = [...(state.people || []).map((p) => p.name), ...owners(state)];
    return names.find((name) => name.toLowerCase() === owner.toLowerCase()) || owner;
  }
  function saveTask(state, t, today = isoDate(new Date())) {
    const task = cleanTask(t);
    const others = state.tasks.filter((x) => x.id !== task.id);
    task.owner = sameOwner({ people: state.people, tasks: others }, task.owner);
    task.log = [...task.log, ...changes(state, state.tasks.find((x) => x.id === task.id), task)];
    if (text(t.comment)) task.log.push({ at: new Date().toISOString(), comment: text(t.comment) });
    return repeatDone(state, { ...state, tasks: upsert(state.tasks, task) }, task.id, today);
  }
  /* When a repeating task becomes done, adds the next one. The finished one stops repeating,
     so moving it out of Done and back does not add another. */
  function repeatDone(before, after, id, today) {
    const old = before.tasks.find((t) => t.id === id);
    const task = after.tasks.find((t) => t.id === id);
    if (task.status !== "done" || !task.repeat || old?.status === "done") return after;
    const upcoming = nextDue(task.due || today, task.repeat, today, task.anchor);
    const next = {
      ...task,
      ...upcoming,
      /* As many days to do it in as this time */
      start: task.start && task.due ? addDays(upcoming.due, -daysBetween(task.start, task.due)) : "",
      id: newId(),
      status: "todo",
      checklist: task.checklist.map((item) => ({ ...item, done: false })),
      log: changes(after),
    };
    return { ...after, tasks: [...upsert(after.tasks, { ...task, repeat: "" }), next] };
  }
  /* Tasks for a new project: from a template, or copied from another project without dates or progress. */
  function startFrom(state, projectId, from) {
    const template = TEMPLATES.find(([key]) => from === `template:${key}`);
    const rows = template
      ? template[2].map((title) => ({ title }))
      : state.tasks
          .filter((t) => from === `project:${t.projectId}`)
          .map((t) => ({ ...t, start: "", due: "", anchor: 0, status: "todo", checklist: t.checklist.map((i) => ({ ...i, done: false })) }));
    const added = rows.map((row) => ({ ...cleanTask({ ...row, id: "", projectId }), log: changes(state) }));
    return { ...state, tasks: [...state.tasks, ...added] };
  }
  const removeTask = (state, id) => ({ ...state, tasks: state.tasks.filter((t) => t.id !== id) });
  const removeProject = (state, id) => ({
    ...state,
    projects: state.projects.filter((p) => p.id !== id),
    tasks: state.tasks.filter((t) => t.projectId !== id),
  });

  /* Puts a task in a column, above `beforeId`, or at the end without one. */
  function moveTask(state, id, status, beforeId, today = isoDate(new Date())) {
    const task = state.tasks.find((t) => t.id === id);
    if (!task || beforeId === id || !keys(STATUSES).includes(status)) return state;
    const tasks = state.tasks.filter((t) => t.id !== id);
    const at = beforeId ? tasks.findIndex((t) => t.id === beforeId) : -1;
    tasks.splice(at < 0 ? tasks.length : at, 0, { ...task, status, log: [...task.log, ...changes(state, task, { ...task, status })] });
    return repeatDone(state, { ...state, tasks }, id, today);
  }

  /* What to send to the server to get from one state to the next: the rows that differ, and the deleted ones.
     A task's place is a number between its neighbours', so moving one does not touch the others. */
  function diff(before, next) {
    const old = new Map([...before.projects, ...before.tasks].map((row) => [row.id, row]));
    const same = (row) => old.get(row.id) === row;
    const gone = (rows, now) => rows.filter((row) => !now.some((r) => r.id === row.id));
    const GAP = 1024;
    const places = [];
    let crowded = false;
    next.tasks.forEach((t, i) => {
      const low = places[i - 1];
      const high = next.tasks.slice(i + 1).find(same)?.pos;
      const fits = (low === undefined || t.pos > low) && (high === undefined || t.pos < high);
      if (same(t) || (t.version > 0 && fits)) places.push(t.pos);
      else if (high === undefined) places.push((low ?? 0) + GAP);
      else if (low === undefined) places.push(high - GAP);
      else {
        places.push((low + high) / 2);
        if (places[i] <= low || places[i] >= high) crowded = true;
      }
    });
    const op = (type, { log, files, time, spent, restore, ...row }) => ({ type, row, ...(restore ? { restore } : {}) });
    return [
      ...next.projects.filter((p) => !same(p)).map((p) => op("project", p)),
      ...next.tasks.flatMap((t, i) => {
        if (same(t) && !crowded) return [];
        const comments = t.log.filter((e) => e.comment && !e.id).map((e) => e.comment);
        return [{ ...op("task", { ...t, pos: crowded ? (i + 1) * GAP : places[i] }), ...(comments.length ? { comments } : {}) }];
      }),
      ...gone(before.tasks, next.tasks).map((t) => ({ type: "delete-task", id: t.id })),
      ...gone(before.projects, next.projects).map((p) => ({ type: "delete-project", id: p.id })),
    ];
  }

  /* Two people changed the same row: `mine` and `theirs` both started from `base`. Gives theirs with my changes in it,
     or null when both changed the same thing to something different, because then a person has to choose. */
  function merge(base, mine, theirs) {
    if (!base || !theirs) return null;
    const clean = theirs.projectId === undefined ? cleanProject : cleanTask;
    const [was, my, their] = [base, mine, theirs].map(clean);
    const { id, version, pos, log, ...fields } = their;
    const same = (a, b, key) => JSON.stringify(a[key]) === JSON.stringify(b[key]);
    const merged = { ...mine, id, version, pos: theirs.pos, log: theirs.log };
    for (const key of Object.keys(fields)) {
      if (same(my, was, key)) merged[key] = their[key];
      else if (!same(their, was, key) && !same(their, my, key)) return null;
    }
    return merged;
  }

  /* Takes back one change, from `before` to `after`, and leaves whatever else happened since. */
  function revert(current, before, after) {
    const undo = (key) => {
      const was = new Map(before[key].map((row) => [row.id, row]));
      const became = new Map(after[key].map((row) => [row.id, row]));
      const kept = current[key]
        .filter((row) => was.has(row.id) || !became.has(row.id))
        .map((row) => {
          const old = was.get(row.id);
          if (!old || !became.has(row.id) || old === became.get(row.id)) return row;
          /* The version my change made. If someone saved after that, the server says so instead of losing theirs. */
          return { ...old, version: old.version + 1 };
        });
      const back = before[key].filter((row) => !became.has(row.id)).map((row) => ({ ...row, restore: true }));
      return [...kept, ...back];
    };
    return { ...current, projects: undo("projects"), tasks: undo("tasks").sort((a, b) => a.pos - b.pos) };
  }

  const isOverdue = (task, today) => task.status !== "done" && task.due !== "" && task.due < today;

  function progress(tasks) {
    const done = tasks.filter((t) => t.status === "done").length;
    return { done, total: tasks.length, percent: tasks.length ? Math.round((done / tasks.length) * 100) : 0 };
  }

  /* Open tasks that are late or due in the next `days` days, soonest first. */
  function dueSoon(tasks, today, days) {
    const last = addDays(today, days);
    return tasks
      .filter((t) => t.status !== "done" && t.due && t.due <= last)
      .sort((a, b) => a.due.localeCompare(b.due));
  }

  const owners = (state) =>
    [...new Set(state.tasks.map((t) => t.owner).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  /* Open and late tasks per owner, busiest first. "" is work nobody has taken. */
  function workload(tasks, today) {
    const rows = new Map();
    for (const t of tasks) {
      if (t.status === "done") continue;
      const row = rows.get(t.owner) || { owner: t.owner, open: 0, late: 0 };
      row.open += 1;
      if (isOverdue(t, today)) row.late += 1;
      rows.set(t.owner, row);
    }
    return [...rows.values()].sort((a, b) => b.open - a.open || a.owner.localeCompare(b.owner));
  }

  /* Where a comment says @Name for one of `names`: [{ at, text, name }]. With both Ana and Ana Cruz here,
     "@Ana Cruz" is Ana Cruz. An email address is not a mention. */
  function mentions(comment, names) {
    if (!names.length) return [];
    const any = [...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const found = comment.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])@(${any})(?![\\p{L}\\p{N}_])`, "giu"));
    return [...found].map((m) => ({ at: m.index, text: m[0], name: names.find((n) => n.toLowerCase() === m[1].toLowerCase()) }));
  }

  /* One person's open tasks, by when they are due. Empty groups are left out. */
  function tasksFor(tasks, name, today) {
    const week = addDays(today, 7);
    const groups = [
      ["Overdue", (t) => isOverdue(t, today)],
      ["Today", (t) => t.due === today],
      ["Next 7 days", (t) => t.due > today && t.due <= week],
      ["Later", (t) => t.due > week],
      ["No date", (t) => !t.due],
    ];
    const rank = (t) => keys(PRIORITIES).indexOf(t.priority);
    const mine = tasks
      .filter((t) => t.status !== "done" && t.owner.toLowerCase() === name.toLowerCase())
      .sort((a, b) => a.due.localeCompare(b.due) || rank(a) - rank(b));
    return groups.map(([label, fits]) => ({ label, tasks: mine.filter(fits) })).filter((g) => g.tasks.length);
  }

  /* The first and last day a task takes. With only one date, that day; a started one with no due date runs until today. */
  function span(task, today) {
    if (!task.start && !task.due) return undefined;
    const start = task.start || task.due;
    return [start, task.due || (task.status !== "done" && start < today ? today : start)];
  }
  /* A task moved by some days, or with only its first ("start") or last ("due") day moved. */
  function reschedule(task, part, days, today) {
    const [first, last] = span(task, today);
    if (part === "start") return { ...task, start: [addDays(first, days), last].sort()[0], due: task.due || last };
    if (part === "due") return { ...task, due: [addDays(last, days), first].sort()[1] };
    return { ...task, start: task.start && addDays(task.start, days), due: task.due && addDays(task.due, days) };
  }
  /* Everything the timeline draws, in days from `from`, a Sunday. `days` is how many it shows, in whole weeks.
     Dates more than three years away, most likely typing mistakes, are drawn at the edge. */
  function timeline(state, today, { projectId, finished = true, atLeast = 56, extra = [] } = {}) {
    const [min, max] = [addDays(today, -1096), addDays(today, 1096)];
    const within = (day) => (day < min ? min : day > max ? max : day);
    const groups = state.projects
      .filter((p) => !projectId || p.id === projectId)
      .map((project) => ({
        project,
        rows: state.tasks
          .filter((t) => t.projectId === project.id && (finished || t.status !== "done"))
          .map((task) => ({ task, dates: span(task, today)?.map(within) }))
          .sort((a, b) => (a.dates?.join() ?? "9999").localeCompare(b.dates?.join() ?? "9999")),
      }));
    /* `extra` is other days that have to fit, such as milestones. */
    const days = [...groups.flatMap(({ project, rows }) => [...rows.flatMap((r) => r.dates ?? []), ...(project.due ? [within(project.due)] : [])]), ...extra.map(within)].sort();
    const first = [addDays(today, -7), days[0] ?? today].sort()[0];
    const from = addDays(first, -((dayNumber(first) + 4) % 7)); /* 1 January 1970 was a Thursday. */
    const to = [addDays(from, atLeast - 1), days.at(-1) ?? today].sort()[1];
    return {
      from, days: Math.ceil((daysBetween(from, to) + 8) / 7) * 7, today: daysBetween(from, today),
      groups: groups.map(({ project, rows }) => ({
        project, due: project.due ? daysBetween(from, within(project.due)) : undefined,
        rows: rows.map(({ task, dates }) => (dates ? { task, at: daysBetween(from, dates[0]), length: daysBetween(...dates) + 1 } : { task })),
      })),
    };
  }

  /* The week or month around a day, and the columns its timesheet has: days, or weeks cut off at the month's ends. */
  function period(kind, day) {
    const weekStart = (d) => addDays(d, -((dayNumber(d) + 4) % 7));
    if (kind === "week") {
      const from = weekStart(day);
      return { from, to: addDays(from, 6), columns: Array.from({ length: 7 }, (_, i) => [addDays(from, i), addDays(from, i)]) };
    }
    const [y, m] = day.split("-").map(Number);
    const [from, to] = [isoDate(new Date(y, m - 1, 1)), isoDate(new Date(y, m, 0))];
    const columns = [];
    for (let start = from; start <= to; start = addDays(columns.at(-1)[1], 1)) {
      columns.push([start, [addDays(weekStart(start), 6), to].sort()[0]]);
    }
    return { from, to, columns };
  }
  /* Minutes for each task in each column, by project. `person` is a name, or "" for everyone. */
  function timesheet(state, columns, person = "") {
    const [from, to] = [columns[0][0], columns.at(-1)[1]];
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    const add = (rows) => columns.map((_, i) => sum(rows.map((r) => r.cells[i])));
    const entries = state.tasks.flatMap((task) => (task.time || [])
      .filter((e) => e.day >= from && e.day <= to && (!person || e.by === person)).map((e) => ({ ...e, task })));
    const groups = state.projects.map((project) => {
      const rows = state.tasks.filter((t) => t.projectId === project.id && entries.some((e) => e.task === t)).map((task) => {
        const cells = columns.map(([a, b]) => sum(entries.filter((e) => e.task === task && e.day >= a && e.day <= b).map((e) => e.minutes)));
        return { task, cells, total: sum(cells) };
      });
      const cells = add(rows);
      return { project, rows, cells, total: sum(cells) };
    }).filter((g) => g.rows.length);
    const people = new Map();
    for (const e of entries) people.set(e.by, (people.get(e.by) ?? 0) + e.minutes);
    const cells = add(groups);
    return {
      groups, cells, total: sum(cells), people: [...people].sort((a, b) => b[1] - a[1]),
      entries: entries.sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id),
    };
  }

  /* The dates a month page shows: whole weeks, Sunday first. `month` is YYYY-MM. */
  function monthDays(month) {
    const [y, m] = month.split("-").map(Number);
    const first = `${month}-01`;
    const start = addDays(first, -new Date(y, m - 1, 1).getDay());
    const end = isoDate(new Date(y, m, 0));
    const days = [];
    for (let day = start; day <= end || days.length % 7; day = addDays(day, 1)) days.push(day);
    return days;
  }

  /* `owner` is "" for anyone, "none" for unassigned, or "is:" and a name. */
  function filterTasks(state, { query = "", status = "", priority = "", owner = "" }) {
    const names = new Map(state.projects.map((p) => [p.id, p.name]));
    const q = query.trim().toLowerCase();
    return state.tasks
      .filter(
        (t) =>
          (!status || (status === "open" ? t.status !== "done" : t.status === status)) &&
          (!priority || t.priority === priority) &&
          (!owner || (owner === "none" ? !t.owner : owner === `is:${t.owner}`)) &&
          (!q || [t.title, t.notes, t.owner, names.get(t.projectId)].join("\n").toLowerCase().includes(q)),
      )
      .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  }

  function example(today) {
    const day = (n) => addDays(today, n);
    const projects = [
      { id: "ex-site", name: "Website redesign", client: "Example Bakery", about: "New storefront with online pre-orders.", due: day(24) },
      { id: "ex-app", name: "Booking app", client: "Example Clinic", about: "Patients pick a slot and get a reminder.", due: day(45) },
      { id: "ex-brand", name: "Brand refresh", client: "Example Cafe", about: "Logo, menu and signage.", phase: "hold" },
    ];
    const tasks = [
      ["ex-site", "Write the product page copy", "doing", "high", -1, "Ana"],
      ["ex-site", "Build the pre-order form", "doing", "high", 3, "Ben"],
      ["ex-site", "Photograph the bread range", "todo", "medium", 6, "Ana"],
      ["ex-site", "Check the site on phones", "todo", "low", 14, ""],
      ["ex-site", "Homepage layout", "review", "medium", 1, "Carla"],
      ["ex-site", "Agree the page list", "done", "medium", -8, "Ben"],
      ["ex-site", "Set up hosting", "done", "low", -5, "Ben"],
      ["ex-app", "Interview three receptionists", "done", "high", -6, "Carla"],
      ["ex-app", "Sketch the booking flow", "doing", "high", 5, "Carla"],
      ["ex-app", "Choose a reminder service", "todo", "medium", 12, "Ben"],
      ["ex-brand", "Collect signage measurements", "todo", "low", null, "Ana"],
    ].map(([projectId, title, status, priority, due, owner], i) => ({
      id: `ex-${i}`, projectId, title, status, priority, owner, due: due === null ? "" : day(due), start: due === null ? "" : day(due - 3 - (i % 3) * 2),
    }));
    tasks[1].checklist = [
      { text: "List the fields", done: true },
      { text: "Add pickup times", done: true },
      { text: "Send a confirmation email", done: false },
    ];
    tasks[4].links = ["https://example.com/homepage"];
    tasks.push({
      id: "ex-weekly", projectId: "ex-site", title: "Send the weekly update", status: "todo",
      priority: "medium", owner: "Carla", due: day(2), repeat: "weekly",
    });
    return parse(JSON.stringify({ projects, tasks }));
  }

  const api = {
    newId, canSee, cleanProject, cleanTask, changes, diff, merge, revert,
    STATUSES, PRIORITIES, PHASES, REPEATS, TEMPLATES, validLink, startFrom, owners, workload, tasksFor, mentions, daysBetween, span, reschedule, timeline, parseMinutes, minutesText, period, timesheet, validDate, monthDays, label, empty, isoDate, addDays, parse, saveProject, saveTask,
    removeProject, removeTask, moveTask, isOverdue, progress, dueSoon, filterTasks, example,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Store = api;
})(this);

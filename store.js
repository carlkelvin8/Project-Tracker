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
    ["active", "Active"],
    ["hold", "On hold"],
    ["complete", "Complete"],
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

  function cleanProject(p) {
    return {
      id: text(p.id) || newId(),
      name: text(p.name),
      client: text(p.client),
      about: text(p.about),
      phase: oneOf(PHASES, p.phase, "active"),
      due: validDate(p.due),
    };
  }
  function cleanTask(t) {
    return {
      id: text(t.id) || newId(),
      projectId: text(t.projectId),
      title: text(t.title),
      notes: text(t.notes),
      owner: text(t.owner),
      status: oneOf(STATUSES, t.status, "todo"),
      priority: oneOf(PRIORITIES, t.priority, "medium"),
      due: validDate(t.due),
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
  const saveTask = (state, t) => ({ ...state, tasks: upsert(state.tasks, cleanTask(t)) });
  const removeTask = (state, id) => ({ ...state, tasks: state.tasks.filter((t) => t.id !== id) });
  const removeProject = (state, id) => ({
    ...state,
    projects: state.projects.filter((p) => p.id !== id),
    tasks: state.tasks.filter((t) => t.projectId !== id),
  });

  /* Puts a task in a column, above `beforeId`, or at the end without one. */
  function moveTask(state, id, status, beforeId) {
    const task = state.tasks.find((t) => t.id === id);
    if (!task || beforeId === id || !keys(STATUSES).includes(status)) return state;
    const tasks = state.tasks.filter((t) => t.id !== id);
    const at = beforeId ? tasks.findIndex((t) => t.id === beforeId) : -1;
    tasks.splice(at < 0 ? tasks.length : at, 0, { ...task, status });
    return { ...state, tasks };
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

  function filterTasks(state, { query = "", status = "", priority = "" }) {
    const names = new Map(state.projects.map((p) => [p.id, p.name]));
    const q = query.trim().toLowerCase();
    return state.tasks
      .filter(
        (t) =>
          (!status || (status === "open" ? t.status !== "done" : t.status === status)) &&
          (!priority || t.priority === priority) &&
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
      id: `ex-${i}`, projectId, title, status, priority, owner, due: due === null ? "" : day(due),
    }));
    return parse(JSON.stringify({ projects, tasks }));
  }

  const api = {
    STATUSES, PRIORITIES, PHASES, label, empty, isoDate, addDays, parse, saveProject, saveTask,
    removeProject, removeTask, moveTask, isOverdue, progress, dueSoon, filterTasks, example,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Store = api;
})(this);

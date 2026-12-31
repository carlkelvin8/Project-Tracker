/* Projects, beyond the tasks on their boards: how each is doing, who answers for it, and what it owes. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const { esc, plural, dateText } = window.UI;
  const { button } = D;

  /* How a project is doing, in words and a color */
  const STATES = { late: ["Late", "bad"], risk: ["At risk", "warn"], plan: ["Needs a plan", "warn"], ok: ["On track", "good"], hold: ["On hold", "plain"], planning: ["Planning", "look"], done: ["Complete", "good"] };
  const chip = (state) => `<span class="chip tone-${STATES[state][1]}">${STATES[state][0]}</span>`;
  const board = (id) => `#/p/${encodeURIComponent(id)}`;
  const person = (id) => (id ? esc(D.personName(id)) : '<span class="quiet-text">No one</span>');
  const needs = (missing) => new Intl.ListFormat("en").format(K.PLAN_NEEDS.filter(([, words]) => missing.includes(words)).map((need) => need[2]));
  const addPlan = (projectId) => (K.canAdd(D.app.me, "plans") ? button("new-record", "Add a plan", { kind: "plans", preset: JSON.stringify({ projectId }) }) : "");
  const mayStart = (p, managerId) => ["planning", "hold"].includes(p.phase) && !p.missing.length && (managerId === D.app.me.id || K.level(D.app.me, "delivery") >= 2);

  /* ---- All projects, those that need someone first ---- */
  const ORDER = ["late", "risk", "plan", "planning", "ok", "hold", "done"];
  const projectHtml = (p) => `<li class="goal"><div class="goal-head"><h3><a href="${board(p.id)}">${esc(p.name)}</a></h3>${chip(p.state)}</div>
    <p class="goal-about">${esc([p.client, p.due && `Due ${dateText(p.due)}`, p.total ? `${p.done} of ${plural(p.total, "task")} done` : "No tasks yet"].filter(Boolean).join(", "))}</p>
    ${p.total ? `<div class="meter" role="img" aria-label="${p.done} of ${p.total} tasks done"><i style="width:${Math.round((p.done / p.total) * 100)}%"></i></div>` : ""}
    ${p.reasons.length ? `<ul class="reasons">${p.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
    <dl class="crew"><div><dt>Manager</dt><dd>${person(p.managerId)}</dd></div><div><dt>Developer</dt><dd>${person(p.developerId)}</dd></div><div><dt>Backup</dt><dd>${person(p.backupId)}</dd></div>
      <div class="go">${p.planId ? `<a class="btn quiet" href="${D.hrefOf("plans", p.planId)}">Plan</a>` : addPlan(p.id)}</div></dl></li>`;
  function healthView() {
    return `${D.head("Project health", "Who answers for each project, how far it is, and what needs someone. Its plan has the deliverables, risks, documents and maintenance.",
      K.canAdd(D.app.me, "plans") ? button("new-record", "New plan", { kind: "plans" }, "primary") : "")}
      ${D.withData("/api/more/projects-health", ({ rows }) => {
        if (!rows.length) return '<p class="blank">No projects yet. Add one from the menu, then give it a plan.</p>';
        const active = rows.filter((p) => p.phase === "active");
        const well = active.filter((p) => p.state === "ok").length;
        const count = (state) => rows.filter((p) => p.state === state).length;
        return `${D.banner({ big: active.length ? `${well} of ${plural(active.length, "active project")} on track` : "No active projects", part: active.length ? well / active.length : 0, words: `${plural(rows.length, "project")} in all`,
          facts: [["Late", count("late")], ["At risk", count("risk")], ["Need a plan", count("plan")], ["In planning", count("planning")]] })}
          <ul class="goals projects">${[...rows].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)).map(projectHtml).join("")}</ul>`;
      }, { tasks: true })}`;
  }

  /* ---- Above a board: how it is doing, and the way to its plan ---- */
  D.projectBar = (project) => {
    const at = D.load(`/api/more/projects-health?id=${encodeURIComponent(project.id)}`, { tasks: true }).data?.rows[0];
    if (!at) return "";
    const words = at.phase === "planning" ? (at.missing.length ? `Before it can start, its plan needs a ${needs(at.missing)}.` : "Its plan is whole, so it can start.")
      : at.reasons.length ? `${at.reasons.join(". ")}.` : at.phase === "active" ? "Nothing is late." : "";
    return `<section class="project-bar" aria-label="How it is doing">${chip(at.state)}<p>${esc(words)}</p><div class="actions">
      ${mayStart(at, at.managerId) ? button("start-project", "Start the project", { id: at.id }, "primary") : ""}
      ${at.planId ? `<a class="btn quiet" href="${D.hrefOf("plans", at.planId)}">Plan and risks</a>` : addPlan(at.id)}</div></section>`;
  };
  /* ---- The part of a client report that is not tasks ---- */
  const FOR_CLIENT = { planned: "Planned", doing: "Being made", delivered: "Delivered", accepted: "Accepted" };
  D.reportParts = (id) => {
    const { data } = D.load(`/api/more/project-report?id=${encodeURIComponent(id)}`);
    if (!data) return "";
    const part = (name, rows, words) => (rows.length ? `<h2>${name}</h2><ul>${rows.map((r) => `<li><span>${esc(r.title)}</span><span>${esc(words(r))}</span></li>`).join("")}</ul>` : "");
    return `${part("What you get", data.deliverables, (d) => [FOR_CLIENT[d.status], d.deliveredOn ? dateText(d.deliveredOn) : d.due && `by ${dateText(d.due)}`].filter(Boolean).join(", "))}
      ${part("Points on the way", data.milestones, (m) => (m.status === "done" ? "Reached" : m.due ? dateText(m.due) : "To be set"))}`;
  };

  /* ---- A project's plan ---- */
  D.more.plans = {
    followsTasks: true,
    without: () => ["checks"],
    top: ({ project }) => (project ? `<section class="project-bar">${chip(project.state)}<p>${esc(project.reasons.length ? `${project.reasons.join(". ")}.` : `${project.done} of ${plural(project.total, "task")} done.`)}</p>
      <div class="actions"><a class="btn quiet" href="${board(project.id)}">Open the board</a></div></section>` : ""),
    buttons: ({ row, project }) => (project && mayStart(project, row.managerId) ? `<button type="button" class="btn sheet" data-act="start-project" data-id="${esc(project.id)}">Start the project</button>` : ""),
    sections: ({ row, milestones }) => `<section class="part"><div class="head"><h2>Milestones ${milestones.length ? `<small>${milestones.length}</small>` : ""}</h2>
        <div class="actions">${K.canAdd(D.app.me, "milestones") ? button("new-record", "Add a milestone", { kind: "milestones", preset: JSON.stringify({ projectId: row.projectId }) }) : ""}</div></div>
      ${milestones.length ? `<ul class="points">${milestones.map((m) => `<li><a href="${D.hrefOf("milestones", m.id)}">${esc(m.title)}</a><span>${m.status !== "done" && m.due && m.due < D.today() ? `<span class="due late">Late, ${esc(dateText(m.due))}</span>` : esc(m.due ? dateText(m.due) : "No date")}</span>${D.chip(K.KINDS.milestones.fields.status, m.status)}</li>`).join("")}</ul>` : '<p class="blank thin">No milestones yet.</p>'}</section>`,
  };

  D.area("delivery", "Delivery", [
    { key: "health", name: "Health", view: healthView }, { key: "plans", kind: "plans", name: "Plans" }, { key: "milestones", kind: "milestones" }, { key: "deliverables", kind: "deliverables" },
    { key: "risks", kind: "risks" }, { key: "documents", kind: "documents" }, { key: "upkeep", kind: "upkeep", name: "Maintenance" },
  ], "Projects");

  Object.assign(D.actions, {
    "start-project": async (el) => {
      const res = await D.sendOrSay("POST", "/api/more/start-project", { id: el.dataset.id });
      if (!res.ok) return;
      await D.app.reload();
      D.app.toast("The project is active now.");
    },
  });

  /* On the first page: projects they manage or build that need them */
  D.overview.push(() => {
    const { data } = D.load("/api/more/my-projects", { tasks: true });
    const words = { late: "is late", risk: "is at risk", plan: "needs its plan finished" };
    return (data?.rows ?? []).slice(0, 3).map((p) => `<p class="alert soft"><span><b>${esc(p.name)}</b> ${words[p.state]}${p.reason ? `: ${esc(p.reason[0].toLowerCase() + p.reason.slice(1))}` : ""}.</span><a class="link" href="${board(p.id)}">Look at it</a></p>`).join("");
  });
})();

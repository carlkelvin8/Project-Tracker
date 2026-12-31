/* Projects: what comes on top of the tasks on their boards. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, choice, many, project, link, ref } = K.fields;

  /* What a project has to have before it can be active, and what is looked at before it goes live */
  /* How a project stands, in words and a color */
  K.PROJECT_STATES = { late: ["Late", "bad"], risk: ["At risk", "warn"], plan: ["Needs a plan", "warn"], ok: ["On track", "good"], hold: ["On hold", "plain"], planning: ["Planning", "look"], done: ["Complete", "good"] };
  K.PLAN_NEEDS = [["managerId", "A project manager", "project manager"], ["developerId", "A primary developer", "primary developer"], ["backupId", "A backup developer", "backup developer"],
    ["contingency", "What happens if something goes wrong", "contingency plan"]];
  K.GO_LIVE = [["tested", "Tested on a copy"], ["backups", "Backups are on, and one was restored"], ["rollback", "A way back is written down"],
    ["docs", "How to run it is written down"], ["access", "Access is set up with the least that is needed"], ["client", "The client agreed to the day"]];
  K.planMissing = (plan) => K.PLAN_NEEDS.filter(([name]) => !plan?.[name]).map(([, words]) => words);

  /* The fields that tie a piece to its plan. The project is copied from the plan, so that whoever cannot see the project does not see the piece. */
  const piece = () => ({ planId: ref("Project plan", "plans", { required: true, parent: true }), projectId: project("Project", { set: true, hide: true }) });
  const risky = [["low", "Low"], ["medium", "Medium", "warn"], ["high", "High", "bad"]];

  K.add({
    plans: {
      area: "delivery", one: "project plan", many: "project plans", title: "title", also: ["managerId"], who: ["managerId", "developerId", "backupId"], tabbed: true,
      fields: {
        title: text("Project", { set: true }), projectId: project("Project", { required: true }),
        managerId: person("Project manager", { tell: true }), developerId: person("Primary developer", { tell: true }), backupId: person("Backup developer", { tell: true }),
        companyId: ref("Client", "companies"), dealId: ref("Deal", "deals"), productId: ref("Product", "products"),
        contingency: long("If something goes wrong", { placeholder: "Who takes over, what waits, and how the client is told", max: 4000 }),
        contract: long("What the contract asks for", { placeholder: "What is delivered, how it is accepted, warranty and upkeep", max: 8000 }),
        checks: many("Ready to go live", K.GO_LIVE), about: long("Notes"),
      },
      facts: ["projectId", "managerId", "developerId", "backupId", "companyId", "productId", "dealId"],
      tabs: [["If something goes wrong", ["contingency"]], ["Contract", ["contract"]], ["Before going live", ["checks"]], ["Notes", ["about"]]],
      columns: ["title", "managerId", "developerId", "backupId", "companyId"], filters: ["managerId", "developerId", "companyId"], sort: "title", search: ["title"],
      parts: [["deliverables", "planId", "due"], ["risks", "planId", "status"], ["documents", "planId"], ["upkeep", "planId", "next", "Maintenance"]],
      empty: "Who runs each project, who steps in, what happens when something goes wrong, and what the client gets.",
    },
    deliverables: {
      area: "delivery", one: "deliverable", many: "deliverables", title: "title", also: ["ownerId"], who: ["ownerId"], dates: "due", final: ["accepted", "dropped"],
      fields: {
        title: text("What is delivered", { required: true, max: 160, placeholder: "Like: online booking, ready to use" }), ...piece(),
        status: choice("State", [["planned", "Planned"], ["doing", "Being made", "go"], ["delivered", "Delivered", "look"], ["accepted", "Accepted", "good"], ["dropped", "Dropped"]], { start: "planned", flow: true }),
        due: date("Due", { remind: [7, 0], missing: "No date yet" }), ownerId: person("Who sees to it", { tell: true }),
        doneWhen: long("Done when", { placeholder: "What the client checks before accepting it" }), about: long("Notes"),
        deliveredOn: date("Delivered on", { set: true }), acceptedOn: date("Accepted on", { set: true }), acceptedBy: text("Accepted by", { set: true }),
      },
      facts: ["planId", "status", "due", "ownerId", "deliveredOn", "acceptedOn", "acceptedBy"], tabs: [["Done when", ["doneWhen"]], ["Notes", ["about"]]],
      columns: ["title", "planId", "due", "ownerId", "status"], partColumns: ["title", "due", "ownerId", "status"], filters: ["planId", "ownerId", "status"], sort: "due", inline: true, tasks: true,
      actions: {
        start: { label: "Start on it", from: ["planned"], to: "doing" },
        deliver: { label: "Mark as delivered", from: ["planned", "doing"], to: "delivered", main: true },
        accept: { label: "The client accepted it", from: ["delivered"], to: "accepted", main: true, step: "Accepted", ask: { acceptedBy: text("Who accepted it, for the client", { required: true, max: 120, wide: "full" }) } },
        back: { label: "Send it back", from: ["delivered"], to: "doing", words: "What has to change" },
        drop: { label: "Drop it", from: ["planned", "doing"], to: "dropped", words: "Why it is dropped" },
        reopen: { label: "Open it again", from: ["accepted", "dropped"], to: "doing", reopens: true },
      },
    },
    risks: {
      area: "delivery", one: "risk", many: "risks", title: "title", also: ["ownerId"], who: ["ownerId"], dates: "review", final: ["closed"],
      fields: {
        title: text("What could go wrong", { required: true, max: 200, placeholder: "Like: the client's data comes late" }), ...piece(),
        status: choice("State", [["open", "Open", "warn"], ["happened", "It happened", "bad"], ["closed", "Closed", "good"]], { start: "open", flow: true }),
        likelihood: choice("How likely", risky, { start: "medium", pills: true }), impact: choice("How bad", risky, { start: "medium", pills: true }),
        ownerId: person("Who watches it", { tell: true }), review: date("Look again on", { remind: [0] }),
        prevent: long("So that it does not happen"), fallback: long("If it does"),
      },
      facts: ["planId", "status", "likelihood", "impact", "ownerId", "review"], tabs: [["So that it does not happen", ["prevent"]], ["If it does", ["fallback"]]],
      columns: ["title", "planId", "likelihood", "impact", "ownerId", "status"], partColumns: ["title", "likelihood", "impact", "ownerId", "status"], filters: ["planId", "status", "likelihood", "impact", "ownerId"], sort: "status", inline: true, tasks: true,
      actions: {
        happened: { label: "It happened", from: ["open"], to: "happened", words: "What happened" },
        close: { label: "Close it", from: ["open", "happened"], to: "closed", words: "Why it is closed" },
        reopen: { label: "Open it again", from: ["closed"], to: "open", reopens: true },
      },
    },
    documents: {
      area: "delivery", one: "document", many: "documents", title: "title",
      fields: {
        title: text("Name", { required: true, max: 160, placeholder: "Like: how to put it online" }), ...piece(),
        type: choice("Kind", [["technical", "Technical"], ["requirements", "Requirements"], ["contract", "Contract"], ["guide", "Guide for users"], ["other", "Other"]], { start: "technical" }),
        link: link("Link to it"), about: long("What is in it"),
      },
      facts: ["planId", "type", "link"], tabs: [["What is in it", ["about"]]], columns: ["title", "planId", "type", "link", "updatedAt"], partColumns: ["title", "type", "link", "updatedAt"], filters: ["planId", "type"], sort: "title", inline: true,
      empty: "What is written down about a project: technical notes, requirements, the contract, guides. Files can be added to each.",
    },
    upkeep: {
      area: "delivery", one: "maintenance job", many: "maintenance jobs", title: "title", also: ["ownerId"], who: ["ownerId"], dates: "next", final: ["ended"],
      fields: {
        title: text("What has to be done", { required: true, max: 160, placeholder: "Like: check that a backup can be restored" }), ...piece(),
        status: choice("State", [["active", "Running", "go"], ["ended", "Ended"]], { start: "active", flow: true }),
        every: choice("Every", [["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]], { start: "month", pills: true }),
        next: date("Next on", { required: true, remind: [3, 0] }), ownerId: person("Who does it", { tell: true }), lastDone: date("Last done", { set: true, missing: "Not yet" }), about: long("How"),
      },
      facts: ["planId", "every", "next", "ownerId", "lastDone", "status"], tabs: [["How", ["about"]]], columns: ["title", "planId", "every", "next", "ownerId", "status"], partColumns: ["title", "every", "next", "ownerId", "status"], filters: ["planId", "ownerId", "status"], sort: "next", inline: true,
      calendar: { on: "next", name: "Maintenance", tone: "go", hide: ["ended"] }, empty: "What has to be done again and again once a project is live.",
      actions: {
        done: { label: "Done for now", from: ["active"], main: true, step: "Done", note: "What was done" },
        end: { label: "End it", from: ["active"], to: "ended" },
        resume: { label: "Start it again", from: ["ended"], to: "active", reopens: true },
      },
    },
    milestones: {
      area: "delivery", one: "milestone", many: "milestones", title: "title", who: ["ownerId"], dates: "due", final: ["done", "dropped"],
      fields: {
        title: text("Name", { required: true, max: 160, placeholder: "What is reached by then?" }), productId: ref("Product", "products"), projectId: project("Project"),
        due: date("Due", { remind: [7, 0], missing: "No date yet" }), ownerId: person("Who sees to it", { tell: true }),
        status: choice("State", [["planned", "Planned"], ["doing", "On the way", "go"], ["done", "Reached", "good"], ["dropped", "Dropped"]], { start: "planned" }), about: long("What it takes"),
      },
      facts: ["productId", "projectId", "due", "ownerId", "status"], tabs: [["What it takes", ["about"]]], columns: ["title", "productId", "projectId", "ownerId", "due", "status"], partColumns: ["title", "ownerId", "due", "status"],
      filters: ["productId", "projectId", "ownerId", "status"], sort: "due", inline: true, tasks: true, calendar: { on: "due", name: "Milestones and launches", tone: "look", hide: ["dropped"] }, empty: "The points on the way that matter, for a product or a project, with a date for each.",
    },
  });
})(this);

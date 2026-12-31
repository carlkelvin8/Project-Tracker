/* Projects: what comes on top of the tasks on their boards. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, choice, project, ref } = K.fields;

  K.add({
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

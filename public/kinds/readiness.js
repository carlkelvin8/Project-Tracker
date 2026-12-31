/* The checklist for starting operations. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, choice, flag, link } = K.fields;

  K.add({
    readiness: {
      area: "readiness", one: "checklist item", many: "checklist items", title: "title", who: ["ownerId", "backupId"], dates: "due", final: ["done", "skipped"],
      fields: {
        title: text("What has to be ready", { required: true, max: 160, placeholder: "What has to be ready?" }),
        topic: choice("Topic", [["web", "Website and email"], ["sales", "Sales and marketing"], ["company", "Company"], ["work", "Products and support"]], { start: "web" }),
        ownerId: person("Who sees to it", { tell: true }), backupId: person("Who steps in"),
        due: date("Due", { remind: [7, 1, 0] }),
        status: choice("State", [["todo", "Not started"], ["doing", "In progress", "go"], ["blocked", "Blocked", "bad"], ["review", "To be checked", "look"], ["done", "Ready", "good"], ["skipped", "Not needed"]], { start: "todo" }),
        blocker: text("What is in the way", { max: 300, wide: "full", when: (now) => now.status === "blocked" }),
        proof: flag("Needs a document before it is ready"), link: link("Where it is"), about: long("What ready means"),
      },
      facts: ["topic", "ownerId", "backupId", "due", "status", "blocker"], tabs: [["What ready means", ["about"]], ["Document", ["proof", "link"]]],
      columns: ["title", "topic", "ownerId", "due", "status"], filters: ["topic", "ownerId", "status"], sort: "topic", showFinal: true, inline: true, board: "status", card: ["topic", "ownerId", "due"],
      calendar: { on: "due", name: "Checklist", tone: "warn", hide: ["done", "skipped"], off: true }, filesName: "Documents", tasks: true, empty: "List what has to be there before the first day, with someone who sees to each.",
    },
  }, {
    firstDay: date("The first day of operations", { area: "readiness", about: "The checklist counts down to it.", asks: "First day" }),
  });
})(this);

/* The organization: departments, and who answers for what. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, choice, flag, link, ref } = K.fields;

  K.add({
    departments: {
      area: "company", one: "department", many: "departments", title: "name",
      fields: { name: text("Name", { required: true, max: 80 }), headId: person("Head"), about: long("What it does", { max: 1000 }) },
      facts: ["headId"], tabs: [["What it does", ["about"]]], columns: ["name", "headId", "about"], sort: "name",
      parts: [["duties", "departmentId"]],
    },
    duties: {
      area: "company", one: "responsibility", many: "responsibilities", title: "title", who: ["ownerId", "backupId"], dates: "review",
      fields: {
        title: text("Responsibility", { required: true, max: 160 }),
        ownerId: person("Who answers for it", { tell: true }), backupId: person("Who steps in"),
        departmentId: ref("Department", "departments"), review: date("Look at it again on", { remind: [0] }),
        status: choice("State", [["active", "Active", "good"], ["paused", "Paused"]], { start: "active" }),
        about: long("What it covers"),
      },
      facts: ["ownerId", "backupId", "departmentId", "review", "status"], tabs: [["What it covers", ["about"]]],
      columns: ["title", "ownerId", "backupId", "departmentId", "review", "status"], filters: ["ownerId", "departmentId", "status"], sort: "title",
      empty: "Write down who answers for what, and who steps in when they are away.",
    },
  }, {
    companyName: text("Name of the company", { area: "company", max: 120, start: "IzipCore AI Solutions", about: "As it is on emails, invoices and reports to clients." }),
    companyAddress: text("Postal address of the company", { area: "company", max: 300, wide: "full", start: "", about: "At the end of every email to people who do not know you yet. The rules of many countries ask for it." }),
    companySite: link("Website of the company", { area: "company", start: "https://izipcore.com" }),
    another: flag("Someone else has to approve", { area: "company", start: true, about: "Nobody approves what they added or sent themselves. Turn this off only while one person holds all the positions that approve." }),
  });
})(this);

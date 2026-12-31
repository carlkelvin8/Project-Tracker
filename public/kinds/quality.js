/* Quality: what is tested, what came of it, what is broken, and what went to production on whose word. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, choice, flag, link, number, lines, project, ref } = K.fields;

  K.TESTS = [["function", "Functional"], ["regression", "Regression"], ["e2e", "End to end"], ["acceptance", "Client acceptance"], ["security", "Security"], ["speed", "Speed and load"]];
  K.SEVERITY = [["critical", "Critical", "bad"], ["high", "High", "bad"], ["medium", "Medium", "warn"], ["low", "Low"]];
  /* What each severity means, so that everyone picks the same */
  K.SEVERITY_WORDS = { critical: "It is down, loses data or lets someone in who should not be", high: "A main thing does not work, with no way around it", medium: "Something does not work, but there is a way around it", low: "Looks wrong, or could be better" };
  const PLACES = [["local", "A developer's machine"], ["staging", "Test server"], ["copy", "Copy of production"], ["production", "Production"]];
  /* What a test, a bug or a release is about: a project, a product, or both. One of them has to be chosen. */
  const about = () => ({ projectId: project("Project"), productId: ref("Product", "products") });
  /* Releases in these states were signed off, so they and their test runs stay as they were. */
  K.SIGNED = ["verified", "approved", "deployed", "rolledback"];

  /* The test cases of a run, each as { id, title, r: "pass" | "fail" | "skip" | "", note }. Only the server changes them. */
  const results = { type: "custom", label: "Results by test case", set: true, hide: true, start: [], sample: [], clean: (value) => value,
    words: (value) => (value?.length ? `${value.length} test ${value.length === 1 ? "case" : "cases"}` : ""), show: () => "" };

  K.add({
    releases: {
      area: "quality", one: "release", many: "releases", title: "title", who: ["ownerId"], also: ["ownerId"], dates: "plannedOn", final: ["deployed", "rolledback", "cancelled"], showFinal: true, waits: ["verified"], tabbed: true,
      sealed: K.SIGNED, sealedWords: "This release was signed off, so it stays as it was. Send it back to testing to change it.",
      fields: {
        title: text("Release", { set: true }), ...about(),
        build: text("Version", { required: true, max: 60, placeholder: "Like 1.2.0" }),
        risk: choice("Risk", [["normal", "Normal"], ["critical", "Critical", "bad"]], { start: "normal", pills: true }),
        status: choice("State", [["planned", "Being made"], ["testing", "In testing", "go"], ["verified", "Passed QA", "look"], ["approved", "Approved to deploy", "good"], ["deployed", "In production", "good"], ["rolledback", "Rolled back", "bad"], ["cancelled", "Cancelled"]], { start: "planned", flow: true }),
        plannedOn: date("Planned for", { remind: [2, 0], missing: "No date yet" }), ownerId: person("Who releases it", { tell: true }),
        notes: lines("What changes", { placeholder: "One change on each line" }),
        rollback: long("The way back", { placeholder: "How to undo it if it goes wrong, and who does it" }),
        signedBy: person("Signed off by QA", { set: true, missing: "Not yet" }), approvedBy: person("Deployment approved by", { set: true, missing: "Not yet" }), deployedOn: date("In production since", { set: true, missing: "Not yet" }),
      },
      facts: ["projectId", "productId", "build", "risk", "plannedOn", "ownerId", "status"], factsMore: ["signedBy", "approvedBy", "deployedOn"],
      tabs: [["What changes", ["notes"]], ["The way back", ["rollback"]]],
      columns: ["title", "risk", "plannedOn", "ownerId", "status"], filters: ["projectId", "productId", "status", "risk"], sort: "-createdAt", search: ["title"],
      parts: [["runs", "releaseId", "-ranOn"]],
      empty: "What goes to production, one version at a time. It needs QA to sign it off and someone to approve it first.",
      actions: {
        test: { label: "Start testing", from: ["planned"], to: "testing", main: true },
        sign: { label: "Sign off the testing", from: ["testing"], to: "verified", level: 3, step: "Passed QA", main: true, note: "What was checked" },
        approve: { label: "Approve the deployment", from: ["verified"], to: "approved", level: 3, another: true, step: "Approved to deploy", main: true, note: "Why, or on what condition" },
        back: { label: "Send back to testing", from: ["verified", "approved"], to: "testing", level: 3, step: "Sent back", words: "What is wrong", reopens: true },
        deploy: { label: "Mark as deployed", from: ["approved"], to: "deployed", main: true, step: "Deployed", confirm: "Choose this once it is in production." },
        rollback: { label: "Roll it back", from: ["deployed"], to: "rolledback", step: "Rolled back", words: "What went wrong" },
        cancel: { label: "Cancel it", from: ["planned", "testing", "verified", "approved"], to: "cancelled", words: "Why it is cancelled" },
      },
    },
    bugs: {
      area: "quality", one: "bug", many: "bugs", title: "title", own: "reporterId", who: ["assigneeId"], also: ["assigneeId"], final: ["closed", "rejected"],
      fields: {
        title: text("What is wrong", { required: true, max: 200, placeholder: "Like: booking fails on phones" }), ...about(),
        severity: choice("Severity", K.SEVERITY, { start: "medium", pills: true }),
        status: choice("State", [["new", "New", "warn"], ["confirmed", "Confirmed", "warn"], ["fixing", "Being fixed", "go"], ["fixed", "Fixed, to be checked", "look"], ["closed", "Checked and closed", "good"], ["rejected", "Not to be fixed"]], { start: "new", flow: true }),
        assigneeId: person("Who fixes it", { tell: true, missing: "No one yet" }), reporterId: person("Reported by"),
        environment: choice("Seen on", PLACES, { start: "staging" }), foundIn: text("Found in version", { max: 60 }), fixedIn: text("Fixed in version", { max: 60 }),
        runId: ref("Found in test run", "runs"), caseId: ref("Test case", "cases"),
        steps: lines("How to make it happen", { placeholder: "One step on each line" }), expected: long("What should happen"), actual: long("What happens instead"),
      },
      facts: ["projectId", "productId", "severity", "assigneeId", "environment", "foundIn", "status"], factsMore: ["reporterId", "fixedIn", "runId", "caseId"],
      tabs: [["How to make it happen", ["steps"]], ["What should happen", ["expected", "actual"]], ["Where it was found", ["runId", "caseId", "fixedIn"]]],
      columns: ["title", "projectId", "productId", "severity", "assigneeId", "status"], filters: ["status", "severity", "projectId", "productId", "assigneeId"], sort: "severity", board: "status", card: ["severity", "assigneeId", "projectId"], search: ["title"], inline: true,
      empty: "Anyone can report a bug. Screenshots can be added to each.",
      actions: {
        confirm: { label: "Confirm it", from: ["new"], to: "confirmed" },
        start: { label: "Start fixing", from: ["new", "confirmed"], to: "fixing", main: true },
        fix: { label: "Mark as fixed", from: ["new", "confirmed", "fixing"], to: "fixed", main: true, ask: { fixedIn: text("Fixed in version", { max: 60, wide: "full" }) }, note: "What was wrong" },
        verify: { label: "Checked: it works", from: ["fixed"], to: "closed", main: true, tell: true },
        fail: { label: "Still broken", from: ["fixed"], to: "fixing", words: "What still happens", tell: true },
        reject: { label: "Not to be fixed", from: ["new", "confirmed", "fixing"], to: "rejected", level: 3, words: "Why it is not fixed", tell: true },
        reopen: { label: "Open it again", from: ["closed", "rejected"], to: "confirmed", words: "What happened", reopens: true },
      },
    },
    cases: {
      area: "quality", one: "test case", many: "test cases", title: "title", who: ["ownerId"], also: ["ownerId"],
      fields: {
        title: text("What is checked", { required: true, max: 200, placeholder: "Like: a patient can book a visit" }), ...about(),
        type: choice("Kind of test", K.TESTS, { start: "function" }),
        weight: choice("How much it matters", [["high", "High", "warn"], ["medium", "Medium"], ["low", "Low"]], { start: "medium", pills: true }),
        regression: flag("In every regression run"),
        status: choice("State", [["active", "In use", "good"], ["retired", "Retired"]], { start: "active" }),
        ownerId: person("Who keeps it up"),
        steps: lines("Steps", { placeholder: "One step on each line", max: 500 }), expected: long("What should happen"),
      },
      facts: ["projectId", "productId", "type", "weight", "ownerId", "status", "regression"],
      tabs: [["Steps", ["steps"]], ["What should happen", ["expected"]]],
      columns: ["title", "projectId", "productId", "type", "weight", "regression", "status"], partColumns: ["title", "type", "weight", "status"],
      filters: ["projectId", "productId", "type", "status"], sort: "title", inline: true, search: ["title"],
      empty: "What is checked before something goes out: the steps, and what should happen. Regression runs take the ones marked for them.",
    },
    runs: {
      area: "quality", one: "test run", many: "test runs", title: "title", who: ["testerId"], also: ["testerId"], tabbed: false,
      fields: {
        title: text("Name", { required: true, max: 160, placeholder: "Like: regression before 1.2" }), ...about(), releaseId: ref("Release", "releases"),
        type: choice("Kind of test", K.TESTS, { start: "regression" }),
        how: choice("Done by", [["manual", "A person"], ["automated", "A machine"], ["ai", "AI, checked by a person"]], { start: "manual" }),
        result: choice("Result", [["open", "Not finished", "go"], ["passed", "Passed", "good"], ["failed", "Failed", "bad"]], { start: "open", set: true }),
        ranOn: date("Done on"), testerId: person("Who ran or checked it", { tell: true, missing: "No one yet" }),
        build: text("Version tested", { max: 60 }), environment: choice("Where", PLACES, { start: "staging" }),
        passed: number("Passed"), failed: number("Failed"), skipped: number("Skipped"),
        acceptedBy: text("Accepted by, for the client", { max: 120 }), link: link("Report or evidence"), about: long("Notes"), results,
      },
      facts: ["releaseId", "projectId", "productId", "type", "how", "environment", "ranOn", "testerId"], factsMore: ["build", "result", "passed", "failed", "skipped"],
      tabs: [["Numbers", ["passed", "failed", "skipped", "build"]], ["Client acceptance", ["acceptedBy"]], ["Notes", ["link", "about"]]],
      columns: ["title", "releaseId", "type", "how", "ranOn", "passed", "failed", "result"], partColumns: ["title", "type", "how", "ranOn", "passed", "failed", "result"],
      filters: ["releaseId", "projectId", "productId", "type", "how", "result"], sort: "-ranOn", search: ["title"],
      empty: "What was tested, how, and what came of it. Results can also come from a build machine, with a key made under CI keys.",
    },
  });
})(this);

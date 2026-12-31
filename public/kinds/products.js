/* The products: what they are for, what was learned, what is built, what they cost, and what a launch needs. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, choice, flag, link, number, money, lines, ref } = K.fields;
  const product = (more) => ref("Product", "products", { required: true, parent: true, ...more });

  K.add({
    products: {
      area: "products", one: "product", many: "products", title: "name", who: ["ownerId", "backupId"], dates: "launchOn", final: ["launched", "dropped"], showFinal: true, waits: ["waiting"],
      fields: {
        name: text("Name", { required: true, max: 120 }),
        status: choice("Stage", [["proposed", "Proposed"], ["researching", "Market research", "go"], ["validating", "Customer validation", "go"], ["waiting", "Waiting for approval", "warn"],
          ["approved", "Approved", "good"], ["building", "In development", "look"], ["launched", "Launched", "good"], ["paused", "Paused", "warn"], ["dropped", "Dropped", "bad"]], { start: "proposed", flow: true }),
        rank: number("Priority", { min: 1, max: 99, missing: "Not ranked", placeholder: "1 is first" }),
        horizon: choice("When", [["now", "Now"], ["next", "Next"], ["later", "Later"]], { start: "later" }),
        ownerId: person("Product lead", { tell: true, missing: "No one yet" }), backupId: person("Who steps in"),
        launchOn: date("Planned launch", { remind: [14, 0], missing: "No date yet" }),
        market: text("Whom it is for", { max: 300, wide: "full" }), problem: long("The problem it solves"), offer: long("What it does"),
        rules: long("Rules it has to follow", { placeholder: "Laws, permits and accreditations, like for tax receipts or health data. It cannot launch before someone confirmed that it follows them." }),
        rulesMet: flag("Someone qualified confirmed that it follows them", { wide: "full" }), rulesBy: text("Who confirmed that, and when", { max: 200, wide: "full", when: (now) => now.rulesMet }),
      },
      facts: ["status", "rank", "horizon", "launchOn", "ownerId", "backupId", "market"],
      tabs: [["The problem", ["problem"]], ["What it does", ["offer"]], ["Rules", ["rules", "rulesMet", "rulesBy"]]],
      columns: ["name", "status", "rank", "horizon", "ownerId", "launchOn"], filters: ["status", "horizon", "ownerId"], sort: "rank", board: "status", card: ["rank", "ownerId", "launchOn"], search: ["name", "market"],
      stages: ["proposed", "researching", "validating", "waiting", "approved", "building", "launched"],
      parts: [["studies", "productId", "-heldOn"], ["features", "productId", "weight"], ["milestones", "productId", "due"], ["offers", "productId", "price"], ["campaigns", "productId", "-startOn"], ["launches", "productId", "status"], ["subscriptions", "productId", "-startedOn"]], tabbed: true,
      calendar: { on: "launchOn", name: "Milestones and launches", tone: "look", hide: ["dropped", "paused"] }, about: "A new one starts as proposed. It is approved only when someone who can approve says so.", empty: "Add the first product. It starts as proposed, until it was looked into and approved.",
      actions: {
        research: { label: "Start market research", from: ["proposed"], to: "researching", main: true },
        validate: { label: "Start customer validation", from: ["researching"], to: "validating", main: true },
        ask: { label: "Ask for approval", from: ["validating"], to: "waiting", main: true, note: "What the approver should know" },
        approve: { label: "Approve", from: ["waiting"], to: "approved", level: 3, step: "Approved", another: true, main: true, note: "Why, or under what conditions" },
        back: { label: "Send back", from: ["waiting"], to: "validating", level: 3, step: "Sent back", words: "What is missing" },
        build: { label: "Start development", from: ["approved"], to: "building", level: 3, main: true },
        launch: { label: "Launch", from: ["building"], to: "launched", level: 3, step: "Launched", main: true, confirm: "It shows as launched to everyone from now on. This checks the launch list, the price and the rules first." },
        pause: { label: "Pause", from: ["researching", "validating", "approved", "building", "launched"], to: "paused", tell: true, words: "Why it is paused" },
        resume: { label: "Go on with it", from: ["paused"], level: 3, main: true, done: "Goes on" },
        drop: { label: "Drop", from: ["proposed", "researching", "validating", "approved", "building", "paused"], to: "dropped", level: 3, step: "Dropped", words: "Why it is dropped" },
        reopen: { label: "Propose it again", from: ["dropped"], to: "proposed" },
      },
    },
    studies: {
      area: "products", one: "study", many: "research and validation", title: "title", who: ["ownerId"],
      fields: {
        title: text("Name", { required: true, max: 200, placeholder: "What did you look into?" }), productId: product(),
        kind: choice("Kind", [["market", "Market research"], ["rival", "Competitors"], ["interview", "Customer interview"], ["survey", "Survey"], ["trial", "Trial or pilot"], ["rules", "Rules and permits"]], { start: "market" }),
        heldOn: date("Done on"), ownerId: person("Who did it"), asked: number("People asked", { max: 100000 }),
        verdict: choice("What it says", [["", "Not clear yet"], ["for", "Speaks for it", "good"], ["mixed", "Mixed", "warn"], ["against", "Speaks against it", "bad"]], { start: "" }),
        found: long("What you learned", { placeholder: "What did people say, in their words? What would they pay? What surprised you?" }), link: link("Where the details are"),
      },
      facts: ["productId", "kind", "heldOn", "ownerId", "asked", "verdict"], tabs: [["What you learned", ["found"]], ["Link", ["link"]]],
      columns: ["title", "productId", "kind", "heldOn", "asked", "verdict"], partColumns: ["title", "kind", "heldOn", "asked", "verdict"], filters: ["productId", "kind", "verdict"], sort: "-heldOn", search: ["title", "found"],
      empty: "Before a product is approved, write down what the market and possible customers say.", partEmpty: "Nothing yet. A product needs this before anyone can approve it.",
    },
    features: {
      area: "products", one: "backlog item", many: "backlog", title: "title", who: ["ownerId"], final: ["done", "dropped"],
      fields: {
        title: text("Name", { required: true, max: 200, placeholder: "What should it be able to do?" }), productId: product(),
        kind: choice("Kind", [["need", "Business requirement"], ["feature", "Feature"], ["better", "Improvement"], ["base", "Groundwork"]], { start: "feature" }),
        weight: choice("How much it matters", [["must", "Must have", "bad"], ["should", "Should have", "warn"], ["could", "Could have"], ["later", "Not now"]], { start: "should" }),
        first: flag("In the first version"),
        status: choice("State", [["idea", "Idea"], ["ready", "Ready to build", "go"], ["building", "Being built", "look"], ["testing", "Being tested", "warn"], ["done", "Done", "good"], ["dropped", "Dropped", "bad"]], { start: "idea" }),
        ownerId: person("Who builds it", { tell: true }), milestoneId: ref("Milestone", "milestones"), size: choice("Size", [["", "Not known"], ["s", "Small"], ["m", "Medium"], ["l", "Large"]], { start: "" }),
        about: long("Who needs it, and why"), accept: lines("Done when", { placeholder: "One condition on each line" }),
      },
      facts: ["productId", "status", "weight", "kind", "ownerId", "milestoneId", "size", "first"], tabs: [["Who needs it, and why", ["about"]], ["Done when", ["accept"]]],
      columns: ["title", "productId", "weight", "kind", "first", "ownerId", "status"], partColumns: ["title", "weight", "kind", "first", "ownerId", "status"],
      filters: ["productId", "status", "weight", "kind", "first", "ownerId"], sort: "weight", board: "status", card: ["productId", "weight", "ownerId"], inline: true, tasks: true, search: ["title", "about"],
      empty: "List what the products should be able to do, from what must be in the first version to what can wait.",
    },
    offers: {
      area: "products", one: "price", many: "prices", title: "name", final: ["retired"], waits: ["waiting"], sealed: ["approved", "retired"], sealedWords: "An approved price does not change by itself. Choose Change it first; then it needs approval again.",
      fields: {
        name: text("Name", { required: true, max: 120, placeholder: "Like Basic, for one branch" }), productId: product(),
        price: money("Price", { required: true }), per: choice("Paid", [["month", "Every month"], ["year", "Every year"], ["once", "Once"]], { start: "month" }), setup: money("Setup fee"),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["approved", "Approved", "good"], ["retired", "Not sold any more"]], { start: "draft", flow: true }),
        includes: lines("What is included", { placeholder: "One thing on each line" }), about: long("Notes"),
      },
      facts: ["productId", "price", "per", "setup", "status"], tabs: [["What is included", ["includes"]], ["Notes", ["about"]]],
      columns: ["name", "productId", "price", "per", "setup", "status"], partColumns: ["name", "price", "per", "setup", "status"], filters: ["productId", "status"], sort: "productId",
      empty: "What a product costs. Proposals and agreements can use a price once it is approved.",
      actions: {
        ask: { label: "Ask for approval", from: ["draft"], to: "waiting", main: true },
        approve: { label: "Approve", from: ["waiting"], to: "approved", level: 3, step: "Approved", another: true, main: true },
        back: { label: "Send back", from: ["waiting"], to: "draft", level: 3, step: "Sent back", words: "What should change" },
        change: { label: "Change it", from: ["approved"], to: "draft", reopens: true, confirm: "It goes back to a draft, and needs approval again before it can be used." },
        retire: { label: "Stop selling it", from: ["approved"], to: "retired", level: 3 },
      },
    },
    launches: {
      area: "products", one: "launch item", many: "launch list", title: "title", who: ["ownerId"], dates: "due", final: ["done", "skipped"], showFinal: true,
      fields: {
        title: text("What the launch needs", { required: true, max: 160 }), productId: product(), ownerId: person("Who sees to it", { tell: true }), due: date("Due", { remind: [3, 0] }),
        status: choice("State", [["todo", "Not started"], ["doing", "In progress", "go"], ["done", "Done", "good"], ["skipped", "Not needed"]], { start: "todo" }), about: long("Notes"),
      },
      facts: ["productId", "ownerId", "due", "status"], tabs: [["Notes", ["about"]]], columns: ["title", "productId", "ownerId", "due", "status"], partColumns: ["title", "ownerId", "due", "status"], filters: ["productId", "ownerId", "status"], sort: "status", inline: true,
    },
  });
})(this);

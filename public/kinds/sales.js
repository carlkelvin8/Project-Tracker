/* Sales: the businesses, the people there, what we try to sell them, and what was said. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, moment, choice, flag, link, email, phone, number, money, project, ref } = K.fields;

  const SOURCES = [["referral", "Referral"], ["facebook", "Facebook"], ["linkedin", "LinkedIn"], ["instagram", "Instagram"], ["email", "Cold email"], ["website", "Website"], ["event", "Event or visit"], ["other", "Other"]];
  const STAGES = [["found", "Prospect identified"], ["qualified", "Qualified lead", "go"], ["contacted", "Initial contact", "go"], ["following", "Follow-up", "warn"], ["discovery", "Discovery meeting", "look"], ["demo", "Product demonstration", "look"],
    ["proposal", "Proposal submitted", "look"], ["negotiation", "Negotiation", "warn"], ["signing", "Contract signing", "warn"], ["won", "Closed won", "good"], ["onboarding", "Client onboarding", "good"], ["done", "Onboarded", "good"], ["lost", "Closed lost", "bad"]];
  const OPEN = STAGES.slice(0, 9).map(([key]) => key);
  /* How likely it is at each stage, in percent, until someone knows better */
  const CHANCE = { found: 5, qualified: 10, contacted: 15, following: 20, discovery: 30, demo: 45, proposal: 60, negotiation: 75, signing: 90, won: 100, onboarding: 100, done: 100, lost: 0 };

  K.add({
    markets: {
      area: "sales", one: "market", many: "markets", title: "name",
      fields: { name: text("Name", { required: true, max: 80, placeholder: "Which kind of business?" }), rank: number("Priority", { min: 1, max: 99, missing: "Not ranked", placeholder: "1 is first" }), about: long("What they need from us") },
      facts: ["rank"], tabs: [["What they need from us", ["about"]]], columns: ["name", "rank", "about"], sort: "rank", parts: [["companies", "marketId", "name"]],
      empty: "The kinds of businesses you sell to, in the order in which you want to reach them.",
    },
    companies: {
      area: "sales", one: "business", many: "businesses", title: "name", who: ["ownerId"],
      fields: {
        name: text("Name", { required: true, max: 160, placeholder: "Name of the business" }), marketId: ref("Market", "markets"),
        status: choice("State", [["prospect", "Prospect"], ["client", "Client", "good"], ["past", "Past client"], ["unfit", "Not a fit", "bad"]], { start: "prospect" }),
        ownerId: person("Looked after by", { tell: true }), size: text("Size", { max: 80, placeholder: "Like 3 branches" }), city: text("City", { max: 80 }), country: text("Country", { max: 80, start: "Philippines" }),
        website: link("Website"), phone: phone("Phone"), email: email("Email"), address: text("Address", { max: 300, wide: "full" }), origin: text("Where the details come from", { max: 200, wide: "full", placeholder: "Like their website, or a card from an event" }), about: long("About them"),
        legalName: text("Registered name", { max: 200 }), tin: text("TIN", { max: 40 }), billTo: text("Billing address", { max: 300, wide: "full" }),
      },
      facts: ["marketId", "status", "ownerId", "size", "city", "country"], tabs: [["About them", ["about"]], ["How to reach them", ["phone", "email", "website", "address", "origin"]], ["Billing", ["legalName", "tin", "billTo"]]],
      columns: ["name", "marketId", "city", "status", "ownerId", "phone"], filters: ["marketId", "status", "ownerId"], sort: "name", search: ["name", "city", "email", "legalName"], tabbed: true,
      parts: [["contacts", "companyId", "name"], ["deals", "companyId", "-id"], ["activities", "companyId", "-at"], ["invoices", "companyId", "-createdAt"], ["subscriptions", "companyId", "-startedOn"]], empty: "Add the businesses you want to reach, one by one or from a spreadsheet.",
    },
    contacts: {
      area: "sales", one: "contact", many: "contacts", title: "name",
      fields: {
        name: text("Name", { required: true, max: 120, placeholder: "Name of the person" }), companyId: ref("Business", "companies", { parent: true }), role: text("Position", { max: 80, placeholder: "Like owner or office manager" }), callName: text("How to address them", { max: 80, placeholder: "Like Dr. Santos" }),
        email: email("Email"), phone: phone("Phone"), main: flag("Main contact"), noEmail: flag("Asked for no emails"),
        origin: text("Where the details come from", { max: 200, wide: "full", placeholder: "Like their website, or a card from an event" }), about: long("Notes"),
      },
      facts: ["companyId", "role", "callName", "email", "phone", "main", "noEmail"], tabs: [["Notes", ["about"]], ["Where the details come from", ["origin"]]],
      columns: ["name", "companyId", "role", "email", "phone", "main"], partColumns: ["name", "role", "email", "phone", "main"], filters: ["companyId", "noEmail"], sort: "name", search: ["name", "email", "role"], parts: [["activities", "contactId", "-at"]],
      empty: "The people you talk to at each business.",
    },
    deals: {
      area: "sales", one: "deal", many: "deals", title: "title", who: ["ownerId"], dates: "nextOn", final: ["won", "onboarding", "done", "lost"],
      fields: {
        title: text("What it is about", { required: true, max: 160, placeholder: "What could they buy?" }), companyId: ref("Business", "companies", { required: true, parent: true }), contactId: ref("Contact", "contacts"), productId: ref("Product", "products"),
        status: choice("Stage", STAGES, { start: "found", locked: ["won", "onboarding", "done", "lost"] }), ownerId: person("Assigned to", { tell: true }),
        value: money("Price, once"), monthly: money("Every month"), chance: number("Chance in percent", { max: 100, placeholder: "From its stage" }),
        source: choice("Where it came from", [["", "Not known"], ...SOURCES], { start: "" }), inbound: flag("Who wrote first", { yes: "They did", no: "We did" }), campaignId: ref("Campaign", "campaigns"), referredBy: text("Referred by", { max: 160, when: (now) => now.source === "referral" }),
        nextOn: date("Next follow-up", { remind: [0], reminds: "Follow up on", missing: "None set", hide: true }), nextStep: text("What to do then", { max: 300, wide: "full", hide: true }), closeOn: date("Decision expected"),
        closedOn: date("Closed on", { set: true }), lostWhy: choice("Why it was lost", [["", "Not known"], ["price", "Price"], ["rival", "Chose someone else"], ["timing", "Not now"], ["need", "No need for it"], ["silent", "No answer"], ["other", "Other"]], { start: "", set: true }), projectId: project("Project", { set: true }),
        needs: long("What they need"), about: long("Notes"),
      },
      facts: ["companyId", "contactId", "productId", "status", "ownerId", "closeOn", "value", "monthly", "chance"], factsMore: ["closedOn", "lostWhy", "projectId"],
      tabs: [["Follow-up", ["nextOn", "nextStep"]], ["Where it came from", ["source", "campaignId", "inbound", "referredBy"]], ["What they need", ["needs"]], ["Notes", ["about"]]],
      columns: ["title", "companyId", "status", "worth", "ownerId", "nextOn"], partColumns: ["title", "status", "worth", "ownerId", "nextOn"], columnsMore: { worth: { name: "worth", label: "First year", type: "money" } },
      filters: ["status", "ownerId", "productId", "source"], sort: "nextOn", search: ["title"], board: "status", boardFirst: true, boardSum: "worth", card: ["companyId", "worth", "ownerId", "nextOn"],
      stages: ["found", "qualified", "contacted", "following", "discovery", "demo", "proposal", "negotiation", "signing", "won", "onboarding", "done"], parts: [["activities", "dealId", "-at"]], tasks: true, partsElsewhere: ["activities"],
      empty: "A deal is something a business could buy from you. It moves along the stages until it is won or lost.",
      actions: {
        win: { label: "Closed won", from: OPEN, to: "won", main: true, tell: true, ask: { value: money("Price, once"), monthly: money("Every month") } },
        lose: { label: "Closed lost", from: OPEN, to: "lost", tell: true, ask: { lostWhy: choice("Why", [["price", "Price"], ["rival", "Chose someone else"], ["timing", "Not now"], ["need", "No need for it"], ["silent", "No answer"], ["other", "Other"]], { required: true, wide: "full" }) }, words: "What happened" },
        onboard: { label: "Start onboarding", from: ["won"], to: "onboarding", main: true, ask: { project: text("Project to start with the onboarding tasks", { max: 120, wide: "full", start: (row) => row.title }) }, note: "What the team should know" },
        finish: { label: "Onboarding is done", from: ["onboarding"], to: "done", main: true },
        reopen: { label: "Open it again", from: ["lost", "won"], to: "following" },
      },
    },
    activities: {
      area: "sales", one: "activity", many: "communication", title: "what",
      fields: {
        what: text("What it was about", { required: true, max: 200, placeholder: "What was it about?" }),
        kind: choice("Kind", [["call", "Call"], ["email", "Email"], ["message", "Message"], ["meeting", "Meeting", "look"], ["demo", "Demonstration", "look"], ["visit", "Visit"], ["proposal", "Proposal sent", "look"], ["note", "Note"]], { start: "call" }),
        at: moment("When", { required: true }), inbound: flag("Who started it", { yes: "They did", no: "We did" }),
        result: choice("How it went", [["", "Nothing to say"], ["good", "Interested", "good"], ["later", "Asked to come back later", "warn"], ["none", "No answer"], ["no", "Not interested", "bad"]], { start: "" }),
        companyId: ref("Business", "companies"), contactId: ref("Contact", "contacts"), dealId: ref("Deal", "deals", { parent: true }), ownerId: person("By", { missing: "No one" }), said: long("What was said"),
        nextOn: date("Follow up again on", { when: (now) => now.dealId }), nextStep: text("What to do then", { max: 300, wide: "full", when: (now) => now.dealId }),
      },
      facts: ["kind", "at", "result", "contactId", "ownerId", "nextOn"], tabs: [["What was said", ["said"]], ["Next step", ["nextStep"]], ["Whom it was with", ["companyId", "dealId", "inbound"]]], columns: ["what", "kind", "companyId", "at", "result", "ownerId"], partColumns: ["what", "kind", "at", "result", "ownerId"],
      filters: ["kind", "ownerId", "companyId", "result"], sort: "-at", search: ["what", "said"],
      start: (app) => ({ at: new Date().toISOString(), ownerId: app.me.id, nextOn: app.inDays("followUp") }), empty: "Calls, emails, meetings and messages, so that anyone can pick up where someone else left off.",
    },
  }, {
    followUp: number("Days until the next follow-up", { area: "sales", start: 7, min: 1, max: 90, about: "After something was said, and between the emails of a campaign, unless someone chooses another day." }),
    onboarding: K.fields.lines("Tasks for a new client", { area: "sales", start: ["Send the welcome email", "Collect the signed agreement", "Hold the kick-off meeting", "Collect their accounts, files and data", "Set up their workspace", "Train their team", "Ask how it went after the first week"],
      about: "Each new client's project starts with these." }),
  });
  Object.assign(K, { SOURCES, STAGES, OPEN_STAGES: OPEN, CHANCE });
})(this);

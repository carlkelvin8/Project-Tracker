/* Money: the accounts it is in, what clients are billed and pay, what the company spends and pays for every month, money
   moved between accounts and reserves, and clients' subscriptions. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, money, choice, project, ref, number } = K.fields;

  K.EXPENSE_CATEGORIES = [["salary", "Salaries"], ["contractor", "Contractors"], ["tools", "Software and AI tools"], ["hosting", "Hosting and domains"], ["rent", "Office and utilities"],
    ["marketing", "Marketing and ads"], ["equipment", "Equipment"], ["travel", "Travel and meetings"], ["taxes", "Taxes and government fees"], ["share", "Profit share (paid from share-outs)"], ["other", "Other"]];
  K.REVENUE_TYPES = [["project", "Project payment"], ["maintenance", "Monthly maintenance"], ["subscription", "Subscription"], ["product", "Product sale"], ["other", "Other income"]];
  K.ACCOUNT_KINDS = [["bank", "Bank"], ["cash", "Cash"], ["ewallet", "E-wallet"], ["reserve", "Reserve"]];
  const METHODS = [["bank", "Bank transfer"], ["ewallet", "E-wallet"], ["cash", "Cash"], ["check", "Check"], ["card", "Card"], ["other", "Other"]];
  const EVERY = [["month", "Every month"], ["quarter", "Every quarter"], ["year", "Every year"]];

  /* ---- The lines of an invoice: what, how many, and the price of one, in centavos ---- */
  function cleanLines(value) {
    if (!Array.isArray(value) || value.length > 100) throw new Error("An invoice has at most 100 lines.");
    return value.map((line, i) => {
      const what = String(line?.what ?? "").trim();
      const { qty, price } = line ?? {};
      if (!what && !qty && !price) return null;
      if (!what || what.length > 300) throw new Error(`Line ${i + 1}: say what it is, in at most 300 characters.`);
      if (typeof qty !== "number" || !(qty > 0) || qty > 1e6 || Math.round(qty * 100) !== qty * 100) throw new Error(`Line ${i + 1}: how many has to be above 0, like 1 or 1.5.`);
      if (!Number.isSafeInteger(price) || Math.abs(price) > 1e12) throw new Error(`Line ${i + 1}: the price is not an amount, like 25,000.`);
      return { what, qty, price };
    }).filter(Boolean);
  }
  K.lineTotal = (lines) => (lines ?? []).reduce((sum, l) => sum + Math.round(l.qty * l.price), 0);

  K.add({
    accounts: {
      area: "finance", one: "account", many: "accounts", title: "name", needs: 3, files: false, sort: "name", search: ["name"],
      fields: {
        name: text("Account", { required: true, max: 80, placeholder: "Like: bank, current account" }), kind: choice("Kind", K.ACCOUNT_KINDS, { start: "bank", pills: true }),
        opening: money("Started with", { start: 0 }), openedOn: date("As of", { required: true }), balance: money("In it now", { set: true, negative: true }), about: long("Notes"),
      },
      facts: ["kind", "opening", "openedOn", "balance"], tabs: [["Notes", ["about"]]], columns: ["name", "kind", "balance", "openedOn"],
      empty: "The bank accounts, cash and reserves the money is in. Every payment and expense says which one it went into or out of.",
    },
    invoices: {
      area: "finance", one: "invoice", many: "invoices", title: "title", dates: "dueOn", final: ["paid", "void"], showFinal: true, tabbed: true,
      sealed: ["issued", "paid", "void"], sealedWords: "An issued invoice does not change. Void it and make a new one.", removeWhile: ["draft"],
      fields: {
        title: text("What it is for", { required: true, max: 160, placeholder: "Like: booking app, second payment" }),
        companyId: ref("Business", "companies", { required: true, parent: true }), type: choice("Kind", K.REVENUE_TYPES, { start: "project" }),
        dueOn: date("Pay by", { remind: [3, 0], remindWho: [], reminds: "Payment due:" }), projectId: project("Project"),
        status: choice("State", [["draft", "Draft"], ["issued", "Issued", "look"], ["paid", "Paid", "good"], ["void", "Void"]], { start: "draft", flow: true }),
        number: text("Number", { set: true, missing: "Given when issued" }), issuedOn: date("Issued", { set: true, missing: "Not yet" }),
        total: money("Total", { set: true }), paid: money("Paid", { set: true }), period: text("For the month", { set: true, max: 7, missing: "" }),
        agreementId: ref("Agreement", "agreements"), subscriptionId: ref("Subscription", "subscriptions"),
        items: { type: "custom", label: "Lines", editor: "lines", start: [], sample: [{ what: "Work", qty: 1, price: 2500000 }], clean: cleanLines,
          words: (value) => (value ?? []).map((l) => `${l.qty} × ${l.what}`).join("; ") },
        about: long("Note on the invoice"),
      },
      facts: ["companyId", "type", "dueOn", "status", "number", "issuedOn", "total", "paid"], factsMore: ["projectId", "agreementId", "subscriptionId", "period"],
      tabs: [["Lines", ["items"]], ["Linked", ["agreementId", "subscriptionId"]], ["Note", ["about"]]],
      columns: ["title", "companyId", "total", "paid", "dueOn", "status"], filters: ["status", "type", "companyId", "projectId"], sort: "-createdAt", search: ["title", "number"],
      parts: [["payments", "invoiceId", "-paidOn"]],
      empty: "What clients are asked to pay. An invoice gets its number when it is issued; after that it is paid, or voided.",
      actions: {
        issue: { label: "Issue it", from: ["draft"], to: "issued", main: true, step: "Issued", confirm: "It gets its number, and no longer changes after this." },
        void: { label: "Void it", from: ["draft", "issued"], to: "void", level: 3, step: "Voided", words: "Why it is void" },
      },
    },
    payments: {
      area: "finance", one: "payment", many: "payments", title: "title", remove: false, sealed: ["received", "reversed"], sealedWords: "A recorded payment does not change. Reverse it and record it again.",
      fields: {
        title: text("Payment", { max: 160, placeholder: "Filled in from the invoice if left empty" }),
        invoiceId: ref("Invoice", "invoices", { sample: null }), amount: money("Amount", { required: true }), paidOn: date("Received on", { required: true }),
        accountId: ref("Into account", "accounts", { required: true }), method: choice("Paid by", METHODS, { start: "bank" }), reference: text("Reference number", { max: 80 }),
        status: choice("State", [["received", "Received", "good"], ["reversed", "Reversed", "bad"]], { start: "received", flow: true }),
        companyId: ref("Business", "companies"), type: choice("Kind", K.REVENUE_TYPES, { start: "project" }), projectId: project("Project"), about: long("Notes"),
      },
      facts: ["invoiceId", "amount", "paidOn", "accountId", "method", "reference", "status"], factsMore: ["companyId", "type", "projectId"],
      tabs: [["Without an invoice", ["companyId", "type", "projectId"]], ["Notes", ["about"]]],
      columns: ["title", "amount", "paidOn", "accountId", "type", "status"], partColumns: ["title", "amount", "paidOn", "accountId", "status"],
      filters: ["status", "type", "accountId", "companyId", "projectId"], sort: "-paidOn", search: ["title", "reference"], filesName: "Proof of payment",
      empty: "Money that came in. Record it against its invoice, or on its own with who it is from.",
      actions: {
        reverse: { label: "Reverse it", from: ["received"], to: "reversed", level: 3, step: "Reversed", words: "Why, like: the check bounced" },
      },
    },
    expenses: {
      area: "finance", one: "expense", many: "expenses", title: "title", waits: ["waiting"], final: ["paid", "rejected", "reversed"], showFinal: true,
      sealed: ["waiting", "approved", "paid", "reversed"], sealedWords: "An expense that was sent for approval does not change.", removeWhile: ["draft", "rejected"],
      fields: {
        title: text("What it is for", { required: true, max: 160, placeholder: "Like: domain renewal" }),
        category: choice("Category", K.EXPENSE_CATEGORIES, { start: "other" }), amount: money("Amount", { required: true }), spentOn: date("Date", { required: true }),
        vendor: text("Paid to", { max: 120 }), status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["approved", "Approved", "look"], ["paid", "Paid", "good"], ["rejected", "Rejected", "bad"], ["reversed", "Reversed", "bad"]], { start: "draft", flow: true }),
        projectId: project("Project"), accountId: ref("Paid from", "accounts"), toolId: ref("Tool or service", "tools"),
        approvedBy: person("Approved by", { set: true, missing: "Not yet", sample: null }), paidOn: date("Paid on", { set: true, missing: "Not yet", sample: null }),
        payoutId: ref("Payout", "pay_payouts", { set: true, hide: true, sample: null }), about: long("Notes"),
      },
      facts: ["category", "amount", "spentOn", "vendor", "status", "projectId", "approvedBy", "paidOn"], factsMore: ["accountId", "toolId"],
      tabs: [["Notes", ["about"]], ["Linked", ["toolId", "accountId"]]],
      columns: ["title", "category", "amount", "spentOn", "status"], filters: ["status", "category", "projectId"], sort: "-spentOn", search: ["title", "vendor"], filesName: "Receipts",
      empty: "What the company spends. Each is approved by someone else before it is paid, and its receipt goes with it.",
      actions: {
        ask: { label: "Ask for approval", from: ["draft"], to: "waiting", main: true, note: "What the approver should know" },
        approve: { label: "Approve", from: ["waiting"], to: "approved", level: 3, another: true, step: "Approved", main: true },
        reject: { label: "Reject", from: ["waiting"], to: "rejected", level: 3, step: "Rejected", words: "Why not" },
        pay: { label: "Mark as paid", from: ["approved"], to: "paid", main: true, step: "Paid", ask: { accountId: ref("From account", "accounts", { required: true }), paidOn: date("Paid on", { required: true }) } },
        redo: { label: "Change it", from: ["approved", "rejected"], to: "draft", reopens: true, confirm: "It needs approval again after this." },
        reverse: { label: "Reverse it", from: ["paid"], to: "reversed", level: 3, step: "Reversed", words: "Why, like: it was refunded" },
      },
    },
    tools: {
      area: "finance", one: "tool or service", many: "tools and services", title: "name", who: ["ownerId"], dates: "nextOn", waits: ["waiting"], final: ["cancelled"],
      sealed: ["waiting", "active", "cancelled"], sealedWords: "An approved tool or service does not change. Cancel it and add it again with the new price.", removeWhile: ["draft"],
      fields: {
        name: text("Tool or service", { required: true, max: 120, placeholder: "Like: AI coding assistant" }), vendor: text("From", { max: 120 }),
        category: choice("Category", K.EXPENSE_CATEGORIES, { start: "tools" }), amount: money("Each time", { required: true }), every: choice("Paid", EVERY, { start: "month", pills: true }),
        nextOn: date("Next payment", { required: true, remind: [7, 1], remindWho: [], reminds: "Payment due:" }), ownerId: person("Looked after by"),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["active", "In use", "good"], ["cancelled", "Cancelled"]], { start: "draft", flow: true }), about: long("Notes"),
      },
      facts: ["vendor", "category", "amount", "every", "nextOn", "ownerId", "status"], tabs: [["Notes", ["about"]]],
      columns: ["name", "vendor", "amount", "every", "nextOn", "status"], filters: ["status", "category", "ownerId"], sort: "nextOn", search: ["name", "vendor"],
      parts: [["expenses", "toolId", "-spentOn"]],
      empty: "AI tools, hosting, domains and other things paid again and again. Once approved, each payment is recorded in one step.",
      actions: {
        ...K.approval("active", ["draft"]),
        charge: { label: "Record a payment", from: ["active"], main: true, ask: { charged: money("Amount", { required: true }), paidOn: date("Paid on", { required: true }), accountId: ref("From account", "accounts", { required: true }) } },
        stop: { label: "Cancel it", from: ["active"], to: "cancelled", level: 3, step: "Cancelled", words: "Why it is cancelled" },
      },
    },
    transfers: {
      area: "finance", one: "transfer", many: "transfers", title: "title", waits: ["asked"], remove: false, sealed: ["asked", "done", "refused"], sealedWords: "A transfer does not change. Refuse it and ask again.", files: false,
      fields: {
        title: text("Transfer", { max: 160, placeholder: "Filled in from the accounts if left empty" }),
        fromId: ref("From", "accounts", { required: true }), toId: ref("To", "accounts", { required: true }), amount: money("Amount", { required: true }), movedOn: date("On", { required: true }),
        status: choice("State", [["asked", "Asked for", "warn"], ["done", "Done", "good"], ["refused", "Refused", "bad"]], { start: "asked", flow: true }),
        approvedBy: person("Approved by", { set: true, missing: "Not yet", sample: null }), reason: long("Why", { required: true }),
      },
      facts: ["fromId", "toId", "amount", "movedOn", "status", "approvedBy"], tabs: [["Why", ["reason"]]],
      columns: ["title", "amount", "movedOn", "status"], filters: ["status"], sort: "-movedOn", search: ["title"],
      empty: "Money moved from one account to another, such as into the reserves. Someone else approves it before it counts.",
      actions: {
        approve: { label: "Approve and record", from: ["asked"], to: "done", level: 3, another: true, step: "Approved", main: true },
        refuse: { label: "Refuse", from: ["asked"], to: "refused", level: 3, step: "Refused", words: "Why not", tell: true },
      },
    },
    subscriptions: {
      area: "finance", one: "subscription", many: "subscriptions", title: "title", final: ["ended"], showFinal: true,
      fields: {
        title: text("Subscription", { required: true, max: 160, placeholder: "Like: clinic system, one branch" }),
        companyId: ref("Business", "companies", { required: true, parent: true }), productId: ref("Product", "products", { required: true }), offerId: ref("Price plan", "offers"),
        monthly: money("Every month", { placeholder: "From the price plan" }), startedOn: date("Since", { required: true }),
        status: choice("State", [["active", "Active", "good"], ["ended", "Ended"]], { start: "active", flow: true }), endedOn: date("Ended on", { set: true, missing: "" }), about: long("Notes"),
      },
      facts: ["companyId", "productId", "offerId", "monthly", "startedOn", "status", "endedOn"], tabs: [["Notes", ["about"]]],
      columns: ["title", "companyId", "productId", "monthly", "startedOn", "status"], partColumns: ["title", "monthly", "startedOn", "status"],
      filters: ["status", "productId", "companyId"], sort: "-startedOn", search: ["title"], parts: [["invoices", "subscriptionId", "-createdAt"]],
      empty: "Clients who pay every month for one of our products. Its monthly invoices are drafted by themselves.",
      actions: {
        stop: { label: "End it", from: ["active"], to: "ended", step: "Ended", words: "Why it ended" },
      },
    },
  }, {
    payTo: long("How clients pay, printed on invoices", { area: "finance", placeholder: "Like: bank name, account name and number" }),
    dueDays: number("Invoices are due this many days after they are issued, unless a date is set", { area: "finance", start: 15, min: 0, max: 180 }),
  });
})(this);

/* Email: from which mailbox, what it says, to whom, and what came back. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const L = typeof require === "function" ? require("../letters.js") : root.Letters;
  const { text, long, person, date, moment, choice, many, flag, email, phone, lines, number, ref } = K.fields;
  const ANSWERS = [["yes", "Interested", "good"], ["later", "Maybe later", "warn"], ["no", "Not interested"], ["stop", "Wants no emails", "bad"], ["away", "Away, automatic answer"], ["bounced", "Could not be delivered", "bad"]];
  const ATTACH = [["profile", "Company profile"], ["overview", "Overview of the product"], ["prices", "Price list"]];
  const gap = (label, before) => number(label, { min: 3, max: 60, placeholder: "As usual", when: (now) => now[before] });
  const words = (...list) => list.map((word) => [`{${word}}`, L.WORDS[word][1]]);
  const PERSON = words("name", "business", "city", "role", "line", "product", "me");
  const answered = { label: "They answered", done: "Answer noted", main: true, ask: {
    answer: choice("What came back", ANSWERS, { required: true, wide: "full", pills: true }), said: long("Their words", { max: 4000, wide: "full" }), followOn: date("Write again on", { when: (now) => now.answer === "later" }),
  } };

  K.add({
    mailings: {
      area: "email", one: "email campaign", many: "email campaigns", title: "title", who: ["ownerId"], final: ["done", "stopped"], waits: ["waiting"], sealed: ["waiting", "running", "paused", "done", "stopped"],
      sealedWords: "A campaign that waits for approval or goes out does not change by itself. Choose Change it first.",
      files: false, about: "The same offer to many people, each written to by name. Nothing goes out before someone who can approve has looked at it.",
      fields: {
        title: text("Name", { required: true, max: 120, placeholder: "Only your team sees this name" }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["running", "Going out", "go"], ["paused", "Paused", "warn"], ["done", "Finished", "good"], ["stopped", "Stopped", "bad"]], { start: "draft", flow: true }),
        mailboxId: ref("From", "mailboxes"), ownerId: person("Who looks for answers", { tell: true }), campaignId: ref("Campaign", "campaigns", { parent: true }), productId: ref("Product", "products"),
        startAt: moment("Starts on"), attach: many("Attach", ATTACH), attachTo: choice("To which email", [["1", "The first"], ["2", "The second"]], { start: "2", when: (now) => now.attach.length > 0 }),
        subject: text("Subject", { max: 150, wide: "full", placeholder: "What it is about, in a few words", hide: true }), body: long("First email", { max: 5000, hide: true, inserts: PERSON, placeholder: "Good day, {name}. Start with something about them, then one clear question." }),
        second: long("Second email", { max: 5000, hide: true, inserts: PERSON, placeholder: "Leave it empty, or write what goes to those who did not answer." }), secondAfter: gap("Days after the first", "second"),
        third: long("Third email", { max: 5000, hide: true, inserts: PERSON, placeholder: "Leave it empty, or write the last one. After that they are left alone." }), thirdAfter: gap("Days after the second", "third"),
        checkedOn: date("Answers looked for on", { set: true }), problem: text("What went wrong", { max: 500, set: true }),
      },
      facts: ["mailboxId", "startAt", "ownerId", "campaignId", "productId", "subject"], factsMore: ["secondAfter", "thirdAfter", "attach", "attachTo", "status"], tabs: [["First email", ["body"]], ["Second email", ["second"]], ["Third email", ["third"]], ["Days and files", ["secondAfter", "thirdAfter", "attach", "attachTo"]]],
      columns: ["title", "status", "startAt", "people", "sentAll", "answers", "ownerId"],
      columnsMore: { people: { name: "people", label: "People", type: "number" }, sentAll: { name: "sentAll", label: "Emails sent", type: "number" }, answers: { name: "answers", label: "Answers", type: "number" } },
      filters: ["status", "productId", "campaignId", "ownerId"], sort: "-startAt", stages: ["draft", "waiting", "running", "done"], tabbed: true, parts: [["recipients", "mailingId", "name", "People"], ["messages", "mailingId", "-id", "Emails"]],
      empty: "An email campaign is one offer to a few dozen people, with one or two follow-ups for those who do not answer.",
      actions: {
        ...K.approval("running", ["draft"], { approve: "Approve and send", done: "Approved" }),
        pause: { label: "Pause", from: ["running"], to: "paused", tell: true },
        resume: { label: "Go on", from: ["paused"], to: "running", level: 3, main: true, tell: true },
        change: { label: "Change it", from: ["paused"], to: "draft", reopens: true, confirm: "It needs approval again after this. Who was written to already does not get the same email twice." },
        check: { label: "I looked for answers", from: ["running"], done: "Follow-ups can go out today", hide: true },
        stop: { label: "Stop it", from: ["waiting", "running", "paused"], to: "stopped", tell: true, words: "Why it is stopped" },
      },
    },
    recipients: {
      area: "email", one: "person", many: "people", title: "name", files: false, picked: true, most: 300, removeWhile: ["waiting", "skipped"], keepWords: "They were written to already, so they stay here.",
      fields: {
        name: text("Name", { max: 200, set: true }), mailingId: ref("Email campaign", "mailings", { required: true, parent: true, set: true }), contactId: ref("Contact", "contacts", { required: true, set: true }),
        status: choice("State", [["waiting", "Not written to yet"], ["writing", "Written to", "go"], ["answered", "Answered", "good"], ["quiet", "No answer"], ["stopped", "Wants no emails", "bad"], ["failed", "Could not be delivered", "bad"], ["skipped", "Left out", "warn"]], { start: "waiting", flow: true }),
        line: text("Words only for them", { max: 400, wide: "full", placeholder: "Like: I saw your new branch in Mandaue." }),
        sent: number("Emails sent", { start: 0, set: true }), lastAt: moment("Last email", { set: true }), nextAt: moment("Next email", { set: true }), answer: choice("What came back", [["", "Nothing yet"], ...ANSWERS], { start: "", set: true }), reason: text("Why", { max: 300, set: true }),
      },
      facts: ["contactId", "status", "sent", "lastAt", "nextAt", "answer", "reason", "line"], columns: ["name", "contactId", "status", "line", "sent", "lastAt", "answer"], sort: "name", search: ["name"], parts: [["messages", "recipientId", "id", "Emails"]],
      partEmpty: "Nobody yet. Choose people from your contacts.",
      actions: { answer: { ...answered, from: ["writing", "quiet"] } },
    },
    messages: {
      area: "email", one: "email", many: "emails", title: "subject", who: ["ownerId"], waits: ["waiting"], final: ["answered", "failed", "cancelled"], sealed: ["waiting", "planned", "sending", "sent", "answered", "failed", "cancelled"],
      sealedWords: "This email is on its way or sent, so it cannot be changed.", removeWhile: ["draft", "cancelled"], keepWords: "Emails that were sent stay here.",
      about: "Every email that went out, by itself or in a campaign, and what came back.", filesName: "Files that go along", filesEmpty: "None. What you add here is sent with this email, like a proposal made for them.",
      fields: {
        subject: text("Subject", { required: true, max: 150, placeholder: "Subject" }), contactId: ref("To", "contacts", { required: true, parent: true }), kind: choice("Kind", [["email", "Email"], ["proposal", "Proposal", "look"], ["campaign", "From a campaign"]], { start: "email", locked: ["campaign"] }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["planned", "Goes out soon", "go"], ["sending", "On its way", "go"], ["sent", "Sent, no answer yet", "look"], ["answered", "Answered", "good"], ["failed", "Not delivered", "bad"], ["cancelled", "Taken back"]], { start: "draft", flow: true }),
        mailboxId: ref("From", "mailboxes"), templateId: ref("Template", "templates"), dealId: ref("Deal", "deals"), ownerId: person("Written by", { missing: "No one" }),
        attach: many("Attach", ATTACH), followOn: date("Follow up on", { remind: [0], reminds: "No answer yet. Follow up on" }), sendAt: moment("Send it on"), body: long("Text", { required: true, max: 8000, hide: true, placeholder: "Write it here, or choose a template above." }),
        mailingId: ref("Email campaign", "mailings", { set: true }), recipientId: ref("Person in it", "recipients", { set: true }), n: number("Which one", { set: true }),
        toName: text("Name", { set: true }), toAddress: email("Address", { set: true }), needsOk: flag("Needs approval", { set: true }), sentAt: moment("Sent", { set: true }), answer: choice("What came back", [["", "Nothing yet"], ...ANSWERS], { start: "", set: true }),
        answeredAt: moment("Answered", { set: true }), problem: text("What went wrong", { max: 500, set: true }), tries: number("Tries", { start: 0, set: true }), token: text("Token", { set: true, hide: true }), cold: flag("Says how to stop", { start: true, set: true }),
      },
      facts: ["contactId", "mailboxId", "templateId", "dealId", "followOn", "kind"], factsMore: ["toAddress", "ownerId", "mailingId", "attach", "status", "sendAt", "sentAt", "answer", "problem"], tabs: [["Text", ["body"]], ["Attach, or send it later", ["attach", "sendAt"]]],
      columns: ["subject", "contactId", "mailingId", "status", "sentAt", "answer"], partColumns: ["subject", "contactId", "status", "sentAt", "answer"], filters: ["status", "kind", "mailingId", "answer"], sort: "-id", search: ["subject", "toName", "toAddress"], showFinal: true,
      start: (app) => ({ ownerId: app.me.id, followOn: app.inDays("followUp") }), empty: "Emails to one person, like a proposal or an answer to a question. They go out from your mailbox and stay in the history of the contact.",
      actions: {
        send: { label: "Send it", from: ["draft"], to: "planned", main: true, done: "On its way", when: (row) => !row.needsOk },
        ask: { label: "Ask for approval", from: ["draft"], to: "waiting", main: true, note: "What the approver should know", when: (row) => row.needsOk },
        approve: { label: "Approve and send", from: ["waiting"], to: "planned", level: 3, step: "Approved", another: true, main: true },
        back: { label: "Send back", from: ["waiting"], to: "draft", level: 3, step: "Sent back", words: "What should change" },
        cancel: { label: "Take it back", from: ["waiting", "planned"], to: "cancelled", when: (row) => !row.mailingId },
        again: { label: "Try again", from: ["failed", "cancelled"], to: "draft", when: (row) => !row.mailingId },
        answer: { ...answered, from: ["sent"] },
      },
    },
    templates: {
      area: "email", one: "template", many: "templates", title: "name", files: false,
      fields: {
        name: text("Name", { required: true, max: 120 }), use: choice("For", [["first", "First email"], ["follow", "Follow-up"], ["proposal", "Proposal"], ["reply", "Answer"]], { start: "first", wide: "full" }), productId: ref("Product", "products"), marketId: ref("Market", "markets"),
        subject: text("Subject", { max: 150, wide: "full", placeholder: "A follow-up keeps the subject of the first" }), body: long("Text", { required: true, max: 8000, hide: true, inserts: words("name", "business", "city", "line", "product", "me", "price", "monthly") }),
      },
      facts: ["use", "productId", "marketId", "subject"], tabs: [["Text", ["body"]]], columns: ["name", "use", "subject", "productId", "marketId"], filters: ["use", "productId", "marketId"], sort: "name", search: ["name", "subject", "body"],
      empty: "Texts to start from. Words like {name} and {business} are filled in for each person.",
    },
    brochures: {
      area: "email", one: "attachment", many: "attachments", title: "title", sealed: ["current", "old"], sealedWords: "What is in use does not change. Add a new one, and it takes its place.", about: "What can go along with an email. Only what someone approved is ever sent.",
      fields: {
        title: text("Name", { required: true, max: 120 }), kind: choice("Kind", [...ATTACH, ["other", "Something else"]], { start: "profile" }), productId: ref("Product", "products"),
        status: choice("State", [["draft", "Not in use yet"], ["current", "In use", "good"], ["old", "Replaced"]], { start: "draft", flow: true }), about: long("What is new in it"),
      },
      facts: ["kind", "productId", "status"], tabs: [["What is new in it", ["about"]]], columns: ["title", "kind", "productId", "status"], filters: ["status", "kind", "productId"], sort: "title", stages: ["draft", "current"],
      filesName: "The file", filesEmpty: "Add the PDF here. Up to 5 MB.", empty: "The company profile, the overview of each product, and price lists, as PDF files.",
      actions: {
        use: { label: "Use this one", from: ["draft"], to: "current", level: 3, step: "Approved", main: true, confirm: "From now on this one is attached. The one that it replaces is kept." },
        retire: { label: "Stop using it", from: ["current"], to: "old", level: 3 },
      },
    },
    suppressions: {
      area: "email", one: "address", many: "addresses", title: "address", remove: false, keepWords: "Addresses stay on this list. Someone who can approve can lift one.", sealed: ["active", "lifted"], sealedWords: "Addresses on this list do not change.", showFinal: true, final: ["lifted"], stays: true, quick: false, files: false,
      about: "Nobody on this list gets an email from here, whoever tries to send one.",
      fields: {
        address: email("Email address", { required: true, max: 200, placeholder: "name@example.com" }), why: choice("Why", [["asked", "They asked", "warn"], ["link", "Used the link in an email", "warn"], ["bounced", "Could not be delivered", "bad"], ["we", "We decided so"]], { start: "asked", wide: "full" }),
        status: choice("State", [["active", "Gets no emails", "bad"], ["lifted", "Lifted"]], { start: "active", flow: true }), about: long("Notes"),
      },
      facts: ["why", "status"], tabs: [["Notes", ["about"]]], columns: ["address", "why", "status", "createdAt"], filters: ["why", "status"], sort: "-id", search: ["address", "about"], empty: "Whoever asks for no emails lands here, by the link in each email or by hand.",
      actions: { lift: { label: "Lift it", from: ["active"], to: "lifted", level: 3, step: "Lifted", words: "Why they may get emails again, and who said so" } },
    },
    mailboxes: {
      area: "email", one: "mailbox", many: "mailboxes", title: "name", needs: 3, quick: false, files: false, who: ["ownerId"],
      about: "The company addresses that emails go out from. The password is sealed, and nobody can read it back.",
      fields: {
        name: text("Name that people see", { required: true, max: 80, placeholder: "Name that people see as the sender" }), address: email("Email address", { required: true, max: 200 }), host: text("Server for sending", { required: true, max: 200, placeholder: "smtp.example.com" }),
        port: choice("Port", [["465", "465"], ["587", "587"]], { start: "465" }), login: text("User name", { max: 200, placeholder: "The address, unless they say otherwise" }), daily: number("Emails a day, at most", { required: true, start: 30, min: 1, max: 200 }), ownerId: person("Whose it is"),
        role: text("Position", { max: 80, placeholder: "Like Marketing Officer" }), phone: phone("Phone"),
        status: choice("State", [["new", "Not tried yet", "warn"], ["ready", "Works", "good"], ["broken", "Does not work", "bad"], ["paused", "Resting"]], { start: "new", flow: true }), testedAt: moment("Tried", { set: true }), problem: text("What went wrong", { max: 500, set: true }), advice: lines("What to look at", { set: true, start: [] }),
      },
      facts: ["address", "ownerId", "daily", "status"], factsMore: ["testedAt"], tabs: [["Server", ["host", "port", "login"]], ["In the signature", ["role", "phone"]]], columns: ["name", "address", "status", "daily", "sentToday", "testedAt"], columnsMore: { sentToday: { name: "sentToday", label: "Sent today", type: "number" } },
      sort: "name", empty: "Add the address that emails should come from. Your mail provider has the name of its server for sending.",
      actions: { rest: { label: "Let it rest", from: ["ready", "broken"], to: "paused", level: 3 }, wake: { label: "Use it again", from: ["paused"], to: "new", level: 3, main: true } },
    },
  }, {
    signature: long("Signature", { area: "email", start: "{me}\n{position}, {company}\n{phone} · {email}\n{website}", max: 600, about: "The same under every email. {me}, {position}, {phone} and {email} are those of the mailbox. {company}, {address} and {website} are the company's." }),
    restDays: number("Days before the same person can be in another email campaign", { area: "email", start: 60, min: 0, max: 365 }),
    proposalOk: flag("Proposals need approval before they go out", { area: "email", start: true }),
  });
  Object.assign(K, { ANSWERS, ATTACH });
})(this);

/* Email: what each person gets to see, who is in a campaign, and what came back. letters.js puts the words together,
   here and on the server, so what these pages show is what goes out. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const L = window.Letters;
  const { esc, plural, options, listed, whenText, sizeText } = window.UI;
  const can = (level) => K.level(D.app.me, "email") >= level;
  const asked = () => new URLSearchParams(location.hash.split("?")[1]);
  const { recipients, messages } = K.KINDS;

  /* ---- Emails that were approved and are due go out: on working days by themselves, and in between whenever someone has the
     tracker open, or right after something was approved ---- */
  const letGo = () => D.app.api("GET", "/api/send").then((res) => res.sent && D.app.look());
  setInterval(() => D.app?.me && !D.app.isGated() && !document.hidden && can(1) && letGo(), 300e3);
  const afterStep = (name) => ["send", "approve", "resume", "check"].includes(name) && letGo();

  /* ---- An email as they get it. Words in braces that nobody could fill in stand out. ---- */
  const marked = (text) => D.linked(text).replace(/\{\w*\}/g, "<mark>$&</mark>");
  const files = (list) => (list?.length ? `<ul class="paper-files">${list.map((f) => `<li><a href="/api/files/${f.id}" download>${esc(f.name)}</a> ${sizeText(f.size)}</li>`).join("")}</ul>` : "");
  function paper({ to, subject, body, attached }, letter) {
    const box = letter?.mailbox;
    return `<article class="paper"><dl>${letter ? `<div><dt>From</dt><dd>${box ? `${esc(box.name)} <span>${esc(box.address)}</span>` : "<span>No mailbox chosen yet</span>"}</dd></div><div><dt>To</dt><dd>${to}</dd></div>` : ""}
        <div class="full"><dt>Subject</dt><dd><b>${marked(subject || "")}</b></dd></div></dl>
      <div class="paper-text">${marked(body)}</div>${letter?.sign ? `<p class="paper-sign">${esc(letter.sign)}</p>` : ""}
      ${letter ? `<p class="paper-end">${esc(L.ending({ company: letter.company }))}${letter.stop ? '<br /><u>Stop these emails</u>' : ""}</p>` : ""}${files(attached)}</article>`;
  }
  const EXAMPLES = Object.fromEntries(Object.entries(L.WORDS).map(([word, [example]]) => [word, example]));

  /* ---- A campaign: the emails, as any of its people gets them ---- */
  const goOn = (words, button, late) => `<div class="next${late ? " late" : ""}"><p>${words}</p>${button ? `<div class="actions">${button}</div>` : ""}</div>`;
  const step = (kind, id, name, words) => `<button type="button" class="btn primary" data-act="step" data-kind="${kind}" data-id="${id}" data-step="${name}">${esc(words)}</button>`;
  D.more.mailings = {
    afterStep,
    buttons: ({ row }) => (row.status === "draft" && row.can.change ? `<button type="button" class="btn outline" data-act="use-templates" data-id="${row.id}">Texts from templates</button>` : ""),
    top: ({ row, people, count, letter }) => {
      const box = letter.mailbox;
      const abroad = [...new Set(people.map((p) => p.company?.country).filter((name) => name && name !== "Philippines"))].sort();
      const looked = row.checkedOn === K.today();
      const parts = [
        row.problem && `<p class="alert">${esc(row.problem)}</p>`,
        row.status === "running" && box?.status !== "ready" && `<p class="alert">Nothing goes out now: the mailbox ${box ? `<a href="${D.hrefOf("mailboxes", box.id)}">${esc(box.name)}</a> has to be tried first` : "is gone"}.</p>`,
        row.status === "running" && count.due > 0 && (looked ? goOn(`<b>${plural(count.due, "follow-up goes", "follow-ups go")} out today</b>, a few at a time, between ${letter.hours[0]} AM and ${letter.hours[1] - 12} PM.`)
          : goOn(`<b>${plural(count.due, "follow-up is", "follow-ups are")} due.</b> Look in the mailbox for answers first, and note them under People. Whoever answered gets no other one.`, can(2) && row.can.actions.includes("check") ? step("mailings", row.id, "check", "I looked for answers") : "", true)),
        row.sentAll > 0 && `<section><dl class="tiles blueprint">${[["People", row.people], ["Emails sent", row.sentAll], ["Answers", row.answers], ["Interested", count.interested], ["Want no emails", count.stopped], ["Not delivered", count.failed]].map(([name, value]) => C.tile({ name, value })).join("")}</dl></section>`,
        row.status === "draft" && !people.length && goOn("<b>Nobody is in it yet.</b> Choose from the contacts in Sales whom it goes to.", `<a class="btn primary" href="#/email/pick?mailing=${row.id}">Choose people</a>`),
        ["draft", "waiting"].includes(row.status) && abroad.length && `<p class="alert soft">Some of them are in ${esc(listed(abroad))}. Countries like Canada, Australia and Germany allow emails like this only to people who agreed to get them. Look up the rules of each country before this goes out.</p>`,
      ];
      return parts.filter(Boolean).join("");
    },
    sections: ({ row, people, letter }) => {
      if (!row.body) return '<p class="blank">The first email has no text yet. Write it under Edit, or start from a template.</p>';
      const texts = [["First email", row.subject, row.body], ...(row.second ? [[`After ${plural(row.secondAfter, "day")}`, `Re: ${row.subject}`, row.second]] : []), ...(row.third ? [[`After ${plural(row.thirdAfter, "more day", "more days")}`, `Re: ${row.subject}`, row.third]] : [])];
      const query = asked();
      const n = Math.min(Math.max(Number(query.get("letter")) || 1, 1), texts.length);
      const person = people.find((p) => p.id === Number(query.get("as"))) ?? people.find((p) => !p.trouble) ?? people[0];
      const { contact, company, line } = person ?? {};
      const facts = person ? L.factsOf({ contact, company: company ?? {}, product: letter.product, mailbox: letter.mailbox, line, peso: K.peso }) : EXAMPLES;
      const [, subject, body] = texts[n - 1];
      const to = person ? `${D.refLink("contacts", person.contactId, contact.name ?? undefined)} <span>${esc(contact.email ?? "")}</span>` : "<span>Someone, with made-up words until you choose people</span>";
      return `<section class="letter"><div class="head"><h2>What they get</h2><div class="actions">
          ${texts.length > 1 ? `<div class="switch" role="group" aria-label="Which email">${texts.map(([name], i) => `<button type="button" data-act="which-letter" data-id="${i + 1}" aria-pressed="${i + 1 === n}">${esc(name)}</button>`).join("")}</div>` : ""}
          ${people.length ? `<select data-filter="as" aria-label="As this person gets it">${options(people.map((p) => [p.id, `${p.contact.name ?? "Deleted"}${p.trouble ? " (cannot get it)" : ""}`]), person.id)}</select>` : ""}</div></div>
        ${paper({ to, subject: L.fill(subject, facts), body: L.fill(body, facts), attached: row.attachTo === String(n) ? letter.files : [] }, { ...letter, stop: true })}</section>`;
    },
    side: ({ row }) => (["draft", "waiting"].includes(row.status) && row.body ? D.gateHtml({ name: "Is it worth reading?", checks: L.advice(row.subject, row.body) }) : ""),
  };

  /* Who is in it: until it is approved with the words only for them, then with what came back */
  const chip = (name, row) => (row[name] ? D.chip(recipients.fields[name], row[name]) : "");
  D.more.recipients = {
    partTools: ({ row }) => (row.status === "draft" && row.can.change ? `<a class="btn quiet" href="#/email/pick?mailing=${row.id}">Choose people</a>` : ""),
    list: ({ rows }, { row: mailing, people }) => {
      const before = ["draft", "waiting"].includes(mailing.status);
      const known = new Map(people.map((p) => [p.id, p]));
      const line = (r) => {
        const { contact = {}, company, trouble } = known.get(r.id) ?? {};
        const name = `<th scope="row">${D.refLink("contacts", r.contactId, contact?.name ?? undefined)}<small>${esc(company?.name ?? "")}</small></th>`;
        const button = (act, words, more = "") => `<button type="button" class="link" data-act="${act}" data-id="${r.id}" ${more} aria-label="${esc(words)}: ${esc(r.name)}">${esc(words)}</button>`;
        if (before) {
          return `<tr>${name}<td data-label="Words only for them">${mailing.status === "draft" && r.can.change ? `<input type="text" data-line="${r.id}" data-keep="line ${r.id}" value="${esc(r.line)}" maxlength="${recipients.fields.line.max}" placeholder="${esc(recipients.fields.line.placeholder)}" aria-label="Words only for ${esc(r.name)}" />` : esc(r.line) || '<span class="quiet-text">None</span>'}</td>
            <td data-label="">${trouble ? `<span class="chip tone-bad">${esc(trouble)}</span>` : '<span class="chip tone-good">Can get it</span>'}</td><td data-label="" class="keep"><a href="${D.hrefOf("mailings", mailing.id, `as=${r.id}`)}">See it</a> ${r.can.remove ? button("take-out", "Take out") : ""}</td></tr>`;
        }
        return `<tr>${name}<td data-label="">${chip("status", r)}${r.reason ? `<small>${esc(r.reason)}</small>` : ""}</td><td class="num" data-label="Emails">${r.sent}</td><td class="keep"${r.lastAt ? "" : ' data-none=""'} data-label="Last one">${r.lastAt ? esc(whenText(r.lastAt)) : ""}</td>
          <td data-label=""${r.answer || r.can.actions.length ? "" : ' data-none=""'}>${r.answer ? chip("answer", r) : ""} ${r.can.actions.includes("answer") ? button("step", "They answered", 'data-kind="recipients" data-step="answer"') : ""}</td></tr>`;
      };
      const heads = before ? ["Person", "Words only for them", "", ""] : ["Person", "State", "Emails", "Last one", "What came back"];
      return `<div class="sheet-box" tabindex="0" role="region" aria-label="People" data-scroll="people"><table class="list members"><thead><tr>${heads.map((name) => `<th scope="col"${name === "Emails" ? ' class="num"' : ""}>${name || '<span class="sr-only">More</span>'}</th>`).join("")}</tr></thead><tbody>${rows.map(line).join("")}</tbody></table></div>`;
    },
  };
  document.addEventListener("change", async ({ target }) => {
    if (!target.dataset.line) return;
    const row = D.rowInSight("recipients", Number(target.dataset.line));
    if (row && target.value.trim() !== row.line) await D.sendOrSay("PATCH", `/api/records/recipients/${row.id}`, { version: row.version, line: target.value });
  });

  /* ---- Choosing people, from the contacts in Sales. Whoever cannot get it shows why. ---- */
  const chosen = new Map(); /* The people that are ticked, by campaign */
  const chosenFor = (id) => chosen.get(id) ?? chosen.set(id, new Set()).get(id);
  let ways = { markets: [], cities: [] }; /* What there is to filter by, from the last answer */
  function pickView({ query }) {
    const id = Number(query.get("mailing")) || 0;
    const url = `/api/more/pick?${query}`;
    ways = D.load(url).data?.markets ? D.load(url).data : ways;
    const select = (name, label, pairs) => `<label>${label} <select data-filter="${name}">${options([["", "Any"], ...pairs], query.get(name) ?? "")}</select></label>`;
    return `<nav class="crumbs" aria-label="Where this is"><a href="${D.hrefOf("mailings")}">Campaigns</a>${ways.mailing?.id === id ? `<a href="${D.hrefOf("mailings", id)}">${esc(ways.mailing.title)}</a>` : ""}</nav>
      ${D.head("Choose people", "From the contacts in Sales, except those who are in it already. A few dozen that fit well bring more than hundreds that do not.")}
      <div class="filters sieve"><label class="grow">Search <input type="search" data-filter="q" value="${esc(query.get("q") ?? "")}" placeholder="Name of a person or a business" /></label>
        <div>${select("market", "Market", ways.markets.map((m) => [m.id, m.name]))}${select("city", "City", ways.cities.map((c) => [c, c]))}${select("state", "State", K.KINDS.companies.fields.status.of)}</div></div>
      ${D.withData(url, ({ rows, more, mailing }) => {
        if (mailing.status !== "draft") return '<p class="blank">People are chosen before a campaign is approved.</p>';
        if (!rows.length) return '<p class="blank">Nobody here. Change the filters, or add contacts in Sales first.</p>';
        const own = chosenFor(id);
        const good = rows.filter((r) => !r.trouble);
        const line = (r) => `<tr><th scope="row"><label class="pick"><input type="checkbox" data-pick="${r.id}"${own.has(r.id) ? " checked" : ""}${r.trouble ? " disabled" : ""} /> ${esc(r.contact.name)}</label></th><td data-label="Business">${esc(r.company?.name ?? "")}</td><td${r.company?.market ? "" : ' data-none=""'} data-label="Market">${esc(r.company?.market ?? "")}</td>
          <td${r.company?.city ? "" : ' data-none=""'} data-label="City">${esc(r.company?.city ?? "")}</td><td data-label="">${r.trouble ? `<span class="quiet-text">${esc(r.trouble)}</span>` : '<span class="chip tone-good">Can get it</span>'}</td></tr>`;
        return `${more ? `<p class="hint after">Only the first ${rows.length} are here. Use the filters to see the others.</p>` : ""}
          <div class="sheet-box" tabindex="0" role="region" aria-label="Contacts"><table class="list"><thead><tr><th scope="col"><label class="pick"><input type="checkbox" data-pick="all"${good.length && good.every((r) => own.has(r.id)) ? " checked" : ""}${good.length ? "" : " disabled"} /> Name</label></th>${["Business", "Market", "City", ""].map((name) => `<th scope="col">${name || '<span class="sr-only">Can they get it</span>'}</th>`).join("")}</tr></thead><tbody>${rows.map(line).join("")}</tbody></table></div>
          <div class="foot-bar"><p role="status">${chosenWords(own.size)}</p><button type="button" class="btn primary" data-act="add-people" data-id="${id}"${own.size ? "" : " disabled"}>Add to the campaign</button></div>`;
      })}`;
  }
  const chosenWords = (n) => (n ? `<b>${plural(n, "person", "people")}</b> chosen` : "Nobody chosen yet");
  document.addEventListener("change", ({ target }) => {
    if (!target.dataset.pick) return;
    const own = chosenFor(Number(asked().get("mailing")));
    const boxes = target.dataset.pick === "all" ? [...document.querySelectorAll("[data-pick]:not([data-pick=all], :disabled)")] : [target];
    for (const box of boxes) {
      box.checked = target.checked;
      own[target.checked ? "add" : "delete"](Number(box.dataset.pick));
    }
    document.querySelector(".foot-bar p").innerHTML = chosenWords(own.size);
    document.querySelector(".foot-bar .btn").disabled = !own.size;
  });

  /* ---- One email ---- */
  D.more.messages = {
    afterStep,
    sections: ({ row, names, letter }) => `<section class="letter"><h2>${row.sentAt ? "What went out" : "What they get"}</h2>
      ${paper({ to: `${D.refLink("contacts", row.contactId, names.contacts?.[row.contactId])} <span>${esc(row.toAddress)}</span>`, subject: row.subject, body: row.body, attached: letter.files }, letter)}</section>`,
  };
  const example = { sections: ({ row }) => `<section class="letter"><h2>With made-up words</h2>${paper({ subject: L.fill(row.subject || "The subject of the first email", EXAMPLES), body: L.fill(row.body, EXAMPLES) })}</section>` };
  D.more.templates = {
    ...example, side: ({ row }) => (row.use === "first" ? D.gateHtml({ name: "Is it worth reading?", checks: L.advice(row.subject, row.body) }) : ""),
    buttons: ({ row }) => (K.canAdd(D.app.me, "messages") ? `<button type="button" class="btn outline" data-act="write-email" data-template="${row.id}" data-name="${esc(row.name)}" data-use="${row.use}">Write an email with it</button>` : ""),
  };
  /* A template in the form is filled in for the person it goes to, as long as nobody typed something else there. */
  messages.started = (form) => {
    const box = (name) => form.querySelector(`[name="${name}"]`);
    let ours = { subject: "", body: "" };
    const fill = async () => {
      const [template, contact, deal, mailbox] = ["templateId", "contactId", "dealId", "mailboxId"].map((name) => box(name)?.value ?? "");
      if (!template || !["subject", "body"].every((name) => box(name).value === ours[name])) return;
      const res = await D.app.api("GET", `/api/more/letter?${new URLSearchParams({ template, contact, deal, mailbox })}`);
      if (!res.ok || !form.contains(box("body"))) return;
      ours = { subject: res.subject, body: res.body };
      for (const name of ["subject", "body"]) box(name).value = res[name];
    };
    if (box("templateId")?.value) fill();
    return fill;
  };

  /* ---- Writing to a contact, or about a deal, from their own pages ---- */
  const writeButton = (words, data) => `<button type="button" class="btn outline" data-act="write-email" ${Object.entries(data).filter(([, value]) => value).map(([name, value]) => `data-${name}="${esc(value)}"`).join(" ")}>${esc(words)}</button>`;
  const also = (kind, name, draw) => {
    const more = (D.more[kind] ??= {});
    const had = more[name];
    more[name] = (data) => `${had?.(data) ?? ""}${draw(data)}`;
  };
  also("contacts", "buttons", ({ row }) => (K.canAdd(D.app.me, "messages") && row.email && !row.noEmail ? writeButton("Write an email", { contact: row.id, name: row.name }) : ""));
  also("deals", "buttons", ({ row, names }) => (K.canAdd(D.app.me, "messages") && K.OPEN_STAGES.includes(row.status) ? writeButton("Write an email", { deal: row.id, about: row.title, contact: row.contactId, name: names.contacts?.[row.contactId] }) : ""));

  /* ---- A mailbox: its password, whether it works, and what to look at first ---- */
  D.more.mailboxes = {
    buttons: ({ row }) => (row.can.change ? `<button type="button" class="btn ${row.hasKey ? "outline" : "sheet"}" data-act="mailbox-password" data-id="${row.id}">${row.hasKey ? "Change the password" : "Enter the password"}</button>${row.hasKey ? `<button type="button" class="btn ${row.status === "ready" ? "outline" : "sheet"}" data-act="try-mailbox" data-id="${row.id}">Send me a test</button>` : ""}` : ""),
    top: ({ row, sealing }) => `${row.problem ? `<p class="alert">${esc(row.problem)}</p>` : ""}
      ${sealing || !row.can.change ? "" : '<p class="alert soft">Passwords cannot be sealed yet. On Vercel, set SECRET_KEY to a long random text first, then deploy again. The README says how.</p>'}
      ${row.advice.length ? `<section class="words"><h2>What to look at before many emails go out</h2><ul>${row.advice.map((line) => `<li>${D.linked(line)}</li>`).join("")}</ul></section>` : ""}
      <section class="words"><h2>Which password</h2><p>Google and Microsoft want a separate one for programs like this, called an app password. You make it in the settings of that mailbox, and can take it back there at any time. Other providers often take the usual one.</p></section>`,
  };

  /* ---- What it all brought in ---- */
  function resultsView({ query }) {
    const by = query.get("by") ?? "month";
    const about = "Counted from what went out and what came back. Whether someone opened an email is not counted: that takes hidden pictures that tell on people.";
    return `${D.head("Results", about)}${C.periodBar(query, K.today())}${D.withData(`/api/more/emails?by=${by}&at=${query.get("at") ?? ""}`, ({ now, over, sales, campaigns }) => {
      const { all: spans } = window.Period.span(by, query.get("at") || K.today());
      const tile = (name, list, more) => (list ? C.tile({ name, value: list.at(-1), before: list.at(-2), ...more }) : "");
      const share = (n, of) => (of ? `${n} (${Math.round((n / of) * 100)}%)` : n);
      return `<dl class="tiles blueprint">${tile("People written to", over.written)}${tile("Emails sent", over.emails)}${tile("Answers", over.replies)}${tile("Interested", over.interested)}${tile("Meetings and demos", sales.meetings)}${tile("Won", sales.won)}${tile("Not delivered", over.bounced, { good: "down" })}${tile("Want no emails", over.optOuts, { good: "down" })}</dl>
        <div class="charts">${C.overTime({ title: "People written to", about: "First emails only, not the follow-ups", spans, series: [{ name: "People", values: over.written }], none: "No email went out yet." })}
          ${C.overTime({ title: "Answers", about: "On the day they were noted", spans, as: "stack", series: [{ name: "Interested", slot: 2, values: over.interested }, { name: "Other answers", slot: 3, values: over.replies.map((n, i) => n - over.interested[i]) }], none: "No answer was noted yet." })}</div>
        <section class="part"><div class="head"><h2>Campaigns with emails in ${esc(now.name)}</h2></div>${campaigns.length ? C.table("Campaign", ["Written to", "Emails", "Answers", "Interested", "Want no emails", "Not delivered"],
          campaigns.map((m) => [m.title, m.written, m.sent, share(m.replies, m.written), share(m.interested, m.written), m.stopped, m.bounced])) : '<p class="blank thin">None in this time.</p>'}</section>`;
    })}`;
  }

  D.area("email", "Growth", [
    { key: "mailings", kind: "mailings", name: "Campaigns" }, { key: "messages", kind: "messages", name: "Emails" }, { key: "templates", kind: "templates" }, { key: "brochures", kind: "brochures" },
    { key: "suppressions", kind: "suppressions", name: "Do not email" }, { key: "mailboxes", kind: "mailboxes" }, { key: "results", name: "Results", view: resultsView }, { key: "pick", name: "Choose people", view: pickView, aside: true },
  ]);

  const say = async (work, words) => {
    const res = await work;
    D.app.toast(res.ok ? words(res) : res.error);
    D.app.render();
    return res;
  };
  const tryMailbox = (id) => {
    D.app.toast("Trying it out. This takes a few seconds.");
    return say(D.send("POST", `/api/mailboxes/${id}/try`), (res) => `It works. A test went to ${res.to}.`);
  };
  Object.assign(D.actions, {
    "which-letter": (el) => D.adjust({ letter: el.dataset.id }),
    "take-out": async (el) => {
      const id = Number(el.dataset.id);
      const name = D.rowInSight("recipients", id)?.name;
      const res = await D.sendOrSay("DELETE", `/api/records/recipients/${id}`);
      if (res.ok) D.app.toast(`${name} is out.`, () => D.sendOrSay("POST", `/api/records/recipients/${id}/restore`));
    },
    "add-people": async (el) => {
      const id = Number(el.dataset.id);
      el.disabled = true;
      const res = await D.send("POST", "/api/more/people", { mailing: id, contacts: [...chosenFor(id)] });
      el.disabled = false;
      if (!res.ok) return D.app.toast(res.error);
      chosen.delete(id);
      D.app.toast(`${plural(res.added, "person", "people")} added.`);
      location.hash = D.hrefOf("mailings", id, "part=recipients");
    },
    "use-templates": (el) => {
      const row = D.rowInSight("mailings", Number(el.dataset.id));
      const field = (name, label) => K.fields.ref(label, "templates", { name, wide: "full", placeholder: "Leave it as it is" });
      D.ask({ heading: "Texts from templates", name: row.title, words: "Each takes the place of what is there now. You can change it after that.", button: "Use them",
        fields: [field("first", "First email"), field("second", "Second email"), field("third", "Third email")],
        send: (values) => D.send("POST", "/api/more/templates", { id: row.id, ...values }).then((res) => (res.ok && D.app.render(), res)) });
    },
    "write-email": ({ dataset: { contact, deal, about, name, template, use } }) => D.openForm("messages", undefined, {
      preset: { ...(contact ? { contactId: Number(contact) } : {}), ...(deal ? { dealId: Number(deal) } : {}), ...(template ? { templateId: Number(template), kind: use === "proposal" ? "proposal" : "email" } : {}) },
      names: { ...(contact ? { contacts: { [contact]: name } } : {}), ...(deal ? { deals: { [deal]: about } } : {}), ...(template ? { templates: { [template]: name } } : {}) },
      after: (id) => (location.hash = D.hrefOf("messages", id)),
    }),
    "mailbox-password": (el) => {
      const row = D.rowInSight("mailboxes", Number(el.dataset.id));
      D.ask({ heading: "Password", name: row.address, words: `Only the server at ${row.host} ever gets it. It is sealed, and nobody can read it back, admins included.`, button: "Save and try it out",
        fields: [K.fields.text("App password", { name: "password", required: true, secret: true, max: 300, wide: "full" })],
        send: async (values) => {
          const res = await D.send("POST", "/api/more/mailbox-password", { id: row.id, ...values });
          if (res.ok) tryMailbox(row.id);
          return res;
        } });
    },
    "try-mailbox": async (el) => {
      el.disabled = true;
      await tryMailbox(Number(el.dataset.id));
    },
  });
})();

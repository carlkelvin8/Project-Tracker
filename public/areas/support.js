/* Support: how it stands, the next thing on a ticket, the clients' own pages, and who may reach production. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { esc, plural, dateText, whenText } = window.UI;
  const { button } = D;

  const keeper = (me) => K.level(me, "support") >= 2;
  const OPEN = ["new", "acknowledged", "reproducing", "troubleshooting", "escalated"];
  const state = (key) => D.chip(K.KINDS.tickets.fields.status, key);
  const priority = (key) => D.chip(K.KINDS.tickets.fields.priority, key);
  const ticketLine = (t, when) => `<li><a href="${D.hrefOf("tickets", t.id)}">#${t.id} ${esc(t.title)}</a>${priority(t.priority)}<span>${esc(when(t))}</span>${state(t.status)}</li>`;
  const points = (heading, rows) => `<section class="part"><div class="head"><h2>${esc(heading)}</h2></div><ul class="points">${rows.join("")}</ul></section>`;
  const linkOf = (token) => `${location.origin}/help.html#${token}`;

  /* ---- How support stands ---- */
  const part = (n, of) => (of ? Math.round((n / of) * 100) : null);
  function overviewView() {
    const actions = K.canAdd(D.app.me, "tickets") ? button("new-record", "New ticket", { kind: "tickets" }, "primary") : "";
    return `${D.head("Support", "What clients wait for, and how fast they get it.", actions)}
      ${D.withData("/api/more/support", ({ open, waiting, unanswered, late, month, rating, weeks, opened, solved, renewals, monthly }) => {
        const all = Object.values(open).reduce((a, b) => a + b, 0);
        const waits = [["resolved", "Solved, to be checked"], ["verified", "Checked, the client not told yet"], ["told", "Told, to be closed"]].filter(([key]) => waiting[key]);
        const tiles = [
          { name: "Tickets open", value: all, href: "#/support/tickets" },
          { name: "Urgent and high open", value: (open.urgent ?? 0) + (open.high ?? 0), href: "#/support/tickets?priority=urgent" },
          { name: "Answered in time, last 30 days", value: part(month.answeredInTime, month.answered), format: "percent", words: month.answered ? `${month.answeredInTime} of ${month.answered}` : "" },
          { name: "Solved in time, last 30 days", value: part(month.solvedInTime, month.solved), format: "percent", words: month.solved ? `${month.solvedInTime} of ${month.solved}` : "" },
          { name: "Clients' rating, last 90 days", value: rating.average === null ? null : Math.round(rating.average * 10) / 10, words: rating.n ? `of 5, from ${plural(rating.n, "rating")}` : "" },
          { name: "Every month from agreements", value: monthly.n, format: "money", words: plural(monthly.agreements, "agreement"), href: "#/support/agreements" },
        ];
        return `<dl class="tiles blueprint">${tiles.map((t) => C.tile(t)).join("")}</dl>
          ${unanswered.length ? points("Not answered yet, past the time", unanswered.map((t) => ticketLine(t, (x) => `Was due ${whenText(x.answerBy)}`))) : ""}
          ${late.length ? points("Past the time to solve", late.map((t) => ticketLine(t, (x) => `Was due ${whenText(x.solveBy)}`))) : ""}
          ${waits.length ? points("Waiting for a next step", waits.map(([key, words]) => `<li><a href="#/support/tickets?status=${key}">${esc(words)}</a><span>${plural(waiting[key], "ticket")}</span></li>`)) : ""}
          <div class="charts">${C.overTime({ title: "Tickets opened and solved", about: "Each week, for the last 12 weeks", spans: weeks, series: [{ name: "Opened", values: opened }, { name: "Solved", slot: 2, values: solved }], none: "No ticket was opened in these weeks." })}</div>
          ${renewals.length ? points("Agreements to renew or end", renewals.map((a) => `<li><a href="${D.hrefOf("agreements", a.id)}">${esc(a.title)}, ${esc(a.company)}</a><span>${a.endOn < K.today() ? "Ended" : a.renews === "auto" ? "Goes on" : "Renews"} ${esc(dateText(a.endOn))}</span><span>${esc(K.peso(a.monthly))} a month</span></li>`)) : ""}
          ${points("What each priority means", K.PRIORITIES.map(([key]) => `<li>${priority(key)}<span>${esc(K.PRIORITY_WORDS[key])}</span></li>`))}`;
      })}`;
  }

  /* ---- A ticket: what comes next, and how much time there is ---- */
  const inTime = (at, by) => (new Date(at) <= new Date(by) ? "in time" : "late");
  function nextOn(row) {
    const late = (by) => new Date(by) < new Date();
    const clock = (words, by) => [`${late(by) ? "Past the time: " : ""}${words} ${whenText(by)}`, late(by)];
    if (row.status === "new") return clock("Answer by", row.answerBy);
    if (OPEN.includes(row.status)) return clock("Solve by", row.solveBy);
    if (row.status === "resolved") return [`Solved ${whenText(row.solvedAt)}, ${inTime(row.solvedAt, row.solveBy)}. Someone else checks that it works.`, false];
    if (row.status === "verified") return ["Checked. Tell the client now.", false];
    if (row.status === "told") return [`The client was told ${whenText(row.toldAt)}. Close it when nothing more comes back.`, false];
    return null;
  }
  D.more.tickets = {
    top: ({ row, links }) => {
      const next = nextOn(row);
      const client = !row.companyId || row.onlyUs ? "" : links ? "The client follows it on their own page."
        : keeper(D.app.me) ? "The client has no page of their own yet." : "";
      if (!next && !client) return "";
      return `<div class="next${next?.[1] ? " late" : ""}"><p>${next ? `<b>${esc(next[0])}</b>` : ""} ${esc(client)}</p>
        ${client && !links && keeper(D.app.me) ? `<div class="actions">${button("new-link", "Make their link", { company: row.companyId, ticket: row.id }, "quiet")}</div>` : ""}</div>`;
    },
    buttons: ({ row }) => (row.fromEmail ? `<a class="btn outline" href="mailto:${esc(row.fromEmail)}?subject=${encodeURIComponent(`[#${row.id}] ${row.title}`)}">Email them</a>` : ""),
    fileTools: (file, row) => (row.can.change && row.companyId ? `<button type="button" data-act="share-file" data-id="${file.id}">${file.shared ? "Hide from client" : "Show to client"}</button>` : ""),
  };

  /* ---- Access: what has to be taken away ---- */
  D.more.grants = {
    above: () => D.withData("/api/more/access", ({ now, over, all }) => `<section class="access">${over.length ? `<div class="next late"><p><b>${plural(over.length, "access", "accesses")} past the end date.</b> Take ${over.length === 1 ? "it" : "them"} away in the system, then mark it here.</p></div>
        <ul class="points">${over.map((g) => `<li><a href="${D.hrefOf("grants", g.id)}">${esc(g.title)}</a><span>${esc(g.person)}</span><span>Ended ${esc(dateText(g.expiresOn))}</span></li>`).join("")}</ul>` : ""}
      <p class="quiet-text">${now.length ? `${plural(now.length, "access", "accesses")} in force${all ? "" : " for you"}.` : all ? "Nobody has access to production right now." : "You have no access to production right now."}</p></section>`),
  };

  /* ---- The clients' own pages ---- */
  function linksView() {
    const when = (at) => (at ? esc(dateText(K.dayOf(at))) : "Never");
    return `${D.head("Client links", "With their link a client reports problems, follows them, and rates the answer, without an account. It shows only their own business.", button("new-link", "Make a link", {}, "primary"))}
      ${D.withData("/api/more/client-links", ({ rows }) => (rows.length ? `<div class="sheet-box" tabindex="0" role="region" aria-label="Client links"><table class="list"><thead><tr>${["Business", "For", "Made by", "Made", "Last opened", ""].map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.company ?? "Deleted")}</th><td>${esc(r.name)}</td><td>${esc(r.by ?? "")}</td><td>${when(r.at)}</td><td>${when(r.usedAt)}</td><td>${r.revokedAt ? '<span class="chip">Revoked</span>' : button("revoke-link", "Revoke", { id: r.id, name: r.company ?? "" })}</td></tr>`).join("")}</tbody></table></div>`
        : '<p class="blank">No link yet. Make one when a client starts with us, and send it to them.</p>'))}`;
  }

  D.area("support", "Delivery", [
    { key: "overview", name: "Overview", view: overviewView, can: (me) => K.level(me, "support") >= 1 },
    { key: "tickets", kind: "tickets" }, { key: "agreements", kind: "agreements" },
    { key: "grants", kind: "grants", name: "Production access", can: (me) => K.level(me, "support") >= 1 || K.level(me, "access") >= 1 },
    { key: "links", name: "Client links", view: linksView, can: keeper },
  ], "Support");

  Object.assign(D.actions, {
    "new-link": (el) => {
      const company = Number(el.dataset.company) || null;
      const known = company ? D.namesInSight("tickets", Number(el.dataset.ticket)).companies?.[company] : undefined;
      D.ask({
        heading: "A client's link", name: "Their own page", words: "Send it only to them: whoever has it sees their requests.", button: "Make the link",
        fields: [{ ...K.KINDS.tickets.fields.companyId, label: "Business", required: true }, { name: "name", type: "text", label: "Who it is for", max: 80, placeholder: "Like: front desk" }],
        base: { companyId: company }, names: known ? { companies: { [company]: known } } : {},
        send: async (values) => {
          const res = await D.send("POST", "/api/more/client-link", values);
          if (res.ok) {
            D.app.showSecret("The client's link", linkOf(res.token), "Copy it and send it to them now. It is shown only this once.");
            D.app.render();
          }
          return res;
        },
      });
    },
    "revoke-link": (el) => D.ask({
      heading: "Revoke the link", name: el.dataset.name, words: "Their page stops opening with it. Make a new one if they still need it.", button: "Revoke",
      send: async () => {
        const res = await D.send("POST", "/api/more/client-link-revoke", { id: Number(el.dataset.id) });
        if (res.ok) D.app.render();
        return res;
      },
    }),
    "share-file": (el) => D.sendOrSay("POST", "/api/more/share-file", { id: Number(el.dataset.id) }),
  });

  /* On the first page: their open tickets that are late or due today */
  D.overview.push(() => {
    const { data } = D.load("/api/more/my-tickets");
    const soon = (data?.rows ?? []).filter((t) => t.solveBy && K.dayOf(t.solveBy) <= K.today());
    return soon.slice(0, 3).map((t) => `<p class="alert soft"><span><b>${esc(t.title)}</b> ${new Date(t.solveBy) < new Date() ? "is past the time to solve it." : "has to be solved today."}</span><a class="link" href="${D.hrefOf("tickets", t.id)}">Look at it</a></p>`).join("");
  });
})();

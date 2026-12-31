/* Marketing: the content calendar, a post's own page, and what it all brought in. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { esc, plural, whenText, groupBy } = window.UI;
  const { channel: channelOf, status: stateOf } = K.KINDS.content.fields;
  const toneOf = (row) => (row.postAt && !["posted", "dropped"].includes(row.status) && Date.parse(row.postAt) < Date.now() ? "late" : `tone-${stateOf.of.find(([key]) => key === row.status)[2] ?? "plain"}`);
  const clock = (at) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: K.ZONE });

  /* ---- The calendar ---- */
  function calendarView(route) {
    return D.monthView(route, {
      name: "Content calendar", about: "What is posted where, and when. Choose a day to plan something on it.", none: "Nothing is planned this month.",
      url: (from, to) => `/api/records/content?all=1&from=${from}&to=${to}&sort=postAt`,
      add: K.canAdd(D.app.me, "content") && ((day, spoken) => `data-act="new-record" data-kind="content" data-preset='${JSON.stringify({ postAt: K.momentAt(`${day}T09:00`) })}' aria-label="Plan something for ${spoken}"`),
      on: ({ rows }) => {
        const days = groupBy(rows.filter((r) => r.status !== "dropped"), (r) => K.dayOf(r.postAt));
        return (day) => (days.get(day) ?? []).map((r) => `<a class="event ${toneOf(r)}" href="${D.hrefOf("content", r.id)}"><small>${esc(K.label(channelOf.of, r.channel))}, ${esc(clock(r.postAt))}</small> ${esc(r.title)}<span class="sr-only">, ${esc(K.label(stateOf.of, r.status))}</span></a>`).join("");
      },
      key: [...stateOf.of.filter(([key]) => key !== "dropped").map(([, name, tone]) => [name, tone]), ["Late", "bad"]],
    });
  }

  /* ---- A post ---- */
  const COUNTED = ["reach", "reactions", "comments", "shares", "clicks"];
  D.more.content = {
    top: ({ row }) => (row.countedOn ? `<section><h2 class="over">Its numbers on ${esc(window.UI.dateText(row.countedOn))}</h2><dl class="tiles blueprint">${COUNTED.map((name) => C.tile({ name: K.KINDS.content.fields[name].label, value: row[name] })).join("")}</dl></section>` : ""),
    buttons: ({ row }) => `${row.words ? `<button type="button" class="btn outline" data-act="copy-words" data-id="${row.id}">Copy the text</button>` : ""}
      ${K.canAdd(D.app.me, "content") && row.status !== "dropped" ? `<button type="button" class="btn outline" data-act="reuse" data-id="${row.id}" data-name="${esc(row.title)}">Use it elsewhere</button>` : ""}`,
  };

  /* ---- What a plan or a campaign brought in, next to what it should ---- */
  const RESULTS = [["Inquiries", "inquiries", "aimInquiries"], ["Qualified leads", "leads", "aimLeads"], ["Meetings and demos", "meetings", "aimMeetings"], ["Won", "won", "aimWon"], ["Won, first year", "worth", "", "money"], ["Engagement", "engaged"], ["Posts", "posts", "aimPosts"]];
  const hiddenNote = '<p class="hint after">What came of it shows only to those who can see Sales.</p>';
  const top = ({ row, results }) => (results ? `<section><dl class="tiles blueprint">${RESULTS.filter(([, key]) => key in results).map(([name, key, aim, format]) => C.tile({ name, value: results[key], aim: row[aim], format })).join("")}</dl>${"inquiries" in results ? "" : hiddenNote}</section>` : "");
  Object.assign(D.more, { campaigns: { top }, workplans: { top } });

  /* ---- The report: for a day, a week, or longer ---- */
  function reportView({ query }) {
    const by = query.get("by") ?? "week";
    const url = `/api/more/marketing?by=${by}&at=${query.get("at") ?? ""}`;
    const about = "What marketing brought in: by day for the daily report, by week for the weekly one. Inquiries, leads, meetings and deals are counted from Sales.";
    return `${D.head("Report", about, '<button type="button" class="btn quiet no-print" data-act="print">Print</button>')}${C.periodBar(query, K.today(), "week")}${D.withData(url, ({ now, over, hidden, channels, campaigns, posted, late, next, again }) => {
      const { all: spans } = window.Period.span(by, query.get("at") || K.today());
      const tile = (name, key, more) => (over[key] ? C.tile({ name, value: over[key].at(-1), before: over[key].at(-2), ...more }) : "");
      const table = (first, rows) => C.table(first, [...(hidden ? [] : ["Inquiries", "Leads", "Meetings", "Won", "First year"]), "Engagement", "Posts"],
        rows.map((r) => [r.name, ...(hidden ? [] : [r.inquiries, r.leads, r.meetings, r.won, K.peso(r.worth)]), r.engaged, r.posts].map((v) => (typeof v === "number" ? v.toLocaleString("en") : v))));
      const byWorth = (a, b) => (b.won ?? 0) - (a.won ?? 0) || (b.leads ?? 0) - (a.leads ?? 0) || (b.inquiries ?? 0) - (a.inquiries ?? 0) || b.engaged - a.engaged;
      const line = (r, words, button = "") => `<li><div><a href="${D.hrefOf("content", r.id)}">${esc(r.title)}</a><span>${esc(K.label(channelOf.of, r.channel))}${r.ownerId ? `, ${esc(D.personName(r.ownerId))}` : ""}</span></div><p>${words}</p>${D.chip(stateOf, r.status)}<span class="actions no-print">${button}</span></li>`;
      const list = (name, rows, draw, none) => `<section class="part"><div class="head"><h2>${name} ${rows.length ? `<small>${rows.length}</small>` : ""}</h2></div>${rows.length ? `<ul class="rows pieces">${rows.map(draw).join("")}</ul>` : `<p class="blank thin">${none}</p>`}</section>`;
      return `<dl class="tiles blueprint">${tile("Inquiries", "inquiries")}${tile("Qualified leads", "leads")}${tile("Meetings and demos", "meetings")}${tile("Won", "won")}${tile("Won, first year", "worth", { format: "money" })}${tile("Engagement", "engaged")}${tile("People who saw it", "reach")}${tile("Posts", "posts")}</dl>
        ${hidden ? hiddenNote : ""}
        <div class="charts">${hidden ? "" : C.overTime({ title: "What it brought in", spans, series: [{ name: "Inquiries", values: over.inquiries }, { name: "Qualified leads", slot: 2, values: over.leads }, { name: "Won", slot: 4, values: over.won }], none: "No inquiry or lead came from marketing yet." })}
          ${C.overTime({ title: "Engagement", about: "Reactions, comments, shares and clicks, on the day each was posted", spans, series: [{ name: "Engagement", slot: 3, values: over.engaged }], none: "No numbers were entered yet." })}</div>
        <section class="part"><div class="head"><h2>By channel</h2></div>${channels.length ? table("Channel", channels.map((c) => ({ ...c, name: K.label(K.SOURCES, c.key) || "Not known" })).sort(byWorth)) : '<p class="blank thin">Nothing in this time.</p>'}</section>
        <section class="part"><div class="head"><h2>By campaign</h2></div>${campaigns.length ? table("Campaign", [...campaigns].sort(byWorth)) : '<p class="blank thin">Nothing in this time.</p>'}</section>
        ${list(`Posted in ${esc(now.name)}`, posted, (r) => line(r, r.countedOn ? `${plural(r.engaged, "reaction or click", "reactions and clicks")}${r.reach ? ` from ${r.reach.toLocaleString("en")} who saw it` : ""}` : "Its numbers are not in yet"), "Nothing was posted.")}
        ${late.length ? list("Late", late, (r) => line(r, `Planned for ${esc(whenText(r.postAt))}`), "") : ""}
        ${list("In the next 7 days", next, (r) => line(r, esc(whenText(r.postAt))), "Nothing is planned.")}
        ${again.length ? list("Worth using again", again.slice(0, 5), (r) => line(r, `${plural(r.engaged, "reaction or click", "reactions and clicks")}`, K.canAdd(D.app.me, "content") ? `<button type="button" class="btn quiet" data-act="reuse" data-id="${r.id}" data-name="${esc(r.title)}">Use it elsewhere</button>` : ""), "") : ""}`;
    })}`;
  }

  D.area("marketing", "Growth", [
    { key: "content", kind: "content", name: "Content" }, { key: "calendar", name: "Calendar", view: calendarView }, { key: "campaigns", kind: "campaigns" }, { key: "workplans", kind: "workplans" },
    { key: "tasks", name: "Tasks", view: () => D.tasksView("marketing", "What has to be done for the plans, campaigns and posts, by who does it.") }, { key: "report", name: "Report", view: reportView },
  ]);
  Object.assign(D.actions, {
    "copy-words": async (el) => {
      const row = D.rowInSight("content", Number(el.dataset.id));
      try {
        await navigator.clipboard.writeText(row.words);
        D.app.toast("Copied.");
      } catch {
        D.app.toast("This browser did not allow copying. Select the text and copy it yourself.");
      }
    },
    reuse: (el) => D.ask({
      heading: "Use it elsewhere", name: el.dataset.name, words: "Each gets a copy to change until it fits, and needs its own approval.", button: "Make the copies",
      fields: [K.fields.many("Where", K.CHANNELS, { name: "channels", required: true })],
      send: async (values) => {
        const res = await D.send("POST", "/api/more/reuse", { id: Number(el.dataset.id), ...values });
        if (res.ok) D.app.toast(res.added === 1 ? "1 copy made." : `${res.added} copies made.`, () => (location.hash = "#/marketing/content?status=writing"), "Open");
        D.app.render();
        return res;
      },
    }),
  });
})();

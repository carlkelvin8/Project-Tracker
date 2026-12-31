/* News and meetings: what the company tells its people and who read it, who comes to what, the minutes, and one calendar
   for all that has a day. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { $, esc, plural, dateText, whenText, timeText, dayText, groupBy, download } = window.UI;
  const { news, meetings } = K.KINDS;
  const can = (level) => K.level(D.app.me, "company") >= level;
  const { button } = D;
  const either = (route, pairs) => `<div class="switch" role="group" aria-label="Show">${pairs.map(([id, name]) => `<button type="button" data-act="show-as" data-id="${id}" aria-pressed="${(route.query.get("view") ?? pairs[0][0]) === id}">${name}</button>`).join("")}</div>`;
  const adder = (kind, words) => (K.canAdd(D.app.me, kind) ? button("new-record", words, { kind }, "primary") : "");

  /* ---- News ---- */
  const kindOf = (n) => (n.kind === "memo" ? `Memorandum${n.number ? ` ${n.number}` : ""}` : "Announcement");
  const dayBlock = (at) => `<time class="day-block" datetime="${esc(at)}"><b>${Number(K.dayOf(at).slice(8))}</b> ${esc(new Date(at).toLocaleDateString(undefined, { month: "short", timeZone: K.ZONE }))}</time>`;
  /* Whoever has to confirm a longer one opens it first. */
  const confirmer = (n) => (n.body.length > 240 || n.body.split("\n").length > 3 ? `<a class="btn primary" href="${D.hrefOf("news", n.id)}">Read it</a>` : button("read-news", "I have read this", { id: n.id }, "primary"));
  const newsItem = (n) => `<li class="${n.forMe && !n.mine ? "unread" : ""}">${dayBlock(n.at)}<div><p class="kicker">${esc(kindOf(n))}${n.for ? `, for ${esc(n.for)}` : ""}${n.by ? `, from ${esc(D.personName(n.by))}` : ""}</p>
    <h3><a href="${D.hrefOf("news", n.id)}">${esc(n.title)}</a></h3><p class="start">${D.linked(n.body)}</p>
    <p class="foot">${n.forMe && !n.mine && n.confirm ? confirmer(n) : ""}<span>${[n.files ? plural(n.files, "file") : "", n.read ? `${plural(n.read, "person", "people")} read it` : ""].filter(Boolean).join(", ")}</span></p></div></li>`;
  const newsList = (rows) => `<ol class="bulletin">${rows.map(newsItem).join("")}</ol>`;
  const newsWays = (route) => (can(2) ? either(route, [["read", "To read"], ["list", "List"]]) : "");
  function newsView(route) {
    if (route.query.get("view") === "list") return D.listView(route);
    return `${D.head("News", "What everyone should know, newest first.", `${newsWays(route)}${adder("news", "Write one")}`)}${D.withData("/api/more/news", ({ rows, waiting }) => `
      ${waiting.length ? `<section class="part"><div class="head"><h2>Not published yet <small>${waiting.length}</small></h2></div><ul class="rows waiting">${waiting.map((n) => `<li><a href="${D.hrefOf("news", n.id)}"><span><b>${esc(n.title)}</b> ${esc(kindOf(n).toLowerCase())}</span>${D.chip(news.fields.status, n.status)}<i></i></a></li>`).join("")}</ul></section>` : ""}
      ${rows.length ? newsList(rows) : `<p class="blank">${can(2) ? "Nothing was published yet. Write the first announcement." : "There is no news yet."}</p>`}`)}`;
  }
  const noted = new Set();
  /* A memorandum as it would be on paper */
  const sheet = ({ row, names }) => `<article class="paper memo"><p class="paper-name">${esc(D.setting("companyName"))}<b>${esc(kindOf(row))}</b></p><dl><div><dt>To</dt><dd>${esc(row.departmentId ? (names.departments?.[row.departmentId] ?? "A department") : "Everyone")}</dd></div>
      <div><dt>From</dt><dd>${esc(D.personName(row.publishedBy ?? row.createdBy))}</dd></div><div><dt>Date</dt><dd>${row.publishedAt ? esc(dateText(K.dayOf(row.publishedAt))) : "Not published yet"}</dd></div><div class="full"><dt>About</dt><dd><b>${esc(row.title)}</b></dd></div></dl>
    <div class="paper-text">${D.linked(row.body)}</div></article>`;
  D.more.news = {
    tools: newsWays, without: () => ["body"],
    top: (data) => {
      const { row, readers } = data;
      /* When it asks for no confirmation, opening it is enough. */
      if (readers?.ask && !row.confirm && !noted.has(row.id)) {
        noted.add(row.id);
        D.send("POST", "/api/more/read-news", { id: row.id });
      }
      return sheet(data);
    },
    sections: ({ row, readers }) => {
      if (!readers) return "";
      const read = new Map((readers.read ?? []).map((r) => [r.person, r.at]));
      const left = readers.people?.filter((id) => !read.has(id)) ?? [];
      return `${readers.ask && row.confirm ? `<div class="next no-print"><p><b>Did you read all of it?</b> Then say so here.</p>${button("read-news", "I have read this", { id: row.id }, "primary")}</div>` : ""}
        <section class="part no-print"><div class="head"><h2>Read by <small>${readers.n} of ${readers.of}</small></h2>${left.length && row.confirm ? button("remind-news", "Remind the others", { id: row.id }) : ""}</div>
        ${readers.people ? `<ul class="who">${readers.people.map((id) => `<li class="${read.has(id) ? "ok" : ""}">${esc(D.personName(id))}<small>${read.has(id) ? esc(whenText(read.get(id))) : "Not yet"}</small></li>`).join("")}</ul>` : ""}</section>`;
    },
    buttons: () => '<button type="button" class="btn outline" data-act="print">Print</button>',
  };

  /* ---- Meetings ---- */
  const ends = (m) => Date.parse(m.startAt) + m.lasts * 6e4;
  const isOn = (m) => Date.parse(m.startAt) - 15 * 6e4 <= Date.now() && ends(m) > Date.now();
  const place = (m) => [m.how !== "online" && (m.place || "Face to face"), m.how !== "face" && "Online"].filter(Boolean).join(" and ");
  const joinLink = (m, css) => (m.link && m.how !== "face" ? `<a class="btn ${css ?? (isOn(m) ? "primary" : "quiet")}" href="${esc(m.link)}" target="_blank" rel="noopener noreferrer">Join</a>` : "");
  const answers = (m, answer) => `<div class="switch" role="group" aria-label="Whether you come to ${esc(m.title)}">${[["yes", "I come"], ["no", "I cannot"]].map(([id, words]) => `<button type="button" data-act="attend" data-id="${m.id}" data-answer="${id}" data-name="${esc(m.title)}" aria-pressed="${answer === id}">${words}</button>`).join("")}</div>`;
  const meetingLine = (m, { withDay } = {}) => `<li class="${isOn(m) ? "on" : ""}"><time datetime="${esc(m.startAt)}"><b>${esc(timeText(m.startAt))}</b> ${esc(withDay ? withDay(m) : meetings.fields.lasts.show(m.lasts))}</time>
    <div><a href="${D.hrefOf("meetings", m.id)}">${esc(m.title)}</a><span>${esc(place(m))}${m.leadId ? `, led by ${esc(D.personName(m.leadId))}` : ""}${m.closed ? ", only for those in it" : ""}</span></div>${m.inIt ? answers(m, m.answer) : `<span class="quiet-text">${m.yes ? `${m.yes} said they come` : ""}</span>`}${joinLink(m) || "<i></i>"}</li>`;
  const meetingWays = (route) => either(route, [["next", "Coming up"], ["list", "All of them"]]);
  function meetingsView(route) {
    if (route.query.get("view") === "list") return D.listView(route);
    return `${D.head("Meetings", "What comes next, and the minutes of what was.", `${meetingWays(route)}${adder("meetings", "Add a meeting")}`)}${D.withData("/api/more/meetings", ({ coming, over, done }) => {
      const days = groupBy(coming, (m) => K.dayOf(m.startAt));
      const names = { [K.today()]: "Today", [S.addDays(K.today(), 1)]: "Tomorrow" };
      const past = (name, rows, words) => (rows.length ? `<section class="part"><div class="head"><h2>${name} <small>${rows.length}</small></h2></div><ul class="rows waiting">${rows.map((m) => `<li><a href="${D.hrefOf("meetings", m.id)}"><span><b>${esc(m.title)}</b></span><span>${words(m)}</span><time datetime="${esc(m.startAt)}">${esc(whenText(m.startAt))}</time></a></li>`).join("")}</ul></section>` : "");
      return `${past("Without minutes", over, (m) => (m.leadId ? esc(D.personName(m.notesId ?? m.leadId)) : ""))}
        ${days.size ? [...days].map(([day, rows]) => `<section class="part"><div class="head"><h2>${names[day] ? `${names[day]} <small>${esc(dayText(day))}</small>` : esc(dayText(day))}</h2></div><ul class="rows meets">${rows.map((m) => meetingLine(m)).join("")}</ul></section>`).join("") : '<p class="blank">No meeting is planned. Add one, or plan the regular ones once.</p>'}
        ${past("Minutes", done, (m) => (m.decisions ? plural(m.decisions, "decision") : ""))}`;
    })}`;
  }

  const STATES = [["came", "Came", "good"], ["late", "Late", "warn"], ["excused", "Excused"], ["missed", "Missed", "bad"]];
  const started = (row) => Date.parse(row.startAt) <= Date.now();
  const isOver = (row) => ends(row) < Date.now();
  /* Whoever leads it or takes notes writes the minutes right on its page, from its start until they are shared. */
  const writing = ({ row }) => row.status === "planned" && row.can.change && started(row);
  function whoHtml({ row, attendance, runs }) {
    const said = new Map(attendance.map((a) => [a.person, a]));
    const marks = row.status === "planned" && runs && started(row);
    const left = row.people.filter((id) => !said.get(id)?.state);
    const words = (a) => (a?.state ? D.chip({ of: STATES }, a.state) : a?.answer === "yes" ? "Comes" : a?.answer === "no" ? `Cannot come${a.reason ? `: ${esc(a.reason)}` : ""}` : started(row) ? "" : "No answer yet");
    const line = (id) => {
      const a = said.get(id);
      return `<li class="${a?.state || a?.answer ? "" : "none"}"><b>${esc(D.personName(id))}${id === row.leadId ? " <small>leads</small>" : id === row.notesId ? " <small>takes notes</small>" : ""}</b>${marks
        ? `<span class="said">${a?.answer === "no" ? `Said no${a.reason ? `: ${esc(a.reason)}` : ""}` : ""}</span><div class="switch small" role="group" aria-label="${esc(D.personName(id))}">${STATES.map(([key, name]) => `<button type="button" data-act="came" data-id="${row.id}" data-person="${id}" data-state="${key}" aria-pressed="${a?.state === key}">${name}</button>`).join("")}</div>` : `<span>${words(a)}</span>`}</li>`;
    };
    return `<section class="part"><div class="head"><h2>${started(row) ? "Who came" : "Who comes"} <small>${row.people.length}</small></h2>${marks && left.length ? button("all-came", left.length === row.people.length ? "Everyone came" : "The others came", { id: row.id }) : ""}</div>
      ${row.people.length ? `<ul class="rows came">${row.people.map(line).join("")}</ul>` : '<p class="blank thin">No one is in it yet. Choose Edit to add people.</p>'}</section>`;
  }
  const minutesForm = ({ row }) => `<form class="minutes" data-id="${row.id}"><h2>Minutes</h2>
      <textarea name="notes" data-keep="notes ${row.id}" rows="12" maxlength="10000" aria-label="Minutes" placeholder="${esc(meetings.fields.notes.placeholder)}">${esc(row.notes)}</textarea>
      <label>Decisions <textarea name="decisions" data-keep="decisions ${row.id}" rows="4" placeholder="${esc(meetings.fields.decisions.placeholder)}">${esc(row.decisions.join("\n"))}</textarea></label>
      <div class="actions">${row.agenda.length ? button("use-agenda", "Put in what it was about", { id: row.id }) : ""}<button type="submit" class="btn primary">Save the minutes</button></div></form>`;
  D.more.meetings = {
    tools: meetingWays, without: (data) => [...(writing(data) ? ["notes", "decisions"] : []), ...(data.row.closed ? [] : ["closed"])],
    top: ({ row, attendance, last }) => {
      const mine = row.people.includes(D.app.me.id);
      const before = last ? `<p class="before">The one before: <a href="${D.hrefOf("meetings", last.id)}">${esc(dateText(K.dayOf(last.startAt)))}</a></p>` : "";
      if (row.status !== "planned" || isOver(row)) return before;
      const answer = attendance.find((a) => a.person === D.app.me.id)?.answer;
      return `<div class="next"><p><b>${isOn(row) ? (started(row) ? "It is on now" : "Starts in a few minutes") : esc(whenText(row.startAt))}</b> ${esc(place(row))}</p><div class="actions">${mine ? answers(row, answer) : ""}${joinLink(row)}${button("calendar-file", "To my calendar", { id: row.id })}</div></div>${before}`;
    },
    sections: (data) => `${writing(data) ? minutesForm(data) : ""}${whoHtml(data)}`,
  };
  /* One meeting for any other calendar */
  function calendarFile(row) {
    const safe = (text) => text.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
    const stamp = (at) => new Date(at).toISOString().replace(/[-:]|\.\d+/g, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//IzipCore//Project Tracker//EN", "BEGIN:VEVENT", `UID:meeting-${row.id}@${location.hostname}`, `SEQUENCE:${row.version}`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(row.startAt)}`, `DTEND:${stamp(ends(row))}`,
      `SUMMARY:${safe(row.title)}`, `LOCATION:${safe([row.how !== "online" && row.place, row.how !== "face" && row.link].filter(Boolean).join(", "))}`, `DESCRIPTION:${safe([...row.agenda.map((line) => `- ${line}`), `${location.origin}/${D.hrefOf("meetings", row.id)}`].join("\n"))}`, "END:VEVENT", "END:VCALENDAR"];
    /* A line may have at most 75 bytes; what is longer goes on in the next one, after a space. */
    return `${lines.flatMap((line) => line.match(/.{1,60}/gsu).map((part, i) => (i ? ` ${part}` : part))).join("\r\n")}\r\n`;
  }

  /* ---- Regular meetings ---- */
  D.more.series = {
    without: ({ row }) => (row.closed ? [] : ["closed"]),
    tools: () => (K.canAdd(D.app.me, "series") && D.load("/api/records/series?all=1&sort=title").data?.total === 0 ? button("usual-meetings", "Add the usual ones") : ""),
  };

  /* ---- Everything with a day ---- */
  const groups = () => groupBy(Object.values(K.KINDS).filter((k) => k.calendar && K.canOpen(D.app.me, k.key)), (k) => k.calendar.name);
  function calendarView(route) {
    const usual = () => [...groups().values()].flat().filter((k) => !k.calendar.off).map((k) => k.key);
    const on = route.query.get("kinds")?.split(",") ?? usual();
    const toneOf = (r) => { const { tone } = K.KINDS[r.kind].calendar; return typeof tone === "function" ? tone(r) : tone; };
    const line = (r, day) => `<a class="event tone-${toneOf(r)}" href="${D.hrefOf(r.kind, r.id)}">${r.day === day && (r.at || r.what) ? `<small>${esc(r.at ? timeText(r.at) : K.label(K.KINDS[r.kind].fields[K.KINDS[r.kind].calendar.what].of, r.what))}</small> ` : ""}${r.who ? `${esc(D.personName(r.who))}: ` : ""}${esc(r.name)}</a>`;
    return D.monthView(route, {
      name: "Company calendar", about: "Meetings, holidays, who is away, and what is due. Tasks have a calendar of their own.", none: "Nothing is on it this month.",
      buttons: K.canAdd(D.app.me, "events") ? button("new-record", can(2) ? "Add a date" : "I am away", { kind: "events" }, "primary") : "",
      above: `<div class="toggles" role="group" aria-label="What shows">${[...groups()].map(([name, kinds]) => { const keys = kinds.map((k) => k.key); const { tone } = kinds[0].calendar; return `<button type="button" data-act="calendar-kinds" data-id="${keys.join(",")}" data-now="${on.join(",")}" aria-pressed="${keys.every((key) => on.includes(key))}"><i class="tone-${typeof tone === "function" ? "good" : tone}"></i>${esc(name)}</button>`; }).join("")}</div>`,
      url: (from, to) => `/api/more/calendar?from=${from}&to=${to}&kinds=${on.join(",")}`,
      add: K.canAdd(D.app.me, "events") && ((day, spoken) => `data-act="new-record" data-kind="events" data-preset='${JSON.stringify({ startOn: day })}' aria-label="Add something on ${spoken}"`),
      on: ({ rows }) => (day) => rows.filter((r) => r.day <= day && r.until >= day).map((r) => line(r, day)).join(""),
    });
  }

  /* ---- Who came to the meetings of a time ---- */
  function attendanceView({ query }) {
    return `${D.head("Attendance", "Counted from the meetings whose minutes were shared.")}${C.periodBar(query, K.today())}${D.withData(`/api/more/attendance?by=${query.get("by") ?? "month"}&at=${query.get("at") ?? ""}`, ({ now, meetings: n, rows }) => {
      const there = (r) => r.came + r.late;
      const counted = (r) => r.invited - r.excused;
      const line = (r) => [D.personName(r.person), r.invited, r.came, r.late, r.excused, r.missed, counted(r) ? `${Math.round((there(r) / counted(r)) * 100)}%` : "None"];
      return rows.length ? `<p class="hint after">${plural(n, "meeting")} in ${esc(now.name)}. Whoever was excused is left out of the last column.</p>${C.table("Person", ["Invited", "Came", "Late", "Excused", "Missed", "There"], rows.map(line))}` : `<p class="blank">No minutes were shared for a meeting in ${esc(now.name)}.</p>`;
    })}`;
  }

  D.area("office", "Company", [
    { key: "news", kind: "news", name: "News", view: newsView }, { key: "meetings", kind: "meetings", view: meetingsView }, { key: "calendar", name: "Calendar", view: calendarView, can: () => can(1) },
    { key: "actions", name: "Action items", view: () => D.tasksView("office", "What was agreed in meetings and is not done yet, by who does it.", "Action items"), can: () => can(1) },
    { key: "series", kind: "series" }, { key: "attendance", name: "Attendance", view: attendanceView, can: () => can(1) }, { key: "events", kind: "events", aside: true },
  ], "News and meetings");

  /* ---- On the first page: today, what to read, and where to be ---- */
  D.overview.push(() => {
    const { data } = D.load("/api/more/today");
    if (!data) return "";
    const today = K.today();
    const named = (e) => (e.kind === "away" ? `${D.personName(e.personId)} is away` : e.title);
    const dates = data.dates.map((e) => `<a href="${D.hrefOf("events", e.id)}">${esc(named(e))}</a>`).join(", ");
    const missing = data.minutes.map((m) => `<a href="${D.hrefOf("meetings", m.id)}">${esc(m.title)}, ${esc(dateText(K.dayOf(m.startAt)))}</a>`).join(", ");
    return `${dates ? `<p class="alert soft"><span><b>Today:</b> ${dates}</span></p>` : ""}${missing ? `<p class="alert soft"><span><b>Minutes to write:</b> ${missing}</span></p>` : ""}
      ${data.news.length ? `<section><div class="head"><h2>News <small>${data.news.length}</small></h2><a class="btn quiet" href="#/office/news">All news</a></div>${newsList(data.news)}</section>` : ""}
      ${data.meetings.length ? `<section><div class="head"><h2>Your next meetings</h2><a class="btn quiet" href="#/office/meetings">All meetings</a></div><ul class="rows meets">${data.meetings.map((m) => meetingLine({ ...m, inIt: true }, { withDay: (x) => (K.dayOf(x.startAt) === today ? "Today" : "Tomorrow") })).join("")}</ul></section>` : ""}`;
  });

  const say = async (work, words) => {
    const res = await work;
    if (!res.ok || words) D.app.toast(res.ok ? words(res) : res.error);
    D.app.render();
    return res;
  };
  const mark = (id, states) => say(D.send("POST", "/api/more/came", { id, states }));
  Object.assign(D.actions, {
    "read-news": (el) => say(D.send("POST", "/api/more/read-news", { id: Number(el.dataset.id) }), () => "Thank you. It is noted that you read it."),
    "remind-news": (el) => say(D.send("POST", "/api/more/remind-news", { id: Number(el.dataset.id) }), (res) => `${plural(res.told, "person", "people")} reminded.`),
    attend: (el) => {
      const id = Number(el.dataset.id);
      if (el.dataset.answer === "yes") return say(D.send("POST", "/api/more/attend", { id, answer: "yes" }));
      return D.ask({
        heading: "I cannot come", name: el.dataset.name, words: "Whoever leads it is told.", button: "Say so", fields: [K.fields.text("Why", { name: "reason", required: true, max: 300, wide: "full" })],
        send: async (values) => {
          const res = await D.send("POST", "/api/more/attend", { id, answer: "no", ...values });
          D.app.render();
          return res;
        },
      });
    },
    came: (el) => mark(Number(el.dataset.id), { [el.dataset.person]: el.dataset.state }),
    /* Those who said before that they cannot come are excused. */
    "all-came": (el) => {
      const { row, attendance } = D.load(`/api/records/meetings/${el.dataset.id}`).data;
      const said = new Map(attendance.map((a) => [a.person, a]));
      return mark(row.id, Object.fromEntries(row.people.filter((id) => !said.get(id)?.state).map((id) => [id, said.get(id)?.answer === "no" ? "excused" : "came"])));
    },
    "use-agenda": (el) => {
      const { row } = D.load(`/api/records/meetings/${el.dataset.id}`).data;
      const box = $(".minutes [name=notes]");
      const left = row.agenda.filter((line) => !box.value.includes(line));
      box.value = `${box.value.trimEnd()}${box.value.trim() && left.length ? "\n\n" : ""}${left.map((line) => `${line}\n- `).join("\n\n")}`;
      box.focus();
    },
    "calendar-file": (el) => {
      const row = D.rowInSight("meetings", Number(el.dataset.id));
      download(calendarFile(row), `${row.title.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}.ics`, "text/calendar");
    },
    "calendar-kinds": (el) => {
      const [keys, now] = [el.dataset.id.split(","), el.dataset.now.split(",").filter(Boolean)];
      const next = keys.every((key) => now.includes(key)) ? now.filter((key) => !keys.includes(key)) : [...now, ...keys];
      D.adjust({ kinds: next.join(",") || "none" });
    },
    "usual-meetings": () => say(D.send("POST", "/api/more/usual-meetings", {}), (res) => `${plural(res.added, "regular meeting")} added. Look at their day, time and people.`),
  });
  /* Gives the version it has now, or undefined after saying what went wrong. */
  async function saveMinutes(form) {
    const { row: base } = D.load(`/api/records/meetings/${form.dataset.id}`).data;
    const given = { notes: form.elements.notes.value.trim(), decisions: form.elements.decisions.value.split("\n").map((line) => line.trim()).filter(Boolean) };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    let { version } = base;
    for (let tries = 0; ; tries++) {
      const res = await D.send("PATCH", `/api/records/meetings/${base.id}`, { ...given, version });
      /* Someone else saved it in the meantime. That is fine unless it was the minutes. */
      if (res.latest && tries < 3 && same([res.latest.notes, res.latest.decisions], [base.notes, base.decisions])) {
        version = res.latest.version;
        continue;
      }
      if (res.ok) return version + 1;
      D.app.toast(res.latest ? "Someone else changed the minutes in the meantime. What you typed is still here: copy it, look at theirs in another window, then save again." : res.error);
      return undefined;
    }
  }
  document.addEventListener("submit", async (event) => {
    const form = event.target.closest?.(".minutes");
    if (!form) return;
    event.preventDefault();
    if (await saveMinutes(form)) D.app.toast("Minutes saved.");
    D.app.render();
  });
  /* What was typed and not saved yet goes along when the minutes are shared. */
  D.more.meetings.beforeStep = async (row, name) => {
    const form = $(".minutes");
    if (name !== "share" || !form || [...form.elements].every((box) => box.value === box.defaultValue || box.type !== "textarea")) return row;
    const version = await saveMinutes(form);
    return version ? { ...row, version } : false;
  };
})();

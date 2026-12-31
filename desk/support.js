/* Support: how fast a ticket has to be answered and solved, the steps it takes, the client's own page, and access to
   production that ends by itself on paper. */
"use strict";
const crypto = require("node:crypto");
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess, notHere } = require("./records.js");

const hashOf = (key) => crypto.createHash("sha256").update(key).digest("hex");
const cut = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const cap = (word) => word[0].toUpperCase() + word.slice(1);
const UNSOLVED = "('new', 'acknowledged', 'reproducing', 'troubleshooting', 'escalated')";
const PRIORITY = new Set(K.PRIORITIES.map(([key]) => key));
/* What a client may send: a few small pictures, told apart by how the file begins, not by what it is called */
const PICTURES = [["png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]], ["jpg", [0xff, 0xd8, 0xff]], ["gif", [0x47, 0x49, 0x46, 0x38]], ["webp", [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50]]];
const PICTURE_LIMIT = 3 * 1024 * 1024;
const PICTURE_COUNT = 5;
const PER_DAY = { tickets: 20, replies: 100 };
const kindOf = (data) => PICTURES.find(([, start]) => start.every((byte, i) => byte === null || data[i] === byte))?.[0];

module.exports = (t) => {
  const { all, get, run } = t;
  const now = () => new Date().toISOString();

  /* Who hears of what nobody has yet: those who hold the support position, or else who can approve tickets */
  async function frontLine() {
    const holders = await all("select h.user_id as id from holds h join users u on u.id = h.user_id and u.active where h.position = 'support'");
    return holders.length ? holders.map((r) => r.id) : t.peopleWith("support", 3);
  }
  const signedBy = (name) => get("select set_config('tracker.by', ?, true)", name);

  /* ---- How fast ---- */
  const agreementOf = (row) => (row.companyId ? t.asServer(() => get(`select id, urgent_hours as "urgent", high_hours as "high", normal_hours as "normal", low_hours as "low" from agreements
    where company_id = ? and status = 'active' and deleted_at is null and (start_on is null or start_on <= ?::date) and (end_on is null or end_on >= ?::date)
    order by (product_id is not distinct from ?) desc, (project_id is not distinct from ?) desc, id desc limit 1`, row.companyId, K.today(), K.today(), row.productId ?? null, row.projectId ?? null)) : undefined);
  /* The agreement can promise a faster answer than usual. */
  async function deadlines(row, from) {
    const agreement = await agreementOf(row);
    const answer = agreement?.[row.priority] ?? (await t.setting(`answer${cap(row.priority)}`));
    const solve = await t.setting(`solve${cap(row.priority)}`);
    Object.assign(row, { agreementId: agreement?.id ?? null, answerBy: new Date(from + answer * 36e5).toISOString(), solveBy: new Date(from + solve * 36e5).toISOString() });
  }

  /* Opened again after the client was told: the time to solve it starts over. */
  const solveAgain = async (priority) => new Date(Date.now() + (await t.setting(`solve${cap(priority)}`)) * 36e5).toISOString();

  /* ---- Grants: asked for a number of days, at most ---- */
  async function within(day) {
    const most = await t.setting("grantDays");
    if (day < K.today()) throw new Refused(400, "Choose a day from today on.", { field: "expiresOn" });
    if (day > S.addDays(K.today(), most)) throw new Refused(400, `At most ${most} days at a time. Ask again when it runs out.`, { field: "expiresOn" });
  }

  const kinds = {
    tickets: {
      before: async (row, { old }) => {
        if (!old || old.priority !== row.priority || old.companyId !== row.companyId) await deadlines(row, old ? Date.parse(old.createdAt) : Date.now());
      },
      after: async (row, { old }) => {
        if (!old && !row.assigneeId) await t.tell(await frontLine(), "reported", "tickets", row.id, row.title, `${K.label(K.PRIORITIES, row.priority)} ticket`);
      },
      page: async (row) => ({ links: row.companyId ? (await t.asServer(() => get("select count(*)::integer as n from portals where company_id = ? and revoked_at is null", row.companyId))).n : 0 }),
      steps: {
        acknowledge: (next, { user }) => {
          next.answeredAt = now();
          next.assigneeId ??= user.id;
        },
        escalate: async (next, { user, asked }) => {
          next.answeredAt ??= now();
          if (!asked.bug) return;
          if (!next.projectId && !next.productId) throw new Refused(400, "Choose the product or project it is about first, under Linked, to report it as a bug.", { field: "bug" });
          const { id } = await t.save(user, "bugs", { title: next.title, severity: { urgent: "critical", high: "high", normal: "medium", low: "low" }[next.priority],
            projectId: next.projectId, productId: next.productId, environment: "production", assigneeId: next.developerId, actual: next.about, steps: next.steps });
          next.bugId = id;
        },
        resolve: (next) => {
          next.answeredAt ??= now();
          next.solvedAt = now();
        },
        /* A fix by a developer is checked by QA, and never by the developer. */
        verify: (next, { user }) => {
          if (next.developerId === user.id) throw new Refused(403, "Someone else checks your fix.");
          if (next.developerId && K.level(user, "quality") < 3) throw new Refused(403, "A developer worked on this, so someone in QA checks it.");
        },
        unsolved: (next) => Object.assign(next, { solvedAt: null, toldAt: null }),
        tell: (next) => {
          next.toldAt = now();
        },
        close: (next) => {
          next.closedAt = now();
        },
        cancel: (next) => {
          next.closedAt = now();
        },
        reopen: async (next) => Object.assign(next, { closedAt: null, solvedAt: null, toldAt: null, solveBy: await solveAgain(next.priority) }),
      },
      afterStep: {
        escalate: (next) => t.tell([next.developerId], "assigned", "tickets", next.id, next.title, "Escalated to you"),
        tell: (next, { user, asked }) => run("insert into remarks (kind, record_id, user_id, body, shared) values ('tickets', ?, ?, ?, true)", next.id, user.id, asked.message),
      },
    },
    agreements: {
      before: (row, { user }) => {
        row.ownerId ??= user.id;
        if (row.startOn && row.endOn && row.endOn < row.startOn) throw new Refused(400, "It cannot end before it starts.", { field: "endOn" });
      },
      steps: {
        renew: (next, { old, asked }) => {
          if (old.endOn && asked.endOn <= old.endOn) throw new Refused(400, "Choose a day after the current one.", { field: "endOn" });
          next.endOn = asked.endOn;
        },
      },
      afterStep: {
        /* Whoever pays every month is a client. */
        approve: (next) => t.asServer(() => run("update companies set status = 'client', version = version + 1, updated_at = now() where id = ? and status = 'prospect'", next.companyId)),
      },
    },
    grants: {
      before: async (row, { user, old }) => {
        row.personId ??= user.id;
        if (!old || old.expiresOn !== row.expiresOn) await within(row.expiresOn);
      },
      after: async (row, { old }) => {
        if (!old) await t.tell(await t.peopleWith("access", 3), "waiting", "grants", row.id, row.title, "Asked for access");
      },
      steps: {
        approve: async (next, { user }) => {
          await within(next.expiresOn);
          next.approvedBy = user.id;
        },
        withdraw: (next, { user }) => Object.assign(next, { endedOn: K.today(), endedBy: user.id }),
        end: (next, { user }) => Object.assign(next, { endedOn: K.today(), endedBy: user.id }),
      },
    },
  };

  /* ---- How things stand ---- */
  async function overview(user) {
    if (K.level(user, "support") < 1) throw noAccess();
    const today = K.today();
    const list = (where) => all(`select id, title, priority, status, answer_by as "answerBy", solve_by as "solveBy" from tickets where deleted_at is null and ${where} order by solve_by limit 20`);
    const weeks = P.span("week", today).all;
    const perWeek = async (column) => {
      const found = new Map((await all(`select date_trunc('week', ${column} at time zone '${K.ZONE}')::date::text as week, count(*)::integer as n from tickets
        where deleted_at is null and (${column} at time zone '${K.ZONE}')::date >= ?::date group by 1`, weeks[0].from)).map((r) => [r.week, r.n]));
      return weeks.map((w) => found.get(w.from) ?? 0);
    };
    const month = await get(`select count(answered_at)::integer as answered, count(*) filter (where answered_at <= answer_by)::integer as "answeredInTime",
      count(solved_at)::integer as solved, count(*) filter (where solved_at <= solve_by)::integer as "solvedInTime",
      avg(extract(epoch from answered_at - created_at) / 3600)::float8 as "hoursToAnswer" from tickets where deleted_at is null and created_at > now() - interval '30 days'`);
    const rating = await get("select avg(score)::float8 as average, count(score)::integer as n from tickets where deleted_at is null and coalesce(told_at, updated_at) > now() - interval '90 days'");
    return {
      open: Object.fromEntries((await all(`select priority, count(*)::integer as n from tickets where deleted_at is null and status in ${UNSOLVED} group by 1`)).map((r) => [r.priority, r.n])),
      waiting: Object.fromEntries((await all("select status, count(*)::integer as n from tickets where deleted_at is null and status in ('resolved', 'verified', 'told') group by 1")).map((r) => [r.status, r.n])),
      unanswered: await list("status = 'new' and answer_by < now()"), late: await list(`status in ${UNSOLVED} and solve_by < now()`), month, rating,
      weeks: weeks.map(({ from, short, name }) => ({ from, short, name })), opened: await perWeek("created_at"), solved: await perWeek("solved_at"),
      renewals: await all(`select a.id, a.title, c.name as company, a.end_on as "endOn", a.monthly, a.renews from agreements a join companies c on c.id = a.company_id
        where a.deleted_at is null and a.status = 'active' and a.end_on between ?::date - 30 and ?::date + 60 order by a.end_on`, today, today),
      monthly: (await get("select coalesce(sum(monthly), 0)::float8 as n, count(*)::integer as agreements from agreements where deleted_at is null and status = 'active' and (start_on is null or start_on <= ?::date) and (end_on is null or end_on >= ?::date)", today, today)),
    };
  }
  /* What is theirs to see to, for the first page */
  const mine = async (user) => ({
    rows: await all(`select id, title, priority, status, solve_by as "solveBy" from tickets where deleted_at is null and status in ${UNSOLVED}
      and (assignee_id = ? or developer_id = ?) order by solve_by limit 20`, user.id, user.id),
  });
  async function access(user) {
    const today = K.today();
    const where = "deleted_at is null and status = 'approved'";
    const columns = `select g.id, g.title, g.level, g.expires_on as "expiresOn", u.name as person from grants g join users u on u.id = g.person_id where g.${where}`;
    return {
      now: await all(`${columns} and g.expires_on >= ?::date order by g.expires_on`, today),
      over: await all(`${columns} and g.expires_on < ?::date order by g.expires_on`, today),
      asked: (await get("select count(*)::integer as n from grants where deleted_at is null and status = 'asked'")).n,
      all: K.level(user, "access") >= 1,
    };
  }

  /* ---- The links to clients' own pages ---- */
  const keeper = (user) => K.level(user, "support") >= 2;
  async function links(user) {
    if (!keeper(user)) throw noAccess();
    return { rows: await t.asServer(() => all(`select p.id, p.name, p.company_id as "companyId", c.name as company, u.name as by, p.created_at as at, p.used_at as "usedAt", p.revoked_at as "revokedAt"
      from portals p left join companies c on c.id = p.company_id left join users u on u.id = p.created_by order by p.revoked_at is not null, p.id desc limit 500`)) };
  }
  async function makeLink(user, { companyId, name }) {
    if (!keeper(user)) throw noAccess();
    const company = await get("select id, name from companies where id = ? and deleted_at is null", Number(companyId) || 0);
    if (!company) throw new Refused(400, "Choose the business the link is for.", { field: "companyId" });
    const token = `izh_${crypto.randomBytes(32).toString("base64url")}`;
    await t.asServer(async () => {
      const { id } = await get("insert into portals (company_id, hash, name, created_by) values (?, ?, ?, ?) returning id", company.id, hashOf(token), cut(name, 80), user.id);
      await t.noteAudit("portals", id, company.name, "made a link to the client's page");
    });
    await t.touched();
    return { token };
  }
  async function revokeLink(user, { id }) {
    if (!keeper(user)) throw noAccess();
    await t.asServer(async () => {
      const found = await get("update portals set revoked_at = now() where id = ? and revoked_at is null returning id, company_id as \"companyId\"", Number(id) || 0);
      if (!found) throw notHere(K.KINDS.tickets);
      await t.noteAudit("portals", found.id, "", "revoked a link to the client's page");
    });
    await t.touched();
    return {};
  }
  /* Whether the client sees a file of a ticket */
  async function shareFile(user, { id }) {
    const file = await get("select record_id as \"recordId\", name from files where id = ? and kind = 'tickets'", Number(id) || 0);
    if (!file) throw notHere(K.KINDS.tickets);
    await t.openForFiles(user, "tickets", file.recordId);
    await t.asServer(() => run("update files set shared = not shared where id = ?", Number(id)));
    await t.touched();
    return {};
  }

  /* ---- The client's own page. Nobody is signed in: the link says which business it is, and nothing of another shows. ---- */
  async function portalOf(token) {
    const found = await get(`select p.id, p.company_id as "companyId", c.name as company from portals p join companies c on c.id = p.company_id and c.deleted_at is null
      where p.hash = ? and p.revoked_at is null`, hashOf(token));
    if (!found) throw new Refused(401, "This link does not work any more. Ask us for a new one.");
    return found;
  }
  async function theirs(portal, id) {
    const row = await get(`select id, title, status, priority, about, channel, created_at as "openedAt", score, assignee_id as "assigneeId", developer_id as "developerId" from tickets
      where id = ? and company_id = ? and deleted_at is null and not only_us`, Number(id) || 0, portal.companyId);
    if (!row) throw new Refused(404, "There is no such request on this page.");
    return row;
  }
  const state = ({ status }) => ({ state: K.CLIENT_STATES[status], done: ["told", "closed", "cancelled"].includes(status) });
  async function portalList(token) {
    const portal = await portalOf(token);
    await run("update portals set used_at = now() where id = ?", portal.id);
    const rows = await all(`select id, title, status, priority, created_at as "openedAt" from tickets where company_id = ? and deleted_at is null and not only_us order by id desc limit 100`, portal.companyId);
    return { company: portal.company, from: await t.setting("companyName"), priorities: K.PRIORITIES.map(([key]) => [key, K.PRIORITY_WORDS[key]]),
      tickets: rows.map(({ status, ...row }) => ({ ...row, ...state({ status }) })) };
  }
  async function portalTicket(token, id) {
    const portal = await portalOf(token);
    const row = await theirs(portal, id);
    const from = await t.setting("companyName");
    const messages = await all(`select r.at, r.by_name as "byName", u.name as staff, r.body from remarks r left join users u on u.id = r.user_id
      where r.kind = 'tickets' and r.record_id = ? and r.shared order by r.id`, row.id);
    return {
      id: row.id, title: row.title, priority: row.priority, openedAt: row.openedAt, score: row.score, ...state(row),
      /* What someone of ours wrote down while on the phone may hold notes of ours, so only their own words show. */
      about: row.channel === "portal" ? row.about : "",
      messages: messages.map((m) => ({ at: m.at, body: m.body, ours: Boolean(m.staff), by: m.staff ? `${m.staff.split(" ")[0]}, ${from}` : m.byName })),
      files: await all("select id, name, size from files where kind = 'tickets' and record_id = ? and shared order by id", row.id),
    };
  }
  async function portalNew(token, data) {
    const portal = await portalOf(token);
    const [title, about, name, email] = [cut(data.title, 160), cut(data.about, 5000), cut(data.name, 120), cut(data.email, 200)];
    if (!title) throw new Refused(400, "Say in a few words what is wrong.", { field: "title" });
    if (!name) throw new Refused(400, "Tell us your name.", { field: "name" });
    if (email && !/^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/.test(email)) throw new Refused(400, "That email address does not look right.", { field: "email" });
    const { n } = await get("select count(*)::integer as n from tickets where company_id = ? and channel = 'portal' and created_at > now() - interval '1 day'", portal.companyId);
    if (n >= PER_DAY.tickets) throw new Refused(429, "That is a lot of requests for one day. Add to one of those you have open, or call us.");
    await signedBy(`${name}, client`);
    const row = { ...K.newRow("tickets"), title, about, fromName: name, fromEmail: email, channel: "portal", priority: PRIORITY.has(data.priority) ? data.priority : "normal", companyId: portal.companyId };
    await deadlines(row, Date.now());
    const id = await t.put(null, "tickets", row);
    await t.tell(await frontLine(), "reported", "tickets", id, title, `From ${portal.company}, ${K.label(K.PRIORITIES, row.priority).toLowerCase()}`);
    await t.touched();
    return { id };
  }
  /* Writing back. When it was said to be solved and they say it is not, it opens again. */
  async function portalReply(token, id, data) {
    const portal = await portalOf(token);
    const row = await theirs(portal, id);
    const [body, name] = [cut(data.body, 4000), cut(data.name, 120)];
    if (!name) throw new Refused(400, "Tell us your name.", { field: "name" });
    if (!body) throw new Refused(400, "Write your message first.", { field: "body" });
    const { n } = await get(`select count(*)::integer as n from remarks r join tickets x on x.id = r.record_id where r.kind = 'tickets' and r.user_id is null and x.company_id = ? and r.at > now() - interval '1 day'`, portal.companyId);
    if (n >= PER_DAY.replies) throw new Refused(429, "That is a lot of messages for one day. Call us instead.");
    await signedBy(`${name}, client`);
    await run("insert into remarks (kind, record_id, user_id, by_name, body, shared) values ('tickets', ?, null, ?, ?, true)", row.id, name, body);
    const again = data.again === true && ["verified", "told", "closed", "resolved"].includes(row.status);
    const restart = again && ["told", "closed"].includes(row.status) ? await solveAgain(row.priority) : null;
    if (again) await run("update tickets set status = 'acknowledged', solved_at = null, told_at = null, closed_at = null, solve_by = coalesce(?::timestamptz, solve_by), version = version + 1, updated_at = now() where id = ?", restart, row.id);
    const people = [row.assigneeId, row.developerId].filter(Boolean);
    await t.tell(people.length ? people : await frontLine(), "comment", "tickets", row.id, row.title, again ? `Not solved, says the client: ${body.slice(0, 200)}` : body.slice(0, 200));
    await t.touched();
    return {};
  }
  async function portalRate(token, id, data) {
    const portal = await portalOf(token);
    const row = await theirs(portal, id);
    if (!["told", "closed"].includes(row.status) || row.score) throw new Refused(409, "This one cannot be rated now.");
    if (!Number.isInteger(data.score) || data.score < 1 || data.score > 5) throw new Refused(400, "Choose from 1 to 5.");
    await signedBy("The client");
    await run("update tickets set score = ?, score_words = ?, version = version + 1, updated_at = now() where id = ?", data.score, cut(data.words, 1000), row.id);
    if (data.score <= 2) await t.tell([row.assigneeId, ...(await t.peopleWith("support", 3))].filter(Boolean), "due", "tickets", row.id, row.title, `The client rated it ${data.score} of 5`);
    await t.touched();
    return {};
  }
  async function portalFile(token, id, name, data) {
    const portal = await portalOf(token);
    const row = await theirs(portal, id);
    const kind = kindOf(data);
    if (!kind) throw new Refused(400, "Send a picture: PNG, JPG, GIF or WebP.");
    if (data.length > PICTURE_LIMIT) throw new Refused(413, "That picture is larger than 3 MB.");
    const { n } = await get("select count(*)::integer as n from files where kind = 'tickets' and record_id = ? and user_id is null", row.id);
    if (n >= PICTURE_COUNT) throw new Refused(429, `At most ${PICTURE_COUNT} pictures on one request.`);
    const base = cut(String(name ?? "").split(/[\\/]/).pop().replace(/\p{C}/gu, "").replace(/\.[^.]*$/, ""), 100) || "picture";
    await signedBy("The client");
    await t.addClientFile({ kind: "tickets", recordId: row.id }, `${base}.${kind}`, data);
    await t.touched();
    return {};
  }
  /* Which file of theirs to send, when the request and the file both go with the link */
  async function portalDownload(token, id, fileId) {
    const portal = await portalOf(token);
    const row = await theirs(portal, id);
    const file = await get("select id, name, size from files where id = ? and kind = 'tickets' and record_id = ? and shared", Number(fileId) || 0, row.id);
    if (!file) throw new Refused(404, "That file is not here any more.");
    return file;
  }

  /* ---- Once a day: access whose time is over, and tickets past their time ---- */
  const once = async (kind, id, field, day) => (await all("insert into reminders (kind, record_id, field, day, before) values (?, ?, ?, ?::date, 0) on conflict do nothing returning 1 as here", kind, String(id), field, day)).length > 0;
  async function everyDay() {
    const week = P.start("week", K.today());
    for (const grant of await all("select id, title, person_id as \"personId\" from grants where deleted_at is null and status = 'approved' and expires_on < ?::date", K.today())) {
      if (await once("grants", grant.id, "over", week)) await t.tell([grant.personId, ...(await t.peopleWith("access", 3))], "due", "grants", grant.id, grant.title, "Its time is over. Take the access away, then mark it.");
    }
    for (const ticket of await all(`select id, title, assignee_id as "assigneeId", developer_id as "developerId", solve_by::date as day from tickets where deleted_at is null and status in ${UNSOLVED} and solve_by < now()`)) {
      const people = [ticket.assigneeId, ticket.developerId].filter(Boolean);
      if (await once("tickets", ticket.id, "solve", ticket.day)) await t.tell(people.length ? people : await frontLine(), "due", "tickets", ticket.id, ticket.title, "It is past the time to solve it.");
    }
  }
  /* A ticket that nobody answered, close to its time, cannot wait for tomorrow. */
  const WAITING = `x.deleted_at is null and x.status = 'new' and x.answer_by < now() + interval '15 minutes' and not exists (select 1 from reminders r where r.kind = 'tickets' and r.record_id = x.id::text and r.field = 'answer')`;
  const soon = {
    due: async () => Boolean(await get(`select 1 as here from tickets x where ${WAITING} limit 1`)),
    work: async () => {
      for (const ticket of await all(`select x.id, x.title, x.assignee_id as "assigneeId", x.answer_by as "answerBy" from tickets x where ${WAITING}`)) {
        if (await once("tickets", ticket.id, "answer", K.today())) await t.tell(ticket.assigneeId ? [ticket.assigneeId] : await frontLine(), "due", "tickets", ticket.id, ticket.title, `Answer by ${K.inWords(ticket.answerBy)}`);
      }
    },
  };

  const share = async (text, ...values) => {
    const { part, whole } = await get(text, ...values);
    return whole ? Math.round((part / whole) * 1000) / 10 : null;
  };
  const gauges = {
    satisfaction: async (from, to) => (await get(`select avg(score)::float8 as n from tickets where deleted_at is null and score is not null and (coalesce(told_at, updated_at) at time zone '${K.ZONE}')::date between ?::date and ?::date`, from, to)).n,
    inTime: (from, to) => share(`select count(*) filter (where solved_at <= solve_by)::float8 as part, count(*)::float8 as whole from tickets where deleted_at is null and solved_at is not null and (solved_at at time zone '${K.ZONE}')::date between ?::date and ?::date`, from, to),
  };

  return {
    kinds, gauges, everyDay, soon, unsolvedTickets: UNSOLVED,
    reads: { support: overview, "my-tickets": mine, access, "client-links": links },
    writes: { "client-link": makeLink, "client-link-revoke": revokeLink, "share-file": shareFile },
    portalList, portalTicket, portalNew, portalReply, portalRate, portalFile, portalDownload,
  };
};

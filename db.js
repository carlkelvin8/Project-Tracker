/* Everything that touches the database. The rules about tasks themselves live in public/store.js. */
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./public/store.js");
const K = require("./public/kinds.js");
const { PIECE, expired, pack } = require("./backups.js");
const { Refused } = require("./refused.js");
const { desk, EXTRA, STAYS } = require("./desk/index.js");

const SESSION_DAYS = 30;
const KEEP_DELETED_DAYS = 30;
const KEEP_NOTICES_DAYS = 60;
const FILE_LIMIT = 10; /* MB */
const MAX_TRIES = 10;

/* Each file in migrations/ runs once on a database, in the order of their numbers. To change the tables, add one;
   never edit one that has been used. */
const FOLDER = path.join(__dirname, "migrations");
const STEPS = fs.readdirSync(FOLDER).filter((name) => name.endsWith(".sql")).sort().map((name) => fs.readFileSync(path.join(FOLDER, name), "utf8"));
/* What a backup holds, in an order that puts nothing before what it belongs to */
const RECORDS = [...Object.keys(K.KINDS), ...EXTRA]; /* See desk/ */
const KEPT = ["users", "projects", "tasks", "log", "files", "times", ...RECORDS, ...STAYS, "erasures"];
const COUNTED = { users: "id", projects: "added", log: "id", files: "id", times: "id", ...Object.fromEntries(RECORDS.map((table) => [table, "id"])) };
const VERSIONED = ["projects", "tasks", ...Object.keys(K.KINDS)];
/* What a restored backup leaves as it is now: more than rights and settings, kinds that say so */
const KEEPS = [...STAYS, "erasures", ...Object.values(K.KINDS).filter((k) => k.stays).map((k) => k.key)];

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const scrypt = (password, salt) =>
  new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 32, (error, key) => (error ? reject(error) : resolve(key))),
  );
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt)).toString("hex")}`;
}
async function checkPassword(password, stored) {
  const [salt, key] = stored.split(":").map((part) => Buffer.from(part, "hex"));
  return crypto.timingSafeEqual(await scrypt(password, salt), key);
}

function text(value, max, message) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!clean || clean.length > max) throw new Refused(400, message);
  return clean;
}
function newPassword(value) {
  if (typeof value !== "string" || value.length < 8 || value.length > 200) {
    throw new Refused(400, "Use a password of at least 8 characters.");
  }
  return value;
}
function email(value) {
  const clean = text(value, 200, "Enter an email address.");
  if (!/^\S+@\S+$/.test(clean)) throw new Refused(400, "Enter an email address, like ana@example.com.");
  return clean;
}
const role = (value) => (value === "admin" ? "admin" : "member");

const now = () => new Date().toISOString();
const daysFromNow = (days) => new Date(Date.now() + days * 864e5).toISOString();
const plain = (value) => (typeof value === "string" ? value.replaceAll("\0", "") : value); /* Postgres refuses these. */
const temporary = () => crypto.randomBytes(9).toString("base64url");
const adminOnly = (user) => {
  if (user.role !== "admin") throw new Refused(403, "Only an admin can do that.");
};
/* The same words for deleted and hidden, so that they do not tell which it is. */
const notHere = (what) => new Refused(409, `This ${what} was deleted, or you can no longer see it.`, { gone: true });
const checkId = (id) => {
  if (!/^[\w-]{1,64}$/.test(id)) throw new Refused(400, "That change was not understood.");
};
const toProject = (row) => ({ ...row, people: row.people ? JSON.parse(row.people) : null });
const toTask = ({ project_id, links, checklist, needs, deleted_at, ...row }) => ({
  ...row, projectId: project_id, links: JSON.parse(links), checklist: JSON.parse(checklist), needs: JSON.parse(needs), log: [], files: [], time: [], spent: 0,
});

/* `sql` is what postgres.js makes. The tables have a schema of their own, which Supabase's public API does not offer.
   `config` has what is not in the database: `site`, the address of the tracker, and `secret`, which seals passwords. */
function open(sql, { schema = "tracker", config = {} } = {}) {
  /* Makes the tables, or brings them up to date. If two servers start at once, one waits for the other. */
  let ready;
  const prepare = () => sql.transaction("begin", async ({ query, exec }) => {
    const [{ made }] = await query(`select to_regclass('${schema}.steps') is not null as made`);
    const done = async () => (await query(`select done from ${schema}.steps`))[0].done;
    if (made && (await done()) >= STEPS.length) return;
    await query("select pg_advisory_xact_lock(20260101)");
    await exec(`create schema if not exists ${schema}; set local search_path to ${schema};
      create table if not exists steps (done integer not null); insert into steps select 0 where not exists (select 1 from steps);`);
    for (const step of STEPS.slice(await done())) await exec(step);
    await query("update steps set done = $1", [STEPS.length]);
    /* Row security without a rule lets nobody in but the owner of the tables, which is this server. */
    for (const { name } of await query("select tablename as name from pg_tables where schemaname = $1 and not rowsecurity", [schema])) {
      await exec(`alter table ${name} enable row level security`);
    }
  });

  /* All of `work` sees one moment, and all of its changes happen or none do.
     `write` takes turns, as each one changes the only row of meta last and holds it from the start.
     `note` does not wait for them: it is for signing in and the like, which no open page shows. */
  const start = `set local search_path to ${schema}; set local idle_in_transaction_session_timeout = '20s'; set local lock_timeout = '20s';`;
  const OPENINGS = {
    read: `begin isolation level repeatable read read only; ${start} select rev, work from meta`,
    write: `begin; ${start} select rev, work from meta for update`,
    note: `begin; ${start} select rev, work from meta`,
  };
  let cache = { rev: -1 }; /* What everyone's page is made from, so that it is read once for each change */
  async function run(kind, work) {
    ready ??= prepare().catch((error) => {
      ready = undefined; /* The next request tries again. */
      throw error;
    });
    await ready;
    let loaded;
    const result = await sql.transaction(OPENINGS[kind], ({ query, opened }) =>
      work(operations(query, opened[0], cache, (rows) => (loaded = rows), config)));
    if (loaded) cache = loaded; /* Only now is it sure that these rows are what the others see. */
    return result;
  }
  const read = (work) => run("read", work);
  const write = (work) => run("write", work);
  const note = (work) => run("note", work);

  /* ---- Accounts. Checking a password is slow on purpose, so nobody else waits for it in a transaction. ---- */
  /* The setup code gets the same number of tries as a password, from one place, then a wait. It is compared without
     telling by the time it takes how much of it was right. */
  async function checkSetupCode(given, expected, place) {
    const mark = hashToken(`setup ${place}`);
    if (!(await note((t) => t.countTry(mark)))) throw new Refused(429, "Too many tries. Wait 15 minutes, then try again.");
    if (!crypto.timingSafeEqual(Buffer.from(hashToken(String(given ?? ""))), Buffer.from(hashToken(expected)))) throw new Refused(403, "That setup code is not right.");
    await note((t) => t.forgetTries(mark));
  }
  async function setup(input) {
    const person = { name: text(input.name, 80, "Enter your name."), email: email(input.email), role: "admin" };
    const password = await hashPassword(newPassword(input.password));
    return write(async (t) => {
      if (!(await t.isEmpty())) throw new Refused(403, "The tracker is already set up. Sign in instead.");
      return t.startSession(await t.insertUser(person, password, false));
    });
  }
  const decoy = hashPassword("nobody has this password");
  /* Ten wrong passwords from one place for one email, then a 15 minute wait. A new password ends the wait.
     Each try counts before it is checked, so that many at the same moment do not get around it. */
  async function login(input, place) {
    const address = String(input.email ?? "").trim();
    const { user, key, tries } = await note(async (t) => {
      const found = await t.userByEmail(address);
      const mark = hashToken(`${place} ${address.toLowerCase()} ${found?.password ?? ""}`);
      const count = await t.countTry(mark);
      if (!count) throw new Refused(429, "Too many tries. Wait 15 minutes, then try again.");
      return { user: found, key: mark, tries: count };
    });
    /* Check something either way, so the time taken does not tell which emails exist. */
    const right = await checkPassword(String(input.password ?? "").slice(0, 200), user ? user.password : await decoy);
    if (!user || !right) {
      if (user && tries === MAX_TRIES) await note((t) => t.noteAudit("users", user.id, user.name, `${tries} wrong passwords in a row`));
      throw new Refused(401, "That email and password do not match.");
    }
    return note(async (t) => {
      await t.forgetTries(key);
      return t.startSession(user.id);
    });
  }
  async function changePassword(user, token, input) {
    const { password } = await read((t) => t.userByEmail(user.email));
    if (!(await checkPassword(String(input.current ?? "").slice(0, 200), password))) {
      throw new Refused(400, "The current password is not right.");
    }
    if (input.next === input.current) throw new Refused(400, "Choose a password that is different from the current one.");
    const next = await hashPassword(newPassword(input.next));
    await note((t) => t.setPassword(user.id, next, { keep: token }));
  }
  /* For someone who can reach the database itself, when no admin can sign in. Without an email it picks the only
     admin. The account gets a temporary password, admin rights and access, and is signed out everywhere. */
  async function recover(address) {
    const password = temporary();
    const hash = await hashPassword(password);
    return write(async (t) => {
      const users = await t.users();
      const admins = users.filter((u) => u.role === "admin" && u.active);
      const list = (rows) => rows.map((u) => `  ${u.email} (${u.name})`).join("\n");
      if (!users.length) throw new Error("There are no accounts yet. Open the tracker and set it up.");
      let user = admins.length === 1 ? admins[0] : undefined;
      if (address) {
        user = users.find((u) => u.email.toLowerCase() === address.trim().toLowerCase());
        if (!user) throw new Error(`No account uses ${address}. These do:\n${list(users)}`);
      }
      if (!user) throw new Error(`Say which account: npm run recover -- name@example.com\n${list(admins.length ? admins : users)}`);
      await t.setPassword(user.id, hash, { temporary: true });
      await t.changeUser(user.id, { role: "admin", active: true });
      return { name: user.name, email: user.email, password };
    });
  }

  /* ---- Once a day: clears out what is old, reminds people of what is due, and makes a backup. On Vercel anyone can call the address that runs
     this, so it looks before it does anything, and tries at most once an hour. ---- */
  async function daily() {
    if (!(await read((t) => t.dailyDue()))) return false;
    const mine = await write(async (t) => {
      if (!(await t.dailyDue())) return false; /* Another call was first. */
      await t.startDaily();
      await t.clearOut();
      return true;
    });
    if (!mine) return false;
    await write((t) => t.remind()).catch(console.error);
    await write((t) => t.everyDay()).catch(console.error);
    try {
      await write((t) => t.addBackup("auto"));
      return true;
    } catch (error) {
      console.error(error);
      await note((t) => t.setProblem(`${error.message}.`));
      return false;
    }
  }

  /* Every few minutes, while someone has the tracker open: tells people that a meeting is about to start, or that a report is still to come */
  const soon = async () => ((await read((t) => t.soonDue())) ? write((t) => t.doSoon()) : undefined);

  return { read, write, note, checkSetupCode, setup, login, changePassword, recover, daily, soon, close: () => sql.close() };
}

/* Everything that can be done inside one transaction. In the SQL, each ? is the next argument. */
function operations(query, { rev: revAtStart, work: workAtStart }, cache, remember, config) {
  const all = (text, ...args) => {
    let n = 0;
    return query(text.replace(/\?/g, () => `$${(n += 1)}`), args.map(plain));
  };
  const get = async (...args) => (await all(...args))[0];
  const run = all;
  /* Many rows in one trip. Columns that the rows do not have get their default. */
  async function insertAll(table, rows, ending = "") {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]);
    await run(`insert into ${table} (${columns}) select ${columns} from jsonb_populate_recordset(null::${table}, ?::jsonb) ${ending}`,
      JSON.stringify(rows, (key, value) => plain(value)));
  }

  let rev = revAtStart;
  const changed = async () => {
    if (rev === revAtStart) ({ rev } = await get("update meta set rev = rev + 1 returning rev"));
  };
  /* The version of what this person's pages show */
  const revFor = (user) => `${rev}.${user.rev}`;

  /* ---- People ---- */
  const isEmpty = async () => !(await get("select 1 from users limit 1"));
  const positionsOf = "array(select h.position from holds h join positions p on p.key = h.position where h.user_id = u.id order by p.place) as positions";
  const users = () => all(`select u.id, u.name, u.email, u.role, u.active, ${positionsOf} from users u order by lower(u.name)`);
  const userByEmail = (address) => get("select * from users where lower(email) = lower(?) and active", address);
  async function insertUser(person, password, mustChange) {
    try {
      const { id } = await get("insert into users (email, name, role, password, must_change) values (?, ?, ?, ?, ?) returning id",
        person.email, person.name, person.role, password, mustChange);
      await changed();
      return id;
    } catch (error) {
      if (error.code === "23505") throw new Refused(400, "Someone already uses that email address.");
      throw error;
    }
  }
  async function startSession(userId) {
    const token = crypto.randomBytes(32).toString("base64url");
    const { name } = await get("select name, set_config('tracker.person', id::text, true) as person from users where id = ?", userId);
    await run("insert into sessions values (?, ?, ?)", hashToken(token), userId, daysFromNow(SESSION_DAYS));
    await noteAudit("users", userId, name, "signed in");
    return token;
  }
  /* For the activity log, when no record changes. The log keeps who it was by itself: the person set below. */
  const noteAudit = (kind, id, title, what, words = "") => run("select note_audit('log', ?, ?, ?, ?, ?)", kind, String(id), title, what, words);
  /* `rights` has a level for each area, from all the positions they have, and `leads` the departments they are the head of. */
  const ACCOUNT = `u.id, u.name, u.email, u.role, u.must_change as "mustChange", u.rev, ${positionsOf},
    (select coalesce(jsonb_object_agg(a.key, level_in(a.key, u.id)), '{}') from areas a) as rights,
    array(select d.id from departments d where d.head_id = u.id and d.deleted_at is null order by d.id) as leads`;
  /* Finding them also tells the database who is asking, for the log. */
  async function userOf(token) {
    if (!token) return undefined;
    const found = await get(`select ${ACCOUNT}, set_config('tracker.person', u.id::text, true) as person from sessions s join users u on u.id = s.user_id
      where s.token = ? and s.expires > ? and u.active`, hashToken(token), now());
    if (found) delete found.person;
    return found;
  }
  const userAgain = (user) => get(`select ${ACCOUNT} from users u where u.id = ?`, user.id);
  const logout = (token) => run("delete from sessions where token = ?", hashToken(token));
  async function countTry(key) {
    await get("select pg_advisory_xact_lock(hashtext(?)) is null as locked", key);
    const { n } = await get("select count(*)::integer as n from misses where key = ? and at > ?", key, daysFromNow(-1 / 96));
    if (n >= MAX_TRIES) return 0;
    await run("insert into misses values (?, ?)", key, now());
    return n + 1;
  }
  const forgetTries = (key) => run("delete from misses where key = ?", key);
  /* Signs them out everywhere, but not where `keep` is in use. */
  async function setPassword(id, hash, { temporary: mustChange = false, keep = "" } = {}) {
    await run("update users set password = ?, must_change = ? where id = ?", hash, mustChange, id);
    await run("delete from sessions where user_id = ? and token <> ?", id, hashToken(keep));
  }
  async function changeUser(id, { role: newRole, active }) {
    if (newRole) await run("update users set role = ? where id = ?", role(newRole), id);
    if (typeof active === "boolean") await run("update users set active = ? where id = ?", active, id);
    if (active === false) await run("delete from sessions where user_id = ?", id);
    await changed();
  }
  async function addPerson(user, input) {
    adminOnly(user);
    const person = { name: text(input.name, 80, "Enter a name."), email: email(input.email), role: role(input.role) };
    const password = temporary();
    await insertUser(person, await hashPassword(password), true);
    return { password };
  }
  async function changePerson(user, id, input) {
    adminOnly(user);
    if (id === user.id) throw new Refused(400, "Ask another admin to change your own account.");
    if (!(await get("select 1 from users where id = ?", id))) throw new Refused(404, "That person is not here any more.");
    const password = input.reset ? temporary() : undefined;
    if (password) await setPassword(id, await hashPassword(password), { temporary: true });
    await changeUser(id, input);
    return { password };
  }

  /* ---- Who can see what. Everything that reads or changes a project, task or file goes through here. ---- */
  async function projectSeenBy(user, id) {
    const project = await get("select * from projects where id = ?", id);
    return project && S.canSee(user, toProject(project)) ? project : undefined;
  }

  /* ---- Projects and tasks ---- */
  async function rows() {
    if (cache.rev === rev) return cache;
    const loaded = {
      rev,
      people: await users(),
      positions: await all("select key, name from positions order by place, name"),
      projects: await all("select id, name, client, about, phase, due, people, version from projects where deleted_at is null order by added"),
      tasks: await all('select * from tasks where deleted_at is null order by pos, id collate "C"'),
      log: await all(`select l.*, coalesce(u.name, l.by_name) as by from log l
        join tasks t on t.id = l.task_id left join users u on u.id = l.user_id where t.deleted_at is null order by l.id`),
      files: await all(`select f.id, f.task_id, f.name, f.size, f.user_id, u.name as by from files f
        join tasks t on t.id = f.task_id join users u on u.id = f.user_id where t.deleted_at is null order by f.id`),
      times: await all(`select t.*, u.name as by from times t join users u on u.id = t.user_id order by t.day collate "C" desc, t.id desc`),
    };
    remember(loaded);
    return loaded;
  }
  async function state(user) {
    const data = await rows();
    const projects = data.projects.map(toProject).filter((p) => S.canSee(user, p));
    const visible = new Set(projects.map((p) => p.id));
    const tasks = data.tasks.filter((t) => visible.has(t.project_id)).map(toTask);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    for (const e of data.log) {
      const base = { id: e.id, at: e.at, by: e.by };
      byId.get(e.task_id)?.log.push(
        e.comment ? { ...base, comment: e.comment, mine: e.user_id === user.id } : { ...base, field: e.field, from: e.old, to: e.new },
      );
    }
    for (const f of data.files) byId.get(f.task_id)?.files.push({ id: f.id, name: f.name, size: f.size, by: f.by, mine: f.user_id === user.id });
    /* Everyone sees how long a task took. Who worked when is for admins, and for the person. */
    for (const e of data.times) {
      const task = byId.get(e.task_id);
      if (!task) continue;
      task.spent += e.minutes;
      const mine = e.user_id === user.id;
      if (mine || user.role === "admin") task.time.push({ id: e.id, day: e.day, minutes: e.minutes, note: e.note, by: e.by, mine });
    }
    const people = user.role === "admin" ? data.people : data.people.map(({ email: hidden, ...p }) => p);
    const { rev: own, ...me } = user;
    return {
      rev: revFor(user), work: t.work(), me, people, positions: data.positions, tasks, projects,
      timer: (await get('select task_id as "taskId", started from timers where user_id = ?', user.id)) ?? null,
      notices: (await notices(user)).filter((n) => (n.about ? Object.hasOwn(K.KINDS, n.about) && K.canOpen(user, n.about) : byId.has(n.taskId))),
      ...(user.role === "admin" ? { backupProblem: await backupProblem() } : {}),
    };
  }

  /* ---- Notifications: a task given to you, @you in a comment, or a comment on a task you own or commented on.
     Those about the company's records have `about`, the kind, and `recordId`; desk/ makes them. ---- */
  const notices = (user) => all(
    `select n.id, n.task_id as "taskId", n.about, n.record_id as "recordId", n.heading, n.kind, n.at, n.seen, coalesce(u.name, '') as by,
     coalesce(l.comment, n.words) as comment from notices n
     left join tasks t on t.id = n.task_id left join users u on u.id = n.by_id left join log l on l.id = n.log_id
     where n.user_id = ? and (n.about is not null or t.deleted_at is null) order by n.id desc limit 50`, user.id);
  const notify = (kind, by, taskId, people, logId = null, words = "") =>
    insertAll("notices", people.map((p) => ({ user_id: p.id, task_id: taskId, log_id: logId, kind, by_id: by.id, at: now(), words })));
  async function others(user, task) {
    const project = toProject(await get("select people from projects where id = ?", task.projectId));
    return (await all("select id, name, role from users where active and id <> ?", user.id)).filter((p) => S.canSee(p, project));
  }
  const isNamed = (name) => (p) => p.name.toLowerCase() === name.toLowerCase();
  async function notifyOwner(user, old, task) {
    if ((old?.owner ?? "") === task.owner) return;
    /* Someone who has not seen it yet does not need to know that it was theirs for a moment. */
    if (old) await run("delete from notices where task_id = ? and kind = 'assigned' and not seen", task.id);
    if (task.owner && task.status !== "done") await notify("assigned", user, task.id, (await others(user, task)).filter(isNamed(task.owner)));
  }
  async function notifyComment(user, task, comment, logId) {
    const people = await others(user, task);
    const named = new Set(S.mentions(comment, people.map((p) => p.name)).map((m) => m.name));
    const talking = new Set((await all("select distinct user_id from log where task_id = ? and comment <> ''", task.id)).map((l) => l.user_id));
    await notify("mention", user, task.id, people.filter((p) => named.has(p.name)), logId);
    await notify("comment", user, task.id, people.filter((p) => !named.has(p.name) && (talking.has(p.id) || isNamed(task.owner)(p))), logId);
  }
  /* `list` has [id, words] for each task that is due. See desk/reminders.js */
  async function remindOfTasks(list) {
    for (const [id, words] of list) {
      const task = await get('select id, project_id as "projectId", owner from tasks where id = ?', id);
      if (task.owner) await notify("due", { id: null }, id, (await others({ id: 0 }, task)).filter(isNamed(task.owner)), null, words);
    }
    if (list.length) await changed();
  }
  /* Those about one task or record, or all of them. Only their own pages show it. */
  async function markSeen(user, { taskId, about, recordId }) {
    const one = typeof taskId === "string" ? ["and task_id = ?", taskId]
      : typeof about === "string" ? ["and about = ? and record_id is not distinct from ?::integer", about, Number.isInteger(recordId) ? recordId : null] : [""];
    await run(`update notices set seen = true where user_id = ? and not seen ${one[0]}`, user.id, ...one.slice(1));
    ({ rev: user.rev } = await get("update users set rev = rev + 1 where id = ? returning rev", user.id));
  }

  /* A name without an account comes from a backup. */
  const logRow = (taskId, userId, entry) => ({
    task_id: taskId, at: entry.at, user_id: userId, by_name: userId ? "" : (entry.by ?? ""),
    comment: entry.comment ?? "", field: entry.field ?? "", old: entry.from ?? "", new: entry.to ?? "",
  });
  const addLog = (taskId, userId, ...entries) => insertAll("log", entries.map((entry) => logRow(taskId, userId, entry)));
  /* Saving a row needs the version it was based on. A different one means someone else saved in between.
     A deleted row comes back only on purpose: by Undo (restore), or added again from scratch (version 0). */
  function checkVersion(old, op, what) {
    if (!old) return;
    if (old.deleted_at ? op.row.version > 0 && !op.restore : old.version !== op.row.version) {
      throw new Refused(409, old.deleted_at
        ? `Someone deleted this ${what} in the meantime.`
        : `Someone else changed this ${what} in the meantime.`, { gone: Boolean(old.deleted_at) });
    }
  }
  /* A project is active only once its plan says who answers for it and what happens when something goes wrong. What is
     imported comes as it was. */
  async function needsPlan(project) {
    const plan = await get('select manager_id as "managerId", developer_id as "developerId", backup_id as "backupId", contingency from plans where project_id = ? and deleted_at is null order by id limit 1', project.id);
    const missing = K.planMissing(plan);
    if (missing.length) throw new Refused(409, `Before "${project.name}" is active, its plan has to have: ${new Intl.ListFormat("en").format(missing.map((words) => words.toLowerCase()))}. Open the project and choose Plan.`);
  }
  async function saveProject(user, op, { imported = false } = {}) {
    const p = S.cleanProject(op.row);
    checkId(p.id);
    if (!p.name) throw new Refused(400, "Give the project a name.");
    const old = await get("select * from projects where id = ?", p.id);
    if (old && !S.canSee(user, toProject(old))) throw notHere("project");
    checkVersion(old, { ...op, row: p }, "project");
    if (!imported && p.phase === "active" && old?.phase !== "active") await needsPlan(p);
    /* Only admins choose who sees a project. From anyone else, it stays as it is. */
    const people = user.role !== "admin" ? (old?.people ?? null) : p.people && JSON.stringify(p.people);
    await run(`insert into projects (id, name, client, about, phase, due, people, version) values (?, ?, ?, ?, ?, ?, ?, ?)
         on conflict (id) do update set name = excluded.name, client = excluded.client, about = excluded.about,
         phase = excluded.phase, due = excluded.due, people = excluded.people, version = excluded.version, deleted_at = null`,
      p.id, p.name, p.client, p.about, p.phase, p.due, people, (old?.version ?? 0) + 1);
  }
  const taskRow = (t, version) => ({
    id: t.id, project_id: t.projectId, title: t.title, notes: t.notes, owner: t.owner, status: t.status, priority: t.priority,
    start: t.start, due: t.due, estimate: t.estimate, repeat: t.repeat, anchor: t.anchor,
    links: JSON.stringify(t.links), checklist: JSON.stringify(t.checklist), needs: JSON.stringify(t.needs), pos: t.pos, version, source: t.source,
  });
  const putTasks = (list) => insertAll("tasks", list, `on conflict (id) do update set project_id = excluded.project_id, title = excluded.title,
    notes = excluded.notes, owner = excluded.owner, status = excluded.status, priority = excluded.priority, start = excluded.start,
    due = excluded.due, estimate = excluded.estimate, repeat = excluded.repeat, anchor = excluded.anchor, links = excluded.links,
    checklist = excluded.checklist, needs = excluded.needs, pos = excluded.pos, version = excluded.version, source = excluded.source, deleted_at = null`);
  async function saveTask(user, op) {
    const t = S.cleanTask(op.row);
    checkId(t.id);
    if (!t.title) throw new Refused(400, "Give the task a name.");
    const project = await projectSeenBy(user, t.projectId);
    if (!project || project.deleted_at) throw notHere("project");
    const old = await get("select * from tasks where id = ?", t.id);
    const before = old && old.project_id !== t.projectId ? await projectSeenBy(user, old.project_id) : project;
    if (!before) throw notHere("task");
    checkVersion(old, { ...op, row: t }, "task");
    if (t.needs.length) await checkNeeds(t, old);
    await putTasks([taskRow(t, (old?.version ?? 0) + 1)]);
    /* The history is written here, from what the database held, and not taken from the browser. */
    /* The names of what it waits for, or waited for, go into the history. */
    const tasks = t.needs.length || (old && old.needs !== "[]") ? await all("select id, title from tasks where project_id = ?", t.projectId) : [];
    await addLog(t.id, user.id, ...S.changes({ projects: [before, project], tasks }, old && toTask(old), t));
    await notifyOwner(user, old, t);
    for (const written of Array.isArray(op.comments) ? op.comments : []) {
      const comment = text(written, 4000, "Keep a comment under 4,000 characters.");
      const { id } = await get("insert into log (task_id, at, user_id, comment) values (?, ?, ?, ?) returning id", t.id, now(), user.id, comment);
      await notifyComment(user, t, comment, id);
    }
    for (const id of Array.isArray(op.removeComments) ? op.removeComments : []) await removeComment(user, t.id, id);
  }
  /* A task waits only for tasks of its own project, never in a circle, and is not done before they are. */
  async function checkNeeds(t, old) {
    const others = new Map((await all("select id, title, status, needs from tasks where project_id = ? and deleted_at is null", t.projectId)).map((x) => [x.id, x]));
    t.needs = t.needs.filter((id) => others.has(id));
    const seen = new Set();
    for (const next = [...t.needs]; next.length;) {
      const id = next.pop();
      if (id === t.id) throw new Refused(400, "Those tasks would wait for each other.");
      if (seen.has(id)) continue;
      seen.add(id);
      next.push(...JSON.parse(others.get(id)?.needs ?? "[]"));
    }
    const open = t.status === "done" && old?.status !== "done" && t.needs.map((id) => others.get(id)).find((x) => x.status !== "done");
    if (open) throw new Refused(409, `"${open.title}" has to be done first.`);
  }
  async function removeComment(user, taskId, id) {
    const entry = Number.isInteger(id) && (await get("select user_id from log where id = ? and task_id = ? and comment <> ''", id, taskId));
    if (!entry) return;
    if (entry.user_id !== user.id && user.role !== "admin") {
      throw new Refused(403, "You can remove only your own comments.");
    }
    await run("delete from log where id = ?", id);
  }
  async function change(user, ops) {
    if (!Array.isArray(ops)) throw new Refused(400, "That change was not understood.");
    for (const op of ops) {
      if (op?.type === "project" && op.row) await saveProject(user, op);
      else if (op?.type === "task" && op.row) await saveTask(user, op);
      else if (op?.type === "delete-task") {
        const task = await get("select project_id from tasks where id = ?", String(op.id));
        if (task && !(await projectSeenBy(user, task.project_id))) throw notHere("task");
        await run("update tasks set deleted_at = ?, version = version + 1 where id = ? and deleted_at is null", now(), String(op.id));
      } else if (op?.type === "delete-project") {
        adminOnly(user);
        await run("update tasks set deleted_at = ?, version = version + 1 where project_id = ? and deleted_at is null", now(), String(op.id));
        await run("update projects set deleted_at = ?, version = version + 1 where id = ? and deleted_at is null", now(), String(op.id));
      } else throw new Refused(400, "That change was not understood.");
    }
    await changed();
  }

  /* ---- Files ---- */
  async function liveTask(user, id) {
    const task = await get("select project_id from tasks where id = ? and deleted_at is null", id);
    if (!task || !(await projectSeenBy(user, task.project_id))) throw new Refused(404, notHere("task").message);
  }
  /* Adds a part to the end of an upload, or starts one. */
  async function addPart(user, upload, data) {
    let id = upload;
    if (id === undefined) {
      ({ id } = await get("insert into uploads values (nextval(pg_get_serial_sequence('files', 'id')), ?, ?) returning id", user.id, now()));
    } else if (!(await get("select 1 from uploads where id = ? and user_id = ?", id, user.id))) {
      throw new Refused(404, "That upload was not finished in time. Add the file again.");
    }
    const { next, size } = await get(
      "select coalesce(max(n) + 1, 0) as next, coalesce(sum(length(data)), 0)::integer as size from pieces where file_id = ?", id);
    if (size + data.length > FILE_LIMIT * 1024 * 1024) throw new Refused(413, `That is too big. The limit is ${FILE_LIMIT} MB.`);
    for (let i = 0; i * PIECE < data.length; i++) await addPiece(id, next + i, data.subarray(i * PIECE, (i + 1) * PIECE));
    return { id, size: size + data.length };
  }
  /* `owner` is { taskId }, or { kind, recordId } for the company's records. `data` is the whole file, or the last part
     of an upload. */
  async function addFile(user, owner, name, data, upload) {
    if (owner.taskId) await liveTask(user, owner.taskId);
    else await t.asPerson(user, () => t.openForFiles(user, owner.kind, owner.recordId));
    /* Keep the last part of a path, without control characters. */
    const clean = text(String(name).split(/[\\/]/).pop().replace(/\p{C}/gu, ""), 200, "That file needs a name of at most 200 characters.");
    const { id, size } = await addPart(user, upload, data);
    await run("delete from uploads where id = ?", id);
    await putFile(id, owner, clean, size, user.id);
    if (!owner.taskId) return fileChanged(owner, clean, "file added");
    await addLog(owner.taskId, user.id, { at: now(), field: "file", to: clean });
    await changed();
  }
  const putFile = (id, { taskId = null, kind = null, recordId = null }, name, size, userId, shared = false) =>
    run("insert into files (id, task_id, kind, record_id, name, size, at, user_id, shared) values (?, ?, ?, ?, ?, ?, ?, ?, ?)", id, taskId, kind, recordId, name, size, now(), userId, shared);
  /* A picture that a client sends from their page, in one go. It is theirs, so they see it. */
  async function addClientFile(owner, name, data) {
    const { id } = await get("select nextval(pg_get_serial_sequence('files', 'id'))::integer as id");
    for (let i = 0; i * PIECE < data.length; i++) await addPiece(id, i, data.subarray(i * PIECE, (i + 1) * PIECE));
    await putFile(id, owner, name, data.length, null, true);
    await fileChanged(owner, name, "file added");
  }
  async function fileChanged({ kind, recordId }, name, what) {
    await run("select note_audit(?, ?, ?, '', ?, ?)", K.KINDS[kind].area, kind, String(recordId), what, name);
    await t.touched();
  }
  async function findFile(user, id) {
    const gone = new Refused(404, "That file is not here any more.");
    const file = await get("select id, name, size, kind, record_id, task_id from files where id = ?", id);
    if (!file) throw gone;
    if (file.kind) {
      if (!(await t.asPerson(user, () => get("select 1 as here from files where id = ?", id)))) throw gone;
    } else {
      const task = await get("select project_id from tasks where id = ? and deleted_at is null", file.task_id);
      if (!task || !(await projectSeenBy(user, task.project_id))) throw gone;
    }
    return file;
  }
  /* The next piece of a file, or undefined after the last. As text, because the driver reads every answer as text. */
  async function piece(fileId, n) {
    const found = await get("select encode(data, 'base64') as data from pieces where file_id = ? and n = ?", fileId, n);
    return found && Buffer.from(found.data, "base64");
  }
  async function removeFile(user, id) {
    const file = await get('select task_id, kind, record_id as "recordId", name, user_id from files where id = ?', id);
    if (!file) return;
    if (file.kind) await t.asPerson(user, () => t.openForFiles(user, file.kind, file.recordId));
    else await liveTask(user, file.task_id);
    if (file.user_id !== user.id && user.role !== "admin") throw new Refused(403, "You can remove only the files you added.");
    await run("delete from files where id = ?", id);
    if (file.kind) return fileChanged(file, file.name, "file removed");
    await addLog(file.task_id, user.id, { at: now(), field: "file", from: file.name });
    await changed();
  }

  /* ---- Time. The day comes from the browser, because the server may be in another time zone. ---- */
  const DAY = 24 * 60;
  const dayOf = (value) => S.validDate(value) || S.isoDate(new Date());
  async function addTime(user, taskId, input) {
    await liveTask(user, taskId);
    if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > DAY) throw new Refused(400, "Enter a time of up to 24 hours, like 1h 30m.");
    const words = typeof input.note === "string" ? input.note.trim().slice(0, 200) : "";
    await run("insert into times (task_id, user_id, day, minutes, note) values (?, ?, ?, ?, ?)", taskId, user.id, dayOf(input.day), input.minutes, words);
    await changed();
  }
  async function removeTime(user, id) {
    const entry = await get("select user_id from times where id = ?", id);
    if (!entry) return;
    if (entry.user_id !== user.id && user.role !== "admin") throw new Refused(403, "You can remove only your own time.");
    await run("delete from times where id = ?", id);
    await changed();
  }
  /* Returns what it added. Less than half a minute is a wrong click, and more than a day is a forgotten timer. */
  async function endTimer(user, day) {
    const timer = await get("select task_id, started from timers where user_id = ?", user.id);
    if (!timer) return undefined;
    const passed = Math.round((Date.now() - Date.parse(timer.started)) / 60e3);
    const minutes = Math.max(0, Math.min(passed, DAY));
    if (minutes) await run("insert into times (task_id, user_id, day, minutes) values (?, ?, ?, ?)", timer.task_id, user.id, dayOf(day), minutes);
    await run("delete from timers where user_id = ?", user.id);
    return { taskId: timer.task_id, minutes, tooLong: passed > DAY };
  }
  /* One at a time: starting another stops the first. */
  async function setTimer(user, taskId, day) {
    if (taskId) await liveTask(user, taskId);
    const ended = await endTimer(user, day);
    if (taskId) await run("insert into timers values (?, ?, ?)", user.id, taskId, now());
    await changed();
    return ended;
  }

  /* Adds what an exported file has and the tracker does not. Nothing already here is replaced. */
  async function importProjects(user, json) {
    adminOnly(user);
    let data;
    try {
      data = S.parse(json);
    } catch {
      throw new Refused(400, "That file is not a tracker backup. Choose a .json file exported from here.");
    }
    const here = async (table) => new Map((await all(`select id, version, deleted_at from ${table}`)).map((row) => [row.id, row]));
    const missing = (found, list) => list.filter((row) => !found.has(row.id) || found.get(row.id).deleted_at);
    const projects = missing(await here("projects"), data.projects);
    /* The ids in it belong to the accounts of wherever it was exported, so admins choose again. */
    for (const p of projects) await saveProject(user, { row: { ...p, people: p.people && [], version: 0 } }, { imported: true });
    const known = await here("tasks");
    const tasks = missing(known, data.tasks);
    for (const t of tasks) checkId(t.id);
    const live = new Set((await all("select id from projects where deleted_at is null")).map((p) => p.id));
    if (tasks.some((t) => !live.has(t.projectId))) throw notHere("project");
    const { last } = await get("select coalesce(max(pos), 0) as last from tasks");
    await putTasks(tasks.map((t, i) => taskRow({ ...t, pos: last + (i + 1) * 1024 }, (known.get(t.id)?.version ?? 0) + 1)));
    await run("delete from log where task_id = any (select jsonb_array_elements_text(?::jsonb))", JSON.stringify(tasks.map((t) => t.id)));
    await insertAll("log", tasks.flatMap((t) => (t.log.length
      ? t.log.map((entry) => logRow(t.id, null, entry))
      : S.changes(data, undefined, t).map((entry) => logRow(t.id, user.id, entry)))));
    await changed();
    return { projects: projects.length, tasks: tasks.length };
  }

  /* ---- Backups. They are kept in the same database, and an admin can download them. ---- */
  const backups = () => all("select id, at, kind, projects, tasks, size from backups order by at desc, id desc");
  const findBackup = async (id) => {
    const found = await get("select id, at, projects, tasks, files, encode(data, 'base64') as data from backups where id = ?", id);
    if (!found) throw new Refused(404, "That backup is not here any more.");
    return { ...found, data: Buffer.from(found.data, "base64") };
  };
  async function addBackup(kind) {
    const tables = {};
    for (const table of KEPT) tables[table] = await all(`select * from ${table} order by ${COUNTED[table] ?? (table === "tasks" ? "id" : "1")}`);
    const at = now();
    const data = pack({ tracker: 1, at, tables });
    const live = (table) => tables[table].filter((row) => !row.deleted_at).length;
    const size = tables.files.reduce((sum, f) => sum + f.size, data.length);
    await run("insert into backups (at, kind, projects, tasks, size, files, data) values (?, ?, ?, ?, ?, array(select jsonb_array_elements_text(?::jsonb)::integer), ?)",
      at, kind, live("projects"), live("tasks"), size, JSON.stringify(tables.files.map((f) => f.id)), data);
    for (const id of expired(await backups())) await run("delete from backups where id = ?", id);
    await setProblem("");
  }
  const setProblem = (problem) => run("update meta set backup_problem = ?", problem);
  async function backupProblem() {
    const { backup_problem: problem, created, last } = await get(
      "select backup_problem, created, (select max(at) from backups where kind = 'auto') as last from meta");
    if (problem) return `The last backup did not work. ${problem}`;
    const since = last ?? created;
    return since < daysFromNow(-3) ? `The last daily backup was made on ${since.slice(0, 10)}. Look at the cron job in Vercel.` : "";
  }
  async function dailyDue() {
    const { last, tried } = await get("select (select max(at) from backups where kind = 'auto') as last, backup_tried as tried from meta");
    return !(last > daysFromNow(-20 / 24) || tried > daysFromNow(-1 / 24));
  }
  const startDaily = () => run("update meta set backup_tried = ?", now());
  const setCounters = async () => {
    for (const [table, column] of Object.entries(COUNTED)) {
      await run(`select setval(pg_get_serial_sequence('${table}', '${column}'), greatest(nextval(pg_get_serial_sequence('${table}', '${column}')), (select max(${column}) from ${table})))`);
    }
  };
  /* While rows are put in place or cleared out, nothing is added to the activity log, and the order does not matter. */
  const quietly = () => run("select set_config('tracker.quiet', 'on', true)").then(() => run("set constraints all deferred"));
  /* Takes everything but accounts, positions, rights and settings from a backup. Those stay as they are now, so that
     nobody gets back an old password, or access that was removed. What the backup does not know yet goes away, as it was
     not there then; the backup that is made first still has it. */
  async function restore({ at, tables }) {
    const accounts = new Map((await all("select id, email from users")).map((u) => [u.id, u.email]));
    if (tables.users.some((u) => accounts.get(u.id) !== u.email)) {
      throw new Refused(409, "That backup has accounts this tracker does not. The README says how to restore those too.");
    }
    /* Higher than any version an open page may hold, so none of them can save over what was restored. */
    const { bump } = await get(`select greatest(0, ${VERSIONED.map((table) => `(select max(version) from ${table})`).join(", ")}) + 1 as bump`);
    const after = await t.aroundRestore();
    await quietly();
    await run("delete from notices where about is not null");
    for (const table of [...RECORDS.filter((table) => !KEEPS.includes(table)), "files", "log", "times", "tasks", "projects"]) await run(`delete from ${table}`);
    const newer = (list) => list.map((row) => ({ ...row, version: row.version + bump }));
    for (const table of KEPT) {
      if (table === "users" || KEEPS.includes(table)) continue;
      const list = tables[table] ?? [];
      await insertAll(table, VERSIONED.includes(table) ? newer(list) : list);
    }
    await run("update positions set department_id = null where department_id not in (select id from departments)");
    await after();
    await t.eraseAgain(); /* What the backup brings back of someone who asked to be erased, goes again. */
    await setCounters();
    await run("select set_config('tracker.quiet', '', true)");
    await noteAudit("backups", "", at.slice(0, 16).replace("T", " "), "restored a backup");
    await changed();
    await t.touched();
  }

  /* ---- Putting a whole backup in place, accounts too: for `npm run restore` ---- */
  /* Sets numbers aside for that many files, so that they do not mix with what the backups here still need. */
  async function reserveFiles(highest) {
    const { last } = await get("select nextval(pg_get_serial_sequence('files', 'id'))::integer as last");
    await run("select setval(pg_get_serial_sequence('files', 'id'), ?::integer)", last + highest);
    return last;
  }
  const addPiece = (fileId, n, data) => run("insert into pieces values (?, ?, ?)", fileId, n, data);
  /* `logBefore` is the last line of the activity log from before. What came after it is from the backup. */
  async function replaceAll({ tables, logBefore }) {
    await run("set local idle_in_transaction_session_timeout = 0"); /* Sending it all can take a while from home. */
    const after = await t.aroundRestore();
    await quietly();
    /* A backup from before there were positions leaves those that are here. */
    const stays = STAYS.filter((table) => !tables[table]);
    for (const table of ["sessions", "misses", "uploads", "notices", "reminders", "timers", "holds", "ci_keys", "portals", ...RECORDS, ...STAYS.filter((table) => !stays.includes(table)).reverse(),
      "files", "log", "times", "tasks", "projects", "users"]) await run(`delete from ${table}`);
    /* What was erased on request is added to what is noted here, never taken away. */
    for (const table of KEPT) if (!stays.includes(table)) await insertAll(table, tables[table] ?? [], table === "erasures" ? "on conflict do nothing" : "");
    if (!tables.departments) await run("update positions set department_id = null");
    await run("delete from audit where id <= ?::bigint", logBefore);
    await after();
    await t.eraseAgain();
    const short = await get(`select f.name from files f where f.size <> (select coalesce(sum(length(p.data)), 0) from pieces p where p.file_id = f.id)`);
    if (short) throw new Error(`That backup is not whole: "${short.name}" is missing or cut off. Download it again.`);
    await setCounters();
    await changed();
  }

  /* The activity log is not in the backups that are kept here: it cannot be changed, and it would fill them. It goes
     along with a download, some lines at a time. */
  const logUpTo = (at, after) => all("select to_jsonb(a) as line from audit a where id > ?::bigint and at <= ?::timestamptz order by id limit 2000", after, at);
  const lastLog = async () => (await get("select coalesce(max(id), 0) as last from audit")).last;
  const addToLog = (lines) => insertAll("audit", lines.map(({ id, ...line }) => line));
  const dropFromLog = async (after) => {
    await quietly();
    await run("delete from audit where id > ?::bigint", after);
  };

  /* Deleted rows stay a while so that Undo works, then go for good. */
  async function clearOut() {
    const before = daysFromNow(-KEEP_DELETED_DAYS);
    await quietly();
    await t.clearRecords(before);
    const old = "(select id from tasks where deleted_at < ?)";
    await run(`delete from log where task_id in ${old}`, before);
    await run(`delete from files where task_id in ${old}`, before);
    await run("delete from tasks where deleted_at < ?", before);
    const kept = K.pointers("project").map(({ kind, column }) => ` and not exists (select 1 from ${kind} x where x.${column} = projects.id)`).join("");
    await run(`delete from projects where deleted_at < ? and id not in (select project_id from tasks)${kept}`, before);
    await run("delete from sessions where expires < ?", now());
    await run("delete from misses where at < ?", daysFromNow(-1));
    await run("delete from notices where at < ?", daysFromNow(-KEEP_NOTICES_DAYS));
    await run("delete from reminders where day < now() - interval '60 days'");
    await run("delete from uploads where at < ?", daysFromNow(-1));
    await run(`delete from pieces p where not exists (select 1 from files f where f.id = p.file_id)
      and not exists (select 1 from uploads u where u.id = p.file_id)
      and not exists (select 1 from backups b where p.file_id = any (b.files))`);
  }

  const t = {
    all, get, run, config, insertAll, changed, workAtStart, now, noteAudit, putFile, userAgain, logUpTo, lastLog, addToLog, dropFromLog,
    revFor, isEmpty, users, userByEmail, insertUser, startSession, userOf, logout, countTry, forgetTries, setPassword, changeUser,
    addPerson, changePerson, state, change, markSeen, remindOfTasks, importProjects, addPart, addFile, findFile, piece, removeFile, addTime, removeTime, setTimer,
    backups, findBackup, addBackup, setProblem, dailyDue, startDaily, restore, reserveFiles, addPiece, addClientFile, replaceAll, clearOut,
  };
  return desk(t);
}

module.exports = { open, Refused, SESSION_DAYS };

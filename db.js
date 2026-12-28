/* Everything that touches the SQLite file. The rules about tasks themselves live in store.js. */
"use strict";
const { DatabaseSync, backup } = require("node:sqlite");
const crypto = require("node:crypto");
const S = require("./public/store.js");

const SESSION_DAYS = 30;
const KEEP_DELETED_DAYS = 30;
const KEEP_NOTICES_DAYS = 60;

/* An error the person can act on; server.js sends it as { error } with this status. */
class Refused extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const SCHEMA = `
  create table if not exists users (
    id integer primary key,
    email text not null unique collate nocase,
    name text not null,
    role text not null check (role in ('admin', 'member')),
    password text not null,
    must_change integer not null default 0,
    active integer not null default 1
  );
  create table if not exists sessions (
    token text primary key,
    user_id integer not null references users(id),
    expires text not null
  );
  create table if not exists projects (
    id text primary key,
    name text not null, client text not null, about text not null, phase text not null, due text not null,
    version integer not null, deleted_at text
  );
  create table if not exists tasks (
    id text primary key,
    project_id text not null references projects(id),
    title text not null, notes text not null, owner text not null, status text not null, priority text not null,
    due text not null, repeat text not null, anchor integer not null,
    links text not null, checklist text not null,
    pos real not null, version integer not null, deleted_at text
  );
  create index if not exists tasks_project on tasks(project_id);
  create table if not exists log (
    id integer primary key,
    task_id text not null references tasks(id),
    at text not null,
    user_id integer references users(id),
    by_name text not null default '',
    comment text not null default '', field text not null default '',
    old text not null default '', new text not null default ''
  );
  create index if not exists log_task on log(task_id);
  create table if not exists files (
    id integer primary key,
    task_id text not null references tasks(id),
    name text not null, size integer not null, at text not null,
    user_id integer not null references users(id),
    data blob not null
  );
  create index if not exists files_task on files(task_id);
  create table if not exists notices (
    id integer primary key,
    user_id integer not null references users(id),
    task_id text not null references tasks(id) on delete cascade,
    log_id integer references log(id) on delete cascade,
    kind text not null check (kind in ('assigned', 'mention', 'comment')),
    by_id integer not null references users(id),
    at text not null,
    seen integer not null default 0
  );
  create table if not exists times (
    id integer primary key,
    task_id text not null references tasks(id) on delete cascade,
    user_id integer not null references users(id),
    day text not null, minutes integer not null, note text not null default ''
  );
  create index if not exists times_task on times(task_id);
  create table if not exists timers (
    user_id integer primary key references users(id),
    task_id text not null references tasks(id) on delete cascade,
    started text not null
  );
  create index if not exists notices_user on notices(user_id);
  create index if not exists notices_task on notices(task_id);
  create index if not exists notices_log on notices(log_id);
`;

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

function open(file) {
  const db = new DatabaseSync(file);
  db.exec("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 3000;");
  db.exec(SCHEMA);
  /* Added later, so an older file does not have it yet. */
  const addColumn = (table, name, type) => {
    if (!db.prepare("select 1 from pragma_table_info(?) where name = ?").get(table, name)) db.exec(`alter table ${table} add column ${name} ${type}`);
  };
  addColumn("projects", "people", "text");
  addColumn("tasks", "start", "text not null default ''");
  addColumn("tasks", "estimate", "integer not null default 0");
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  /* Everything inside happens, or none of it does. */
  function together(work) {
    db.exec("begin immediate");
    try {
      const result = work();
      db.exec("commit");
      return result;
    } catch (error) {
      db.exec("rollback");
      throw error;
    }
  }

  const now = () => new Date().toISOString();
  const daysFromNow = (days) => new Date(Date.now() + days * 864e5).toISOString();
  let rev = Date.now(); /* Goes up on every change, so a browser knows when it is behind. */

  /* Deleted rows stay a while so that Undo works, then go for good. */
  together(() => {
    const before = daysFromNow(-KEEP_DELETED_DAYS);
    run("delete from log where task_id in (select id from tasks where deleted_at < ?)", before);
    run("delete from files where task_id in (select id from tasks where deleted_at < ?)", before);
    run("delete from tasks where deleted_at < ?", before);
    run("delete from projects where deleted_at < ? and id not in (select project_id from tasks)", before);
    run("delete from sessions where expires < ?", now());
    run("delete from notices where at < ?", daysFromNow(-KEEP_NOTICES_DAYS));
  });

  /* ---- People ---- */
  const isEmpty = () => !get("select 1 from users limit 1");
  function insertUser(person, password, mustChange) {
    try {
      return Number(
        run("insert into users (email, name, role, password, must_change) values (?, ?, ?, ?, ?)",
          person.email, person.name, person.role, password, mustChange ? 1 : 0).lastInsertRowid,
      );
    } catch (error) {
      if (/unique/i.test(error.message)) throw new Refused(400, "Someone already uses that email address.");
      throw error;
    }
  }
  async function setup(input) {
    const person = { name: text(input.name, 80, "Enter your name."), email: email(input.email), role: "admin" };
    const password = await hashPassword(newPassword(input.password));
    if (!isEmpty()) throw new Refused(403, "The tracker is already set up. Sign in instead.");
    return startSession(insertUser(person, password, false));
  }
  function startSession(userId) {
    const token = crypto.randomBytes(32).toString("base64url");
    run("insert into sessions values (?, ?, ?)", hashToken(token), userId, daysFromNow(SESSION_DAYS));
    return token;
  }
  const decoy = hashPassword("nobody has this password");
  async function login(input) {
    const user = get("select * from users where email = ? and active = 1", String(input.email ?? "").trim());
    /* Check something either way, so the time taken does not tell which emails exist. */
    const right = await checkPassword(String(input.password ?? "").slice(0, 200), user ? user.password : await decoy);
    if (!user || !right) throw new Refused(401, "That email and password do not match.");
    return startSession(user.id);
  }
  function userOf(token) {
    if (!token) return undefined;
    return get(
      `select u.id, u.name, u.email, u.role, u.must_change as mustChange from sessions s join users u on u.id = s.user_id
       where s.token = ? and s.expires > ? and u.active = 1`, hashToken(token), now());
  }
  const logout = (token) => run("delete from sessions where token = ?", hashToken(token));
  async function changePassword(user, token, input) {
    const { password } = get("select password from users where id = ?", user.id);
    if (!(await checkPassword(String(input.current ?? "").slice(0, 200), password))) {
      throw new Refused(400, "The current password is not right.");
    }
    if (input.next === input.current) throw new Refused(400, "Choose a password that is different from the current one.");
    const next = await hashPassword(newPassword(input.next));
    run("update users set password = ?, must_change = 0 where id = ?", next, user.id);
    run("delete from sessions where user_id = ? and token <> ?", user.id, hashToken(token));
  }

  const adminOnly = (user) => {
    if (user.role !== "admin") throw new Refused(403, "Only an admin can do that.");
  };
  const temporary = () => crypto.randomBytes(9).toString("base64url");
  async function addPerson(user, input) {
    adminOnly(user);
    const person = { name: text(input.name, 80, "Enter a name."), email: email(input.email), role: role(input.role) };
    const password = temporary();
    insertUser(person, await hashPassword(password), true);
    rev += 1;
    return { password };
  }
  async function changePerson(user, id, input) {
    adminOnly(user);
    if (id === user.id) throw new Refused(400, "Ask another admin to change your own account.");
    if (!get("select 1 from users where id = ?", id)) throw new Refused(404, "That person is not here any more.");
    let password;
    if (input.reset) {
      password = temporary();
      run("update users set password = ?, must_change = 1 where id = ?", await hashPassword(password), id);
    }
    if (input.role) run("update users set role = ? where id = ?", role(input.role), id);
    if (typeof input.active === "boolean") run("update users set active = ? where id = ?", input.active ? 1 : 0, id);
    if (input.reset || input.active === false) run("delete from sessions where user_id = ?", id);
    rev += 1;
    return { password };
  }

  /* For someone at the server itself, when no admin can sign in. Without an email it picks the only admin.
     The account gets a temporary password, admin rights and access, and is signed out everywhere. */
  async function recover(address) {
    const users = all("select id, name, email, role, active from users order by id");
    const admins = users.filter((u) => u.role === "admin" && u.active);
    const list = (rows) => rows.map((u) => `  ${u.email} (${u.name})`).join("\n");
    if (!users.length) throw new Error("There are no accounts yet. Run npm start and open the link it shows.");
    let user = admins.length === 1 ? admins[0] : undefined;
    if (address) {
      user = users.find((u) => u.email.toLowerCase() === address.trim().toLowerCase());
      if (!user) throw new Error(`No account uses ${address}. These do:\n${list(users)}`);
    }
    if (!user) throw new Error(`Say which account: npm run recover -- name@example.com\n${list(admins.length ? admins : users)}`);
    const password = temporary();
    const hash = await hashPassword(password);
    together(() => {
      run("update users set password = ?, must_change = 1, role = 'admin', active = 1 where id = ?", hash, user.id);
      run("delete from sessions where user_id = ?", user.id);
    });
    return { name: user.name, email: user.email, password };
  }
  /* Changes whenever the person's password does. */
  const passwordMark = (address) => get("select password from users where email = ?", address)?.password.slice(-16) ?? "";

  /* ---- Who can see what. Everything that reads or changes a project, task or file goes through here. ---- */
  const toProject = (row) => ({ ...row, people: row.people ? JSON.parse(row.people) : null });
  const projectSeenBy = (user, id) => {
    const project = get("select * from projects where id = ?", id);
    return project && S.canSee(user, toProject(project)) ? project : undefined;
  };
  /* The same words for deleted and hidden, so that they do not tell which it is. */
  const notHere = (what) => new Refused(409, `This ${what} was deleted, or you can no longer see it.`, { gone: true });

  /* ---- Projects and tasks ---- */
  const toTask = ({ project_id, links, checklist, deleted_at, ...row }) => ({
    ...row, projectId: project_id, links: JSON.parse(links), checklist: JSON.parse(checklist), log: [], files: [], time: [], spent: 0,
  });
  function state(user) {
    const projects = all("select id, name, client, about, phase, due, people, version from projects where deleted_at is null order by rowid")
      .map(toProject).filter((p) => S.canSee(user, p));
    const visible = new Set(projects.map((p) => p.id));
    const tasks = all("select * from tasks where deleted_at is null order by pos, id").map(toTask).filter((t) => visible.has(t.projectId));
    const byId = new Map(tasks.map((t) => [t.id, t]));
    for (const e of all(
      `select l.*, coalesce(u.name, l.by_name) as by from log l
       join tasks t on t.id = l.task_id left join users u on u.id = l.user_id
       where t.deleted_at is null order by l.id`)) {
      const base = { id: e.id, at: e.at, by: e.by };
      byId.get(e.task_id)?.log.push(
        e.comment ? { ...base, comment: e.comment, mine: e.user_id === user.id } : { ...base, field: e.field, from: e.old, to: e.new },
      );
    }
    for (const f of all(
      `select f.id, f.task_id, f.name, f.size, f.user_id, u.name as by from files f
       join tasks t on t.id = f.task_id join users u on u.id = f.user_id
       where t.deleted_at is null order by f.id`)) {
      byId.get(f.task_id)?.files.push({ id: f.id, name: f.name, size: f.size, by: f.by, mine: f.user_id === user.id });
    }
    /* Everyone sees how long a task took. Who worked when is for admins, and for the person. */
    for (const e of all("select t.*, u.name as by from times t join users u on u.id = t.user_id order by t.day desc, t.id desc")) {
      const task = byId.get(e.task_id);
      if (!task) continue;
      task.spent += e.minutes;
      const mine = e.user_id === user.id;
      if (mine || user.role === "admin") task.time.push({ id: e.id, day: e.day, minutes: e.minutes, note: e.note, by: e.by, mine });
    }
    const people = all("select id, name, email, role, active from users order by name collate nocase").map((p) =>
      user.role === "admin" ? { ...p, active: p.active === 1 } : { id: p.id, name: p.name, role: p.role, active: p.active === 1 });
    return {
      rev, me: user, people, tasks, projects, timer: get("select task_id as taskId, started from timers where user_id = ?", user.id) ?? null,
      notices: notices(user).filter((n) => byId.has(n.taskId)),
    };
  }

  /* ---- Notifications: a task given to you, @you in a comment, or a comment on a task you own or commented on ---- */
  const notices = (user) => all(
    `select n.id, n.task_id as taskId, n.kind, n.at, n.seen, u.name as by, coalesce(l.comment, '') as comment from notices n
     join tasks t on t.id = n.task_id join users u on u.id = n.by_id left join log l on l.id = n.log_id
     where n.user_id = ? and t.deleted_at is null order by n.id desc limit 50`, user.id).map((n) => ({ ...n, seen: n.seen === 1 }));
  function notify(kind, by, taskId, people, logId = null) {
    for (const p of people) {
      run("insert into notices (user_id, task_id, log_id, kind, by_id, at) values (?, ?, ?, ?, ?, ?)", p.id, taskId, logId, kind, by.id, now());
    }
  }
  const others = (user, task) => {
    const project = toProject(get("select people from projects where id = ?", task.projectId));
    return all("select id, name, role from users where active = 1 and id <> ?", user.id).filter((p) => S.canSee(p, project));
  };
  const isNamed = (name) => (p) => p.name.toLowerCase() === name.toLowerCase();
  function notifyOwner(user, old, task) {
    if (old && old.owner === task.owner) return;
    /* Someone who has not seen it yet does not need to know that it was theirs for a moment. */
    run("delete from notices where task_id = ? and kind = 'assigned' and seen = 0", task.id);
    if (task.owner && task.status !== "done") notify("assigned", user, task.id, others(user, task).filter(isNamed(task.owner)));
  }
  function notifyComment(user, task, comment, logId) {
    const people = others(user, task);
    const named = new Set(S.mentions(comment, people.map((p) => p.name)).map((m) => m.name));
    const talking = new Set(all("select distinct user_id from log where task_id = ? and comment <> ''", task.id).map((l) => l.user_id));
    notify("mention", user, task.id, people.filter((p) => named.has(p.name)), logId);
    notify("comment", user, task.id, people.filter((p) => !named.has(p.name) && (talking.has(p.id) || isNamed(task.owner)(p))), logId);
  }
  /* Those about one task, or all of them. */
  function markSeen(user, taskId) {
    run("update notices set seen = 1 where user_id = ? and seen = 0 and (? is null or task_id = ?)", user.id, taskId ?? null, taskId ?? null);
    rev += 1;
  }

  function addLog(taskId, userId, entry) {
    /* A name without an account comes from a backup. */
    return run("insert into log (task_id, at, user_id, by_name, comment, field, old, new) values (?, ?, ?, ?, ?, ?, ?, ?)",
      taskId, entry.at, userId, userId ? "" : (entry.by ?? ""), entry.comment ?? "", entry.field ?? "", entry.from ?? "", entry.to ?? "").lastInsertRowid;
  }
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
  const checkId = (id) => {
    if (!/^[\w-]{1,64}$/.test(id)) throw new Refused(400, "That change was not understood.");
  };
  function saveProject(user, op) {
    const p = S.cleanProject(op.row);
    checkId(p.id);
    if (!p.name) throw new Refused(400, "Give the project a name.");
    const old = get("select * from projects where id = ?", p.id);
    if (old && !projectSeenBy(user, p.id)) throw notHere("project");
    checkVersion(old, { ...op, row: p }, "project");
    /* Only admins choose who sees a project. From anyone else, it stays as it is. */
    const people = user.role !== "admin" ? (old?.people ?? null) : p.people && JSON.stringify(p.people);
    run(`insert into projects (id, name, client, about, phase, due, people, version) values (?, ?, ?, ?, ?, ?, ?, ?)
         on conflict (id) do update set name = excluded.name, client = excluded.client, about = excluded.about,
         phase = excluded.phase, due = excluded.due, people = excluded.people, version = excluded.version, deleted_at = null`,
      p.id, p.name, p.client, p.about, p.phase, p.due, people, (old?.version ?? 0) + 1);
  }
  function saveTask(user, op, { silent = false } = {}) {
    const t = S.cleanTask(op.row);
    checkId(t.id);
    if (!t.title) throw new Refused(400, "Give the task a name.");
    const project = projectSeenBy(user, t.projectId);
    if (!project || project.deleted_at) throw notHere("project");
    const old = get("select * from tasks where id = ?", t.id);
    if (old && !projectSeenBy(user, old.project_id)) throw notHere("task");
    checkVersion(old, { ...op, row: t }, "task");
    run(`insert into tasks (id, project_id, title, notes, owner, status, priority, start, due, estimate, repeat, anchor, links, checklist, pos, version)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         on conflict (id) do update set project_id = excluded.project_id, title = excluded.title, notes = excluded.notes,
         owner = excluded.owner, status = excluded.status, priority = excluded.priority, start = excluded.start, due = excluded.due, estimate = excluded.estimate,
         repeat = excluded.repeat, anchor = excluded.anchor, links = excluded.links, checklist = excluded.checklist,
         pos = excluded.pos, version = excluded.version, deleted_at = null`,
      t.id, t.projectId, t.title, t.notes, t.owner, t.status, t.priority, t.start, t.due, t.estimate, t.repeat, t.anchor,
      JSON.stringify(t.links), JSON.stringify(t.checklist), t.pos, (old?.version ?? 0) + 1);
    /* The history is written here, from what the database held, and not taken from the browser. */
    const projects = all("select id, name from projects");
    for (const entry of S.changes({ projects }, old && toTask(old), t)) addLog(t.id, user.id, entry);
    if (!silent) notifyOwner(user, old, t);
    for (const written of Array.isArray(op.comments) ? op.comments : []) {
      const comment = text(written, 4000, "Keep a comment under 4,000 characters.");
      notifyComment(user, t, comment, addLog(t.id, user.id, { at: now(), comment }));
    }
    for (const id of Array.isArray(op.removeComments) ? op.removeComments : []) removeComment(user, t.id, Number(id));
  }
  function removeComment(user, taskId, id) {
    const entry = get("select user_id from log where id = ? and task_id = ? and comment <> ''", id, taskId);
    if (!entry) return;
    if (entry.user_id !== user.id && user.role !== "admin") {
      throw new Refused(403, "You can remove only your own comments.");
    }
    run("delete from log where id = ?", id);
  }
  function change(user, ops) {
    if (!Array.isArray(ops)) throw new Refused(400, "That change was not understood.");
    together(() => {
      for (const op of ops) {
        if (op?.type === "project" && op.row) saveProject(user, op);
        else if (op?.type === "task" && op.row) saveTask(user, op);
        else if (op?.type === "delete-task") {
          const task = get("select project_id from tasks where id = ?", String(op.id));
          if (task && !projectSeenBy(user, task.project_id)) throw notHere("task");
          run("update tasks set deleted_at = ?, version = version + 1 where id = ? and deleted_at is null", now(), String(op.id));
        } else if (op?.type === "delete-project") {
          adminOnly(user);
          run("update tasks set deleted_at = ?, version = version + 1 where project_id = ? and deleted_at is null", now(), String(op.id));
          run("update projects set deleted_at = ?, version = version + 1 where id = ? and deleted_at is null", now(), String(op.id));
        } else throw new Refused(400, "That change was not understood.");
      }
    });
    rev += 1;
  }

  /* ---- Files ---- */
  const liveTask = (user, id) => {
    const task = get("select project_id from tasks where id = ? and deleted_at is null", id);
    if (!task || !projectSeenBy(user, task.project_id)) throw new Refused(404, notHere("task").message);
  };
  function addFile(user, taskId, name, data) {
    liveTask(user, taskId);
    /* Keep the last part of a path, without control characters. */
    const clean = text(String(name).split(/[\\/]/).pop().replace(/\p{C}/gu, ""), 200, "That file needs a name of at most 200 characters.");
    together(() => {
      run("insert into files (task_id, name, size, at, user_id, data) values (?, ?, ?, ?, ?, ?)", taskId, clean, data.length, now(), user.id, data);
      addLog(taskId, user.id, { at: now(), field: "file", to: clean });
    });
    rev += 1;
  }
  function readFile(user, id) {
    const file = get("select f.name, f.data, t.project_id from files f join tasks t on t.id = f.task_id where f.id = ? and t.deleted_at is null", id);
    if (!file || !projectSeenBy(user, file.project_id)) throw new Refused(404, "That file is not here any more.");
    return file;
  }
  function removeFile(user, id) {
    const file = get("select task_id, name, user_id from files where id = ?", id);
    if (!file) return;
    liveTask(user, file.task_id);
    if (file.user_id !== user.id && user.role !== "admin") throw new Refused(403, "You can remove only the files you added.");
    together(() => {
      run("delete from files where id = ?", id);
      addLog(file.task_id, user.id, { at: now(), field: "file", from: file.name });
    });
    rev += 1;
  }

  /* ---- Time. The day comes from the browser, because the server may be in another time zone. ---- */
  const DAY = 24 * 60;
  const dayOf = (value) => S.validDate(value) || S.isoDate(new Date());
  function addTime(user, taskId, input) {
    liveTask(user, taskId);
    if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > DAY) throw new Refused(400, "Enter a time of up to 24 hours, like 1h 30m.");
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 200) : "";
    run("insert into times (task_id, user_id, day, minutes, note) values (?, ?, ?, ?, ?)", taskId, user.id, dayOf(input.day), input.minutes, note);
    rev += 1;
  }
  function removeTime(user, id) {
    const entry = get("select user_id from times where id = ?", id);
    if (!entry) return;
    if (entry.user_id !== user.id && user.role !== "admin") throw new Refused(403, "You can remove only your own time.");
    run("delete from times where id = ?", id);
    rev += 1;
  }
  /* Returns what it added. Less than half a minute is a wrong click, and more than a day is a forgotten timer. */
  function endTimer(user, day) {
    const timer = get("select task_id, started from timers where user_id = ?", user.id);
    if (!timer) return undefined;
    const passed = Math.round((Date.now() - Date.parse(timer.started)) / 60e3);
    const minutes = Math.max(0, Math.min(passed, DAY));
    if (minutes) run("insert into times (task_id, user_id, day, minutes) values (?, ?, ?, ?)", timer.task_id, user.id, dayOf(day), minutes);
    run("delete from timers where user_id = ?", user.id);
    return { taskId: timer.task_id, minutes, tooLong: passed > DAY };
  }
  /* One at a time: starting another stops the first. */
  function setTimer(user, taskId, day) {
    if (taskId) liveTask(user, taskId);
    const stopped = together(() => {
      const ended = endTimer(user, day);
      if (taskId) run("insert into timers values (?, ?, ?)", user.id, taskId, now());
      return ended;
    });
    rev += 1;
    return stopped;
  }

  /* Adds what a backup has and the tracker does not. Nothing already here is replaced. */
  function importBackup(user, json) {
    adminOnly(user);
    let data;
    try {
      data = S.parse(json);
    } catch {
      throw new Refused(400, "That file is not a tracker backup. Choose a .json file exported from here.");
    }
    const has = (table, id) => get(`select 1 from ${table} where id = ? and deleted_at is null`, id);
    const added = { projects: [], tasks: [] };
    together(() => {
      for (const p of data.projects) {
        if (has("projects", p.id)) continue;
        /* The ids in it belong to the accounts of wherever it was exported, so admins choose again. */
        saveProject(user, { row: { ...p, people: p.people && [], version: 0 } });
        added.projects.push(p.id);
      }
      let pos = get("select max(pos) as pos from tasks").pos ?? 0;
      for (const t of data.tasks) {
        if (has("tasks", t.id)) continue;
        saveTask(user, { row: { ...t, version: 0, pos: (pos += 1024) } }, { silent: true });
        /* The backup's own history replaces the "added" line just written. */
        if (t.log.length) {
          run("delete from log where task_id = ?", t.id);
          for (const entry of t.log) addLog(t.id, null, entry);
        }
        added.tasks.push(t.id);
      }
    });
    rev += 1;
    return { projects: added.projects.length, tasks: added.tasks.length };
  }

  /* ---- Backups; backups.js decides when and where ---- */
  async function copyTo(path) {
    await backup(db, path);
    /* One plain file: without this, opening a copy to check it leaves -wal and -shm files beside it. */
    const copy = new DatabaseSync(path);
    copy.exec("pragma journal_mode = delete");
    copy.close();
  }
  /* Takes the projects, tasks, history and files from a copy. Accounts stay as they are now, so that nobody
     gets back an old password, or access that was removed. */
  function restoreFrom(path) {
    open(path).close(); /* Brings a copy made by an older version up to date */
    db.prepare("attach ? as copy").run(path);
    try {
      if (get("select 1 from copy.users c where not exists (select 1 from main.users u where u.id = c.id and u.email = c.email)")) {
        throw new Refused(409, "That backup has accounts this tracker does not. Restore it with the server stopped; the README says how.");
      }
      together(() => {
        /* Higher than any version an open page may hold, so none of them can save over what was restored. */
        const bump = Math.max(...["projects", "tasks"].map((t) => get(`select max(version) as v from main.${t}`).v ?? 0)) + 1;
        for (const table of ["files", "log", "times", "tasks", "projects"]) run(`delete from main.${table}`);
        for (const table of ["projects", "tasks", "log", "files", "times"]) {
          const columns = all(`select name from pragma_table_info('${table}')`).map((c) => c.name);
          const values = columns.map((c) => (c === "version" ? `version + ${bump}` : c));
          run(`insert into main.${table} (${columns}) select ${values} from copy.${table} order by rowid`);
        }
      });
    } finally {
      db.exec("detach copy");
    }
    rev += 1;
  }

  return {
    copyTo, restoreFrom, isEmpty, setup, login, logout, userOf, changePassword, addPerson, changePerson, recover, passwordMark,
    state, change, markSeen, importBackup, addFile, readFile, removeFile, addTime, removeTime, setTimer, rev: () => rev, close: () => db.close(),
  };
}

module.exports = { open, Refused, SESSION_DAYS };

/* Erasing a person's data when they ask for it, under the Data Privacy Act of 2012. An admin finds them by their email
   address or their first and last name, sees what would go and what stays, and confirms. Their contact record, what was
   written to them and by them, and their files go, and their name, address and number are taken out of everything else,
   the activity log too. Money records stay, as the law has them kept. Their address goes on the do-not-email list. What
   was erased is noted without names or addresses, so that restoring a backup erases it again. Staff are not erased here:
   an admin removes their access under People. */
"use strict";
const crypto = require("node:crypto");
const K = require("../public/kinds.js");
const { Refused } = require("../refused.js");
const { noAccess } = require("./records.js");

const GONE = "[erased]";
const PERSON = "Erased person";

/* Records of money and of what was agreed are kept as the law asks, so they are not changed. */
const KEPT_BY_LAW = ["invoices", "payments", "expenses", "movements", "transfers", "agreements", "subscriptions", "pay_plans", "pay_people", "pay_runs", "pay_payouts", "pay_agreements"];
/* Not about people outside the company, or handled on their own below */
const LEFT_ALONE = new Set([...KEPT_BY_LAW, "users", "positions", "rights", "holds", "settings", "sessions", "misses", "meta", "steps", "backups", "pieces", "uploads", "ci_keys", "mailbox_keys", "mailboxes", "portals", "erasures", "audit", "invoice_numbers"]);
/* Columns that stay: the address on the do-not-email list, and what a business is called and billed by, which is not theirs to take back. */
const NOT_THESE = { suppressions: ["address"], companies: ["name", "legal_name", "tin", "bill_to", "address", "website"], tasks: ["needs"] };
/* And columns of ids, states and days, which never hold anyone's words, so that a number that looks like one is left as it is */
const MACHINE = new Set(["id", "ref", "hash", "token", "sealed", "password", "key", "kind", "status", "area", "field", "phase", "priority", "type", "source", "people", "repeat", "attach", "attach_to", "at", "due", "start", "day", "month", "period", "number", "deleted_at", "project_id", "task_id", "record_id"]);
const A_DAY = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/;
const AN_ADDRESS = "([a-z0-9._%+'-]+@[a-z0-9.-]+\\.[a-z]{2,})";
/* Of what is about the person themselves, these go entirely: what is in them, and what the activity log has of them. */
const THEIRS = { contacts: ["name", "email", "phone", "role", "about", "call_name"], messages: ["subject", "body", "to_name", "to_address", "problem"], recipients: ["name", "line", "reason"], activities: ["said", "next_step"], tickets: ["from_name", "from_email", "from_phone"] };
const NAMES = ["name", "to_name", "from_name"];
const EMPTY = ["email", "phone", "role", "about", "call_name", "to_address", "problem", "line", "reason", "from_email", "from_phone"];

/* What each table is called when there is a count of it. What is found in the rest of the records counts apart from their own. */
const OTHER = "other ";
const PLACES = [["contacts", "Contact record"], ["messages", "Emails to them"], ["recipients", "Email campaign lists"], ["activities", "Conversation notes"], ["tickets", "Support requests"], ["companies", "Business records"], ["audit", "Activity log lines"]];
const CALLED = { log: ["line of task history", "lines of task history"], remarks: ["comment", "comments"], notices: ["notification", "notifications"], files: ["file name", "file names"], assistant_answers: ["assistant answer", "assistant answers"], approvals: ["approval note", "approval notes"], suppressions: ["do-not-email note", "do-not-email notes"], times: ["time entry", "time entries"], attendance: ["attendance note", "attendance notes"] };
const called = (table, n) => {
  const [one, many] = K.KINDS[table] ? [K.KINDS[table].one, K.KINDS[table].many] : (CALLED[table] ?? [table, table]);
  return n === 1 ? one : many;
};

/* ---- What to look for ---- */
const HONORIFIC = /^(dr|dra|mr|mrs|ms|miss|atty|engr|arch|prof|sir)\.?$/i;
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
/* "Santos, Maria" and "Dr. Maria Santos" are Maria Santos */
function nameWords(name) {
  let text = String(name ?? "").trim();
  const turned = /^([^,]+),\s*([^,]+)$/.exec(text);
  if (turned && !SUFFIX.test(turned[2])) text = `${turned[2]} ${turned[1]}`;
  const words = text.replace(/,/g, " ").split(/\s+/).filter(Boolean);
  while (words.length && HONORIFIC.test(words[0])) words.shift();
  return words;
}
const sameName = (name) => nameWords(name).filter((w) => !SUFFIX.test(w)).join(" ").toLowerCase();
/* The digits that tell a number apart: 0917..., 63917... and +63 917... are the same one. */
function phoneCore(phone) {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("63") && digits.length >= 11) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length >= 9) digits = digits.slice(1);
  return digits.length >= 7 ? digits : "";
}
const lower = (value) => String(value ?? "").trim().toLowerCase();
const isEmail = (value) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(value);
const uniq = (list, by = (x) => x) => [...new Map(list.map((x) => [by(x), x])).values()];
const mark = (email) => crypto.createHash("sha256").update(lower(email)).digest("hex");

const esc = (value) => value.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
const EDGE = "(?<![\\p{L}\\p{N}_])";
const END = "(?![\\p{L}\\p{N}_])";
const emailIn = (email) => new RegExp(`(?<![a-z0-9._%+-])${esc(email)}(?![a-z0-9_%+-]|\\.[a-z0-9])`, "giu");
const phoneIn = (core) => new RegExp(`(?<!\\d)(?:\\(?\\+?(?:63|0)\\)?[\\s().-]*)?\\+?${core.split("").join("[\\s().-]*")}(?!\\d)`, "gu");
/* A first and last name, in either order, with or without a title before it */
function nameIn(words) {
  const core = words.filter((w) => !SUFFIX.test(w));
  const turned = core.length === 2 ? `|${esc(core[1])},\\s*${esc(core[0])}` : "";
  const tail = core.length < words.length ? "(?:,?\\s+(?:jr|sr|ii|iii|iv)\\.?)?" : "";
  return new RegExp(`${EDGE}(?:(?:dr|dra|mr|mrs|ms|miss|atty|engr|arch|prof|sir)\\.?\\s+)?(?:${core.map(esc).join("\\s+")}${turned})${tail}${END}`, "giu");
}
/* What someone is called, like Dr. Santos, or their first name. Written the same way, with or without the dot of the title. */
function calledIn(call) {
  const words = call.trim().split(/\s+/);
  const title = words.length > 1 && HONORIFIC.test(words[0]) ? `${esc(words.shift().replace(/\.$/, ""))}\\.?\\s+` : "";
  return new RegExp(`${EDGE}${title}${words.map(esc).join("\\s+")}${END}`, "gu");
}
const calledSql = (call) => {
  const words = call.trim().split(/\s+/);
  const title = words.length > 1 && HONORIFIC.test(words[0]) ? `${esc(words.shift().replace(/\.$/, ""))}\\.?\\s+` : "";
  return `${title}${words.map(esc).join("\\s+")}`;
};

/* In text, lists and JSON alike. Gives back the same value when nothing is in it. */
function scrub(value, patterns) {
  if (typeof value === "string") {
    if (A_DAY.test(value)) return value;
    if (/^\s*[[{]/.test(value)) {
      let parsed;
      try {
        parsed = JSON.parse(value);
      } catch {
        /* Plain text that starts with a bracket */
      }
      if (parsed && typeof parsed === "object") {
        const next = scrub(parsed, patterns);
        return next === parsed ? value : JSON.stringify(next);
      }
    }
    return patterns.reduce((text, pattern) => text.replace(pattern, GONE), value);
  }
  if (Array.isArray(value)) {
    const next = value.map((v) => scrub(v, patterns));
    return next.some((v, i) => v !== value[i]) ? next : value;
  }
  if (value && typeof value === "object") {
    const next = Object.entries(value).map(([key, v]) => [key, scrub(v, patterns)]);
    return next.some(([key, v]) => v !== value[key]) ? Object.fromEntries(next) : value;
  }
  return value;
}

module.exports = (t) => {
  const { all, run } = t;

  const columns = async () => {
    const found = await all("select table_name as \"table\", column_name as name, data_type as type, udt_name as udt from information_schema.columns where table_schema = current_schema() order by table_name, ordinal_position");
    const tables = new Map();
    for (const { table, name, type, udt } of found) {
      const known = tables.get(table) ?? tables.set(table, { text: [], has: new Set() }).get(table);
      known.has.add(name);
      if (["text", "character varying", "jsonb"].includes(type) || (type === "ARRAY" && udt === "_text")) known.text.push(name);
    }
    return tables;
  };
  const after = (row, before) => Boolean(before) && new Date(row.created_at ?? row.at ?? 0) > new Date(before);

  /* Who it is, and everything that would change. With `before`, only what was there then: what was erased once is erased
     again after a restore, but nothing that came after it. */
  async function plan({ contactId, who = "", ids, addresses = [], before }) {
    const typed = String(who).trim();
    const byAddress = typed.includes("@");
    const [staffList, everyone] = [await all("select name, email from users"), await all("select id, name, email, phone, call_name, created_at from contacts order by id")];
    const contacts = everyone.filter((c) => !after(c, before));
    const erased = (c) => c.name === PERSON && !c.email && !c.phone;
    const warnings = [];
    const staffEmails = new Set(staffList.map((u) => lower(u.email)));
    const staffNames = new Set(staffList.map((u) => sameName(u.name)));
    if (byAddress && staffEmails.has(lower(typed))) throw new Refused(409, "That is a staff account, which is not erased here. Remove their access under People.", { field: "who" });

    let chosen;
    if (ids) chosen = contacts.filter((c) => ids.includes(c.id));
    else if (contactId) {
      const one = contacts.find((c) => c.id === contactId);
      if (!one) throw new Refused(404, "That contact is not here any more.");
      chosen = contacts.filter((c) => c.id === one.id || (one.email && lower(c.email) === lower(one.email) && sameName(c.name) === sameName(one.name)));
    } else if (byAddress) chosen = contacts.filter((c) => lower(c.email) === lower(typed));
    else chosen = contacts.filter((c) => !erased(c) && sameName(c.name) === sameName(typed));
    /* A shared mailbox, or two people with one name: the admin says which. */
    const several = byAddress ? uniq(chosen, (c) => sameName(c.name)).length > 1 : !contactId && !ids && uniq(chosen.filter((c) => c.email), (c) => lower(c.email)).length > 1;
    if (several) {
      const where = new Map((await all("select id, name from companies")).map((c) => [c.id, c.name]));
      const full = new Map((await all("select id, company_id from contacts")).map((c) => [c.id, where.get(c.company_id) ?? ""]));
      return { candidates: chosen.map((c) => ({ contact: c.id, name: c.name, company: full.get(c.id), email: c.email })) };
    }

    const chosenIds = chosen.map((c) => c.id);
    const history = chosenIds.length ? await all(`select changes, at from audit where kind = 'contacts' and record_id in (${chosenIds.map((id) => `'${Number(id)}'`)})`) : [];
    const past = (key) => history.filter((h) => !after(h, before)).flatMap((h) => h.changes?.[key] ?? []).filter((v) => typeof v === "string" && v && v !== GONE && v !== PERSON);
    let emails = uniq([...chosen.map((c) => c.email), ...past("email"), ...(byAddress ? [typed] : []), ...addresses].map(lower).filter(isEmail));
    let phones = [...chosen.map((c) => c.phone), ...past("phone")];
    let names = [...chosen.map((c) => c.name), ...past("name")].filter((n) => n && n !== PERSON);
    const calls = uniq([...chosen.map((c) => c.call_name), ...past("call_name")].filter(Boolean));

    const tickets = (await all("select id, from_name, from_email, from_phone, created_at from tickets")).filter((x) => !after(x, before));
    const messages = (await all("select id, contact_id, to_name, to_address, created_at from messages")).filter((x) => !after(x, before));
    if (!chosen.length) {
      /* Not a contact: someone who asked for support, was written to, or is only mentioned */
      const theirs = tickets.filter((x) => emails.includes(lower(x.from_email)) || (!byAddress && typed && sameName(x.from_name) === sameName(typed)));
      if (!byAddress && typed && uniq(theirs.map((x) => lower(x.from_email)).filter(Boolean)).length > 1) {
        throw new Refused(409, "Support requests under that name came from more than one address. Search by their email address.", { field: "who" });
      }
      emails = uniq([...emails, ...theirs.map((x) => lower(x.from_email)).filter(isEmail)]);
      names = [...theirs.map((x) => x.from_name), ...messages.filter((m) => emails.includes(lower(m.to_address))).map((m) => m.to_name), ...(byAddress || !typed ? [] : [typed])].filter((n) => n && n !== PERSON);
      phones = theirs.map((x) => x.from_phone);
    }
    names = uniq(names, sameName);

    /* What someone else here also uses is only removed from this person's own records. */
    const others = contacts.filter((c) => !chosenIds.includes(c.id) && !erased(c));
    const own = emails.filter((e) => !staffEmails.has(e));
    for (const e of emails.filter((x) => staffEmails.has(x))) warnings.push(`${e} is a staff address, so it is left as it is.`);
    const shared = own.filter((e) => others.some((c) => lower(c.email) === e));
    for (const e of shared) warnings.push(`Another contact also uses ${e}. It is only removed from this person's own records, and it is not put on the do-not-email list.`);
    const numbers = uniq(phones.map(phoneCore).filter(Boolean));
    const sharedNumbers = numbers.filter((n) => others.some((c) => phoneCore(c.phone) === n));
    if (sharedNumbers.length) warnings.push("Another contact has the same phone number. It is only removed from this person's own records.");
    const full = names.map(nameWords).filter((w) => w.filter((x) => !SUFFIX.test(x)).length >= 2);
    const businesses = new Set((await all("select name from companies")).map((c) => sameName(c.name)));
    const everywhere = full.filter((w) => {
      const same = sameName(w.join(" "));
      const whose = staffNames.has(same) ? "also the name of someone on the team" : businesses.has(same) ? "also the name of a business here"
        : others.some((c) => sameName(c.name) === same) ? "also the name of another contact" : "";
      if (whose) warnings.push(`${w.join(" ")} is ${whose}, so it is only removed from this person's own records.`);
      return !whose;
    });
    if (names.length && !full.length) warnings.push("Only one name is known, so it is only removed from this person's own records.");
    /* What they are called, like Dr. Santos, goes everywhere when nobody else here has that name. */
    const taken = new Set([...others.flatMap((c) => [...nameWords(c.name), ...nameWords(c.call_name)]), ...staffList.flatMap((u) => nameWords(u.name))].map(lower));
    const titled = calls.filter((c) => c.trim().split(/\s+/).length >= 2);
    const callsEverywhere = titled.filter((c) => !nameWords(c).some((w) => taken.has(lower(w))));
    for (const c of titled.filter((x) => !callsEverywhere.includes(x))) warnings.push(`${c} may be someone else here too, so it is only removed from this person's own records.`);

    const global = {
      emails: own.filter((e) => !shared.includes(e)),
      phones: numbers.filter((n) => !sharedNumbers.includes(n)),
      names: everywhere,
    };
    const js = [...global.emails.map(emailIn), ...global.phones.map(phoneIn), ...global.names.map(nameIn), ...callsEverywhere.map(calledIn)];
    /* The same, as the database finds it, to bring back only rows that may have something in them */
    const sql = [...global.emails.map(esc), ...global.phones.map((n) => n.split("").join("[^0-9]{0,3}")),
      ...global.names.map((w) => w.filter((x) => !SUFFIX.test(x))).map((w) => `${w.map(esc).join("\\s+")}${w.length === 2 ? `|${esc(w[1])},\\s*${esc(w[0])}` : ""}`),
      ...callsEverywhere.map(calledSql)].join("|");
    /* In their own records also what they are called, their first name, and a name that is only one word */
    const short = uniq(names.map(nameWords).filter((w) => w.length).map((w) => w[0]).filter((w) => w.length >= 3));
    const inTheirs = [...own.map(emailIn), ...numbers.map(phoneIn), ...full.map(nameIn), ...calls.map(calledIn), ...short.map(calledIn)];

    /* ---- Their own records ---- */
    const isTheirs = {
      contacts: chosenIds,
      messages: messages.filter((m) => chosenIds.includes(m.contact_id) || global.emails.includes(lower(m.to_address))).map((m) => m.id),
      tickets: tickets.filter((x) => global.emails.includes(lower(x.from_email)) || (own.includes(lower(x.from_email)) && full.some((w) => sameName(w.join(" ")) === sameName(x.from_name)))
        || global.names.some((w) => sameName(w.join(" ")) === sameName(x.from_name)) || (x.from_phone && global.phones.includes(phoneCore(x.from_phone)))).map((x) => x.id),
    };
    /* Two people can have one name, so say when a request that looks like theirs came from somewhere else */
    for (const address of uniq(tickets.filter((x) => isTheirs.tickets.includes(x.id) && x.from_email && !own.includes(lower(x.from_email))).map((x) => lower(x.from_email)))) {
      warnings.push(`A support request that looks like theirs came from ${address}. It is erased too. If that is someone else, change the name and number on it first.`);
    }
    const ofContacts = async (table) => (chosenIds.length ? (await all(`select id, created_at from ${table} where contact_id in (${chosenIds.map(Number)})`)).filter((x) => !after(x, before)).map((x) => x.id) : []);
    isTheirs.recipients = await ofContacts("recipients");
    isTheirs.activities = await ofContacts("activities");
    const deals = await ofContacts("deals");

    const tables = await columns();
    const changes = new Map();
    const change = (table, ctid, set, group) => {
      const key = `${table}|${ctid}`;
      if (changes.has(key)) Object.assign(changes.get(key).set, set);
      else if (Object.keys(set).length) changes.set(key, { table, ctid, set, group });
    };
    const words = (table) => tables.get(table).text.filter((c) => !MACHINE.has(c) && !NOT_THESE[table]?.includes(c));
    const cleaned = (table, row, patterns, set = {}) => {
      for (const column of words(table)) {
        if (column in set || (column === "by_name" && row.user_id != null)) continue;
        const next = scrub(row[column], patterns);
        if (next !== row[column]) set[column] = next;
      }
      return Object.fromEntries(Object.entries(set).filter(([column, value]) => JSON.stringify(row[column] ?? null) !== JSON.stringify(value)));
    };
    const rowsOf = (table, list, where = "id") => (list.length ? all(`select ctid::text as ctid, * from ${table} where ${where} in (${list.map(Number)})`) : []);
    const gone = (table, row) => Object.fromEntries((THEIRS[table] ?? []).filter((column) => row[column]).map((column) => [column, NAMES.includes(column) ? PERSON : EMPTY.includes(column) ? "" : GONE]));

    for (const row of await rowsOf("contacts", chosenIds)) change("contacts", row.ctid, cleaned("contacts", row, inTheirs, { ...gone("contacts", row), no_email: true }), "contacts");
    for (const row of await rowsOf("messages", isTheirs.messages)) {
      const set = { ...gone("messages", row), ...(row.token ? { token: "" } : {}), ...(row.follow_on ? { follow_on: null } : {}), ...(["draft", "waiting", "planned", "sending"].includes(row.status) ? { status: "cancelled" } : {}) };
      change("messages", row.ctid, cleaned("messages", row, inTheirs, set), "messages");
    }
    for (const row of await rowsOf("recipients", isTheirs.recipients)) {
      const set = { ...gone("recipients", row), ...(row.next_at ? { next_at: null } : {}), ...(["waiting", "writing"].includes(row.status) ? { status: "stopped" } : {}) };
      change("recipients", row.ctid, cleaned("recipients", row, inTheirs, set), "recipients");
    }
    for (const row of await rowsOf("activities", isTheirs.activities)) change("activities", row.ctid, cleaned("activities", row, inTheirs, gone("activities", row)), "activities");
    for (const row of await rowsOf("tickets", isTheirs.tickets)) change("tickets", row.ctid, cleaned("tickets", row, inTheirs, gone("tickets", row)), "tickets");
    for (const row of await rowsOf("deals", deals)) change("deals", row.ctid, cleaned("deals", row, inTheirs), "deals");
    /* The business they are at keeps its name, but not their address or number. */
    const companies = await all("select ctid::text as ctid, * from companies");
    for (const row of companies.filter((c) => !after(c, before))) {
      const set = { ...(global.emails.includes(lower(row.email)) ? { email: "" } : {}), ...(global.phones.includes(phoneCore(row.phone)) ? { phone: "" } : {}) };
      if (Object.keys(set).length) change("companies", row.ctid, cleaned("companies", row, js, set), "companies");
      if (js.some((p) => [row.name, row.legal_name, row.bill_to].some((v) => scrub(v, [p]) !== v))) warnings.push(`The business ${row.name} is named after them or billed to them. Change it there by hand if it should change.`);
    }

    /* ---- Files: theirs go. Those that others attached are for the admin to look at. ---- */
    const files = await all("select id, name, kind, record_id, user_id, at from files where kind is not null");
    const remove = files.filter((f) => !after(f, before) && ((f.kind === "contacts" && chosenIds.includes(f.record_id)) || (f.kind === "messages" && isTheirs.messages.includes(f.record_id))
      || (f.kind === "tickets" && isTheirs.tickets.includes(f.record_id) && f.user_id === null)));
    const check = files.filter((f) => !remove.includes(f) && ((f.kind === "tickets" && isTheirs.tickets.includes(f.record_id)) || (f.kind === "deals" && deals.includes(f.record_id))));

    /* ---- Every other place that mentions them ---- */
    const kept = [];
    if (sql) {
      for (const [table, { has }] of tables) {
        const cols = words(table);
        if (!cols.length || (LEFT_ALONE.has(table) && !KEPT_BY_LAW.includes(table))) continue;
        const picked = [...new Set([...cols, ...["id", "user_id", "created_at", "at"].filter((c) => has.has(c))])];
        const rows = await all(`select ctid::text as ctid, ${picked.map((c) => `"${c}"`)} from ${table} where concat_ws(E'\\x01', ${cols.map((c) => `"${c}"::text`)}) ~* ?`, sql);
        const found = rows.filter((row) => !after(row, before) && !changes.has(`${table}|${row.ctid}`) && !(table === "files" && remove.some((f) => f.id === row.id)));
        if (KEPT_BY_LAW.includes(table)) {
          const n = found.filter((row) => cols.some((c) => scrub(row[c], js) !== row[c])).length;
          if (n) kept.push([called(table, n), n]);
          continue;
        }
        for (const row of found) change(table, row.ctid, cleaned(table, row, js), `${OTHER}${table}`);
      }
    }
    /* Remarks on their contact record are about them, and what they wrote themselves is theirs. */
    const remarks = await all("select ctid::text as ctid, kind, record_id, by_name, user_id, body, at from remarks");
    const named = (list, name) => list.some((w) => sameName(w.join(" ")) === sameName(String(name).replace(/, client$/, "")));
    for (const row of remarks.filter((r) => !after(r, before))) {
      const wrote = row.user_id === null && row.by_name && (named(global.names, row.by_name) || (row.kind === "tickets" && isTheirs.tickets.includes(row.record_id) && named(full, row.by_name)));
      if (!(row.kind === "contacts" && chosenIds.includes(row.record_id)) && !wrote) continue;
      const set = { ...(row.body === GONE ? {} : { body: GONE }), ...(wrote ? { by_name: PERSON } : {}) };
      change("remarks", row.ctid, set, `${OTHER}remarks`);
    }

    /* ---- The activity log ---- */
    const linked = Object.entries(isTheirs).filter(([, list]) => list.length).map(([kind, list]) => `(kind = '${kind}' and record_id in (${list.map((id) => `'${Number(id)}'`)}))`);
    const where = [...linked, ...(sql ? ["concat_ws(E'\\x01', title, note, by_name, changes::text) ~* ?"] : [])];
    const lines = where.length ? await all(`select ctid::text as ctid, kind, record_id, title, note, by_name, user_id, changes, at from audit where ${where.join(" or ")}`, ...(sql ? [sql] : [])) : [];
    for (const line of lines) {
      if (KEPT_BY_LAW.includes(line.kind) || after(line, before)) continue;
      const direct = isTheirs[line.kind]?.includes(Number(line.record_id));
      const patterns = direct ? inTheirs : js;
      const hidden = direct ? (THEIRS[line.kind] ?? []) : [];
      const next = Object.fromEntries(Object.entries(line.changes ?? {}).map(([key, value]) => [key, hidden.includes(key) ? [value[0] ? GONE : value[0], value[1] ? GONE : value[1]] : scrub(value, patterns)]));
      const title = direct && ["contacts", "recipients"].includes(line.kind) ? PERSON : direct && line.kind === "messages" ? GONE : scrub(line.title, patterns);
      const set = {
        ...(JSON.stringify(next) !== JSON.stringify(line.changes) ? { changes: next } : {}),
        ...(title !== line.title && line.title ? { title } : {}),
        ...(scrub(line.note, patterns) !== line.note ? { note: scrub(line.note, patterns) } : {}),
        ...(line.user_id === null && scrub(line.by_name, patterns) !== line.by_name ? { by_name: scrub(line.by_name, patterns) } : {}),
      };
      change("audit", line.ctid, set, "audit");
    }

    const portals = (await all("select id, name, created_at from portals")).filter((p) => !after(p, before) && (global.emails.includes(lower(p.name)) || global.names.some((w) => sameName(w.join(" ")) === sameName(p.name))));

    const count = (group) => [...changes.values()].filter((c) => c.group === group).length;
    const places = PLACES.map(([group, label]) => [label, count(group)]).filter(([, n]) => n);
    const elsewhere = uniq([...changes.values()].map((c) => c.group)).filter((group) => group.startsWith(OTHER)).map((group) => [group.slice(OTHER.length), count(group)]);
    if (elsewhere.length) places.push([`Other mentions, in ${elsewhere.map(([table, n]) => `${n} ${called(table, n)}`).join(", ")}`, elsewhere.reduce((sum, [, n]) => sum + n, 0)]);
    if (!chosen.length && !global.emails.length && changes.size) warnings.push("They have no contact record or email address here, so restoring an older backup would bring these mentions back. Erase them again after a restore.");
    const label = chosen.find((c) => !erased(c))?.name ?? names[0] ?? typed;
    return {
      label, confirm: byAddress ? lower(typed) : (chosen.find((c) => c.email)?.email ?? chosen[0]?.name ?? typed),
      looked: [...own, ...uniq(phones.filter((p) => phoneCore(p)), phoneCore), ...names, ...callsEverywhere], warnings: uniq(warnings), places, kept, changes, tables,
      remove: remove.map((f) => ({ id: f.id, name: f.name })), check: check.map((f) => f.name), portals: portals.map((p) => p.id),
      suppress: global.emails, contacts: chosen.filter((c) => !erased(c)).map((c) => ({ id: c.id, created: c.created_at })), inTheirs,
      total: changes.size + remove.length + portals.length,
    };
  }

  /* Runs while the database keeps quiet, so that nothing of what is removed is written into the activity log again. */
  async function apply(found) {
    for (const { id } of found.remove) await run("delete from files where id = ?", id);
    for (const id of found.portals) await run("delete from portals where id = ?", id);
    for (const { table, ctid, set } of found.changes.values()) {
      const { has } = found.tables.get(table);
      const more = [...(has.has("version") ? ["version = x.version + 1"] : []), ...(has.has("updated_at") ? ["updated_at = now()"] : [])];
      const done = await run(`update ${table} x set ${[...Object.keys(set).map((c) => `"${c}" = r."${c}"`), ...more]} from jsonb_populate_record(null::${table}, ?::jsonb) r where x.ctid = ?::tid returning 1`, JSON.stringify(set), ctid);
      /* All of it or none of it */
      if (done.length !== 1) throw new Error(`Nothing was erased: a row of ${table} could not be changed. Try again.`);
    }
    for (const address of found.suppress) {
      await run("insert into suppressions (address, why, about, created_by) values (?, 'asked', 'Asked for their data to be erased', me()) on conflict (lower(address)) where status = 'active' and deleted_at is null do nothing", address);
    }
  }

  const asked = (input) => {
    const contactId = Number(input?.contact) || undefined;
    const who = String(input?.who ?? "").trim().slice(0, 200);
    if (!contactId && !(who.includes("@") ? isEmail(who) : nameWords(who).length >= 2)) {
      throw new Refused(400, "Enter their email address, or their first and last name.", { field: "who" });
    }
    return { contactId, who };
  };
  const told = ({ label, confirm, looked, warnings, places, kept, remove, check, portals, suppress, total }) => ({ label, confirm, looked, warnings, places, kept, remove: remove.map((f) => f.name), check, portals: portals.length, suppress, total });

  async function find(user, input) {
    if (user.role !== "admin") throw noAccess();
    const found = await t.asServer(() => plan(asked(input)));
    return found.candidates ? found : told(found);
  }

  async function erase(user, input) {
    if (user.role !== "admin") throw noAccess();
    return t.asServer(async () => {
      const found = await plan(asked(input));
      if (found.candidates) throw new Refused(409, "Choose one person first.", { field: "confirm" });
      if (!found.total) throw new Refused(409, "There is nothing about them here.", { field: "confirm" });
      if (lower(input.confirm) !== lower(found.confirm)) throw new Refused(400, `Type ${found.confirm} to confirm.`, { field: "confirm" });
      const reference = scrub(String(input.reference ?? "").trim().slice(0, 200), found.inTheirs);
      await run("select set_config('tracker.quiet', 'on', true)");
      await apply(found);
      await run("insert into erasures (ref, by_name, emails, contacts, places, reference) select ?, ?, array(select jsonb_array_elements_text(?::jsonb)), ?::jsonb, ?, ?",
        crypto.randomBytes(12).toString("hex"), user.name, JSON.stringify(found.suppress.map(mark)), JSON.stringify(found.contacts), found.total, reference);
      await run("select set_config('tracker.quiet', '', true)");
      await t.noteAudit("erasures", "", "one person", "erased the data of", `${found.total} places, at their request${reference ? `. Reference: ${reference}` : ""}`);
      await t.changed();
      await t.touched();
      return { done: told(found) };
    });
  }

  async function register(user) {
    if (user.role !== "admin") throw noAccess();
    return { rows: await t.asServer(() => all("select ref, at, by_name as by, places, reference from erasures order by at desc, ref limit 200")) };
  }

  /* Every address written anywhere, to find again the ones that were erased */
  async function addressesHere() {
    const found = new Set();
    for (const [table, { text }] of await columns()) {
      if (!text.length || (LEFT_ALONE.has(table) && table !== "audit")) continue;
      const rows = await all(`select lower(m[1]) as address from ${table} x, regexp_matches(concat_ws(' ', ${text.map((c) => `x."${c}"::text`)}), ?, 'gi') as m`, AN_ADDRESS);
      for (const { address } of rows) found.add(address.replace(/^['.]+/, ""));
    }
    return [...found];
  }

  /* After a backup was restored: what was erased before it was made, or since, is erased again. The database is already
     keeping quiet. */
  async function eraseAgain() {
    let again = 0;
    const entries = await all("select at, emails, contacts from erasures order by at, ref");
    const written = entries.length ? (await addressesHere()).map((email) => [email, mark(email)]) : [];
    for (const entry of entries) {
      const wanted = new Set(entry.emails);
      const same = (c) => entry.contacts.some((x) => x.id === c.id && Math.abs(new Date(x.created) - new Date(c.created_at)) < 1000);
      const contacts = (await all("select id, name, email, phone, created_at from contacts")).filter((c) => !after(c, entry.at) && (c.name !== PERSON || c.email || c.phone) && (same(c) || (c.email && wanted.has(mark(c.email)))));
      const addresses = written.filter(([, hash]) => wanted.has(hash)).map(([email]) => email);
      if (!contacts.length && !addresses.length) continue;
      const found = await plan({ ids: contacts.map((c) => c.id), addresses, before: entry.at });
      if (!found.candidates && found.total) {
        await apply(found);
        again += 1;
      }
    }
    if (again) await t.noteAudit("erasures", "", `${again} ${again === 1 ? "person" : "people"}`, "erased again the data of", "After a restore");
  }

  /* So that a list of prospects does not put someone back who asked to be erased */
  const erasedAddresses = async () => new Set((await t.asServer(() => all("select emails from erasures"))).flatMap((e) => e.emails));

  return { reads: { privacy: register }, writes: { "privacy-find": find, privacy: erase }, eraseAgain, erasedAddresses, addressMark: mark };
};

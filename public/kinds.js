/* What the company keeps records of, and who may do what with them. The server checks everything that comes in against
   this, and the page draws its lists, pages and forms from it. No DOM in here, so Node can use it too.

   A kind has:
     area      whose rights count for it. `own` names the field with the person who can always see and change theirs
     fields    what it holds; `title` names the field that stands for the whole record
     facts     the fields in the title block of the form; `tabs` has the rest, [name, fields] each
     columns   what its list shows; `filters`, `sort`, and `search` go with that
     actions   steps from one status to the next. A field with `flow` changes only through these
     sealed    statuses in which it cannot be changed any more
     final     statuses that mean it is over
     parts     other kinds that belong to it, as [kind, field that points here] */
(function (root) {
  "use strict";
  const S = typeof require === "function" ? require("./store.js") : root.Store;

  /* ---- Rights: areas, and the levels a position can have in each ---- */
  const AREAS = [
    ["company", "Company", "Announcements, meetings, documents, departments and responsibilities"],
    ["readiness", "Readiness", "The checklist for starting operations"],
    ["goals", "Goals", "Goals for the year and each quarter"],
    ["reports", "Reports", "Everyone's daily and weekly reports. People always see their own, and heads those of their department"],
    ["sales", "Sales", "Businesses, contacts, deals and follow-ups"],
    ["marketing", "Marketing", "Plans, campaigns and content"],
    ["email", "Email", "Mailboxes, templates and email campaigns"],
    ["products", "Products", "The products, their research, backlog and launch"],
    ["delivery", "Projects", "Plans, milestones, risks, deliverables and upkeep. Who sees a project also counts"],
    ["quality", "Quality", "Test cases, test runs, bugs and releases"],
    ["support", "Support", "Tickets and service agreements"],
    ["access", "System access", "Who can reach servers, databases and accounts. People always see their own"],
    ["finance", "Finance", "Invoices, payments, expenses, tools and reserves. People always see what they claimed"],
    ["pay", "Profit sharing", "Allocation plans, payouts and commissions. People always see their own part"],
    ["log", "Activity log", "Every change by everyone, in the areas they can see"],
  ];
  const LEVELS = ["Nothing", "See", "Change", "Approve"];

  /* ---- Fields ---- */
  const field = (type) => (label, more) => ({ type, label, ...more });
  const [text, long, person, people, project, date, moment, money, number, percent, flag, link, email, phone, lines] =
    ["text", "long", "person", "people", "project", "date", "moment", "money", "number", "percent", "flag", "link", "email", "phone", "lines"].map(field);
  /* Choices are [key, name, tone]. The tone is the color of its chip: plain, go, look, good, warn or bad. */
  const choice = (label, of, more) => ({ type: "choice", label, of, ...more });
  const many = (label, of, more) => ({ type: "many", label, of, ...more });
  const ref = (label, to, more) => ({ type: "ref", label, to, ...more });

  const KINDS = {
    /* ---- Organization ---- */
    departments: {
      area: "company", one: "department", many: "departments", title: "name",
      fields: { name: text("Name", { required: true, max: 80 }), headId: person("Head"), about: long("What it does", { max: 1000 }) },
      facts: ["headId"], tabs: [["What it does", ["about"]]], columns: ["name", "headId", "about"], sort: "name",
      parts: [["duties", "departmentId"]],
    },
    duties: {
      area: "company", one: "responsibility", many: "responsibilities", title: "title", who: ["ownerId", "backupId"],
      fields: {
        title: text("Responsibility", { required: true, max: 160 }),
        ownerId: person("Who answers for it", { tell: true }), backupId: person("Who steps in"),
        departmentId: ref("Department", "departments"), review: date("Look at it again on"),
        status: choice("State", [["active", "Active", "good"], ["paused", "Paused"]], { start: "active" }),
        about: long("What it covers"),
      },
      facts: ["ownerId", "backupId", "departmentId", "review", "status"], tabs: [["What it covers", ["about"]]],
      columns: ["title", "ownerId", "backupId", "departmentId", "review", "status"], filters: ["ownerId", "departmentId", "status"], sort: "title",
      empty: "Write down who answers for what, and who steps in when they are away.",
    },
  };
  for (const [key, kind] of Object.entries(KINDS)) {
    kind.key = key;
    for (const [name, f] of Object.entries(kind.fields)) f.name = name;
  }

  /* ---- Reading and checking values ---- */
  class Wrong extends Error {
    constructor(f, message) {
      super(message);
      this.field = f.name;
    }
  }
  const PH = "en-PH";
  const pesos = new Intl.NumberFormat(PH, { style: "currency", currency: "PHP", minimumFractionDigits: 0, maximumFractionDigits: 2 });
  /* Money is kept in whole centavos. 2500000 is ₱25,000, and 2500050 is ₱25,000.50. */
  const peso = (centavos) => pesos.format(centavos / 100).replace(/(\.\d)$/, "$10");
  function parseMoney(value) {
    const typed = String(value).replace(/[₱,\s]|php/gi, "");
    return /^-?\d+(\.\d{1,2})?$/.test(typed) ? Math.round(Number(typed) * 100) : undefined;
  }
  const isEmpty = (value) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  const whole = (value) => Number.isSafeInteger(value);

  const CHECKS = {
    text(f, value) {
      if (typeof value !== "string") throw new Wrong(f, `"${f.label}" is not text.`);
      const max = f.max ?? 200;
      const words = value.trim();
      if (words.length > max) throw new Wrong(f, `Keep "${f.label}" under ${max.toLocaleString("en")} characters.`);
      return words;
    },
    long: (f, value) => CHECKS.text({ max: 10000, ...f }, value),
    phone: (f, value) => CHECKS.text({ max: 60, ...f }, value),
    email(f, value) {
      const words = CHECKS.text(f, value);
      if (words && !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(words)) throw new Wrong(f, `"${words}" is not an email address.`);
      return words;
    },
    link(f, value) {
      const words = CHECKS.text({ max: 1000, ...f }, value);
      if (words && !S.validLink(words)) throw new Wrong(f, `"${words}" is not a web link. Start it with https://`);
      return words;
    },
    choice(f, value) {
      if (!f.of.some(([key]) => key === value)) throw new Wrong(f, `Choose one of the options for "${f.label}".`);
      return value;
    },
    many(f, value) {
      if (!Array.isArray(value) || value.some((v) => !f.of.some(([key]) => key === v))) throw new Wrong(f, `Choose from the options for "${f.label}".`);
      return f.of.map(([key]) => key).filter((key) => value.includes(key));
    },
    ref(f, value) {
      if (!whole(value) || value < 1) throw new Wrong(f, `Choose "${f.label}" from the list.`);
      return value;
    },
    person: (f, value) => CHECKS.ref(f, value),
    people(f, value) {
      if (!Array.isArray(value) || value.some((id) => !whole(id))) throw new Wrong(f, `Choose "${f.label}" from the list.`);
      return [...new Set(value)].sort((a, b) => a - b);
    },
    project(f, value) {
      if (typeof value !== "string" || !/^[\w-]{1,64}$/.test(value)) throw new Wrong(f, `Choose "${f.label}" from the list.`);
      return value;
    },
    date(f, value) {
      if (!S.validDate(value)) throw new Wrong(f, `"${f.label}" is not a date.`);
      return value;
    },
    moment(f, value) {
      if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new Wrong(f, `"${f.label}" is not a date and time.`);
      return new Date(value).toISOString();
    },
    number(f, value) {
      const { min = 0, max = 1e9 } = f;
      if (!whole(value) || value < min || value > max) throw new Wrong(f, `"${f.label}" has to be a whole number from ${min.toLocaleString("en")} to ${max.toLocaleString("en")}.`);
      return value;
    },
    percent(f, value) {
      if (typeof value !== "number" || !(value >= 0 && value <= 100)) throw new Wrong(f, `"${f.label}" has to be from 0 to 100.`);
      return Math.round(value * 100) / 100;
    },
    money(f, value) {
      if (!whole(value) || Math.abs(value) > 1e14 || (value < 0 && !f.negative)) throw new Wrong(f, `"${f.label}" is not an amount, like 25,000.`);
      return value;
    },
    flag: (f, value) => value === true,
    lines(f, value) {
      if (!Array.isArray(value) || value.length > 200) throw new Wrong(f, `"${f.label}" is not a list.`);
      return value.map((v) => CHECKS.text({ max: 300, ...f }, v)).filter(Boolean);
    },
    /* Something with a shape of its own; the field brings the function that checks it. */
    custom(f, value) {
      try {
        return f.clean(value);
      } catch (error) {
        throw new Wrong(f, error.message);
      }
    },
  };
  const NOTHING = { text: "", long: "", email: "", phone: "", link: "", many: [], people: [], lines: [], flag: false };
  const startOf = (f) => structured(f.start ?? NOTHING[f.type] ?? null);
  const structured = (value) => (value && typeof value === "object" ? JSON.parse(JSON.stringify(value)) : value);
  function clean(f, value) {
    if (isEmpty(value)) {
      if (f.required) throw new Wrong(f, `Fill in "${f.label}".`);
      return startOf(f.type === "choice" ? f : { ...f, start: undefined });
    }
    return CHECKS[f.type](f, value);
  }
  const newRow = (kind) => Object.fromEntries(Object.entries(KINDS[kind].fields).map(([name, f]) => [name, startOf(f)]));

  /* ---- Who may do what with a record. The database has the same rules, in migrations/. ---- */
  const level = (me, area) => me.rights?.[area] ?? 0;
  const isOwn = (me, kind, row) => Boolean(kind.own && row && row[kind.own] === me.id);
  /* Whether there is anything for them in the list at all */
  const canOpen = (me, key) => level(me, KINDS[key].area) >= 1 || Boolean(KINDS[key].own);
  const canAdd = (me, key) => !KINDS[key].only && (level(me, KINDS[key].area) >= 2 || Boolean(KINDS[key].own));
  function canChange(me, key, row) {
    const kind = KINDS[key];
    if (kind.only || kind.sealed?.includes(row.status)) return false;
    return level(me, kind.area) >= 2 || isOwn(me, kind, row);
  }
  const canRemove = (me, key, row) => KINDS[key].remove !== false && canChange(me, key, row) && (!KINDS[key].removeWhile || KINDS[key].removeWhile.includes(row.status));
  function canAct(me, key, row, name) {
    const kind = KINDS[key];
    const action = kind.actions?.[name];
    if (!action || (action.from && !action.from.includes(row.status))) return false;
    if (action.when && !action.when(row)) return false;
    const needed = action.level ?? 2;
    return level(me, kind.area) >= needed || (needed < 3 && isOwn(me, kind, row)) || Boolean(action.who?.some((name) => row[name] === me.id));
  }
  const actionsFor = (me, key, row) => Object.keys(KINDS[key].actions ?? {}).filter((name) => canAct(me, key, row, name));
  /* The statuses in which a record waits for someone who can approve */
  const waitsIn = (key) => [...new Set(Object.values(KINDS[key].actions ?? {}).filter((a) => a.level === 3 && a.step).flatMap((a) => a.from))];

  const label = S.label;
  const api = {
    AREAS, LEVELS, KINDS, Wrong, clean, newRow, isEmpty, peso, parseMoney, level, isOwn, canOpen, canAdd, canChange, canRemove, canAct, actionsFor, waitsIn, label,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Kinds = api;
})(this);

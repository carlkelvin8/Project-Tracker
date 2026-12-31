/* What the company keeps records of, and who may do what with them. The server checks everything that comes in against
   this, and the page draws its lists, pages and forms from it. The kinds themselves are in kinds/, a file for each area.
   No DOM in here or there, so Node can use them too.

   A kind has:
     area      whose rights count for it. `own` names the field with the person who can always see and change theirs, and `also`
               fields with others who can change it
     open      true when anyone may open its list, and `sees` says which ones they see
     sees      (me, row) => whether someone with a right to its area sees this one, when that is not all of them
     home      the area of the menu in which its pages are, when that is another one
     calendar  what puts it on the company's calendar: { on, until, name of the group, tone, what: a field that says
               what kind it is, who: whose it is, hide: states, off: only when asked }
     fields    what it holds; `title` names the field that stands for the whole record
     facts     the fields in the title block of the form; `tabs` has the rest, [name, fields] each
     columns   what its list shows; `filters`, `sort`, and `search` go with that
     actions   steps from one status to the next. A field with `flow` changes only through these
     sealed    statuses in which it cannot be changed any more
     waits     statuses in which it waits for someone who can approve
     approvers how many different people have to approve it, when more than one
     takes     kinds that go with it when it is deleted, and come back with it
     parentStates  the states of what it belongs to in which one can be added on that page
     needs     the level it takes to add or change one, when that is not 2
     personal  only whoever `own` names can change it, whatever others may do in its area
     led       the field with its department. Whoever leads that one sees it and can approve it
     picked    a page of its own adds and changes these, not the usual form
     queue     what waits for approval has a page of its own, so it is not on the first page, and nobody is told of each
     stays     its records stay as they are when a backup is restored
     final     statuses that mean it is over
     files     false when files do not belong to it
     most      how many of them show on the page of what they belong to, when that is not 100
     parts     other kinds that belong to it, as [kind, field that points here, sort, name]. With `tabbed`, each has a tab on its page
   A field with `when` matters only when that says so, with `hide` it shows only in the form, and with `secret` nobody sees what is typed.
   A longer text can have `inserts`: words to put in, as [word, what it is]. A choice with `pills` shows all it has at once.
   A choice with `locked` options reaches those, and leaves them, only through steps; the others can be chosen freely.
   A field with `tell` lets the person in it know, as something that is theirs now, or as what `tell` says, like "invited". Fields in
   `told` have more people who hear of steps. `remind` has how many days before its date to do so, like [7, 0]. */
(function (root) {
  "use strict";
  const S = typeof require === "function" ? require("./store.js") : root.Store;

  /* ---- Rights: areas, and the levels a position can have in each ---- */
  const AREAS = [
    ["dashboard", "Dashboard", "The company's numbers on one page. Each part shows only to those who may see its area"],
    ["assistant", "Assistant", "Ask for a summary, what to do next, or a draft. It reads only what the person asking may see. Approve: choose the AI"],
    ["company", "Company", "Announcements, meetings, the calendar, departments and responsibilities"],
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

  const KINDS = {};
  /* What admins and the approvers of an area can set for everyone: a field each, with `area`, `start` and `about` */
  const SETTINGS = {};
  /* Each file in kinds/ hands over what its area keeps. */
  function add(kinds, settings = {}) {
    for (const [key, kind] of Object.entries(kinds)) {
      KINDS[key] = Object.assign(kind, { key });
      for (const [name, f] of Object.entries(kind.fields)) f.name = name;
    }
    for (const [key, f] of Object.entries(settings)) SETTINGS[key] = Object.assign(f, { name: key });
  }
  /* The steps of what someone else has to approve: into `to`, or back to where it was. `from` has the states in which one can ask. */
  const approval = (to, from, { approve = "Approve", done } = {}) => ({
    ask: { label: "Ask for approval", from, to: "waiting", main: true, note: "What the approver should know" },
    approve: { label: approve, from: ["waiting"], to, level: 3, step: "Approved", done, another: true, main: true },
    back: { label: "Send back", from: ["waiting"], to: from.at(-1), level: 3, step: "Sent back", words: "What should change" },
    change: { label: "Change it", from: [to], to: from.at(-1), reopens: true, confirm: "It needs approval again after this." },
  });

  /* The company's days begin and end in the Philippines, wherever the server or a browser is. */
  const ZONE = "Asia/Manila";
  const dayOf = (moment) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(moment));
  const today = () => dayOf(Date.now());
  /* A moment in words, for what the server writes */
  const inWords = (moment) => new Date(moment).toLocaleString("en-US", { timeZone: ZONE, dateStyle: "medium", timeStyle: "short" });
  /* A moment as a form shows it, like 2027-01-04T09:00, on the clock there; and back */
  const clockOf = (moment) => new Date(moment).toLocaleString("sv-SE", { timeZone: ZONE }).slice(0, 16).replace(" ", "T");
  function momentAt(clock) {
    const guess = new Date(`${clock}Z`);
    return new Date(2 * guess - new Date(`${clockOf(guess)}Z`)).toISOString();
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
      return startOf(["choice", "custom"].includes(f.type) ? f : { ...f, start: undefined });
    }
    return CHECKS[f.type](f, value);
  }
  /* Every column that has the id of a project, or of a record of that kind */
  const pointers = (to) => Object.values(KINDS).flatMap((k) => Object.values(k.fields).filter((f) => (to === "project" ? f.type === "project" : f.type === "ref" && f.to === to))
    .map((f) => ({ kind: k.key, column: f.name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) })));
  const newRow = (kind) => Object.fromEntries(Object.entries(KINDS[kind].fields).map(([name, f]) => [name, startOf(f)]));

  /* ---- Who may do what with a record. The database has the same rules, in migrations/. ---- */
  const level = (me, area) => me.rights?.[area] ?? 0;
  const isOwn = (me, kind, row) => Boolean(kind.own && row && row[kind.own] === me.id);
  const leads = (me, kind, row) => Boolean(kind.led && row && me.leads?.includes(row[kind.led]));
  const helps = (me, kind, row) => isOwn(me, kind, row) || Boolean(kind.also?.some((name) => row?.[name] === me.id));
  /* Whether there is anything for them in the list at all */
  const canOpen = (me, key) => level(me, KINDS[key].area) >= 1 || Boolean(KINDS[key].own || KINDS[key].open);
  const canSee = (me, key, row) => (level(me, KINDS[key].area) >= 1 || KINDS[key].open || isOwn(me, KINDS[key], row) || leads(me, KINDS[key], row)) && (KINDS[key].sees?.(me, row) ?? true);
  const needs = (kind) => kind.needs ?? 2;
  const canAdd = (me, key) => !KINDS[key].only && !KINDS[key].picked && (level(me, KINDS[key].area) >= needs(KINDS[key]) || Boolean(KINDS[key].own));
  function canChange(me, key, row) {
    const kind = KINDS[key];
    if (kind.only || kind.sealed?.includes(row.status)) return false;
    return (!kind.personal && level(me, kind.area) >= needs(kind)) || helps(me, kind, row);
  }
  const canRemove = (me, key, row) => KINDS[key].remove !== false && canChange(me, key, row) && (level(me, KINDS[key].area) >= needs(KINDS[key]) || isOwn(me, KINDS[key], row)) && (!KINDS[key].removeWhile || KINDS[key].removeWhile.includes(row.status));
  function canAct(me, key, row, name) {
    const kind = KINDS[key];
    const action = kind.actions?.[name];
    if (!action || (action.from && !action.from.includes(row.status))) return false;
    if (action.when && !action.when(row)) return false;
    const needed = action.level ?? needs(kind);
    if (needed < 3 && kind.personal) return helps(me, kind, row);
    return level(me, kind.area) >= needed || (needed < 3 ? helps(me, kind, row) : leads(me, kind, row)) || Boolean(action.who?.some((name) => row[name] === me.id));
  }
  const actionsFor = (me, key, row) => Object.keys(KINDS[key].actions ?? {}).filter((name) => canAct(me, key, row, name));
  /* The statuses in which a record waits for someone who can approve */
  const waitsIn = (key) => KINDS[key].waits ?? [];

  /* Admins, and whoever can approve in the area it is about */
  const canSet = (me, key) => me.role === "admin" || level(me, SETTINGS[key].area) >= 3;

  const api = {
    AREAS, LEVELS, KINDS, SETTINGS, ZONE, add, approval, fields: { text, long, person, people, project, date, moment, money, number, percent, flag, link, email, phone, lines, choice, many, ref },
    Wrong, clean, newRow, pointers, isEmpty, peso, parseMoney, dayOf, today, inWords, clockOf, momentAt, level, isOwn, canOpen, canSee, canAdd, canChange, canRemove, canAct, actionsFor, waitsIn, canSet, label: S.label,
  };
  if (typeof module === "object" && module.exports) {
    module.exports = api;
    require("./kinds/company.js");
    require("./kinds/office.js");
    require("./kinds/reports.js");
    require("./kinds/goals.js");
    require("./kinds/readiness.js");
    require("./kinds/products.js");
    require("./kinds/delivery.js");
    require("./kinds/quality.js");
    require("./kinds/support.js");
    require("./kinds/finance.js");
    require("./kinds/pay.js");
    require("./kinds/sales.js");
    require("./kinds/marketing.js");
    require("./kinds/email.js");
    require("./kinds/assistant.js");
  } else root.Kinds = api;
})(this);

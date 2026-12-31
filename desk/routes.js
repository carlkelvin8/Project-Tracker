/* What the page asks about the company's records, under /api/. server.js hands over what is not about the tracker itself. */
"use strict";
const S = require("../public/store.js");
const K = require("../public/kinds.js");
const { Refused } = require("../refused.js");

/* Gives the answer, or undefined when there is nothing at this address. */
async function answer({ db, route, url, input, allowed, sending, asking }) {
  /* Everything runs as the person who asks. The answer says which version of the records it is from. */
  const as = (kind, work) => db[kind](async (t) => {
    const user = await allowed(t);
    await t.become(user);
    const data = await work(t, user);
    return { ...data, work: t.work() };
  });
  const read = (work) => as("read", work);
  const write = async (work) => {
    const data = await input();
    return as("write", (t, user) => work(t, user, data));
  };
  /* An admin changes something the records' role cannot, like rights. */
  const manage = async (work) => {
    const data = await input();
    return db.write(async (t) => {
      const user = await allowed(t);
      await work(t, user, data);
      return t.state(await t.userAgain(user));
    });
  };
  const asked = url.searchParams;
  const today = S.validDate(asked.get("today")) || K.today();

  const m = /^(\w+) \/api\/records\/(\w+)(?:\/(\d{1,9})(?:\/(\w+)(?:\/(\w+))?)?)?$/.exec(route);
  if (m) {
    const [, method, kind, number, what, name] = m;
    const id = number && Number(number);
    if (method === "GET" && !what) return read((t, user) => (id ? t.page(user, kind, id) : t.list(user, kind, asked)));
    if (method === "POST" && !id) return write((t, user, data) => t.save(user, kind, data));
    if (method === "PATCH" && id && !what) return write((t, user, data) => t.save(user, kind, data, id));
    if (method === "DELETE" && id && !what) return as("write", (t, user) => t.remove(user, kind, id));
    if (method === "POST" && what === "restore") return as("write", (t, user) => t.putBack(user, kind, id));
    if (method === "POST" && what === "remarks") return write((t, user, data) => t.addRemark(user, kind, id, data));
    if (method === "POST" && what === "do" && name) return write((t, user, data) => t.act(user, kind, id, name, data));
    return undefined;
  }
  const remark = /^DELETE \/api\/remarks\/(\d{1,9})$/.exec(route);
  if (remark) return as("write", (t, user) => t.removeRemark(user, Number(remark[1])));

  if (route === "GET /api/find") {
    const kinds = (asked.get("kinds") ?? "").split(",").filter(Boolean);
    return read(async (t, user) => ({ rows: await t.find(user, kinds.length ? kinds : Object.keys(K.KINDS), asked.get("q"), asked.has("most")) }));
  }
  const list = /^GET \/api\/export\/(\w+)$/.exec(route);
  if (list) return as("note", (t, user) => t.exported(user, list[1], asked)); /* The log keeps who took it. */
  if (route === "GET /api/waiting") return read(async (t, user) => ({ rows: await t.waiting(user) }));
  if (route === "GET /api/log") return read((t, user) => t.log(user, asked));
  const more = /^(GET|POST) \/api\/more\/([\w-]+)$/.exec(route);
  if (more) {
    const from = (own) => {
      if (!Object.hasOwn(own, more[2])) throw new Refused(404, "There is nothing here.");
      return own[more[2]];
    };
    return more[1] === "GET" ? read((t, user) => from(t.reads)(user, asked)) : write((t, user, data) => from(t.writes)(user, data));
  }
  if (route === "GET /api/assistant") return read((t, user) => t.assistantPage(user, asking.ready));
  if (route === "POST /api/assistant") return asking.ask(allowed, await input());
  if (route === "GET /api/assistant/models") return asking.models(allowed);
  if (route === "POST /api/assistant/model") return asking.choose(allowed, await input());
  const answered = /^(DELETE|POST) \/api\/assistant\/(\d{1,9})(\/draft)?$/.exec(route);
  if (answered?.[1] === "DELETE" && !answered[3]) return as("write", (t, user) => t.assistantDelete(user, Number(answered[2])));
  if (answered?.[1] === "POST" && answered[3]) return as("write", (t, user) => t.assistantDraft(user, Number(answered[2])));
  const mailbox = /^POST \/api\/mailboxes\/(\d{1,9})\/try$/.exec(route);
  if (mailbox) return sending.tryOut(allowed, Number(mailbox[1]));
  if (route === "GET /api/settings") return read((t, user) => t.settings(user));
  if (route === "POST /api/settings") return write((t, user, data) => t.saveSetting(user, data));
  if (route === "GET /api/organization") return read((t) => t.organization());
  if (route === "GET /api/accountability") return read((t, user) => (asked.has("person") ? t.answersFor(user, asked.get("person")) : t.accountability(user, today)));
  const positions = /^POST \/api\/people\/(\d{1,9})\/positions$/.exec(route);
  if (positions) return manage((t, user, data) => t.setPositions(user, Number(positions[1]), data));
  if (route === "POST /api/rights") return manage((t, user, data) => t.setRight(user, data));
  if (route === "POST /api/positions") return manage((t, user, data) => t.savePosition(user, data));
  const position = /^DELETE \/api\/positions\/([\w-]{1,80})$/.exec(route);
  if (position) return manage((t, user) => t.removePosition(user, position[1]));
  return undefined;
}

module.exports = { answer };

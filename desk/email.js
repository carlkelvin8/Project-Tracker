/* Email: what a campaign needs before it can go out, who can be in one, what goes out next, and what came back. All of it is
   inside transactions; talking to mail servers is in sending.js. */
"use strict";
const crypto = require("node:crypto");
const K = require("../public/kinds.js");
const L = require("../public/letters.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess, need } = require("./records.js");
const { seal, unseal, usable } = require("../mail.js");

const HOURS = [8, 17]; /* Campaigns go out on working days between these, Philippine time. */
const PACE = { emails: 5, minutes: 4 }; /* From one mailbox, so that a mail server does not take it for an attack */
const MOST = 300; /* People in one campaign */
const FILES = 10 * 1024 * 1024; /* Everything that goes along with one email */

module.exports = (t) => {
  const { all, get, run, config } = t;
  const bump = "version = version + 1, updated_at = now()";
  const today = `(now() at time zone '${K.ZONE}')::date`;
  const company = async () => ({ name: await t.setting("companyName"), address: await t.setting("companyAddress"), site: await t.setting("companySite") });
  const stopLink = (token) => (config.site ? `${config.site}/api/stop/${token}` : "");
  const nameOf = async (table, id) => (id ? (await get(`select name from ${table} where id = ?`, id))?.name : undefined) ?? "";
  const mailboxOf = (id) => (id ? get("select id, name, address, host, port, login, role, phone, status, daily from mailboxes where id = ? and deleted_at is null", id) : undefined);
  const bound = (box) => `${box.host}:${box.port}:${box.login || box.address}`;
  const stepsOf = (mailing) => [mailing.body, mailing.second, mailing.third].filter(Boolean);

  /* ---- What all emails of a campaign have in common, and what differs from person to person ---- */
  async function contextOf(mailing) {
    const box = await mailboxOf(mailing.mailboxId);
    const own = await company();
    return { box, own, product: await nameOf("products", mailing.productId), sign: L.signature(await t.setting("signature"), { mailbox: box ?? {}, company: own }), texts: [mailing.subject, ...stepsOf(mailing)], rest: await t.setting("restDays") };
  }
  const PERSON = `json_build_object('name', c.name, 'callName', c.call_name, 'role', c.role, 'email', c.email, 'noEmail', c.no_email, 'origin', c.origin) as contact,
    json_build_object('id', o.id, 'name', o.name, 'city', o.city, 'country', o.country, 'status', o.status, 'origin', o.origin, 'market', (select k.name from markets k where k.id = o.market_id)) as company,
    exists (select 1 from suppressions s where lower(s.address) = lower(c.email) and s.status = 'active' and s.deleted_at is null) as stopped`;
  const LATELY = `exists (select 1 from recipients x join mailings y on y.id = x.mailing_id where x.contact_id = c.id and x.mailing_id <> ? and x.deleted_at is null and y.deleted_at is null and x.last_at > now() - make_interval(days => ?::integer)) as lately`;
  const factsFor = (person, context) => L.factsOf({ contact: person.contact ?? {}, company: person.company ?? {}, product: context.product, mailbox: context.box, line: person.line, peso: K.peso });
  const troubleOf = (person, context) => L.trouble({ ...person, contact: person.contact ?? {}, company: person.company ?? {} }, context.texts, factsFor(person, context));
  async function peopleOf(mailing, context) {
    const rows = await all(`select r.id, r.status, r.line, r.sent, r.contact_id as "contactId", ${PERSON}, ${LATELY} from recipients r left join contacts c on c.id = r.contact_id and c.deleted_at is null left join companies o on o.id = c.company_id
      where r.mailing_id = ? and r.deleted_at is null order by lower(r.name), r.id limit ${MOST}`, mailing.id, context.rest, mailing.id);
    return rows.map((r) => ({ ...r, trouble: ["waiting", "writing"].includes(r.status) ? troubleOf({ ...r, lately: r.sent ? false : r.lately }, context) : "" }));
  }
  /* The approved file for each thing to attach: the newest one in use, about the same product. And what was added to one email. */
  async function filesFor(attach, productId, messageId) {
    if (messageId) return [...(await filesFor(attach, productId)), ...(await all("select 'own' as kind, f.name as title, f.id, f.name, f.size from files f where f.kind = 'messages' and f.record_id = ? order by f.id", messageId))];
    if (!attach.length) return [];
    return all(`select distinct on (b.kind) b.kind, b.title, f.id, f.name, f.size from brochures b join files f on f.kind = 'brochures' and f.record_id = b.id
      where b.status = 'current' and b.deleted_at is null and b.kind = any (string_to_array(?, ',')) and (b.kind = 'profile' or b.product_id is not distinct from ?::integer) order by b.kind, b.id desc, f.id`, attach.join(","), productId ?? null);
  }
  const checkFiles = (attach, files) => [
    ...(attach.length ? [["An approved file for all that is attached, under Attachments", attach.every((kind) => files.some((f) => f.kind === kind))]] : []),
    ...(files.length ? [["Files of at most 10 MB together", files.reduce((sum, f) => sum + f.size, 0) <= FILES]] : []),
  ];
  const checkSender = ({ box, own }) => [["A mailbox that was tried and works", box?.status === "ready"], ["The name and postal address of the company, under Settings", Boolean(own.name && own.address)]];
  const siteKnown = ["The address of this tracker is known, for the link to stop (SITE_URL)", Boolean(config.site)];

  /* What has to be there before a campaign can go out */
  async function toSend(row, context, people) {
    const first = people.filter((p) => p.status === "waiting" || p.status === "writing");
    const bad = first.filter((p) => p.trouble).length;
    return [
      ...checkSender(context), siteKnown, ["Someone who looks for answers", Boolean(row.ownerId)], ["The day and time it starts", Boolean(row.startAt)],
      ["A subject and the text of the first email", Boolean(row.subject && row.body)], ["A subject that does not pretend to be an answer", L.honest(row.subject)],
      ["Something about them in the first email, like {name} or {business}", L.wordsIn(row.subject, row.body).some((word) => L.PERSONAL.includes(word))],
      ["Someone to write to", first.length > 0], [`Nobody in it who cannot get it${bad ? ` (${bad} now)` : ""}`, !bad], ...checkFiles(row.attach, await filesFor(row.attach, row.productId)),
    ];
  }
  const checkCampaign = async (row) => {
    const context = await contextOf(row);
    need("It cannot go out yet.", await toSend(row, context, await peopleOf(row, context)));
  };
  /* The same for an email to one person */
  async function toSendOne(row) {
    const own = await company();
    const left = L.wordsIn(row.subject, row.body);
    const person = await get(`select ${PERSON} from contacts c left join companies o on o.id = c.company_id where c.id = ? and c.deleted_at is null`, row.contactId);
    const product = row.dealId && (await get('select product_id as id from deals where id = ?', row.dealId))?.id;
    return [
      ...checkSender({ box: await mailboxOf(row.mailboxId), own }), ...(row.cold ? [siteKnown] : []), ["An address to send it to", Boolean(row.toAddress)],
      ["They did not ask for no emails", Boolean(person && !person.contact.noEmail && !person.stopped)], [`Every word in braces is filled in${left.length ? `: ${left.map((w) => `{${w}}`).join(", ")}` : ""}`, !left.length],
      ["A subject that does not pretend to be an answer", !row.cold || L.honest(row.subject)], ...checkFiles(row.attach, await filesFor(row.attach, product, row.id)),
    ];
  }
  function checkWords(...texts) {
    const [word] = L.unknown(...texts);
    if (word !== undefined) throw new Refused(400, `There is no word {${word}}. Use ${Object.keys(L.WORDS).map((w) => `{${w}}`).join(", ")}.`, { field: "body" });
  }

  /* ---- What came back ---- */
  const suppress = (address, why, about) => run(`insert into suppressions (address, why, about, created_by) values (?, ?, ?, me()) on conflict (lower(address)) where status = 'active' and deleted_at is null do nothing`, address, why, String(about ?? "").slice(0, 2000));
  const openDeal = (companyId) => get(`select id from deals where company_id = ? and deleted_at is null and status = any (string_to_array('${K.OPEN_STAGES.join(",")}', ',')) order by id desc limit 1`, companyId);
  const logged = (user, row) => t.put(user, "activities", { ...K.newRow("activities"), ...row });
  /* `message` is the email that they answered. Gives the states that it and the person in the campaign get. */
  async function answered(user, message, { answer, said, followOn }) {
    const contact = await get('select name, company_id as "companyId" from contacts where id = ?', message.contactId);
    const mailing = message.mailingId ? await get('select title, campaign_id as "campaignId", product_id as "productId", owner_id as "ownerId" from mailings where id = ?', message.mailingId) : undefined;
    let { dealId } = message;
    if (answer === "yes" && !dealId && contact?.companyId) {
      dealId = (await openDeal(contact.companyId))?.id ?? (await t.put(user, "deals", { ...K.newRow("deals"), title: (await nameOf("products", mailing?.productId)) || mailing?.title || message.subject, companyId: contact.companyId, contactId: message.contactId,
        productId: mailing?.productId ?? null, campaignId: mailing?.campaignId ?? null, source: "email", status: "qualified", ownerId: mailing?.ownerId ?? user.id, nextOn: S.addDays(K.today(), 1), nextStep: "Answer their email" }));
    }
    if (["yes", "later", "no", "stop"].includes(answer)) {
      await logged(user, { what: `Answer: ${message.subject.replace(/^Re: /, "")}`.slice(0, 200), kind: "email", at: new Date().toISOString(), inbound: true, result: { yes: "good", later: "later" }[answer] ?? "no", said, companyId: contact?.companyId ?? null, contactId: message.contactId, dealId: dealId ?? null, ownerId: user.id });
    }
    if (answer === "stop") await suppress(message.toAddress, "asked", said);
    if (answer === "bounced") await suppress(message.toAddress, "bounced", said);
    if (dealId && followOn) await run(`update deals set next_on = ?::date, ${bump} where id = ?`, followOn, dealId);
    return { message: { bounced: "failed", away: "sent" }[answer] ?? "answered", person: { stop: "stopped", bounced: "failed", away: "writing" }[answer] ?? "answered" };
  }
  const LETTER = 'id, version, subject, contact_id as "contactId", deal_id as "dealId", mailing_id as "mailingId", recipient_id as "recipientId", to_address as "toAddress"';
  /* When nobody is left to write to, the campaign is over. */
  async function finish(mailingId) {
    if (!mailingId) return;
    const [row] = await all(`update mailings m set status = 'done', ${bump} where id = ? and status = 'running' and not exists (select 1 from recipients r where r.mailing_id = m.id and r.deleted_at is null and r.status in ('waiting', 'writing')) returning id, title, owner_id as owner`, mailingId);
    if (row) await t.tell([row.owner], "decided", "mailings", row.id, row.title, "Finished: everyone was written to");
  }

  const kinds = {
    mailboxes: {
      columns: ['mailbox_has_key(t.id) as "hasKey"', `(select count(*)::integer from messages x where x.mailbox_id = t.id and (x.sent_at at time zone '${K.ZONE}')::date = ${today}) as "sentToday"`],
      page: () => ({ sealing: usable(config.secret) }),
      before: async (row, { old }) => {
        row.host = row.host.toLowerCase();
        if (!/^(?=.{4,200}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(row.host) || /(^|\.)(localhost|local|internal)$/.test(row.host)) throw new Refused(400, `"${row.host}" is not the name of a mail server. It looks like smtp.example.com.`, { field: "host" });
        if (!old || ["host", "port", "login", "address"].some((name) => row[name] !== old[name])) Object.assign(row, { status: "new", testedAt: null, problem: "" });
      },
    },
    templates: { before: (row) => checkWords(row.subject, row.body) },
    brochures: {
      steps: { use: async (row) => need("It cannot be used yet.", [["Its file", Boolean(await get("select 1 as here from files where kind = 'brochures' and record_id = ? limit 1", row.id))], ["The product that it is about", !["overview", "prices"].includes(row.kind) || Boolean(row.productId)]]) },
      afterStep: { use: (row) => run(`update brochures set status = 'old', ${bump} where kind = ? and product_id is not distinct from ?::integer and status = 'current' and id <> ? and kind <> 'other' and deleted_at is null`, row.kind, row.productId, row.id) },
    },
    suppressions: {
      before: async (row) => {
        row.address = row.address.toLowerCase();
        if (await get("select 1 as here from suppressions where lower(address) = ? and status = 'active' and deleted_at is null", row.address)) throw new Refused(409, "This address is on the list already.", { field: "address" });
      },
    },
    mailings: {
      columns: ['(select count(*)::integer from recipients r where r.mailing_id = t.id and r.deleted_at is null) as people', '(select count(*)::integer from messages x where x.mailing_id = t.id and x.sent_at is not null and x.deleted_at is null) as "sentAll"',
        "(select count(*)::integer from recipients r where r.mailing_id = t.id and r.deleted_at is null and r.answer in ('yes', 'later', 'no', 'stop')) as answers"],
      page: async (row) => {
        const context = await contextOf(row);
        const people = await peopleOf(row, context);
        const { box, own, product, sign } = context;
        const count = await get(`select count(*) filter (where answer = 'yes')::integer as interested, count(*) filter (where status = 'stopped')::integer as stopped, count(*) filter (where status = 'failed')::integer as failed,
          count(*) filter (where status = 'writing' and sent between 1 and ? and next_at < (${today} + 1)::timestamp at time zone '${K.ZONE}')::integer as due from recipients where mailing_id = ? and deleted_at is null`, stepsOf(row).length - 1, row.id);
        return {
          letter: { mailbox: box, company: own, product, sign, stop: stopLink("…"), files: await filesFor(row.attach, row.productId), hours: HOURS }, people, count,
          ...(["draft", "waiting"].includes(row.status) ? { gate: { name: "Before it can go out", checks: await toSend(row, context, people) } } : {}),
        };
      },
      before: async (row) => {
        checkWords(row.subject, row.body, row.second, row.third);
        if (row.third && !row.second) throw new Refused(400, "Write the second email before the third.", { field: "second" });
        const days = Math.max(3, await t.setting("followUp"));
        row.secondAfter = row.second ? (row.secondAfter ?? days) : null;
        row.thirdAfter = row.third ? (row.thirdAfter ?? days) : null;
      },
      steps: { ask: checkCampaign, approve: async (row) => { await checkCampaign(row); row.problem = ""; }, resume: (row) => Object.assign(row, { problem: "" }), check: (row) => Object.assign(row, { checkedOn: K.today() }) },
      /* When it was changed after some were written to: whoever is still in the middle goes on with the emails that there are now. */
      afterStep: { approve: (row) => run("update recipients set next_at = coalesce(next_at, now()) where mailing_id = ? and status in ('waiting', 'writing')", row.id) },
      /* What went out after the backup was made is not known any more, so nothing goes on by itself. */
      aroundRestore: async () => {
        const stopped = await all("select address, why, about, created_at from suppressions where status = 'active' and deleted_at is null");
        return async () => {
          await run("update mailings set status = 'paused', problem = 'A backup was restored. What went out after it was made is not known here any more, so look in the Sent folder of the mailbox before you go on.' where status = 'running'");
          await run("update messages set status = 'cancelled', problem = 'A backup was restored before this went out.' where status in ('planned', 'sending')");
          await t.insertAll("suppressions", stopped, "on conflict do nothing");
          await run("update contacts c set no_email = true from suppressions s where lower(c.email) = lower(s.address) and s.status = 'active' and s.deleted_at is null and s.why <> 'bounced'");
          await run("delete from mailbox_keys where mailbox_id not in (select id from mailboxes)");
        };
      },
    },
    recipients: {
      /* The words for one person are part of what is approved. */
      before: async (row, { old }) => {
        if (!old || row.line === old.line) return;
        const { status } = await get("select status from mailings where id = ?", row.mailingId);
        if (status !== "draft") throw new Refused(409, "These words were approved with the campaign. Choose Change it on the campaign first.", { field: "line" });
      },
      page: async (row) => ({ last: await get(`select ${LETTER} from messages where recipient_id = ? order by n desc limit 1`, row.id) }),
      steps: {
        answer: async (row, { user, asked }) => {
          const message = await get(`select ${LETTER} from messages where recipient_id = ? and status in ('sent', 'answered') order by n desc limit 1`, row.id);
          if (!message) throw new Refused(409, "Nothing was sent to them yet.");
          const now = await t.asServer(async () => {
            const states = await answered(user, message, asked);
            await run(`update messages set status = ?, answer = ?, answered_at = now(), ${bump} where id = ?`, states.message, asked.answer, message.id);
            return states;
          });
          Object.assign(row, { status: now.person, answer: asked.answer, nextAt: now.person === "writing" ? row.nextAt : null });
        },
      },
      afterStep: { answer: (row) => finish(row.mailingId) },
    },
    messages: {
      page: async (row) => {
        const box = await mailboxOf(row.mailboxId);
        const own = await company();
        const product = row.dealId && (await get("select product_id as id from deals where id = ?", row.dealId))?.id;
        const mailing = row.mailingId && (await get('select product_id as id from mailings where id = ?', row.mailingId))?.id;
        return {
          letter: { mailbox: box, company: own, sign: L.signature(await t.setting("signature"), { mailbox: box ?? {}, company: own }), stop: row.cold ? stopLink("…") : "", files: await filesFor(row.attach, mailing || product, row.id) },
          ...(["draft", "waiting"].includes(row.status) && !row.mailingId ? { gate: { name: "Before it can go out", checks: await toSendOne(row) } } : {}),
        };
      },
      before: async (row, { user, old }) => {
        const contact = await get('select name, call_name as "callName", email, company_id as "companyId" from contacts where id = ?', row.contactId);
        if (!contact.email) throw new Refused(400, `${contact.name} has no email address yet. Add it to the contact first.`, { field: "contactId" });
        const deal = row.dealId && (await get('select company_id as "companyId" from deals where id = ?', row.dealId));
        if (deal && deal.companyId !== contact.companyId) throw new Refused(400, "That deal is with another business.", { field: "dealId" });
        if (row.kind === "proposal" && !row.dealId) throw new Refused(400, "Choose the deal that the proposal is for.", { field: "dealId" });
        row.mailboxId ??= (await get("select id from mailboxes where deleted_at is null and status <> 'paused' order by (owner_id is not distinct from ?::integer) desc, id limit 1", user.id))?.id ?? null;
        /* Whoever wrote to us before knows us. The others are told how to stop. */
        const knows = await get("select 1 as here from activities where contact_id = ? and inbound and deleted_at is null limit 1", row.contactId);
        Object.assign(row, { toName: contact.callName || contact.name, toAddress: contact.email, cold: !knows, needsOk: row.kind === "proposal" && (await t.setting("proposalOk")), ownerId: row.ownerId ?? old?.ownerId ?? user.id });
      },
      steps: {
        send: async (row) => need("It cannot go out yet.", await toSendOne(row)), ask: async (row) => need("It cannot go out yet.", await toSendOne(row)), approve: async (row) => need("It cannot go out yet.", await toSendOne(row)),
        again: (row) => Object.assign(row, { problem: "", tries: 0, token: "", answer: "", answeredAt: null }),
        answer: async (row, { user, asked }) => {
          const now = await t.asServer(async () => {
            const states = await answered(user, row, asked);
            if (row.recipientId) await run(`update recipients set status = ?, answer = ?, next_at = case when ? = 'writing' then next_at end, ${bump} where id = ? and status not in ('answered')`, states.person, asked.answer, states.person, row.recipientId);
            return states;
          });
          Object.assign(row, { status: now.message, answer: asked.answer, answeredAt: new Date().toISOString(), followOn: asked.followOn ?? (now.message === "sent" ? row.followOn : null) });
        },
      },
      afterStep: { answer: (row) => finish(row.mailingId) },
    },
  };

  /* ---- What goes out next. This runs as the server. The database still refuses what is not approved, and whoever asked for none. ---- */
  const isWorking = () => {
    const at = K.clockOf(config.clock?.() ?? Date.now());
    const day = new Date(`${at.slice(0, 10)}T00:00:00Z`).getUTCDay();
    const hour = Number(at.slice(11, 13));
    return day > 0 && day < 6 && hour >= HOURS[0] && hour < HOURS[1];
  };
  const room = `(select count(*) from messages s where s.mailbox_id = b.id and (s.status = 'sending' or (s.sent_at at time zone '${K.ZONE}')::date = ${today})) < b.daily
    and (select count(*) from messages s where s.mailbox_id = b.id and s.mailing_id is not null and (s.status = 'sending' or s.sent_at > now() - interval '${PACE.minutes} minutes')) < ${PACE.emails}`;
  const PLANNED = () => `from messages x join mailboxes b on b.id = x.mailbox_id and b.status = 'ready' and b.deleted_at is null left join mailings m on m.id = x.mailing_id
    where x.status = 'planned' and x.deleted_at is null and coalesce(x.send_at, now()) <= now() and (x.mailing_id is null or (m.status = 'running' and ${isWorking()} and ${room}))`;
  const DUE = `from recipients r join mailings m on m.id = r.mailing_id and m.status = 'running' and m.deleted_at is null and m.start_at <= now() join mailboxes b on b.id = m.mailbox_id and b.status = 'ready' and b.deleted_at is null
    where r.status in ('waiting', 'writing') and r.deleted_at is null and coalesce(r.next_at, now()) <= now() and ${room}
    and (r.sent = 0 or m.checked_on = ${today} or r.sent >= 1 + (m.second <> '')::integer + (m.third <> '')::integer)`;
  const LOST = "status = 'sending' and updated_at < now() - interval '15 minutes'";
  const emailsDue = async () => Boolean(await get(`(select 1 as here ${PLANNED()} limit 1) union all (select 1 from messages where ${LOST} limit 1)${isWorking() ? ` union all (select 1 ${DUE} limit 1)` : ""} limit 1`));

  /* Takes one email and marks it as on its way, so that nobody else sends it too. Gives all that a mail server needs. */
  async function nextEmail() {
    /* When a server stopped halfway, nobody knows whether that one went out. So it does not go out a second time. */
    await run(`update messages set status = 'failed', problem = 'It is not known whether this went out. Look in the Sent folder of the mailbox before you send it again.', ${bump} where ${LOST}`);
    const planned = await get(`select x.id ${PLANNED()} order by coalesce(x.send_at, x.updated_at), x.id limit 1`);
    if (planned) {
      await run(`update messages set status = 'sending', token = case when token = '' then ? else token end, ${bump} where id = ?`, crypto.randomBytes(18).toString("base64url"), planned.id);
      return jobFor(planned.id);
    }
    if (!isWorking()) return undefined;
    const contexts = new Map();
    for (let i = 0; i < 50; i++) {
      const due = await get(`select r.id, r.mailing_id as "mailingId" ${DUE} order by r.sent desc, r.next_at nulls last, r.id limit 1`);
      if (!due) return undefined;
      const mailing = await get(`select id, title, subject, body, second, second_after as "secondAfter", third, third_after as "thirdAfter", attach, attach_to as "attachTo", mailbox_id as "mailboxId", product_id as "productId", owner_id as "ownerId" from mailings where id = ?`, due.mailingId);
      if (!contexts.has(mailing.id)) contexts.set(mailing.id, await contextOf(mailing));
      const id = await writeTo(due.id, mailing, contexts.get(mailing.id));
      if (id) return jobFor(id);
      await finish(mailing.id);
    }
    return undefined;
  }
  /* The next email of a campaign to one person, or nothing when they get no more */
  async function writeTo(id, mailing, context) {
    const person = await get(`select r.id, r.line, r.sent, r.contact_id as "contactId", ${PERSON}, ${LATELY} from recipients r left join contacts c on c.id = r.contact_id and c.deleted_at is null left join companies o on o.id = c.company_id where r.id = ?`, mailing.id, context.rest, id);
    const n = person.sent + 1;
    const steps = stepsOf(mailing);
    const over = (status, reason = "") => run(`update recipients set status = ?, reason = ?, next_at = null, ${bump} where id = ?`, status, reason, id).then(() => undefined);
    if (n > steps.length) return over("quiet");
    const trouble = troubleOf({ ...person, lately: n === 1 && person.lately }, context);
    if (trouble) return over("skipped", trouble);
    const facts = factsFor(person, context);
    const subject = L.fill(mailing.subject, facts);
    const days = [mailing.secondAfter, mailing.thirdAfter][n - 1] ?? Math.max(3, await t.setting("followUp"));
    const saved = await t.put({ id: mailing.ownerId }, "messages", { ...K.newRow("messages"), subject: (n > 1 ? `Re: ${subject}` : subject).slice(0, 200), body: L.fill(steps[n - 1], facts), kind: "campaign", n, status: "sending", mailboxId: mailing.mailboxId, contactId: person.contactId,
      dealId: person.company?.id ? (await openDeal(person.company.id))?.id ?? null : null, mailingId: mailing.id, recipientId: id, ownerId: mailing.ownerId, toName: person.contact.callName || person.contact.name, toAddress: person.contact.email,
      attach: mailing.attachTo === String(n) ? mailing.attach : [], token: crypto.randomBytes(18).toString("base64url"), cold: true });
    await run(`update recipients set status = 'writing', sent = ?, last_at = now(), next_at = now() + make_interval(days => ?::integer), ${bump} where id = ?`, n, days, id);
    return saved;
  }
  async function jobFor(id) {
    const row = await get(`select x.id, x.subject, x.body, x.to_name as name, x.to_address as address, x.token, x.cold, x.attach, x.mailbox_id as "mailboxId", coalesce(m.product_id, d.product_id) as "productId",
      (select f.token from messages f where f.recipient_id = x.recipient_id and f.n = 1 and f.id <> x.id) as first from messages x left join mailings m on m.id = x.mailing_id left join deals d on d.id = x.deal_id where x.id = ?`, id);
    const box = await mailboxOf(row.mailboxId);
    const own = await company();
    const stop = row.cold ? stopLink(row.token) : "";
    const parts = { body: row.body, sign: L.signature(await t.setting("signature"), { mailbox: box, company: own }), end: L.ending({ company: own, stop }), stop };
    return {
      id, box: { ...box, ...(await keyOf(box)) }, files: await filesFor(row.attach, row.productId, id),
      message: { id: row.token, to: { name: row.name, address: row.address }, subject: row.subject, text: L.whole(parts), html: L.html(parts), answersTo: row.first, stop },
    };
  }
  async function keyOf(box) {
    const { sealed } = (await get("select sealed from mailbox_keys where mailbox_id = ?", box.id)) ?? {};
    return { login: box.login || box.address, password: sealed && usable(config.secret) ? unseal(sealed, config.secret, bound(box)) : undefined };
  }
  /* After it went out, or did not */
  async function settleEmail(id, { problem = "", bounced, later, mailbox }) {
    const row = await get(`select ${LETTER}, kind, body, owner_id as "ownerId", mailbox_id as "mailboxId", tries, follow_on as "followOn" from messages where id = ? and status = 'sending'`, id);
    if (!row) return;
    const by = { id: row.ownerId };
    if (!problem) {
      await run(`update messages set status = 'sent', sent_at = now(), problem = '', ${bump} where id = ?`, id);
      const contact = await get('select company_id as "companyId" from contacts where id = ?', row.contactId);
      await logged(by, { what: row.subject.slice(0, 200), kind: row.kind === "proposal" ? "proposal" : "email", at: new Date().toISOString(), said: row.body, companyId: contact?.companyId ?? null, contactId: row.contactId, dealId: row.dealId, ownerId: row.ownerId });
      if (row.dealId) {
        const before = row.kind === "proposal" ? K.OPEN_STAGES.slice(0, K.OPEN_STAGES.indexOf("proposal")) : ["found", "qualified"];
        await run(`update deals set status = ?, ${bump} where id = ? and status = any (string_to_array(?, ','))`, row.kind === "proposal" ? "proposal" : "contacted", row.dealId, before.join(","));
        if (row.followOn) await run(`update deals set next_on = ?::date, ${bump} where id = ? and status = any (string_to_array('${K.OPEN_STAGES.join(",")}', ','))`, row.followOn, row.dealId);
      }
    } else if (bounced) {
      await run(`update messages set status = 'failed', problem = ?, answer = 'bounced', answered_at = now(), ${bump} where id = ?`, problem, id);
      await suppress(row.toAddress, "bounced", problem);
    } else if (mailbox || (later && row.tries < 2)) {
      /* Our side has to be put right, or their server is busy. It goes out later, by itself. */
      await run(`update messages set status = 'planned', send_at = now() + interval '30 minutes', tries = tries + ?, problem = ?, ${bump} where id = ?`, mailbox ? 0 : 1, problem, id);
    } else {
      await run(`update messages set status = 'failed', problem = ?, ${bump} where id = ?`, problem, id);
      if (row.recipientId) await run(`update recipients set status = 'failed', reason = ?, next_at = null, ${bump} where id = ?`, problem.slice(0, 300), row.recipientId);
      else await t.tell([row.ownerId], "decided", "messages", id, row.subject, `Not delivered: ${problem}`);
    }
    if (mailbox) {
      const [box] = await all(`update mailboxes set status = 'broken', problem = ?, ${bump} where id = ? and status = 'ready' returning id, name, owner_id as owner`, problem, row.mailboxId);
      if (box) await t.tell([box.owner, ...(await t.peopleWith("email", 3))], "decided", "mailboxes", box.id, box.name, problem);
    }
    await finish(row.mailingId);
    await t.touched();
  }

  /* Every working day: whoever looks for answers hears that follow-ups wait for that. */
  async function everyDay() {
    if (new Date(`${K.today()}T00:00:00Z`).getUTCDay() % 6 === 0) return;
    for (const row of await all(`select m.id, m.title, m.owner_id as owner, count(*)::integer as n from mailings m join recipients r on r.mailing_id = m.id and r.status = 'writing' and r.deleted_at is null and r.next_at < (${today} + 1)::timestamp at time zone '${K.ZONE}'
      where m.status = 'running' and m.deleted_at is null and r.sent < 1 + (m.second <> '')::integer + (m.third <> '')::integer group by m.id`)) {
      await t.tell([row.owner], "due", "mailings", row.id, row.title, `${row.n} ${row.n === 1 ? "follow-up waits" : "follow-ups wait"} until you looked for answers`);
    }
  }

  /* ---- From the link in an email. Nobody is signed in here, and the token is all there is. ---- */
  async function stopEmails(token) {
    const found = await get("select id, to_address as address, recipient_id as recipient from messages where token = ? and token <> ''", token);
    if (!found) return undefined;
    await suppress(found.address, "link", "");
    await run(`update messages set status = 'answered', answer = 'stop', answered_at = now(), ${bump} where id = ? and status = 'sent'`, found.id);
    if (found.recipient) await run(`update recipients set answer = 'stop', ${bump} where id = ? and answer = ''`, found.recipient);
    await t.touched();
    const [name, domain] = found.address.split("@");
    return `${name.slice(0, 1)}${"•".repeat(Math.max(2, Math.min(6, name.length - 1)))}@${domain}`;
  }

  /* ---- Mailboxes: the password, and trying it out ---- */
  async function own(user, id) {
    const row = await t.one(user, "mailboxes", Number(id) || 0);
    if (!K.canChange(user, "mailboxes", row)) throw noAccess();
    return row;
  }
  async function mailboxPassword(user, { id, password }) {
    const row = await own(user, id);
    const words = typeof password === "string" ? password.trim() : "";
    if (!words || words.length > 300) throw new Refused(400, "Enter the password of the mailbox.", { field: "password" });
    if (!usable(config.secret)) throw new Refused(409, "Passwords cannot be sealed yet. Set SECRET_KEY in the tracker's settings on Vercel to a long random text, then deploy again. The README says how.", { field: "password" });
    await t.asServer(async () => {
      await run("insert into mailbox_keys (mailbox_id, sealed) values (?, ?) on conflict (mailbox_id) do update set sealed = excluded.sealed, saved_at = now()", row.id, seal(words, config.secret, bound(row)));
      await run("select note_audit('email', 'mailboxes', ?, ?, 'password saved', '')", String(row.id), row.name);
      await run(`update mailboxes set status = 'new', problem = '', ${bump} where id = ?`, row.id);
    });
    await t.touched();
    return { id: row.id };
  }
  async function mailboxToTry(user, id) {
    const row = await own(user, id);
    return t.asServer(async () => ({ ...row, ...(await keyOf(row)) }));
  }
  async function triedMailbox(user, id, { problem = "", advice = [] }) {
    await run(`update mailboxes set status = ?, tested_at = now(), problem = ?, advice = array(select jsonb_array_elements_text(?::jsonb)), ${bump} where id = ?`, problem ? "broken" : "ready", problem.slice(0, 500), JSON.stringify(advice), id);
    /* What waited because of the mailbox can go now. */
    if (!problem) await run(`update messages set send_at = null where mailbox_id = ? and status = 'planned' and problem <> ''`, id);
    await t.touched();
  }

  /* ---- Choosing people ---- */
  async function pick(user, asked) {
    const mailing = await t.one(user, "mailings", Number(asked.get("mailing")) || 0);
    const context = await contextOf(mailing);
    const where = ["c.deleted_at is null", "o.deleted_at is null", "not exists (select 1 from recipients r where r.mailing_id = ? and r.contact_id = c.id and r.deleted_at is null)"];
    const values = [mailing.id];
    const add = (condition, value) => {
      where.push(condition);
      values.push(value);
    };
    if (Number(asked.get("market"))) add("o.market_id = ?::integer", Number(asked.get("market")));
    if (asked.get("city")) add("lower(o.city) = lower(?)", asked.get("city"));
    if (asked.get("state")) add("o.status = ?", asked.get("state"));
    const words = String(asked.get("q") ?? "").trim().slice(0, 100);
    if (words) {
      where.push("(c.name ilike ? or o.name ilike ?)");
      values.push(...[words, words].map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`));
    }
    const rows = await all(`select c.id, ${PERSON}, ${LATELY} from contacts c left join companies o on o.id = c.company_id where ${where.join(" and ")} order by lower(o.name) nulls last, c.main desc, lower(c.name) limit ${MOST + 1}`, mailing.id, context.rest, ...values);
    return {
      mailing: { id: mailing.id, title: mailing.title, status: mailing.status }, more: rows.length > MOST, rows: rows.slice(0, MOST).map((r) => ({ id: r.id, contact: r.contact, company: r.company, trouble: troubleOf(r, context) })).sort((a, b) => Boolean(a.trouble) - Boolean(b.trouble)),
      cities: (await all("select distinct city from companies where city <> '' and deleted_at is null order by 1 limit 200")).map((r) => r.city), markets: await all("select id, name from markets where deleted_at is null order by rank nulls last, lower(name)"),
    };
  }
  async function addPeople(user, { mailing: id, contacts }) {
    const mailing = await t.one(user, "mailings", Number(id) || 0);
    if (K.level(user, "email") < 2) throw noAccess();
    if (mailing.status !== "draft") throw new Refused(409, "People are chosen before it is approved. Choose Change it first.");
    if (!Array.isArray(contacts) || !contacts.length) throw new Refused(400, "Choose at least one person.");
    const { n } = await get("select count(*)::integer as n from recipients where mailing_id = ? and deleted_at is null", mailing.id);
    if (n + contacts.length > MOST) throw new Refused(400, `A campaign has at most ${MOST} people. This one has ${n}.`);
    const rows = await all(`select c.id, c.name from contacts c where c.id = any (array(select jsonb_array_elements_text(?::jsonb)::integer)) and c.deleted_at is null and c.email <> ''
      and not exists (select 1 from recipients r where r.mailing_id = ? and r.contact_id = c.id and r.deleted_at is null)`, JSON.stringify(contacts.map(Number).filter(Number.isInteger)), mailing.id);
    for (const row of rows) await t.put(user, "recipients", { ...K.newRow("recipients"), name: row.name, mailingId: mailing.id, contactId: row.id });
    await t.touched();
    return { added: rows.length };
  }

  /* ---- Texts from templates: into a campaign, or filled in for one person ---- */
  async function useTemplates(user, { id, first, second, third }) {
    const row = await t.one(user, "mailings", Number(id) || 0);
    if (!K.canChange(user, "mailings", row)) throw noAccess();
    const text = async (from) => (Number(from) ? t.one(user, "templates", Number(from)) : undefined);
    const [a, b, c] = [await text(first), await text(second), await text(third)];
    if (!a && !b && !c) throw new Refused(400, "Choose a template.", { field: "first" });
    return t.save(user, "mailings", { version: row.version, ...(a ? { subject: a.subject || row.subject, body: a.body } : {}), ...(b ? { second: b.body } : {}), ...(c ? { third: c.body } : {}) }, row.id);
  }
  async function letter(user, asked) {
    const number = (name) => Number(asked.get(name)) || 0;
    const form = await t.one(user, "templates", number("template"));
    const contact = number("contact") ? await get(`select ${PERSON} from contacts c left join companies o on o.id = c.company_id where c.id = ? and c.deleted_at is null`, number("contact")) : undefined;
    const deal = number("deal") ? await get("select value, monthly, product_id as product from deals where id = ? and deleted_at is null", number("deal")) : undefined;
    const box = number("mailbox") ? await mailboxOf(number("mailbox")) : await get("select name from mailboxes where deleted_at is null and status <> 'paused' order by (owner_id is not distinct from ?::integer) desc, id limit 1", user.id);
    const facts = L.factsOf({ contact: contact?.contact ?? {}, company: contact?.company ?? {}, product: await nameOf("products", deal?.product ?? form.productId), mailbox: box, deal, peso: K.peso });
    return { subject: L.fill(form.subject, facts), body: L.fill(form.body, facts) };
  }

  /* ---- What can be counted, and how it goes ---- */
  const mail = (when, value, where) => `select ${t.day(when)}, ${value}, 'email', m.campaign_id from messages x left join mailings m on m.id = x.mailing_id where x.deleted_at is null and ${when} is not null and ${where}`;
  const counts = {
    email: {
      emails: mail("x.sent_at", "1", "true"), written: mail("x.sent_at", "1", "coalesce(x.n, 1) = 1"), replies: mail("x.answered_at", "1", "x.answer in ('yes', 'later', 'no', 'stop')"), interested: mail("x.answered_at", "1", "x.answer = 'yes'"),
      bounced: mail("x.answered_at", "1", "x.answer = 'bounced'"), optOuts: `select ${t.day("created_at")}, 1, 'email', null::integer from suppressions where why in ('asked', 'link') and deleted_at is null`,
    },
  };
  async function emails(user, asked) {
    if (K.level(user, "email") < 1) throw noAccess();
    const { all: spans } = t.periodOf(asked);
    const now = spans.at(-1);
    return {
      now, over: await t.counted(user, ["emails", "written", "replies", "interested", "bounced", "optOuts"], spans), sales: await t.counted(user, ["leads", "meetings", "won", "worth"], spans, { where: "channel = 'email'" }),
      campaigns: await all(`select m.id, m.title, m.status, count(x.id) filter (where x.n = 1)::integer as written, count(x.id)::integer as sent, count(x.id) filter (where x.answer in ('yes', 'later', 'no', 'stop'))::integer as replies,
        count(x.id) filter (where x.answer = 'yes')::integer as interested, count(x.id) filter (where x.answer = 'stop')::integer as stopped, count(x.id) filter (where x.answer = 'bounced')::integer as bounced
        from mailings m join messages x on x.mailing_id = m.id and x.sent_at is not null and x.deleted_at is null and ${t.day("x.sent_at")} between ?::date and ?::date where m.deleted_at is null group by m.id order by 5 desc limit 30`, now.from, now.to),
    };
  }

  return { kinds, counts, reads: { pick, letter, emails }, writes: { people: addPeople, templates: useTemplates, "mailbox-password": mailboxPassword }, emailsDue, nextEmail, settleEmail, stopEmails, mailboxToTry, triedMailbox, everyDay };
};

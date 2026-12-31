/* Email on its way: everything that waits for a mail server. Nothing here holds a transaction open in the meantime. */
"use strict";
const { Refused } = require("../refused.js");

/* `mail` is what mail.js gives; tests have one that sends nothing. */
module.exports = ({ db, mail }) => {
  async function attachments(files) {
    const list = [];
    for (const { id, name } of files) {
      const parts = [];
      for (let n = 0; ; n++) {
        const part = await db.read((t) => t.piece(id, n));
        if (!part) break;
        parts.push(part);
      }
      list.push({ filename: name, content: Buffer.concat(parts) });
    }
    return list;
  }
  const NO_PASSWORD = { mailbox: true, problem: "The password of this mailbox has to be entered again." };
  async function deliver({ box, files, message }) {
    if (!box.password) return NO_PASSWORD;
    try {
      await mail.send(box, { ...message, attachments: await attachments(files) });
      return {};
    } catch (error) {
      return mail.reasonOf(error);
    }
  }
  /* Sends what is due, one after the other, for at most this long. Anyone can set it off: what goes out, when, and how much of it is
     decided in email.js, and all of that was approved before. */
  async function due(time = 20e3) {
    const until = Date.now() + time;
    let sent = 0;
    if (!(await db.read((t) => t.emailsDue()))) return sent;
    while (Date.now() < until) {
      const job = await db.write((t) => t.nextEmail());
      if (!job) break;
      const result = await deliver(job);
      await db.write((t) => t.settleEmail(job.id, result));
      if (!result.problem) sent++;
    }
    return sent;
  }
  /* Sends an email to whoever tries the mailbox, and looks up what the domain says. */
  async function tryOut(allowed, id) {
    const { user, box } = await db.read(async (t) => {
      const user = await allowed(t);
      await t.become(user);
      return { user, box: await t.mailboxToTry(user, id) };
    });
    let result = NO_PASSWORD;
    if (box.password) {
      const text = `This is a test from the tracker. ${box.name} (${box.address}) can send emails now.\n\nLook at where this one landed. If it is in spam, look at the advice on the page of the mailbox first.`;
      result = await mail.send(box, { id: `test-${Date.now()}`, to: { name: user.name, address: user.email }, subject: "Your mailbox works", text, html: `<p>${text.replace("\n\n", "</p><p>")}</p>` }).then(() => ({}), (error) => mail.reasonOf(error));
    }
    const advice = await mail.lookUp(box.address).catch(() => []);
    const work = await db.write(async (t) => {
      await t.triedMailbox(user, box.id, { ...result, advice });
      return t.work();
    });
    if (result.problem) throw new Refused(409, result.problem, { work });
    return { work, to: user.email };
  }
  return { due, tryOut };
};

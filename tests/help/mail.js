/* In place of a mail server: what goes out lands in `outbox`. `mail.fail` is what goes wrong with the next ones. */
"use strict";

function fakeMail() {
  const outbox = [];
  const mail = {
    ...require("../../mail.js"), fail: undefined, lookUp: async () => ["Turn on DKIM."],
    send: async (box, message) => {
      const error = typeof mail.fail === "function" ? mail.fail(box, message) : mail.fail;
      if (error) throw Object.assign(new Error(error.message ?? "No"), error);
      outbox.push({ ...message, from: box });
    },
  };
  return { mail, outbox };
}

module.exports = { fakeMail };

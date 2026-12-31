/* Talks to mail servers: sends an email from a company mailbox, and looks up what a domain says about who may send for it.
   Also seals the passwords of the mailboxes, so that the database alone does not give them away. */
"use strict";
const crypto = require("node:crypto");
const dns = require("node:dns").promises;
const nodemailer = require("nodemailer");

/* ---- Passwords. The key comes from SECRET_KEY, which is in no database and no backup. `bound` is the server and the user name
   that the password is for: if someone points the mailbox to another server, it does not open any more. ---- */
const keyFrom = (secret) => Buffer.from(crypto.hkdfSync("sha256", secret, "", "mailbox passwords", 32));
const usable = (secret) => typeof secret === "string" && secret.length >= 32;
function seal(words, secret, bound) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFrom(secret), iv).setAAD(Buffer.from(bound));
  const sealed = Buffer.concat([cipher.update(words, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64");
}
/* Undefined when the key, the server or the user name is another one now */
function unseal(sealed, secret, bound) {
  try {
    const data = Buffer.from(sealed, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyFrom(secret), data.subarray(0, 12)).setAAD(Buffer.from(bound)).setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}

/* ---- Sending. Always encrypted, and only to a server that proves who it is. ---- */
const optionsFor = ({ host, port, login, password }) => ({
  host, port: Number(port), secure: Number(port) === 465, requireTLS: true, tls: { minVersion: "TLSv1.2" }, auth: { user: login, pass: password },
  connectionTimeout: 10e3, greetingTimeout: 10e3, socketTimeout: 30e3, disableFileAccess: true, disableUrlAccess: true,
});
async function send(box, { id, to, subject, text, html, answersTo, stop, attachments = [] }, transport = nodemailer.createTransport(optionsFor(box))) {
  const domain = box.address.split("@")[1];
  return transport.sendMail({
    from: { name: box.name, address: box.address }, to, subject, text, html, attachments, messageId: `<${id}@${domain}>`,
    ...(answersTo ? { inReplyTo: `<${answersTo}@${domain}>`, references: `<${answersTo}@${domain}>` } : {}),
    /* The button to stop that mail programs show themselves: RFC 8058 */
    ...(stop ? { headers: { "List-Unsubscribe": `<${stop}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
  });
}
/* What went wrong, in words, and what that means: `bounced` is about the address, `mailbox` about our own mailbox, and
   `later` is worth another try. */
function reasonOf(error) {
  const said = String(error.rejectedErrors?.[0]?.response ?? error.response ?? error.message ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const code = error.rejectedErrors?.[0]?.responseCode ?? error.responseCode;
  if (["EAUTH", "ENOAUTH"].includes(error.code)) return { mailbox: true, problem: `The mail server did not accept the user name or the password. ${said}` };
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ETLS", "EPROTOCOL", "ECONNREFUSED", "ENOTFOUND"].includes(error.code)) return { mailbox: true, later: true, problem: `The mail server could not be reached safely. ${said}` };
  if (error.rejected?.length && code >= 500) return { bounced: true, problem: `The address was refused. ${said}` };
  if (code >= 400 && code < 500) return { later: true, problem: `The mail server asked to try again later. ${said}` };
  return { problem: said || "The mail server refused it." };
}

/* What to look at before many emails go out. Without these records, they end up in spam. */
async function lookUp(address) {
  const domain = address.split("@")[1];
  const records = async (name) => (await dns.resolveTxt(name).catch((error) => (["ENODATA", "ENOTFOUND"].includes(error.code) ? [] : undefined)))?.map((parts) => parts.join(""));
  const [spf, dmarc] = [await records(domain), await records(`_dmarc.${domain}`)];
  return [
    ...(spf && !spf.some((r) => /^v=spf1\b/i.test(r)) ? [`${domain} has no SPF record, which says who may send for it. Add the one that your mail provider gives.`] : []),
    ...(dmarc && !dmarc.some((r) => /^v=DMARC1\b/i.test(r)) ? [`${domain} has no DMARC record. Gmail and Yahoo ask for one. Start with: v=DMARC1; p=none`] : []),
    "Turn on DKIM at your mail provider, if you have not yet. That cannot be seen from here.",
  ];
}

module.exports = { seal, unseal, usable, optionsFor, send, reasonOf, lookUp };

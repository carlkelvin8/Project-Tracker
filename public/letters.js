/* What an email says: the words that differ from person to person, the signature, the end of it, and what is wrong with it.
   The server puts emails together with this, and the page shows them with it, so what you see is what they get.
   No DOM in here, so Node can use it too. */
(function (root) {
  "use strict";

  /* Words in braces, and what stands there: [example, what it is] */
  const WORDS = {
    name: ["Dr. Santos", "How to address them"], business: ["Smile Corner", "Their business"], city: ["Cebu", "Their city"], role: ["owner", "Their position"],
    line: ["I saw your new branch in Mandaue.", "The words written only for them"], product: ["Online booking", "The product"], me: ["Fe Ramos", "The sender's name"],
    price: ["₱25,000", "The price of the deal, once"], monthly: ["₱2,500", "The price every month"],
  };
  const PERSONAL = ["name", "business", "city", "role", "line"];
  const wordsIn = (...texts) => [...new Set(texts.flatMap((text) => [...String(text ?? "").matchAll(/\{([^{}]*)\}/g)].map((m) => m[1])))];
  const unknown = (...texts) => wordsIn(...texts).filter((word) => !Object.hasOwn(WORDS, word));
  /* Everything that is known about one person for these words */
  const factsOf = ({ contact = {}, company = {}, product, mailbox, deal, line, peso = String }) => ({
    name: contact.callName || contact.name || "", business: company.name || "", city: company.city || "", role: (contact.role || "").toLowerCase(),
    line: line || "", product: product || "", me: mailbox?.name || "", price: deal?.value ? peso(deal.value) : "", monthly: deal?.monthly ? peso(deal.monthly) : "",
  });
  /* A word without a value stays as it is, and keeps the email from going out. Only {line} can be empty. */
  const fill = (text, facts) => String(text ?? "").replace(/\{(\w+)\}/g, (all, word) => (word === "line" ? facts.line : facts[word] || all)).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  const missing = (texts, facts) => wordsIn(...texts).filter((word) => word !== "line" && !facts[word]);

  /* The same signature for everyone. A line whose words are all empty is left out. */
  function signature(form, { mailbox = {}, company = {} }) {
    const facts = { me: mailbox.name, position: mailbox.role, phone: mailbox.phone, email: mailbox.address, company: company.name, address: company.address, website: (company.site || "").replace(/^https?:\/\/(www\.)?|\/$/g, "") };
    return String(form ?? "").split("\n").map((line) => {
      const words = wordsIn(line);
      if (words.length && words.every((word) => !facts[word])) return undefined;
      return line.replace(/\{(\w+)\}/g, (all, word) => facts[word] || "").replace(/^[\s,|·-]+|[\s,|·-]+$/g, "").replace(/\s*([|·])(\s*[|·])+\s*/g, " $1 ");
    }).filter((line) => line !== undefined).join("\n").trim();
  }
  /* Who sent it, where they are, and how to get no more of these: the law in many countries asks for all three. */
  const ending = ({ company = {}, stop }) => [[company.name, company.address].filter(Boolean).join(", "), stop && `Do you not want emails from us? One click is enough: ${stop}`].filter(Boolean).join("\n");
  const whole = ({ body, sign, end }) => [body, sign, end].filter(Boolean).join("\n\n");

  const esc = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const withLinks = (text) => esc(text).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}">${url}</a>`);
  /* The same words for programs that show more than plain text. Nothing hidden in it, and no pictures that tell on people. */
  function html({ body, sign, end, stop }) {
    const paragraphs = (text) => text.split(/\n{2,}/).map((part) => `<p style="margin:0 0 1em">${withLinks(part).replaceAll("\n", "<br>")}</p>`).join("");
    const last = end ? esc(end).replace(stop ? esc(stop) : "\0", `<a href="${stop ? esc(stop) : ""}" style="color:#667085">Stop these emails</a>`).replaceAll("\n", "<br>") : "";
    return `<div style="font:15px/1.55 Arial,Helvetica,sans-serif;color:#1d2433;max-width:620px">${paragraphs(body)}${sign ? `<p style="margin:1.4em 0 0;padding-top:.8em;border-top:2px solid #2350d4;display:inline-block"><b>${withLinks(sign).replace("\n", "</b><br>").replaceAll("\n", "<br>")}${sign.includes("\n") ? "" : "</b>"}</p>` : ""}
      ${last ? `<p style="margin:2em 0 0;font-size:12px;color:#667085">${last}</p>` : ""}</div>`;
  }

  /* ---- Why someone in a campaign would not get it, in words, or nothing ---- */
  function trouble({ contact = {}, company = {}, stopped, lately }, texts, facts) {
    if (!contact.email) return "No email address";
    if (contact.noEmail || stopped) return "Gets no more emails from us";
    if (!contact.origin && !company.origin) return "It does not say where their details come from";
    if (company.status === "unfit") return "Their business is not a fit";
    if (lately) return "Was written to in another campaign lately";
    const [word] = missing(texts, facts);
    return word ? `Nothing is known for {${word}}` : "";
  }

  /* ---- What makes a first email worth reading, as [words, whether it is so] ---- */
  function advice(subject, body) {
    const words = String(body).split(/\s+/).filter(Boolean).length;
    const count = (re) => (String(body).match(re) ?? []).length;
    return [
      [`Short enough to read on a phone (${words} ${words === 1 ? "word" : "words"}, at most 140)`, words > 0 && words <= 140],
      ["A subject of at most 60 letters", subject.length > 0 && subject.length <= 60],
      ["More about them than about us", count(/\byou(r|rs)?\b|\{(name|business|city|role|line)\}/gi) >= count(/\b(we|our|ours|us|i|my)\b/gi)],
      ["One clear question or next step", count(/\?/g) === 1 || count(/\?/g) === 2],
      ["At most one link", count(/https?:\/\//g) <= 1],
      ["No shouting", !/!{2,}|\b[A-Z]{5,}\b/.test(`${subject} ${body}`)],
    ];
  }
  /* A first email that pretends to be an answer is a lie, and gets the whole mailbox marked as spam. */
  const honest = (subject) => !/^\s*(re|fwd?|sv|aw)\s*:/i.test(subject);

  const api = { WORDS, PERSONAL, wordsIn, unknown, factsOf, fill, missing, signature, ending, whole, html, trouble, advice, honest };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Letters = api;
})(this);

/* When someone asks for their data to be erased (Data Privacy Act): find them, see what goes and what stays, then erase.
   For admins, under Settings. What was found stays in memory only, so that no name or address is in the page's address. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const { esc, plural, whenText } = window.UI;

  let shown = null; /* What was last asked, and the answer */

  async function look(request) {
    const res = await D.send("POST", "/api/more/privacy-find", request);
    shown = { ...res, request };
    D.app.render();
  }

  const list = (title, lines) => (lines.length ? `<section class="part"><div class="head"><h2>${title}</h2></div><ul class="rows plain">${lines.map((line) => `<li>${line}</li>`).join("")}</ul></section>` : "");

  function preview(found) {
    const places = [...found.places, ...(found.remove.length ? [["Files", found.remove.length]] : []), ...(found.portals ? [["Client page links", found.portals]] : [])];
    return `<article class="record"><header class="plan blueprint"><h2>What would be erased</h2><p class="name">${esc(found.label)}</p>
        <dl class="specs facts-block">${places.map(([label, n]) => `<div${label.length > 24 ? ' class="wide"' : ""}><dt>${esc(label)}</dt><dd>${n}</dd></div>`).join("")}</dl>
        <div class="actions"><button type="button" class="btn sheet" data-act="privacy-erase">Erase for good</button></div></header></article>
      ${found.warnings.map((w) => `<p class="alert soft">${esc(w)}</p>`).join("")}
      ${list("What is looked for", found.looked.map(esc))}
      ${list("Files removed", found.remove.map(esc))}
      ${list("Files to open and check yourself", found.check.map(esc))}
      ${list("What stays", [...found.kept.map(([label, n]) => `${n} ${esc(label)}, as the law has money records kept`),
        ...found.suppress.map((address) => `${esc(address)} on the do-not-email list, so that nobody writes to them again`)])}`;
  }

  function result() {
    if (!shown) return "";
    if (shown.done) {
      const { total, check, kept, suppress } = shown.done;
      return `<div class="notice" role="status"><p><b>Erased</b> from ${plural(total, "place")}. ${suppress.length ? "Their address is on the do-not-email list. " : ""}${kept.length ? "Money records were kept. " : ""}Tell them it is done.</p></div>
        ${list("Files to open and check yourself", check.map(esc))}`;
    }
    if (!shown.ok) return `<p class="alert" role="alert">${esc(shown.error)}</p>`;
    if (shown.candidates) {
      return list("More than one person matches. Which one?", shown.candidates.map((c) => `<button type="button" class="link" data-act="privacy-of" data-id="${c.contact}">${esc(c.name)}</button>
        <span class="quiet-text">${esc([c.company, c.email].filter(Boolean).join(", "))}</span>`));
    }
    if (!shown.total) return '<p class="blank">Nothing here about them.</p>';
    return preview(shown);
  }

  function view() {
    return `${D.head("Privacy", "When someone asks for their data to be erased, under the Data Privacy Act. First make sure that it really is them who asks.")}
      <form class="find-person" data-find="privacy"><label>Their email address, or first and last name <input name="who" data-keep="privacy-who" required maxlength="200" autocomplete="off" value="${esc(shown?.request.who ?? "")}" /></label>
        <button type="submit" class="btn primary">Find them</button></form>
      ${result()}
      ${D.withData("/api/more/privacy", ({ rows }) => list("Erased before", rows.map((r) => `<span><b>${esc(whenText(r.at))}</b> by ${esc(r.by)}</span>
        <span class="quiet-text">${plural(r.places, "place")}${r.reference ? `. ${esc(r.reference)}` : ""}</span>`)))}`;
  }

  D.privacy = { key: "privacy", name: "Privacy", view, can: (me) => me.role === "admin" };

  document.addEventListener("submit", async (event) => {
    const form = event.target.closest?.('[data-find="privacy"]');
    if (!form) return;
    event.preventDefault();
    await look({ who: form.elements.who.value.trim() });
  });
  addEventListener("hashchange", () => {
    if (!location.hash.startsWith("#/settings/privacy")) shown = null;
  });

  /* From a contact's page */
  D.also("contacts", "buttons", ({ row }) => (D.app.me.role === "admin" && row.name !== "Erased person" ? `<button type="button" class="btn outline" data-act="privacy-of" data-id="${row.id}">Erase their data</button>` : ""));

  Object.assign(D.actions, {
    "privacy-of": async (el) => {
      shown = null;
      location.hash = "#/settings/privacy";
      await look({ contact: Number(el.dataset.id) });
    },
    "privacy-erase": () => {
      const { confirm, label, request } = shown;
      D.ask({
        heading: "This cannot be undone", name: label, button: "Erase",
        words: "Backups made before keep a copy until newer ones replace them. Restoring one erases it again.",
        fields: [{ ...K.fields.text(`Type ${confirm} to confirm`, { required: true }), name: "confirm", wide: "full" },
          { ...K.fields.text("Reference, without names or addresses", { placeholder: "Like: request of 4 January", max: 200 }), name: "reference", wide: "full" }],
        send: async (values) => {
          const res = await D.send("POST", "/api/more/privacy", { ...request, ...values });
          if (res.ok) {
            shown = { done: res.done, request: {} };
            D.app.render();
          }
          return res;
        },
      });
    },
  });
})();

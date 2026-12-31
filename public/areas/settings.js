/* What holds for the whole company, in one place. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const { esc } = window.UI;

  function view() {
    const load = D.app.me.role === "admin" ? D.button("starter", "Load a starter file") : "";
    return `${D.head("Settings", "What holds for everyone. The people who can approve in an area can change what is about it.", load)}
      ${D.withData("/api/settings", ({ values, can }) => {
        const areas = K.AREAS.filter(([area]) => Object.keys(values).some((key) => K.SETTINGS[key]?.area === area));
        const line = (f) => `<li><div><b>${esc(f.label)}</b>${f.about ? `<p>${esc(f.about)}</p>` : ""}</div><span>${D.show(f, values[f.name]) || '<span class="quiet-text">Not set</span>'}</span>
          ${can.includes(f.name) ? `<button type="button" class="link" data-act="set" data-id="${f.name}" aria-label="Change ${esc(f.label)}">Change</button>` : ""}</li>`;
        return areas.map(([area, name]) => `<section><h2>${esc(name)}</h2><ul class="rows settings">${Object.values(K.SETTINGS).filter((f) => f.area === area).map(line).join("")}</ul></section>`).join("");
      })}`;
  }
  D.area("settings", "Admin", [{ key: "all", name: "Settings", view, can: (me) => Object.keys(K.SETTINGS).some((key) => K.canSet(me, key)) }, D.privacy], "Settings");

  /* The company's own first records, from a file on this computer */
  async function starter(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return D.app.toast("That file could not be read. A starter file is a JSON file.");
    }
    const res = await D.send("POST", "/api/more/starter", data);
    if (!res.ok) return D.app.toast(res.error);
    const words = Object.entries(res.added).map(([kind, n]) => `${n} ${n === 1 ? K.KINDS[kind].one : K.KINDS[kind].many}`);
    D.app.toast(`${words.length ? `Added ${new Intl.ListFormat("en").format(words)}.` : "Nothing was added."}${res.skipped ? ` ${res.skipped} there already.` : ""}`);
    D.app.render();
  }

  Object.assign(D.actions, {
    starter: () => {
      const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
      input.addEventListener("change", () => input.files[0] && starter(input.files[0]));
      input.click();
    },
    set: (el) => {
      const f = K.SETTINGS[el.dataset.id];
      D.ask({
        heading: "For everyone", name: f.label, words: f.about, button: "Save", fields: [{ wide: "full", ...f, label: f.asks ?? "Now" }], base: { [f.name]: D.setting(f.name) },
        send: async (values) => {
          const res = await D.send("POST", "/api/settings", { key: f.name, value: values[f.name] });
          if (res.ok) D.app.render();
          return res;
        },
      });
    },
  });
})();

/* The form for any kind of record, the one for a step like approving, and the search over everything. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const D = window.Desk;
  const { $, esc, options, listed, dateText, picker } = window.UI;
  /* Fields with a shape of their own, by the name of their `editor`: { html(value, f), read(el), start(el, form) } */
  D.editors = {};

  /* ---- A field, on the blue sheet or under it ---- */
  const pill = (type, f, key, name, on) => `<label><input type="${type}" name="${f.name}" value="${esc(key)}"${on ? " checked" : ""} /><span>${esc(name)}</span></label>`;
  const inPills = (f) => f.type === "flag" || f.pills || (f.type === "choice" && f.of.length <= 4 && f.of.reduce((n, [, name]) => n + name.length, 0) <= 34);
  /* Whether it takes two places in the title block, or the whole line */
  const width = (f) => (f.wide === "full" || ["many", "people"].includes(f.type) ? "full" : f.wide || inPills(f) ? "wide" : "");
  function field(f, value, names) {
    const attrs = `name="${f.name}"${f.required ? " required" : ""}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ""} autocomplete="off"`;
    const input = (type, shown, more = "") => `<input type="${type}" ${attrs} value="${esc(shown ?? "")}" ${more}/>`;
    const people = (chosen) => D.app.state.people.filter((p) => p.active || chosen.includes(p.id));
    switch (f.type) {
      case "text": return f.secret ? input("password", "", `maxlength="${f.max ?? 200}" `).replace('autocomplete="off"', 'autocomplete="new-password"') : f.of ? `${input("text", value, `maxlength="${f.max ?? 200}" list="list-${f.name}"`)}<datalist id="list-${f.name}">${f.of.map((o) => `<option value="${esc(o)}"></option>`).join("")}</datalist>` : input("text", value, `maxlength="${f.max ?? 200}" `);
      case "email": case "phone": case "link": return input({ email: "email", phone: "tel", link: "url" }[f.type], value, `maxlength="${f.max ?? 1000}" `);
      case "date": return input("date", value);
      case "moment": return input("datetime-local", value && K.clockOf(value));
      case "number": return input("text", value, 'inputmode="numeric" ');
      case "percent": return input("text", value, 'inputmode="decimal" ');
      case "money": return input("text", K.isEmpty(value) ? "" : K.peso(value), 'inputmode="decimal" placeholder="₱0" ');
      case "choice": return inPills(f) ? `<div class="picks${f.pills ? " many tall" : ""}">${f.of.filter(([key]) => !f.locked?.includes(key)).map(([key, name]) => pill("radio", f, key, name, key === value)).join("")}</div>`
        : `<select ${attrs}>${f.required && K.isEmpty(value) ? '<option value="">Choose</option>' : ""}${options(f.of.filter(([key]) => !f.locked?.includes(key)), value)}</select>`;
      case "flag": return `<div class="picks">${pill("radio", f, "yes", f.yes ?? "Yes", value)}${pill("radio", f, "no", f.no ?? "No", !value)}</div>`;
      case "many": return `<div class="picks many">${f.of.map(([key, name]) => pill("checkbox", f, key, name, value.includes(key))).join("")}</div>`;
      case "people": return `<div class="picks many">${people(value).map((p) => pill("checkbox", f, p.id, p.name, value.includes(p.id))).join("")}</div>`;
      case "person": return `<select ${attrs}>${options([["", f.missing ?? "No one yet"], ...people([value]).map((p) => [p.id, p.id === D.app.me.id ? `${p.name} (you)` : p.name])], value)}</select>`;
      case "project": return `<select ${attrs}>${options([["", f.missing ?? "None"], ...D.app.state.projects.map((p) => [p.id, p.name])], value)}</select>`;
      case "ref": return `<div class="find-box"><input type="text" data-find="${f.name}" data-to="${f.to}" value="${esc((value && names[f.to]?.[value]) ?? "")}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="found-${f.name}" autocomplete="off" placeholder="${esc(f.placeholder ?? "Type a name")}" aria-label="${esc(f.label)}" />
        <input type="hidden" name="${f.name}" value="${value ?? ""}" /><ul id="found-${f.name}" class="found" role="listbox" aria-label="${esc(f.label)}" hidden></ul></div>`;
      case "lines": return `<textarea ${attrs} rows="4">${esc(value.join("\n"))}</textarea>`;
      case "custom": return `<div data-editor="${f.editor}" data-name="${f.name}">${D.editors[f.editor].html(value, f)}</div>`;
      default: return `<textarea ${attrs} maxlength="${f.max ?? 10000}" rows="3">${esc(value ?? "")}</textarea>`;
    }
  }
  /* Under a box for a longer text: words to put in where the cursor is */
  const inserts = (f) => (f.inserts ? `<div class="inserts" role="group" aria-label="Words to put in">${f.inserts.map(([word, what]) => `<button type="button" data-act="insert" data-to="${f.name}" data-word="${esc(word)}" title="${esc(what)}">${esc(word)}</button>`).join("")}</div>` : "");
  const grouped = (f) => inPills(f) || ["many", "people"].includes(f.type);
  function cell(f, value, names) {
    const css = ` class="${width(f)}" data-field="${f.name}"`;
    if (grouped(f)) return `<fieldset${css}><legend>${esc(f.label)}</legend>${field(f, value, names)}</fieldset>`;
    if (["ref", "custom"].includes(f.type)) return `<div${css}><span>${esc(f.label)}</span> ${field(f, value, names)}</div>`;
    return `<label${css}>${esc(f.label)} ${field(f, value, names)}</label>`;
  }
  /* What is in the form for one field, checked the same way the server does */
  function read(form, f) {
    const all = [...form.querySelectorAll(`[name="${f.name}"]`)];
    const raw = all[0]?.value.trim() ?? "";
    const chosen = all.filter((box) => box.checked).map((box) => box.value);
    let value = raw;
    if (inPills(f)) value = f.type === "flag" ? chosen[0] === "yes" : (chosen[0] ?? "");
    else if (f.type === "many") value = chosen;
    else if (f.type === "people") value = chosen.map(Number);
    else if (["ref", "person"].includes(f.type)) {
      const typed = f.type === "ref" && form.querySelector(`[data-find="${f.name}"]`).value.trim();
      if (typed && !raw) throw new K.Wrong(f, `Pick "${typed}" from the list under "${f.label}", or leave it empty.`);
      value = raw ? Number(raw) : null;
    } else if (["number", "percent"].includes(f.type)) value = raw === "" ? null : Number(raw.replace(/[,\s%]/g, ""));
    else if (f.type === "money") value = raw === "" ? null : (K.parseMoney(raw) ?? NaN);
    else if (f.type === "moment") value = raw && K.momentAt(raw);
    else if (f.type === "lines") value = raw.split("\n").map((line) => line.trim()).filter(Boolean);
    else if (f.type === "custom") value = D.editors[f.editor].read(form.querySelector(`[data-name="${f.name}"]`), f);
    return K.clean(f, value);
  }

  /* ---- Names of other records: type a part, then pick. What is not there yet can be added right here. ---- */
  function startFinders(form) {
    for (const box of form.querySelectorAll("[data-find]")) {
      const hidden = box.nextElementSibling;
      const { to } = box.dataset;
      const k = K.KINDS[to];
      box.addEventListener("input", () => {
        hidden.value = "";
        refresh(form);
      });
      const take = (id, name) => {
        hidden.value = id;
        box.value = name;
        refresh(form);
        form.sheet.picked?.();
      };
      picker(box, hidden.nextElementSibling, {
        find: async (words) => {
          const typed = hidden.value ? "" : words.trim();
          const res = await D.app.api("GET", `/api/find?kinds=${to}&q=${encodeURIComponent(typed)}`);
          const rows = (res.rows ?? []).map((r) => ({ ...r, html: esc(r.name) }));
          const same = rows.some((r) => r.name.toLowerCase() === typed.toLowerCase());
          return typed && !same && k.quick !== false && K.canAdd(D.app.me, to) ? [...rows, { add: typed, html: `<b>Add "${esc(typed)}"</b>` }] : rows;
        },
        pick: async (option) => {
          if (option.id) return take(option.id, option.name);
          const res = await D.send("POST", `/api/records/${to}`, { [k.title]: option.add });
          if (res.ok) take(res.id, option.add);
          else $(".form-error", form).textContent = res.error;
        },
      });
    }
  }
  /* Fields that matter only sometimes show up when they do. */
  function refresh(form) {
    const { fields } = form.sheet;
    if (!fields.some((f) => f.when)) return;
    const now = valuesOf(form);
    for (const f of fields) if (f.when) form.querySelector(`[data-field="${f.name}"]`).hidden = !f.when(now);
  }
  /* As far as they make sense yet */
  function valuesOf(form) {
    const now = { ...form.sheet.base };
    for (const f of form.sheet.fields) {
      try {
        now[f.name] = read(form, f);
      } catch {
        /* Said when it is sent */
      }
    }
    return now;
  }
  /* Every value of the form, or undefined after saying what is wrong with one */
  function collect(form, fields) {
    const values = {};
    const now = valuesOf(form);
    for (const f of fields) {
      if (f.when && !f.when(now)) continue;
      try {
        values[f.name] = read(form, f);
      } catch (error) {
        if (!(error instanceof K.Wrong)) throw error;
        pointTo(form, f.name, error.message);
        return undefined;
      }
    }
    return values;
  }
  function pointTo(form, name, words) {
    $(".form-error", form).textContent = words;
    const box = form.querySelector(`[data-find="${name}"], [name="${name}"]:not([type="hidden"]), [data-name="${name}"] :is(input, select, textarea)`);
    const panel = box?.closest('[role="tabpanel"]');
    if (panel) showTab(form, panel.id.slice("record-panel-".length));
    box?.focus();
  }

  /* ---- The form of a record: its name, its facts in the title block, and the rest behind tabs ---- */
  const dialog = $("#record-dialog");
  const recordForm = $("form", dialog);
  function showTab(form, at) {
    for (const tab of form.querySelectorAll('[role="tab"]')) {
      const on = tab.dataset.id === String(at);
      tab.setAttribute("aria-selected", on);
      tab.tabIndex = on ? 0 : -1;
      $(`#${tab.getAttribute("aria-controls")}`, form).hidden = !on;
    }
  }
  D.openForm = (kind, row, { preset = {}, names = {}, after } = {}) => {
    const k = K.KINDS[kind];
    const base = { ...K.newRow(kind), ...(row ? row : { ...(k.start?.(D.app) ?? {}), ...preset }) };
    const usable = (name) => {
      const f = k.fields[name];
      return !f.flow && !f.set && !f.locked?.includes(base[name]) && !(f.hidden?.(D.app.me, base) ?? false);
    };
    const facts = (k.facts ?? []).filter((name) => name !== k.title && usable(name)).map((name) => k.fields[name]);
    const tabs = (k.tabs ?? []).map(([name, list]) => [name, list.filter(usable).map((n) => k.fields[n])]).filter(([, list]) => list.length);
    const main = usable(k.title) ? [k.fields[k.title]] : [];
    recordForm.sheet = { kind, base, row, names, after, fields: [...main, ...facts, ...tabs.flatMap(([, list]) => list)] };
    const heading = `${row ? "Edit" : "Add"} ${row ? k.one : D.article(k.one)}`;
    const t = k.fields[k.title];
    recordForm.innerHTML = `<div class="plan blueprint"><h2 id="record-heading">${esc(heading)}</h2>
        ${main.length ? `<input class="name" name="${k.title}"${t.required ? " required" : ""} maxlength="${t.max ?? 200}" autocomplete="off" aria-label="${esc(t.label)}" placeholder="${esc(t.placeholder ?? `Name the ${k.one}`)}" value="${esc(base[k.title] ?? "")}" />` : `<p class="name">${esc(D.rowName(k, base))}</p>`}
        ${facts.length ? `<div class="specs">${facts.map((f) => cell(f, base[f.name], names)).join("")}</div>` : ""}</div>
      ${tabs.length > 1 ? `<div class="tabs" role="tablist" aria-label="Details">${tabs.map(([name], i) => `<button type="button" role="tab" id="record-tab-${i}" data-id="${i}" data-act="record-tab" aria-controls="record-panel-${i}">${esc(name)}</button>`).join("")}</div>` : ""}
      ${tabs.length ? `<div class="detail">${tabs.map(([name, list], i) => {
        const alone = list.length === 1 && ["long", "lines", "custom"].includes(list[0].type);
        return `<div role="${tabs.length > 1 ? "tabpanel" : "group"}" id="record-panel-${i}"${tabs.length > 1 ? ` aria-labelledby="record-tab-${i}"` : ` aria-label="${esc(name)}"`} class="${alone ? "alone" : "fields"}">${alone
          ? `<div data-field="${list[0].name}">${field({ placeholder: name, ...list[0] }, base[list[0].name], names).replace("<textarea ", `<textarea aria-label="${esc(list[0].label)}" `)}${inserts(list[0])}</div>` : list.map((f) => cell(f, base[f.name], names)).join("")}</div>`;
      }).join("")}</div>` : ""}
      <p class="form-error" role="alert"></p>
      <div class="dialog-foot">${row && row.can?.remove ? `<button type="button" class="btn danger" data-act="delete-record">Delete</button>` : ""}
        <button type="button" class="btn quiet" data-act="close">Cancel</button><button type="submit" class="btn primary">${row ? "Save" : `Add ${esc(k.one)}`}</button></div>`;
    if (tabs.length > 1) showTab(recordForm, 0);
    for (const el of recordForm.querySelectorAll("[data-editor]")) D.editors[el.dataset.editor].start?.(el, recordForm);
    startFinders(recordForm);
    /* A kind can have a say in its own form. What it gives back runs each time a name was picked. */
    recordForm.sheet.picked = k.started?.(recordForm);
    refresh(recordForm);
    dialog.showModal();
    const box = $(".name", recordForm);
    if (box?.setSelectionRange) {
      box.setSelectionRange(0, 0);
      box.scrollLeft = 0;
    }
  };
  recordForm.addEventListener("input", () => refresh(recordForm));
  recordForm.addEventListener("change", () => refresh(recordForm));
  recordForm.addEventListener("keydown", (event) => {
    const step = event.target.role === "tab" && { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const tabs = [...recordForm.querySelectorAll('[role="tab"]')];
    const next = tabs[(tabs.indexOf(event.target) + step + tabs.length) % tabs.length];
    showTab(recordForm, next.dataset.id);
    next.focus();
  });
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  recordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { kind, base, row, fields, after } = recordForm.sheet;
    const k = K.KINDS[kind];
    const values = collect(recordForm, fields);
    if (!values) return;
    const changed = row ? Object.fromEntries(Object.entries(values).filter(([name, value]) => !same(value, base[name]))) : { ...base, ...values };
    if (row && !Object.keys(changed).length) return dialog.close();
    const res = await D.app.sending(recordForm, async () => {
      if (!row) return D.send("POST", `/api/records/${kind}`, changed);
      let { version } = base;
      for (let tries = 0; ; tries++) {
        const sent = await D.send("PATCH", `/api/records/${kind}/${row.id}`, { ...changed, version });
        /* Someone else saved it in the meantime. When that was about other fields, both changes stay. */
        const clash = sent.latest && Object.keys(changed).filter((name) => !same(sent.latest[name], base[name]) && !same(sent.latest[name], changed[name]));
        if (!sent.latest || clash.length || tries > 2) return { ...sent, clash };
        version = sent.latest.version;
      }
    });
    if (res.ok) {
      dialog.close();
      after?.(res.id);
      if (!row && !after) D.app.toast(`${D.title(k.one)} added.`, () => (location.hash = D.hrefOf(kind, res.id)), "Open");
      return D.app.render();
    }
    if (res.clash?.length) {
      recordForm.sheet.base = { ...base, ...Object.fromEntries(Object.entries(res.latest).filter(([name]) => name in base)) };
      res.error += ` They also changed ${listed(res.clash.map((name) => `"${k.fields[name].label}"`))}. What you typed is still here. Save again to replace theirs, or cancel to see it.`;
      D.app.render();
    }
    if (res.field && k.fields[res.field]) pointTo(recordForm, res.field, res.error);
    else $(".form-error", recordForm).textContent = res.error ?? "";
  });

  /* ---- A small sheet that asks for a few things and sends them. `fields` have a name each, `base` what is in them now, and
     `note` is a box for words: { label, required }. Longer texts go under the blue. `send(values)` gives the server's answer. ---- */
  const askDialog = $("#step-dialog");
  const askForm = $("form", askDialog);
  D.ask = ({ heading, name, words, fields = [], base = {}, names = {}, note, button, send }) => {
    askForm.sheet = { fields, base, send };
    const facts = fields.filter((f) => f.type !== "long");
    const texts = fields.filter((f) => f.type === "long");
    const start = (f) => base[f.name] ?? (["many", "people", "lines"].includes(f.type) ? [] : null);
    askForm.innerHTML = `<div class="plan blueprint"><h2 id="step-heading">${esc(heading)}</h2><p class="name">${esc(name)}</p>
        ${words ? `<p>${esc(words)}</p>` : ""}
        ${facts.length ? `<div class="specs">${facts.map((f) => cell(f, start(f), names)).join("")}</div>` : ""}</div>
      ${note || texts.length ? `<div class="detail">${texts.map((f) => cell(f, start(f), names)).join("")}${note ? `<label>${esc(note.label)} <textarea name="note" rows="3" maxlength="2000"${note.required ? " required" : ""}></textarea></label>` : ""}</div>` : ""}
      <p class="form-error" role="alert"></p>
      <div class="dialog-foot"><button type="button" class="btn quiet" data-act="close">Cancel</button><button type="submit" class="btn primary">${esc(button)}</button></div>`;
    for (const el of askForm.querySelectorAll("[data-editor]")) D.editors[el.dataset.editor].start?.(el, askForm);
    startFinders(askForm);
    refresh(askForm);
    askDialog.showModal();
  };
  askForm.addEventListener("input", () => refresh(askForm));
  askForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { fields, send } = askForm.sheet;
    const values = collect(askForm, fields);
    if (!values) return;
    const note = askForm.elements.note?.value.trim();
    if (askForm.elements.note?.required && !note) return pointTo(askForm, "note", "Write a few words first.");
    const res = await D.app.sending(askForm, () => send({ ...values, ...(note === undefined ? {} : { note }) }));
    if (res.ok) askDialog.close();
    else if (res.field) pointTo(askForm, res.field, res.error);
    else $(".form-error", askForm).textContent = res.error ?? "";
  });

  /* ---- A step, like approving or sending back: at once, or after asking for what it needs ---- */
  D.step = async (kind, row, name) => {
    const k = K.KINDS[kind];
    const action = k.actions[name];
    const typed = await D.more[kind]?.beforeStep?.(row, name);
    if (typed === false) return;
    const send = (values) => takeStep(kind, typed ?? row, name, values);
    if (!action.ask && !action.words && !action.note && !action.confirm) {
      const res = await send({});
      if (res.ok) return;
      D.app.toast(res.error);
      return D.app.render();
    }
    const fields = Object.entries(action.ask ?? {}).map(([key, f]) => ({ ...f, name: key }));
    D.ask({
      heading: action.label, name: D.rowName(k, row), words: typeof action.confirm === "function" ? action.confirm(row) : action.confirm, fields, button: action.label, send,
      base: Object.fromEntries(fields.map((f) => [f.name, row[f.name] || (typeof f.start === "function" ? f.start(row) : f.start)])),
      note: action.words ? { label: action.words, required: true } : action.note && { label: action.note },
    });
  };
  async function takeStep(kind, row, name, values) {
    const k = K.KINDS[kind];
    const action = k.actions[name];
    const res = await D.send("POST", `/api/records/${kind}/${row.id}/do/${name}`, { ...values, version: row.version });
    if (res.ok) {
      D.app.toast(res.words ?? `${D.rowName(k, row)}: ${(action.done ?? (action.to ? K.label(k.fields.status.of, action.to) : "done")).toLowerCase()}.`);
      if (res.open) location.hash = res.open;
      D.app.render();
      D.more[kind]?.afterStep?.(name);
    }
    return res;
  }

  /* ---- Search over tasks, projects and every kind of record they can see ---- */
  const findDialog = $("#find-dialog");
  const findBox = $("#find-words");
  const LIST = $("#find-list");
  const search = picker(findBox, LIST, {
    find: async (words) => {
      const typed = words.trim().toLowerCase();
      if (!typed) return [];
      const { state } = D.app;
      const option = (name, what, open) => ({ open, html: `<span>${esc(name)}</span> <small>${esc(what)}</small>` });
      const has = (text) => text.toLowerCase().includes(typed);
      const here = [
        ...state.projects.filter((p) => has(`${p.name} ${p.client}`)).slice(0, 5).map((p) => option(p.name, "Project", () => (location.hash = `#/p/${encodeURIComponent(p.id)}`))),
        ...state.tasks.filter((t) => has(t.title)).slice(0, 6).map((t) => option(t.title, "Task", () => D.app.openTask(t))),
      ];
      const res = await D.app.api("GET", `/api/find?q=${encodeURIComponent(typed)}`);
      const rows = (res.rows ?? []).map((r) => option(r.name || D.title(K.KINDS[r.kind].one), D.title(K.KINDS[r.kind].one), () => (location.hash = D.hrefOf(r.kind, r.id))));
      const found = [...here, ...rows].slice(0, 40);
      $("#find-none").hidden = found.length > 0;
      return found;
    },
    pick: ({ open }) => {
      findDialog.close();
      open();
    },
  });
  function openSearch() {
    if (document.querySelector("dialog[open]")) return;
    findBox.value = "";
    $("#find-none").hidden = true;
    search.close();
    findDialog.showModal();
  }
  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || D.app?.isGated()) return;
    event.preventDefault();
    openSearch();
  });

  Object.assign(D.actions, {
    "record-tab": (el) => showTab(recordForm, el.dataset.id),
    insert: (el) => {
      const box = recordForm.querySelector(`textarea[name="${el.dataset.to}"]`);
      box.setRangeText(el.dataset.word, box.selectionStart, box.selectionEnd, "end");
      box.focus();
    },
    "delete-record": async () => {
      const { kind, row } = recordForm.sheet;
      const k = K.KINDS[kind];
      const res = await D.send("DELETE", `/api/records/${kind}/${row.id}`);
      if (!res.ok) return ($(".form-error", recordForm).textContent = res.error);
      dialog.close();
      if (location.hash.startsWith(D.hrefOf(kind, row.id))) history.replaceState(null, "", D.hrefOf(kind));
      D.app.toast(`${D.title(k.one)} deleted.`, () => D.sendOrSay("POST", `/api/records/${kind}/${row.id}/restore`));
      D.app.render();
    },
    search: openSearch,
  });
  Object.assign(D, { field, cell, collect, startFinders, refresh, dateText });
})();

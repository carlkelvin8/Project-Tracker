/* Small things that are drawn or done the same way all over the page. */
(function () {
  "use strict";
  const S = window.Store;
  const $ = (selector, within = document) => within.querySelector(selector);
  const esc = (value) =>
    String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const plural = (n, word, words = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : words}`;
  const options = (pairs, selected) =>
    pairs.map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(selected ?? "") ? " selected" : ""}>${esc(v)}</option>`).join("");
  /* A Map from each key to its items, in the order they come */
  function groupBy(items, keyOf) {
    const groups = new Map();
    for (const item of items) (groups.get(keyOf(item)) ?? groups.set(keyOf(item), []).get(keyOf(item))).push(item);
    return groups;
  }
  const listed = (words) => new Intl.ListFormat("en").format(words);

  function dateText(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const sameYear = y === new Date().getFullYear();
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      month: "short", day: "numeric", year: sameYear ? undefined : "numeric",
    });
  }
  /* On the company's clock, for everyone the same */
  const whenText = (at) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: window.Kinds.ZONE });
  const timeText = (at) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: window.Kinds.ZONE });
  const dayText = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const sizeText = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

  function commentHtml(comment, names) {
    let from = 0;
    const parts = S.mentions(comment, names).map((m) => {
      const html = `${esc(comment.slice(from, m.at))}<b class="at">${esc(m.text)}</b>`;
      from = m.at + m.text.length;
      return html;
    });
    return parts.join("") + esc(comment.slice(from));
  }

  /* A month as a grid of days. `on(day)` gives the HTML of what is on one, and `add(day, spoken)` the attributes of the button
     with its number. On a phone it is a list of the days with something on them, so `none` is for when there are none. */
  const monthName = (month) => new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  function monthHtml(month, { now, on, add, none }) {
    const days = S.monthDays(month).map((day) => ({ day, html: on(day), at: new Date(`${day}T12:00:00`) }));
    return `<div class="week" aria-hidden="true">${days.slice(0, 7).map(({ at }) => `<span>${esc(at.toLocaleDateString(undefined, { weekday: "short" }))}</span>`).join("")}</div>
      ${days.some(({ day, html }) => html && day.startsWith(month)) ? "" : `<p class="blank phone-only">${esc(none)}</p>`}
      <ol class="month">${days.map(({ day, html, at }) => {
        const spoken = at.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
        const inside = `<span>${at.getDate()}</span><em>${esc(spoken)}</em>`;
        const attributes = add?.(day, esc(spoken));
        return `<li class="${[day.startsWith(month) ? "" : "outside", day === now ? "today" : "", html ? "" : "free"].join(" ")}">
          ${attributes ? `<button type="button" class="day" ${attributes}>${inside}</button>` : `<div class="day">${inside}</div>`}${html}</li>`;
      }).join("")}</ol>`;
  }

  /* A spreadsheet runs a cell that starts with one of these as a formula, so a quote goes in front. */
  const csvCell = (value) => `"${String(value).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  /* The mark at the start tells Excel that it is UTF-8. */
  const csv = (rows) => `\uFEFF${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
  function download(content, name, type) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([content], { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  /* The page is drawn anew on every change. This notes which control was in use, what was typed and not sent yet, and how
     far things were scrolled, and gives back a function that puts all of it back. */
  function remember(main) {
    const el = document.activeElement;
    const mark = main.contains(el) || el?.closest("#nav") ? ["data-move", "data-id", "data-filter", "data-keep", "data-act"].find((a) => el.hasAttribute(a)) : undefined;
    const again = mark && `[${mark}="${CSS.escape(el.getAttribute(mark))}"]${el.dataset.act && el.dataset.id ? `[data-act="${CSS.escape(el.dataset.act)}"]` : ""}`;
    const caret = mark && ["search", "textarea", "text"].includes(el.type) ? [el.selectionStart, el.selectionEnd] : null;
    /* Only what someone typed. The rest may be newer when it is drawn again. */
    const typed = [...main.querySelectorAll("[data-keep]")].filter((box) => box.value !== box.defaultValue).map((box) => [box.dataset.keep, box.value]);
    const scrolled = [...main.querySelectorAll("[data-scroll]")].map((box) => [box.dataset.scroll, box.scrollLeft, box.scrollTop]);
    const find = (name, value) => [...main.querySelectorAll(`[${name}]`)].find((box) => box.getAttribute(name) === value);
    return () => {
      for (const [key, value] of typed) {
        const box = find("data-keep", key);
        if (box && value) box.value = value;
      }
      for (const [key, left, top] of scrolled) {
        const box = find("data-scroll", key);
        if (box) [box.scrollLeft, box.scrollTop] = [left, top];
      }
      const back = again && ($(again, main) ?? $(`#nav ${again}`));
      back?.focus({ preventScroll: true });
      if (caret && back?.setSelectionRange) back.setSelectionRange(...caret);
    };
  }

  /* ---- A box to type in, with a list under it to pick from: with the arrow keys and Enter, or a tap ----
     `find(words)` gives the options, now or later, each with its `html`. `pick(option)` takes one. */
  function picker(box, list, { find, pick, wait = 150 }) {
    let found = [];
    let at = 0;
    let turn = 0;
    let timer;
    function draw() {
      list.innerHTML = found.map((o, i) => `<li role="option" id="${list.id}-${i}" aria-selected="${i === at}">${o.html}</li>`).join("");
      list.hidden = !found.length;
      if (list.classList.contains("found")) {
        /* Under its box, over everything else, whatever scrolls */
        const { left, bottom, width } = box.getBoundingClientRect();
        Object.assign(list.style, { left: `${left - 12}px`, top: `${bottom + 6}px`, width: `${Math.max(220, width + 24)}px` });
      }
      box.setAttribute("aria-expanded", found.length > 0);
      if (found.length) box.setAttribute("aria-activedescendant", `${list.id}-${at}`);
      else box.removeAttribute("aria-activedescendant");
      list.children[at]?.scrollIntoView({ block: "nearest" });
    }
    async function look() {
      const mine = (turn += 1);
      const result = await find(box.value);
      if (mine !== turn) return;
      found = result;
      at = 0;
      draw();
    }
    function close() {
      clearTimeout(timer);
      turn += 1;
      found = [];
      draw();
    }
    const take = (option) => {
      close();
      pick(option);
    };
    box.addEventListener("input", () => {
      clearTimeout(timer);
      if (wait) timer = setTimeout(look, wait);
      else look();
    });
    box.addEventListener("click", look);
    box.addEventListener("blur", close);
    box.addEventListener("keydown", (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!found.length) {
        if (event.key !== "ArrowDown") return;
        look();
      } else if (step) {
        at = (at + step + found.length) % found.length;
        draw();
      } else if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) take(found[at]);
      else if (event.key === "Escape") close();
      else return;
      event.preventDefault(); /* Without this, Escape would close the whole form, and Enter would send it. */
    });
    list.addEventListener("pointerdown", (event) => event.preventDefault()); /* Keeps the typing place */
    list.addEventListener("click", (event) => {
      const li = event.target.closest("li");
      if (li) take(found[[...list.children].indexOf(li)]);
    });
    return { look, close };
  }
  /* @ in a comment: who it could be */
  function mentions(box, list, names) {
    const typed = () => /(?:^|[^\p{L}\p{N}_])@([^@\n]{0,40})$/u.exec(box.value.slice(0, box.selectionStart))?.[1].toLowerCase();
    return picker(box, list, {
      wait: 0,
      find: () => {
        const start = typed();
        return start === undefined ? [] : names().filter((n) => ` ${n.toLowerCase()}`.includes(` ${start}`)).map((name) => ({ name, html: esc(name) }));
      },
      pick: ({ name }) => {
        const end = box.selectionStart;
        box.setRangeText(`@${name} `, end - typed().length - 1, end, "end");
        box.focus();
      },
    });
  }

  /* A table from a spreadsheet, as rows of words. It may be separated by commas, semicolons or tabs. */
  function parseCsv(text) {
    const words = text.replace(/^\uFEFF/, "");
    const first = words.split(/\r?\n/, 1)[0];
    const by = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [[""]];
    let quoted = false;
    for (let i = 0; i < words.length; i++) {
      const c = words[i];
      const row = rows.at(-1);
      if (quoted) {
        if (c !== '"') row[row.length - 1] += c;
        else if (words[i + 1] === '"') row[row.length - 1] += words[(i += 1)];
        else quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === by) row.push("");
      else if (c === "\n") rows.push([""]);
      else if (c !== "\r") row[row.length - 1] += c;
    }
    return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
  }

  window.UI = { groupBy, $, esc, plural, options, listed, dateText, whenText, timeText, dayText, sizeText, commentHtml, monthName, monthHtml, csv, parseCsv, download, remember, picker, mentions };
})();

/* The assistant: ask for a summary, what to do next, or a draft. It reads only what the person asking may see. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const { esc, whenText } = window.UI;
  const ABOUT = "Ask for a summary, what to do next, or a draft. It reads only what you may see, and sends nothing to anyone.";
  const URL = "/api/assistant";
  let busy = ""; /* The task being asked */
  const opened = new Map(); /* Answers someone opened or closed, so that they stay that way */

  /* Headings, lists and bold, and nothing else: none of the text is trusted */
  function written(text) {
    const bold = (line) => esc(line).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    const out = [];
    let list = "";
    let words = [];
    const close = () => {
      if (words.length) out.push(`<p>${words.join("<br>")}</p>`);
      if (list) out.push(`</${list}>`);
      [words, list] = [[], ""];
    };
    for (const line of String(text).split("\n")) {
      const heading = /^#{1,4}\s+(.*)$/.exec(line);
      const item = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.*)$/.exec(line);
      if (heading) {
        close();
        out.push(`<h3>${bold(heading[1])}</h3>`);
      } else if (item) {
        const tag = item[1] ? "ol" : "ul";
        if (list !== tag) {
          close();
          out.push(`<${tag}>`);
          list = tag;
        }
        out.push(`<li>${bold(item[2])}</li>`);
      } else if (!line.trim()) close();
      else {
        if (list) close();
        words.push(bold(line));
      }
    }
    close();
    return out.join("");
  }

  const find = (id) => D.load(URL).data?.answers.find((a) => a.id === Number(id));
  function answer(a, newest) {
    const task = K.ASSISTS.find((t) => t.key === a.task);
    const title = `${task?.name ?? a.task}${a.subject ? `: ${a.subject}` : ""}`;
    const by = a.byAi ? `<span class="chip tone-look" title="${esc(a.model)}">Written by AI</span>` : '<span class="chip">From the records</span>';
    const buttons = [
      a.task === "email" && K.canAdd(D.app.me, "messages") && D.button("assist-draft", "Save as a draft email", { id: a.id }, "primary"),
      D.button("assist-copy", "Copy", { id: a.id }), D.button("assist-delete", "Delete", { id: a.id }),
    ];
    return `<details class="answer" data-answer="${a.id}"${opened.get(a.id) ?? newest ? " open" : ""}><summary><h2>${esc(title)}</h2>${by}<span class="quiet-text">${esc(whenText(a.at))}</span></summary>
      <div class="written">${a.problem ? `<p class="alert">${esc(a.problem)}</p>` : ""}${a.focus ? `<p class="quiet-text">You asked it to look at: ${esc(a.focus)}</p>` : ""}${written(a.body)}</div>
      <div class="actions">${buttons.filter(Boolean).join("")}</div></details>`;
  }

  function state({ ai, choose }) {
    const words = ai.on ? `AI writing is on. ${ai.left} of ${ai.limit} AI answers are left today, for everyone together.`
      : `Answers are worded from your records. AI writing is off${!ai.key ? ": the server has no key for it yet." : !ai.model ? " until a model is chosen." : ": its limit for the day is 0."}`;
    return `<p class="assist-state">${esc(words)}${choose && ai.key ? ` <button type="button" class="link" data-act="assist-model">${ai.model ? "Change the model" : "Choose a model"}</button>` : ""}</p>`;
  }
  const tasks = () => `<ul class="asks">${K.ASSISTS.filter((task) => K.canAssist(D.app.me, task)).map((task) => `<li><button type="button" data-act="assist" data-id="${task.key}"${busy ? " disabled" : ""}>
    <b>${esc(task.name)}</b>${busy === task.key ? "<span>Working on it…</span>" : `<span class="what">${esc(task.about)}</span>`}</button></li>`).join("")}</ul>`;

  function view() {
    return `${D.head("Assistant", ABOUT)}${D.withData(URL, (data) => `${tasks()}${state(data)}${data.answers.length
      ? `<div class="answers">${data.answers.map((a, i) => answer(a, i === 0)).join("")}</div>` : '<p class="blank">Nothing asked yet. Pick one above.</p>'}`)}`;
  }
  D.area("assistant", "", [{ key: "ask", name: "Assistant", view, can: (me) => K.ASSISTS.some((task) => K.canAssist(me, task)) }]);
  document.addEventListener("toggle", (event) => {
    const id = Number(event.target.dataset?.answer);
    if (id) opened.set(id, event.target.open);
  }, true);

  /* A new answer can be out of sight below the tasks. It is there once the list has been fetched again. */
  function reveal(id, tries = 40) {
    const el = document.querySelector(`[data-answer="${id}"]`);
    if (!el) return tries && setTimeout(() => reveal(id, tries - 1), 100);
    if (el.getBoundingClientRect().top > innerHeight / 2) el.scrollIntoView({ block: "start" });
  }
  async function run(key, values) {
    busy = key;
    D.app.render();
    const res = await D.send("POST", URL, { task: key, ...values });
    busy = "";
    if (res.ok) {
      opened.clear();
      if (res.problem) D.app.toast(res.problem);
      reveal(res.id);
    }
    D.app.render();
    return res;
  }
  /* What has to be chosen first, and with an AI, what to look at */
  function fields(task, on) {
    const { choice, text, ref } = K.fields;
    const list = {
      contact: [{ ...ref("To whom", "contacts", { required: true }), name: "contactId" }, { ...choice("What for", K.PURPOSES, { required: true, pills: true }), name: "purpose" },
        { ...text("Something only about them", { max: 300, wide: "full", placeholder: "Like: I saw your new branch in Mandaue." }), name: "about" }],
      meeting: [{ ...ref("Which meeting", "meetings", { required: true }), name: "meetingId" }],
    }[task.asks] ?? [];
    return on ? [...list, { ...text("Anything to look at in particular", { max: 500, wide: "full" }), name: "focus" }] : list;
  }

  Object.assign(D.actions, {
    assist: (el) => {
      const task = K.ASSISTS.find((t) => t.key === el.dataset.id);
      const on = D.load(URL).data?.ai.on;
      const wanted = fields(task, on);
      if (!wanted.length) return run(task.key, {}).then((res) => !res.ok && D.app.toast(res.error));
      D.ask({
        heading: "Ask the assistant", name: task.name, fields: wanted, button: "Ask", base: { purpose: "intro" },
        words: on ? "The AI gets the names and numbers this answer needs, as far as you may see them, without email addresses or phone numbers. It can take a minute." : task.about,
        send: async (values) => {
          const submit = document.querySelector("#step-dialog [type=submit]");
          submit.textContent = "Working on it…";
          const res = await run(task.key, values);
          submit.textContent = "Ask";
          return res;
        },
      });
    },
    "assist-model": async () => {
      const res = await D.send("GET", `${URL}/models`);
      if (!res.ok || res.problem) return D.app.toast(res.error ?? res.problem);
      D.ask({
        heading: "For everyone", name: "The AI that writes", button: "Save",
        words: "Each AI answer is paid for on the account of the AI service. A larger model writes better and costs more. Off: answers are worded from the records only.",
        fields: [{ ...K.fields.choice("Model", [["", "Off"], ...res.models.map((m) => [m.id, m.name])]), name: "model", wide: "full" }],
        base: { model: res.model },
        send: async (values) => {
          const saved = await D.send("POST", `${URL}/model`, values);
          if (saved.ok) D.app.render();
          return saved;
        },
      });
    },
    "assist-copy": async (el) => {
      const found = find(el.dataset.id);
      if (!found) return;
      const done = await navigator.clipboard.writeText(found.body).then(() => true, () => false);
      D.app.toast(done ? "Copied." : "The browser did not let it be copied. Select the text instead.");
    },
    "assist-delete": (el) => D.sendOrSay("DELETE", `${URL}/${el.dataset.id}`),
    "assist-draft": async (el) => {
      const res = await D.send("POST", `${URL}/${el.dataset.id}/draft`);
      if (!res.ok) return D.app.toast(res.error);
      location.hash = D.hrefOf("messages", res.id);
    },
  });
})();

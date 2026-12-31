/* The page behind a client's link: their requests, writing back, pictures, and how it went. The link is the key, so it
   goes with each request in a header, and nowhere else. */
(function () {
  "use strict";
  const view = document.querySelector("#view");
  const about = document.querySelector("#about");
  const said = document.querySelector("#said");
  const MOST = 3 * 1024 * 1024; /* A picture, as the server takes it */
  const PRIORITY = { urgent: ["Urgent", "bad"], high: ["Important", "warn"], normal: ["Normal", ""], low: ["A question", ""] };
  const TONE = { Received: "warn", "We have it": "go", "Being looked into": "go", "Being fixed": "look", "Being checked": "look", Solved: "good", Closed: "" };

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const when = (at) => new Date(at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const chip = (words, tone) => `<span class="chip${tone ? ` tone-${tone}` : ""}">${esc(words)}</span>`;
  const place = () => {
    const [token = "", at = ""] = location.hash.slice(1).split("/");
    return { token, at };
  };
  const go = (at) => (location.hash = at ? `${place().token}/${at}` : place().token);
  /* The name they typed, kept on their own device only */
  const kept = () => {
    try {
      return localStorage.getItem("help-name") ?? "";
    } catch {
      return "";
    }
  };
  const keep = (name) => {
    try {
      localStorage.setItem("help-name", name);
    } catch {
      /* Private windows do not keep it; they type it again. */
    }
  };
  function say(words, bad) {
    said.textContent = words;
    said.className = `said${bad ? " bad" : ""}`;
  }

  async function api(method, path = "", body) {
    const json = body !== undefined && !(body instanceof Blob);
    try {
      const res = await fetch(`/api/help${path}`, { method, headers: { Authorization: `Bearer ${place().token}`, ...(json ? { "Content-Type": "application/json" } : {}) }, body: json ? JSON.stringify(body) : body });
      if (method === "GET" && res.ok && path.includes("/files/")) return { ok: true, blob: await res.blob() };
      const data = await res.json().catch(() => ({}));
      return { ...data, ok: res.ok, status: res.status, error: data.error ?? (res.ok ? "" : "That did not work. Try again.") };
    } catch {
      return { ok: false, error: "That did not work. Check that you are connected, then try again." };
    }
  }

  /* A large photo is made smaller before it is sent. */
  async function smaller(file) {
    if (file.size <= MOST) return file;
    const image = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const made = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    return Object.assign(made, { name: file.name.replace(/\.[^.]*$/, ".jpg") });
  }
  async function sendPictures(id, files) {
    for (const file of files) {
      let picture;
      try {
        picture = await smaller(file);
      } catch {
        return { ok: false, error: `"${file.name}" is not a picture we can read.` };
      }
      const res = await api("POST", `/${id}/files?name=${encodeURIComponent(picture.name ?? file.name)}`, picture);
      if (!res.ok) return res;
    }
    return { ok: true };
  }

  /* Sends a form once, and says what went wrong under it. */
  function sends(form, work) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("[type=submit]");
      const error = form.querySelector(".field-error");
      button.disabled = true;
      error.textContent = "";
      const res = await work(new FormData(form));
      button.disabled = false;
      if (!res.ok) {
        error.textContent = res.error;
        if (res.field) form.elements[res.field]?.focus?.();
      }
    });
  }

  async function list() {
    const res = await api("GET");
    if (!res.ok) return fail(res.error);
    about.textContent = `For ${res.company}. Tell ${res.from} what is wrong, and follow it here.`;
    view.innerHTML = `<div class="list-bar"><h2>Your requests</h2><button type="button" class="btn primary" data-go="new">Report a problem</button></div>
      ${res.tickets.length ? `<ul class="requests">${res.tickets.map((t) => `<li><button type="button" data-go="${t.id}"><b>#${t.id} ${esc(t.title)}</b>${chip(t.state, TONE[t.state])}<small>${esc(PRIORITY[t.priority]?.[0] ?? "")}, ${esc(when(t.openedAt))}</small></button></li>`).join("")}</ul>`
        : '<p class="blank">Nothing yet. Report the first problem, or ask a question.</p>'}`;
    priorities = res.priorities;
  }

  let priorities;
  async function form() {
    if (!priorities) {
      const res = await api("GET");
      if (!res.ok) return fail(res.error);
      about.textContent = `For ${res.company}. Tell ${res.from} what is wrong, and follow it here.`;
      priorities = res.priorities;
    }
    view.innerHTML = `<button type="button" class="back" data-go="">All requests</button>
      <form class="sheet-form" novalidate><h2>What is wrong?</h2>
        <label>In a few words <input name="title" maxlength="160" required /></label>
        <label>What happens, and what you expected <textarea name="about" rows="5" maxlength="5000"></textarea></label>
        <fieldset><legend>How much does it stop you?</legend>${priorities.map(([key, words]) => `<label class="choice"><input type="radio" name="priority" value="${key}"${key === "normal" ? " checked" : ""} /> ${esc(words)}</label>`).join("")}</fieldset>
        <label>Your name <input name="name" maxlength="120" autocomplete="name" value="${esc(kept())}" required /></label>
        <label>Your email, if we may write there <input name="email" type="email" maxlength="200" autocomplete="email" /></label>
        <label>Pictures of the screen, if you have them <input name="pictures" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple /></label>
        <p class="field-error" role="alert"></p>
        <div class="actions"><button type="submit" class="btn primary">Send</button></div></form>`;
    const sheet = view.querySelector("form");
    sends(sheet, async (data) => {
      const files = [...sheet.elements.pictures.files].slice(0, 5);
      const res = await api("POST", "", { title: data.get("title"), about: data.get("about"), priority: data.get("priority"), name: data.get("name"), email: data.get("email") });
      if (!res.ok) return res;
      keep(data.get("name"));
      const sent = await sendPictures(res.id, files);
      say(sent.ok ? "Sent. We will answer here." : `Sent, but a picture was not: ${sent.error}`, !sent.ok);
      go(String(res.id));
      return { ok: true };
    });
    sheet.elements.title.focus();
  }

  async function ticket(id) {
    const res = await api("GET", `/${id}`);
    if (!res.ok) return fail(res.error);
    const solved = ["Solved", "Closed", "Being checked"].includes(res.state);
    const rate = (res.state === "Solved" || res.state === "Closed") && !res.score;
    view.innerHTML = `<button type="button" class="back" data-go="">All requests</button>
      <section class="request-head"><h2>#${res.id} ${esc(res.title)}</h2><p class="request-meta">${chip(res.state, TONE[res.state])}<span>${esc(PRIORITY[res.priority]?.[0] ?? "")}</span><span>Sent ${esc(when(res.openedAt))}</span></p></section>
      ${res.about ? `<ul class="thread"><li>${esc(res.about)}<small>What you told us</small></li></ul>` : ""}
      ${res.messages.length ? `<h2>Messages</h2><ul class="thread">${res.messages.map((m) => `<li class="${m.ours ? "ours" : ""}">${esc(m.body)}<small>${esc(m.by)}, ${esc(when(m.at))}</small></li>`).join("")}</ul>` : ""}
      ${res.files.length ? `<h2>Pictures and files</h2><ul class="pictures">${res.files.map((f) => `<li><button type="button" data-file="${f.id}" data-name="${esc(f.name)}">${esc(f.name)}</button></li>`).join("")}</ul>` : ""}
      ${rate ? `<form class="sheet-form" data-form="rate" novalidate><fieldset><legend>How did we do?</legend><div class="stars">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="score" value="${n}" />${n}</label>`).join("")}</div></fieldset>
        <p>1 is bad, 5 is very good.</p><label>Anything to add <textarea name="words" rows="2" maxlength="1000"></textarea></label><p class="field-error" role="alert"></p><div class="actions"><button type="submit" class="btn primary">Send the rating</button></div></form>` : res.score ? `<p class="blank thin">You rated this ${res.score} of 5. Thank you.</p>` : ""}
      <form class="sheet-form" data-form="reply" novalidate><h2>Write back</h2>
        <label>Your name <input name="name" maxlength="120" autocomplete="name" value="${esc(kept())}" required /></label>
        <label>Message <textarea name="body" rows="4" maxlength="4000" required></textarea></label>
        ${solved ? '<label class="choice"><input type="checkbox" name="again" /> It is not solved yet</label>' : ""}
        <label>Add a picture <input name="pictures" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple /></label>
        <p class="field-error" role="alert"></p>
        <div class="actions"><button type="submit" class="btn primary">Send</button></div></form>`;
    const reply = view.querySelector('[data-form="reply"]');
    sends(reply, async (data) => {
      const files = [...reply.elements.pictures.files].slice(0, 5);
      const body = data.get("body").trim();
      const out = body || !files.length ? await api("POST", `/${res.id}/reply`, { name: data.get("name"), body, again: data.get("again") === "on" }) : { ok: true };
      if (!out.ok) return out;
      keep(data.get("name"));
      const sent = await sendPictures(res.id, files);
      say(sent.ok ? "Sent." : sent.error, !sent.ok);
      await ticket(res.id);
      return { ok: true };
    });
    const rating = view.querySelector('[data-form="rate"]');
    if (rating) {
      sends(rating, async (data) => {
        const out = await api("POST", `/${res.id}/rate`, { score: Number(data.get("score")), words: data.get("words") });
        if (!out.ok) return out;
        say("Thank you.");
        await ticket(res.id);
        return { ok: true };
      });
    }
  }

  function fail(words) {
    about.textContent = "This page opens with the link we sent you.";
    view.innerHTML = `<p class="blank">${esc(words)}</p>`;
  }

  view.addEventListener("click", async (event) => {
    const to = event.target.closest("[data-go]");
    if (to) {
      say("");
      return go(to.dataset.go);
    }
    const file = event.target.closest("[data-file]");
    if (!file) return;
    const res = await api("GET", `/${place().at}/files/${file.dataset.file}`);
    if (!res.ok) return say(res.error, true);
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(res.blob), download: file.dataset.name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });

  function route() {
    const { token, at } = place();
    if (!token) return fail("There is no key in this address. Open the whole link we sent you.");
    window.scrollTo(0, 0);
    if (at === "new") return form();
    if (/^\d+$/.test(at)) return ticket(at);
    return list();
  }
  window.addEventListener("hashchange", route);
  route();
})();

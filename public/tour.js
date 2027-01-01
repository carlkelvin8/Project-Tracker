/* The first-visit guide: one part of the page at a time, with an arrow to it. It shows once for each person in a
   browser, and again from "Show the guide" at the bottom of the menu. */
(function () {
  "use strict";
  const STEPS = [
    ["", "Welcome to the tracker", "A short guide to where things are. Press Next, or Skip to close it."],
    ['#nav a[href="#/"]', "Overview", "Start here: what is overdue, what is due soon, and how far each project is."],
    ['#nav a[data-area="dashboard"]', "Dashboard", "The company's numbers: sales, money, projects and support."],
    ["main .first [data-act=new-project], #nav [data-act=new-project]", "Add a project", "Make a project, then break it into tasks and move them from To do to Done."],
    ['#nav a[href="#/mine"]', "My tasks", "Everything that is yours and not done yet."],
    ['#nav a[href="#/calendar"]', "Calendar", "Due dates by month. Choose a day to add a task on it."],
    ['#nav [data-group="Company"] summary', "Company and more", "News, team, goals, reports, sales, delivery and finance are in these groups."],
    [".seek", "Search", "Find anything. You can also press Ctrl K."],
    ["#bell", "Notifications", "Tasks given to you, mentions and reminders show here."],
    ["#side-foot #show-guide", "That is all", "You can open this guide again here."],
    /* On a phone, the menu is behind one button. */
    [".more", "Menu", "Everything else is in this menu."],
  ];
  const dialog = document.createElement("dialog");
  dialog.className = "tour";
  dialog.setAttribute("aria-labelledby", "tour-title");
  dialog.innerHTML = `<div class="tour-ring"></div>
    <svg class="tour-arrow" aria-hidden="true"><path class="line" /><path class="tip" /></svg>
    <div class="tour-card"><small></small><h2 id="tour-title"></h2><p aria-live="polite"></p>
      <div><button type="button" class="btn quiet" data-tour="skip">Skip</button>
      <button type="button" class="btn quiet" data-tour="back">Back</button>
      <button type="button" class="btn primary" data-tour="next">Next</button></div></div>`;
  document.body.append(dialog);
  const $ = (selector) => dialog.querySelector(selector);
  /* The first of the choices, in this order, that is on the screen */
  const shown = (selectors) => selectors.split(", ").flatMap((one) => [...document.querySelectorAll(one)]).find((el) => el.getClientRects().length);
  let steps = [];
  let at = 0;

  function place() {
    const [selector, title, words] = steps[at];
    const target = selector ? shown(selector) : null;
    target?.scrollIntoView({ block: "nearest" });
    $("small").textContent = `${at + 1} of ${steps.length}`;
    $("h2").textContent = title;
    $("p").textContent = words;
    $('[data-tour="back"]').hidden = at === 0;
    $('[data-tour="skip"]').hidden = at === steps.length - 1;
    $('[data-tour="next"]').textContent = at === steps.length - 1 ? "Done" : "Next";
    dialog.classList.toggle("centered", !target);
    const card = $(".tour-card");
    if (!target) return void (card.style.left = card.style.top = "");
    const r = target.getBoundingClientRect();
    Object.assign($(".tour-ring").style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
    const { offsetWidth: w, offsetHeight: h } = card;
    const within = (value, most) => Math.max(12, Math.min(value, most - 12));
    /* Beside the target where there is room, and otherwise under or over it */
    const beside = r.right + 90 + w < innerWidth;
    const below = r.bottom + 70 + h < innerHeight;
    const left = within(beside ? r.right + 90 : r.left + r.width / 2 - w / 2, innerWidth - w);
    const top = within(beside ? r.top + r.height / 2 - h / 2 : below ? r.bottom + 70 : r.top - 70 - h, innerHeight - h);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    /* The arrow runs from the card to just outside the ring. */
    const x = r.left + r.width / 2;
    const [x1, y1, x2, y2] = beside
      ? [left, top + h / 2, r.right + 12, r.top + r.height / 2]
      : below ? [left + w / 2, top, x, r.bottom + 12] : [left + w / 2, top + h, x, r.top - 12];
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const wing = (turn) => `${x2 - 14 * Math.cos(angle + turn)} ${y2 - 14 * Math.sin(angle + turn)}`;
    $(".line").setAttribute("d", `M${x1} ${y1} L${x2} ${y2}`);
    $(".tip").setAttribute("d", `M${wing(0.5)} L${x2} ${y2} L${wing(-0.5)}`);
  }

  const key = () => `izipcore-tour:${document.getElementById("who").textContent}`;
  function start() {
    /* Only parts that are on this page now: rights and screen size decide what is. */
    steps = STEPS.filter(([selector]) => !selector || shown(selector));
    at = 0;
    localStorage.setItem(key(), "seen"); /* Once is enough, also if the page is closed halfway */
    dialog.showModal();
    place();
  }
  dialog.addEventListener("click", (event) => {
    const act = event.target.dataset.tour;
    if (!act) return;
    if (act === "skip" || (act === "next" && at === steps.length - 1)) return dialog.close();
    at += act === "next" ? 1 : -1;
    place();
  });
  addEventListener("resize", () => dialog.open && place());
  document.querySelector('#show-guide').addEventListener("click", start);

  /* Once signed in, and the menu is drawn */
  const ready = () => !document.body.classList.contains("gated") && document.querySelector("#nav a");
  const watch = new MutationObserver(() => {
    if (!ready()) return;
    watch.disconnect();
    if (!localStorage.getItem(key())) start();
  });
  watch.observe(document.getElementById("nav"), { childList: true });
})();

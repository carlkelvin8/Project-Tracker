/* The portfolio of products and the roadmap over them. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const { esc, plural, dateText } = window.UI;

  /* ---- A year at a time: a row for each product, a column for each quarter ---- */
  const quarterOf = (day) => Math.floor((Number(day.slice(5, 7)) - 1) / 3);
  function roadmapView({ query }) {
    const url = `/api/more/roadmap${query.has("year") ? `?year=${encodeURIComponent(query.get("year"))}` : ""}`;
    const { year } = D.load(url).data ?? {};
    const turn = (to) => `<button type="button" class="btn quiet" data-act="roadmap-year" data-id="${to}">${to}</button>`;
    return `${D.head(`Roadmap${year ? ` ${year}` : ""}`, "What is planned for each product, by quarter. The dates come from its milestones and its planned launch.", year ? `${turn(year - 1)}${turn(year + 1)}` : "")}
      ${D.withData(url, ({ products, milestones }) => {
        if (!products.length) return '<p class="blank">There are no products yet. Add them under Portfolio.</p>';
        const now = K.today().startsWith(String(year)) ? quarterOf(K.today()) : -1;
        const state = K.KINDS.milestones.fields.status;
        const mark = (m) => `<li class="tone-${state.of.find(([key]) => key === m.status)[2] ?? ""}${m.status !== "done" && m.due && m.due < K.today() ? " late" : ""}"><a href="${D.hrefOf("milestones", m.id)}">${esc(m.title)}</a>
          <small>${m.status === "done" ? "Reached" : m.due ? esc(dateText(m.due)) : "No date"}</small></li>`;
        const row = (p) => {
          const own = milestones.filter((m) => m.productId === p.id);
          const cell = (q) => {
            const here = own.filter((m) => m.due && quarterOf(m.due) === q);
            const launch = p.launchOn?.startsWith(String(year)) && quarterOf(p.launchOn) === q;
            const html = `${here.map(mark).join("")}${launch ? `<li class="launch"><b>${p.status === "launched" ? "Launched" : "Launch"}</b> <small>${esc(dateText(p.launchOn))}</small></li>` : ""}`;
            return `<td class="${q === now ? "now" : ""}" data-label="Q${q + 1}"${html ? "" : ' data-none=""'}>${html ? `<ul>${html}</ul>` : ""}</td>`;
          };
          const later = own.filter((m) => !m.due).length;
          return `<tr><th scope="row"><a href="${D.hrefOf("products", p.id)}">${p.rank ? `<i>${p.rank}</i>` : ""}${esc(p.name)}</a>${D.chip(K.KINDS.products.fields.status, p.status)}
            ${p.first ? `<small>${p.firstDone} of ${p.first} in the first version done</small>` : ""}${later ? `<small>${plural(later, "milestone")} without a date</small>` : ""}</th>${[0, 1, 2, 3].map(cell).join("")}</tr>`;
        };
        return `<div class="sheet-box" tabindex="0" role="region" aria-label="Roadmap" data-scroll="roadmap"><table class="list roadmap"><thead><tr><th scope="col">Product</th>${[1, 2, 3, 4].map((q) => `<th scope="col">Q${q} ${year}${q - 1 === now ? " <small>now</small>" : ""}</th>`).join("")}</tr></thead>
          <tbody>${products.map(row).join("")}</tbody></table></div>`;
      })}`;
  }

  /* ---- A product's page ---- */
  D.more.launches = {
    partTools: ({ usual, row }) => (usual ? `<button type="button" class="btn quiet" data-act="usual-launch" data-id="${row.id}">Add the usual ones</button>` : ""),
  };
  D.area("products", "Delivery", [
    { key: "products", kind: "products", name: "Portfolio" }, { key: "roadmap", name: "Roadmap", view: roadmapView },
    { key: "features", kind: "features" }, { key: "studies", kind: "studies", name: "Research" }, { key: "offers", kind: "offers" },
  ]);
  Object.assign(D.actions, {
    "roadmap-year": (el) => D.adjust({ year: el.dataset.id }),
    "usual-launch": async (el) => {
      const res = await D.sendOrSay("POST", "/api/more/launches", { product: Number(el.dataset.id) });
      if (res.ok) D.app.toast(`${plural(res.added, "item")} added. Give each to someone.`);
    },
  });
})();

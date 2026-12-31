/* Profit sharing: one's own part, the rules in force, and each share-out with how every amount in it comes about. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { esc, plural, dateText } = window.UI;
  const { button } = D;

  const money = (n) => K.peso(n ?? 0);
  const going = (n) => money(n ? -n : 0);
  const pool = (key) => K.label(K.POOLS, key);
  const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
  const cutFrom = (of) => (of === "gross" ? "gross revenue" : "net profit");
  const listing = (heading, rows, none = "") => `<section class="part"><div class="head"><h2>${esc(heading)}</h2></div>${rows.length ? `<ul class="points">${rows.join("")}</ul>` : `<p class="blank thin">${esc(none)}</p>`}</section>`;
  const terms = (plan) => `Pools are cut from ${cutFrom(plan.basis)}${plan.commission ? `, after ${plan.commission}% commission on ${cutFrom(plan.commissionOn)}` : ""}. Paid within ${plural(plan.payoutDays, "day")} of approval.`;

  /* ---- The percent of each pool ---- */
  D.editors.shares = {
    html: (value) => `<div class="shares"><ul>${K.SHARE_POOLS.map((key) => `<li><label for="share-${key}">${esc(pool(key))}</label>
        <input id="share-${key}" type="text" inputmode="decimal" data-pool="${key}" value="${esc(value?.[key] ?? "")}" placeholder="0" autocomplete="off" /><span aria-hidden="true">%</span></li>`).join("")}</ul>
      <p class="shares-total">Together <b data-total></b></p></div>`,
    read: (el) => Object.fromEntries([...el.querySelectorAll("[data-pool]")].map((box) => [box.dataset.pool, box.value.trim() ? Number(box.value.replace("%", "").trim()) : 0])),
    start: (el) => {
      const total = () => {
        const sum = [...el.querySelectorAll("[data-pool]")].reduce((n, box) => n + Math.round((Number(box.value.replace("%", "")) || 0) * 100), 0) / 100;
        const out = el.querySelector("[data-total]");
        out.textContent = `${sum}%`;
        out.classList.toggle("off", sum !== 100);
      };
      el.addEventListener("input", total);
      total();
    },
  };
  const bars = (shares) => `<ul class="split">${K.SHARE_POOLS.filter((key) => shares?.[key]).map((key) => `<li><span>${esc(pool(key))}</span><i aria-hidden="true"><b style="width:${Number(shares[key])}%"></b></i><strong>${Number(shares[key])}%</strong></li>`).join("")}</ul>`;
  K.KINDS.pay_plans.fields.shares.show = bars;

  D.more.pay_plans = {
    top: ({ row, approving }) => {
      if (row.status === "draft") return `<div class="next"><p><b>${esc(terms(row))}</b></p></div>`;
      if (!approving) return `<p class="quiet-text">${esc(terms(row))}</p>`;
      const others = approving.others.map(D.personName).filter(Boolean);
      const need = 2 - approving.given;
      const words = others.length >= need ? `${others.join(" or ")} can approve.` : "Only one person can approve now. Give the CEO and the CFO positions to two different people.";
      return `<div class="next"><p><b>${approving.given} of 2 approvals.</b> ${esc(words)}</p></div><p class="quiet-text">${esc(terms(row))}</p>`;
    },
    buttons: ({ row }) => (row.status !== "draft" && K.level(D.app.me, "pay") >= 2 ? button("copy-plan", "Copy to a new draft", { id: row.id }, "outline") : ""),
  };

  /* ---- A share-out: from what came in to what each pool gets ---- */
  function statement(row) {
    const lines = row.breakdown ?? [];
    const commission = lines.find((l) => l.pool === "commission");
    const note = (l) => {
      if (l.pool === "company") return "";
      if (!l.people) return "No one listed, so it stays with the company";
      return `${people(l.people)}${l.amount > l.given ? `, ${money(l.amount - l.given)} left by rounding stays with the company` : ""}`;
    };
    const line = (name, amount, small = "", sum = false) => `<tr${sum ? ' class="sum"' : ""}><th scope="row">${esc(name)}${small ? `<small>${esc(small)}</small>` : ""}</th><td class="num">${esc(amount)}</td></tr>`;
    return `<div class="sheet-box" tabindex="0" role="region" aria-label="How it is shared"><table class="list statement"><thead><tr><th scope="col">How it is shared</th><th scope="col" class="num">Amount</th></tr></thead><tbody>
      ${line("Collected from the project", money(row.revenue))}
      ${line("Costs charged to the project", going(row.expenses))}
      ${commission ? line(`Commission, ${commission.percent}% of ${cutFrom(commission.of)}`, money(commission.amount), note(commission)) : ""}
      ${line("Cut into pools", money(row.base), lines.some((l) => l.of === "gross" && l.pool !== "commission") ? "From gross revenue, after commission" : "After costs and commission", true)}
      ${lines.filter((l) => l.pool !== "commission").map((l) => line(`${pool(l.pool)}, ${l.percent}%`, money(l.amount), note(l))).join("")}
      ${line("Left for the company after all of it", money(row.kept), "", true)}
    </tbody></table></div>`;
  }
  D.more.pay_runs = {
    top: (data) => {
      const { row, mine, stale, missing } = data;
      const keeper = K.level(D.app.me, "pay") >= 2;
      return `${mine ? `<div class="next"><p><b>Your part: ${esc(money(mine))}</b></p></div>` : ""}
        ${stale ? `<div class="next late"><p>More has come in or gone out since this was counted.</p>${keeper ? `<div class="actions">${button("step", "Count the money again", { kind: "pay_runs", id: row.id, step: "recount" })}</div>` : ""}</div>` : ""}
        ${missing?.length ? `<div class="next late"><p><b>No signed agreement</b> yet with ${esc(missing.join(", "))}. They cannot be paid until there is one.</p><div class="actions"><a class="btn quiet" href="#/pay/pay_agreements">Agreements</a></div></div>` : ""}
        ${row.status === "draft" && !row.payeeIds?.length ? '<div class="next"><p><b>Who worked on it?</b> Use Suggest people, or add each person below with their pool and weight.</p></div>' : ""}
        ${statement(row)}`;
    },
    sections: ({ counted }) => {
      if (!counted) return "";
      const rows = (list, path) => list.map((x) => `<li><a href="${D.hrefOf(path, x.id)}">${esc(x.title || "Untitled")}</a><span>${esc(x.day ? dateText(x.day) : "")}${x.status === "reversed" ? ", reversed since" : ""}</span><span>${esc(money(x.amount))}</span></li>`);
      return `${listing("Payments counted", rows(counted.payments, "payments"), "Nothing collected from this project up to that day that is not shared already.")}
        ${listing("Costs counted", rows(counted.expenses, "expenses"), "No costs charged to this project.")}`;
    },
  };

  D.more.pay_agreements = {
    top: ({ row, files }) => (row.status === "draft" && !files.length ? '<div class="next"><p><b>Attach the signed copy</b> under Signed copy, then mark it as signed.</p></div>' : ""),
  };

  /* ---- The first page ---- */
  function overviewView() {
    const level = K.level(D.app.me, "pay");
    const actions = level >= 2 ? button("new-record", "New share-out", { kind: "pay_runs" }, "primary") : "";
    return `${D.head("Profit sharing", "What you are owed and paid, the rules in force, and what waits to be approved.", actions)}
      ${D.withData("/api/more/pay-overview", ({ mine, agreed, plans, manage }) => {
        const total = (list) => list.reduce((n, p) => n + p.amount, 0);
        const owed = mine.filter((p) => p.status === "due");
        const paid = mine.filter((p) => p.status === "paid");
        const tiles = [
          { name: "Owed to you", value: total(owed), format: "money", words: owed.length ? `Next due ${dateText(owed.map((p) => p.dueOn).sort()[0])}` : "" },
          { name: "Paid to you", value: total(paid), format: "money", words: paid.length ? plural(paid.length, "payout") : "" },
          ...(manage ? [{ name: "Owed to everyone", value: total(manage.due), format: "money", words: plural(manage.due.length, "payout"), href: "#/pay/pay_payouts?status=due" },
            { name: "Waiting for approval", value: manage.waiting.length, words: "Plans and share-outs" }] : []),
        ];
        const mineRow = (p) => `<li><a href="${D.hrefOf("pay_payouts", p.id)}">${esc(p.title)}</a><span>${p.status === "paid" ? `Paid ${esc(dateText(p.paidOn))}` : `Due ${esc(dateText(p.dueOn))}`}</span><span>${esc(money(p.amount))}</span></li>`;
        return `<dl class="tiles blueprint">${tiles.map((tile) => C.tile(tile)).join("")}</dl>
          ${!agreed && mine.length ? '<div class="next late"><p><b>There is no signed agreement recorded for you.</b> Nothing can be paid until there is one.</p></div>' : ""}
          ${listing("Your payouts", mine.map(mineRow), "Nothing yet. What you get from a share-out shows here once it is approved.")}
          ${manage?.waiting.length ? listing("Waiting for approval", manage.waiting.map((w) => `<li><a href="${D.hrefOf(w.kind, w.id)}">${esc(w.title)}</a><span>${esc(K.KINDS[w.kind].one)}</span></li>`)) : ""}
          ${manage?.unshared.length && level >= 2 ? listing("Collected and not shared yet", manage.unshared.map((p) => `<li><a href="#/finance/payments?projectId=${encodeURIComponent(p.id)}">${esc(p.name)}</a><span>${esc(money(p.amount))}</span>${button("new-record", "Share it out", { kind: "pay_runs", preset: JSON.stringify({ projectId: p.id }) })}</li>`)) : ""}
          <section class="part"><div class="head"><h2>Rules in force</h2></div>${plans.length ? `<div class="plans">${plans.map((p) => `<article><h3><a href="${D.hrefOf("pay_plans", p.id)}">${esc(p.title)}</a></h3><p class="quiet-text">${esc(terms(p))}</p>${bars(p.shares)}</article>`).join("")}</div>`
            : `<p class="blank thin">${esc(level >= 2 ? "No plan is approved yet. Write one under Sharing plans and ask two executives to approve it." : "No plan is approved yet, so nothing is shared out.")}</p>`}</section>`;
      })}`;
  }

  D.area("pay", "Money", [
    { key: "overview", name: "Overview", view: overviewView, can: () => true },
    { key: "pay_runs", kind: "pay_runs", name: "Share-outs" },
    { key: "pay_payouts", kind: "pay_payouts", name: "Payouts" },
    { key: "pay_agreements", kind: "pay_agreements", name: "Agreements" },
    { key: "pay_plans", kind: "pay_plans", name: "Sharing plans" },
  ]);

  Object.assign(D.actions, {
    "copy-plan": (el) => {
      const row = D.rowInSight("pay_plans", Number(el.dataset.id));
      const { basis, commission, commissionOn, payoutDays, shares, about } = row;
      D.openForm("pay_plans", undefined, { preset: { title: `${row.title} (copy)`.slice(0, 120), basis, commission, commissionOn, payoutDays, shares, about } });
    },
  });
})();

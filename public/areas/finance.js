/* Money: how it stands, the lines of an invoice and the invoice as paper, profit and loss, and the months ahead. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { esc, plural, dateText } = window.UI;
  const { button } = D;

  const money = (n) => K.peso(n ?? 0);
  const going = (n) => money(n ? -n : 0); /* Money going out, and plain zero when none does */
  const keeper = (me) => K.level(me, "finance") >= 2;
  const monthName = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  /* A row is [its name, ...amounts], already safe to show; one with `sum` adds up those above it. */
  const table = (label, head, rows, foot = "") => `<div class="sheet-box" tabindex="0" role="region" aria-label="${esc(label)}"><table class="list"><thead><tr>${head.map(([name, num]) => `<th scope="col"${num ? ' class="num"' : ""}>${esc(name)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row) => `<tr${row.sum ? ' class="sum"' : ""}><th scope="row">${row[0]}</th>${row.slice(1).map((c, i) => `<td class="num" data-label="${esc(head[i + 1][0])}">${c}</td>`).join("")}</tr>`).join("")}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ""}</table></div>`;
  const points = (heading, rows) => `<section class="part"><div class="head"><h2>${esc(heading)}</h2></div><ul class="points">${rows.join("")}</ul></section>`;

  /* ---- The lines of an invoice: what, how many, and the price of one ---- */
  const amount = (centavos) => (centavos / 100).toLocaleString("en", { maximumFractionDigits: 2 });
  const lineHtml = (line = {}) => `<li><input type="text" data-col="what" maxlength="300" placeholder="What it is" aria-label="What it is" value="${esc(line.what ?? "")}" autocomplete="off" />
    <input type="text" data-col="qty" inputmode="decimal" placeholder="1" aria-label="How many" value="${line.qty ?? ""}" autocomplete="off" />
    <input type="text" data-col="price" inputmode="decimal" placeholder="₱0" aria-label="Price of one" value="${line.price === undefined ? "" : amount(line.price)}" autocomplete="off" />
    <button type="button" class="link" data-line="remove" aria-label="Remove this line">Remove</button></li>`;
  const readLine = (li) => {
    const [what, qty, price] = ["what", "qty", "price"].map((name) => li.querySelector(`[data-col="${name}"]`).value.trim());
    if (!what && !qty && !price) return null;
    const count = qty ? Number(qty.replace(/,/g, "")) : 1;
    return { what, qty: Number.isFinite(count) ? count : NaN, price: K.parseMoney(price || "0") ?? NaN };
  };
  D.editors.lines = {
    html: (value) => `<div class="lines"><ol>${(value?.length ? value : [{}]).map(lineHtml).join("")}</ol>
      <div class="lines-foot"><button type="button" class="btn quiet" data-line="add">Add a line</button><p>Total <b data-line="total"></b></p></div></div>`,
    read: (el) => [...el.querySelectorAll("li")].map(readLine).filter(Boolean),
    start: (el) => {
      const total = () => {
        const lines = [...el.querySelectorAll("li")].map(readLine).filter((l) => l && Number.isFinite(l.qty) && Number.isFinite(l.price));
        el.querySelector('[data-line="total"]').textContent = money(K.lineTotal(lines));
      };
      el.addEventListener("input", total);
      el.addEventListener("click", (event) => {
        const what = event.target.closest("button[data-line]")?.dataset.line;
        const list = el.querySelector("ol");
        if (what === "remove") event.target.closest("li").remove();
        if (what === "add" || !list.children.length) {
          list.insertAdjacentHTML("beforeend", lineHtml());
          if (what === "add") list.lastElementChild.querySelector("input").focus();
        }
        if (what) total();
      });
      total();
    },
  };
  K.KINDS.invoices.fields.items.show = (lines) => table("Lines", [["What"], ["How many", true], ["Price", true], ["Amount", true]],
    lines.map((l) => [esc(l.what), esc(l.qty.toLocaleString("en")), esc(money(l.price)), esc(money(Math.round(l.qty * l.price)))]),
    `<tr><th scope="row" colspan="3">Total</th><td class="num">${esc(money(K.lineTotal(lines)))}</td></tr>`);

  /* ---- An invoice: what is still owed, and the paper for the client ---- */
  D.more.invoices = {
    tools: () => (keeper(D.app.me) ? button("draft-month", "Draft this month's") : ""),
    top: ({ row }) => {
      if (row.status === "draft") return row.total ? "" : '<div class="next"><p><b>Add its lines</b> under Edit, then issue it.</p></div>';
      const late = row.status === "issued" && row.dueOn && row.dueOn < K.today();
      const words = row.status === "issued" ? `${money(row.total - row.paid)} still owed${row.dueOn ? `, ${late ? "was due" : "due"} ${dateText(row.dueOn)}` : ""}.` : row.status === "paid" ? "Paid in full." : "Void. Nothing is owed on it.";
      return `<div class="next${late ? " late" : ""}"><p><b>${esc(words)}</b></p>
        ${row.status === "issued" && keeper(D.app.me) ? `<div class="actions">${button("pay-invoice", "Record a payment", { id: row.id }, "primary")}</div>` : ""}</div>`;
    },
    buttons: ({ row }) => (row.status === "draft" ? "" : `<a class="btn outline" href="#/finance/print?id=${row.id}">Print or save as PDF</a>`),
  };

  /* The invoice as the client gets it */
  function printView({ query }) {
    const id = Number(query.get("id")) || 0;
    return D.withData(`/api/more/invoice-print?id=${id}`, (i) => {
      const who = [i.billTo || i.legalName || i.company, i.address, [i.city, i.country].filter(Boolean).join(", "), i.tin && `TIN ${i.tin}`].filter(Boolean);
      return `<div class="actions no-print"><a class="btn quiet" href="${D.hrefOf("invoices", id)}">Back to the invoice</a><button type="button" class="btn primary" data-act="print">Print or save as PDF</button></div>
        <article class="report invoice"><p>${esc(i.from)}</p><h1>Invoice ${esc(i.number)}</h1>
          <p class="facts"><span>Issued ${esc(i.issuedOn ? dateText(i.issuedOn) : "not yet")}</span>${i.dueOn ? `<span>Pay by ${esc(dateText(i.dueOn))}</span>` : ""}${i.status === "void" ? "<span>VOID</span>" : i.status === "paid" ? "<span>Paid in full</span>" : ""}</p>
          <h2>Billed to</h2><p>${who.map(esc).join("<br />")}</p>
          <h2>${esc(i.title)}</h2>${table("Lines", [["What"], ["How many", true], ["Price", true], ["Amount", true]],
            i.items.map((l) => [esc(l.what), esc(l.qty.toLocaleString("en")), esc(money(l.price)), esc(money(Math.round(l.qty * l.price)))]),
            `<tr><th scope="row" colspan="3">Total</th><td class="num">${esc(money(i.total))}</td></tr>
             ${i.paid ? `<tr><th scope="row" colspan="3">Paid</th><td class="num">${esc(money(i.paid))}</td></tr>` : ""}
             <tr><th scope="row" colspan="3">Balance due</th><td class="num">${esc(money(i.status === "void" ? 0 : i.total - i.paid))}</td></tr>`)}
          ${i.payTo && i.status === "issued" ? `<h2>How to pay</h2><p class="about">${esc(i.payTo)}</p>` : ""}
          ${i.about ? `<p class="about">${esc(i.about)}</p>` : ""}
          <footer>This is not an official receipt or a BIR invoice.</footer></article>`;
    });
  }

  /* ---- How it stands ---- */
  function overviewView({ query }) {
    const by = query.get("by") ?? "month";
    const actions = keeper(D.app.me) ? `${button("new-record", "New invoice", { kind: "invoices" }, "primary")}${button("new-record", "New expense", { kind: "expenses" })}` : "";
    return `${D.head("Finance", "What came in and went out, what is in the accounts, and what is still owed.", actions)}${C.periodBar(query, K.today())}
      ${D.withData(`/api/more/money?by=${by}&at=${query.get("at") ?? ""}`, ({ over, accounts, mrr, owed, aging, late, drafts, soon }) => {
        const { all: spans } = window.Period.span(by, query.get("at") || K.today());
        const collected = over.collected ?? [];
        const spent = over.spent ?? [];
        const net = collected.map((v, i) => v - spent[i]);
        const held = accounts.reduce((n, a) => n + a.balance, 0);
        const reserves = accounts.filter((a) => a.kind === "reserve").reduce((n, a) => n + a.balance, 0);
        const tiles = [
          { name: "Collected", value: collected.at(-1), before: collected.at(-2), format: "money", href: "#/finance/payments" },
          { name: "Spent", value: spent.at(-1), before: spent.at(-2), format: "money", good: "down", href: "#/finance/expenses" },
          { name: "Net", value: net.at(-1), before: net.at(-2), format: "money" },
          { name: "Cash and reserves", value: held, format: "money", words: reserves ? `${money(reserves)} in reserve` : "", href: "#/finance/accounts" },
          { name: "Owed to us", value: owed, format: "money", words: "Not revenue until it is paid", href: "#/finance/invoices?status=issued" },
          { name: "Billed every month", value: mrr, format: "money", words: "Agreements and subscriptions", href: "#/finance/subscriptions" },
        ];
        const ages = [["current", "Not due yet"], ["month", "1 to 30 days late"], ["two", "31 to 60 days late"], ["older", "Over 60 days late"]];
        return `<dl class="tiles blueprint">${tiles.map((t) => C.tile(t)).join("")}</dl>
          ${drafts && keeper(D.app.me) ? `<div class="next"><p><b>${plural(drafts, "draft invoice")}</b> to check and issue.</p><div class="actions"><a class="btn quiet" href="#/finance/invoices?status=draft">Look at them</a></div></div>` : ""}
          <div class="charts">${C.overTime({ title: "Collected and spent", about: "Money that came in and went out, not what is expected", spans, format: "money", series: [{ name: "Collected", slot: 2, values: collected }, { name: "Spent", slot: 3, values: spent }], none: "No money came in or went out yet." })}
            ${C.ranked({ title: "Owed to us, by age", about: "Issued invoices that are not paid", format: "money", rows: ages.map(([key, name]) => { const found = aging.find((a) => a.age === key); return { name, value: found?.amount ?? 0, words: found ? plural(found.n, "invoice") : "" }; }), none: "Nothing is owed right now." })}</div>
          ${late.length ? points("Late invoices", late.map((i) => `<li><a href="${D.hrefOf("invoices", i.id)}">${esc(i.number)} ${esc(i.company ?? i.title)}</a><span>Due ${esc(dateText(i.dueOn))}</span><span>${esc(money(i.owed))}</span></li>`)) : ""}
          ${soon.length ? points("To pay soon", soon.map((x) => `<li><a href="${D.hrefOf("tools", x.id)}">${esc(x.name)}</a><span>${x.nextOn < K.today() ? "Was due" : "Due"} ${esc(dateText(x.nextOn))}</span><span>${esc(money(x.amount))}</span></li>`)) : ""}
          <section class="part"><div class="head"><h2>Accounts</h2></div>${accounts.length ? table("Accounts", [["Account"], ["In it now", true]],
            accounts.map((a) => [`<a href="${D.hrefOf("accounts", a.id)}">${esc(a.name)}</a> ${a.kind === "reserve" ? '<span class="chip">Reserve</span>' : ""}`, esc(money(a.balance))]))
            : '<p class="blank thin">Add the bank accounts, cash and reserves the money is in.</p>'}</section>`;
      })}`;
  }

  /* ---- Profit and loss, cash by month, and the months ahead. Expected money is never counted with money that came in. ---- */
  const nameOf = (list, key) => K.label(list, key);
  function statement(now, before, current, previous) {
    const row = (name, a, b) => [esc(name), esc(money(a)), esc(money(b))];
    const total = (rows) => rows.reduce((n, r) => n + r.amount, 0);
    const of = (rows, key) => rows.find((r) => r.name === key)?.amount ?? 0;
    const keys = (a, b) => [...new Set([...a, ...b].map((r) => r.name))];
    const operating = (rows) => rows.filter((r) => r.name !== "share");
    const revenue = [total(current.revenue), total(previous.revenue)];
    const spent = [total(operating(current.expenses)), total(operating(previous.expenses))];
    const shared = [of(current.expenses, "share"), of(previous.expenses, "share")];
    const sum = (name, [a, b]) => `<tr><th scope="row">${esc(name)}</th><td class="num">${esc(money(a))}</td><td class="num">${esc(money(b))}</td></tr>`;
    return table("Profit and loss", [["Profit and loss"], [now, true], [before, true]], [
      ...keys(current.revenue, previous.revenue).map((key) => row(nameOf(K.REVENUE_TYPES, key), of(current.revenue, key), of(previous.revenue, key))),
      Object.assign(row("Revenue collected", ...revenue), { sum: true }),
      ...keys(operating(current.expenses), operating(previous.expenses)).map((key) => row(nameOf(K.EXPENSE_CATEGORIES, key), of(current.expenses, key), of(previous.expenses, key))),
      Object.assign(row("Expenses paid", ...spent), { sum: true }),
    ], `${sum("Net profit", [revenue[0] - spent[0], revenue[1] - spent[1]])}${sum("Profit shared and commissions", shared)}${sum("Kept by the company", [revenue[0] - spent[0] - shared[0], revenue[1] - spent[1] - shared[1]])}`);
  }
  function reportsView({ query }) {
    const by = query.get("by") ?? "month";
    const actions = '<button type="button" class="btn quiet no-print" data-act="print">Print</button>';
    return `${D.head("Money reports", "Profit and loss on money that moved, cash month by month, and what is expected ahead.", actions)}${C.periodBar(query, K.today())}
      ${D.withData(`/api/more/money-reports?by=${by}&at=${query.get("at") ?? ""}`, ({ now, before, current, previous, flow, ahead, pipeline, cash }) => {
        const months = flow.map((f) => ({ name: monthName(f.month), short: monthName(f.month).slice(0, 3) }));
        return `<section class="part"><div class="head"><h2>Profit and loss</h2></div>${statement(now.name, before.name, current, previous)}</section>
          <div class="charts">${C.overTime({ title: "Cash in and out", about: "Each month, without moves between our own accounts", spans: months, format: "money", series: [{ name: "In", slot: 2, values: flow.map((f) => f.in) }, { name: "Out", slot: 3, values: flow.map((f) => f.out) }], none: "No money moved in these months." })}
            ${C.overTime({ title: "Cash and reserves at the end of each month", spans: months, format: "money", as: "line", series: [{ name: "In the accounts", values: flow.map((f) => f.closing) }], none: "There are no accounts yet." })}</div>
          <section class="part"><div class="head"><h2>Expected, the next six months</h2></div>
            <p class="quiet-text">From what is known: unpaid invoices by when they are due, what is billed every month and not yet, approved expenses, tools on their days, and other spending as in the last three months. It starts from ${esc(money(cash))} in the accounts. None of it is revenue until it is paid.</p>
            ${table("Forecast", [["Month"], ["Invoiced", true], ["To be billed", true], ["Approved", true], ["Tools", true], ["Usual costs", true], ["In the accounts", true]],
              ahead.map((m) => [esc(monthName(m.month)), esc(money(m.invoiced)), esc(money(m.recurring)), esc(going(m.approved)), esc(going(m.tools)), esc(going(m.other)), `<b>${esc(money(m.balance))}</b>`]))}
            ${pipeline?.n ? `<p class="quiet-text">Not counted: ${plural(pipeline.n, "open deal")} worth ${esc(money(pipeline.worth))} in the first year.</p>` : ""}</section>`;
      })}`;
  }

  D.area("finance", "Money", [
    { key: "overview", name: "Overview", view: overviewView },
    { key: "invoices", kind: "invoices" }, { key: "payments", kind: "payments" }, { key: "expenses", kind: "expenses" },
    { key: "tools", kind: "tools", name: "Tools and services" }, { key: "subscriptions", kind: "subscriptions" },
    { key: "accounts", kind: "accounts" }, { key: "transfers", kind: "transfers" },
    { key: "reports", name: "Reports", view: reportsView },
    { key: "print", name: "Invoice", view: printView, aside: true },
  ], "Finance");

  /* On a product: how its subscriptions are doing. The amounts only for who sees finance. */
  D.more.products = {
    sections: ({ row }) => {
      if (K.level(D.app.me, "finance") < 1 && K.level(D.app.me, "products") < 2) return "";
      const { data } = D.load(`/api/more/subscription-stats?product=${row.id}`);
      if (!data || !(data.active || data.ended)) return "";
      return `<dl class="small-facts"><div><dt>Subscriptions</dt><dd>${data.active} active, ${data.ended} ended</dd></div>${data.monthly === undefined ? "" : `<div><dt>Every month</dt><dd>${esc(money(data.monthly))}</dd></div>`}</dl>`;
    },
  };

  Object.assign(D.actions, {
    "pay-invoice": (el) => {
      const row = D.rowInSight("invoices", Number(el.dataset.id));
      const f = K.KINDS.payments.fields;
      D.ask({
        heading: "Record a payment", name: row.number, words: `${money(row.total - row.paid)} is still owed.`, button: "Record it",
        fields: [f.amount, f.paidOn, f.accountId, f.method, f.reference], base: { amount: row.total - row.paid, paidOn: K.today(), method: "bank" },
        send: async (values) => {
          const res = await D.send("POST", "/api/records/payments", { ...values, invoiceId: row.id });
          if (res.ok) D.app.render();
          return res;
        },
      });
    },
    "draft-month": async () => {
      const res = await D.send("POST", "/api/more/draft-invoices", {});
      D.app.toast(!res.ok ? res.error : res.made ? `${plural(res.made, "invoice")} drafted.` : "Nothing new to draft for this month.");
      D.app.render();
    },
  });
})();

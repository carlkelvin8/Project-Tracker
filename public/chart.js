/* Charts, drawn as HTML that fits any width: columns, stacks and lines over time, and bars from most to least. Each comes with
   its numbers as a table. Their colors are --s1 to --s4 in desk.css, in this order, checked for color blindness. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const { $, esc } = window.UI;
  const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
  const FORMATS = {
    count: { full: (n) => n.toLocaleString("en"), short: (n) => (Math.abs(n) < 1e4 ? n.toLocaleString("en") : compact.format(n)), unit: 1 },
    money: { full: (n) => K.peso(Math.round(n)), short: (n) => `${n < 0 ? "-" : ""}₱${compact.format(Math.abs(n) / 100)}`, unit: 100 },
    time: { full: (n) => S.minutesText(Math.round(n)), short: (n) => `${Math.round(n / 60)}h`, unit: 60 }, /* In minutes */
    percent: { full: (n) => `${n.toLocaleString("en", { maximumFractionDigits: 1 })}%`, short: (n) => `${n}%`, unit: 1 },
  };

  /* Round numbers for the lines behind it: 1, 2 or 5 and zeros */
  function ticks(low, high, unit) {
    const span = (high - low) / unit || 1;
    const rough = span / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = Math.max([1, 2, 5, 10].find((n) => n * power >= rough) * power, span < 4 && Number.isInteger(span) ? 1 : 0) * unit;
    const list = [];
    for (let at = Math.floor(low / step) * step; ; at += step) {
      list.push(Math.round(at * 100) / 100);
      if (at >= high) return list;
    }
  }
  const legend = (series) => `<ul class="legend">${series.map((s, i) => `<li><i class="s${s.slot ?? i + 1}"></i>${esc(s.name)}</li>`).join("")}</ul>`;
  const tableOf = (first, names, rows) => `<div class="sheet-box"><table class="list"><thead><tr><th scope="col">${esc(first)}</th>${names.map((n) => `<th scope="col" class="num">${esc(n)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(([name, ...cells]) => `<tr><th scope="row">${esc(name)}</th>${cells.map((c, i) => `<td class="num" data-label="${esc(names[i])}">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

  /* `spans` are from period.js. `series` have a name and a value for each span. `as` is columns, stack or line. */
  function overTime({ title, about, spans, series, as = "columns", format = "count", aim, none = "Nothing to show for this time yet." }) {
    const f = FORMATS[format];
    const values = series.flatMap((s) => s.values);
    const empty = values.every((v) => !v) && !aim;
    const totals = spans.map((_, i) => series.map((s) => s.values[i] ?? 0));
    const top = as === "stack" ? Math.max(...totals.map((t) => t.reduce((a, b) => a + b, 0))) : Math.max(...values);
    const lines = ticks(Math.min(0, ...values), Math.max(top, aim?.value ?? 0, 0) || f.unit * 4, f.unit);
    const [low, high] = [lines[0], lines.at(-1)];
    const at = (v) => ((v - low) / (high - low)) * 100;
    const every = Math.ceil(spans.length / 8);
    const tip = (i) => [spans[i].name, ...series.map((s, n) => `${s.slot ?? n + 1}|${s.name}|${s.values[i] === null ? "None" : f.full(s.values[i] ?? 0)}`), ...(as === "stack" && series.length > 1 ? [`|Total|${f.full(totals[i].reduce((a, b) => a + b, 0))}`] : []), ...(aim ? [`|${aim.name}|${f.full(aim.value)}`] : [])];
    const marks = (i) => {
      if (as === "line") return series.map((s, n) => (s.values[i] === null ? "" : `<i class="dot s${s.slot ?? n + 1}" style="bottom:${at(s.values[i])}%"></i>`)).join("");
      if (as === "stack") {
        let from = 0;
        return `<span class="stack">${series.map((s, n) => {
          const v = s.values[i] ?? 0;
          const html = v ? `<b class="s${s.slot ?? n + 1}" style="bottom:${at(from)}%;height:${at(from + v) - at(from)}%"></b>` : "";
          from += v;
          return html;
        }).join("")}</span>`;
      }
      return series.map((s, n) => {
        const v = s.values[i] ?? 0;
        return `<span>${v ? `<b class="s${s.slot ?? n + 1}${v < 0 ? " under" : ""}" style="bottom:${at(Math.min(0, v))}%;height:${at(Math.max(0, v)) - at(Math.min(0, v))}%"></b>` : ""}</span>`;
      }).join("");
    };
    const path = (s) => s.values.map((v, i) => (v === null ? "" : `${((i + 0.5) / spans.length) * 100},${100 - at(v)}`)).filter(Boolean).join(" ");
    return `<figure class="chart"><figcaption><h3>${esc(title)}</h3>${about ? `<p>${esc(about)}</p>` : ""}${series.length > 1 ? legend(series) : ""}</figcaption>
      ${empty ? `<p class="blank thin">${esc(none)}</p>` : `<div class="plot"><ol class="ticks" aria-hidden="true">${lines.map((v) => `<li style="bottom:${at(v)}%"><span>${esc(f.short(v))}</span></li>`).join("")}</ol>
        ${aim ? `<p class="aim" style="bottom:${at(aim.value)}%"><span>${esc(aim.name)} ${esc(f.short(aim.value))}</span></p>` : ""}
        ${as === "line" ? `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${series.map((s, n) => `<polyline class="s${s.slot ?? n + 1}" points="${path(s)}" vector-effect="non-scaling-stroke" />`).join("")}</svg>` : ""}
        <ol class="bands ${as}">${spans.map((span, i) => `<li tabindex="0" data-tip="${esc(JSON.stringify(tip(i)))}" aria-label="${esc(`${span.name}: ${series.map((s) => `${s.name} ${f.full(s.values[i] ?? 0)}`).join(", ")}`)}">${marks(i)}${(spans.length - 1 - i) % every ? "" : `<small>${esc(span.short)}</small>`}</li>`).join("")}</ol></div>
      <details data-fold="table ${esc(title)}"><summary>Show as a table</summary>${tableOf("When", series.map((s) => s.name), spans.map((span, i) => [span.name, ...series.map((s) => (s.values[i] === null ? "None" : f.full(s.values[i] ?? 0)))]))}</details>`}</figure>`;
  }

  /* `rows` have a name, a value, and maybe `words` to go with it and `href`. In the order given. */
  function ranked({ title, about, rows, format = "count", slot = 1, none = "Nothing to show for this time yet." }) {
    const f = FORMATS[format];
    const top = Math.max(...rows.map((r) => r.value), 0);
    return `<figure class="chart"><figcaption><h3>${esc(title)}</h3>${about ? `<p>${esc(about)}</p>` : ""}</figcaption>
      ${top ? `<ol class="ranked">${rows.map((r) => `<li><span>${r.href ? `<a href="${esc(r.href)}">${esc(r.name)}</a>` : esc(r.name)}</span><i aria-hidden="true"><b class="s${slot}" style="width:${(r.value / top) * 100}%"></b></i><strong>${esc(f.full(r.value))}</strong>${r.words ? `<small>${esc(r.words)}</small>` : ""}</li>`).join("")}</ol>` : `<p class="blank thin">${esc(none)}</p>`}</figure>`;
  }

  /* A number with a name on the blue sheet, how it compares with the time before, and with what was aimed for. `good` is the
     direction that is welcome. */
  function tile({ name, value, before, format = "count", good = "up", words, href, aim }) {
    const f = FORMATS[format];
    let change = "";
    if (typeof before === "number" && typeof value === "number") {
      const diff = value - before;
      const size = format === "percent" ? `${f.full(Math.abs(Math.round(diff * 10) / 10)).replace("%", "")} points` : before ? `${Math.round((Math.abs(diff) / Math.abs(before)) * 100)}%` : f.full(Math.abs(diff));
      change = diff ? `<small class="${(diff > 0) === (good === "up") ? "well" : "not"}">${diff > 0 ? "Up" : "Down"} ${esc(size)}</small>` : "<small>No change</small>";
    }
    /* Whole pesos are enough here, and a long amount gets smaller letters rather than two lines. */
    const shown = value === null || value === undefined ? "None yet" : f.full(format === "money" ? Math.round(value / 100) * 100 : value);
    const far = aim ? `<small>of ${esc(f.full(aim))}</small><i class="far" aria-hidden="true"><b style="width:${Math.max(0, Math.min(100, ((value ?? 0) / aim) * 100))}%"></b></i>` : "";
    const inner = `<dt>${esc(name)}</dt><dd${shown.length > 7 ? ` class="${shown.length > 9 ? "longer" : "long"}"` : ""}>${esc(shown)}${change}${far}${words ? `<small>${esc(words)}</small>` : ""}</dd>`;
    return `<div>${href ? `<a href="${esc(href)}">${inner}</a>` : inner}</div>`;
  }

  /* Which time it is about: the buttons over the charts. It lives in the address, as `by` and `at`. */
  /* `more` is another choice next to it, like a department. */
  function periodBar(query, today, usual = "month", more = "") {
    const P = window.Period;
    const { by, at, all } = P.span(query.get("by") ?? usual, query.get("at") || today);
    const turn = (to, words, off) => `<button type="button" class="btn quiet" data-act="period" data-at="${to}" aria-label="${words}"${off ? " disabled" : ""}><i aria-hidden="true"></i></button>`;
    return `<div class="period no-print"><div class="switch" role="group" aria-label="Show by">${Object.entries(P.BY).map(([key, [name]]) => `<button type="button" data-act="period" data-by="${key}" aria-pressed="${key === by}">${name}</button>`).join("")}</div>${more}
      <div class="turn">${turn(P.step(by, at, -1), "Earlier")}<b role="status">${esc(all.at(-1).name)}</b>${turn(P.step(by, at, 1), "Later", P.step(by, at, 1) > today)}</div></div>`;
  }

  /* What a mark stands for, next to the pointer or the focus. app.js hides it when the page is drawn again. */
  const tipBox = $("#tip");
  function show(mark) {
    const [name, ...lines] = JSON.parse(mark.dataset.tip);
    tipBox.innerHTML = `<b>${esc(name)}</b>${lines.map((line) => line.split("|")).map(([slot, label, value]) => `<span>${slot ? `<i class="s${slot}"></i>` : ""}${esc(label)} <strong>${esc(value)}</strong></span>`).join("")}`;
    tipBox.hidden = false;
    const box = mark.getBoundingClientRect();
    tipBox.style.left = `${Math.max(8, Math.min(box.left + box.width / 2 - tipBox.offsetWidth / 2, innerWidth - tipBox.offsetWidth - 8))}px`;
    tipBox.style.top = `${Math.max(8, box.top - tipBox.offsetHeight - 8)}px`;
  }
  for (const name of ["pointerover", "focusin"]) {
    document.addEventListener(name, ({ target }) => {
      const mark = target.closest?.("[data-tip]");
      if (mark) show(mark);
      else if (name === "focusin") tipBox.hidden = true;
    });
  }

  window.Chart = { overTime, ranked, tile, periodBar, table: tableOf, FORMATS };
})();

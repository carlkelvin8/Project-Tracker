/* Quality: how things stand, what went to production, marking the test cases of a run, and keys for build machines. */
(function () {
  "use strict";
  const K = window.Kinds;
  const D = window.Desk;
  const C = window.Chart;
  const { esc, plural, dateText } = window.UI;
  const { button } = D;

  const keeper = (me) => me.role === "admin" || K.level(me, "quality") >= 3;
  const state = (key) => D.chip(K.KINDS.releases.fields.status, key);
  const severity = (key) => D.chip(K.KINDS.bugs.fields.severity, key);
  const table = (name, head, rows) => `<div class="sheet-box" tabindex="0" role="region" aria-label="${esc(name)}"><table class="list"><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const releaseLink = (r) => `<a href="${D.hrefOf("releases", r.id)}">${esc(r.title)}</a>`;

  /* ---- How things stand ---- */
  function overviewView() {
    const actions = `${K.canAdd(D.app.me, "bugs") ? button("new-record", "Report a bug", { kind: "bugs" }, "primary") : ""}${K.canAdd(D.app.me, "releases") ? button("new-record", "New release", { kind: "releases" }) : ""}`;
    return `${D.head("Quality", "What is tested, what is broken, and what may go to production.", actions)}
      ${D.withData("/api/more/quality", ({ open, releases, live, month, weeks, found, closed }) => {
        const all = Object.values(open).reduce((a, b) => a + b, 0);
        const run = month.passed + month.failed;
        const line = (r) => `<li>${releaseLink(r)}${r.risk === "critical" ? D.chip(K.KINDS.releases.fields.risk, r.risk) : ""}<span>${r.ready} of ${r.of} checks</span><span>${r.plannedOn ? esc(dateText(r.plannedOn)) : "No date yet"}</span>${state(r.status)}</li>`;
        return `<dl class="tiles blueprint">${C.tile({ name: "Critical bugs open", value: open.critical ?? 0, href: "#/quality/bugs?severity=critical" })}${C.tile({ name: "High bugs open", value: open.high ?? 0, href: "#/quality/bugs?severity=high" })}${C.tile({ name: "All bugs open", value: all, href: "#/quality/bugs" })}${C.tile({ name: "Test runs passed, last 30 days", value: run ? Math.round((month.passed / run) * 100) : null, format: "percent", words: run ? `${month.passed} of ${plural(run, "finished run")}` : "" })}</dl>
          <section class="part"><div class="head"><h2>Releases on the way</h2></div>${releases.length ? `<ul class="points">${releases.map(line).join("")}</ul>` : '<p class="blank thin">No release is being made.</p>'}</section>
          ${live.length ? `<section class="part"><div class="head"><h2>In production now</h2></div><ul class="points">${live.map((r) => `<li>${releaseLink(r)}<span>Since ${esc(dateText(r.deployedOn))}</span></li>`).join("")}</ul></section>` : ""}
          <div class="charts">${C.overTime({ title: "Bugs found and closed", about: "Each week, for the last 12 weeks", spans: weeks, series: [{ name: "Found", values: found }, { name: "Closed", slot: 2, values: closed }], none: "No bug was reported in these weeks." })}</div>
          <section class="part"><div class="head"><h2>How severe is a bug?</h2></div><ul class="points">${K.SEVERITY.map(([key]) => `<li>${severity(key)}<span>${esc(K.SEVERITY_WORDS[key])}</span></li>`).join("")}</ul></section>`;
      })}`;
  }

  /* ---- Everything that went to production ---- */
  function historyView() {
    return `${D.head("Release history", "Everything that went to production, and on whose word.")}
      ${D.withData("/api/more/release-history", ({ rows }) => (rows.length ? table("Release history", ["Release", "In production", "Signed off by", "Approved by", "State"],
        rows.map((r) => `<tr><th scope="row">${releaseLink(r)}</th><td>${r.deployedOn ? esc(dateText(r.deployedOn)) : ""}</td><td>${esc(r.signedBy ?? "")}</td><td>${esc(r.approvedBy ?? "")}</td><td>${state(r.status)}</td></tr>`))
        : '<p class="blank">Nothing has gone to production yet.</p>'))}`;
  }

  /* ---- Keys for build machines ---- */
  const HOW = () => `curl -sS -X POST ${location.origin}/api/ci/results \\
  -H "Authorization: Bearer $TRACKER_KEY" -H "Content-Type: application/json" \\
  --data "$(jq -n --rawfile junit report.xml --arg version "$GITHUB_REF_NAME" \\
    '{junit: $junit, version: $version, type: "regression"}')"`;
  function keysView() {
    const when = (at) => (at ? esc(dateText(K.dayOf(at))) : "Never");
    return `${D.head("CI keys", "A build machine sends its test results with one of these. A key can only add test runs, for its one project or product.", button("new-ci-key", "New key", {}, "primary"))}
      ${D.withData("/api/more/ci-keys", ({ rows }) => (rows.length ? table("CI keys", ["Name", "For", "Made by", "Last used", ""],
        rows.map((r) => `<tr><th scope="row">${esc(r.name)}</th><td>${esc(r.for ?? "Deleted")}</td><td>${esc(r.by)}</td><td>${when(r.usedAt)}</td><td>${r.revokedAt ? '<span class="chip">Revoked</span>' : button("revoke-ci-key", "Revoke", { id: r.id, name: r.name })}</td></tr>`))
        : '<p class="blank">No key yet. Make one for each build that sends results.</p>'))}
      <section class="part words"><h2>How to send results</h2><p>Keep the key as a secret of the build, like TRACKER_KEY in GitHub Actions, never in the code. After the tests write a JUnit report:</p>
        <pre class="how">${esc(HOW())}</pre><p>A run goes with the release of the same version, as long as that one is not signed off yet.</p></section>`;
  }

  /* ---- A test run: its cases, marked one by one ---- */
  const MARKS = [["pass", "Passed"], ["fail", "Failed"], ["skip", "Skipped"]];
  const caseLine = (run, x, can) => `<li><div><a href="${D.hrefOf("cases", x.id)}">${esc(x.title)}</a>${x.note ? `<small>${esc(x.note)}</small>` : ""}</div>
    ${can ? `<div class="marks" role="group" aria-label="${esc(x.title)}">${MARKS.map(([r, name]) => `<button type="button" data-act="mark-case" data-id="${run.id}" data-case="${x.id}" data-r="${r}" aria-pressed="${x.r === r}">${name}</button>`).join("")}
      <button type="button" class="link" data-act="case-note" data-id="${run.id}" data-case="${x.id}" data-r="${x.r}" data-title="${esc(x.title)}" data-note="${esc(x.note ?? "")}">Note</button></div>`
      : `<span>${MARKS.find(([r]) => r === x.r)?.[1] ?? "Not done"}</span>`}</li>`;
  D.more.runs = {
    sections: ({ row }) => {
      const cases = row.results ?? [];
      return `<section class="part"><div class="head"><h2>Test cases ${cases.length ? `<small>${cases.filter((x) => x.r).length} of ${cases.length} done</small>` : ""}</h2>
          <div class="actions">${row.can.change ? button("fill-run", cases.length ? "Add new ones" : "Add the test cases", { id: row.id }) : ""}</div></div>
        ${cases.length ? `<ul class="cases">${cases.map((x) => caseLine(row, x, row.can.change)).join("")}</ul>` : '<p class="blank thin">No test cases in it yet. Add them, or choose Edit to put the numbers in.</p>'}</section>`;
    },
  };

  /* ---- A release: what is still open, and results from elsewhere ---- */
  D.more.releases = {
    buttons: ({ row }) => (K.canAdd(D.app.me, "runs") && !K.SIGNED.includes(row.status) && row.status !== "cancelled" ? button("import-report", "Import test results", { id: row.id }, "outline") : ""),
    sections: ({ bugs }) => (bugs?.length ? `<section class="part"><div class="head"><h2>Open bugs <small>${bugs.length}</small></h2></div>
      <ul class="points">${bugs.map((b) => `<li><a href="${D.hrefOf("bugs", b.id)}">${esc(b.title)}</a>${severity(b.severity)}${D.chip(K.KINDS.bugs.fields.status, b.status)}</li>`).join("")}</ul></section>` : ""),
  };

  D.area("quality", "Delivery", [
    { key: "overview", name: "Overview", view: overviewView, can: (me) => K.level(me, "quality") >= 1 },
    { key: "releases", kind: "releases" }, { key: "bugs", kind: "bugs" }, { key: "runs", kind: "runs", name: "Test runs" }, { key: "cases", kind: "cases", name: "Test cases" },
    { key: "history", name: "Release history", view: historyView, can: (me) => K.level(me, "quality") >= 1 },
    { key: "keys", name: "CI keys", view: keysView, can: keeper },
  ], "Quality");

  Object.assign(D.actions, {
    "fill-run": async (el) => {
      const res = await D.sendOrSay("POST", "/api/more/fill-run", { id: Number(el.dataset.id) });
      if (res.ok) D.app.toast(`${plural(res.added, "test case")} added. Mark each as you go.`);
    },
    /* Choosing the same mark again takes it off. */
    "mark-case": (el) => D.sendOrSay("POST", "/api/more/mark", { id: Number(el.dataset.id), case: Number(el.dataset.case), r: el.getAttribute("aria-pressed") === "true" ? "" : el.dataset.r }),
    "case-note": (el) => D.ask({
      heading: "Note", name: el.dataset.title, button: "Save", fields: [{ name: "text", type: "long", label: "What happened", max: 500 }], base: { text: el.dataset.note },
      send: (values) => D.send("POST", "/api/more/mark", { id: Number(el.dataset.id), case: Number(el.dataset.case), r: el.dataset.r, note: values.text ?? "" }).then((res) => (res.ok && D.app.render(), res)),
    }),
    "import-report": (el) => {
      const input = Object.assign(document.createElement("input"), { type: "file", accept: ".xml,text/xml,application/xml" });
      input.addEventListener("change", () => {
        const [file] = input.files;
        if (!file) return;
        D.ask({
          heading: "Import test results", name: file.name, words: "A JUnit XML report, which most test runners can write.", button: "Import",
          fields: [{ name: "type", type: "choice", label: "Kind of test", of: K.TESTS }], base: { type: "regression" },
          send: async (values) => {
            const res = await D.send("POST", "/api/more/results", { releaseId: Number(el.dataset.id), type: values.type, junit: await file.text() });
            if (res.ok) {
              D.app.toast(res.failed ? `${res.passed} passed, ${res.failed} failed.` : `${plural(res.passed, "test")} passed.`);
              D.app.render();
            }
            return res;
          },
        });
      });
      input.click();
    },
    "new-ci-key": () => D.ask({
      heading: "New CI key", name: "For test results from a build", button: "Make the key",
      fields: [{ name: "name", type: "text", label: "Name", required: true, max: 80, placeholder: "Like: GitHub Actions of the booking app" }, { ...K.KINDS.runs.fields.projectId }, { ...K.KINDS.runs.fields.productId }],
      send: async (values) => {
        const res = await D.send("POST", "/api/more/ci-key", values);
        if (res.ok) {
          D.app.showSecret("New CI key", res.key, "Put it in the secrets of the build now. It is shown only this once.");
          D.app.render();
        }
        return res;
      },
    }),
    "revoke-ci-key": (el) => D.ask({
      heading: "Revoke the key", name: el.dataset.name, words: "The build that uses it cannot send results any more.", button: "Revoke",
      send: async () => {
        const res = await D.send("POST", "/api/more/ci-key-revoke", { id: Number(el.dataset.id) });
        if (res.ok) D.app.render();
        return res;
      },
    }),
  });

  /* On the first page: the serious bugs that are theirs to fix */
  D.overview.push(() => {
    const { data } = D.load("/api/more/my-bugs");
    return (data?.rows ?? []).slice(0, 3).map((b) => `<p class="alert soft"><span><b>${esc(b.title)}</b> is a ${b.severity} bug for you to fix.</span><a class="link" href="${D.hrefOf("bugs", b.id)}">Look at it</a></p>`).join("");
  });
})();

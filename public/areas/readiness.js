/* How far the company is with its checklist for the first day. */
(function () {
  "use strict";
  const S = window.Store;
  const K = window.Kinds;
  const D = window.Desk;
  const { esc, plural, dateText } = window.UI;
  const sum = (topics, name) => topics.reduce((n, topic) => n + topic[name], 0);
  const daysTo = (day) => Math.round((Date.parse(day) - Date.parse(K.today())) / 864e5);
  const countdown = (day) => {
    const days = daysTo(day);
    return days > 0 ? `${plural(days, "day")} to go` : days === 0 ? "Today is the first day" : `${plural(-days, "day")} since the first day`;
  };

  D.more.readiness = {
    tools: () => {
      const { usual } = D.load("/api/more/readiness").data ?? {};
      return usual ? `<button type="button" class="btn quiet" data-act="usual-items">Add the usual ones</button>` : "";
    },
    above: () => {
      const { firstDay, topics } = D.load("/api/more/readiness").data ?? {};
      if (!topics?.length) return "";
      const [total, ready, late, blocked] = ["total", "ready", "late", "blocked"].map((name) => sum(topics, name));
      const facts = [...K.KINDS.readiness.fields.topic.of.map(([key, name]) => [name, topics.find((x) => x.topic === key)]).filter(([, x]) => x).map(([name, x]) => [name, `${x.ready} of ${x.total}`]), ["Late", late], ["Blocked", blocked]];
      return D.banner({
        big: ready === total ? "Everything is ready" : firstDay ? countdown(firstDay) : `${ready} of ${total} ready`,
        part: ready / total, words: `${ready} of ${total} ready${firstDay ? `, first day ${dateText(firstDay)}` : ""}`, facts,
      });
    },
  };
  D.area("readiness", "Company", [{ key: "readiness", kind: "readiness", name: "Checklist" }]);

  /* On the first page, from two months before until it is done, or two weeks after */
  D.overview.push(() => {
    if (K.level(D.app.me, "readiness") < 1) return "";
    const { firstDay, topics } = D.load("/api/more/readiness").data ?? {};
    const open = topics ? sum(topics, "total") - sum(topics, "ready") : 0;
    if (!firstDay || !open || daysTo(firstDay) > 60 || K.today() > S.addDays(firstDay, 14)) return "";
    const late = sum(topics, "late");
    return `<p class="alert soft"><span><b>${esc(countdown(firstDay))}.</b> ${plural(open, "thing")} on the checklist ${open === 1 ? "is" : "are"} not ready yet${late ? `, ${late} of them late` : ""}.</span> <a class="link" href="#/readiness">Open the checklist</a></p>`;
  });

  Object.assign(D.actions, {
    "usual-items": async () => {
      const res = await D.sendOrSay("POST", "/api/more/readiness", {});
      if (res.ok) D.app.toast(`${plural(res.added, "item")} added. Give each to someone.`);
    },
  });
})();

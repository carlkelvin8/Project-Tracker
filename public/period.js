/* Days, weeks, months, quarters and years, for numbers over time: the one in sight, and those before it to compare with.
   No DOM in here, so Node can use it too. */
(function (root) {
  "use strict";
  /* [name, how many a chart shows] */
  const BY = { day: ["Day", 30], week: ["Week", 12], month: ["Month", 12], quarter: ["Quarter", 8], year: ["Year", 5] };
  const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  const parts = (day) => day.split("-").map(Number);
  /* The first day of the one that `day` is in. Weeks start on Monday. */
  function start(by, day) {
    const [y, m, d] = parts(day);
    if (by === "week") return iso(y, m - 1, d - ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
    return { day, month: iso(y, m - 1, 1), quarter: iso(y, m - 1 - ((m - 1) % 3), 1), year: iso(y, 0, 1) }[by];
  }
  /* The first day of the one that comes `n` after it, or before it */
  function step(by, day, n) {
    const [y, m, d] = parts(start(by, day));
    return { day: iso(y, m - 1, d + n), week: iso(y, m - 1, d + 7 * n), month: iso(y, m - 1 + n, 1), quarter: iso(y, m - 1 + 3 * n, 1), year: iso(y + n, 0, 1) }[by];
  }
  const words = (day, options) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
  function one(by, day) {
    const from = start(by, day);
    const next = step(by, from, 1);
    const [y, m, d] = parts(from);
    const quarter = `Q${Math.floor((m - 1) / 3) + 1}`;
    return {
      from, to: step("day", next, -1),
      name: { day: () => words(from, { month: "long", day: "numeric", year: "numeric" }), week: () => `Week of ${words(from, { month: "short", day: "numeric", year: "numeric" })}`, month: () => words(from, { month: "long", year: "numeric" }), quarter: () => `${quarter} ${y}`, year: () => String(y) }[by](),
      /* Under a chart: the year only where it changes */
      short: { day: () => (d === 1 ? words(from, { month: "short", day: "numeric" }) : String(d)), week: () => words(from, { month: "short", day: "numeric" }), month: () => (m === 1 ? `Jan ${y}` : words(from, { month: "short" })), quarter: () => (m === 1 ? `Q1 ${y}` : quarter), year: () => String(y) }[by](),
    };
  }
  /* The one that has the day `at`, and those before it, oldest first */
  function span(by, at) {
    const kind = Object.hasOwn(BY, by) ? by : "month";
    const n = BY[kind][1];
    return { by: kind, at: start(kind, at), all: Array.from({ length: n }, (_, i) => one(kind, step(kind, at, i - n + 1))) };
  }

  const api = { BY, start, step, one, span };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Period = api;
})(this);

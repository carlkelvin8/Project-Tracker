/* Reads a JUnit XML report, which most test runners can write, and counts its test cases itself rather than trust its totals. */
"use strict";

const TAG = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (words) => words.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ENTITIES[name]);
const nameIn = (attrs) => {
  const found = /(?:^|\s)name\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrs);
  return found ? decode(found[1] ?? found[2]) : "";
};

/* Gives { passed, failed, skipped, failures: [names] }, or nothing when it is not such a report. */
function readReport(xml) {
  /* Comments and raw text may have anything in them, tags too. One that is never closed runs to the end, so that a broken
     report is not read over and over. */
  const text = String(xml).replace(/<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g, "");
  const count = { passed: 0, failed: 0, skipped: 0 };
  const failures = [];
  let report = false;
  let current;
  const done = () => {
    if (!current) return;
    count[current.result] += 1;
    if (current.result === "failed" && failures.length < 20) failures.push(current.name.slice(0, 200));
    current = undefined;
  };
  for (const [, closing, tag, attrs, self] of text.matchAll(TAG)) {
    if (tag === "testsuites" || tag === "testsuite") report = true;
    else if (tag === "testcase") {
      report = true;
      if (!closing) {
        done();
        current = { name: nameIn(attrs), result: "passed" };
      }
      if (closing || self) done();
    } else if (current && !closing && (tag === "failure" || tag === "error")) current.result = "failed";
    else if (current && !closing && tag === "skipped" && current.result !== "failed") current.result = "skipped";
  }
  done();
  return report ? { ...count, failures } : undefined;
}

module.exports = { readReport };

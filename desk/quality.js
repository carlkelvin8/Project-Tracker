/* Quality: releases that cannot skip their checks, test runs and what came of them, bugs, and results from build machines. */
"use strict";
const crypto = require("node:crypto");
const K = require("../public/kinds.js");
const P = require("../public/period.js");
const S = require("../public/store.js");
const { Refused } = require("../refused.js");
const { noAccess, notHere, need } = require("./records.js");
const { readReport } = require("./junit.js");

const hashOf = (key) => crypto.createHash("sha256").update(key).digest("hex");
const cut = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/* The numbers and the result of a run: from its test cases when it has them, otherwise from the numbers put in. An acceptance
   run is not passed until it has the name of who accepted it for the client. */
function tally(row) {
  if (row.results?.length) {
    const count = (r) => row.results.filter((x) => x.r === r).length;
    Object.assign(row, { passed: count("pass"), failed: count("fail"), skipped: count("skip") });
    row.result = row.failed ? "failed" : count("") || !row.passed ? "open" : "passed";
  } else {
    for (const name of ["passed", "failed", "skipped"]) row[name] ??= 0;
    row.result = row.failed ? "failed" : row.passed ? "passed" : "open";
  }
  if (row.type === "acceptance" && row.result === "passed" && !row.acceptedBy) row.result = "open";
  return row;
}

module.exports = (t) => {
  const { all, get, run } = t;
  const AHEAD = `select id, title, build, risk, status, planned_on as "plannedOn", project_id as "projectId", product_id as "productId", notes, rollback, created_by as "createdBy" from releases`;
  /* What is about the same project or product. A project or product that is not named matches nothing. */
  const SAME = "(project_id = ? or product_id = ?)";

  /* What has to be true before QA signs a release off, and still before anyone approves it */
  async function checks(release) {
    const runs = await all(`select distinct on (type) type, result from runs where release_id = ? and deleted_at is null order by type, coalesce(ran_on, created_at::date) desc, id desc`, release.id);
    const { n } = await get(`select count(*)::integer as n from bugs where deleted_at is null and status not in ('closed', 'rejected') and severity in ('critical', 'high') and ${SAME}`, release.projectId ?? null, release.productId ?? null);
    const passed = new Set(runs.filter((r) => r.result === "passed").map((r) => r.type));
    return [
      ["What changes is written down", release.notes.length > 0],
      ["The way back is written down", Boolean(release.rollback)],
      ["A test run of it passed", passed.size > 0],
      ["The latest run of each kind of test passed", runs.every((r) => r.result === "passed")],
      [n ? `No critical or high bug is open (${n} ${n === 1 ? "is" : "are"})` : "No critical or high bug is open", n === 0],
      ...(release.risk === "critical" ? [["A regression run and an end-to-end run passed", passed.has("regression") && passed.has("e2e")]] : []),
    ];
  }
  const holds = async (userId, positions) => Boolean(await get("select 1 as here from holds where user_id = ? and position = any (string_to_array(?, ',')) limit 1", userId, positions.join(",")));
  /* A signed off release, and the test runs behind it, stay as they are. */
  async function settled(...ids) {
    const wanted = ids.filter(Boolean);
    if (!wanted.length) return;
    const signed = await t.asServer(() => get(`select 1 as here from releases where id = any (string_to_array(?, ',')::integer[]) and status = any (string_to_array(?, ','))`, wanted.join(","), K.SIGNED.join(",")));
    if (signed) throw new Refused(409, "That release was signed off, so its test runs do not change. Send it back to testing first.");
  }
  async function broughtTo(kind, id, state) {
    return (await t.asServer(() => get("select user_id from moves where kind = ? and record_id = ? and now = ? order by id desc limit 1", kind, id, state)))?.user_id;
  }

  /* ---- Test runs: the cases they go through, and marking them one by one ---- */
  async function changeable(user, id) {
    const found = await t.one(user, "runs", Number(id) || 0);
    if (!K.canChange(user, "runs", found)) throw noAccess();
    await get("select 1 as here from runs where id = ? for update", found.id); /* Two people can mark the same run at once. */
    const row = await t.one(user, "runs", found.id);
    await settled(row.releaseId);
    return row;
  }
  async function store(user, row) {
    row.ranOn ??= K.today();
    row.testerId ??= user.id;
    await t.put(user, "runs", tally(row), row.id);
    await t.touched();
    return { passed: row.passed, failed: row.failed, result: row.result };
  }
  /* Adds the test cases in use that go with the run's kind of test, and are not in it yet */
  async function fill(user, { id }) {
    const row = await changeable(user, id);
    const cases = await all(`select id, title from cases where deleted_at is null and status = 'active' and ${SAME} and (type = ? or (?::boolean and regression)) order by lower(title), id`,
      row.projectId ?? null, row.productId ?? null, row.type, row.type === "regression");
    const there = new Set(row.results.map((x) => x.id));
    const added = cases.filter((c) => !there.has(c.id));
    if (!added.length) throw new Refused(409, row.results.length ? "Every test case of this kind is in it already." : `There are no ${K.label(K.TESTS, row.type).toLowerCase()} test cases for it yet. Add some under Test cases.`);
    row.results = [...row.results, ...added.map((c) => ({ id: c.id, title: c.title, r: "", note: "" }))].slice(0, 500);
    await store(user, row);
    return { added: added.length };
  }
  async function mark(user, data) {
    const row = await changeable(user, data.id);
    if (!["pass", "fail", "skip", ""].includes(data.r)) throw new Refused(400, "Choose passed, failed or skipped.");
    const found = row.results.find((x) => x.id === Number(data.case));
    if (!found) throw new Refused(404, "That test case is not in this run.");
    found.r = data.r;
    if (typeof data.note === "string") found.note = cut(data.note, 500);
    return store(user, row);
  }

  /* ---- Results that come from a machine: a JUnit report, or its numbers ---- */
  function numbers(data) {
    if (typeof data.junit === "string") {
      const found = readReport(data.junit);
      if (!found) throw new Refused(400, "That is not a JUnit XML report.");
      return found;
    }
    const count = (name) => {
      const n = data[name] ?? 0;
      if (!Number.isSafeInteger(n) || n < 0 || n > 1e6) throw new Refused(400, `Send "${name}" as a whole number.`);
      return n;
    };
    return { passed: count("passed"), failed: count("failed"), skipped: count("skipped"), failures: [] };
  }
  function automated(data, found, target, from) {
    const type = K.TESTS.some(([key]) => key === data.type) ? data.type : "regression";
    const build = cut(data.version ?? data.build, 60);
    const link = cut(data.link, 1000);
    const about = [from, ...(found.failures.length ? [`Failed: ${found.failures.join("; ")}`] : [])].filter(Boolean).join("\n").slice(0, 10000);
    return tally({ ...K.newRow("runs"), ...target, title: cut(data.title, 160) || [K.label(K.TESTS, type), "run", build].filter(Boolean).join(" "), type, how: "automated", ranOn: K.today(), build,
      environment: ["local", "staging", "copy", "production"].includes(data.environment) ? data.environment : "staging", passed: found.passed, failed: found.failed, skipped: found.skipped,
      link: link && S.validLink(link) ? link : "", about });
  }
  /* The one who imports a report on the page of a release */
  async function imported(user, data) {
    if (!K.canAdd(user, "runs")) throw noAccess();
    const release = await t.one(user, "releases", Number(data.releaseId) || 0);
    await settled(release.id);
    const row = automated({ ...data, version: release.build }, numbers(data), { releaseId: release.id, projectId: release.projectId, productId: release.productId }, "Imported from a report");
    row.testerId = user.id;
    const id = await t.put(user, "runs", row);
    await t.touched();
    return { id, passed: row.passed, failed: row.failed };
  }

  /* ---- Keys for build machines ---- */
  const keeper = (user) => user.role === "admin" || K.level(user, "quality") >= 3;
  async function keys(user) {
    if (!keeper(user)) throw noAccess();
    return { rows: await t.asServer(() => all(`select k.id, k.name, k.created_at as at, k.used_at as "usedAt", k.revoked_at as "revokedAt", u.name as by, coalesce(p.name, x.name) as "for"
      from ci_keys k join users u on u.id = k.created_by left join projects p on p.id = k.project_id left join products x on x.id = k.product_id order by k.revoked_at is not null, k.id desc`)) };
  }
  async function makeKey(user, { name, projectId, productId }) {
    if (!keeper(user)) throw noAccess();
    const title = cut(name, 80);
    if (!title) throw new Refused(400, "Name the key, like: GitHub Actions of the booking app.", { field: "name" });
    const project = typeof projectId === "string" && projectId ? await get("select id from projects where id = ? and deleted_at is null", projectId) : undefined;
    const product = Number(productId) ? await get("select id from products where id = ? and deleted_at is null", Number(productId)) : undefined;
    if (!project && !product) throw new Refused(400, "Choose what its results are about: a project or a product.", { field: "projectId" });
    const key = `izc_${crypto.randomBytes(32).toString("base64url")}`;
    await t.asServer(async () => {
      const { id } = await get("insert into ci_keys (name, hash, project_id, product_id, created_by) values (?, ?, ?, ?, ?) returning id", title, hashOf(key), project?.id ?? null, product?.id ?? null, user.id);
      await t.noteAudit("ci_keys", id, title, "made a key for test results");
    });
    await t.touched();
    return { key };
  }
  async function revokeKey(user, { id }) {
    if (!keeper(user)) throw noAccess();
    await t.asServer(async () => {
      const found = await get("update ci_keys set revoked_at = now() where id = ? and revoked_at is null returning id, name", Number(id) || 0);
      if (!found) throw notHere(K.KINDS.runs);
      await t.noteAudit("ci_keys", found.id, found.name, "revoked a key for test results");
    });
    await t.touched();
    return {};
  }
  /* Nobody is signed in here. The key says what the results are about, and can do nothing else. */
  async function takeResults(key, data) {
    const found = await get(`select k.id, k.name, k.project_id as "projectId", k.product_id as "productId", k.created_by as "createdBy" from ci_keys k join users u on u.id = k.created_by and u.active
      where k.hash = ? and k.revoked_at is null and (k.project_id is null or exists (select 1 from projects p where p.id = k.project_id and p.deleted_at is null))
      and (k.product_id is null or exists (select 1 from products p where p.id = k.product_id and p.deleted_at is null))`, hashOf(key));
    if (!found) throw new Refused(401, "That key is not in use. Make a new one under Quality, CI keys.");
    await get("select set_config('tracker.by', ?, true)", `Build: ${found.name}`);
    const row = automated(data, numbers(data), { projectId: found.projectId, productId: found.productId }, `Sent with the key "${found.name}"`);
    /* It goes with the release of that version, unless that one was signed off already. */
    const release = row.build && await get(`select id, title, status, owner_id as "ownerId" from releases where build = ? and project_id is not distinct from ? and product_id is not distinct from ? and deleted_at is null and status <> 'cancelled' order by id desc limit 1`,
      row.build, found.projectId, found.productId);
    if (release && !K.SIGNED.includes(release.status)) row.releaseId = release.id;
    const id = await t.put({ id: found.createdBy }, "runs", row);
    await run("update ci_keys set used_at = now() where id = ?", found.id);
    if (row.failed && release) await t.tell([release.ownerId, found.createdBy], "due", "runs", id, row.title, `${row.failed} of ${row.passed + row.failed} tests failed`);
    await t.touched();
    return { run: id, passed: row.passed, failed: row.failed, skipped: row.skipped, result: row.result, release: row.releaseId ?? null };
  }

  /* ---- How things stand ---- */
  async function overview() {
    const today = K.today();
    const weeks = P.span("week", today).all;
    const since = weeks[0].from;
    const perWeek = async (sql) => {
      const found = new Map((await all(sql, since)).map((r) => [r.week, r.n]));
      return weeks.map((w) => found.get(w.from) ?? 0);
    };
    const open = await all("select severity, count(*)::integer as n from bugs where deleted_at is null and status not in ('closed', 'rejected') group by 1");
    const releases = await all(`${AHEAD} where deleted_at is null and status in ('planned', 'testing', 'verified', 'approved') order by planned_on nulls last, id`);
    for (const release of releases) {
      const found = await checks(release);
      Object.assign(release, { ready: found.filter(([, ok]) => ok).length, of: found.length, notes: undefined, rollback: undefined });
    }
    const live = await all(`select distinct on (project_id, product_id) id, title, deployed_on as "deployedOn" from releases where deleted_at is null and status = 'deployed' order by project_id, product_id, deployed_on desc, id desc`);
    const month = await get(`select count(*) filter (where result = 'passed')::integer as passed, count(*) filter (where result = 'failed')::integer as failed from runs where deleted_at is null and ran_on > ?::date - 30`, today);
    return {
      open: Object.fromEntries(open.map((r) => [r.severity, r.n])), releases, live: live.sort((a, b) => (b.deployedOn ?? "").localeCompare(a.deployedOn ?? "")), month,
      weeks: weeks.map(({ from, short, name }) => ({ from, short, name })),
      found: await perWeek(`select date_trunc('week', created_at at time zone '${K.ZONE}')::date::text as week, count(*)::integer as n from bugs where deleted_at is null and (created_at at time zone '${K.ZONE}')::date >= ?::date group by 1`),
      closed: await perWeek(`select date_trunc('week', m.at at time zone '${K.ZONE}')::date::text as week, count(distinct m.record_id)::integer as n from moves m join bugs b on b.id = m.record_id and b.deleted_at is null
        where m.kind = 'bugs' and m.now = 'closed' and (m.at at time zone '${K.ZONE}')::date >= ?::date group by 1`),
    };
  }
  const history = async () => ({
    rows: await all(`select r.id, r.title, r.status, r.risk, r.deployed_on as "deployedOn", s.name as "signedBy", a.name as "approvedBy" from releases r
      left join users s on s.id = r.signed_by left join users a on a.id = r.approved_by
      where r.deleted_at is null and r.status in ('deployed', 'rolledback') order by r.deployed_on desc nulls last, r.id desc limit 200`),
  });
  /* The serious bugs that are theirs to fix */
  const mine = async (user) => ({
    rows: await all("select id, title, severity from bugs where deleted_at is null and assignee_id = ? and severity in ('critical', 'high') and status not in ('closed', 'rejected', 'fixed') order by severity, id", user.id),
  });

  /* ---- The kinds ---- */
  const tiedToSomething = (row) => {
    if (!row.projectId && !row.productId) throw new Refused(400, "Choose the project or the product.", { field: "projectId" });
  };
  const kinds = {
    releases: {
      before: async (row, { old }) => {
        tiedToSomething(row);
        const twin = await t.asServer(() => get(`select 1 as here from releases where build = ? and project_id is not distinct from ? and product_id is not distinct from ? and id <> ? and deleted_at is null and status <> 'cancelled' limit 1`,
          row.build, row.projectId, row.productId, old?.id ?? 0));
        if (twin) throw new Refused(409, `Version ${row.build} has a release already.`, { field: "build" });
        const names = [
          row.productId && (await get("select name from products where id = ?", row.productId))?.name,
          row.projectId && (await get("select name from projects where id = ?", row.projectId))?.name,
        ].filter(Boolean);
        row.title = `${names[0] ?? "Release"} ${row.build}`.slice(0, 160);
      },
      page: async (row) => {
        const bugs = await all(`select id, title, severity, status from bugs where deleted_at is null and status not in ('closed', 'rejected') and ${SAME} order by array_position(array['critical', 'high', 'medium', 'low'], severity), id limit 50`,
          row.projectId ?? null, row.productId ?? null);
        const gate = ["planned", "testing"].includes(row.status) ? { name: "Before QA can sign it off", checks: await checks(row) }
          : row.status === "verified" ? { name: "Before it can be deployed", checks: [...(await checks(row)), [row.risk === "critical" ? "The CEO or the CTO approves it" : "Someone else approves it", false]] } : undefined;
        return { gate, bugs };
      },
      steps: {
        sign: async (row, { user, old }) => {
          need("It cannot be signed off yet.", await checks(old));
          if ((await t.setting("another")) && old.createdBy === user.id) throw new Refused(403, "Someone else signs off the testing of a release you added.");
          row.signedBy = user.id;
        },
        approve: async (row, { user, old }) => {
          need("It cannot be approved yet.", await checks(old));
          if (old.risk === "critical" && !(await holds(user.id, ["ceo", "cto"]))) throw new Refused(403, "Only the CEO or the CTO approves a critical release.");
          row.approvedBy = user.id;
        },
        deploy: async (row) => {
          const { n } = await get(`select count(*)::integer as n from bugs where deleted_at is null and status not in ('closed', 'rejected') and severity = 'critical' and ${SAME}`, row.projectId ?? null, row.productId ?? null);
          if (n) throw new Refused(409, "A critical bug is open. Fix it, or send the release back to testing.");
          row.deployedOn = K.today();
        },
        back: (row) => Object.assign(row, { signedBy: null, approvedBy: null }),
      },
    },
    runs: {
      before: async (row, { user, old }) => {
        if (row.releaseId) {
          const release = await get('select project_id as "projectId", product_id as "productId", build from releases where id = ? and deleted_at is null', row.releaseId);
          if (!release) throw new Refused(400, "That release is not there any more.", { field: "releaseId" });
          Object.assign(row, { projectId: release.projectId, productId: release.productId, build: row.build || release.build });
        }
        tiedToSomething(row);
        await settled(old?.releaseId, row.releaseId);
        /* A run with an outcome has a day and a person, even when the numbers were typed in. */
        if (tally(row).result !== "open") {
          row.ranOn ??= K.today();
          row.testerId ??= user.id;
        }
      },
      beforeRemove: (row) => settled(row.releaseId),
    },
    cases: { before: tiedToSomething },
    bugs: {
      before: async (row, { user, old }) => {
        /* Whoever reported it can say more while it is new. After that it is the team's. */
        if (old && old.status !== "new" && K.level(user, "quality") < 2 && old.assigneeId !== user.id) throw new Refused(403, "The team is working on this bug now. Add a comment instead.");
        if (row.runId && !row.projectId && !row.productId) Object.assign(row, await get('select project_id as "projectId", product_id as "productId" from runs where id = ?', row.runId));
        tiedToSomething(row);
      },
      after: async (row, { old }) => {
        if (["critical", "high"].includes(row.severity) && (!old || !["critical", "high"].includes(old.severity))) {
          await t.tell(await t.peopleWith("quality", 3), "reported", "bugs", row.id, row.title, `${K.label(K.SEVERITY, row.severity)} bug`);
        }
      },
      steps: {
        start: (row, { user }) => Object.assign(row, { assigneeId: row.assigneeId ?? user.id }),
        fix: (row, { user }) => Object.assign(row, { assigneeId: row.assigneeId ?? user.id }),
        verify: async (row, { user }) => {
          if ((await t.setting("another")) && (await broughtTo("bugs", row.id, "fixed")) === user.id) throw new Refused(403, "Someone else checks a fix, not whoever made it.");
        },
        fail: (row) => Object.assign(row, { fixedIn: "" }),
        reopen: (row) => Object.assign(row, { fixedIn: "" }),
      },
    },
  };

  const gauges = {
    releases: async (from, to) => (await get("select count(*)::float8 as n from releases where deleted_at is null and status in ('deployed', 'rolledback') and deployed_on between ?::date and ?::date", from, to)).n,
  };

  return {
    kinds, gauges, takeResults,
    reads: { quality: overview, "release-history": history, "my-bugs": mine, "ci-keys": keys },
    writes: { "fill-run": fill, mark, results: imported, "ci-key": makeKey, "ci-key-revoke": revokeKey },
  };
};

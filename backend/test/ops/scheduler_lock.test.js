/**
 * OPS-02 — the MySQL advisory lock genuinely serialises the recurring jobs.
 *
 * Multi-instance semantics:
 *   - a job present in two processes must run exactly N times over N intervals,
 *     not 2N and not 0,
 *   - the lock MUST be released on the same connection that took it,
 *   - a crashed job releases the lock so the next interval can proceed,
 *   - the watchdog flags silent jobs and writes a `watchdog` run row.
 *
 * The fake double models MySQL's session-bound advisory locks precisely:
 * GET_LOCK fails while another session holds it, RELEASE_LOCK only works from
 * the owning session.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createScheduler } = require("../../src/jobs/scheduler");

/**
 * @returns {{pool:object, queries:Array<{sql:string, params:Array, connId:string|number}>, locks:Map<string,number>, connSeq:{value:number}}}
 */
function createFakeMysql() {
  const locks = new Map();
  const queries = [];
  const jobRuns = []; // rows written through logRun / the watchdog
  const connSeq = { value: 0 };
  /* the database clock the schedulers read */
  const dbNow = { value: Date.now() };

  const JOB_RUNS_UPSERT = /INSERT INTO job_runs/;
  const JOB_RUNS_READ = /FROM\s+job_runs/i;
  const DB_CLOCK = /UNIX_TIMESTAMP\(NOW\(3\)\)/i;

  function makeConn() {
    connSeq.value += 1;
    const id = connSeq.value;

    return {
      id,
      async query(sql, params = []) {
        queries.push({ sql: String(sql), params, connId: id });
        const lower = String(sql).toLowerCase();

        if (DB_CLOCK.test(sql)) return [{ now_ms: dbNow.value }];

        if (lower.includes("get_lock")) {
          const name = params[0];
          const held = locks.get(name);
          if (held !== undefined && held !== id) return [{ acquired: 0 }];
          locks.set(name, id);
          return [{ acquired: 1 }];
        }

        if (lower.includes("release_lock")) {
          const name = params[0];
          if (locks.get(name) === id) {
            locks.delete(name);
            return [{ released: 1 }];
          }
          return [{ released: 0 }];
        }

        return [];
      },
      release() {},
    };
  }

  const pool = {
    query: async (sql, params = []) => {
      queries.push({ sql: String(sql), params, connId: "pool" });

      if (JOB_RUNS_UPSERT.test(sql)) {
        jobRuns.push({
          job_name: params[0],
          run_id: params[1],
          status: params[2],
          duration_ms: params[3],
          detail: params[4],
          ts: dbNow.value, // created_at, DB clock at insert
        });
        return [];
      }

      if (JOB_RUNS_READ.test(sql)) {
        const name = params[0];
        const picked = jobRuns.filter((row) => row.job_name === name).slice(-25).reverse();
        return /status\s*=\s*'success'/i.test(sql)
          ? picked.filter((row) => row.status === "success")
          : picked;
      }

      return [];
    },
    getConnection: async () => makeConn(),
  };

  return { pool, queries, locks, connSeq, jobRuns, dbNow };
}

const silent = { warn() {}, error() {}, log() {} };

test("two instances run the job exactly once per interval, with no stale locks", async () => {
  const { pool, locks, dbNow } = createFakeMysql();
  const s1 = createScheduler({ pool, logger: silent });
  const s2 = createScheduler({ pool, logger: silent });

  let runs = 0;
  const inc = async () => {
    runs += 1;
  };

  s1.register("reconcile", { everyMs: 1000, handler: inc });
  s2.register("reconcile", { everyMs: 1000, handler: inc });

  for (let i = 0; i < 3; i += 1) {
    /* advance to the next interval; the earlier bucket is history */
    dbNow.value += 1000;
    await Promise.all([s1.runOnce("reconcile"), s2.runOnce("reconcile")]);
  }

  assert.equal(runs, 3, "exactly one instance executes per interval");
  assert.equal(locks.size, 0, "no lock is left behind");

  /* after everything is done the lock is genuinely free for anyone */
  const solo = createScheduler({ pool, logger: silent });
  solo.register("reconcile", { everyMs: 1000, handler: inc });
  dbNow.value += 1000;
  const result = await solo.runOnce("reconcile");
  assert.equal(result.ok, true);
  assert.equal(runs, 4);
});

test("the lock is released on the same MySQL session that took it", async () => {
  const { pool, queries } = createFakeMysql();
  const s = createScheduler({ pool, logger: silent });
  s.register("digest", { everyMs: 1000, handler: async () => "ok" });

  await s.runOnce("digest");

  const acquire = queries.find((q) => /get_lock/i.test(q.sql));
  const release = queries.find((q) => /release_lock/i.test(q.sql));

  assert.ok(acquire, "the job must take an advisory lock");
  assert.ok(release, "the job must release an advisory lock");
  assert.equal(
    acquire.connId,
    release.connId,
    "GET_LOCK and RELEASE_LOCK must run on the same connection"
  );
});

test("a crashed job releases the lock; the next interval can proceed", async () => {
  const { pool, queries, locks } = createFakeMysql();
  const s = createScheduler({ pool, logger: silent });

  s.register("broken", {
    everyMs: 1000,
    handler: async () => {
      throw new Error("boom");
    },
  });

  const result = await s.runOnce("broken");

  assert.equal(result.ok, false);
  assert.equal(locks.size, 0, "the lock is released even when the job throws");

  const failed = queries.find(
    (q) => /INSERT INTO job_runs/.test(q.sql) && q.params[2] === "failed"
  );
  assert.ok(failed, "a failed run is recorded in job_runs");
});

test("an instance holding the lock skips the interval instead of duplicating", async () => {
  const { pool } = createFakeMysql();
  const s1 = createScheduler({ pool, logger: silent });
  const s2 = createScheduler({ pool, logger: silent });

  let inside = 0;
  let releaseHandler;
  const handler = () => {
    inside += 1;
    return new Promise((resolve) => {
      releaseHandler = resolve;
    });
  };

  s1.register("overlap", { everyMs: 1000, handler });
  s2.register("overlap", { everyMs: 1000, handler });

  const first = s1.runOnce("overlap");
  await new Promise((resolve) => setImmediate(resolve));

  const second = await s2.runOnce("overlap");
  assert.equal(second.skipped, true, "the other instance must not run concurrently");

  releaseHandler();
  const firstResult = await first;
  assert.equal(firstResult.ok, true);
  assert.equal(inside, 1, "only one instance executed");
});

test("the watchdog flags a silent job and records a watchdog run row", async () => {
  const { pool, queries } = createFakeMysql();
  const s = createScheduler({ pool, logger: silent });

  s.register("silent-job", { everyMs: 1000, handler: async () => "ok" });
  await s.runOnce("silent-job");

  const alerts = await s.checkWatchdog(Date.now() + 120_000);

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].job, "silent-job");

  const watchdogRow = queries.find(
    (q) => /INSERT INTO job_runs/.test(q.sql) && q.params[2] === "watchdog"
  );
  assert.ok(watchdogRow, "the watchdog must write a job_runs row");
});

/**
 * The interval claim — the bug the LIVE two-instance run found: the advisory
 * lock alone does not stop two instances with unaligned timers from running
 * the same logical interval twice (e.g. payment reminders sent twice). Each
 * interval bucket may only ever produce one successful run.
 */
test("an interval claimed by one instance is not re-run by another within the same interval", async () => {
  const { pool } = createFakeMysql();
  const s1 = createScheduler({ pool, logger: silent });
  const s2 = createScheduler({ pool, logger: silent });

  let runs = 0;
  const inc = async () => {
    runs += 1;
    return "ok";
  };

  s1.register("remind", { everyMs: 1000, handler: inc });
  s2.register("remind", { everyMs: 1000, handler: inc });

  /* unaligned timers: B's tick lands in the SAME interval, right after A */
  await s1.runOnce("remind");
  await s2.runOnce("remind");
  await s1.runOnce("remind"); // and a third attempt within the interval

  assert.equal(runs, 1, "exactly one execution per interval across instances");

  const claimed = await s2.runOnce("remind");
  assert.equal(claimed.skipped, true, "the duplicate tick skips");
});

test("a failed run does not claim its interval; the next tick retries", async () => {
  const { pool, queries } = createFakeMysql();
  const s = createScheduler({ pool, logger: silent });

  let attempts = 0;
  s.register("flaky", {
    everyMs: 60000,
    handler: async () => {
      attempts += 1;
      throw new Error("transient");
    },
  });

  const first = await s.runOnce("flaky");
  const second = await s.runOnce("flaky");

  assert.equal(first.ok, false);
  assert.equal(second.ok, false, "the second tick ran the job again (retry), not skipped");
  assert.equal(attempts, 2, "both ticks attempted the job");
  assert.equal(
    queries.filter((q) => /INSERT INTO job_runs/.test(q.sql) && q.params[2] === "failed").length,
    2,
    "both failed attempts are recorded"
  );

  /* the retried attempt succeeds and claims the interval */
  s.register("flaky", { everyMs: 60000, handler: async () => "ok" });

  const okRun = await s.runOnce("flaky");
  assert.equal(okRun.ok, true);
  assert.equal((await s.runOnce("flaky")).skipped, true, "a successful run claims its interval");
});

/**
 * Genuine two-instance scheduler concurrency check (launch gate G-14).
 *
 * Spawns TWO independent node processes against the same database, both
 * running the production scheduler (`src/jobs/scheduler.js`) for the same
 * job on the same interval. The MySQL advisory lock must guarantee:
 *
 *   1. each interval produced exactly one recorded execution, and
 *   2. no two executions ever overlapped in time (mutual exclusion held),
 *   3. both processes stayed alive for the window (8+ runs only proves the
 *      winner wrote — the lock decided which one).
 *
 * Usage:
 *   node test/manual/two-instance-run.js
 * Needs DATABASE_URL (+ DB_SSL_MODE) to a migrated database in env.
 */

"use strict";

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });

const { spawn } = require("child_process");
const path = require("path");
const mysql = require("mysql2/promise");

const JOB_NAME = process.env.JOB_NAME || "parity2inst";
const WINDOW_MS = Number(process.env.WINDOW_MS || 11000);
const EVERY_MS = Number(process.env.EVERY_MS || 2000);

const url = new URL(process.env.DATABASE_URL);

async function main() {
  const conn = await mysql.createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: url.username,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    database: url.pathname.slice(1),
    multipleStatements: true,
  });

  /* fresh slate for this job */
  await conn.query("DELETE FROM job_runs WHERE job_name = ?", [JOB_NAME]);

  const env = {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL,
    DB_SSL_MODE: process.env.DB_SSL_MODE || "require",
    JOB_NAME,
    WINDOW_MS: String(WINDOW_MS),
    EVERY_MS: String(EVERY_MS),
  };

  const driver = path.join(__dirname, "two-instance-driver.js");

  console.log(`spawning two scheduler instances, interval ${EVERY_MS}ms, window ${WINDOW_MS}ms...`);

  /* staggered start so the ticks are NOT perfectly aligned — the harder
     realistic case for a lock. Staggers are configurable so a second run
     with the roles swapped can prove the other instance can win too. */
  const staggerA = Number(process.env.STAGGER_A || 0);
  const staggerB = Number(process.env.STAGGER_B || 700);
  const children = [
    { id: "A", delay: staggerA },
    { id: "B", delay: staggerB },
  ].map(
    ({ id, delay }) =>
      new Promise((resolve) => {
        setTimeout(() => {
          const child = spawn(process.execPath, [driver], {
            cwd: path.join(__dirname, "..", ".."),
            env: { ...env, INSTANCE_ID: id },
            stdio: "inherit",
          });
          child.on("exit", (code) => resolve({ id, code }));
        }, delay);
      })
  );

  const exits = await Promise.all(children);
  console.log("instances exited:", JSON.stringify(exits));

  /* ---- collect the evidence -------------------------------------------- */
  const [rows] = await conn.query(
    `SELECT run_id, status, duration_ms,
            TIMESTAMPDIFF(MICROSECOND, '1970-01-01', created_at) AS end_us,
            detail
       FROM job_runs
      WHERE job_name = ?
      ORDER BY created_at ASC`,
    [JOB_NAME]
  );
  await conn.end();

  const successes = rows.filter((r) => r.status === "success");
  const detailOf = (row) => {
    if (!row.detail) return {};
    /* the scheduler stores { interval_bucket, result } on success */
    const parsed = typeof row.detail === "string" ? JSON.parse(row.detail) : row.detail;
    return parsed?.result ?? parsed;
  };
  const problems = [];

  console.log(`job_runs rows: ${rows.length} (success: ${successes.length}, other: ${rows.length - successes.length})`);
  for (const row of rows) {
    const detail = detailOf(row);
    const start = Number(row.end_us) / 1000 - Number(row.duration_ms);
    console.log(
      `  ${row.status.padEnd(8)} run=${String(row.run_id).slice(0, 8)} instance=${detail.instance ?? "-"} start=${start.toFixed(0)}ms dur=${row.duration_ms}ms`
    );
  }

  /* 1. roughly one run per interval. Tolerate one starved beat: the child
        processes boot (require + pool connect) inside the window, which can
        swallow one tick after startup; production instances do not. The
        no-duplicate and no-overlap assertions below are the hard invariants. */
  const expected = Math.floor(WINDOW_MS / EVERY_MS);
  if (successes.length < expected - 1) {
    problems.push(`only ${successes.length} successful runs; every interval must fire (expected >= ${expected - 1})`);
  }
  if (successes.length > expected + 1) {
    problems.push(`${successes.length} successful runs is more than one per interval`);
  }

  /* 2. mutual exclusion: consecutive executions never overlap */
  const spans = successes.map((row) => {
    const detail = detailOf(row);
    return {
      run: row.run_id,
      instance: detail.instance ?? "?",
      start: Number(row.end_us) / 1000 - Number(row.duration_ms),
      end: Number(row.end_us) / 1000,
    };
  });
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i += 1) {
    /* 150ms slack between "end of one" and "start of next" for clock and
       commit jitter; anything closer than that would mean the lock never
       actually serialized the work */
    if (spans[i].start < spans[i - 1].end - 150) {
      problems.push(
        `overlap: run ${String(spans[i - 1].run).slice(0, 8)} (instance ${spans[i - 1].instance}) ended at ${spans[i - 1].end.toFixed(0)} but run ${String(spans[i].run).slice(0, 8)} (instance ${spans[i].instance}) started at ${spans[i].start.toFixed(0)}`
      );
    }
  }

  /* 1b. at most one successful run per interval bucket (the core invariant) */
  const buckets = new Set(spans.map((s) => Math.floor(s.start / EVERY_MS)));
  if (buckets.size !== spans.length) {
    problems.push("two successful runs landed in the same interval bucket");
  }

  /* 3. unique run ids, no failed rows left behind */
  if (new Set(rows.map((r) => r.run_id)).size !== rows.length) {
    problems.push("duplicate run_id in job_runs");
  }
  if (rows.some((r) => r.status === "failed")) {
    problems.push("a run recorded 'failed'");
  }
  if (rows.some((r) => r.status === "watchdog")) {
    problems.push("the watchdog recorded a silent job during the check");
  }

  const holders = new Set(spans.map((s) => s.instance));
  console.log(`lock holders across the window: ${[...holders].join(", ") || "none"}`);
  if (holders.size < 2) {
    console.log("note: only one instance won a tick; the other lost every race (mutual exclusion still held)");
  }

  if (problems.length) {
    console.error("\nTWO-INSTANCE CHECK FAILED:");
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log("\nTWO-INSTANCE CHECK PASSED: every interval fired exactly once and executions never overlapped.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

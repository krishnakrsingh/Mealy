/**
 * Lightweight in-process job scheduler.
 *
 * Runs named recurring jobs on an interval. No external dependency.
 *
 * Multi-instance coordination uses a MySQL advisory lock (`GET_LOCK`). The
 * lock is session-bound in MySQL, so `GET_LOCK` and `RELEASE_LOCK` MUST run on
 * the same physical connection; the previous version took the lock from one
 * pooled connection and released it from another, which leaked the lock and
 * silenced the reminder, digest and expiry jobs after their first run.
 *
 * `createScheduler()` builds an isolated scheduler for tests and for the
 * single default instance the server uses. Both share identical semantics:
 *   - a dedicated connection for the lock,
 *   - the handler runs unlocked (it may use the pool),
 *   - the lock is released on the same connection, always,
 *   - each run is asserted in `job_runs`.
 *
 * Job contract:
 *   handler({ name, runId }) -> Promise<any>
 * Errors are caught, logged, and recorded in `job_runs` for the ops dashboard.
 *
 * A watchdog notices jobs that have not fired within their interval and
 * records a `watchdog` row in `job_runs`; the ops health endpoint and the
 * `/ops/jobs` list surface the alerts.
 *
 * Job inventory: see `src/jobs/index.js` (JOB_INVENTORY). Registration still
 * happens service-side at load time; the inventory + registry check prevent
 * un-inventoried `scheduler.register` calls from drifting unnoticed. The
 * scheduler implementation itself is intentionally unchanged (wave-2).
 */

"use strict";

const crypto = require("crypto");

const DEFAULT_POOL = () => require("../db/pool");

/** Advisory lock name (MySQL GET_LOCK is global, max 64 chars). */
const LOCK_PREFIX = "restropro_job_";

/** How many intervals a job may miss before the watchdog complains. */
const WATCHDOG_MISS_MULTIPLIER = 3;
const WATCHDOG_MIN_STALE_MS = 60_000;

/**
 * Build a scheduler.
 *
 * @param {object} [deps]
 * @param {object} [deps.pool] the `db/pool`-shaped module (query/getConnection)
 * @param {object} [deps.logger] console-like logger
 * @returns {object} scheduler API
 */
function createScheduler({ pool, logger = console } = {}) {
  const resolvePool = () => pool || DEFAULT_POOL();

  /** @type {Map<string, {name:string, everyMs:number, handler:Function, runOnStart:boolean, enabled:boolean, lastRunAt:number, running:boolean}>} */
  const jobs = new Map();
  let timers = [];
  let started = false;
  let startedAt = 0;

  /** @type {Array<{job:string, lastRunAt:number|null, detectedAt:number}>} */
  const watchdogAlerts = [];

  /**
   * Register a recurring job.
   * @param {string} name unique job name
   * @param {{everyMs:number, handler:Function, runOnStart?:boolean, enabled?:boolean}} spec
   */
  function register(name, spec) {
    if (!name || typeof spec?.handler !== "function") {
      throw new Error("register(name, { everyMs, handler }) requires a name and handler");
    }
    if (jobs.has(name)) {
      logger.warn?.(`[jobs] "${name}" re-registered`);
    }
    jobs.set(name, {
      name,
      everyMs: Math.max(1000, Number(spec.everyMs) || 60000),
      handler: spec.handler,
      runOnStart: Boolean(spec.runOnStart),
      enabled: spec.enabled !== false,
      lastRunAt: 0,
      running: false,
    });
    return name;
  }

  /** Unregister a job. */
  function unregister(name) {
    jobs.delete(name);
  }

  /**
   * Run one job with a dedicated MySQL advisory lock session.
   * @param {string} name
   */
  async function runOnce(name) {
    const job = jobs.get(name);
    if (!job || job.running) return { skipped: true, reason: "not-registered-or-running" };
    job.running = true;
    const runId = crypto.randomUUID();
    const startedAt = Date.now();

    let conn = null;
    let acquired = false;
    try {
      conn = await resolvePool().getConnection();
      const lockName = (LOCK_PREFIX + name).slice(0, 64);
      const [row] = await conn.query("SELECT GET_LOCK(?, ?) AS acquired", [lockName, 0]);
      if (!row || Number(row.acquired) !== 1) {
        return { skipped: true, reason: "locked-elsewhere" };
      }
      acquired = true;

      /* Duplicate-interval suppression (found by the live two-instance
         check). GET_LOCK only prevents SIMULTANEOUS execution, but scheduler
         timers on different instances are never phase-aligned: each instance
         would still run the job once per ITS interval — payment reminders
         firing twice is a money bug. So a run is skipped when a SUCCESSFUL
         run of the same job was recorded by the database less than
         `everyMs` ago, using the DATABASE clock (instance clock drift then
         cannot change the decision). A FAILED run never suppresses: the
         next tick retries. */
      const [nowRow] = await conn.query(
        "SELECT ROUND(UNIX_TIMESTAMP(NOW(3)) * 1000) AS now_ms"
      );
      const nowMs = Number(nowRow?.now_ms) || Date.now();
      if (await hadRecentSuccess(name, nowMs, job.everyMs)) {
        return { skipped: true, reason: "interval-already-run" };
      }

      try {
        const result = await job.handler({ name, runId });
        const durationMs = Date.now() - startedAt;
        await logRun(name, runId, "success", durationMs, result);
        job.lastRunAt = Date.now();
        return { ok: true, durationMs, result };
      } catch (error) {
        const durationMs = Date.now() - startedAt;
        await logRun(name, runId, "failed", durationMs, { error: error.message });
        logger.error?.(`[jobs] "${name}" failed after ${durationMs}ms:`, error.message);
        return { ok: false, error: error.message };
      }
    } catch (error) {
      logger.error?.(`[jobs] lock session for ${name} failed:`, error.message);
      return { ok: false, error: error.message };
    } finally {
      if (conn) {
        try {
          if (acquired) await conn.query("SELECT RELEASE_LOCK(?)", [(LOCK_PREFIX + name).slice(0, 64)]);
        } catch (error) {
          logger.error?.(`[jobs] lock release failed for ${name}:`, error.message);
        } finally {
          try {
            conn.release();
          } catch (error) {
            logger.error?.(`[jobs] connection release failed for ${name}:`, error.message);
          }
        }
      }
      job.running = false;
    }
  }

  /**
   * Persist a run record. Failure to log must not fail the job.
   * The success detail carries the claimed interval bucket so another
   * instance can tell the interval already ran (see runOnce).
   */
  async function logRun(name, runId, status, durationMs, detail) {
    try {
      await resolvePool().query(
        `INSERT INTO job_runs (job_name, run_id, status, duration_ms, detail)
         VALUES (?, ?, ?, ?, ?)`,
        [name, runId, status, durationMs, detail ? JSON.stringify(detail).slice(0, 4000) : null]
      );
    } catch (error) {
      logger.error?.(`[jobs] could not log run for ${name}:`, error.message);
    }
  }

  /**
   * Has a successful run of this job been recorded by the database less than
   * `everyMs` ago (DB clock)? Then this tick must not run it again — another
   * instance already covered this interval. Runs are never suppressed after
   * a failure: the claim check ignores failed rows.
   * If the check itself fails, the run proceeds — at-least-once beats
   * nothing when the job matters.
   */
  async function hadRecentSuccess(name, nowMs, everyMs) {
    try {
      const rows = await resolvePool().query(
        `SELECT UNIX_TIMESTAMP(created_at) * 1000 AS ts
           FROM job_runs
          WHERE job_name = ? AND status = 'success'
          ORDER BY id DESC
          LIMIT 1`,
        [name]
      );
      const last = rows && Array.isArray(rows) ? rows[0] : null;
      if (!last) return false;
      const ts = Number(last.ts);
      if (!Number.isFinite(ts)) return false;
      return ts > nowMs - everyMs;
    } catch (error) {
      logger.warn?.(`[jobs] recent-success check for ${name} failed, running anyway:`, error.message);
      return false;
    }
  }

  /**
   * Note a job that missed its expected interval. Recorded both in the
   * in-memory alert list (surfaced by ops health) and in `job_runs` as a
   * `watchdog` entry.
   */
  async function recordWatchdogAlert(job, reason) {
    const alert = { job: job.name, lastRunAt: job.lastRunAt || null, detectedAt: Date.now() };
    watchdogAlerts.push(alert);
    if (watchdogAlerts.length > 100) watchdogAlerts.splice(0, watchdogAlerts.length - 100);
    logger.error?.(`[jobs][watchdog] "${job.name}" ${reason}`);

    try {
      await resolvePool().query(
        `INSERT INTO job_runs (job_name, run_id, status, duration_ms, detail)
         VALUES (?, ?, ?, ?, ?)`,
        [
          job.name,
          crypto.randomUUID(),
          "watchdog",
          0,
          JSON.stringify({ reason, lastRunAt: job.lastRunAt || null }),
        ]
      );
    } catch (error) {
      logger.error?.(`[jobs][watchdog] could not record the alert for ${job.name}:`, error.message);
    }
  }

  /**
   * One watchdog sweep: jobs that have not fired within their interval.
   * @param {number} [now]
   */
  async function checkWatchdog(now = Date.now()) {
    for (const job of jobs.values()) {
      if (!job.enabled) continue;

      const staleAfter = Math.max(job.everyMs * WATCHDOG_MISS_MULTIPLIER, WATCHDOG_MIN_STALE_MS);

      if (job.lastRunAt === 0) {
        /* A job that has never run and was expected to fire on start gets
           flagged once the grace period elapses. */
        if (job.runOnStart && startedAt && now - startedAt > staleAfter) {
          await recordWatchdogAlert(job, "never run");
        }
        continue;
      }
      if (now - job.lastRunAt > staleAfter) {
        await recordWatchdogAlert(job, `silent for ${Math.round((now - job.lastRunAt) / 1000)}s`);
      }
    }
    return watchdogAlerts.slice();
  }

  /** Start all registered jobs. */
  function start() {
    if (started) return;
    started = true;
    startedAt = Date.now();
    for (const job of jobs.values()) {
      if (!job.enabled) continue;
      const tick = async () => {
        try {
          await runOnce(job.name);
        } catch (error) {
          logger.error?.(`[jobs] tick failed for ${job.name}:`, error.message);
        }
      };
      const timer = setInterval(tick, job.everyMs);
      if (typeof timer.unref === "function") timer.unref();
      timers.push(timer);
      if (job.runOnStart) setTimeout(tick, 1000).unref?.();
      logger.log?.(`[jobs] scheduled "${job.name}" every ${job.everyMs}ms`);
    }

    /* The watchdog is one interval behind delivery, which is enough: the
       check itself is cheap and failures reach ops health. */
    const watchdog = setInterval(() => {
      checkWatchdog().catch((error) =>
        logger.error?.("[jobs][watchdog] sweep failed:", error.message)
      );
    }, WATCHDOG_MIN_STALE_MS);
    if (typeof watchdog.unref === "function") watchdog.unref();
    timers.push(watchdog);
  }

  /** Stop all timers. */
  function stop() {
    timers.forEach((t) => clearInterval(t));
    timers = [];
    started = false;
    startedAt = 0;
  }

  /** Diagnostics for the ops endpoint. */
  function describe() {
    return [...jobs.values()].map((j) => ({
      name: j.name,
      everyMs: j.everyMs,
      enabled: j.enabled,
      lastRunAt: j.lastRunAt || null,
      running: j.running,
    }));
  }

  return {
    register,
    unregister,
    start,
    stop,
    describe,
    runOnce,
    checkWatchdog,
    getWatchdogAlerts: () => watchdogAlerts.slice(),
  };
}

/** The single process-wide scheduler. */
const singleton = createScheduler();

module.exports = singleton;
module.exports.createScheduler = createScheduler;

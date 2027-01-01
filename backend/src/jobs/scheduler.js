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
const LOCK_PREFIX = "mealy_job_";

/** How many intervals a job may miss before the watchdog complains. */
const WATCHDOG_MISS_MULTIPLIER = 3;
const WATCHDOG_MIN_STALE_MS = 60_000;
/** Cooldown between repeated watchdog alerts for the same job (anti-flood). */
const WATCHDOG_ALERT_COOLDOWN_MS = 10 * 60 * 1000;
/** Floor for the per-job handler timeout. */
const HANDLER_TIMEOUT_MIN_MS = 60_000;

/**
 * Reject if `promise` does not settle within `ms` — a hung handler must not
 * wedge its scheduler slot forever.
 */
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label || "operation"} timed out after ${ms}ms`)),
      ms
    );
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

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

  /** @type {Array<{job:string, lastRunAt:number|null, detectedAt:number}>} one active episode per job; cleared on success */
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
      logger.warn?.({ msg: "[jobs] job re-registered", event: "job.reregistered", job: name });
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
        /* Every attempt counts as activity: a failing job is not "silent". */
        job.lastRunAt = Date.now();
        const result = await withTimeout(
          job.handler({ name, runId }),
          Math.max(job.everyMs, HANDLER_TIMEOUT_MIN_MS),
          `job "${name}"`
        );
        const durationMs = Date.now() - startedAt;
        /* Record the DB-clock interval bucket claimed by this run so another
           instance can tell this interval is already covered. */
        await logRun(name, runId, "success", durationMs, {
          result,
          bucket: Math.floor(nowMs / job.everyMs),
        });
        clearWatchdogAlert(name);
        return { ok: true, durationMs, result };
      } catch (error) {
        const durationMs = Date.now() - startedAt;
        await logRun(name, runId, "failed", durationMs, { error: error.message });
        logger.error?.({
          msg: "[jobs] job failed",
          event: "job.failed",
          job: name,
          runId,
          durationMs,
          err: error.message,
        });
        return { ok: false, error: error.message };
      }
    } catch (error) {
      logger.error?.({
        msg: "[jobs] lock session failed",
        event: "job.lock_session_failed",
        job: name,
        runId,
        err: error.message,
      });
      return { ok: false, error: error.message };
    } finally {
      if (conn) {
        try {
          if (acquired) await conn.query("SELECT RELEASE_LOCK(?)", [(LOCK_PREFIX + name).slice(0, 64)]);
        } catch (error) {
          logger.error?.({
            msg: "[jobs] lock release failed",
            event: "job.lock_release_failed",
            job: name,
            runId,
            err: error.message,
          });
        } finally {
          try {
            conn.release();
          } catch (error) {
            logger.error?.({
              msg: "[jobs] connection release failed",
              event: "job.connection_release_failed",
              job: name,
              runId,
              err: error.message,
            });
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
      logger.error?.({
        msg: "[jobs] could not log run",
        event: "job.log_run_failed",
        job: name,
        runId,
        err: error.message,
      });
    }
  }

  /**
   * Latest successful run of this job, from the shared DB (clock/source of
   * truth), with the interval bucket recorded at run time. Returns null when
   * there is no success row or the lookup fails.
   */
  async function getLastSuccessRow(name) {
    try {
      const rows = await resolvePool().query(
        `SELECT UNIX_TIMESTAMP(created_at) * 1000 AS ts, detail
           FROM job_runs
          WHERE job_name = ? AND status = 'success'
          ORDER BY id DESC
          LIMIT 1`,
        [name]
      );
      return rows && Array.isArray(rows) ? rows[0] || null : null;
    } catch (error) {
      logger.warn?.({
        msg: "[jobs] recent-success check failed, running anyway",
        event: "job.recent_success_check_failed",
        job: name,
        err: error.message,
      });
      return null;
    }
  }

  /** DB-clock timestamp (ms) of the last success, or 0 if none/unknown. */
  async function getLastSuccessAt(name) {
    const last = await getLastSuccessRow(name);
    const ts = Number(last?.ts);
    return Number.isFinite(ts) ? ts : 0;
  }

  /**
   * Was this interval bucket already claimed by a successful run anywhere?
   * Compare explicit interval buckets instead of a rolling timestamp window:
   * a run logged at T+D used to suppress tick T+e (only T+2e ran), halving
   * every job's effective cadence. Failed rows never claim an interval.
   * If the check itself fails, the run proceeds — at-least-once beats nothing.
   */
  async function hadRecentSuccess(name, nowMs, everyMs) {
    const last = await getLastSuccessRow(name);
    if (!last) return false;
    const currentBucket = Math.floor(nowMs / everyMs);
    let lastBucket = null;
    if (last.detail) {
      try {
        const detail = typeof last.detail === "string" ? JSON.parse(last.detail) : last.detail;
        if (detail && Number.isFinite(detail.bucket)) lastBucket = detail.bucket;
      } catch (err) {
        // Legacy or malformed detail JSON falls back to created_at timestamp below.
        logger.warn?.(`[scheduler] ignoring unreadable detail for job "${name}": ${err?.message || err}`);
      }
    }
    if (lastBucket === null) {
      /* Older rows have no recorded bucket: fall back to their created_at. */
      const ts = Number(last.ts);
      if (!Number.isFinite(ts)) return false;
      lastBucket = Math.floor(ts / everyMs);
    }
    return lastBucket === currentBucket;
  }

  /**
   * Note a job that missed its expected interval. One active episode per job:
   * a cooldown stops a 60s sweep from flooding `job_runs`, and a success
   * clears the episode (see clearWatchdogAlert).
   */
  async function recordWatchdogAlert(job, reason, now = Date.now()) {
    const existing = watchdogAlerts.find((a) => a.job === job.name);
    if (existing && now - existing.detectedAt < WATCHDOG_ALERT_COOLDOWN_MS) return;
    if (existing) watchdogAlerts.splice(watchdogAlerts.indexOf(existing), 1);

    const alert = { job: job.name, lastRunAt: job.lastRunAt || null, detectedAt: now };
    watchdogAlerts.push(alert);
    if (watchdogAlerts.length > 100) watchdogAlerts.splice(0, watchdogAlerts.length - 100);
    logger.error?.({
      msg: "[jobs][watchdog] job stale",
      event: "job.watchdog",
      job: job.name,
      reason,
      lastRunAt: alert.lastRunAt,
    });

    try {
      await resolvePool().query(
        `INSERT INTO job_runs (job_name, run_id, status, duration_ms, detail)
         VALUES (?, ?, ?, ?, ?)`,
        [
          job.name,
          crypto.randomUUID(),
          "watchdog",
          0,
          JSON.stringify({ reason, lastRunAt: alert.lastRunAt }),
        ]
      );
    } catch (error) {
      logger.error?.({
        msg: "[jobs][watchdog] could not record alert",
        event: "job.watchdog_record_failed",
        job: job.name,
        err: error.message,
      });
    }
  }

  /** Clear a job's active watchdog episode after a success. */
  function clearWatchdogAlert(name) {
    const idx = watchdogAlerts.findIndex((a) => a.job === name);
    if (idx !== -1) watchdogAlerts.splice(idx, 1);
  }

  /**
   * One watchdog sweep: jobs that have not fired within their interval.
   * The shared DB's last success is the source of truth (a follower instance
   * never takes the lock, so its local `lastRunAt` alone would false-alert).
   * Local `lastRunAt` is also considered so a job that keeps failing is not
   * mislabelled "silent".
   * @param {number} [now]
   */
  async function checkWatchdog(now = Date.now()) {
    for (const job of jobs.values()) {
      if (!job.enabled) continue;

      const staleAfter = Math.max(job.everyMs * WATCHDOG_MISS_MULTIPLIER, WATCHDOG_MIN_STALE_MS);
      const lastSuccess = await getLastSuccessAt(job.name);

      if (lastSuccess === 0) {
        /* Never succeeded anywhere — flag after grace, regardless of
           runOnStart. */
        const since = startedAt || job.lastRunAt || now;
        if (now - since > staleAfter) {
          await recordWatchdogAlert(job, "never succeeded", now);
        }
        continue;
      }

      const activeAt = Math.max(lastSuccess, job.lastRunAt || 0);
      if (now - activeAt > staleAfter) {
        await recordWatchdogAlert(job, `silent for ${Math.round((now - activeAt) / 1000)}s`, now);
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
          logger.error?.({
            msg: "[jobs] tick failed",
            event: "job.tick_failed",
            job: job.name,
            err: error.message,
          });
        }
      };
      const timer = setInterval(tick, job.everyMs);
      if (typeof timer.unref === "function") timer.unref();
      timers.push(timer);
      if (job.runOnStart) setTimeout(tick, 1000).unref?.();
      logger.log?.({
        msg: "[jobs] job scheduled",
        event: "job.scheduled",
        job: job.name,
        everyMs: job.everyMs,
      });
    }

    /* The watchdog is one interval behind delivery, which is enough: the
       check itself is cheap and failures reach ops health. */
    const watchdog = setInterval(() => {
      checkWatchdog().catch((error) =>
        logger.error?.({
          msg: "[jobs][watchdog] sweep failed",
          event: "job.watchdog_sweep_failed",
          err: error.message,
        })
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

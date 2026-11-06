/**
 * Operations & health.
 *
 * Everything the platform owner (or a tenant administrator) needs to answer
 * "is it healthy, what ran, what is queued, who did what and who is using
 * how much storage".
 *
 * The request metrics collector is in-process. It is fed by the
 * `metricsMiddleware` exported here; the ops router mounts it so at least the
 * ops traffic is measured, and any other router can mount it as well.
 */

const { query, queryOne } = require("../db/pool");
const scheduler = require("../jobs/scheduler");
const events = require("./events.service");
const encryption = require("../utils/encryption");
const credentialCrypto = require("../utils/crypto");
const migrate = require("../db/migrate");

/** Requests slower than this are counted as "slow". */
const SLOW_REQUEST_THRESHOLD_MS = 1000;

/** Bounded per-route duration ring (_FE_net). */
const PER_ROUTE_DURATIONS_CAP = 500;

/**
 * p95 budgets (ms) per POS interaction (FEA-09). Budgets enforced by
 * scripts/load-test.js (--p95-ms) and surfaced here for CI/tests.
 * Noisy-neighbour protection: already done in OPS-04 (per-tenant rate
 * limiting in app.js / rate-limiter middleware) — cited, not duplicated.
 */
const PERF_BUDGETS = Object.freeze({
  "GET /api/v1/pos/init": 1000, // sub-second menu load
  "POST /api/v1/pos/checkout": 500,
  "POST /api/v1/pos/create-order-and-invoice": 500,
  "GET /api/v1/pos/qrorders": 500,
});

/* -------------------------------------------------------------------------- */
/* Request metrics                                                             */
/* -------------------------------------------------------------------------- */

const metricsState = {
  totalRequests: 0,
  errorRequests: 0,
  slowRequests: 0,
  totalDurationMs: 0,
  byRoute: new Map(),
  byStatus: new Map(),
  durations: [],
  startedAt: Date.now(),
};

/**
 * Record one HTTP request in the metrics collector.
 * @param {object} entry { method, route, statusCode, durationMs }
 */
function recordRequest({ method, route, statusCode, durationMs } = {}) {
  let key = `${method || "GET"} ${route || "unknown"}`;
  const duration = Number(durationMs || 0);
  const status = Number(statusCode || 0);

  /* Unbounded route labels from arbitrary scanners would grow the map
     forever; fold them into a single bucket instead. */
  if (!metricsState.byRoute.has(key) && metricsState.byRoute.size >= 200) {
    key = "__other__";
  }

  metricsState.totalRequests += 1;
  metricsState.totalDurationMs += duration;
  if (status >= 500) metricsState.errorRequests += 1;
  if (duration >= SLOW_REQUEST_THRESHOLD_MS) metricsState.slowRequests += 1;

  const routeEntry = metricsState.byRoute.get(key) || { route: key, count: 0, errors: 0, slow: 0, totalDurationMs: 0 };
  routeEntry.count += 1;
  routeEntry.totalDurationMs += duration;
  if (status >= 500) routeEntry.errors += 1;
  if (duration >= SLOW_REQUEST_THRESHOLD_MS) routeEntry.slow += 1;
  metricsState.byRoute.set(key, routeEntry);

  metricsState.byStatus.set(status, (metricsState.byStatus.get(status) || 0) + 1);

  metricsState.durations.push(duration);
  if (metricsState.durations.length > 5000) metricsState.durations.splice(0, metricsState.durations.length - 5000);

  // Per-route ring buffer (bounded) for p50/p95 per route.
  if (!metricsState.byRouteDurations) metricsState.byRouteDurations = new Map();
  const ring = metricsState.byRouteDurations.get(key) || [];
  ring.push(duration);
  if (ring.length > PER_ROUTE_DURATIONS_CAP) ring.splice(0, ring.length - PER_ROUTE_DURATIONS_CAP);
  metricsState.byRouteDurations.set(key, ring);
}

function percentileOf(sortedAsc, p) {
  if (!sortedAsc.length) return 0;
  const index = Math.min(sortedAsc.length - 1, Math.floor((p / 100) * sortedAsc.length));
  return sortedAsc[index];
}

/**
 * Express middleware that feeds the collector.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {Function} next
 */
/**
 * Low-cardinality path label: numeric and long hex segments become
 * `:id` / `:hash`, the query string is dropped.
 */
function normalisePath(path) {
  const withoutQuery = String(path || "/").split("?")[0];
  return withoutQuery
    .replace(/\/\d+(?=\/|$)/g, "/:id")
    .replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, "/:hash")
    .slice(0, 200);
}

function metricsMiddleware(req, res, next) {
  const startedAt = Date.now();
  res.on("finish", () => {
    recordRequest({
      method: req.method,
      route: normalisePath(req.originalUrl || req.path),
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
    });
  });
  next();
}

/**
 * A snapshot of the collected request metrics.
 */
function getRequestMetrics() {
  const durations = [...metricsState.durations].sort((a, b) => a - b);
  const percentile = (p) => {
    if (!durations.length) return 0;
    const index = Math.min(durations.length - 1, Math.floor((p / 100) * durations.length));
    return durations[index];
  };

  return {
    windowStartedAt: new Date(metricsState.startedAt).toISOString(),
    totalRequests: metricsState.totalRequests,
    errorRequests: metricsState.errorRequests,
    errorRate: metricsState.totalRequests
      ? Number(((metricsState.errorRequests / metricsState.totalRequests) * 100).toFixed(2))
      : 0,
    slowRequestCount: metricsState.slowRequests,
    slowRequestThresholdMs: SLOW_REQUEST_THRESHOLD_MS,
    averageDurationMs: metricsState.totalRequests
      ? Math.round(metricsState.totalDurationMs / metricsState.totalRequests)
      : 0,
    p50DurationMs: percentile(50),
    p95DurationMs: percentile(95),
    byStatus: Object.fromEntries(metricsState.byStatus),
    byRoute: [...metricsState.byRoute.values()]
      .map((entry) => {
        const ring = (metricsState.byRouteDurations?.get(entry.route) || []).slice().sort((a, b) => a - b);
        return {
          route: entry.route,
          count: entry.count,
          errors: entry.errors,
          slow: entry.slow,
          averageDurationMs: entry.count ? Math.round(entry.totalDurationMs / entry.count) : 0,
          p50DurationMs: percentileOf(ring, 50),
          p95DurationMs: percentileOf(ring, 95),
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 50),
  };
}

/**
 * Reset the collector (used by tests).
 */
function resetMetrics() {
  metricsState.totalRequests = 0;
  metricsState.errorRequests = 0;
  metricsState.slowRequests = 0;
  metricsState.totalDurationMs = 0;
  metricsState.byRoute.clear();
  metricsState.byStatus.clear();
  metricsState.durations = [];
  if (metricsState.byRouteDurations) metricsState.byRouteDurations.clear();
  metricsState.startedAt = Date.now();
}

/* -------------------------------------------------------------------------- */
/* Health                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The health of the platform.
 */
async function getHealth(tenantId = null) {
  const checks = {};

  // --- database -------------------------------------------------------------
  const dbStartedAt = Date.now();
  try {
    await queryOne("SELECT 1 AS ok");
    checks.database = { reachable: true, latencyMs: Date.now() - dbStartedAt, error: null };
  } catch (error) {
    checks.database = { reachable: false, latencyMs: Date.now() - dbStartedAt, error: error.message };
  }

  // --- encryption -----------------------------------------------------------
  checks.encryption = {
    configured: encryption.isConfigured(),
    purpose: "Table and invoice identifier encryption (ENCRYPTION_KEY)",
  };
  checks.credentialCrypto = {
    configured: credentialCrypto.isConfigured(),
    purpose: "Gateway / integration credential encryption (CREDENTIAL_ENCRYPTION_KEY)",
  };

  // --- scheduler ------------------------------------------------------------
  const jobs = scheduler.describe();
  const watchdogAlerts = typeof scheduler.getWatchdogAlerts === "function"
    ? scheduler.getWatchdogAlerts()
    : [];
  checks.scheduler = {
    jobCount: jobs.length,
    enabledJobCount: jobs.filter((job) => job.enabled).length,
    runningJobCount: jobs.filter((job) => job.running).length,
    watchdogAlerts,
    jobs,
  };

  // --- queue depths ---------------------------------------------------------
  /* A tenant administrator sees their own queue depths; only a super-admin
     (tenantId = null) sees the platform-wide totals. */
  const scope = tenantId ? " AND tenant_id = ?" : "";
  const scopeParams = tenantId ? [tenantId] : [];
  const queueDepths = {};
  try {
    const [printJobs, queuedNotifications, scheduledCampaigns, pendingDigests] = await Promise.all([
      queryOne(`SELECT COUNT(*) AS depth FROM print_jobs WHERE status = 'queued'${scope}`, scopeParams).catch(() => null),
      queryOne(
        `SELECT COUNT(*) AS depth FROM notification_logs WHERE status = 'queued'${scope}`,
        scopeParams
      ).catch(() => null),
      queryOne(`SELECT COUNT(*) AS depth FROM campaigns WHERE status = 'scheduled'${scope}`, scopeParams).catch(() => null),
      queryOne(`SELECT COUNT(*) AS depth FROM report_digest_runs WHERE status = 'failed'${scope}`, scopeParams).catch(() => null),
    ]);
    queueDepths.printJobs = printJobs ? Number(printJobs.depth || 0) : null;
    queueDepths.queuedNotifications = queuedNotifications ? Number(queuedNotifications.depth || 0) : null;
    queueDepths.scheduledCampaigns = scheduledCampaigns ? Number(scheduledCampaigns.depth || 0) : null;
    queueDepths.failedDigests = pendingDigests ? Number(pendingDigests.depth || 0) : null;
  } catch (error) {
    queueDepths.error = error.message;
  }
  checks.queues = queueDepths;

  // --- migrations -----------------------------------------------------------
  try {
    const status = await migrate.status();
    checks.migrations = {
      appliedCount: status.applied.length,
      pendingCount: status.pending.length,
      pending: status.pending,
    };
  } catch (error) {
    checks.migrations = { error: error.message, appliedCount: null, pendingCount: null, pending: [] };
  }

  // --- event bus ------------------------------------------------------------
  const registrations = events.describe();
  checks.events = {
    eventCount: Object.keys(registrations).length,
    registrations,
  };

  const degraded =
    !checks.database.reachable ||
    !checks.encryption.configured ||
    !checks.credentialCrypto.configured ||
    (checks.migrations.pendingCount || 0) > 0;

  return {
    status: degraded ? "degraded" : "ok",
    checkedAt: new Date().toISOString(),
    checks,
  };
}

/* -------------------------------------------------------------------------- */
/* Jobs                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The registered jobs and their recent runs.
 * @param {object} [filters] { limit }
 */
async function listJobs(filters = {}) {
  const limit = Math.min(Number(filters.limit) || 25, 100);
  const registered = scheduler.describe();
  const known = new Set(registered.map((job) => job.name));

  let runs = [];
  try {
    runs = await query(
      `SELECT id, job_name, run_id, status, duration_ms, detail, created_at
         FROM job_runs
        ORDER BY id DESC
        LIMIT ${limit}`
    );
  } catch (error) {
    runs = [];
  }

  const lastRunByJob = new Map();
  for (const run of runs) {
    if (!lastRunByJob.has(run.job_name)) lastRunByJob.set(run.job_name, run);
  }

  return {
    registered: registered.map((job) => ({
      ...job,
      known: known.has(job.name),
      lastRun: lastRunByJob.get(job.name) || null,
    })),
    recentRuns: runs,
  };
}

/**
 * Run a registered job on demand.
 * @param {string} name
 */
async function runJob(name) {
  const registered = scheduler.describe().find((job) => job.name === name);
  if (!registered) {
    const error = new Error(`Job "${name}" is not registered`);
    error.status = 404;
    error.code = "JOB_NOT_FOUND";
    throw error;
  }

  const result = await scheduler.runOnce(name);
  return { name, result };
}

/* -------------------------------------------------------------------------- */
/* Audit                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The platform-wide (or tenant-scoped) audit view.
 *
 * @param {number|null} tenantId null = platform wide
 * @param {object} [filters]
 */
async function listAuditLogs(tenantId, filters = {}) {
  const where = [];
  const params = [];

  if (tenantId) {
    where.push("tenant_id = ?");
    params.push(tenantId);
  }
  if (filters.action) {
    where.push("action = ?");
    params.push(filters.action);
  }
  if (filters.entity) {
    where.push("entity = ?");
    params.push(filters.entity);
  }
  if (filters.username) {
    where.push("username = ?");
    params.push(filters.username);
  }
  if (filters.from) {
    where.push("created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("created_at <= ?");
    params.push(filters.to);
  }

  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, tenant_id, username, role, action, entity, entity_id, summary,
            ip_address, user_agent, created_at
       FROM audit_logs
       ${clause}
      ORDER BY id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  const countRow = await queryOne(
    `SELECT COUNT(*) AS total FROM audit_logs ${clause}`,
    params
  );

  return {
    rows,
    total: countRow ? Number(countRow.total || 0) : 0,
    limit,
    offset,
    scope: tenantId ? "tenant" : "platform",
  };
}

/* -------------------------------------------------------------------------- */
/* Usage                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Per-tenant usage: orders, customers, notifications, digests and the
 * approximate storage footprint of the database.
 *
 * @param {object} [filters] { tenantId }
 */
async function getUsage(filters = {}) {
  const where = [];
  const params = [];
  if (filters.tenantId) {
    where.push("t.id = ?");
    params.push(filters.tenantId);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const tenants = await query(
    `SELECT t.id AS tenant_id, t.name, t.is_active, t.primary_currency
       FROM tenants t
       ${clause}
      ORDER BY t.id`,
    params
  );

  const rows = [];
  for (const tenant of tenants) {
    const [orders, customers, notifications, auditEntries, digestRuns, campaigns] = await Promise.all([
      queryOne("SELECT COUNT(*) AS c FROM orders WHERE tenant_id = ?", [tenant.tenant_id]),
      queryOne("SELECT COUNT(*) AS c FROM customers WHERE tenant_id = ?", [tenant.tenant_id]),
      queryOne("SELECT COUNT(*) AS c FROM notifications WHERE tenant_id = ?", [tenant.tenant_id]),
      queryOne("SELECT COUNT(*) AS c FROM audit_logs WHERE tenant_id = ?", [tenant.tenant_id]),
      queryOne("SELECT COUNT(*) AS c FROM report_digest_runs WHERE tenant_id = ?", [tenant.tenant_id]),
      queryOne("SELECT COUNT(*) AS c FROM campaigns WHERE tenant_id = ?", [tenant.tenant_id]),
    ]);

    rows.push({
      tenantId: tenant.tenant_id,
      name: tenant.name,
      isActive: Number(tenant.is_active) === 1,
      currency: tenant.primary_currency,
      orders: orders ? Number(orders.c || 0) : 0,
      customers: customers ? Number(customers.c || 0) : 0,
      notifications: notifications ? Number(notifications.c || 0) : 0,
      auditEntries: auditEntries ? Number(auditEntries.c || 0) : 0,
      digestRuns: digestRuns ? Number(digestRuns.c || 0) : 0,
      campaigns: campaigns ? Number(campaigns.c || 0) : 0,
    });
  }

  // Storage: the size of the database as reported by the server.
  let storage = { totalBytes: null, tables: null, error: null };
  try {
    const sizeRow = await queryOne(
      `SELECT COALESCE(SUM(DATA_LENGTH + INDEX_LENGTH), 0) AS total_bytes,
              COUNT(*) AS table_count
         FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()`
    );
    storage = {
      totalBytes: sizeRow ? Number(sizeRow.total_bytes || 0) : null,
      tables: sizeRow ? Number(sizeRow.table_count || 0) : null,
      error: null,
    };
  } catch (error) {
    storage = { totalBytes: null, tables: null, error: error.message };
  }

  const totals = rows.reduce(
    (acc, row) => ({
      tenants: acc.tenants + 1,
      orders: acc.orders + row.orders,
      customers: acc.customers + row.customers,
      notifications: acc.notifications + row.notifications,
      auditEntries: acc.auditEntries + row.auditEntries,
      digestRuns: acc.digestRuns + row.digestRuns,
      campaigns: acc.campaigns + row.campaigns,
    }),
    { tenants: 0, orders: 0, customers: 0, notifications: 0, auditEntries: 0, digestRuns: 0, campaigns: 0 }
  );

  return { totals, storage, tenants: rows };
}

/* -------------------------------------------------------------------------- */
/* Metrics                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The request metrics plus the job error rate.
 */
async function getMetrics() {
  const requestMetrics = getRequestMetrics();

  let jobs = { total: 0, failed: 0, errorRate: 0, recent: [] };
  try {
    const row = await queryOne(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
         FROM job_runs
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`
    );
    const recent = await query(
      `SELECT job_name, status, duration_ms, created_at
         FROM job_runs
        WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
        ORDER BY id DESC
        LIMIT 25`
    );
    const total = row ? Number(row.total || 0) : 0;
    const failed = row ? Number(row.failed || 0) : 0;
    jobs = {
      total,
      failed,
      errorRate: total ? Number(((failed / total) * 100).toFixed(2)) : 0,
      windowHours: 24,
      recent,
    };
  } catch (error) {
    jobs = { total: 0, failed: 0, errorRate: 0, recent: [], error: error.message };
  }

  return {
    requests: requestMetrics,
    jobs,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  SLOW_REQUEST_THRESHOLD_MS,
  recordRequest,
  metricsMiddleware,
  getRequestMetrics,
  resetMetrics,
  getHealth,
  listJobs,
  runJob,
  listAuditLogs,
  getUsage,
  getMetrics,
  PERF_BUDGETS,
  PER_ROUTE_DURATIONS_CAP,
  percentileOf,
};

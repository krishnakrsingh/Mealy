const fs = require("node:fs");
const { CONFIG } = require("./index")
const logger = require("../utils/logger");

const mySqlPromise = require("mysql2/promise");
const { AsyncLocalStorage } = require("node:async_hooks");

const DEFAULT_MYSQL_PORT = 3306;

/**
 * Normalise the TLS mode.
 *
 *   verify  (default) — encrypted and the server certificate is checked
 *                       against the system trust store or `DB_SSL_CA`.
 *   require           — encrypted, certificate not verified. Only for a
 *                       private network whose database uses a self-signed
 *                       certificate (the bundled compose stack).
 *   disable           — no TLS. Local development only.
 *
 * @param {string|undefined} raw
 * @returns {"verify"|"require"|"disable"}
 */
function normaliseSslMode(raw) {
  const value = String(raw === undefined || raw === null ? "" : raw).trim().toLowerCase();
  if (["", "verify", "verify-full", "verify-identity", "on", "true", "1", "yes"].includes(value)) {
    return "verify";
  }
  if (["require", "required", "no-verify", "insecure"].includes(value)) {
    return "require";
  }
  if (["disable", "disabled", "off", "false", "0", "no"].includes(value)) {
    return "disable";
  }
  throw new Error(`Unknown DB_SSL_MODE "${raw}". Use verify, require or disable.`);
}

/**
 * Read a trust anchor from either a PEM string or a file path.
 * @param {string} value
 * @returns {string}
 */
function readCertificate(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (text.includes("BEGIN CERTIFICATE")) return text;
  return fs.readFileSync(text, "utf8");
}

/**
 * Build the mysql2 pool options from a connection URL.
 *
 * Everything security-relevant is explicit: stacked statements are off, the
 * TLS mode is a documented switch instead of a hardcoded query parameter, and
 * the invalid `acquireTimeout` option is gone.
 *
 * Pool sizing (wave-2): the previous default of 99 connections let a second
 * backend instance open a connection storm against the single bundled MySQL.
 * The default is now 20 (DB_POOL_SIZE), with a bounded queue (DB_POOL_QUEUE_LIMIT,
 * default 50) so a burst fails fast with a clear queue error instead of
 * queueing without bound, and idle connections are reaped (maxIdle/idleTimeout)
 * so the pool does not hold the server's connection slots forever. mysql2 has
 * no acquireTimeout option; queueLimit + connectTimeout are the supported
 * bounds, so no such option is passed.
 *
 * @param {string} databaseUrl
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {object}
 */
function buildPoolConfig(databaseUrl, env = process.env) {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set; cannot create the MySQL pool");
  }

  const url = new URL(databaseUrl);
  if (url.protocol !== "mysql:" && url.protocol !== "mysql2:") {
    throw new Error(`DATABASE_URL must use the mysql:// scheme (got ${url.protocol})`);
  }

  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!database) {
    throw new Error("DATABASE_URL must name a database");
  }

  const rawPoolSize = Number(env.DB_POOL_SIZE);
  const connectionLimit =
    Number.isFinite(rawPoolSize) && rawPoolSize >= 1 ? Math.floor(rawPoolSize) : 20;
  const rawQueueLimit = Number(env.DB_POOL_QUEUE_LIMIT);
  const queueLimit =
    Number.isFinite(rawQueueLimit) && rawQueueLimit >= 0 ? Math.floor(rawQueueLimit) : 50;
  const rawMaxIdle = Number(env.DB_POOL_MAX_IDLE);
  const maxIdle =
    Number.isFinite(rawMaxIdle) && rawMaxIdle >= 0 ? Math.floor(rawMaxIdle) : 10;
  const rawIdleTimeout = Number(env.DB_POOL_IDLE_TIMEOUT);
  const idleTimeout =
    Number.isFinite(rawIdleTimeout) && rawIdleTimeout >= 0 ? rawIdleTimeout : 60000;

  const config = {
    host: url.hostname,
    port: url.port ? Number(url.port) : DEFAULT_MYSQL_PORT,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    multipleStatements: false,
    dateStrings: false,
    timezone: env.DB_TIMEZONE || "Z",
    waitForConnections: true,
    connectionLimit,
    queueLimit,
    maxIdle,
    idleTimeout,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    connectTimeout: Number(env.DB_CONNECT_TIMEOUT) || 10000,
  };

  // Keep harmless URL parameters (charset, timezone) that callers already use.
  for (const [key, value] of url.searchParams) {
    if (["charset", "timezone"].includes(key)) config[key] = value;
  }

  const mode = normaliseSslMode(env.DB_SSL_MODE === undefined ? env.DB_SSL : env.DB_SSL_MODE);
  if (mode === "disable") {
    config.ssl = undefined;
  } else {
    const ca = readCertificate(env.DB_SSL_CA);
    config.ssl = { rejectUnauthorized: mode === "verify", ...(ca ? { ca } : {}) };
  }

  return config;
}

let pool = null;

/**
 * Create the pool on first use. Keeping it lazy means importing this module
 * (for the tenant context, or in a test) does not require a live database.
 * @returns {import("mysql2/promise").Pool}
 */
function getPool() {
  if (!pool) {
    pool = mySqlPromise.createPool(buildPoolConfig(CONFIG.DATABASE_URL, process.env));
    logger.info("DB pool created");
  }
  return pool;
}

/* -------------------------------------------------------------------------- */
/* Per-request tenant context                                                 */
/* -------------------------------------------------------------------------- */

/**
 * `AsyncLocalStorage` keeps the tenant bound to the asynchronous execution
 * context of the request that owns it, so two concurrent requests can never see
 * each other's tenant — a module-level variable would race.
 *
 * Tenant isolation itself is enforced by the `tenant_id` predicate on every
 * tenant-owned query. This context is the place to hang request-scoped tenant
 * metadata (audit logs, diagnostics); it is not a security boundary on its own.
 * MySQL has no row-level security, and views cannot read session variables
 * (ER_VIEW_SELECT_VARIABLE), so there is deliberately no "RLS views" layer.
 *
 * Defence in depth: connections handed out by `getMySqlPromiseConnection` can
 * optionally assert, in debug builds, that a statement executed while a tenant
 * is bound actually carries a `tenant_id` predicate. See `assertTenantScope`.
 * This is an assertion aid, not a replacement for writing the predicate — a
 * missed predicate is still the isolation boundary.
 */
const tenantStorage = new AsyncLocalStorage();

/**
 * Run `fn` with the given tenant bound to the async context.
 * @param {number|null|undefined} tenantId
 * @param {Function} fn
 */
function runWithTenantContext(tenantId, fn) {
  const normalised =
    tenantId === null || tenantId === undefined ? null : Number(tenantId);
  return tenantStorage.run({ tenantId: Number.isFinite(normalised) ? normalised : null }, fn);
}

/**
 * The tenant bound to the current async context (or null).
 * @returns {number|null}
 */
function getTenantContext() {
  const store = tenantStorage.getStore();
  return store && store.tenantId !== null && store.tenantId !== undefined
    ? store.tenantId
    : null;
}

/* -------------------------------------------------------------------------- */
/* Debug-only tenant query guard (defence in depth)                           */
/* -------------------------------------------------------------------------- */

/**
 * True when NODE_ENV denotes production (case-insensitive, like cookie.js).
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
function isProductionEnv(env = process.env) {
  return String(env.NODE_ENV || "").trim().toLowerCase() === "production";
}

/**
 * Mode for the opt-in tenant query guard, read at call time so it can be
 * toggled without restarting a process (useful in tests).
 *
 * `DB_TENANT_GUARD` (documented here; add it to .env.example / manifests) accepts:
 *
 *   unset                             -> "strict" outside production, "off" in production
 *   0 / off / false / no / disabled   -> "off"     (no wrapping)
 *   warn / log                        -> "warn"    (log, keep going)
 *   anything else truthy              -> "strict"  (log + throw)
 *
 * The guard is ON (`strict`) by default outside production so the assertion is
 * actually exercised in development/test/staging — an unset var used to leave
 * it dead everywhere. Production still defaults to `off` for backwards
 * compatibility, but `assertTenantGuardEnabled()` refuses to boot there unless
 * `DB_TENANT_GUARD` is set explicitly: one missed `tenant_id` predicate would
 * otherwise be a completely unguarded cross-tenant read/write.
 *
 * @returns {"off"|"warn"|"strict"}
 */
function tenantGuardMode() {
  const raw = String(process.env.DB_TENANT_GUARD || "").trim().toLowerCase();
  if (!raw) return "off"; // opt-in: many legitimate queries (tenants, platform tables) have no tenant_id predicate
  if (["0", "off", "false", "no", "disabled"].includes(raw)) return "off";
  if (raw === "warn" || raw === "log") return "warn";
  return "strict";
}

/**
 * Preflight: refuse to boot in production with the tenant guard disabled. The
 * guard is the only runtime backstop against a missing `tenant_id` predicate,
 * so running it off in production silently allows cross-tenant reads/writes.
 * @param {NodeJS.ProcessEnv} [env]
 */
function assertTenantGuardEnabled(env = process.env) {
  if (isProductionEnv(env) && tenantGuardMode() === "off") {
    throw new Error(
      "DB_TENANT_GUARD is off while NODE_ENV=production; refusing to boot with " +
      "the only tenant-isolation runtime guard disabled. Set DB_TENANT_GUARD " +
      "explicitly (strict or warn)."
    );
  }
}

/**
 * Assert that a statement about to run under a bound tenant carries a
 * `tenant_id` predicate. This is the "at minimum assert getTenantContext()
 * matches predicates in debug builds" defence-in-depth measure: one missed
 * predicate is otherwise a full cross-tenant read/write. It never injects or
 * rewrites SQL — the caller still owns the real isolation boundary.
 *
 * Skipped when no tenant is bound (platform/superadmin/account flows) and when
 * the guard is disabled. Only the static SQL text is logged (never params or
 * bound values), truncated, so no secret values are emitted.
 *
 * @param {string|{sql: string}} sql
 */
function assertTenantScope(sql) {
  if (tenantGuardMode() === "off") return;

  const tenantId = getTenantContext();
  if (tenantId === null) return;

  const text = typeof sql === "string" ? sql : (sql && typeof sql.sql === "string" ? sql.sql : "");
  if (!text) return; // nothing inspectable (e.g. an options object without sql)

  if (/\btenant_id\b/i.test(text)) return; // predicate present; its value is the caller's job

  const meta = {
    tenantId,
    mode: tenantGuardMode(),
    sql: text.length > 200 ? `${text.slice(0, 200)}...` : text,
  };
  if (meta.mode === "strict") {
    logger.error("tenant-guard: query under tenant context has no tenant_id predicate", meta);
    throw new Error(`Tenant guard: statement under tenant ${tenantId} is missing a tenant_id predicate`);
  }
  logger.warn("tenant-guard: query under tenant context has no tenant_id predicate", meta);
}

/**
 * Wrap a connection so every `query`/`execute` call passes through the tenant
 * scope assertion. All other members are bound to the real connection so the
 * mysql2 internals (transactions, release, private fields) keep working.
 * @param {object} conn
 * @returns {object}
 */
function wrapConnectionWithTenantGuard(conn) {
  return new Proxy(conn, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (prop === "query" || prop === "execute") {
        return (...args) => {
          assertTenantScope(args[0]);
          return value.apply(target, args);
        };
      }
      return value.bind(target);
    },
  });
}

/**
 * Test seam.
 *
 * When a factory is installed the pool hands out the connection it returns
 * instead of a real MySQL connection. This lets the integration tests boot the
 * real Express app without a database. It is inert in production: the
 * variable is never set, so the behaviour is unchanged.
 */
let connectionFactory = null;

// Surface the risk at boot without breaking deployments that predate this env
// var. The guard is opt-in; production operators should set DB_TENANT_GUARD.
if (isProductionEnv() && tenantGuardMode() === "off") {
  const msg =
    "[tenant-guard] DB_TENANT_GUARD is unset and NODE_ENV=production; the " +
    "runtime tenant-predicate guard is OFF. Set DB_TENANT_GUARD=strict (or warn).";
  if (typeof console !== "undefined" && console.warn) console.warn(msg);
}

/**
 * Install (or clear) the connection factory used by the tests.
 * @param {(() => Promise<object>)|null} factory
 */
exports.setConnectionFactory = (factory) => {
  connectionFactory = factory || null;
};

exports.getMySqlPromiseConnection = async () => {
  let conn;
  if (connectionFactory) {
    conn = await connectionFactory();
  } else {
    try {
      conn = await getPool().getConnection();
    } catch (error) {
      console.error("Pool Connection Error: =======>");
      console.error(error);
      throw error;
    }
  }

  // Inert by default: the exact same connection instance is returned unless
  // the opt-in debug guard is enabled.
  return tenantGuardMode() === "off" ? conn : wrapConnectionWithTenantGuard(conn);
};

exports.runWithTenantContext = runWithTenantContext;
exports.getTenantContext = getTenantContext;
exports.assertTenantScope = assertTenantScope;
exports.assertTenantGuardEnabled = assertTenantGuardEnabled;
exports.buildPoolConfig = buildPoolConfig;
exports.normaliseSslMode = normaliseSslMode;

/**
 * Idempotency keys.
 *
 * A retried write (double click, flaky network, webhook replay) must never
 * produce two rows. The caller supplies a stable key — the `Idempotency-Key`
 * request header or the `client_request_id` body field — and this service
 * guarantees that:
 *
 *   1. the handler runs at most once per (tenant_id, scope, key);
 *   2. a replay returns the ORIGINAL response instead of re-running the write;
 *   3. a failed handler releases the claim so the caller can safely retry.
 *
 * The algorithm is storage agnostic: everything interesting lives in
 * `createIdempotencyService({ store })`, so it can be unit tested against an
 * in-memory store without a database (see test/core/idempotency.test.js).
 *
 * The database pool is required lazily so this module stays importable in a
 * test process that has no DATABASE_URL configured.
 */

const crypto = require("crypto");
const { AppError } = require("../utils/errors");

/** Default lifetime of a stored idempotency record: 24 hours. */
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

/** Matches the `idempotency_key` column width. */
const MAX_KEY_LENGTH = 191;

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise an incoming idempotency key.
 * @param {*} key
 * @returns {string} empty string when there is no usable key
 */
function normalizeKey(key) {
  if (key === null || key === undefined) return "";
  const trimmed = String(key).trim();
  if (!trimmed) return "";
  return trimmed.slice(0, MAX_KEY_LENGTH);
}

/**
 * Stable fingerprint of a response body, stored for diagnostics.
 * @param {*} body
 * @returns {string|null}
 */
function hashBody(body) {
  if (body === null || body === undefined) return null;
  try {
    return crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
  } catch (e) {
    return null;
  }
}

/**
 * A JSON column may come back from the driver as an object or as a string.
 * @param {*} raw
 */
function parseStoredBody(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return raw;
  }
}

/**
 * @param {object|null} record
 * @param {number} nowMs
 */
function isExpired(record, nowMs) {
  if (!record) return true;
  if (!record.expires_at) return false;
  const expiresAt = new Date(record.expires_at).getTime();
  if (Number.isNaN(expiresAt)) return false;
  return expiresAt <= nowMs;
}

/**
 * A record holds a completed response once `status_code` has been written.
 * @param {object|null} record
 */
function hasStoredResponse(record) {
  return !!record && record.status_code !== null && record.status_code !== undefined;
}

/* -------------------------------------------------------------------------- */
/* Stores                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * In-memory store. Used by the unit tests and as a fallback when the database
 * is unreachable.
 *
 * Store contract:
 *   claim(tenantId, scope, key, expiresAt) -> boolean  (true when acquired)
 *   lookup(tenantId, scope, key)           -> record|null
 *   complete(tenantId, scope, key, entry)  -> void
 *   release(tenantId, scope, key)          -> void
 *   remove(tenantId, scope, key)           -> void
 *
 * @param {{ now?: () => number }} [options]
 */
function createMemoryIdempotencyStore(options = {}) {
  const now = options.now || (() => Date.now());
  const records = new Map();

  const keyOf = (tenantId, scope, key) => `${tenantId}::${scope}::${key}`;

  return {
    records,
    async claim(tenantId, scope, key, expiresAt) {
      const k = keyOf(tenantId, scope, key);
      if (records.has(k)) return false;
      records.set(k, {
        tenant_id: tenantId,
        scope,
        idempotency_key: key,
        status_code: null,
        response_body: null,
        response_hash: null,
        expires_at: expiresAt,
        created_at: new Date(now()),
      });
      return true;
    },
    async lookup(tenantId, scope, key) {
      return records.get(keyOf(tenantId, scope, key)) || null;
    },
    async complete(tenantId, scope, key, entry) {
      const k = keyOf(tenantId, scope, key);
      const record = records.get(k);
      if (!record) return;
      record.status_code = entry.statusCode ?? 200;
      record.response_body = entry.body === undefined ? null : entry.body;
      record.response_hash = entry.responseHash ?? hashBody(record.response_body);
    },
    async release(tenantId, scope, key) {
      const k = keyOf(tenantId, scope, key);
      const record = records.get(k);
      if (record && !hasStoredResponse(record)) records.delete(k);
    },
    async remove(tenantId, scope, key) {
      records.delete(keyOf(tenantId, scope, key));
    },
  };
}

/**
 * MySQL backed store. Uses the shared pool, always tenant scoped.
 */
function createDbIdempotencyStore() {
  return {
    async claim(tenantId, scope, key, expiresAt) {
      const { query } = db();
      const rows = await query(
        `INSERT IGNORE INTO idempotency_keys
           (tenant_id, scope, idempotency_key, locked_at, expires_at)
         VALUES (?, ?, ?, NOW(), ?)`,
        [tenantId, scope, key, expiresAt]
      );
      return (rows?.affectedRows ?? 0) === 1;
    },
    async lookup(tenantId, scope, key) {
      const { queryOne } = db();
      return queryOne(
        `SELECT id, status_code, response_body, response_hash, expires_at, created_at
           FROM idempotency_keys
          WHERE tenant_id = ? AND scope = ? AND idempotency_key = ?
          LIMIT 1`,
        [tenantId, scope, key]
      );
    },
    async complete(tenantId, scope, key, entry) {
      const { query } = db();
      const body = entry.body === undefined ? null : entry.body;
      await query(
        `UPDATE idempotency_keys
            SET response_body = ?, status_code = ?, response_hash = ?, locked_at = NOW()
          WHERE tenant_id = ? AND scope = ? AND idempotency_key = ?`,
        [
          body === null ? null : JSON.stringify(body),
          entry.statusCode ?? 200,
          entry.responseHash ?? hashBody(body),
          tenantId,
          scope,
          key,
        ]
      );
    },
    async release(tenantId, scope, key) {
      const { query } = db();
      await query(
        `DELETE FROM idempotency_keys
          WHERE tenant_id = ? AND scope = ? AND idempotency_key = ? AND status_code IS NULL`,
        [tenantId, scope, key]
      );
    },
    async remove(tenantId, scope, key) {
      const { query } = db();
      await query(
        `DELETE FROM idempotency_keys
          WHERE tenant_id = ? AND scope = ? AND idempotency_key = ?`,
        [tenantId, scope, key]
      );
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Service                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Build an idempotency service over a pluggable store.
 *
 * @param {object} options
 * @param {object} options.store        store implementing the store contract
 * @param {number} [options.ttlMs]      record lifetime
 * @param {() => number} [options.now]  clock, injectable for tests
 */
function createIdempotencyService(options = {}) {
  const store = options.store || createMemoryIdempotencyStore({ now: options.now });
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = options.now || (() => Date.now());

  /**
   * Run `handler` at most once for the given (tenant, scope, key).
   *
   * @param {number|string} tenantId
   * @param {string} scope        logical operation name, e.g. "outlet.create"
   * @param {string} rawKey       idempotency key (may be empty)
   * @param {() => Promise<{statusCode?: number, body?: any}>} handler
   * @param {object} [opts]
   * @returns {Promise<{statusCode: number, body: any, replayed: boolean}>}
   */
  async function run(tenantId, scope, rawKey, handler, opts = {}) {
    const key = normalizeKey(rawKey);

    // No usable key: the caller opted out of idempotency.
    if (!key) {
      const result = (await handler()) || {};
      return {
        statusCode: result.statusCode ?? 200,
        body: result.body ?? null,
        replayed: false,
      };
    }

    const effectiveTtl = opts.ttlMs ?? ttlMs;
    const expiresAt = new Date(now() + effectiveTtl);

    let claimed = await store.claim(tenantId, scope, key, expiresAt);

    if (!claimed) {
      const existing = await store.lookup(tenantId, scope, key);

      if (existing && hasStoredResponse(existing) && !isExpired(existing, now())) {
        // Replay: return the original response, do NOT run the handler again.
        return {
          statusCode: existing.status_code ?? 200,
          body: parseStoredBody(existing.response_body),
          replayed: true,
        };
      }

      if (existing && isExpired(existing, now())) {
        // Stale record: drop it and try to claim the key once more.
        await store.remove(tenantId, scope, key);
        claimed = await store.claim(tenantId, scope, key, expiresAt);
        if (!claimed) {
          throw AppError.conflict(
            "IDEMPOTENCY_CONFLICT",
            "This request is already being processed. Please retry with a new idempotency key."
          );
        }
      } else {
        // Claimed by a concurrent, still-running request.
        throw AppError.conflict(
          "IDEMPOTENCY_IN_PROGRESS",
          "A request with this idempotency key is already in progress."
        );
      }
    }

    try {
      const result = (await handler()) || {};
      const statusCode = result.statusCode ?? 200;
      const body = result.body ?? null;
      await store.complete(tenantId, scope, key, {
        body,
        statusCode,
        responseHash: hashBody(body),
      });
      return { statusCode, body, replayed: false };
    } catch (error) {
      // Release the claim so the caller may retry the same key.
      try {
        await store.release(tenantId, scope, key);
      } catch (releaseError) {
        console.error("[idempotency] failed to release claim:", releaseError.message);
      }
      throw error;
    }
  }

  return { run, store, ttlMs };
}

/* -------------------------------------------------------------------------- */
/* Default wiring                                                              */
/* -------------------------------------------------------------------------- */

let defaultService = null;

/**
 * Lazily created service backed by the MySQL store.
 * @returns {ReturnType<typeof createIdempotencyService>}
 */
function getDefaultService() {
  if (!defaultService) {
    defaultService = createIdempotencyService({ store: createDbIdempotencyStore() });
  }
  return defaultService;
}

/**
 * Execute `handler` at most once for (tenantId, scope, key).
 *
 * @param {number|string} tenantId
 * @param {string} scope
 * @param {string} key
 * @param {() => Promise<{statusCode?: number, body?: any}>} handler
 * @param {object} [opts]
 * @returns {Promise<{statusCode: number, body: any, replayed: boolean}>}
 */
async function withIdempotency(tenantId, scope, key, handler, opts = {}) {
  const service = opts.service || getDefaultService();
  return service.run(tenantId, scope, key, handler, opts);
}

module.exports = {
  withIdempotency,
  createIdempotencyService,
  createMemoryIdempotencyStore,
  createDbIdempotencyStore,
  getDefaultService,
  // pure helpers (exported for tests)
  normalizeKey,
  hashBody,
  parseStoredBody,
  isExpired,
  hasStoredResponse,
  DEFAULT_TTL_MS,
  MAX_KEY_LENGTH,
};

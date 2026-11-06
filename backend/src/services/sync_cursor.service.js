/**
 * Sync cursor bookkeeping.
 *
 * A terminal never asks "give me everything that changed" — it asks "give me
 * what changed after the cursor I last saw". The cursor is a monotonically
 * increasing integer allocated per tenant, so it is comparable, storable in
 * IndexedDB and cheap to resume from.
 *
 * Three scopes exist:
 *   - `pull`      — the event cursor of a terminal (what it pulls).
 *   - `snapshot`  — the resume token of a paged master-data hydration.
 *   - `branch`    — the per (branch, table) backfill cursor.
 *
 * The pure helpers are exported separately so the protocol can be unit tested
 * without a database.
 */

const { AppError } = require("../utils/errors");

/**
 * The database pool is loaded lazily so this module stays importable in a
 * test process that has no DATABASE_URL configured.
 */
let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/** @see db().query */
async function query(sql, params = []) {
  return db().query(sql, params);
}

/** @see db().queryOne */
async function queryOne(sql, params = []) {
  return db().queryOne(sql, params);
}

/** @see db().withTransaction */
async function withTransaction(fn) {
  return db().withTransaction(fn);
}

/** The cursor scopes used by the protocol. */
const CURSOR_SCOPES = Object.freeze({
  PULL: "pull",
  SNAPSHOT: "snapshot",
  BRANCH: "branch",
});

/** The monotonic sequences a tenant owns. */
const SEQUENCES = Object.freeze({
  EVENT: "event",
  BRANCH: "branch",
});

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Encode an opaque resume token.
 * @param {object} payload
 * @returns {string}
 */
function encodeToken(payload) {
  return Buffer.from(JSON.stringify(payload || {}), "utf8").toString("base64url");
}

/**
 * Decode an opaque resume token. A broken token is `null`, never an exception:
 * a terminal must always be able to restart its hydration from scratch.
 * @param {*} token
 * @returns {object|null}
 */
function decodeToken(token) {
  if (!token) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(token), "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (error) {
    return null;
  }
}

/**
 * Is `candidate` strictly newer than `current`?
 * @param {number} current
 * @param {number} candidate
 * @returns {boolean}
 */
function isCursorAhead(current, candidate) {
  return Number.isFinite(candidate) && candidate > (Number(current) || 0);
}

/**
 * The newer of two cursors. Cursors never move backwards — a terminal that
 * reports an older cursor after a restart must not lose events.
 * @param {number} current
 * @param {number} candidate
 * @returns {number}
 */
function mergeCursor(current, candidate) {
  return Math.max(Number(current) || 0, Number(candidate) || 0);
}

/**
 * Normalise a cursor coming from an untrusted request.
 * @param {*} raw
 * @param {number} [fallback]
 * @returns {number}
 */
function normalizeCursor(raw, fallback = 0) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

/* -------------------------------------------------------------------------- */
/* Database                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Read the cursor of a (scope, terminal) pair.
 * @param {number} tenantId
 * @param {string} scope
 * @param {string} [terminalId]
 * @returns {Promise<{cursor:number, high_watermark:number}>}
 */
async function getCursorDB(tenantId, scope, terminalId = "") {
  const row = await queryOne(
    `SELECT cursor, high_watermark FROM sync_cursors
      WHERE tenant_id = ? AND scope = ? AND terminal_id = ? LIMIT 1`,
    [tenantId, scope, terminalId]
  );
  return {
    cursor: Number(row?.cursor || 0),
    high_watermark: Number(row?.high_watermark || 0),
  };
}

/**
 * Move the cursor of a (scope, terminal) pair forward.
 * @param {number} tenantId
 * @param {string} scope
 * @param {string} terminalId
 * @param {number} cursor
 * @param {number} [highWatermark]
 */
async function setCursorDB(tenantId, scope, terminalId, cursor, highWatermark = null) {
  const next = normalizeCursor(cursor);
  const high = highWatermark === null ? next : normalizeCursor(highWatermark);

  await query(
    `INSERT INTO sync_cursors (tenant_id, scope, terminal_id, cursor, high_watermark)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE cursor = GREATEST(cursor, VALUES(cursor)),
                             high_watermark = GREATEST(high_watermark, VALUES(high_watermark))`,
    [tenantId, scope, terminalId, next, high]
  );
  return { cursor: next, high_watermark: high };
}

/**
 * Allocate the next value of a per-tenant sequence.
 *
 * The allocation happens inside a transaction with a row lock so two
 * concurrent pushes can never hand out the same cursor.
 *
 * @param {number} tenantId
 * @param {string} name
 * @returns {Promise<number>}
 */
async function nextSequenceDB(tenantId, name) {
  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT value FROM sync_counters WHERE tenant_id = ? AND name = ? FOR UPDATE`,
      [tenantId, name]
    );
    const next = (Number(rows[0]?.value) || 0) + 1;
    if (rows.length) {
      await conn.query(
        `UPDATE sync_counters SET value = ? WHERE tenant_id = ? AND name = ?`,
        [next, tenantId, name]
      );
    } else {
      await conn.query(
        `INSERT INTO sync_counters (tenant_id, name, value) VALUES (?, ?, ?)`,
        [tenantId, name, next]
      );
    }
    return next;
  });
}

/**
 * The highest cursor a tenant has handed out for a sequence.
 * @param {number} tenantId
 * @param {string} name
 * @returns {Promise<number>}
 */
async function getHighWatermarkDB(tenantId, name) {
  const row = await queryOne(
    `SELECT COALESCE(MAX(value), 0) AS value FROM sync_counters WHERE tenant_id = ? AND name = ?`,
    [tenantId, name]
  );
  return Number(row?.value || 0);
}

/**
 * Append an event to the changefeed.
 * @param {number} tenantId
 * @param {object} event
 * @returns {Promise<object>} the stored event (with its cursor)
 */
async function appendEventDB(tenantId, event = {}) {
  const {
    entity_type = "order",
    entity_id = null,
    operation = "updated",
    payload = null,
    origin_terminal_id = null,
  } = event;

  if (!entity_id) {
    throw AppError.badRequest("SYNC_EVENT_INVALID", "A sync event needs an entity_id");
  }

  const cursor = await nextSequenceDB(tenantId, SEQUENCES.EVENT);

  await query(
    `INSERT INTO sync_events
       (tenant_id, cursor, entity_type, entity_id, operation, payload, origin_terminal_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      cursor,
      entity_type,
      String(entity_id),
      operation,
      payload === null ? null : JSON.stringify(payload),
      origin_terminal_id,
    ]
  );

  return {
    cursor,
    entity_type,
    entity_id: String(entity_id),
    operation,
    payload,
    origin_terminal_id,
  };
}

/**
 * Read the events a terminal has not seen yet.
 * @param {number} tenantId
 * @param {number} cursor
 * @param {number} limit
 * @returns {Promise<object[]>}
 */
async function listEventsDB(tenantId, cursor, limit = 200) {
  const rows = await query(
    `SELECT cursor, entity_type, entity_id, operation, payload, origin_terminal_id, created_at
       FROM sync_events
      WHERE tenant_id = ? AND cursor > ?
      ORDER BY cursor ASC
      LIMIT ?`,
    [tenantId, normalizeCursor(cursor), limit]
  );

  return rows.map((row) => ({
    ...row,
    cursor: Number(row.cursor),
    payload: parseJson(row.payload),
  }));
}

/**
 * A JSON column may come back from the driver as an object or as a string.
 * @param {*} raw
 */
function parseJson(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch (error) {
    return null;
  }
}

module.exports = {
  CURSOR_SCOPES,
  SEQUENCES,
  encodeToken,
  decodeToken,
  isCursorAhead,
  mergeCursor,
  normalizeCursor,
  parseJson,
  getCursorDB,
  setCursorDB,
  nextSequenceDB,
  getHighWatermarkDB,
  appendEventDB,
  listEventsDB,
};

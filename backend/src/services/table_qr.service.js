/**
 * Table identity for QR ordering: per-table QR tokens, 4-digit table PINs,
 * table activation / closing and the live table status.
 *
 * PINs are stored as bcrypt hashes (never in clear text) and verification is
 * throttled per table + per identifier so a 4-digit PIN cannot be brute forced.
 */

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { CONFIG } = require("../config");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

const PIN_LENGTH = 4;
const PIN_BCRYPT_ROUNDS = CONFIG.BCRYPT_ROUNDS;
const PIN_MAX_ATTEMPTS = 5;
const PIN_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_PIN_TTL_MINUTES = 240;

const TABLE_STATUSES = [
  "available",
  "occupied",
  "reserved",
  "ordering",
  "preparing",
  "ready",
  "billing",
  "cleaning",
  "unavailable",
];

/**
 * @param {string} [prefix]
 * @returns {string} opaque table QR token
 */
function generateQrToken(prefix = "qrt") {
  return `${prefix}_${crypto.randomBytes(16).toString("hex")}`;
}

/**
 * @param {*} pin
 * @returns {boolean}
 */
function isValidPin(pin) {
  return /^\d{4}$/.test(String(pin ?? "").trim());
}

/**
 * @param {number} tenantId
 * @param {number} tableId
 * @returns {Promise<object|null>}
 */
async function getTable(tenantId, tableId) {
  return queryOne(
    `SELECT id, table_title, floor, seating_capacity, status, qr_token,
            pin_hash, pin_expires_at, activated_at, is_active, assigned_waiter, notes
       FROM store_tables
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [tableId, tenantId]
  );
}

/**
 * Public-safe table projection (never leaks the PIN hash or the QR token).
 * @param {object} table
 */
function publicTable(table) {
  if (!table) return null;
  return {
    id: Number(table.id),
    table_title: table.table_title,
    floor: table.floor,
    seating_capacity: table.seating_capacity === null ? null : Number(table.seating_capacity),
    status: table.status,
    is_active: table.is_active === null ? 1 : Number(table.is_active),
    activated_at: table.activated_at,
    has_pin: Boolean(table.pin_hash),
    pin_expires_at: table.pin_expires_at,
  };
}

/**
 * Create (or replace) the QR token of a table.
 * @param {number} tenantId
 * @param {number} tableId
 */
async function generateTableQrToken(tenantId, tableId) {
  const table = await getTable(tenantId, tableId);
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");

  const token = generateQrToken();
  await query(
    "UPDATE store_tables SET qr_token = ? WHERE id = ? AND tenant_id = ?",
    [token, tableId, tenantId]
  );
  events.emit("table.qr_rotated", { tenant_id: tenantId, table_id: Number(tableId) });
  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "store_table",
      entity_id: Number(tableId),
      summary: "Table QR token generated",
    },
    { tenant_id: tenantId }
  );
  return { table_id: Number(tableId), qr_token: token };
}

/**
 * Rotate the QR token (invalidates the previous printed sticker).
 * @param {number} tenantId
 * @param {number} tableId
 */
async function rotateTableQrToken(tenantId, tableId) {
  return generateTableQrToken(tenantId, tableId);
}

/**
 * Set the 4-digit table PIN. The PIN is hashed before it is stored.
 * @param {number} tenantId
 * @param {number} tableId
 * @param {string} pin
 * @param {{ttlMinutes?:number}} [opts]
 */
async function setTablePin(tenantId, tableId, pin, { ttlMinutes = DEFAULT_PIN_TTL_MINUTES } = {}) {
  const table = await getTable(tenantId, tableId);
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");
  if (!isValidPin(pin)) {
    throw AppError.badRequest("INVALID_PIN", "PIN must be exactly 4 digits");
  }

  const hash = await bcrypt.hash(String(pin).trim(), PIN_BCRYPT_ROUNDS);
  const expiresAt =
    ttlMinutes > 0 ? new Date(Date.now() + ttlMinutes * 60 * 1000) : null;

  await query(
    "UPDATE store_tables SET pin_hash = ?, pin_expires_at = ? WHERE id = ? AND tenant_id = ?",
    [hash, expiresAt, tableId, tenantId]
  );

  // A new PIN invalidates the previous throttling window.
  await query(
    "DELETE FROM table_pin_attempts WHERE tenant_id = ? AND table_id = ?",
    [tenantId, tableId]
  );

  events.emit("table.pin_set", { tenant_id: tenantId, table_id: Number(tableId) });
  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "store_table",
      entity_id: Number(tableId),
      summary: "Table PIN set",
      meta: { pin_expires_at: expiresAt },
    },
    { tenant_id: tenantId }
  );
  return {
    table_id: Number(tableId),
    pin_expires_at: expiresAt,
    has_pin: true,
  };
}

/**
 * Remove the PIN of a table.
 * @param {number} tenantId
 * @param {number} tableId
 */
async function clearTablePin(tenantId, tableId) {
  const table = await getTable(tenantId, tableId);
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");

  await query(
    "UPDATE store_tables SET pin_hash = NULL, pin_expires_at = NULL WHERE id = ? AND tenant_id = ?",
    [tableId, tenantId]
  );
  await query(
    "DELETE FROM table_pin_attempts WHERE tenant_id = ? AND table_id = ?",
    [tenantId, tableId]
  );
  events.emit("table.pin_cleared", { tenant_id: tenantId, table_id: Number(tableId) });
  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "store_table",
      entity_id: Number(tableId),
      summary: "Table PIN cleared",
    },
    { tenant_id: tenantId }
  );
  return { table_id: Number(tableId), has_pin: false };
}

/**
 * Read (or create) the throttle record for a table + identifier.
 * @param {number} tenantId
 * @param {number} tableId
 * @param {string} identifier
 */
async function getAttemptRecord(tenantId, tableId, identifier) {
  return queryOne(
    "SELECT * FROM table_pin_attempts WHERE tenant_id = ? AND table_id = ? AND identifier = ? LIMIT 1",
    [tenantId, tableId, identifier]
  );
}

/**
 * Persist the throttle record.
 * @param {number} tenantId
 * @param {number} tableId
 * @param {string} identifier
 * @param {{attempts:number, windowStartedAt:Date|null, blockedUntil:Date|null}} state
 */
async function saveAttemptRecord(tenantId, tableId, identifier, state) {
  await query(
    `INSERT INTO table_pin_attempts
       (tenant_id, table_id, identifier, attempts, window_started_at, blocked_until, last_attempt_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE
       attempts = VALUES(attempts),
       window_started_at = VALUES(window_started_at),
       blocked_until = VALUES(blocked_until),
       last_attempt_at = NOW()`,
    [
      tenantId,
      tableId,
      identifier,
      state.attempts,
      state.windowStartedAt,
      state.blockedUntil,
    ]
  );
}

/**
 * Verify a table PIN.
 *
 * Throttling: 5 failed attempts inside a 15 minute window block further
 * attempts for the same table + identifier (IP address).
 *
 * @param {number} tenantId
 * @param {number} tableId
 * @param {string} pin
 * @param {{ip?:string|null, identifier?:string|null}} [opts]
 */
async function verifyTablePin(tenantId, tableId, pin, { ip = null, identifier = null } = {}) {
  const table = await getTable(tenantId, tableId);
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");

  if (!table.pin_hash) {
    throw AppError.badRequest("PIN_NOT_SET", "No PIN has been set for this table");
  }
  if (table.pin_expires_at && new Date(table.pin_expires_at).getTime() < Date.now()) {
    throw AppError.badRequest("PIN_EXPIRED", "The PIN for this table has expired");
  }

  const key = String(identifier || ip || "table").slice(0, 64);
  const record = await getAttemptRecord(tenantId, tableId, key);
  const now = new Date();

  if (record?.blocked_until && new Date(record.blocked_until).getTime() > now.getTime()) {
    throw AppError.tooManyRequests(
      "PIN_RATE_LIMITED",
      "Too many incorrect PIN attempts. Please ask a staff member."
    );
  }

  let attempts = record?.attempts ?? 0;
  let windowStartedAt = record?.window_started_at ? new Date(record.window_started_at) : null;
  if (!windowStartedAt || now.getTime() - windowStartedAt.getTime() > PIN_WINDOW_MS) {
    attempts = 0;
    windowStartedAt = now;
  }

  const matches = await bcrypt.compare(String(pin ?? "").trim(), table.pin_hash);

  if (!matches) {
    attempts += 1;
    const blockedUntil =
      attempts >= PIN_MAX_ATTEMPTS ? new Date(now.getTime() + PIN_WINDOW_MS) : null;
    await saveAttemptRecord(tenantId, tableId, key, { attempts, windowStartedAt, blockedUntil });
    events.emit("table.pin_failed", {
      tenant_id: tenantId,
      table_id: Number(tableId),
      attempts,
      blocked: Boolean(blockedUntil),
    });
    throw AppError.unauthorized("PIN_INVALID", "Incorrect PIN");
  }

  await saveAttemptRecord(tenantId, tableId, key, {
    attempts: 0,
    windowStartedAt: now,
    blockedUntil: null,
  });

  events.emit("table.pin_verified", { tenant_id: tenantId, table_id: Number(tableId) });
  return { verified: true, table: publicTable(table) };
}

/**
 * Activate a table (guests can start ordering).
 * @param {number} tenantId
 * @param {number} tableId
 */
async function activateTable(tenantId, tableId) {
  const table = await getTable(tenantId, tableId);
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");

  await query(
    "UPDATE store_tables SET status = 'ordering', activated_at = NOW() WHERE id = ? AND tenant_id = ?",
    [tableId, tenantId]
  );
  events.emit("table.activated", { tenant_id: tenantId, table_id: Number(tableId) });
  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "store_table",
      entity_id: Number(tableId),
      summary: "Table activated",
    },
    { tenant_id: tenantId }
  );
  const updated = await getTable(tenantId, tableId);
  return publicTable(updated);
}

/**
 * Close a table (the guests left). The PIN is dropped.
 * @param {number} tenantId
 * @param {number} tableId
 */
async function closeTable(tenantId, tableId) {
  const table = await getTable(tenantId, tableId);
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");

  await query(
    `UPDATE store_tables
        SET status = 'cleaning', pin_hash = NULL, pin_expires_at = NULL, activated_at = NULL
      WHERE id = ? AND tenant_id = ?`,
    [tableId, tenantId]
  );
  await query(
    "DELETE FROM table_pin_attempts WHERE tenant_id = ? AND table_id = ?",
    [tenantId, tableId]
  );
  events.emit("table.closed", { tenant_id: tenantId, table_id: Number(tableId) });
  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "store_table",
      entity_id: Number(tableId),
      summary: "Table closed",
    },
    { tenant_id: tenantId }
  );
  const updated = await getTable(tenantId, tableId);
  return publicTable(updated);
}

/**
 * Live status of a table.
 * @param {number} tenantId
 * @param {number} tableId
 */
async function getTableStatus(tenantId, tableId) {
  const table = await getTable(tenantId, tableId);
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");
  return publicTable(table);
}

module.exports = {
  PIN_LENGTH,
  PIN_MAX_ATTEMPTS,
  PIN_WINDOW_MS,
  DEFAULT_PIN_TTL_MINUTES,
  TABLE_STATUSES,
  generateQrToken,
  isValidPin,
  getTable,
  publicTable,
  generateTableQrToken,
  rotateTableQrToken,
  setTablePin,
  clearTablePin,
  verifyTablePin,
  activateTable,
  closeTable,
  getTableStatus,
};

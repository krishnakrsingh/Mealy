/**
 * Numbering policies.
 *
 * A policy describes how a human readable number is generated for an entity
 * (`order`, `invoice`, `token`, `kot`, ...). The pattern may use these tokens:
 *
 *   {prefix} {outlet} {seq} {yyyy} {yy} {mm} {dd} {hh} {mi} {ss} {fy}
 *
 * The sequence itself is stored in `number_sequences` and reset according to
 * the policy (`never`, `daily`, `monthly`, `yearly`).
 *
 * The pure helpers (`renderNumber`, `periodKeyFor`) are unit-testable without a
 * database; the DB access is loaded lazily for the same reason.
 */

const { AppError } = require("../utils/errors");

const ENTITIES = Object.freeze([
  "order",
  "invoice",
  "token",
  "kot",
  "purchase_order",
  "grn",
]);

const RESET_PERIODS = Object.freeze(["never", "daily", "monthly", "yearly"]);

/* -------------------------------------------------------------------------- */
/* Lazy DB access                                                              */
/* -------------------------------------------------------------------------- */

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Row lock helper. The DB pool is loaded lazily so the pure helpers of this
 * module stay importable without a database.
 */
function lockRows(conn, sql, params = []) {
  return pool().lockRows(conn, sql, params);
}



/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

function pad(value, length) {
  return String(value).padStart(Math.max(1, length), "0");
}

/**
 * The period key the sequence belongs to. `never` keeps one running counter.
 * @param {string} reset never | daily | monthly | yearly
 * @param {Date} at
 * @returns {string}
 */
function periodKeyFor(reset, at = new Date()) {
  const date = at instanceof Date ? at : new Date(at || Date.now());
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1, 2);
  const dd = pad(date.getDate(), 2);
  switch (reset) {
    case "yearly":
      return `${yyyy}`;
    case "monthly":
      return `${yyyy}-${mm}`;
    case "never":
      return "never";
    case "daily":
    default:
      return `${yyyy}-${mm}-${dd}`;
  }
}

/**
 * Render a number pattern.
 *
 * @param {string} pattern e.g. "{prefix}/{outlet}/{seq}/{yyyy}/{mm}/{dd}"
 * @param {object} ctx { prefix, outlet, seq, date, financialYear, padding }
 * @returns {string}
 */
function renderNumber(pattern, ctx = {}) {
  const raw = String(pattern || "{seq}").trim();
  const date = ctx.date instanceof Date ? ctx.date : new Date(ctx.date || Date.now());
  const padding = Math.max(1, Math.min(12, Number(ctx.padding) || 4));

  const values = {
    prefix: ctx.prefix === null || ctx.prefix === undefined ? "" : String(ctx.prefix),
    outlet: ctx.outlet === null || ctx.outlet === undefined ? "" : String(ctx.outlet),
    seq: pad(Math.max(0, Math.round(Number(ctx.seq) || 0)), padding),
    yyyy: String(date.getFullYear()),
    yy: String(date.getFullYear()).slice(-2),
    mm: pad(date.getMonth() + 1, 2),
    dd: pad(date.getDate(), 2),
    hh: pad(date.getHours(), 2),
    mi: pad(date.getMinutes(), 2),
    ss: pad(date.getSeconds(), 2),
    fy: String(ctx.financialYear || ""),
  };

  return raw.replace(/\{([a-z_]+)\}/gi, (match, token) => {
    const key = String(token).toLowerCase();
    return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match;
  });
}

/**
 * Normalise the outlet id: `null`/`undefined` become 0 so the unique index on
 * (tenant_id, entity, outlet_id) actually applies (MySQL treats NULLs as
 * distinct in a unique index).
 */
function normalizeOutlet(outletId) {
  if (outletId === null || outletId === undefined || outletId === "") return 0;
  const n = Number(outletId);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/* -------------------------------------------------------------------------- */
/* DB: policies                                                                */
/* -------------------------------------------------------------------------- */

exports.getNumberPoliciesDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT * FROM number_policies WHERE tenant_id = ? ORDER BY entity ASC, outlet_id ASC`,
    [tenantId]
  );
};

exports.getNumberPolicyDB = async (tenantId, entity, outletId = null) => {
  const { query } = pool();
  const outlet = normalizeOutlet(outletId);
  const rows = await query(
    `SELECT * FROM number_policies
      WHERE tenant_id = ? AND entity = ? AND outlet_id IN (?, 0)
      ORDER BY outlet_id DESC LIMIT 1`,
    [tenantId, entity, outlet]
  );
  return rows[0] || null;
};

exports.saveNumberPolicyDB = async (tenantId, payload) => {
  const { query, queryOne } = pool();
  const {
    id = null,
    entity,
    outlet_id = null,
    pattern,
    padding = 4,
    reset = "daily",
    is_active = true,
  } = payload || {};

  if (!ENTITIES.includes(entity)) {
    throw AppError.badRequest("VALIDATION_ERROR", `entity must be one of ${ENTITIES.join(", ")}`);
  }
  if (!pattern) throw AppError.badRequest("VALIDATION_ERROR", "pattern is required");
  if (!RESET_PERIODS.includes(reset)) {
    throw AppError.badRequest("VALIDATION_ERROR", `reset must be one of ${RESET_PERIODS.join(", ")}`);
  }

  const outlet = normalizeOutlet(outlet_id);

  if (id) {
    await query(
      `UPDATE number_policies SET entity = ?, outlet_id = ?, pattern = ?, padding = ?, reset = ?, is_active = ?
        WHERE id = ? AND tenant_id = ?`,
      [entity, outlet, pattern, padding, reset, is_active ? 1 : 0, id, tenantId]
    );
    return id;
  }

  const existing = await queryOne(
    `SELECT id FROM number_policies WHERE tenant_id = ? AND entity = ? AND outlet_id = ?`,
    [tenantId, entity, outlet]
  );
  if (existing) {
    await query(
      `UPDATE number_policies SET pattern = ?, padding = ?, reset = ?, is_active = ? WHERE id = ? AND tenant_id = ?`,
      [pattern, padding, reset, is_active ? 1 : 0, existing.id, tenantId]
    );
    return existing.id;
  }

  const rows = await query(
    `INSERT INTO number_policies (tenant_id, outlet_id, entity, pattern, padding, reset, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tenantId, outlet, entity, pattern, padding, reset, is_active ? 1 : 0]
  );
  return rows.insertId;
};

exports.deleteNumberPolicyDB = async (tenantId, id) => {
  const { query } = pool();
  await query(`DELETE FROM number_policies WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* DB: sequences                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Get the next number for an entity.
 *
 * The sequence row is locked (`SELECT ... FOR UPDATE`) inside a transaction so
 * two concurrent requests can never receive the same number.
 *
 * @param {number} tenantId
 * @param {string} entity order | invoice | token | kot | purchase_order | grn
 * @param {number|null} outletId
 * @param {object} [options] { date, prefix, financialYear }
 * @returns {Promise<{number:string, sequence:number, pattern:string, period_key:string}>}
 */
exports.nextNumber = async (tenantId, entity, outletId = null, options = {}) => {
  const { withTransaction } = pool();
  const date = options.date instanceof Date ? options.date : new Date(options.date || Date.now());
  const outlet = normalizeOutlet(outletId);

  const policy = await exports.getNumberPolicyDB(tenantId, entity, outlet);
  const pattern = policy?.pattern || `{${entity.toUpperCase()}}/{seq}`;
  const padding = policy?.padding ?? 4;
  const reset = policy?.reset || "daily";
  const periodKey = periodKeyFor(reset, date);

  const sequence = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM number_sequences
        WHERE tenant_id = ? AND entity = ? AND outlet_id = ? AND period_key = ?
        LIMIT 1`,
        [tenantId, entity, outlet, periodKey]
      );

    if (rows.length) {
      const next = (Number(rows[0].current_value) || 0) + 1;
      await conn.query(
        `UPDATE number_sequences SET current_value = ? WHERE id = ? AND tenant_id = ?`,
        [next, rows[0].id, tenantId]
      );
      return next;
    }

    await conn.query(
      `INSERT INTO number_sequences (tenant_id, entity, outlet_id, period_key, current_value)
       VALUES (?, ?, ?, ?, 1)`,
      [tenantId, entity, outlet, periodKey]
    );
    return 1;
  });

  const number = renderNumber(pattern, {
    prefix: options.prefix ?? policy?.prefix ?? "",
    outlet: outlet ? String(outlet) : "",
    seq: sequence,
    date,
    financialYear: options.financialYear || "",
    padding,
  });

  return { number, sequence, pattern, period_key: periodKey };
};

/**
 * Preview the next number without consuming it.
 */
exports.peekNumber = async (tenantId, entity, outletId = null, options = {}) => {
  const policy = await exports.getNumberPolicyDB(tenantId, entity, outletId);
  const date = options.date instanceof Date ? options.date : new Date(options.date || Date.now());
  const reset = policy?.reset || "daily";
  const { query } = pool();
  const rows = await query(
    `SELECT current_value FROM number_sequences
      WHERE tenant_id = ? AND entity = ? AND outlet_id = ? AND period_key = ? LIMIT 1`,
    [tenantId, entity, normalizeOutlet(outletId), periodKeyFor(reset, date)]
  );
  const next = (Number(rows[0]?.current_value) || 0) + 1;
  return renderNumber(policy?.pattern || `{${entity.toUpperCase()}}/{seq}`, {
    prefix: options.prefix ?? "",
    outlet: outletId ? String(outletId) : "",
    seq: next,
    date,
    padding: policy?.padding ?? 4,
  });
};

exports.renderNumber = renderNumber;
exports.periodKeyFor = periodKeyFor;
exports.normalizeOutlet = normalizeOutlet;
exports.ENTITIES = ENTITIES;
exports.RESET_PERIODS = RESET_PERIODS;

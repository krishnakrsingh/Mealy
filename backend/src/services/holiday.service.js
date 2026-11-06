/**
 * Public holidays.
 *
 * A holiday changes the roster (nobody should be scheduled on it) and the
 * attendance (the day counts as a holiday, not as an absence).
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the payload of a holiday.
 * @param {object} payload
 */
function pickHolidayFields(payload = {}) {
  const out = {};
  if (payload.holiday_date !== undefined) {
    const value = String(payload.holiday_date || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw AppError.badRequest("INVALID_DATE", "holiday_date must be an ISO date (YYYY-MM-DD)");
    }
    out.holiday_date = value;
  }
  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("NAME_REQUIRED", "The holiday name is required");
    out.name = name;
  }
  if (payload.outlet_id !== undefined) {
    if (payload.outlet_id === null || payload.outlet_id === "") {
      out.outlet_id = null;
    } else {
      const id = Number(payload.outlet_id);
      if (!Number.isInteger(id) || id <= 0) {
        throw AppError.badRequest("INVALID_REFERENCE", "outlet_id must be a positive integer");
      }
      out.outlet_id = id;
    }
  }
  if (payload.is_optional !== undefined) {
    out.is_optional = payload.is_optional ? 1 : 0;
  }
  return out;
}

/**
 * Whether a date is a public holiday.
 * @param {object|string[]} holidayMap map of `YYYY-MM-DD` -> holiday
 * @param {string} date
 * @returns {boolean}
 */
function isHoliday(holidayMap, date) {
  if (!holidayMap || !date) return false;
  if (Array.isArray(holidayMap)) return holidayMap.includes(date);
  return Object.prototype.hasOwnProperty.call(holidayMap, date);
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the holidays of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { from, to, outlet_id }
 */
async function listHolidays(tenantId, filters = {}) {
  const { query } = db();
  const where = ["h.tenant_id = ?"];
  const params = [tenantId];

  if (filters.from) {
    where.push("h.holiday_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("h.holiday_date <= ?");
    params.push(filters.to);
  }
  if (filters.outlet_id) {
    where.push("(h.outlet_id = ? OR h.outlet_id IS NULL)");
    params.push(filters.outlet_id);
  }

  const rows = await query(
    `SELECT h.*, o.name AS outlet_name
       FROM public_holidays h
       LEFT JOIN outlets o ON o.id = h.outlet_id AND o.tenant_id = h.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY h.holiday_date ASC`,
    params
  );
  return rows.map((row) => ({ ...row, is_optional: !!row.is_optional }));
}

/**
 * The holidays of a tenant as a `YYYY-MM-DD` -> holiday map.
 * @param {number} tenantId
 * @param {object} [filters] { from, to }
 * @returns {Promise<object>}
 */
async function getHolidayMap(tenantId, filters = {}) {
  const rows = await listHolidays(tenantId, filters);
  const map = {};
  for (const row of rows) map[row.holiday_date] = row;
  return map;
}

/**
 * One holiday of a tenant.
 * @param {number} tenantId
 * @param {number} holidayId
 */
async function getHoliday(tenantId, holidayId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM public_holidays WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [holidayId, tenantId]
  );
  if (!row) throw AppError.notFound("HOLIDAY_NOT_FOUND", "Holiday not found");
  return { ...row, is_optional: !!row.is_optional };
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Create a public holiday.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createHoliday(tenantId, payload = {}) {
  const { withTransaction } = db();
  const fields = pickHolidayFields(payload);
  if (!fields.holiday_date) {
    throw AppError.badRequest("INVALID_DATE", "holiday_date is required");
  }
  if (!fields.name) {
    throw AppError.badRequest("NAME_REQUIRED", "The holiday name is required");
  }

  const id = await withTransaction(async (conn) => {
    const columns = ["tenant_id", ...Object.keys(fields)];
    const values = [tenantId, ...Object.values(fields)];
    const [insert] = await conn.query(
      `INSERT INTO public_holidays (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      values
    );
    return insert.insertId;
  });

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "public_holiday",
      entity_id: id,
      summary: `Public holiday ${fields.name} (${fields.holiday_date}) created`,
    },
    { tenant_id: tenantId, username: payload.username }
  );

  events().emit("holiday.created", {
    tenant_id: tenantId,
    holiday_id: id,
    holiday_date: fields.holiday_date,
  });

  return getHoliday(tenantId, id);
}

/**
 * Update a public holiday.
 * @param {number} tenantId
 * @param {number} holidayId
 * @param {object} payload
 */
async function updateHoliday(tenantId, holidayId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM public_holidays WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [holidayId, tenantId]
  );
  if (!existing) throw AppError.notFound("HOLIDAY_NOT_FOUND", "Holiday not found");

  const fields = pickHolidayFields(payload);
  if (!Object.keys(fields).length) return getHoliday(tenantId, holidayId);

  const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
  await db().query(`UPDATE public_holidays SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
    ...Object.values(fields),
    holidayId,
    tenantId,
  ]);

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "public_holiday",
      entity_id: holidayId,
      summary: "Public holiday updated",
      after: fields,
    },
    { tenant_id: tenantId, username: payload.username }
  );

  events().emit("holiday.updated", {
    tenant_id: tenantId,
    holiday_id: holidayId,
    holiday_date: fields.holiday_date || existing.holiday_date,
  });

  return getHoliday(tenantId, holidayId);
}

/**
 * Delete a public holiday.
 * @param {number} tenantId
 * @param {number} holidayId
 */
async function deleteHoliday(tenantId, holidayId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT * FROM public_holidays WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [holidayId, tenantId]
  );
  if (!existing) throw AppError.notFound("HOLIDAY_NOT_FOUND", "Holiday not found");

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM public_holidays WHERE id = ? AND tenant_id = ?`, [holidayId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "public_holiday", entity_id: holidayId, summary: "Public holiday deleted" },
    { tenant_id: tenantId }
  );

  events().emit("holiday.deleted", {
    tenant_id: tenantId,
    holiday_id: holidayId,
    holiday_date: existing.holiday_date,
  });

  return { id: holidayId, deleted: true };
}

/**
 * Write an audit entry without breaking the business operation.
 */
async function auditSafe(entry, ctx) {
  try {
    await audit().record(entry, ctx);
  } catch (error) {
    /* audit must not break the operation */
  }
}

module.exports = {
  // pure
  pickHolidayFields,
  isHoliday,
  // db
  listHolidays,
  getHoliday,
  getHolidayMap,
  createHoliday,
  updateHoliday,
  deleteHoliday,
};

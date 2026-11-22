/**
 * Pay profiles.
 *
 * A pay profile describes how one employee is paid: hourly, daily, monthly,
 * weekly, per shift, per cover or on commission. It also carries the
 * assumptions used by the payroll (overtime multiplier, working days per
 * month, working hours per day).
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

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

const PAY_TYPES = Object.freeze([
  "hourly",
  "daily",
  "monthly",
  "weekly",
  "per_shift",
  "per_cover",
  "commission",
]);

/** Pay types where `rate` is a percentage instead of an amount. */
const COMMISSION_PAY_TYPES = Object.freeze(["commission"]);

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the payload of a pay profile.
 * @param {object} payload
 */
function pickPayProfileFields(payload = {}) {
  const out = {};

  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("NAME_REQUIRED", "The profile name is required");
    out.name = name;
  }
  if (payload.pay_type !== undefined) {
    const payType = String(payload.pay_type || "").toLowerCase();
    if (!PAY_TYPES.includes(payType)) {
      throw AppError.badRequest(
        "INVALID_PAY_TYPE",
        `pay_type must be one of ${PAY_TYPES.join(", ")}`
      );
    }
    out.pay_type = payType;
  }
  if (payload.rate !== undefined) {
    const rate = Number(payload.rate || 0);
    if (!Number.isFinite(rate) || rate < 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "rate must be a positive number");
    }
    out.rate = rate;
  }
  if (payload.overtime_multiplier !== undefined) {
    const multiplier = Number(payload.overtime_multiplier);
    if (!Number.isFinite(multiplier) || multiplier < 1) {
      throw AppError.badRequest(
        "INVALID_MULTIPLIER",
        "overtime_multiplier must be at least 1"
      );
    }
    out.overtime_multiplier = multiplier;
  }
  if (payload.working_days_per_month !== undefined) {
    const days = Number(payload.working_days_per_month || 0);
    if (!Number.isFinite(days) || days <= 0 || days > 31) {
      throw AppError.badRequest(
        "INVALID_WORKING_DAYS",
        "working_days_per_month must be between 1 and 31"
      );
    }
    out.working_days_per_month = days;
  }
  if (payload.working_hours_per_day !== undefined) {
    const hours = Number(payload.working_hours_per_day || 0);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
      throw AppError.badRequest(
        "INVALID_WORKING_HOURS",
        "working_hours_per_day must be between 1 and 24"
      );
    }
    out.working_hours_per_day = hours;
  }
  if (payload.employee_id !== undefined) {
    if (payload.employee_id === null || payload.employee_id === "") {
      out.employee_id = null;
    } else {
      const id = Number(payload.employee_id);
      if (!Number.isInteger(id) || id <= 0) {
        throw AppError.badRequest("INVALID_EMPLOYEE", "employee_id must be a positive integer");
      }
      out.employee_id = id;
    }
  }
  if (payload.is_active !== undefined) {
    out.is_active = payload.is_active ? 1 : 0;
  }
  return out;
}

/**
 * Shape a pay profile row (money helpers).
 * @param {object} row
 */
function shapePayProfile(row) {
  if (!row) return null;
  const currency = row.currency || "INR";
  const isCommission = COMMISSION_PAY_TYPES.includes(row.pay_type);
  const rate = Number(row.rate || 0);
  const minor = isCommission ? Math.round(rate * 100) : money.toMinor(rate, currency);

  return {
    ...row,
    rate_minor: minor,
    rate_formatted: isCommission ? `${rate}%` : money.format(minor, currency),
    is_commission: isCommission,
    overtime_multiplier: Number(row.overtime_multiplier || 1),
    working_days_per_month: Number(row.working_days_per_month || 0),
    working_hours_per_day: Number(row.working_hours_per_day || 0),
    is_active: !!row.is_active,
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The pay profiles of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { includeInactive, employee_id }
 */
async function listPayProfiles(tenantId, filters = {}) {
  const { query } = db();
  const where = ["pp.tenant_id = ?"];
  const params = [tenantId];

  if (!filters.includeInactive) where.push("pp.is_active = 1");
  if (filters.employee_id) {
    where.push("pp.employee_id = ?");
    params.push(filters.employee_id);
  }
  if (filters.pay_type) {
    where.push("pp.pay_type = ?");
    params.push(filters.pay_type);
  }

  const rows = await query(
    `SELECT pp.*, e.full_name AS employee_name, e.employee_code
       FROM pay_profiles pp
       LEFT JOIN employees e ON e.id = pp.employee_id AND e.tenant_id = pp.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY pp.employee_id IS NULL DESC, pp.name ASC`,
    params
  );

  return rows.map(shapePayProfile);
}

/**
 * One pay profile of a tenant.
 * @param {number} tenantId
 * @param {number} profileId
 */
async function getPayProfile(tenantId, profileId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT pp.*, e.full_name AS employee_name
       FROM pay_profiles pp
       LEFT JOIN employees e ON e.id = pp.employee_id AND e.tenant_id = pp.tenant_id
      WHERE pp.id = ? AND pp.tenant_id = ?
      LIMIT 1`,
    [profileId, tenantId]
  );
  if (!row) throw AppError.notFound("PAY_PROFILE_NOT_FOUND", "Pay profile not found");
  return shapePayProfile(row);
}

/**
 * The profile that applies to an employee: the employee specific one, or the
 * tenant default.
 *
 * @param {number} tenantId
 * @param {number|null} employeeId
 * @returns {Promise<object|null>}
 */
async function getEffectiveProfile(tenantId, employeeId) {
  const { queryOne } = db();

  if (employeeId) {
    const own = await queryOne(
      `SELECT * FROM pay_profiles
        WHERE tenant_id = ? AND employee_id = ? AND is_active = 1
        ORDER BY id ASC LIMIT 1`,
      [tenantId, employeeId]
    );
    if (own) return shapePayProfile(own);
  }

  const fallback = await queryOne(
    `SELECT * FROM pay_profiles
      WHERE tenant_id = ? AND employee_id IS NULL AND is_active = 1
      ORDER BY id ASC LIMIT 1`,
    [tenantId]
  );
  return fallback ? shapePayProfile(fallback) : null;
}

/**
 * Effective profiles for many employees in a single query (avoids the N+1
 * lookups that getEffectiveProfile causes when called in a loop).
 *
 * Returns a Map keyed by employee id. An employee with no active profile of
 * its own falls back to the active tenant default, mirroring
 * getEffectiveProfile exactly.
 *
 * @param {number} tenantId
 * @param {number[]} employeeIds
 * @returns {Promise<Map<number, object>>}
 */
async function getEffectiveProfiles(tenantId, employeeIds = []) {
  const { query } = db();
  const result = new Map();
  const ids = [
    ...new Set(employeeIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)),
  ];
  if (!ids.length) return result;

  const placeholders = ids.map(() => "?").join(", ");
  const rows = await query(
    `SELECT * FROM pay_profiles
      WHERE tenant_id = ? AND is_active = 1
        AND (employee_id IN (${placeholders}) OR employee_id IS NULL)
      ORDER BY id ASC`,
    [tenantId, ...ids]
  );

  let defaultProfile = null;
  const ownByEmployee = new Map();
  for (const row of rows) {
    if (row.employee_id === null || row.employee_id === undefined) {
      if (!defaultProfile) defaultProfile = row;
      continue;
    }
    // rows are ordered by id ASC, so the first row seen is the lowest id,
    // matching getEffectiveProfile's ORDER BY id ASC LIMIT 1.
    const eid = Number(row.employee_id);
    if (!ownByEmployee.has(eid)) ownByEmployee.set(eid, row);
  }

  for (const eid of ids) {
    const row = ownByEmployee.get(eid) || defaultProfile;
    if (row) result.set(eid, shapePayProfile(row));
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Create a pay profile.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createPayProfile(tenantId, payload = {}) {
  const { withTransaction } = db();
  const fields = pickPayProfileFields(payload);
  if (!fields.name) throw AppError.badRequest("NAME_REQUIRED", "The profile name is required");
  if (!fields.pay_type) {
    throw AppError.badRequest("INVALID_PAY_TYPE", "pay_type is required");
  }

  const id = await withTransaction(async (conn) => {
    const columns = ["tenant_id", ...Object.keys(fields)];
    const values = [tenantId, ...Object.values(fields)];
    const [insert] = await conn.query(
      `INSERT INTO pay_profiles (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      values
    );
    return insert.insertId;
  });

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "pay_profile",
      entity_id: id,
      summary: `Pay profile ${fields.name} created`,
    },
    { tenant_id: tenantId, username: payload.username }
  );
  return getPayProfile(tenantId, id);
}

/**
 * Update a pay profile.
 * @param {number} tenantId
 * @param {number} profileId
 * @param {object} payload
 */
async function updatePayProfile(tenantId, profileId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM pay_profiles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [profileId, tenantId]
  );
  if (!existing) throw AppError.notFound("PAY_PROFILE_NOT_FOUND", "Pay profile not found");

  const fields = pickPayProfileFields(payload);
  if (!Object.keys(fields).length) return getPayProfile(tenantId, profileId);

  const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
  await db().query(`UPDATE pay_profiles SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
    ...Object.values(fields),
    profileId,
    tenantId,
  ]);

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "pay_profile",
      entity_id: profileId,
      summary: "Pay profile updated",
      after: fields,
    },
    { tenant_id: tenantId, username: payload.username }
  );
  return getPayProfile(tenantId, profileId);
}

/**
 * Delete a pay profile.
 * @param {number} tenantId
 * @param {number} profileId
 */
async function deletePayProfile(tenantId, profileId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT id FROM pay_profiles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [profileId, tenantId]
  );
  if (!existing) throw AppError.notFound("PAY_PROFILE_NOT_FOUND", "Pay profile not found");

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM pay_profiles WHERE id = ? AND tenant_id = ?`, [profileId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "pay_profile", entity_id: profileId, summary: "Pay profile deleted" },
    { tenant_id: tenantId }
  );
  return { id: profileId, deleted: true };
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
  PAY_TYPES,
  COMMISSION_PAY_TYPES,
  // pure
  pickPayProfileFields,
  shapePayProfile,
  // db
  listPayProfiles,
  getPayProfile,
  getEffectiveProfile,
  getEffectiveProfiles,
  createPayProfile,
  updatePayProfile,
  deletePayProfile,
};

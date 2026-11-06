/**
 * Business date resolver.
 *
 * A "business day" is not always the calendar day: a restaurant that opens at
 * 18:00 counts everything from 18:00 to 17:59 the next day as ONE business
 * day. `store_details.business_day_start_hour` drives that cut-off.
 *
 * Every order / invoice / report uses this resolver so a night-shift sale is
 * reported on the day it belongs to.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

function pad(value) {
  return String(value).padStart(2, "0");
}

/** Format a Date as `YYYY-MM-DD` in local time. */
function toDateString(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Resolve the business date of an instant.
 *
 * @param {number} startHour 0-23, the hour the business day starts
 * @param {Date} at
 * @returns {string} `YYYY-MM-DD`
 */
function resolveBusinessDate(startHour, at = new Date()) {
  const date = at instanceof Date ? at : new Date(at || Date.now());
  const hour = Number(startHour);
  const start = Number.isFinite(hour) ? Math.min(Math.max(Math.trunc(hour), 0), 23) : 0;
  const copy = new Date(date.getTime());
  if (copy.getHours() < start) {
    copy.setDate(copy.getDate() - 1);
  }
  return toDateString(copy);
}

/**
 * The [from, to) window of a business date.
 * @returns {{from:string, to:string, startHour:number}}
 */
function businessDayWindow(businessDate, startHour = 0) {
  const start = Number.isFinite(Number(startHour))
    ? Math.min(Math.max(Math.trunc(Number(startHour)), 0), 23)
    : 0;
  const from = new Date(`${businessDate}T00:00:00`);
  from.setHours(start, 0, 0, 0);
  const to = new Date(from.getTime());
  to.setDate(to.getDate() + 1);
  const stamp = (d) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}:${pad(d.getSeconds())}`;
  return { from: stamp(from), to: stamp(to), startHour: start };
}

/* -------------------------------------------------------------------------- */
/* DB access                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Read the configured business-day start hour for a tenant.
 * @returns {Promise<number>}
 */
exports.getBusinessDayStartHourDB = async (tenantId, outletId = null) => {
  const { queryOne } = pool();
  let row = null;
  if (outletId !== null && outletId !== undefined) {
    row = await queryOne(
      `SELECT o.business_day_start_hour AS start_hour
         FROM outlets o
        WHERE o.id = ? AND o.tenant_id = ?`,
      [outletId, tenantId]
    );
  }
  if (!row) {
    row = await queryOne(
      `SELECT business_day_start_hour AS start_hour FROM store_details WHERE tenant_id = ?`,
      [tenantId]
    );
  }
  const hour = Number(row?.start_hour);
  return Number.isFinite(hour) ? Math.min(Math.max(Math.trunc(hour), 0), 23) : 0;
};

/**
 * Resolve the business date of an instant for a tenant/outlet.
 *
 * @param {number} tenantId
 * @param {number|null} outletId
 * @param {Date|string} [at]
 * @returns {Promise<{business_date:string, start_hour:number, window:{from:string,to:string}}>}
 */
exports.getBusinessDate = async (tenantId, outletId = null, at = new Date()) => {
  const startHour = await exports.getBusinessDayStartHourDB(tenantId, outletId);
  const date = at instanceof Date ? at : new Date(at || Date.now());
  const businessDate = resolveBusinessDate(startHour, date);
  return {
    business_date: businessDate,
    start_hour: startHour,
    window: businessDayWindow(businessDate, startHour),
  };
};

/**
 * Make sure a `business_days` row exists and is open for the given date.
 */
exports.ensureBusinessDayDB = async (tenantId, outletId, businessDate, username = null) => {
  const { query, queryOne } = pool();
  const existing = await queryOne(
    `SELECT * FROM business_days WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR outlet_id IS NULL)`,
    [tenantId, businessDate, outletId]
  );
  if (existing) return existing;

  await query(
    `INSERT INTO business_days (tenant_id, outlet_id, business_date, status, opened_at, opened_by)
     VALUES (?, ?, ?, 'open', NOW(), ?)
     ON DUPLICATE KEY UPDATE status = 'open'`,
    [tenantId, outletId, businessDate, username]
  );
  return queryOne(
    `SELECT * FROM business_days WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR outlet_id IS NULL)`,
    [tenantId, businessDate, outletId]
  );
};

exports.getBusinessDayDB = async (tenantId, outletId, businessDate) => {
  const { queryOne } = pool();
  return queryOne(
    `SELECT * FROM business_days WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR outlet_id IS NULL)`,
    [tenantId, businessDate, outletId]
  );
};

exports.listBusinessDaysDB = async (tenantId, outletId = null, limit = 60) => {
  const { query } = pool();
  const params = [tenantId];
  let filter = "";
  if (outletId !== null && outletId !== undefined) {
    filter = " AND (outlet_id = ? OR outlet_id IS NULL)";
    params.push(outletId);
  }
  params.push(Math.min(Math.max(Number(limit) || 60, 1), 365));
  return query(
    `SELECT * FROM business_days WHERE tenant_id = ?${filter} ORDER BY business_date DESC LIMIT ?`,
    params
  );
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.resolveBusinessDate = resolveBusinessDate;
exports.businessDayWindow = businessDayWindow;
exports.toDateString = toDateString;
exports.ensureBusinessDayDB = exports.ensureBusinessDayDB;
void AppError;

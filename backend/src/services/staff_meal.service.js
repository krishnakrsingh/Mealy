/**
 * Staff meals (feature 4.25).
 *
 * A staff meal is either free, discounted or charged in full. It is recorded
 * against an employee, approved by a manager and then either deducted from
 * payroll or settled at the till. The amount is computed here so the employee
 * and the manager see the same number.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function pool() {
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

const CHARGE_TYPES = ["free", "discount", "full"];
const MEAL_STATUSES = ["pending", "approved", "rejected", "charged"];

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/**
 * Price a staff meal.
 *
 * @param {object} input { unit_cost_minor|unit_cost, quantity, charge_type, discount_percent }
 * @returns {{ gross_minor:number, discount_minor:number, charged_minor:number }}
 */
function computeMealCharge(input = {}) {
  const unitMinor =
    input.unit_cost_minor !== undefined && input.unit_cost_minor !== null
      ? Math.max(0, Math.round(Number(input.unit_cost_minor) || 0))
      : Math.max(0, money.toMinor(input.unit_cost));
  const quantity = Math.max(1, Number(input.quantity) || 1);
  const gross = unitMinor * quantity;

  const type = CHARGE_TYPES.includes(input.charge_type) ? input.charge_type : "free";
  let charged;
  if (type === "free") {
    charged = 0;
  } else if (type === "discount") {
    const percent = Math.min(100, Math.max(0, Number(input.discount_percent) || 0));
    charged = gross - money.discountAmount(gross, percent);
  } else {
    charged = gross;
  }

  return {
    gross_minor: gross,
    discount_minor: gross - charged,
    charged_minor: charged,
  };
}

/** Only a pending meal can be approved or rejected. */
function canDecideMeal(status) {
  return String(status) === "pending";
}

/** A meal row as the API returns it. */
function toStaffMeal(row) {
  return {
    id: row.id,
    employee_id: row.employee_id,
    employee_name: row.full_name || null,
    menu_item_id: row.menu_item_id ?? null,
    name: row.name,
    quantity: Number(row.quantity) || 1,
    unit_cost_minor: money.toMinor(row.unit_cost),
    charge_type: row.charge_type,
    discount_percent: Number(row.discount_percent) || 0,
    amount_charged_minor: money.toMinor(row.amount_charged),
    status: row.status,
    approved_by: row.approved_by || null,
    approved_at: row.approved_at || null,
    notes: row.notes || null,
    created_by: row.created_by || null,
    created_at: row.created_at,
  };
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

exports.createStaffMealDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const employeeId = Number(payload.employee_id);
  if (!employeeId) throw AppError.badRequest("VALIDATION_ERROR", "employee_id is required");

  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "A meal needs a name");

  const unitMinor =
    payload.unit_cost_minor !== undefined && payload.unit_cost_minor !== null
      ? Math.max(0, Math.round(Number(payload.unit_cost_minor) || 0))
      : Math.max(0, money.toMinor(payload.unit_cost));
  const quantity = Math.max(1, Number(payload.quantity) || 1);
  const charge = computeMealCharge({
    unit_cost_minor: unitMinor,
    quantity,
    charge_type: payload.charge_type,
    discount_percent: payload.discount_percent,
  });

  const row = await withTransaction(async (conn) => {
    const [employees] = await conn.query(
      `SELECT id FROM employees WHERE id = ? AND tenant_id = ? LIMIT 1`,
      [employeeId, tenantId]
    );
    if (!employees[0]) throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");

    const [ins] = await conn.query(
      `INSERT INTO staff_meals
         (tenant_id, outlet_id, employee_id, menu_item_id, name, quantity, unit_cost, charge_type,
          discount_percent, amount_charged, status, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        tenantId,
        payload.outlet_id ?? null,
        employeeId,
        payload.menu_item_id ?? null,
        name.slice(0, 200),
        quantity,
        money.toMajor(unitMinor),
        CHARGE_TYPES.includes(payload.charge_type) ? payload.charge_type : "free",
        Math.min(100, Math.max(0, Number(payload.discount_percent) || 0)),
        money.toMajor(charge.charged_minor),
        payload.notes ? String(payload.notes).slice(0, 500) : null,
        username,
      ]
    );
    const [rows] = await conn.query(`SELECT * FROM staff_meals WHERE id = ? AND tenant_id = ?`, [
      ins.insertId,
      tenantId,
    ]);
    return rows[0];
  });

  return toStaffMeal(row);
};

exports.listStaffMealsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["m.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("m.status = ?");
    params.push(String(filters.status));
  }
  if (filters.employee_id) {
    where.push("m.employee_id = ?");
    params.push(Number(filters.employee_id));
  }
  if (filters.from) {
    where.push("m.created_at >= ?");
    params.push(String(filters.from));
  }
  if (filters.to) {
    where.push("m.created_at <= ?");
    params.push(String(filters.to));
  }
  const rows = await query(
    `SELECT m.*, e.full_name
       FROM staff_meals m
       LEFT JOIN employees e ON e.id = m.employee_id AND e.tenant_id = m.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY m.created_at DESC LIMIT 500`,
    params
  );
  return rows.map(toStaffMeal);
};

exports.approveStaffMealDB = async (tenantId, id, payload = {}, username = null) => {
  const { queryOne } = pool();
  const row = await queryOne(`SELECT * FROM staff_meals WHERE id = ? AND tenant_id = ? LIMIT 1`, [
    Number(id),
    tenantId,
  ]);
  if (!row) throw AppError.notFound("STAFF_MEAL_NOT_FOUND", "Staff meal not found");
  if (!canDecideMeal(row.status)) {
    throw AppError.conflict("STAFF_MEAL_DECIDED", `This meal is already ${row.status}`);
  }

  const status = payload.charge ? "charged" : "approved";
  await pool().query(
    `UPDATE staff_meals SET status = ?, approved_by = ?, approved_at = NOW() WHERE id = ? AND tenant_id = ?`,
    [status, username, Number(id), tenantId]
  );

  try {
    await audit().record(
      {
        action: audit().ACTIONS.APPROVAL,
        entity: "staff_meal",
        entity_id: Number(id),
        summary: `Staff meal ${status}`,
        after: { status, amount_charged: row.amount_charged },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* ignore */
  }
  events().emit("staff_meal.approved", {
    tenant_id: tenantId,
    staff_meal_id: Number(id),
    employee_id: row.employee_id,
    amount_minor: money.toMinor(row.amount_charged),
  });
  return exports.getStaffMealDB(tenantId, id);
};

exports.rejectStaffMealDB = async (tenantId, id, payload = {}, username = null) => {
  const { queryOne } = pool();
  const row = await queryOne(`SELECT * FROM staff_meals WHERE id = ? AND tenant_id = ? LIMIT 1`, [
    Number(id),
    tenantId,
  ]);
  if (!row) throw AppError.notFound("STAFF_MEAL_NOT_FOUND", "Staff meal not found");
  if (!canDecideMeal(row.status)) {
    throw AppError.conflict("STAFF_MEAL_DECIDED", `This meal is already ${row.status}`);
  }
  const reason = String(payload.reason || "").trim();
  await pool().query(
    `UPDATE staff_meals SET status = 'rejected', approved_by = ?, approved_at = NOW(),
            notes = CONCAT(COALESCE(notes, ''), ?)
      WHERE id = ? AND tenant_id = ?`,
    [username, reason ? ` [rejected: ${reason.slice(0, 200)}]` : "", Number(id), tenantId]
  );
  return exports.getStaffMealDB(tenantId, id);
};

exports.getStaffMealDB = async (tenantId, id) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT m.*, e.full_name FROM staff_meals m
      LEFT JOIN employees e ON e.id = m.employee_id AND e.tenant_id = m.tenant_id
      WHERE m.id = ? AND m.tenant_id = ? LIMIT 1`,
    [Number(id), tenantId]
  );
  if (!row) throw AppError.notFound("STAFF_MEAL_NOT_FOUND", "Staff meal not found");
  return toStaffMeal(row);
};

/** The amount an employee owes for charged meals in a period (payroll hook). */
exports.staffMealDeductionsDB = async (tenantId, employeeId, from, to) => {
  const { queryOne } = pool();
  const end = to ? String(to) : new Date().toISOString().slice(0, 10) + " 23:59:59";
  const start = from
    ? String(from)
    : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) + " 00:00:00";
  const row = await queryOne(
    `SELECT COALESCE(SUM(amount_charged), 0) AS total, COUNT(*) AS meals
       FROM staff_meals
      WHERE tenant_id = ? AND employee_id = ? AND status IN ('approved','charged')
        AND created_at >= ? AND created_at <= ?`,
    [tenantId, Number(employeeId), start, end]
  );
  return { total_minor: money.toMinor(row && row.total), meals: Number(row && row.meals) || 0 };
};

exports.CHARGE_TYPES = CHARGE_TYPES;
exports.MEAL_STATUSES = MEAL_STATUSES;
exports.computeMealCharge = computeMealCharge;
exports.canDecideMeal = canDecideMeal;
exports.toStaffMeal = toStaffMeal;

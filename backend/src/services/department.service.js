/**
 * Departments, positions and cost centres.
 *
 * They are the organisational skeleton of the workforce: an employee belongs
 * to a department, holds a position and is charged to a cost centre, which is
 * what makes a per-department labour cost report possible.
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

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the payload of a department.
 * @param {object} payload
 */
function pickDepartmentFields(payload = {}) {
  const out = {};
  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("NAME_REQUIRED", "The name is required");
    out.name = name;
  }
  if (payload.description !== undefined) {
    out.description = payload.description === "" ? null : String(payload.description).trim();
  }
  if (payload.cost_center !== undefined) {
    out.cost_center = payload.cost_center === "" ? null : String(payload.cost_center).trim();
  }
  if (payload.is_active !== undefined) {
    out.is_active = payload.is_active ? 1 : 0;
  }
  return out;
}

/**
 * Normalise the payload of a position.
 * @param {object} payload
 */
function pickPositionFields(payload = {}) {
  const out = {};
  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("NAME_REQUIRED", "The name is required");
    out.name = name;
  }
  if (payload.department_id !== undefined) {
    if (payload.department_id === null || payload.department_id === "") {
      out.department_id = null;
    } else {
      const id = Number(payload.department_id);
      if (!Number.isInteger(id) || id <= 0) {
        throw AppError.badRequest("INVALID_REFERENCE", "department_id must be a positive integer");
      }
      out.department_id = id;
    }
  }
  if (payload.default_hourly_rate !== undefined) {
    const amount = Number(payload.default_hourly_rate || 0);
    if (!Number.isFinite(amount) || amount < 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "default_hourly_rate must be a positive number");
    }
    out.default_hourly_rate = amount;
  }
  if (payload.is_active !== undefined) {
    out.is_active = payload.is_active ? 1 : 0;
  }
  return out;
}

/**
 * Normalise the payload of a cost centre.
 * @param {object} payload
 */
function pickCostCenterFields(payload = {}) {
  const out = {};
  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("NAME_REQUIRED", "The name is required");
    out.name = name;
  }
  if (payload.code !== undefined) {
    out.code = payload.code === "" ? null : String(payload.code).trim();
  }
  if (payload.is_active !== undefined) {
    out.is_active = payload.is_active ? 1 : 0;
  }
  return out;
}

/**
 * Shape a position row (money helpers).
 * @param {object} row
 */
function shapePosition(row) {
  if (!row) return null;
  const currency = row.currency || "INR";
  const major = row.default_hourly_rate === null || row.default_hourly_rate === undefined
    ? 0
    : Number(row.default_hourly_rate);
  const minor = money.toMinor(major, currency);
  return {
    ...row,
    default_hourly_rate_minor: minor,
    default_hourly_rate_formatted: money.format(minor, currency),
    is_active: !!row.is_active,
  };
}

/* -------------------------------------------------------------------------- */
/* Departments                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * List the departments of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { includeInactive }
 */
async function listDepartments(tenantId, filters = {}) {
  const { query } = db();
  const where = ["d.tenant_id = ?"];
  const params = [tenantId];
  if (!filters.includeInactive) where.push("d.is_active = 1");

  const rows = await query(
    `SELECT d.*, (SELECT COUNT(*) FROM employees e WHERE e.department_id = d.id AND e.tenant_id = d.tenant_id) AS employee_count
       FROM departments d
      WHERE ${where.join(" AND ")}
      ORDER BY d.name ASC`,
    params
  );
  return rows.map((row) => ({ ...row, is_active: !!row.is_active }));
}

/**
 * One department of a tenant.
 * @param {number} tenantId
 * @param {number} departmentId
 */
async function getDepartment(tenantId, departmentId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM departments WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [departmentId, tenantId]
  );
  if (!row) throw AppError.notFound("DEPARTMENT_NOT_FOUND", "Department not found");
  return { ...row, is_active: !!row.is_active };
}

/**
 * Create a department.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createDepartment(tenantId, payload = {}) {
  const { withTransaction } = db();
  const fields = pickDepartmentFields(payload);
  if (!fields.name) throw AppError.badRequest("NAME_REQUIRED", "The name is required");

  const id = await withTransaction(async (conn) => {
    const columns = ["tenant_id", ...Object.keys(fields)];
    const values = [tenantId, ...Object.values(fields)];
    const [insert] = await conn.query(
      `INSERT INTO departments (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      values
    );
    return insert.insertId;
  });

  await auditSafe(
    { action: audit().ACTIONS.CREATE, entity: "department", entity_id: id, summary: `Department ${fields.name} created` },
    { tenant_id: tenantId, username: payload.username }
  );
  return getDepartment(tenantId, id);
}

/**
 * Update a department.
 * @param {number} tenantId
 * @param {number} departmentId
 * @param {object} payload
 */
async function updateDepartment(tenantId, departmentId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM departments WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [departmentId, tenantId]
  );
  if (!existing) throw AppError.notFound("DEPARTMENT_NOT_FOUND", "Department not found");

  const fields = pickDepartmentFields(payload);
  if (!Object.keys(fields).length) return getDepartment(tenantId, departmentId);

  const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
  await db().query(`UPDATE departments SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
    ...Object.values(fields),
    departmentId,
    tenantId,
  ]);

  await auditSafe(
    { action: audit().ACTIONS.UPDATE, entity: "department", entity_id: departmentId, summary: "Department updated", after: fields },
    { tenant_id: tenantId, username: payload.username }
  );
  return getDepartment(tenantId, departmentId);
}

/**
 * Delete a department. Departments that still carry employees are deactivated
 * instead of deleted.
 *
 * @param {number} tenantId
 * @param {number} departmentId
 */
async function deleteDepartment(tenantId, departmentId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT id FROM departments WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [departmentId, tenantId]
  );
  if (!existing) throw AppError.notFound("DEPARTMENT_NOT_FOUND", "Department not found");

  const usage = await queryOne(
    `SELECT COUNT(*) AS total FROM employees WHERE tenant_id = ? AND department_id = ?`,
    [tenantId, departmentId]
  );
  const inUse = Number(usage?.total || 0) > 0;

  if (inUse) {
    await db().query(
      `UPDATE departments SET is_active = 0 WHERE id = ? AND tenant_id = ?`,
      [departmentId, tenantId]
    );
    return { id: departmentId, deleted: false, deactivated: true };
  }

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM departments WHERE id = ? AND tenant_id = ?`, [departmentId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "department", entity_id: departmentId, summary: "Department deleted" },
    { tenant_id: tenantId }
  );
  return { id: departmentId, deleted: true, deactivated: false };
}

/* -------------------------------------------------------------------------- */
/* Positions                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * List the positions of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { includeInactive, department_id }
 */
async function listPositions(tenantId, filters = {}) {
  const { query } = db();
  const where = ["p.tenant_id = ?"];
  const params = [tenantId];
  if (!filters.includeInactive) where.push("p.is_active = 1");
  if (filters.department_id) {
    where.push("p.department_id = ?");
    params.push(filters.department_id);
  }

  const rows = await query(
    `SELECT p.*, d.name AS department_name,
            (SELECT COUNT(*) FROM employees e WHERE e.position_id = p.id AND e.tenant_id = p.tenant_id) AS employee_count
       FROM positions p
       LEFT JOIN departments d ON d.id = p.department_id AND d.tenant_id = p.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY p.name ASC`,
    params
  );
  return rows.map(shapePosition);
}

/**
 * One position of a tenant.
 * @param {number} tenantId
 * @param {number} positionId
 */
async function getPosition(tenantId, positionId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM positions WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [positionId, tenantId]
  );
  if (!row) throw AppError.notFound("POSITION_NOT_FOUND", "Position not found");
  return shapePosition(row);
}

/**
 * Create a position.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createPosition(tenantId, payload = {}) {
  const { withTransaction } = db();
  const fields = pickPositionFields(payload);
  if (!fields.name) throw AppError.badRequest("NAME_REQUIRED", "The name is required");

  const id = await withTransaction(async (conn) => {
    const columns = ["tenant_id", ...Object.keys(fields)];
    const values = [tenantId, ...Object.values(fields)];
    const [insert] = await conn.query(
      `INSERT INTO positions (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      values
    );
    return insert.insertId;
  });

  await auditSafe(
    { action: audit().ACTIONS.CREATE, entity: "position", entity_id: id, summary: `Position ${fields.name} created` },
    { tenant_id: tenantId, username: payload.username }
  );
  return getPosition(tenantId, id);
}

/**
 * Update a position.
 * @param {number} tenantId
 * @param {number} positionId
 * @param {object} payload
 */
async function updatePosition(tenantId, positionId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM positions WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [positionId, tenantId]
  );
  if (!existing) throw AppError.notFound("POSITION_NOT_FOUND", "Position not found");

  const fields = pickPositionFields(payload);
  if (!Object.keys(fields).length) return getPosition(tenantId, positionId);

  const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
  await db().query(`UPDATE positions SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
    ...Object.values(fields),
    positionId,
    tenantId,
  ]);

  await auditSafe(
    { action: audit().ACTIONS.UPDATE, entity: "position", entity_id: positionId, summary: "Position updated", after: fields },
    { tenant_id: tenantId, username: payload.username }
  );
  return getPosition(tenantId, positionId);
}

/**
 * Delete a position. Positions that still carry employees are deactivated.
 * @param {number} tenantId
 * @param {number} positionId
 */
async function deletePosition(tenantId, positionId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT id FROM positions WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [positionId, tenantId]
  );
  if (!existing) throw AppError.notFound("POSITION_NOT_FOUND", "Position not found");

  const usage = await queryOne(
    `SELECT COUNT(*) AS total FROM employees WHERE tenant_id = ? AND position_id = ?`,
    [tenantId, positionId]
  );
  if (Number(usage?.total || 0) > 0) {
    await db().query(`UPDATE positions SET is_active = 0 WHERE id = ? AND tenant_id = ?`, [
      positionId,
      tenantId,
    ]);
    return { id: positionId, deleted: false, deactivated: true };
  }

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM positions WHERE id = ? AND tenant_id = ?`, [positionId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "position", entity_id: positionId, summary: "Position deleted" },
    { tenant_id: tenantId }
  );
  return { id: positionId, deleted: true, deactivated: false };
}

/* -------------------------------------------------------------------------- */
/* Cost centres                                                                */
/* -------------------------------------------------------------------------- */

/**
 * List the cost centres of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { includeInactive }
 */
async function listCostCenters(tenantId, filters = {}) {
  const { query } = db();
  const where = ["c.tenant_id = ?"];
  const params = [tenantId];
  if (!filters.includeInactive) where.push("c.is_active = 1");

  const rows = await query(
    `SELECT * FROM cost_centers WHERE ${where.join(" AND ")} ORDER BY c.name ASC`,
    params
  );
  return rows.map((row) => ({ ...row, is_active: !!row.is_active }));
}

/**
 * Create a cost centre.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createCostCenter(tenantId, payload = {}) {
  const { withTransaction } = db();
  const fields = pickCostCenterFields(payload);
  if (!fields.name) throw AppError.badRequest("NAME_REQUIRED", "The name is required");

  const id = await withTransaction(async (conn) => {
    const columns = ["tenant_id", ...Object.keys(fields)];
    const values = [tenantId, ...Object.values(fields)];
    const [insert] = await conn.query(
      `INSERT INTO cost_centers (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      values
    );
    return insert.insertId;
  });

  await auditSafe(
    { action: audit().ACTIONS.CREATE, entity: "cost_center", entity_id: id, summary: `Cost centre ${fields.name} created` },
    { tenant_id: tenantId, username: payload.username }
  );
  return { id, ...fields, tenant_id: tenantId, is_active: fields.is_active !== 0 };
}

/**
 * Update a cost centre.
 * @param {number} tenantId
 * @param {number} costCenterId
 * @param {object} payload
 */
async function updateCostCenter(tenantId, costCenterId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM cost_centers WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [costCenterId, tenantId]
  );
  if (!existing) throw AppError.notFound("COST_CENTER_NOT_FOUND", "Cost centre not found");

  const fields = pickCostCenterFields(payload);
  if (!Object.keys(fields).length) return getCostCenter(tenantId, costCenterId);

  const setSql = Object.keys(fields).map((c) => `${c} = ?`).join(", ");
  await db().query(`UPDATE cost_centers SET ${setSql} WHERE id = ? AND tenant_id = ?`, [
    ...Object.values(fields),
    costCenterId,
    tenantId,
  ]);
  return getCostCenter(tenantId, costCenterId);
}

/**
 * One cost centre of a tenant.
 * @param {number} tenantId
 * @param {number} costCenterId
 */
async function getCostCenter(tenantId, costCenterId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM cost_centers WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [costCenterId, tenantId]
  );
  if (!row) throw AppError.notFound("COST_CENTER_NOT_FOUND", "Cost centre not found");
  return { ...row, is_active: !!row.is_active };
}

/**
 * Delete a cost centre.
 * @param {number} tenantId
 * @param {number} costCenterId
 */
async function deleteCostCenter(tenantId, costCenterId) {
  const { queryOne, withTransaction } = db();
  const existing = await queryOne(
    `SELECT id FROM cost_centers WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [costCenterId, tenantId]
  );
  if (!existing) throw AppError.notFound("COST_CENTER_NOT_FOUND", "Cost centre not found");

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM cost_centers WHERE id = ? AND tenant_id = ?`, [costCenterId, tenantId]);
  });

  await auditSafe(
    { action: audit().ACTIONS.DELETE, entity: "cost_center", entity_id: costCenterId, summary: "Cost centre deleted" },
    { tenant_id: tenantId }
  );
  return { id: costCenterId, deleted: true };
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
  pickDepartmentFields,
  pickPositionFields,
  pickCostCenterFields,
  shapePosition,
  // db
  listDepartments,
  getDepartment,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  listPositions,
  getPosition,
  createPosition,
  updatePosition,
  deletePosition,
  listCostCenters,
  getCostCenter,
  createCostCenter,
  updateCostCenter,
  deleteCostCenter,
};

/**
 * Employee master.
 *
 * An employee is the workforce record of a staff member. It is deliberately
 * separate from the `users` login: a chef may have an account, a contractor
 * may not, and the payroll data (rate, salary, department) belongs to the
 * employee, not to the login.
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

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

const EMPLOYMENT_TYPES = Object.freeze([
  "full_time",
  "part_time",
  "contract",
  "intern",
  "probation",
  "seasonal",
]);

const EMPLOYEE_STATUSES = Object.freeze([
  "active",
  "on_leave",
  "suspended",
  "terminated",
  "resigned",
]);

/** Columns that may be written when creating or updating an employee. */
const WRITABLE_COLUMNS = Object.freeze([
  "outlet_id",
  "username",
  "employee_code",
  "full_name",
  "email",
  "phone",
  "designation",
  "position_id",
  "department_id",
  "employment_type",
  "status",
  "date_joined",
  "date_left",
  "hourly_rate",
  "monthly_salary",
  "notes",
]);

/** Columns that must never be written straight from the request body. */
const MONEY_COLUMNS = Object.freeze(["hourly_rate", "monthly_salary"]);

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Keep only the writable employee columns with sane types.
 * @param {object} payload
 * @returns {object}
 */
function pickEmployeeFields(payload = {}) {
  const out = {};
  for (const column of WRITABLE_COLUMNS) {
    if (payload[column] === undefined) continue;
    let value = payload[column];
    if (value === "") value = null;

    if (column === "employment_type" && value !== null) {
      if (!EMPLOYMENT_TYPES.includes(value)) {
        throw AppError.badRequest(
          "INVALID_EMPLOYMENT_TYPE",
          `employment_type must be one of ${EMPLOYMENT_TYPES.join(", ")}`
        );
      }
    }
    if (column === "status" && value !== null) {
      if (!EMPLOYEE_STATUSES.includes(value)) {
        throw AppError.badRequest(
          "INVALID_EMPLOYEE_STATUS",
          `status must be one of ${EMPLOYEE_STATUSES.join(", ")}`
        );
      }
    }
    if (MONEY_COLUMNS.includes(column) && value !== null) {
      const amount = Number(value);
      if (!Number.isFinite(amount) || amount < 0) {
        throw AppError.badRequest("INVALID_AMOUNT", `${column} must be a positive number`);
      }
      value = amount;
    }
    if (["department_id", "position_id", "outlet_id"].includes(column) && value !== null) {
      const id = Number(value);
      if (!Number.isInteger(id) || id <= 0) {
        throw AppError.badRequest("INVALID_REFERENCE", `${column} must be a positive integer`);
      }
      value = id;
    }
    out[column] = value;
  }
  return out;
}

/**
 * Shape an employee row for the API (money in minor units + formatted).
 * @param {object} row
 */
function shapeEmployee(row) {
  if (!row) return null;
  const currency = row.currency || "INR";
  const shaped = { ...row };

  for (const column of MONEY_COLUMNS) {
    const major = row[column] === null || row[column] === undefined ? 0 : Number(row[column]);
    const minor = money.toMinor(major, currency);
    shaped[`${column}_minor`] = minor;
    shaped[`${column}_formatted`] = money.format(minor, currency);
  }

  shaped.employment_type = row.employment_type || "full_time";
  shaped.status = row.status || "active";
  return shaped;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the employees of a tenant.
 * @param {number} tenantId
 * @param {object} filters { status, department_id, outlet_id, employment_type, search, page, perPage }
 */
async function listEmployees(tenantId, filters = {}) {
  const { query } = db();
  const page = Math.max(1, Number(filters.page) || 1);
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage) || 50));

  const where = ["e.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("e.status = ?");
    params.push(filters.status);
  }
  if (filters.employment_type) {
    where.push("e.employment_type = ?");
    params.push(filters.employment_type);
  }
  if (filters.department_id) {
    where.push("e.department_id = ?");
    params.push(filters.department_id);
  }
  if (filters.outlet_id) {
    where.push("e.outlet_id = ?");
    params.push(filters.outlet_id);
  }
  if (filters.search) {
    where.push("(e.full_name LIKE ? OR e.employee_code LIKE ? OR e.username LIKE ?)");
    const like = `%${filters.search}%`;
    params.push(like, like, like);
  }

  const rows = await query(
    `SELECT e.*, d.name AS department_name, p.name AS position_name, o.name AS outlet_name
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
       LEFT JOIN positions p ON p.id = e.position_id AND p.tenant_id = e.tenant_id
       LEFT JOIN outlets o ON o.id = e.outlet_id AND o.tenant_id = e.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY e.full_name ASC
      LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM employees e WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    rows: rows.map(shapeEmployee),
    pagination: {
      page,
      perPage,
      total: Number(countRows[0]?.total || 0),
      pages: Math.ceil(Number(countRows[0]?.total || 0) / perPage),
    },
  };
}

/**
 * One employee of a tenant.
 * @param {number} tenantId
 * @param {number} employeeId
 */
async function getEmployee(tenantId, employeeId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT e.*, d.name AS department_name, p.name AS position_name, o.name AS outlet_name
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
       LEFT JOIN positions p ON p.id = e.position_id AND p.tenant_id = e.tenant_id
       LEFT JOIN outlets o ON o.id = e.outlet_id AND o.tenant_id = e.tenant_id
      WHERE e.id = ? AND e.tenant_id = ?
      LIMIT 1`,
    [employeeId, tenantId]
  );
  if (!row) throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");
  return shapeEmployee(row);
}

/**
 * The employee record linked to a staff login.
 * @param {number} tenantId
 * @param {string} username
 */
async function getEmployeeByUsername(tenantId, username) {
  if (!username) return null;
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT e.* FROM employees e WHERE e.tenant_id = ? AND e.username = ? LIMIT 1`,
    [tenantId, username]
  );
  return row ? shapeEmployee(row) : null;
}

/**
 * The staff logins of a tenant that are still free to be linked to an employee.
 * @param {number} tenantId
 */
async function listLinkableLogins(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT u.username, u.name, u.role, u.designation, u.email, u.phone
       FROM users u
       LEFT JOIN employees e ON e.tenant_id = u.tenant_id AND e.username = u.username
      WHERE u.tenant_id = ? AND e.id IS NULL
      ORDER BY u.name ASC`,
    [tenantId]
  );
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Make sure the linked login really belongs to this tenant.
 * @param {number} tenantId
 * @param {string|null} username
 */
async function assertLoginExists(tenantId, username) {
  if (!username) return;
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT username FROM users WHERE username = ? AND tenant_id = ? LIMIT 1`,
    [username, tenantId]
  );
  if (!row) {
    throw AppError.badRequest(
      "INVALID_LOGIN_LINK",
      "The linked login does not exist in this tenant"
    );
  }
}

/**
 * Make sure the employee code is unique inside the tenant.
 * @param {number} tenantId
 * @param {string|null} employeeCode
 * @param {number|null} [exceptId]
 */
async function assertEmployeeCodeFree(tenantId, employeeCode, exceptId = null) {
  if (!employeeCode) return;
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id FROM employees WHERE tenant_id = ? AND employee_code = ? AND id <> ? LIMIT 1`,
    [tenantId, employeeCode, exceptId || 0]
  );
  if (row) {
    throw AppError.conflict("EMPLOYEE_CODE_TAKEN", "This employee code is already in use");
  }
}

/**
 * Create an employee.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createEmployee(tenantId, payload = {}) {
  const { withTransaction } = db();
  const fields = pickEmployeeFields(payload);

  if (!fields.full_name) {
    throw AppError.badRequest("FULL_NAME_REQUIRED", "The full name of the employee is required");
  }

  await assertLoginExists(tenantId, fields.username);
  await assertEmployeeCodeFree(tenantId, fields.employee_code);

  const employeeId = await withTransaction(async (conn) => {
    const columns = ["tenant_id", ...Object.keys(fields)];
    const values = [tenantId, ...Object.values(fields)];
    const placeholders = columns.map(() => "?").join(", ");
    const [insert] = await conn.query(
      `INSERT INTO employees (${columns.join(", ")}) VALUES (${placeholders})`,
      values
    );
    return insert.insertId;
  });

  const employee = await getEmployee(tenantId, employeeId);

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "employee",
      entity_id: employeeId,
      summary: `Employee ${employee.full_name} created`,
      after: { full_name: employee.full_name, employee_code: employee.employee_code },
    },
    { tenant_id: tenantId, username: payload.username }
  );

  events().emit("employee.created", { tenant_id: tenantId, employee_id: employeeId });
  return employee;
}

/**
 * Update an employee.
 * @param {number} tenantId
 * @param {number} employeeId
 * @param {object} payload
 */
async function updateEmployee(tenantId, employeeId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM employees WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [employeeId, tenantId]
  );
  if (!existing) throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");

  const fields = pickEmployeeFields(payload);
  if (!Object.keys(fields).length) return getEmployee(tenantId, employeeId);

  if (fields.username !== undefined) {
    await assertLoginExists(tenantId, fields.username);
  }
  if (fields.employee_code !== undefined) {
    await assertEmployeeCodeFree(tenantId, fields.employee_code, employeeId);
  }

  const setSql = Object.keys(fields)
    .map((column) => `${column} = ?`)
    .join(", ");
  const params = [...Object.values(fields), employeeId, tenantId];

  await db().query(`UPDATE employees SET ${setSql} WHERE id = ? AND tenant_id = ?`, params);

  const employee = await getEmployee(tenantId, employeeId);

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "employee",
      entity_id: employeeId,
      summary: `Employee ${employee.full_name} updated`,
      after: fields,
    },
    { tenant_id: tenantId, username: payload.username }
  );

  events().emit("employee.updated", { tenant_id: tenantId, employee_id: employeeId });
  return employee;
}

/**
 * Terminate an employee. The record is kept so the history (attendance,
 * payroll) stays intact.
 *
 * @param {number} tenantId
 * @param {number} employeeId
 * @param {object} payload { date_left, notes }
 */
async function terminateEmployee(tenantId, employeeId, payload = {}) {
  const { queryOne } = db();
  const existing = await queryOne(
    `SELECT * FROM employees WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [employeeId, tenantId]
  );
  if (!existing) throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");

  const dateLeft = payload.date_left || todayKey();
  await db().query(
    `UPDATE employees SET status = 'terminated', date_left = ?, notes = COALESCE(?, notes)
      WHERE id = ? AND tenant_id = ?`,
    [dateLeft, payload.notes || null, employeeId, tenantId]
  );

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "employee",
      entity_id: employeeId,
      summary: `Employee ${existing.full_name} terminated`,
      after: { status: "terminated", date_left: dateLeft },
    },
    { tenant_id: tenantId, username: payload.username }
  );

  events().emit("employee.terminated", { tenant_id: tenantId, employee_id: employeeId });
  return getEmployee(tenantId, employeeId);
}

/**
 * `YYYY-MM-DD` of today.
 * @returns {string}
 */
function todayKey() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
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
  EMPLOYMENT_TYPES,
  EMPLOYEE_STATUSES,
  WRITABLE_COLUMNS,
  // pure
  pickEmployeeFields,
  shapeEmployee,
  // db
  listEmployees,
  getEmployee,
  getEmployeeByUsername,
  listLinkableLogins,
  createEmployee,
  updateEmployee,
  terminateEmployee,
};

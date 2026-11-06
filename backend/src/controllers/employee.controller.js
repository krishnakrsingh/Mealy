/**
 * Employee master — HTTP layer.
 *
 * Also hosts the organisational master data (departments, positions, cost
 * centres) and the employee self service endpoint.
 */

const { AppError } = require("../utils/errors");
const employeeService = require("../services/employee.service");
const departmentService = require("../services/department.service");
const attendanceService = require("../services/attendance.service");
const scheduleService = require("../services/schedule.service");
const leaveService = require("../services/leave.service");
const payrollService = require("../services/payroll.service");

/**
 * Wrap a handler so unexpected failures become a clean 500.
 * @param {Function} fn
 */
function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[employees]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

/* -------------------------------------------------------------------------- */
/* Employees                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/employees
 */
const listEmployees = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await employeeService.listEmployees(tenantId, {
    status: req.query.status,
    employment_type: req.query.employment_type,
    department_id: req.query.department_id,
    outlet_id: req.query.outlet_id,
    search: req.query.search,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({ success: true, data: result.rows, pagination: result.pagination });
});

/**
 * GET /api/v1/employees/me
 * The self service view of the calling staff member.
 */
const getMyProfile = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const employee = await employeeService.getEmployeeByUsername(tenantId, req.user.username);
  if (!employee) {
    throw AppError.notFound(
      "EMPLOYEE_NOT_FOUND",
      "No employee record is linked to your login"
    );
  }

  const today = new Date();
  const from = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
  const to = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(
    new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
  ).padStart(2, "0")}`;

  const [attendance, roster, balances, payslips] = await Promise.all([
    attendanceService.listAttendance(tenantId, {
      employee_id: employee.id,
      from,
      to,
      perPage: 100,
    }),
    scheduleService.listRoster(tenantId, {
      employee_id: employee.id,
      from,
      to,
    }),
    leaveService.listLeaveBalances(tenantId, {
      employee_id: employee.id,
      year: today.getFullYear(),
    }),
    payrollService.listEmployeeSlips(tenantId, employee.id),
  ]);

  return res.status(200).json({
    success: true,
    data: {
      employee,
      attendance: attendance.rows,
      attendance_summary: await attendanceService.attendanceSummary(tenantId, {
        employee_id: employee.id,
        from,
        to,
      }),
      roster,
      leave_balances: balances,
      payslips,
    },
  });
});

/**
 * GET /api/v1/employees/logins
 */
const listLinkableLogins = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await employeeService.listLinkableLogins(tenantId);
  return res.status(200).json({ success: true, data: rows });
});

/**
 * GET /api/v1/employees/:id
 */
const getEmployee = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const employee = await employeeService.getEmployee(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: employee });
});

/**
 * POST /api/v1/employees
 */
const createEmployee = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const employee = await employeeService.createEmployee(tenantId, {
    ...req.body,
    username: req.body.username || null,
  });
  return res.status(201).json({ success: true, data: employee });
});

/**
 * PATCH /api/v1/employees/:id
 */
const updateEmployee = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const employee = await employeeService.updateEmployee(tenantId, req.params.id, {
    ...req.body,
    username: req.body.username === undefined ? undefined : req.body.username || null,
  });
  return res.status(200).json({ success: true, data: employee });
});

/**
 * POST /api/v1/employees/:id/terminate
 */
const terminateEmployee = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const employee = await employeeService.terminateEmployee(tenantId, req.params.id, {
    date_left: req.body.date_left,
    notes: req.body.notes,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: employee });
});

/* -------------------------------------------------------------------------- */
/* Departments                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/employees/departments
 */
const listDepartments = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await departmentService.listDepartments(tenantId, {
    includeInactive: req.query.includeInactive === "true",
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/employees/departments
 */
const createDepartment = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const department = await departmentService.createDepartment(tenantId, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: department });
});

/**
 * PATCH /api/v1/employees/departments/:id
 */
const updateDepartment = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const department = await departmentService.updateDepartment(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: department });
});

/**
 * DELETE /api/v1/employees/departments/:id
 */
const deleteDepartment = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await departmentService.deleteDepartment(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Positions                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/employees/positions
 */
const listPositions = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await departmentService.listPositions(tenantId, {
    includeInactive: req.query.includeInactive === "true",
    department_id: req.query.department_id,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/employees/positions
 */
const createPosition = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const position = await departmentService.createPosition(tenantId, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: position });
});

/**
 * PATCH /api/v1/employees/positions/:id
 */
const updatePosition = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const position = await departmentService.updatePosition(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: position });
});

/**
 * DELETE /api/v1/employees/positions/:id
 */
const deletePosition = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await departmentService.deletePosition(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Cost centres                                                                */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/employees/cost-centers
 */
const listCostCenters = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await departmentService.listCostCenters(tenantId, {
    includeInactive: req.query.includeInactive === "true",
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/employees/cost-centers
 */
const createCostCenter = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const costCenter = await departmentService.createCostCenter(tenantId, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: costCenter });
});

/**
 * PATCH /api/v1/employees/cost-centers/:id
 */
const updateCostCenter = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const costCenter = await departmentService.updateCostCenter(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: costCenter });
});

/**
 * DELETE /api/v1/employees/cost-centers/:id
 */
const deleteCostCenter = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await departmentService.deleteCostCenter(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

module.exports = {
  listEmployees,
  getMyProfile,
  listLinkableLogins,
  getEmployee,
  createEmployee,
  updateEmployee,
  terminateEmployee,
  listDepartments,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  listPositions,
  createPosition,
  updatePosition,
  deletePosition,
  listCostCenters,
  createCostCenter,
  updateCostCenter,
  deleteCostCenter,
};

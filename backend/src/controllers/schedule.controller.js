/**
 * Scheduling — HTTP layer.
 *
 * Shift templates, the weekly roster builder (with the conflict report) and
 * the public holidays.
 */

const { AppError } = require("../utils/errors");
const scheduleService = require("../services/schedule.service");
const holidayService = require("../services/holiday.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[schedule]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

/* -------------------------------------------------------------------------- */
/* Shift templates                                                             */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/schedule/templates
 */
const listTemplates = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await scheduleService.listShiftTemplates(tenantId);
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/schedule/templates
 */
const createTemplate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const template = await scheduleService.createShiftTemplate(tenantId, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: template });
});

/**
 * PATCH /api/v1/schedule/templates/:id
 */
const updateTemplate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const template = await scheduleService.updateShiftTemplate(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: template });
});

/**
 * DELETE /api/v1/schedule/templates/:id
 */
const deleteTemplate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await scheduleService.deleteShiftTemplate(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Roster                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/schedule/roster
 */
const listRoster = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await scheduleService.listRoster(tenantId, {
    from: req.query.from,
    to: req.query.to,
    outlet_id: req.query.outlet_id,
    employee_id: req.query.employee_id,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/schedule/roster/week
 * Bulk create a week of shifts. The conflicts are returned, never dropped.
 */
const createWeek = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await scheduleService.createWeekRoster(
    tenantId,
    {
      week_start: req.body.week_start,
      assignments: req.body.assignments || [],
      shifts: req.body.shifts || [],
      outlet_id: req.body.outlet_id || null,
      role: req.body.role || null,
      strict: req.body.strict === true,
    },
    { username: req.user.username, role: req.user.role }
  );

  if (req.body.strict && result.conflicts.length) {
    return res.status(409).json({
      success: false,
      code: "ROSTER_CONFLICTS",
      message: "The roster plan has conflicts",
      meta: { conflicts: result.conflicts },
    });
  }

  return res.status(201).json({ success: true, data: result });
});

/**
 * POST /api/v1/schedule/roster/copy-week
 */
const copyWeek = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await scheduleService.copyWeekRoster(
    tenantId,
    {
      source_week: req.body.source_week,
      target_week: req.body.target_week,
      employee_ids: req.body.employee_ids || [],
      outlet_id: req.body.outlet_id,
      role: req.body.role || null,
      strict: req.body.strict === true,
    },
    { username: req.user.username, role: req.user.role }
  );

  if (req.body.strict && result.conflicts.length) {
    return res.status(409).json({
      success: false,
      code: "ROSTER_CONFLICTS",
      message: "The roster plan has conflicts",
      meta: { conflicts: result.conflicts },
    });
  }

  return res.status(201).json({ success: true, data: result });
});

/**
 * PATCH /api/v1/schedule/roster/shifts/:id
 */
const updateShift = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const shift = await scheduleService.updateShift(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: shift });
});

/**
 * DELETE /api/v1/schedule/roster/shifts/:id
 */
const deleteShift = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await scheduleService.deleteShift(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Public holidays                                                             */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/schedule/holidays
 */
const listHolidays = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await holidayService.listHolidays(tenantId, {
    from: req.query.from,
    to: req.query.to,
    outlet_id: req.query.outlet_id,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/schedule/holidays
 */
const createHoliday = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const holiday = await holidayService.createHoliday(tenantId, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: holiday });
});

/**
 * PATCH /api/v1/schedule/holidays/:id
 */
const updateHoliday = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const holiday = await holidayService.updateHoliday(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: holiday });
});

/**
 * DELETE /api/v1/schedule/holidays/:id
 */
const deleteHoliday = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await holidayService.deleteHoliday(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

module.exports = {
  listTemplates,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  listRoster,
  createWeek,
  copyWeek,
  updateShift,
  deleteShift,
  listHolidays,
  createHoliday,
  updateHoliday,
  deleteHoliday,
};

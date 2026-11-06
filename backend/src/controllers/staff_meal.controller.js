/**
 * Staff meals controller (feature 4.25).
 */

const service = require("../services/staff_meal.service");
const { AppError } = require("../utils/errors");

function wrap(fn) {
  return async (req, res) => {
    try {
      return await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error(error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

exports.list = wrap(async (req, res) => {
  const rows = await service.listStaffMealsDB(req.user.tenant_id, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.get = wrap(async (req, res) => {
  const row = await service.getStaffMealDB(req.user.tenant_id, req.params.id);
  return res.status(200).json({ success: true, data: row });
});

exports.create = wrap(async (req, res) => {
  const row = await service.createStaffMealDB(req.user.tenant_id, req.body || {}, req.user.username);
  return res.status(201).json({ success: true, data: row });
});

exports.approve = wrap(async (req, res) => {
  const row = await service.approveStaffMealDB(
    req.user.tenant_id,
    req.params.id,
    req.body || {},
    req.user.username
  );
  return res.status(200).json({ success: true, data: row });
});

exports.reject = wrap(async (req, res) => {
  const row = await service.rejectStaffMealDB(
    req.user.tenant_id,
    req.params.id,
    req.body || {},
    req.user.username
  );
  return res.status(200).json({ success: true, data: row });
});

exports.deductions = wrap(async (req, res) => {
  const row = await service.staffMealDeductionsDB(
    req.user.tenant_id,
    req.query.employee_id,
    req.query.from,
    req.query.to
  );
  return res.status(200).json({ success: true, data: row });
});

const closingCycle = require("../services/closing_cycle.service");
const carryForward = require("../services/carry_forward.service");
const { AppError } = require("../utils/errors");

/**
 * Wrap: let AppError bubble, wrap everything else.
 */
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

exports.getConfig = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : null;
  const config = await closingCycle.getConfigDB(tenantId, outletId);
  const data = {
    config: config || null,
    today: await closingCycle.getTodayCycleDB(tenantId, outletId),
  };
  return res.status(200).json({ success: true, data });
});

exports.saveConfig = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const config = await closingCycle.saveConfigDB(tenantId, req.body || {}, username);
  return res.status(200).json({ success: true, data: config });
});

exports.preview = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : null;
  const openChecks = await closingCycle.previewOpenChecksDB(tenantId, outletId);
  const cycle = await closingCycle.getTodayCycleDB(tenantId, outletId);
  const config = await closingCycle.getConfigDB(tenantId, outletId);
  const verdict = closingCycle.evaluateOrderingAllowed({
    config,
    cycle,
    at: new Date(),
    bypass: false,
  });
  return res.status(200).json({
    success: true,
    data: { open_checks: openChecks, cycle, config, ordering: verdict },
  });
});

exports.startClosing = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const cycle = await closingCycle.startClosingDB(tenantId, {
    outlet_id: req.body?.outlet_id ? Number(req.body.outlet_id) : null,
    username,
  });
  return res.status(200).json({ success: true, data: cycle });
});

exports.completeClose = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const result = await closingCycle.completeCloseDB(tenantId, {
    outlet_id: req.body?.outlet_id ? Number(req.body.outlet_id) : null,
    username,
    dry_run: req.body?.dry_run === true,
  });
  return res.status(200).json({ success: true, data: result });
});

exports.getOpeningBalance = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : null;
  const { business_date } = req.query;
  const balance = await carryForward.getOpeningBalanceDB(
    tenantId,
    outletId,
    business_date || new Date().toISOString().slice(0, 10)
  );
  return res.status(200).json({ success: true, data: balance || null });
});

exports.runAutoClockOut = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await closingCycle.autoClockOutIdleStaffDB(tenantId, {
    thresholdMinutes: req.body?.threshold_minutes ?? null,
    dryRun: req.body?.dry_run === true,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * Bar: counts, kegs, liquor register — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const barService = require("../services/bar.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[bar]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/* counts */

exports.listCounts = handle(async (req, res) => {
  const data = await barService.listBarCountsDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getCount = handle(async (req, res) => {
  const data = await barService.getBarCountDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.createCount = handle(async (req, res) => {
  const data = await barService.createBarCountDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(201).json({ success: true, data });
});

exports.submitCount = handle(async (req, res) => {
  const data = await barService.submitBarCountDB(req.user.tenant_id, Number(req.params.id), {
    ...req.body,
    counted_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

exports.approveCount = handle(async (req, res) => {
  const data = await barService.approveBarCountDB(req.user.tenant_id, Number(req.params.id), {
    ...req.body,
    approved_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

exports.nightAudit = handle(async (req, res) => {
  const data = await barService.runNightAuditDB(req.user.tenant_id, {
    ...req.body,
    approved_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

/* kegs */

exports.kegBoard = handle(async (req, res) => {
  const data = await barService.getKegBoardDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.listKegChanges = handle(async (req, res) => {
  const data = await barService.listKegChangesDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.recordKegChange = handle(async (req, res) => {
  const data = await barService.recordKegChangeDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(201).json({ success: true, data });
});

/* liquor register */

exports.liquorRegister = handle(async (req, res) => {
  const result = await barService.listLiquorRegisterDB(req.user.tenant_id, req.query);
  if (req.query.format === "csv" && result.csv) {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="liquor-register.csv"');
    return res.status(200).send(result.csv);
  }
  return res.status(200).json({ success: true, data: result.data, summary: result.summary });
});

exports.recordLiquorMovement = handle(async (req, res) => {
  const data = await barService.recordLiquorMovementDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(201).json({ success: true, data });
});

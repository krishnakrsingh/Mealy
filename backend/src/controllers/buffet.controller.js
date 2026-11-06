/**
 * Buffet menus & sessions — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const buffetService = require("../services/buffet.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[buffet]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/* menus */

exports.listMenus = handle(async (req, res) => {
  const data = await buffetService.listBuffetMenusDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getMenu = handle(async (req, res) => {
  const data = await buffetService.getBuffetMenuDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.createMenu = handle(async (req, res) => {
  const data = await buffetService.createBuffetMenuDB(req.user.tenant_id, req.body);
  return res.status(201).json({ success: true, data });
});

exports.updateMenu = handle(async (req, res) => {
  const data = await buffetService.updateBuffetMenuDB(req.user.tenant_id, Number(req.params.id), req.body);
  return res.status(200).json({ success: true, data });
});

/* sessions */

exports.listSessions = handle(async (req, res) => {
  const data = await buffetService.listBuffetSessionsDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getSession = handle(async (req, res) => {
  const data = await buffetService.getBuffetSessionDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.openSession = handle(async (req, res) => {
  const data = await buffetService.openBuffetSessionDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(201).json({ success: true, data });
});

exports.recordCovers = handle(async (req, res) => {
  const data = await buffetService.recordBuffetCoversDB(req.user.tenant_id, Number(req.params.id), req.body);
  return res.status(200).json({ success: true, data });
});

exports.closeSession = handle(async (req, res) => {
  const data = await buffetService.closeBuffetSessionDB(req.user.tenant_id, Number(req.params.id), {
    ...req.body,
    closed_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

exports.sessionReport = handle(async (req, res) => {
  const data = await buffetService.getBuffetSessionReportDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

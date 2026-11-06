/**
 * Serial numbers — HTTP layer. The tenant always comes from req.user.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const serialService = require("../services/serial.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[serials]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

exports.listSerials = handle(async (req, res) => {
  const result = await serialService.listSerialsDB(req.user.tenant_id, {
    inventory_item_id: req.query.inventory_item_id,
    status: req.query.status,
    serial: req.query.serial,
    warranty_expiring_in_days: req.query.warranty_expiring_in_days,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({ success: true, ...result });
});

exports.getSerialHistory = handle(async (req, res) => {
  const data = await serialService.getSerialHistoryDB(req.user.tenant_id, {
    serial_id: req.params.id,
    inventory_item_id: req.query.inventory_item_id,
    serial: req.query.serial,
  });
  return res.status(200).json({ success: true, data });
});

exports.recordAtReceipt = handle(async (req, res) => {
  const data = await serialService.recordSerialsAtReceiptDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(201).json({ success: true, data });
});

exports.reserve = handle(async (req, res) => {
  const data = await serialService.reserveSerialsDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

exports.consume = handle(async (req, res) => {
  const data = await serialService.consumeSerialsDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

exports.release = handle(async (req, res) => {
  const data = await serialService.releaseSerialsDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

exports.markStatus = handle(async (req, res) => {
  const data = await serialService.markSerialStatusDB(req.user.tenant_id, {
    ...req.body,
    created_by: req.user?.username || null,
  });
  return res.status(200).json({ success: true, data });
});

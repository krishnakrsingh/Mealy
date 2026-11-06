/**
 * QR sheet controller (printable A4 sheets, PNG per table, display tokens).
 */

const qrSheetService = require("../services/qr_sheet.service");
const { AppError } = require("../utils/errors");

const fail = (error) => {
  if (error && error.status) throw error;
  console.error(error);
  throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
};

/**
 * The public base URL of the deployment (menu links).
 * @param {import('express').Request} req
 */
function baseUrlFrom(req) {
  return (
    process.env.PUBLIC_BASE_URL ||
    process.env.APP_BASE_URL ||
    `${req.protocol}://${req.get("host")}`
  );
}

/** GET /api/v1/qr-sheet/outlets/:outletId — the per-table A4 sheet */
exports.outletSheet = async (req, res) => {
  try {
    const sheet = await qrSheetService.buildOutletSheet(req.user.tenant_id, Number(req.params.outletId), {
      baseUrl: baseUrlFrom(req),
      renderQr: req.query.format === "html" ? undefined : undefined,
    });
    if (req.query.format === "html") {
      return res.status(200).type("html").send(sheet.html);
    }
    return res.status(200).json({ success: true, ...sheet });
  } catch (error) {
    return fail(error);
  }
};

/** GET /api/v1/qr-sheet/outlets/:outletId/counter — the walk-in sheet */
exports.counterSheet = async (req, res) => {
  try {
    const sheet = await qrSheetService.buildCounterSheet(req.user.tenant_id, Number(req.params.outletId), {
      baseUrl: baseUrlFrom(req),
    });
    if (req.query.format === "html") {
      return res.status(200).type("html").send(sheet.html);
    }
    return res.status(200).json({ success: true, ...sheet });
  } catch (error) {
    return fail(error);
  }
};

/** GET /api/v1/qr-sheet/outlets/:outletId/tables/:tableId/png — one sticker */
exports.tablePng = async (req, res) => {
  try {
    const png = await qrSheetService.buildTablePng(
      req.user.tenant_id,
      Number(req.params.outletId),
      Number(req.params.tableId),
      { baseUrl: baseUrlFrom(req) }
    );
    return res.status(200).json({ success: true, ...png });
  } catch (error) {
    return fail(error);
  }
};

/** GET /api/v1/qr-sheet/outlets/:outletId/tables — the tables of the sheet */
exports.listTables = async (req, res) => {
  try {
    const outlet = await qrSheetService.getOutlet(req.user.tenant_id, Number(req.params.outletId));
    const tables = await qrSheetService.listOutletTables(req.user.tenant_id, outlet.id);
    return res.status(200).json({ success: true, data: tables });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/qr-sheet/outlets/:outletId/display-token — rotate the board key */
exports.rotateDisplayToken = async (req, res) => {
  try {
    const result = await qrSheetService.rotateDisplayToken(req.user.tenant_id, Number(req.params.outletId));
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return fail(error);
  }
};

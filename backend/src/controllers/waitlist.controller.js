/**
 * Waitlist controller.
 */

const waitlistService = require("../services/waitlist.service");
const qrmenuService = require("../services/qrmenu.service");
const { AppError } = require("../utils/errors");

/**
 * Resolve the tenant of a guest facing request.
 * @param {import('express').Request} req
 * @returns {Promise<number>}
 */
async function resolveGuestTenant(req) {
  if (req.user?.tenant_id) return req.user.tenant_id;

  const qrcode = req.query.qrcode || req.body?.qrcode;
  const outletCode = req.query.outlet_code || req.body?.outlet_code;

  if (qrcode) {
    const context = await qrmenuService.resolveQrContext(qrcode);
    return context.tenantId;
  }

  if (outletCode) {
    const { queryOne } = require("../db/pool");
    const row = await queryOne(
      "SELECT tenant_id FROM outlets WHERE code = ? AND is_active = 1 LIMIT 1",
      [String(outletCode)]
    );
    if (!row) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
    return Number(row.tenant_id);
  }

  throw AppError.badRequest("QRCODE_REQUIRED", "A QR code or outlet code is required");
}

/**
 * GET /api/v1/waitlist
 */
exports.listWaitlist = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entries = await waitlistService.listWaitlist(tenantId, {
      status: req.query.status,
      outlet_id: req.query.outletId ? Number(req.query.outletId) : null,
    });
    return res.status(200).json({ success: true, data: entries });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/waitlist
 */
exports.joinWaitlist = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entry = await waitlistService.joinWaitlist(tenantId, {
      ...req.body,
      source: req.body.source || "staff",
    });
    return res.status(201).json({ success: true, data: entry });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/waitlist/public
 *
 * A guest joins the waitlist from the public page.
 */
exports.joinPublicWaitlist = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    const entry = await waitlistService.joinWaitlist(tenantId, {
      ...req.body,
      source: "public",
    });
    return res.status(201).json({ success: true, data: entry });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/waitlist/:id
 */
exports.getEntry = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entry = await waitlistService.getEntry(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: entry });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/waitlist/:id/notify
 */
exports.notifyEntry = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entry = await waitlistService.notifyEntry(tenantId, Number(req.params.id), {
      actor: req.user.username,
      quoted_wait_minutes: req.body.quoted_wait_minutes,
    });
    return res.status(200).json({ success: true, data: entry });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/waitlist/:id/seat
 */
exports.seatEntry = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entry = await waitlistService.seatEntry(tenantId, Number(req.params.id), {
      actor: req.user.username,
      table_id: req.body.table_id,
    });
    return res.status(200).json({ success: true, data: entry });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/waitlist/:id/cancel
 */
exports.cancelEntry = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entry = await waitlistService.cancelEntry(tenantId, Number(req.params.id), {
      actor: req.user.username,
      reason: req.body.reason,
    });
    return res.status(200).json({ success: true, data: entry });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/waitlist/:id/convert
 */
exports.convertToReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await waitlistService.convertToReservation(
      tenantId,
      Number(req.params.id),
      {
        booking_date: req.body.booking_date,
        booking_time: req.body.booking_time,
        table_id: req.body.table_id,
        duration_minutes: req.body.duration_minutes,
        actor: req.user.username,
      }
    );
    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

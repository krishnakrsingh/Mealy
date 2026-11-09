/**
 * Reservations v2 controller (staff + guest facing).
 */

const reservationService = require("../services/reservation_v2.service");
const slotService = require("../services/reservation_slot.service");
const qrmenuService = require("../services/qrmenu.service");
const { AppError } = require("../utils/errors");

/**
 * Resolve the tenant of a guest facing request.
 *
 * The guest carries the QR code of the store (or the outlet code).
 *
 * @param {import('express').Request} req
 * @returns {Promise<number>}
 */
async function resolveGuestTenant(req) {
  if (req.user?.tenant_id) return req.user.tenant_id;

  const qrcode = req.query.qrcode || req.body?.qrcode || req.params?.qrcode;
  const outletCode = req.query.outlet_code || req.query.outletCode;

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
 * GET /api/v1/reservations/v2
 */
exports.listReservations = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await reservationService.listReservations(tenantId, {
      from: req.query.from,
      to: req.query.to,
      status: req.query.status,
      table_id: req.query.tableId,
      floor_id: req.query.floorId,
      page: req.query.page,
      perPage: req.query.perPage,
    });
    return res.status(200).json({
      success: true,
      data: result.reservations,
      pagination: result.pagination,
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/reservations/v2/calendar
 */
exports.getCalendar = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const calendar = await reservationService.getCalendar(tenantId, {
      from: req.query.from,
      to: req.query.to,
      outlet_id: req.query.outletId ? Number(req.query.outletId) : null,
    });
    return res.status(200).json({ success: true, data: calendar });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/reservations/v2/search
 */
exports.searchReservations = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const results = await reservationService.searchReservations(tenantId, req.query.q);
    return res.status(200).json({ success: true, data: results });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/reservations/v2/:id
 */
exports.getReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.getReservation(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2
 */
exports.createReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.createReservation(
      tenantId,
      req.body,
      { actor: req.user.username, source: req.body.source || "staff" }
    );
    return res.status(201).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/reservations/v2/:id
 */
exports.updateReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.updateReservation(
      tenantId,
      Number(req.params.id),
      req.body,
      { actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/:id/confirm
 */
exports.confirmReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.confirmReservation(
      tenantId,
      Number(req.params.id),
      { actor: req.user.username, table_id: req.body.table_id }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/:id/seat
 */
exports.seatReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.seatReservation(
      tenantId,
      Number(req.params.id),
      { actor: req.user.username, table_id: req.body.table_id }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/:id/complete
 */
exports.completeReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.completeReservation(
      tenantId,
      Number(req.params.id),
      { actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/:id/cancel
 */
exports.cancelReservation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.cancelReservation(
      tenantId,
      Number(req.params.id),
      { actor: req.user.username, reason: req.body.reason }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/:id/no-show
 */
exports.markNoShow = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.markNoShow(
      tenantId,
      Number(req.params.id),
      { actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/:id/table
 */
exports.assignTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const reservation = await reservationService.updateReservation(
      tenantId,
      Number(req.params.id),
      { table_id: req.body.table_id ?? null },
      { actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/:id/reminder
 */
exports.sendReminder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const window = req.body.window || "24h";
    const result = await reservationService.sendReminder(
      tenantId,
      Number(req.params.id),
      window
    );
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Slots                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/reservations/v2/slots
 */
exports.listSlots = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const slots = await slotService.listSlots(tenantId, {
      outlet_id: req.query.outletId ? Number(req.query.outletId) : null,
      from: req.query.from,
      to: req.query.to,
    });
    return res.status(200).json({ success: true, data: slots });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/slots
 */
exports.ensureSlots = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const slots = await slotService.ensureSlots(tenantId, req.body);
    return res.status(200).json({ success: true, data: slots });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/reservations/v2/overbooking-report
 */
exports.overbookingReport = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const report = await slotService.overbookingReport(tenantId, {
      from: req.query.from,
      to: req.query.to,
      outlet_id: req.query.outletId ? Number(req.query.outletId) : null,
    });
    return res.status(200).json({ success: true, data: report });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/reservations/v2/next-available
 */
exports.nextAvailable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const slot = await slotService.findNextAvailable(tenantId, {
      party_size: Number(req.query.partySize || req.query.party_size || 2),
      outlet_id: req.query.outletId ? Number(req.query.outletId) : null,
      from: req.query.from,
      to: req.query.to,
      date: req.query.date,
      time: req.query.time,
    });
    return res.status(200).json({ success: true, data: slot });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Guest facing                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/reservations/v2/public/slots
 *
 * The slots a guest may book, for the public booking page.
 */
exports.listPublicSlots = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    const slots = await slotService.listSlots(tenantId, {
      outlet_id: req.query.outletId ? Number(req.query.outletId) : null,
      from: req.query.from || req.query.date,
      to: req.query.to || req.query.date,
    });
    return res.status(200).json({ success: true, data: slots });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/reservations/v2/public/:token
 */
exports.getPublicReservation = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    const reservation = await reservationService.getReservationByToken(
      tenantId,
      req.params.token
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/public/:token/cancel
 */
exports.cancelPublicReservation = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    const reservation = await reservationService.cancelReservationByToken(
      tenantId,
      req.params.token,
      { reason: req.body.reason }
    );
    return res.status(200).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/reservations/v2/public/bookings
 *
 * A guest books a table. The booking is a `pending` reservation that the
 * restaurant confirms.
 */
exports.createPublicReservation = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    // SECURITY: explicit allowlist for guest input. The previous
    // `...req.body` spread let a guest inject deposit / prepaid /
    // table / outlet / duration (and other privileged fields) that
    // only staff may set. Only guest-safe fields are forwarded.
    const b = req.body || {};
    const pick = (...keys) => {
      for (const k of keys) {
        if (b[k] !== undefined) return b[k];
      }
      return undefined;
    };
    const guestNotes = pick("notes", "client_notes");
    const reservation = await reservationService.createReservation(
      tenantId,
      {
        guest_name: pick("guest_name", "guestName"),
        phone: pick("phone"),
        guest_email: pick("email", "guest_email"),
        people_count: pick("people_count", "peopleCount"),
        booking_date: pick("date", "booking_date"),
        booking_time: pick("time", "booking_time"),
        occasion: pick("occasion"),
        notes: guestNotes ?? null,
        client_notes: guestNotes ?? null,
        source: "public",
        owner_notes: null,
      },
      { source: "public" }
    );
    return res.status(201).json({ success: true, data: reservation });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

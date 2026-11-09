const { AppError, asyncHandler } = require("../utils/errors");
const kotService = require("../services/kot.service");
const audit = require("../services/audit.service");

/**
 * The idempotency key of a fire request: the `Idempotency-Key` header wins,
 * the `client_request_id` / `idempotency_key` body field is the fallback
 * (same convention as POS checkout).
 * @param {import('express').Request} req
 */
function readIdempotencyKey(req) {
  const header = req.get ? req.get("Idempotency-Key") : null;
  if (header) return String(header).trim().slice(0, 191);
  const body = req.body?.client_request_id ?? req.body?.idempotency_key ?? "";
  return String(body || "").trim().slice(0, 191);
}

/**
 * POST /api/v1/kot/fire
 * Fire an order to the kitchen: split by station, create the KOT tickets.
 * Idempotent: a double-fire (same order + same key/header relayed by a
 * retry) replays the existing tickets with `replayed: true` instead of
 * minting a second set of batches and print jobs. See fireOrderToKitchen.
 */
const fireOrder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const orderId = Number(req.body.order_id);
    const clientRequestId = readIdempotencyKey(req) || null;
    const result = await kotService.fireOrderToKitchen(tenantId, orderId, {
      priority: req.body.priority,
      stationIds: req.body.station_ids,
      notes: req.body.notes,
      createdBy: req.user.username,
      print: req.body.print !== false,
      clientRequestId,
      idempotencyKey: clientRequestId,
    });
    if (!result.replayed) {
      await audit.record(
        {
          action: audit.ACTIONS.CREATE,
          entity: "kot_batch",
          entity_id: orderId,
          summary: `Order fired to the kitchen (${result.batches.length} ticket(s))`,
          meta: {
            tickets: result.batches.map((batch) => batch.kot_number),
            client_request_id: clientRequestId,
          },
        },
        audit.contextFromRequest(req)
      );
    }
    return res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kot
 * The KDS board: tickets grouped by station.
 */
const listBatches = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const filters = {
      stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
      status: req.query.status ? String(req.query.status).split(",") : undefined,
      from: req.query.from,
      to: req.query.to,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      includeClosed: req.query.include_closed === "true",
    };
    const batches = await kotService.listBatches(tenantId, filters);
    return res.status(200).json({ success: true, data: batches });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kot/:id
 */
const getBatch = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const batch = await kotService.getBatch(tenantId, req.params.id);
    return res.status(200).json({ success: true, data: batch });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PATCH /api/v1/kot/:id/status
 * Move a ticket through its lifecycle.
 */
const updateStatus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const batch = await kotService.updateBatchStatus(tenantId, req.params.id, req.body.status, {
      reason: req.body.reason,
      actor: req.user.username,
    });
    return res.status(200).json({ success: true, data: batch });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/kot/stations/:stationId/complete-all
 * Bulk action: mark every open ticket of the station as ready.
 */
const completeAllOpen = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kotService.completeAllOpen(tenantId, req.params.stationId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/kot/stations/:stationId/serve-all
 * Bulk action: mark every ready ticket of the station as served.
 */
const markAllServed = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kotService.markAllServed(tenantId, req.params.stationId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/kot/:id/recall
 * Recall a completed ticket.
 */
const recallBatch = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const batch = await kotService.recallBatch(tenantId, req.params.id, {
      reason: req.body.reason,
      actor: req.user.username,
    });
    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "kot_batch",
        entity_id: batch.id,
        summary: `KOT recalled: ${batch.kot_number}`,
        meta: { reason: req.body.reason || null },
      },
      audit.contextFromRequest(req)
    );
    return res.status(200).json({ success: true, data: batch });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kot/analytics
 * Prep time analytics (average prep time per station).
 */
const getAnalytics = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kotService.getAnalytics(tenantId, {
      stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
      from: req.query.from,
      to: req.query.to,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kot/tally
 * "All dishes" tally.
 */
const getTally = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kotService.getDishTally(tenantId, {
      stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
      from: req.query.from,
      to: req.query.to,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kot/settings
 * KDS display settings.
 */
const getSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const stationId = req.query.station_id ? Number(req.query.station_id) : null;
    const data = await kotService.getDisplaySettings(tenantId, stationId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/kot/settings
 */
const updateSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const stationId = req.body.station_id ? Number(req.body.station_id) : null;
    const data = await kotService.updateDisplaySettings(tenantId, stationId, req.body);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

module.exports = {
  readIdempotencyKey,
  fireOrder: asyncHandler(fireOrder),
  listBatches: asyncHandler(listBatches),
  getBatch: asyncHandler(getBatch),
  updateStatus: asyncHandler(updateStatus),
  completeAllOpen: asyncHandler(completeAllOpen),
  markAllServed: asyncHandler(markAllServed),
  recallBatch: asyncHandler(recallBatch),
  getAnalytics: asyncHandler(getAnalytics),
  getTally: asyncHandler(getTally),
  getSettings: asyncHandler(getSettings),
  updateSettings: asyncHandler(updateSettings),
};

/**
 * Delivery controller (zones, delivery orders, guest facing status page).
 */

const deliveryService = require("../services/delivery.service");
const qrmenuService = require("../services/qrmenu.service");
const { AppError } = require("../utils/errors");

/**
 * Pick only the fields a route's `validate()` shape allows. Spreading
 * `...req.body` let callers override privileged columns (status, courier,
 * operator-supply/GST, external references) that the validator never saw —
 * the validator only checks listed fields, it does not strip unknown ones.
 */
function pickDeliveryOrderInput(source, allowed) {
  const out = {};
  for (const key of allowed) {
    if (source && source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

/** Staff `POST /orders` shape (delivery.routes.js). */
const STAFF_DELIVERY_ORDER_FIELDS = [
  "customer_name",
  "customer_phone",
  "latitude",
  "longitude",
  "delivery_zone_id",
  "order_amount",
  "order_amount_minor",
  "outlet_id",
  "channel",
  "address_line1",
  "address_line2",
  "city",
  "pincode",
  "notes",
  "items",
];

/** Guest `POST /public/orders` shape (delivery.routes.js). */
const GUEST_DELIVERY_ORDER_FIELDS = [
  "customer_name",
  "customer_phone",
  "latitude",
  "longitude",
  "order_amount",
  "order_amount_minor",
  "address_line1",
  "address_line2",
  "city",
  "pincode",
  "notes",
];

/**
 * Resolve the tenant of a guest facing request.
 *
 * The guest carries the QR code of the store (or the outlet code).
 *
 * @param {import('express').Request} req
 * @returns {Promise<number>}
 */
async function resolveGuestTenant(req) {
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

/* -------------------------------------------------------------------------- */
/* Zones                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/delivery/zones
 */
exports.listZones = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const zones = await deliveryService.listZones(tenantId, {
      includeInactive: req.query.includeInactive === "true",
      outlet_id: req.query.outletId ? Number(req.query.outletId) : null,
    });
    return res.status(200).json({ success: true, data: zones });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/delivery/zones/:id
 */
exports.getZone = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const zone = await deliveryService.getZone(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: zone });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/zones
 */
exports.createZone = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const zone = await deliveryService.createZone(tenantId, req.body);
    return res.status(201).json({ success: true, data: zone });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/delivery/zones/:id
 */
exports.updateZone = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const zone = await deliveryService.updateZone(
      tenantId,
      Number(req.params.id),
      req.body
    );
    return res.status(200).json({ success: true, data: zone });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/delivery/zones/:id
 */
exports.deleteZone = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await deliveryService.deleteZone(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/check-availability
 */
exports.checkAvailability = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await deliveryService.checkDeliveryAvailability(tenantId, {
      latitude: req.body.latitude,
      longitude: req.body.longitude,
      order_amount: req.body.order_amount,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Delivery orders                                                              */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/delivery/orders
 */
exports.listOrders = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await deliveryService.listDeliveryOrders(tenantId, {
      status: req.query.status,
      channel: req.query.channel,
      courier_id: req.query.courierId,
      from: req.query.from,
      to: req.query.to,
      page: req.query.page,
      perPage: req.query.perPage,
    });
    return res.status(200).json({
      success: true,
      data: result.orders,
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
 * GET /api/v1/delivery/orders/:id
 */
exports.getOrder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const order = await deliveryService.getDeliveryOrder(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/orders
 */
exports.createOrder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const order = await deliveryService.createDeliveryOrder(tenantId, {
      ...pickDeliveryOrderInput(req.body, STAFF_DELIVERY_ORDER_FIELDS),
      actor: req.user.username,
    });
    return res.status(201).json({ success: true, data: order });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PATCH /api/v1/delivery/orders/:id/status
 */
exports.updateStatus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const order = await deliveryService.updateDeliveryStatus(
      tenantId,
      Number(req.params.id),
      req.body.status,
      {
        actor: req.user.username,
        note: req.body.note,
        latitude: req.body.latitude,
        longitude: req.body.longitude,
        failure_reason: req.body.failure_reason,
      }
    );
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/orders/:id/courier
 */
exports.assignCourier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const order = await deliveryService.assignCourier(
      tenantId,
      Number(req.params.id),
      Number(req.body.courier_id),
      { actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/delivery/orders/:id/tracking
 */
exports.listTracking = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const events = await deliveryService.listTrackingEvents(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: events });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/orders/:id/tracking
 */
exports.addTracking = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await deliveryService.addTrackingEvent(
      tenantId,
      Number(req.params.id),
      {
        status: req.body.status || "on_the_way",
        note: req.body.note,
        latitude: req.body.latitude,
        longitude: req.body.longitude,
        actor: req.user.username,
      }
    );
    return res.status(201).json({ success: true, data: { id } });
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
 * GET /api/v1/delivery/public/:token
 */
exports.getPublicOrder = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    const order = await deliveryService.getDeliveryOrderByToken(
      tenantId,
      req.params.token
    );
    const events = await deliveryService.listTrackingEvents(tenantId, order.id);

    return res.status(200).json({
      success: true,
      data: {
        id: order.id,
        status: order.status,
        customer_name: order.customer_name,
        address_line1: order.address_line1,
        city: order.city,
        eta_minutes: order.eta_minutes,
        delivery_fee: order.delivery_fee,
        delivered_at: order.delivered_at,
        tracking: events.map((event) => ({
          status: event.status,
          note: event.note,
          created_at: event.created_at,
        })),
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/public/orders
 */
exports.createPublicOrder = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    /* the channel is forced: a guest may not re-label their order to an
       aggregator/first-party channel, nor spoof outlet, courier, operator
       or external-reference fields */
    const order = await deliveryService.createDeliveryOrder(tenantId, {
      ...pickDeliveryOrderInput(req.body, GUEST_DELIVERY_ORDER_FIELDS),
      channel: "website",
      actor: "guest",
    });
    return res.status(201).json({
      success: true,
      data: { ...order, public_token: order.public_token },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

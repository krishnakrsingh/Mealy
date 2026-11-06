/**
 * Guest controller (public guest actions + authenticated table management).
 *
 * The guest identity is the opaque `session_token`; every read and write is
 * scoped to the tenant that owns the QR code the session was opened from.
 */

const { AppError } = require("../utils/errors");
const qrmenuService = require("../services/qrmenu.service");
const guestSessionService = require("../services/guest_session.service");
const guestOrderService = require("../services/guest_order.service");
const tableQrService = require("../services/table_qr.service");
const pricingService = require("../services/pricing.service");

/**
 * @param {import('express').Request} req
 */
function readSessionToken(req) {
  const fromHeader = req.get("x-guest-session") || req.get("X-Guest-Session");
  if (fromHeader) return String(fromHeader).trim();
  const fromBody = req.body?.session_token || req.body?.sessionToken;
  if (fromBody) return String(fromBody).trim();
  const fromQuery = req.query?.session_token;
  if (fromQuery) return String(fromQuery).trim();
  return null;
}

/**
 * @param {import('express').Request} req
 */
function readIdempotencyKey(req) {
  const header = req.get("Idempotency-Key") || req.get("idempotency-key");
  if (header) return String(header).trim();
  const body = req.body?.client_request_id || req.body?.clientRequestId;
  if (body) return String(body).trim();
  return null;
}

/**
 * Resolve the tenant of a request that carries a QR code.
 * The QR code may arrive as a path param, a query param or a body field.
 * @param {import('express').Request} req
 */
async function resolveTenantFromRequest(req, qrcodeOverride = null) {
  const qrcode = qrcodeOverride || req.params?.qrcode || req.query?.qrcode || req.body?.qrcode;
  if (!qrcode) {
    throw AppError.badRequest("QRCODE_REQUIRED", "A QR code is required");
  }
  const { tenantId, table } = await qrmenuService.resolveQrContext(qrcode);
  return { tenantId, table, qrcode };
}

/* -------------------------------------------------------------------------- */
/* Sessions + cart                                                             */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/guest/sessions
 */
exports.createSession = async (req, res) => {
  try {
    const { tenantId, table, qrcode } = await resolveTenantFromRequest(req);
    const session = await guestSessionService.createOrResumeSession(tenantId, {
      sessionToken: readSessionToken(req),
      qrCode: qrcode,
      tableId: req.body?.table_id ?? table?.id ?? null,
      createIfExpired: true,
      guestName: req.body?.guest_name ?? null,
      guestPhone: req.body?.guest_phone ?? null,
      deviceId: req.body?.device_id ?? null,
    });

    return res.status(200).json({
      success: true,
      session: {
        session_token: session.session_token,
        table_id: session.table_id,
        guest_name: session.guest_name,
        guest_phone: session.guest_phone,
        status: session.status,
        expires_at: session.expires_at,
        cart: session.cart,
      },
      table,
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/quote
 * Price a cart without creating an order.
 */
exports.quoteCart = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const storeConfig = await qrmenuService.getStoreConfig(tenantId);

    const body = req.body || {};
    const items = body.items || body.cartItems || [];

    const priced = await pricingService.repriceCart(tenantId, {
      items,
      currency: storeConfig.currency,
      serviceChargePercent: storeConfig.service_charge_percent,
    });

    return res.status(200).json({
      success: true,
      ...pricingService.toMoneyPayload(priced),
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/guest/sessions/:token
 */
exports.getSession = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const session = await guestSessionService.requireSession(tenantId, req.params.token);

    return res.status(200).json({
      success: true,
      session: {
        session_token: session.session_token,
        table_id: session.table_id,
        guest_name: session.guest_name,
        guest_phone: session.guest_phone,
        status: session.status,
        expires_at: session.expires_at,
        cart: session.cart,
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
 * PUT /api/v1/guest/sessions/:token/cart
 * Persist the cart server-side (shared by every device on the table).
 */
exports.saveCart = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    await guestSessionService.requireSession(tenantId, req.params.token);

    const cart = await guestSessionService.saveCart(
      tenantId,
      req.params.token,
      req.body?.items || req.body?.cart || []
    );

    return res.status(200).json({ success: true, cart });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Tables                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/guest/tables/:tableId/status
 */
exports.getTableStatus = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const table = await tableQrService.getTableStatus(tenantId, req.params.tableId);

    return res.status(200).json({ success: true, table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/tables/:tableId/pin/verify
 */
exports.verifyTablePin = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);

    const result = await tableQrService.verifyTablePin(
      tenantId,
      req.params.tableId,
      req.body?.pin,
      { ip: req.ip }
    );

    return res.status(200).json({ success: true, verified: result.verified, table: result.table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Orders                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/guest/orders/:orderId
 */
exports.getOrder = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const result = await guestOrderService.getGuestOrder(
      tenantId,
      req.params.orderId,
      readSessionToken(req)
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/guest/orders
 */
exports.listOrders = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const orders = await guestOrderService.listGuestOrders(tenantId, readSessionToken(req));
    return res.status(200).json({ success: true, orders });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PATCH /api/v1/guest/orders/:orderId
 */
exports.updateOrder = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const result = await guestOrderService.updateGuestOrder(
      tenantId,
      req.params.orderId,
      readSessionToken(req),
      { items: req.body?.items || req.body?.cartItems || [], notes: req.body?.notes ?? null }
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/orders/:orderId/cancel
 */
exports.cancelOrder = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const result = await guestOrderService.cancelGuestOrder(
      tenantId,
      req.params.orderId,
      readSessionToken(req),
      { reason: req.body?.reason ?? null }
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/orders/:orderId/status  (staff only)
 */
exports.setOrderStatus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await guestOrderService.setGuestOrderStatus(
      tenantId,
      req.params.orderId,
      req.body?.status,
      {
        actor: req.user?.username ?? null,
        actorRole: req.user?.role ?? "staff",
        reason: req.body?.reason ?? null,
      }
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/call-waiter
 */
exports.callWaiter = async (req, res) => {
  try {
    const { tenantId, table } = await resolveTenantFromRequest(req);

    const result = await guestOrderService.callWaiter(tenantId, {
      sessionToken: readSessionToken(req),
      tableId: req.body?.table_id ?? table?.id ?? null,
      orderId: req.body?.order_id ?? null,
      note: req.body?.note ?? null,
      idempotencyKey: readIdempotencyKey(req),
    });

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Holds                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/guest/holds
 */
exports.holdOrder = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);

    const result = await guestOrderService.holdGuestOrder(tenantId, {
      sessionToken: readSessionToken(req),
      payload: req.body?.items || req.body?.cart || [],
      title: req.body?.title ?? null,
      idempotencyKey: readIdempotencyKey(req),
    });

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/guest/holds
 */
exports.listHolds = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const holds = await guestOrderService.listHeldOrders(tenantId, readSessionToken(req));
    return res.status(200).json({ success: true, holds });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/holds/:id/restore
 */
exports.restoreHold = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const result = await guestOrderService.restoreHeldOrder(
      tenantId,
      req.params.id,
      readSessionToken(req)
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Build the candidate raw bodies used for webhook signature verification.
 *
 * The app mounts `express.json()` globally, so the exact bytes the gateway sent
 * are not always available. When a raw body was captured it is preferred;
 * otherwise the parsed payload is re-serialised (Razorpay sends compact JSON
 * with a stable key order, so the bytes match).
 *
 * @param {import('express').Request} req
 * @returns {Array<string|Buffer>}
 */
function buildRawBodyCandidates(req) {
  const candidates = [];
  if (req.rawBody) candidates.push(req.rawBody);
  if (req.body && typeof req.body === "object") {
    try {
      candidates.push(JSON.stringify(req.body));
    } catch (error) {
      if (error && error.status) throw error;
      /* ignore */
    }
  }
  return candidates;
}

/* -------------------------------------------------------------------------- */
/* Self-order checkout                                                         */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/guest/checkout
 * Create a checkout + payment intent. The amount is computed on the server.
 */
exports.createCheckout = async (req, res) => {
  try {
    const { tenantId, table, qrcode } = await resolveTenantFromRequest(req);

    const result = await guestOrderService.createSelfOrderCheckout(tenantId, {
      sessionToken: readSessionToken(req),
      items: req.body?.items || req.body?.cartItems || [],
      idempotencyKey: readIdempotencyKey(req),
      gateway: req.body?.gateway ?? null,
      qrCode: qrcode,
      tableId: req.body?.table_id ?? table?.id ?? null,
      customer: {
        name: req.body?.customer?.name ?? req.body?.guest_name ?? null,
        phone: req.body?.customer?.phone ?? req.body?.guest_phone ?? null,
      },
    });

    return res.status(201).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/guest/checkout/:token
 */
exports.getCheckout = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const checkout = await guestOrderService.getSelfOrderCheckout(tenantId, req.params.token);
    return res.status(200).json({ success: true, checkout });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/checkout/:token/confirm
 * Capture the payment and import the order into the POS.
 */
exports.confirmCheckout = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);
    const checkout = await guestOrderService.confirmSelfOrderCheckout(
      tenantId,
      req.params.token,
      {
        paymentId: req.body?.payment_id ?? null,
        signature: req.body?.signature ?? null,
      }
    );
    return res.status(200).json({ success: true, checkout });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/webhooks/:gateway
 * Provider webhook (signature verified).
 */
exports.paymentWebhook = async (req, res) => {
  try {
    const { tenantId } = await resolveTenantFromRequest(req);

    const result = await guestOrderService.handlePaymentWebhook(
      tenantId,
      req.params.gateway,
      {
        rawBody: buildRawBodyCandidates(req),
        signature:
          req.get("x-razorpay-signature") || req.get("X-Razorpay-Signature") || null,
        payload: req.body,
      }
    );

    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/checkouts/:token/retry  (staff only)
 * Recovers a checkout that was paid but could not be imported into the POS.
 */
exports.retryCheckout = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const checkout = await guestOrderService.retryCheckoutImport(tenantId, req.params.token);
    return res.status(200).json({ success: true, checkout });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/checkouts/:token/settle  (staff only)
 * Confirms the settlement of a captured payment. On the sandbox provider this
 * is the ONLY way to reach the "settled" state — the UI always labels it as a
 * simulated payment.
 */
exports.settleCheckout = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const checkout = await guestOrderService.settleSelfOrderCheckout(tenantId, req.params.token);
    return res.status(200).json({ success: true, checkout });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Table management (staff only)                                               */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/guest/tables/:tableId/qr
 */
exports.generateTableQr = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableQrService.generateTableQrToken(tenantId, req.params.tableId);
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/tables/:tableId/qr/rotate
 */
exports.rotateTableQr = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableQrService.rotateTableQrToken(tenantId, req.params.tableId);
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/tables/:tableId/pin
 */
exports.setTablePin = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableQrService.setTablePin(
      tenantId,
      req.params.tableId,
      req.body?.pin,
      { ttlMinutes: Number(req.body?.ttl_minutes) || undefined }
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/guest/tables/:tableId/pin
 */
exports.clearTablePin = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableQrService.clearTablePin(tenantId, req.params.tableId);
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/tables/:tableId/activate
 */
exports.activateTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableQrService.activateTable(tenantId, req.params.tableId);
    return res.status(200).json({ success: true, table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/guest/tables/:tableId/close
 */
exports.closeTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableQrService.closeTable(tenantId, req.params.tableId);
    return res.status(200).json({ success: true, table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/guest/menu-settings (staff only)
 */
exports.updateMenuSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const config = await qrmenuService.upsertGuestMenuConfig(tenantId, req.body || {});
    return res.status(200).json({ success: true, config });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.readSessionToken = readSessionToken;
exports.readIdempotencyKey = readIdempotencyKey;

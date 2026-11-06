/**
 * QR menu controller (public).
 *
 * Every price that reaches the order table is computed on the server by
 * `pricing.repriceCart()`. The client may send prices; they are ignored.
 */

const { AppError } = require("../utils/errors");
const qrmenuService = require("../services/qrmenu.service");
const guestSessionService = require("../services/guest_session.service");
const guestOrderService = require("../services/guest_order.service");
const pricingService = require("../services/pricing.service");

/**
 * Read the guest session token from the header, query string or body.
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
 * Read the idempotency key of a request.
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
 * GET /api/v1/qrmenu/:qrcode
 * The guest menu (availability filtered) + the guest session.
 */
exports.getQRMenuInit = async (req, res) => {
  try {
    const qrcode = req.params.qrcode;
    const tableId = req.query.tableId || req.query.table || null;

    const { tenantId, table } = await qrmenuService.resolveQrContext(qrcode, { tableId });
    const storeConfig = await qrmenuService.getStoreConfig(tenantId);
    const brand = await qrmenuService.getGuestMenuConfig(tenantId);
    // B12 (8.9/8.10, additive): the ordering channel (?channel=delivery) picks
    // the delivery menu + its per-channel prices; `banners` feeds the guest
    // menu carousel.
    const menu = await qrmenuService.getGuestMenu(tenantId, {
      config: brand,
      channel: req.query.channel || "all",
    });

    const session = await guestSessionService.createOrResumeSession(tenantId, {
      sessionToken: readSessionToken(req),
      qrCode: qrcode,
      tableId: table?.id ?? null,
      createIfExpired: true,
    });

    return res.status(200).json({
      success: true,
      categories: menu.categories,
      storeSettings: {
        tenant_id: tenantId,
        store_name: storeConfig.store_name,
        address: storeConfig.address,
        phone: storeConfig.phone,
        email: storeConfig.email,
        store_image: storeConfig.store_image,
        currency: storeConfig.currency,
        is_qr_menu_enabled: storeConfig.is_qr_menu_enabled,
        is_qr_order_enabled: storeConfig.is_qr_order_enabled,
        is_feedback_enabled: storeConfig.is_feedback_enabled,
        unique_qr_code: storeConfig.unique_qr_code,
      },
      menuItems: menu.items,
      banners: menu.banners,
      storeTable: table,
      serviceCharge: storeConfig.service_charge_percent,
      table,
      config: {
        ...brand,
        currency: storeConfig.currency,
        service_charge_percent: storeConfig.service_charge_percent,
        qr_order_enabled: Boolean(Number(storeConfig.is_qr_order_enabled)),
        feedback_enabled: Boolean(Number(storeConfig.is_feedback_enabled)),
      },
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
 * GET /api/v1/qrmenu/:qrcode/config
 * Per-tenant guest branding + feature configuration.
 */
exports.getQRMenuConfig = async (req, res) => {
  try {
    const { tenantId } = await qrmenuService.resolveQrContext(req.params.qrcode);
    const storeConfig = await qrmenuService.getStoreConfig(tenantId);
    const brand = await qrmenuService.getGuestMenuConfig(tenantId);

    return res.status(200).json({
      success: true,
      config: {
        ...brand,
        currency: storeConfig.currency,
        service_charge_percent: storeConfig.service_charge_percent,
        qr_order_enabled: Boolean(Number(storeConfig.is_qr_order_enabled)),
        feedback_enabled: Boolean(Number(storeConfig.is_feedback_enabled)),
        store_name: storeConfig.store_name,
        store_logo: storeConfig.store_image,
        store_phone: storeConfig.phone,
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
 * POST /api/v1/qrmenu/:qrcode/session
 * Create or resume a guest session.
 */
exports.createGuestSession = async (req, res) => {
  try {
    const qrcode = req.params.qrcode;
    const { tenantId, table } = await qrmenuService.resolveQrContext(qrcode);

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
 * POST /api/v1/qrmenu/:qrcode/quote
 * Price a cart without creating an order. The totals are computed on the
 * server so the guest always sees the amount that will actually be charged.
 */
exports.quoteCart = async (req, res) => {
  try {
    const { tenantId } = await qrmenuService.resolveQrContext(req.params.qrcode);
    const storeConfig = await qrmenuService.getStoreConfig(tenantId);

    const body = req.body || {};
    const items = body.items || body.cartItems || [];

    // Phase 2: the quote must price the same channel the order will — a
    // takeaway quote includes the packing charge so the guest sees the
    // total before ordering.
    const rawChannel = body.channel ?? body.channel_name ?? null;
    const MENU_CHANNELS = qrmenuService.MENU_CHANNELS || ["all", "dine_in", "takeaway", "delivery", "aggregator"];
    if (rawChannel !== null && rawChannel !== undefined && String(rawChannel).trim() !== "") {
      const normalized = String(rawChannel).toLowerCase().trim();
      if (!MENU_CHANNELS.includes(normalized)) {
        throw AppError.badRequest("INVALID_CHANNEL", `Unknown channel "${rawChannel}"`);
      }
    }
    const channel = rawChannel ? qrmenuService.normalizeChannel(rawChannel) : null;
    const repriceDeps = channel
      ? {
          loadMenuData: (tid, requested, opts) =>
            qrmenuService.loadChannelMenuData(tid, requested, { ...opts, channel }),
        }
      : undefined;

    const priced = await pricingService.repriceCart(tenantId, {
      items,
      currency: storeConfig.currency,
      serviceChargePercent: storeConfig.service_charge_percent,
    }, repriceDeps);

    const payload = pricingService.toMoneyPayload(priced);
    let packingCharge = null;
    if (channel === "takeaway") {
      const packing = await guestOrderService.resolveTakeawayPacking(tenantId, priced);
      const packingTaxMinor = packing.gst_inclusive ? 0 : (packing.tax_minor || 0);
      packingCharge = {
        applied: Boolean(packing.applied),
        charge_minor: packing.charge_minor || 0,
        tax_minor: packing.tax_minor || 0,
        tax_rate: packing.tax_rate || 0,
        charge_formatted: pricingService.toMajor(packing.charge_minor || 0, storeConfig.currency),
      };
      // Fold packing into the payable so totals match the order total.
      payload.totals = {
        ...payload.totals,
        packing_charge_minor: packing.charge_minor || 0,
        packing_tax_minor: packingTaxMinor,
        payable_total_minor:
          priced.totals.payable_total_minor + (packing.charge_minor || 0) + packingTaxMinor,
        payable_total_formatted: pricingService.toMoneyPayload({
          ...priced,
          totals: {
            ...priced.totals,
            payable_total_minor:
              priced.totals.payable_total_minor + (packing.charge_minor || 0) + packingTaxMinor,
          },
          currency: storeConfig.currency,
        }).totals.payable_total_formatted,
      };
      payload.packing_charge = packingCharge;
      payload.packing_charge_minor = packingCharge.charge_minor;
      payload.packing_tax_minor = packingTaxMinor;
    }

    return res.status(200).json({
      success: true,
      ...payload,
      ...(packingCharge ? { packing_charge: packingCharge } : {}),
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/qrmenu/:qrcode/place-order
 * Place a guest order. Prices come from the server, never from the phone.
 */
exports.placeOrderViaQrMenu = async (req, res) => {
  try {
    const qrcode = req.params.qrcode;
    const { tenantId, table } = await qrmenuService.resolveQrContext(qrcode);

    const body = req.body || {};
    const items = body.items || body.cartItems || [];
    const customer = {
      name: body.customer?.name ?? body.customer_name ?? null,
      phone: body.customer?.phone ?? body.customer_phone ?? null,
    };

    // Phase 2: the ordering channel. Validated against the full MENU_CHANNELS
    // list here (the route validator also gates it) so a mistyped channel
    // never silently falls back to dine-in for a paid takeaway order.
    const rawChannel = body.channel ?? body.channel_name ?? req.query?.channel ?? null;
    const MENU_CHANNELS = qrmenuService.MENU_CHANNELS || ["all", "dine_in", "takeaway", "delivery", "aggregator"];
    let channel = null;
    if (rawChannel !== null && rawChannel !== undefined && String(rawChannel).trim() !== "") {
      const normalized = String(rawChannel).toLowerCase().trim();
      if (!MENU_CHANNELS.includes(normalized)) {
        throw AppError.badRequest("INVALID_CHANNEL", `Unknown channel "${rawChannel}"`);
      }
      channel = qrmenuService.normalizeChannel(normalized);
    }

    const pickupTimeRaw = body.pickup_time ?? body.pickupTime ?? null;
    // ISO-8601 shape is validated at the route/service boundary; the service
    // additionally enforces "in the future" and returns 400 otherwise.
    const pickupTime = pickupTimeRaw === null || pickupTimeRaw === undefined || pickupTimeRaw === ""
      ? null
      : pickupTimeRaw;

    if (channel === "takeaway") {
      const nameOk = typeof customer.name === "string" && customer.name.trim() !== "";
      const phoneOk = typeof customer.phone === "string" && String(customer.phone).trim() !== "";
      if (!nameOk || !phoneOk) {
        throw AppError.badRequest(
          "TAKEAWAY_CUSTOMER_REQUIRED",
          "Takeaway orders require customer name and phone"
        );
      }
    }

    const result = await guestOrderService.placeGuestOrder(tenantId, {
      sessionToken: readSessionToken(req),
      items,
      customer,
      tableId: body.table_id ?? body.tableId ?? table?.id ?? null,
      idempotencyKey: readIdempotencyKey(req),
      clientRequestId: body.client_request_id ?? null,
      qrCode: qrcode,
      channel,
      pickupTime,
    });

    return res.status(200).json({
      success: true,
      message: req.__("order_placed_successfully"),
      orderId: result.order.id,
      order: result.order,
      totals: result.totals,
      rejected: result.rejected || [],
      session_token: result.session_token,
      replayed: Boolean(result.replayed),
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/qrmenu/:qrcode/feedback
 * Guest feedback (public token model).
 */
exports.collectFeedback = async (req, res) => {
  try {
    const qrcode = req.params.qrcode;
    const { tenantId } = await qrmenuService.resolveQrContext(qrcode);

    const body = req.body || {};
    const rating = (value) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    };

    const food_quality = rating(body.food_quality);
    const service = rating(body.service);
    const ambiance = rating(body.ambiance);
    const staff_behavior = rating(body.staff_behavior);
    const recommend = rating(body.recommend);
    const averageRating = (food_quality + service + ambiance + staff_behavior + recommend) / 5;

    // The legacy flow sends an encrypted invoice id; resolve it inside the
    // tenant so the feedback stays attached to the right invoice.
    let invoiceId = body.invoice_id ?? null;
    let customerPhone = body.phone ?? body.customerId ?? null;
    if (body.invoiceId) {
      const invoiceRef = await qrmenuService.resolveInvoiceRef(tenantId, body.invoiceId);
      if (invoiceRef) {
        invoiceId = invoiceRef.invoice_id;
        customerPhone = customerPhone || invoiceRef.customer_id || null;
      }
    }

    const result = await qrmenuService.saveGuestFeedback(tenantId, {
      token: body.token || body.feedback_token || null,
      orderId: body.order_id ?? null,
      invoiceId,
      name: body.name ?? null,
      phone: customerPhone,
      email: body.email ?? null,
      birthdate: body.birthdate ?? null,
      averageRating,
      food_quality,
      service,
      ambiance,
      staff_behavior,
      recommend,
      remarks: body.remarks ?? null,
    });

    return res.status(200).json({
      success: true,
      message: req.__("feedback_saved_successfully"),
      token: result.token,
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.readSessionToken = readSessionToken;
exports.readIdempotencyKey = readIdempotencyKey;

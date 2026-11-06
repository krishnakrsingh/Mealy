/**
 * Kiosk controller — the self service screen.
 *
 * The public part of the kiosk is token based: a session is opened with the
 * public code of the screen and every following call carries the session
 * token. The session expires, so an abandoned screen can never be used later.
 */

const kiosk = require("../services/kiosk.service");
const menuChannel = require("../services/menu_channel.service");
const branding = require("../services/branding.service");
const pricing = require("../services/pricing.service");
const { getPaymentTypesDB } = require("../services/settings.service");
const { AppError } = require("../utils/errors");

/**
 * The session token of a request (header or body).
 * @param {object} req
 * @returns {string|null}
 */
function readToken(req) {
  return (
    req.get("x-kiosk-token") ||
    req.get("X-Kiosk-Token") ||
    req.body?.kiosk_token ||
    req.query?.kiosk_token ||
    null
  );
}

/**
 * Load the kiosk session of a request.
 * @param {object} req
 * @returns {Promise<object>}
 */
async function requireSession(req) {
  const token = readToken(req);
  if (!token) {
    throw AppError.unauthorized("KIOSK_SESSION_REQUIRED", "A kiosk session is required");
  }
  const session = await kiosk.getKioskSessionDB(req.kioskTenantId, token);
  if (!session) {
    throw AppError.unauthorized("KIOSK_SESSION_INVALID", "Invalid kiosk session");
  }
  if (kiosk.isSessionExpired(session)) {
    throw AppError.unauthorized("KIOSK_SESSION_EXPIRED", "This kiosk session has expired");
  }
  return session;
}

/**
 * The tenant of a kiosk session — resolved from the public code.
 */
async function resolveTenant(req) {
  const code = req.body?.kiosk_code || req.query?.kiosk_code || req.get("x-kiosk-code");
  const context = await menuChannel.resolveKioskCodeDB(code);
  if (!context) {
    throw AppError.notFound("KIOSK_NOT_FOUND", "This kiosk is not configured");
  }
  if (context.settings.kiosk_mode !== 1) {
    throw AppError.forbidden("KIOSK_DISABLED", "The kiosk mode is switched off");
  }
  req.kioskTenantId = context.tenant_id;
  req.kioskOutletId = context.outlet_id;
  return context;
}

/**
 * Open a kiosk session.
 */
exports.createSession = async (req, res) => {
  try {
    const context = await resolveTenant(req);
    const session = await kiosk.createKioskSessionDB(context.tenant_id, {
      outlet_id: context.outlet_id,
      device_label: req.body?.device_label,
      table_ref: req.body?.table_ref,
    });

    const [menu, brand, config, paymentTypes] = await Promise.all([
      menuChannel.resolveActiveMenus(context.tenant_id, new Date()),
      branding.getBrandingDB(context.tenant_id, context.outlet_id),
      kiosk.getKioskConfigDB(context.tenant_id, context.outlet_id),
      getPaymentTypesDB(true, context.tenant_id),
    ]);

    return res.status(201).json({
      success: true,
      data: {
        session: {
          kiosk_token: session.session_token,
          expires_at: session.expires_at,
          table_ref: session.table_ref,
        },
        menus: menu.menus,
        menuItems: menu.items,
        branding: brand,
        paymentTypes,
        config: {
          idle_timeout_seconds: config.idle_timeout_seconds,
          session_ttl_minutes: config.session_ttl_minutes,
          takeaway_packing_charge: config.takeaway_packing_charge,
        },
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The menu of the kiosk (refreshed on every poll of the screen).
 */
exports.getMenu = async (req, res) => {
  try {
    const context = await resolveTenant(req);
    const session = await requireSession(req);

    const [menu, brand, config, paymentTypes] = await Promise.all([
      menuChannel.resolveActiveMenus(context.tenant_id, new Date()),
      branding.getBrandingDB(context.tenant_id, context.outlet_id),
      kiosk.getKioskConfigDB(context.tenant_id, context.outlet_id),
      getPaymentTypesDB(true, context.tenant_id),
    ]);

    await kiosk.touchKioskSessionDB(context.tenant_id, session.session_token);

    return res.status(200).json({
      success: true,
      data: {
        menus: menu.menus,
        menuItems: menu.items,
        branding: brand,
        paymentTypes,
        cart: session.cart,
        config: {
          idle_timeout_seconds: config.idle_timeout_seconds,
          session_ttl_minutes: config.session_ttl_minutes,
          takeaway_packing_charge: config.takeaway_packing_charge,
        },
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Price the cart of the screen (the server is the only price authority).
 */
exports.quote = async (req, res) => {
  try {
    const context = await resolveTenant(req);
    await requireSession(req);

    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) {
      throw AppError.badRequest("CART_EMPTY", "The cart is empty");
    }

    const priced = await pricing.repriceCart(context.tenant_id, { items });
    const payload = pricing.toMoneyPayload(priced);

    return res.status(200).json({ success: true, data: payload });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Save the cart of the screen (so a page reload does not lose it).
 */
exports.saveCart = async (req, res) => {
  try {
    const context = await resolveTenant(req);
    const session = await requireSession(req);
    const cart = Array.isArray(req.body?.items) ? req.body.items : [];
    await kiosk.saveKioskCartDB(context.tenant_id, session.session_token, cart);
    return res.status(200).json({ success: true, data: { cart } });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Place the order of the screen.
 */
exports.createOrder = async (req, res) => {
  try {
    const context = await resolveTenant(req);
    const session = await requireSession(req);

    const cart = Array.isArray(req.body?.items)
      ? req.body.items
      : Array.isArray(req.body?.cart)
        ? req.body.cart
        : [];

    const result = await kiosk.createKioskOrderDB(
      context.tenant_id,
      session.session_token,
      {
        cart,
        table_id: req.body?.table_id,
        notes: req.body?.notes,
        payments: req.body?.payments || [],
        client_request_id: req.body?.client_request_id || req.get("Idempotency-Key") || null,
      },
      { username: session.device_label || "kiosk", role: "kiosk" }
    );

    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The screen is done (or the guest walked away) — close the session.
 */
exports.endSession = async (req, res) => {
  try {
    const context = await resolveTenant(req);
    const session = await requireSession(req);
    await kiosk.closeKioskSessionDB(
      context.tenant_id,
      session.session_token,
      req.body?.status === "ordered" ? "ordered" : "cancelled"
    );
    return res.status(200).json({ success: true, data: { closed: true } });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The kiosk configuration of the tenant / outlet (staff only).
 *
 * The configuration itself is stored with the channel settings
 * (`/menus/channel-settings`); this helper is the read only view of it.
 */
exports.getSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : 0;
    const [config, settings] = await Promise.all([
      kiosk.getKioskConfigDB(tenantId, outletId),
      menuChannel.getChannelSettingsDB(tenantId, outletId),
    ]);
    return res.status(200).json({ success: true, data: { ...config, ...settings } });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

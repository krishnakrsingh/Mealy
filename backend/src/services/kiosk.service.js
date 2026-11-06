/**
 * Kiosk mode.
 *
 * A kiosk is a self service screen at the entrance of a restaurant: the guest
 * builds a cart, enters a table / booking reference and pays, without any
 * staff member touching the register.
 *
 * SECURITY MODEL
 * --------------
 * - A kiosk session is a short lived, opaque token. It expires after a TTL
 *   (default 30 minutes) and is refreshed on every request, so an abandoned
 *   screen can never be used later.
 * - Every kiosk order is AUDITED (`audit.record`) and carries the source
 *   `kiosk`, so the tenant can always answer "who ordered what on which
 *   screen".
 * - The write endpoints are rate limited (see `kiosk.routes.js`).
 */

const crypto = require("crypto");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");
const channels = require("./menu_channel.service");
const posService = require("./pos.service");

/** How long a kiosk session lives without a request. */
const KIOSK_SESSION_TTL_MINUTES = 30;

/** How long the screen stays untouched before it resets itself. */
const KIOSK_IDLE_TIMEOUT_SECONDS = 90;

/** The name of the recurring job that expires the abandoned sessions. */
const EXPIRY_JOB_NAME = "kiosk.session.expire";

/** The interval of the expiry job. */
const EXPIRY_JOB_INTERVAL_MS = 5 * 60 * 1000;

/**
 * An opaque, unguessable kiosk session token.
 * @returns {string}
 */
function generateKioskToken() {
  return crypto.randomBytes(24).toString("hex");
}

/**
 * The moment a session created at `from` expires.
 * @param {number} minutes
 * @param {Date} [from]
 * @returns {Date}
 */
function expiryFromNow(minutes = KIOSK_SESSION_TTL_MINUTES, from = new Date()) {
  return new Date(from.getTime() + minutes * 60 * 1000);
}

/**
 * Is a kiosk session expired?
 *
 * @param {object|null} session
 * @param {Date} [now]
 * @returns {boolean}
 */
function isSessionExpired(session, now = new Date()) {
  if (!session) return true;
  if (session.status && session.status !== "active") return true;
  if (!session.expires_at) return false;
  return new Date(session.expires_at).getTime() <= now.getTime();
}

/**
 * @param {object} row
 * @returns {object|null}
 */
function mapSession(row) {
  if (!row) return null;
  let cart = [];
  if (row.cart_payload) {
    try {
      const parsed =
        typeof row.cart_payload === "string"
          ? JSON.parse(row.cart_payload)
          : row.cart_payload;
      cart = Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      cart = [];
    }
  }
  return {
    id: Number(row.id),
    tenant_id: Number(row.tenant_id),
    outlet_id: Number(row.outlet_id || 0),
    session_token: row.session_token,
    device_label: row.device_label || null,
    table_ref: row.table_ref || null,
    cart,
    status: row.status,
    order_id: row.order_id === null ? null : Number(row.order_id),
    last_seen_at: row.last_seen_at || null,
    expires_at: row.expires_at || null,
    created_at: row.created_at || null,
  };
}

/**
 * The kiosk configuration of a tenant (TTL, idle timeout, on/off).
 *
 * @param {number} tenantId
 * @param {number} [outletId]
 * @returns {Promise<object>}
 */
async function getKioskConfigDB(tenantId, outletId = 0) {
  const settings = await channels.getChannelSettingsDB(tenantId, outletId);
  return {
    enabled: settings.kiosk_mode === 1,
    session_ttl_minutes: settings.kiosk_session_ttl_minutes || KIOSK_SESSION_TTL_MINUTES,
    idle_timeout_seconds:
      settings.kiosk_idle_timeout_seconds || KIOSK_IDLE_TIMEOUT_SECONDS,
    takeaway_menu_id: settings.takeaway_menu_id,
    takeaway_packing_charge: settings.takeaway_packing_charge,
  };
}

/**
 * Open a kiosk session.
 *
 * @param {number} tenantId
 * @param {{outlet_id?:number, device_label?:string, table_ref?:string, ttl_minutes?:number}} [params]
 * @returns {Promise<object>}
 */
async function createKioskSessionDB(tenantId, params = {}) {
  const config = await getKioskConfigDB(tenantId, params.outlet_id);
  const ttl = Math.max(1, Number(params.ttl_minutes) || config.session_ttl_minutes);
  const token = generateKioskToken();

  const result = await query(
    `INSERT INTO kiosk_sessions
       (tenant_id, outlet_id, session_token, device_label, table_ref, cart_payload,
        status, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, JSON_ARRAY(), 'active', NOW(), ?)`,
    [
      tenantId,
      Number(params.outlet_id) || 0,
      token,
      params.device_label ? String(params.device_label).slice(0, 120) : null,
      params.table_ref ? String(params.table_ref).slice(0, 64) : null,
      expiryFromNow(ttl),
    ]
  );

  const row = await queryOne(
    "SELECT * FROM kiosk_sessions WHERE id = ? AND tenant_id = ?",
    [result.insertId, tenantId]
  );

  events.emit("kiosk.session.created", {
    tenant_id: tenantId,
    session_id: Number(result.insertId),
  });

  return mapSession(row);
}

/**
 * Load a kiosk session.
 *
 * @param {number} tenantId
 * @param {string} token
 * @returns {Promise<object|null>}
 */
async function getKioskSessionDB(tenantId, token) {
  if (!token) return null;
  const row = await queryOne(
    "SELECT * FROM kiosk_sessions WHERE session_token = ? AND tenant_id = ? LIMIT 1",
    [String(token), tenantId]
  );
  return mapSession(row);
}

/**
 * Load a kiosk session or fail with the right status code.
 *
 * @param {number} tenantId
 * @param {string} token
 * @param {Date} [now]
 * @returns {Promise<object>}
 */
async function requireKioskSessionDB(tenantId, token, now = new Date()) {
  if (!token) {
    throw AppError.unauthorized("KIOSK_SESSION_REQUIRED", "A kiosk session is required");
  }
  const session = await getKioskSessionDB(tenantId, token);
  if (!session) {
    throw AppError.unauthorized("KIOSK_SESSION_INVALID", "Invalid kiosk session");
  }
  if (isSessionExpired(session, now)) {
    throw AppError.unauthorized("KIOSK_SESSION_EXPIRED", "This kiosk session has expired");
  }
  return session;
}

/**
 * Refresh the expiry of a session.
 *
 * @param {number} tenantId
 * @param {string} token
 * @param {number} [ttlMinutes]
 * @returns {Promise<object|null>}
 */
async function touchKioskSessionDB(tenantId, token, ttlMinutes) {
  const config = await getKioskConfigDB(tenantId);
  const ttl = Math.max(1, Number(ttlMinutes) || config.session_ttl_minutes);
  await query(
    `UPDATE kiosk_sessions
        SET last_seen_at = NOW(), expires_at = ?
      WHERE session_token = ? AND tenant_id = ? AND status = 'active'`,
    [expiryFromNow(ttl), String(token), tenantId]
  );
  return getKioskSessionDB(tenantId, token);
}

/**
 * Persist the cart of a kiosk session.
 *
 * @param {number} tenantId
 * @param {string} token
 * @param {Array} cart
 * @returns {Promise<Array>}
 */
async function saveKioskCartDB(tenantId, token, cart) {
  const list = Array.isArray(cart) ? cart.slice(0, 60) : [];
  await query(
    `UPDATE kiosk_sessions
        SET cart_payload = ?, last_seen_at = NOW()
      WHERE session_token = ? AND tenant_id = ?`,
    [JSON.stringify(list), String(token), tenantId]
  );
  return list;
}

/**
 * Close a kiosk session.
 *
 * @param {number} tenantId
 * @param {string} token
 * @param {string} status ordered | expired | cancelled
 * @param {number|null} [orderId]
 * @returns {Promise<{updated:boolean}>}
 */
async function closeKioskSessionDB(tenantId, token, status = "cancelled", orderId = null) {
  const result = await query(
    `UPDATE kiosk_sessions
        SET status = ?, order_id = COALESCE(?, order_id), last_seen_at = NOW()
      WHERE session_token = ? AND tenant_id = ?`,
    [status, orderId === null ? null : Number(orderId), String(token), tenantId]
  );
  return { updated: result?.affectedRows > 0 };
}

/**
 * Expire the abandoned sessions. Registered as a recurring job.
 *
 * Cross tenant maintenance: every tenant's sessions must be expired, so the
 * statement intentionally does not filter on `tenant_id`.
 *
 * @param {{now?: Date}} [opts]
 * @returns {Promise<{expired:number}>}
 */
async function expireKioskSessionsDB({ now = new Date() } = {}) {
  const result = await query(
    `UPDATE kiosk_sessions
        SET status = 'expired'
      WHERE status = 'active'
        AND expires_at IS NOT NULL
        AND expires_at <= ?`,
    [now]
  );
  const expired = result?.affectedRows || 0;
  if (expired > 0) {
    events.emit("kiosk.session.expired", { count: expired });
  }
  return { expired };
}

/**
 * Create the order of a kiosk session.
 *
 * The cart is priced by the server (`pos.service.createPosCheckoutDB`), the
 * order is tagged with the source `kiosk` and the action is audited.
 *
 * @param {number} tenantId
 * @param {string} token
 * @param {object} payload { cart, table_id, table_ref, customer_type, customer_id, payments, notes, client_request_id }
 * @param {object} [ctx] request context for the audit row
 * @param {object} [deps] injection seam used by the tests
 * @returns {Promise<object>}
 */
async function createKioskOrderDB(tenantId, token, payload = {}, ctx = {}, deps = {}) {
  const session = await requireKioskSessionDB(tenantId, token);

  const cart = Array.isArray(payload.cart) ? payload.cart : [];
  if (!cart.length) {
    throw AppError.badRequest("CART_EMPTY", "The cart is empty");
  }

  const createCheckout =
    deps.createCheckout ||
    ((id, data) => posService.createPosCheckoutDB(id, data));

  // `createPosCheckoutDB` runs the whole checkout (invoice + order + items +
  // payments) inside its own transaction, so the kiosk session is closed
  // afterwards instead of nesting a second transaction on another connection.
  const result = await createCheckout(tenantId, {
    cart,
    delivery_type: "takeaway",
    customer_type: payload.customer_type || "WALKIN",
    customer_id: payload.customer_id || null,
    table_id: payload.table_id ? Number(payload.table_id) : null,
    order_type: payload.order_type || "counter",
    source: "kiosk",
    outlet_id: session.outlet_id || null,
    payments: payload.payments || [],
    client_request_id: payload.client_request_id || null,
    notes: payload.notes || null,
    username: ctx.username || null,
  });

  await query(
    `UPDATE kiosk_sessions
        SET status = 'ordered', order_id = ?, last_seen_at = NOW()
      WHERE session_token = ? AND tenant_id = ?`,
    [result.orderId, String(token), tenantId]
  );

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "kiosk_order",
      entity_id: result.orderId,
      summary: `Kiosk order #${result.orderId} placed`,
      after: {
        order_id: result.orderId,
        invoice_id: result.invoiceId,
        total_minor: result.totals?.total_minor ?? null,
        kiosk_session_id: session.id,
        table_ref: session.table_ref,
      },
      meta: {
        source: "kiosk",
        outlet_id: session.outlet_id,
        session_token_suffix: String(token).slice(-8),
      },
    },
    { tenant_id: tenantId, username: ctx.username || null, role: ctx.role || "kiosk" }
  );

  events.emit("kiosk.order.created", {
    tenant_id: tenantId,
    order_id: result.orderId,
    invoice_id: result.invoiceId,
    total_minor: result.totals?.total_minor ?? null,
  });

  return { ...result, kiosk_session_id: session.id };
}

module.exports = {
  KIOSK_SESSION_TTL_MINUTES,
  KIOSK_IDLE_TIMEOUT_SECONDS,
  EXPIRY_JOB_NAME,
  EXPIRY_JOB_INTERVAL_MS,
  generateKioskToken,
  expiryFromNow,
  isSessionExpired,
  mapSession,
  getKioskConfigDB,
  createKioskSessionDB,
  getKioskSessionDB,
  requireKioskSessionDB,
  touchKioskSessionDB,
  saveKioskCartDB,
  closeKioskSessionDB,
  expireKioskSessionsDB,
  createKioskOrderDB,
};

/**
 * Guest sessions for QR ordering.
 *
 * A guest session is created when a phone scans the restaurant QR (or a table
 * QR) and lives for one hour. The cart is stored server-side so it survives a
 * page reload — but sessions are PER DEVICE: each phone gets its own session
 * token, its own cart, and its own order visibility. Two guests at the same
 * table never share a session (Phase 1 isolation); table-level order
 * aggregation for billing is unchanged.
 *
 * Abandoned sessions are expired by a recurring job (`guest.session.expire`).
 */

const crypto = require("crypto");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const scheduler = require("../jobs/scheduler");
const events = require("./events.service");

const SESSION_TTL_MINUTES = 60;
const SESSION_TTL_MS = SESSION_TTL_MINUTES * 60 * 1000;
const EXPIRY_JOB_NAME = "guest.session.expire";
const EXPIRY_JOB_INTERVAL_MS = 5 * 60 * 1000;

/**
 * @returns {string} opaque, unguessable session token
 */
function generateSessionToken() {
  return crypto.randomBytes(24).toString("hex");
}

/**
 * @param {number} minutes
 * @returns {Date}
 */
function expiryFromNow(minutes = SESSION_TTL_MINUTES) {
  return new Date(Date.now() + minutes * 60 * 1000);
}

/**
 * Normalise a cart payload for JSON storage.
 * Client prices are stripped — the server re-prices on every order.
 * @param {*} cart
 */
function sanitizeCartPayload(cart) {
  const list = Array.isArray(cart) ? cart : Array.isArray(cart?.items) ? cart.items : [];
  return list.slice(0, 60).map((raw) => {
    const item = raw && typeof raw === "object" ? raw : {};
    const id = Number(item.item_id ?? item.id);
    const variantRaw = item.variant_id ?? item.variantId ?? null;
    const variantId = variantRaw === null || variantRaw === undefined || variantRaw === "" ? null : Number(variantRaw);
    const addonSource = item.addon_ids ?? item.addons_ids ?? item.addons ?? [];
    const addonIds = Array.isArray(addonSource)
      ? addonSource
          .map((a) => Number(typeof a === "object" && a !== null ? a.id : a))
          .filter((n) => Number.isInteger(n) && n > 0)
      : [];
    const quantity = Math.min(Math.max(Math.floor(Number(item.quantity) || 1), 1), 50);
    return {
      item_id: Number.isInteger(id) && id > 0 ? id : null,
      title: typeof item.title === "string" ? item.title.slice(0, 255) : null,
      image: typeof item.image === "string" ? item.image.slice(0, 2000) : null,
      variant_id: Number.isInteger(variantId) && variantId > 0 ? variantId : null,
      addon_ids: addonIds,
      quantity,
      notes: typeof item.notes === "string" ? item.notes.slice(0, 250) : null,
    };
  });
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
      const parsed = typeof row.cart_payload === "string" ? JSON.parse(row.cart_payload) : row.cart_payload;
      cart = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
    } catch (error) {
      cart = [];
    }
  }
  return {
    id: Number(row.id),
    tenant_id: Number(row.tenant_id),
    table_id: row.table_id === null ? null : Number(row.table_id),
    session_token: row.session_token,
    guest_name: row.guest_name || null,
    guest_phone: row.guest_phone || null,
    status: row.status,
    cart,
    last_seen_at: row.last_seen_at,
    expires_at: row.expires_at,
    created_at: row.created_at,
  };
}

/**
 * Create a brand new guest session.
 * @param {number} tenantId
 * @param {{qrCode?:string, tableId?:number|null, guestName?:string|null, guestPhone?:string|null, deviceId?:string|null}} params
 */
async function createSession(tenantId, params = {}) {
  const token = generateSessionToken();
  const expiresAt = expiryFromNow(SESSION_TTL_MINUTES);

  const result = await query(
    `INSERT INTO guest_sessions
       (tenant_id, table_id, session_token, guest_name, guest_phone, qr_code, device_id,
        cart_payload, status, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, JSON_ARRAY(), 'active', NOW(), ?)`,
    [
      tenantId,
      params.tableId ?? null,
      token,
      params.guestName ?? null,
      params.guestPhone ?? null,
      params.qrCode ?? null,
      params.deviceId ?? null,
      expiresAt,
    ]
  );

  const row = await queryOne(
    "SELECT * FROM guest_sessions WHERE id = ? AND tenant_id = ?",
    [result.insertId, tenantId]
  );

  events.emit("guest_session.created", { tenant_id: tenantId, session_id: Number(result.insertId) });
  return mapSession(row);
}

/**
 * Resume an existing session or create a new one.
 * @param {number} tenantId
 * @param {{sessionToken?:string|null, qrCode?:string, tableId?:number|null,
 *          guestName?:string|null, guestPhone?:string|null, deviceId?:string|null,
 *          createIfExpired?:boolean}} params
 */
async function createOrResumeSession(tenantId, params = {}) {
  const token = params.sessionToken ? String(params.sessionToken).trim() : null;

  if (token) {
    const existing = await queryOne(
      "SELECT * FROM guest_sessions WHERE session_token = ? AND tenant_id = ? LIMIT 1",
      [token, tenantId]
    );

    if (existing) {
      const expired =
        existing.expires_at && new Date(existing.expires_at).getTime() < Date.now();
      if (existing.status === "expired" || expired) {
        if (params.createIfExpired) {
          return createSession(tenantId, params);
        }
        throw AppError.unauthorized("SESSION_EXPIRED", "This guest session has expired");
      }
      return touchSession(tenantId, token, {
        guestName: params.guestName ?? undefined,
        guestPhone: params.guestPhone ?? undefined,
        tableId: params.tableId,
      });
    }
  }

  return createSession(tenantId, params);
}

/**
 * Refresh `last_seen_at` (and optionally the guest identity / table binding).
 * @param {number} tenantId
 * @param {string} sessionToken
 * @param {{guestName?:string, guestPhone?:string, tableId?:number|null}} [updates]
 */
async function touchSession(tenantId, sessionToken, updates = {}) {
  const sets = ["last_seen_at = NOW()", "expires_at = ?"];
  const params = [expiryFromNow(SESSION_TTL_MINUTES)];

  if (typeof updates.guestName === "string" && updates.guestName.trim()) {
    sets.push("guest_name = ?");
    params.push(updates.guestName.trim().slice(0, 200));
  }
  if (typeof updates.guestPhone === "string" && updates.guestPhone.trim()) {
    sets.push("guest_phone = ?");
    params.push(updates.guestPhone.trim().slice(0, 20));
  }
  if (updates.tableId !== undefined) {
    sets.push("table_id = ?");
    params.push(updates.tableId ?? null);
  }

  params.push(sessionToken, tenantId);

  await query(
    `UPDATE guest_sessions SET ${sets.join(", ")} WHERE session_token = ? AND tenant_id = ?`,
    params
  );

  const row = await queryOne(
    "SELECT * FROM guest_sessions WHERE session_token = ? AND tenant_id = ? LIMIT 1",
    [sessionToken, tenantId]
  );
  return mapSession(row);
}

/**
 * @param {number} tenantId
 * @param {string} sessionToken
 * @returns {Promise<object|null>}
 */
async function getSession(tenantId, sessionToken) {
  if (!sessionToken) return null;
  const row = await queryOne(
    "SELECT * FROM guest_sessions WHERE session_token = ? AND tenant_id = ? LIMIT 1",
    [String(sessionToken), tenantId]
  );
  return mapSession(row);
}

/**
 * Load a session or fail with the right status code.
 * @param {number} tenantId
 * @param {string} sessionToken
 */
async function requireSession(tenantId, sessionToken) {
  if (!sessionToken) {
    throw AppError.unauthorized("SESSION_REQUIRED", "A guest session is required");
  }
  const session = await getSession(tenantId, sessionToken);
  if (!session) {
    throw AppError.unauthorized("SESSION_INVALID", "Invalid guest session");
  }
  if (session.status === "expired" || (session.expires_at && new Date(session.expires_at) < new Date())) {
    throw AppError.unauthorized("SESSION_EXPIRED", "This guest session has expired");
  }
  return session;
}

/**
 * Persist the cart server-side.
 * @param {number} tenantId
 * @param {string} sessionToken
 * @param {Array} cart
 */
async function saveCart(tenantId, sessionToken, cart) {
  const payload = sanitizeCartPayload(cart);
  await query(
    `UPDATE guest_sessions
        SET cart_payload = ?, cart_updated_at = NOW(), last_seen_at = NOW()
      WHERE session_token = ? AND tenant_id = ?`,
    [JSON.stringify(payload), sessionToken, tenantId]
  );
  return payload;
}

/**
 * Empty the cart after an order was placed.
 * @param {number} tenantId
 * @param {string} sessionToken
 * @param {number|null} orderId
 */
async function clearCart(tenantId, sessionToken, orderId = null) {
  await query(
    `UPDATE guest_sessions
        SET cart_payload = JSON_ARRAY(), cart_updated_at = NOW(),
            status = 'ordered', last_order_id = ?
      WHERE session_token = ? AND tenant_id = ?`,
    [orderId, sessionToken, tenantId]
  );
}

/**
 * Expire abandoned sessions. Registered as a recurring job.
 *
 * This is a cross-tenant maintenance task, so it intentionally does NOT filter
 * on `tenant_id` — every tenant's abandoned sessions must be expired.
 *
 * @param {{now?: Date}} [opts]
 * @returns {Promise<{expired:number}>}
 */
async function expireAbandonedSessions({ now = new Date() } = {}) {
  const result = await query(
    `UPDATE guest_sessions
        SET status = 'expired'
      WHERE status IN ('active', 'ordered')
        AND expires_at IS NOT NULL
        AND expires_at < ?`,
    [now]
  );
  const expired = result?.affectedRows || 0;
  if (expired > 0) {
    events.emit("guest_session.expired", { count: expired });
  }
  return { expired };
}

/**
 * Mark a session as abandoned (e.g. the guest left).
 * @param {number} tenantId
 * @param {string} sessionToken
 */
async function abandonSession(tenantId, sessionToken) {
  await query(
    "UPDATE guest_sessions SET status = 'abandoned' WHERE session_token = ? AND tenant_id = ?",
    [sessionToken, tenantId]
  );
}

/**
 * Register the recurring expiry job.
 *
 * The scheduler is started lazily by the first caller so the job runs even when
 * the process bootstrap does not start it (the app bootstrap is owned by
 * another workstream).
 */
function registerExpiryJob() {
  scheduler.register(EXPIRY_JOB_NAME, {
    everyMs: EXPIRY_JOB_INTERVAL_MS,
    handler: async () => expireAbandonedSessions(),
    runOnStart: false,
  });

  if (!global.__guestExpiryTimer && process.env.NODE_ENV !== "test") {
    const timer = setInterval(() => {
      scheduler.runOnce(EXPIRY_JOB_NAME);
    }, EXPIRY_JOB_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
    global.__guestExpiryTimer = timer;
  }
}

registerExpiryJob();

module.exports = {
  SESSION_TTL_MINUTES,
  EXPIRY_JOB_NAME,
  generateSessionToken,
  createSession,
  createOrResumeSession,
  touchSession,
  getSession,
  requireSession,
  saveCart,
  clearCart,
  abandonSession,
  expireAbandonedSessions,
  sanitizeCartPayload,
  registerExpiryJob,
  mapSession,
};

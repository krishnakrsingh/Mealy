// REFACTOR NOTE: 58KB god file. Extraction plan: pull the pure
// amount/status shaping helpers into a sibling module and leave
// chainable re-exports here so existing callers never change
// (pure-function extraction candidate — must have unit coverage first).
/**
 * Guest order lifecycle for QR ordering.
 *
 * - placing an order (idempotent, server priced),
 * - the guest facing status timeline (received → preparing → ready → served),
 * - editing / cancelling an order before it is served,
 * - order history scoped to the guest session,
 * - "call waiter" requests,
 * - hold / restore (parked carts).
 */

const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const events = require("./events.service");
const audit = require("./audit.service");
const pricing = require("./pricing.service");
const guestSession = require("./guest_session.service");
const qrmenu = require("./qrmenu.service");
const packingCharge = require("./packing_charge.service");
const {
  PAYMENT_STATUS,
  SANDBOX_NOTICE,
  resolveProviderForTenant,
} = require("./payment_provider.service");

const GUEST_STATUSES = ["received", "preparing", "ready", "served", "cancelled"];
const EDITABLE_STATUSES = ["received", "preparing"];

/* -------------------------------------------------------------------------- */
/* Idempotency                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Store backed by the shared `idempotency_keys` table.
 *
 * Contract:
 *   claim(tenantId, scope, key) -> { state: "claimed" | "completed" | "in_progress", body?, statusCode? }
 *   complete(tenantId, scope, key, { body, statusCode })
 *   release(tenantId, scope, key)
 */
function createDbIdempotencyStore() {
  const parseBody = (raw) => {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "object") return raw;
    try {
      return JSON.parse(raw);
    } catch (error) {
      return null;
    }
  };

  return {
    async claim(tenantId, scope, key) {
      try {
        await query(
          `INSERT INTO idempotency_keys (tenant_id, scope, idempotency_key, locked_at, expires_at)
           VALUES (?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL 24 HOUR))`,
          [tenantId, scope, key]
        );
        return { state: "claimed" };
      } catch (error) {
        if (error.code !== "ER_DUP_ENTRY") throw error;
      }

      const row = await queryOne(
        `SELECT response_body, status_code, locked_at
           FROM idempotency_keys
          WHERE tenant_id = ? AND scope = ? AND idempotency_key = ?
          LIMIT 1`,
        [tenantId, scope, key]
      );

      if (!row) return { state: "claimed" };

      if (row.response_body !== null && row.response_body !== undefined) {
        return {
          state: "completed",
          body: parseBody(row.response_body),
          statusCode: row.status_code || 200,
        };
      }

      const lockedAt = row.locked_at ? new Date(row.locked_at) : null;
      const stale = lockedAt && Date.now() - lockedAt.getTime() > 60 * 1000;
      if (stale) {
        await query(
          `UPDATE idempotency_keys SET locked_at = NOW()
            WHERE tenant_id = ? AND scope = ? AND idempotency_key = ?`,
          [tenantId, scope, key]
        );
        return { state: "claimed" };
      }

      return { state: "in_progress" };
    },

    async complete(tenantId, scope, key, { body, statusCode = 200 } = {}) {
      await query(
        `UPDATE idempotency_keys
            SET response_body = ?, status_code = ?, locked_at = NOW(),
                expires_at = DATE_ADD(NOW(), INTERVAL 24 HOUR)
          WHERE tenant_id = ? AND scope = ? AND idempotency_key = ?`,
        [body === undefined ? null : JSON.stringify(body), statusCode, tenantId, scope, key]
      );
    },

    async release(tenantId, scope, key) {
      await query(
        `DELETE FROM idempotency_keys
          WHERE tenant_id = ? AND scope = ? AND idempotency_key = ? AND response_body IS NULL`,
        [tenantId, scope, key]
      );
    },
  };
}

const dbIdempotencyStore = createDbIdempotencyStore();

/**
 * Run `fn` at most once per (tenant, scope, key).
 *
 * @param {number} tenantId
 * @param {string} scope
 * @param {string|null} key
 * @param {() => Promise<any>} fn
 * @param {{store?: object}} [opts]
 * @returns {Promise<{replayed: boolean, result: any}>}
 */
async function runIdempotent(tenantId, scope, key, fn, { store = dbIdempotencyStore } = {}) {
  const idempotencyKey = key ? String(key).trim().slice(0, 191) : null;
  if (!idempotencyKey) {
    return { replayed: false, result: await fn() };
  }

  const claim = await store.claim(tenantId, scope, idempotencyKey);

  if (claim.state === "completed") {
    return { replayed: true, result: claim.body };
  }
  if (claim.state === "in_progress") {
    throw AppError.conflict(
      "REQUEST_IN_PROGRESS",
      "An identical request is already being processed"
    );
  }

  try {
    const result = await fn();
    await store.complete(tenantId, scope, idempotencyKey, { body: result, statusCode: 200 });
    return { replayed: false, result };
  } catch (error) {
    try {
      await store.release(tenantId, scope, idempotencyKey);
    } catch (releaseError) {
      console.error("[guest_order] could not release idempotency key:", releaseError.message);
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * @param {object} row
 * @param {object} [extras] derived fields (ETA) computed by the callers
 */
function mapOrder(row, extras = {}) {
  if (!row) return null;
  return {
    id: Number(row.id),
    date: row.date,
    delivery_type: row.delivery_type,
    customer_type: row.customer_type,
    customer_id: row.customer_id,
    customer_name: row.customer_name ?? null,
    pickup_time: row.pickup_time ?? null,
    table_id: row.table_id === null ? null : Number(row.table_id),
    status: row.status,
    payment_status: row.payment_status,
    order_source: row.order_source || "qr",
    session_token: row.session_token || null,
    subtotal: row.subtotal,
    tax_total: row.tax_total,
    service_charge: row.service_charge,
    total_amount: row.total_amount,
    currency: row.currency || "INR",
    subtotal_minor: pricing.toMinor(row.subtotal),
    tax_total_minor: pricing.toMinor(row.tax_total),
    service_charge_minor: pricing.toMinor(row.service_charge),
    total_minor: pricing.toMinor(row.total_amount),
    // FEA-03: promised-ready ETA derived from KOT batches (never persisted here).
    promised_ready_at: extras.promised_ready_at ?? row.promised_ready_at ?? null,
    eta_seconds: extras.eta_seconds ?? row.eta_seconds ?? null,
    eta_minutes: extras.eta_minutes ?? row.eta_minutes ?? null,
  };
}

/**
 * Derive the promised-ready ETA for a guest order from its KOT batches.
 *
 * Each open ticket contributes `sent_at + prep estimate + station backlog`,
 * reusing the KOT ETA formula; the order is ready when its slowest ticket
 * is ready. Returns null when the order has no kitchen tickets yet.
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @returns {Promise<null|{promised_ready_at: Date|null, eta_seconds: number|null, eta_minutes: number|null, open: number, ready: boolean}>}
 */
async function deriveEtaForOrder(tenantId, orderId) {
  const batches = await query(
    `SELECT id, station_id, status, sent_at, ready_at, prep_seconds_total
       FROM kot_batches
      WHERE tenant_id = ? AND order_id = ?
      ORDER BY sent_at ASC`,
    [tenantId, orderId]
  );
  if (!batches.length) return null;

  const openBatches = batches.filter((batch) => !batch.ready_at);
  if (!openBatches.length) {
    const maxReady = new Date(Math.max(...batches.map((batch) => new Date(batch.ready_at).getTime())));
    return { promised_ready_at: maxReady, eta_seconds: null, eta_minutes: null, open: 0, ready: true };
  }

  let kotService = null;
  try {
    kotService = require("./kot.service");
  } catch (error) {
    kotService = null;
  }

  let maxAt = null;
  for (const batch of openBatches) {
    const aheadRow = await queryOne(
      `SELECT COUNT(*) AS ahead FROM kot_batches
        WHERE tenant_id = ? AND station_id = ? AND status IN ('pending','preparing') AND sent_at < ?`,
      [tenantId, batch.station_id, batch.sent_at]
    );
    const ahead = Number(aheadRow?.ahead || 0);
    const avgRows = await query(
      `SELECT TIMESTAMPDIFF(SECOND, sent_at, ready_at) AS prep_seconds
         FROM kot_batches
        WHERE tenant_id = ? AND station_id = ? AND ready_at IS NOT NULL AND sent_at IS NOT NULL
        ORDER BY sent_at DESC LIMIT 50`,
      [tenantId, batch.station_id]
    );
    const values = avgRows
      .map((row) => Number(row.prep_seconds))
      .filter((value) => Number.isFinite(value) && value >= 0);
    const avgPrep = values.length
      ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length)
      : Number(batch.prep_seconds_total) || null;

    const eta = kotService && typeof kotService.computePromisedReadyAt === "function"
      ? kotService.computePromisedReadyAt({
          now: batch.sent_at || new Date(),
          prepSecondsTotal: batch.prep_seconds_total,
          pendingCount: ahead,
          avgPrepSeconds: avgPrep,
        })
      : {
          promised_ready_at: new Date(new Date(batch.sent_at).getTime() + Math.max(0, Number(batch.prep_seconds_total) || 0) * 1000),
          eta_seconds: Math.max(0, Number(batch.prep_seconds_total) || 0),
          eta_minutes: Math.ceil((Math.max(0, Number(batch.prep_seconds_total) || 0)) / 60),
        };

    if (!maxAt || eta.promised_ready_at.getTime() > maxAt.getTime()) maxAt = eta.promised_ready_at;
  }

  const etaSeconds = maxAt
    ? Math.max(0, Math.round((maxAt.getTime() - Date.now()) / 1000))
    : null;
  return {
    promised_ready_at: maxAt,
    eta_seconds: etaSeconds,
    eta_minutes: etaSeconds === null ? null : Math.max(1, Math.ceil(etaSeconds / 60)),
    open: openBatches.length,
    ready: false,
  };
}

/**
 * @param {object} row
 */
function mapOrderItem(row) {
  if (!row) return null;
  let addons = [];
  if (row.addons) {
    try {
      const parsed = typeof row.addons === "string" ? JSON.parse(row.addons) : row.addons;
      addons = Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      addons = [];
    }
  }
  return {
    id: Number(row.id),
    order_id: Number(row.order_id),
    item_id: row.item_id === null ? null : Number(row.item_id),
    variant_id: row.variant_id === null ? null : Number(row.variant_id),
    title: row.item_title,
    variant_title: row.variant_title,
    quantity: Number(row.quantity),
    unit_price: row.unit_price,
    price: row.price,
    line_total: row.line_total,
    tax_amount: row.tax_amount,
    tax_rate: row.tax_rate,
    tax_type: row.tax_type,
    notes: row.notes,
    status: row.status,
    addons,
  };
}

/**
 * Record a lifecycle event.
 * @param {number} tenantId
 * @param {object} event
 * @param {import('mysql2/promise').PoolConnection} [conn]
 */
async function recordOrderEvent(tenantId, event = {}, conn = null) {
  const sql = `INSERT INTO order_events
      (tenant_id, order_id, order_item_id, invoice_id, event_type, actor, actor_role,
       reason, before_data, after_data, request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const params = [
    tenantId,
    event.orderId ?? null,
    event.orderItemId ?? null,
    event.invoiceId ?? null,
    event.eventType,
    event.actor ?? null,
    event.actorRole ?? null,
    event.reason ?? null,
    event.before ? JSON.stringify(event.before) : null,
    event.after ? JSON.stringify(event.after) : null,
    event.requestId ?? null,
  ];

  if (conn) {
    await conn.execute(sql, params);
  } else {
    await query(sql, params);
  }
}

/**
 * Timeline of a guest order.
 * @param {number} tenantId
 * @param {number} orderId
 */
async function getOrderTimeline(tenantId, orderId) {
  const rows = await query(
    `SELECT id, event_type, actor, actor_role, reason, created_at
       FROM order_events
      WHERE tenant_id = ? AND order_id = ?
      ORDER BY id`,
    [tenantId, orderId]
  );

  return rows.map((row) => ({
    id: Number(row.id),
    status: row.event_type,
    event_type: row.event_type,
    actor: row.actor,
    actor_role: row.actor_role,
    reason: row.reason,
    at: row.created_at,
  }));
}

/**
 * Derive the current guest facing status from the timeline.
 * @param {object[]} timeline
 */
function deriveGuestStatus(timeline = []) {
  let status = "received";
  for (const entry of timeline) {
    if (GUEST_STATUSES.includes(entry.status)) status = entry.status;
  }
  return status;
}

/**
 * Phase 4: verify socket-room access for a guest order. A guest socket may
 * join `guest_order:<id>` only when its session token matches the order's
 * session token. Returns { tenantId } or null.
 *
 * @param {number|string} orderId
 * @param {string|null} sessionToken
 * @returns {Promise<{tenantId:number}|null>}
 */
async function verifyGuestOrderAccess(orderId, sessionToken) {
  if (!orderId || !sessionToken) return null;
  const order = await queryOne(
    "SELECT id, tenant_id, session_token FROM qr_orders WHERE id = ? LIMIT 1",
    [Number(orderId)]
  );
  if (!order || order.session_token !== String(sessionToken)) return null;
  return { tenantId: Number(order.tenant_id) };
}

/* -------------------------------------------------------------------------- */
/* Takeaway ordering (Phase 2)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Validate/normalise a takeaway pickup time.
 *
 * `null` (ASAP) is valid. A provided value must be an ISO-8601 date in the
 * future; anything else is a 400 so the guest never places a pickup order
 * for the past or with a malformed timestamp.
 *
 * @param {*} value ISO-8601 string, Date, or null/undefined
 * @param {Date} [now] injection seam for tests
 * @returns {Date|null}
 */
function normalizePickupTime(value, now = new Date()) {
  if (value === null || value === undefined || value === "") return null;
  let date = null;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === "string") {
    // Cheap ISO-8601 shape gate before parsing (Date.parse alone accepts
    // e.g. "Nov 6 2026"). Requires a leading YYYY-MM-DD.
    if (!/^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
      throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be an ISO-8601 date in the future");
    }
    date = new Date(value.trim());
  } else {
    throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be an ISO-8601 date in the future");
  }
  if (!date || Number.isNaN(date.getTime())) {
    throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be an ISO-8601 date in the future");
  }
  if (date.getTime() <= now.getTime()) {
    throw AppError.badRequest("INVALID_PICKUP_TIME", "Pickup time must be in the future (use null for ASAP)");
  }
  return date;
}

/**
 * Resolve + compute the takeaway packing charge on TOP of repriced totals.
 *
 * Mirrors the POS resolution (`pos.service` → `packing_charge.service
 * .resolveForCheckoutDB`): the flat/per-item base comes from
 * `store_details.packing_charge` (+ tenant flags), and the per-item override
 * from `menu_items.parcel_charge`. `priced.lines` carry no `parcel_charge`,
 * so it is loaded here with one `menu_items` lookup (minimal resolution).
 *
 * @param {number} tenantId
 * @param {{lines?: Array}} priced repriced cart
 * @param {boolean} [gstInclusive=false]
 * @returns {Promise<{applied:boolean, charge_minor:number, tax_minor:number, breakdown:Array, tax_rate:number, gst_inclusive:boolean}>}
 */
async function resolveTakeawayPacking(tenantId, priced = {}, gstInclusive = false) {
  const lines = Array.isArray(priced.lines) ? priced.lines : [];
  const parcelByItem = new Map();
  try {
    const itemIds = [...new Set(lines.map((l) => Number(l.item_id)).filter((n) => Number.isInteger(n) && n > 0))];
    if (itemIds.length) {
      const rows = await query(
        `SELECT id, parcel_charge FROM menu_items WHERE tenant_id = ? AND id IN (${itemIds.map(() => "?").join(",")})`,
        [tenantId, ...itemIds]
      );
      for (const row of rows || []) {
        parcelByItem.set(Number(row.id), row.parcel_charge === null || row.parcel_charge === undefined ? null : Number(row.parcel_charge));
      }
    }
  } catch (error) {
    // Never let the parcel lookup break the checkout path: fall back to
    // the tenant default (null override) — same semantics as the POS when
    // an item has no override.
    parcelByItem.clear();
  }

  return packingCharge.resolveForCheckoutDB(tenantId, {
    order_type: "takeaway",
    apply_toggle: true,
    items: lines.map((l) => ({
      item_id: l.item_id,
      quantity: l.quantity,
      parcel_charge: parcelByItem.has(Number(l.item_id)) ? parcelByItem.get(Number(l.item_id)) : null,
    })),
    gst_inclusive: gstInclusive === true,
  });
}

/**
 * Load an order and assert it belongs to the guest session.
 * @param {number} tenantId
 * @param {number} orderId
 * @param {string|null} sessionToken
 */
async function loadGuestOrder(tenantId, orderId, sessionToken) {
  const order = await queryOne(
    "SELECT * FROM qr_orders WHERE id = ? AND tenant_id = ? LIMIT 1",
    [orderId, tenantId]
  );
  if (!order) {
    throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");
  }
  if (sessionToken && order.session_token && order.session_token !== sessionToken) {
    throw AppError.forbidden("ORDER_FORBIDDEN", "This order belongs to a different session");
  }
  return order;
}

/* -------------------------------------------------------------------------- */
/* Place order                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Place a guest order.
 *
 * The cart is ALWAYS repriced on the server — the client never decides what a
 * dish costs.
 *
 * Takeaway (Phase 2): when `channel` is `takeaway`, the packing charge from
 * `packing_charge.service` is applied on TOP of the repriced totals and the
 * customer identity + pickup time are persisted on the order. `qr_orders`
 * has no packing column, so the charge is NOT stored as a column: it is
 * folded into `total_amount` (the payable) and recorded in the order-event
 * `after` payload (`meta.packing`) + the returned totals
 * (`totals.packing_charge_minor` / `totals.packing_tax_minor`).
 *
 * @param {number} tenantId
 * @param {object} params
 * @param {string} [params.channel] ordering channel (see MENU_CHANNELS)
 * @param {string|Date|null} [params.pickupTime] ISO-8601 future pickup time; null = ASAP
 * @returns {Promise<{order:object, totals:object, replayed:boolean}>}
 */
async function placeGuestOrder(tenantId, params = {}) {
  const {
    sessionToken = null,
    items = [],
    customer = {},
    tableId = null,
    idempotencyKey = null,
    clientRequestId = null,
    qrCode = null,
    source = "qr",
    allowNewSession = false,
    channel = null,
    pickupTime = params.pickup_time ?? null,
    store = dbIdempotencyStore,
  } = params;

  const key = idempotencyKey || clientRequestId;
  const scope = "guest.order";

  // B12 (8.9): a delivery checkout reprices against the delivery menu — the
  // channel-aware loader is injected into the repricer through its deps seam.
  const activeChannel = channel ? qrmenu.normalizeChannel(channel) : null;
  const isTakeaway = activeChannel === "takeaway";

  // Phase 2: the pickup time must be an ISO date in the future (or null for
  // ASAP); anything else is a 400 before any state changes.
  const pickupDate = normalizePickupTime(pickupTime);

  const repriceDeps = activeChannel
    ? {
        loadMenuData: (tenantId, requested, opts) =>
          qrmenu.loadChannelMenuData(tenantId, requested, { ...opts, channel: activeChannel }),
      }
    : undefined;

  const outcome = await runIdempotent(
    tenantId,
    scope,
    key,
    async () => {
      const session = await guestSession.createOrResumeSession(tenantId, {
        sessionToken,
        qrCode,
        tableId,
        createIfExpired: allowNewSession,
        guestName: customer?.name || null,
        guestPhone: customer?.phone || null,
      });

      const storeConfig = await qrmenu.getStoreConfig(tenantId);
      const currency = storeConfig.currency;

      const priced = await pricing.repriceCart(
        tenantId,
        {
          items,
          currency,
          serviceChargePercent: storeConfig.service_charge_percent,
        },
        repriceDeps
      );

      const resolvedTableId = tableId ?? session.table_id ?? null;
      const customerType = customer?.phone ? "CUSTOMER" : "WALKIN";
      const customerPhone = customer?.phone ? String(customer.phone).slice(0, 20) : null;
      const customerName = customer?.name ? String(customer.name).slice(0, 200) : null;

      // Phase 2 (takeaway): packing charge on TOP of the repriced totals.
      // `delivery_type='takeaway'` is the channel marker (qr_orders has no
      // channel column) so the takeaway board can union these orders.
      const deliveryType = isTakeaway ? "takeaway" : (params.deliveryType || null);
      let finalTotals = priced.totals;
      let packing = { applied: false, charge_minor: 0, tax_minor: 0, breakdown: [], tax_rate: 0 };
      if (isTakeaway) {
        packing = await resolveTakeawayPacking(tenantId, priced);
        const packingTaxMinor = packing.gst_inclusive ? 0 : (packing.tax_minor || 0);
        finalTotals = {
          ...priced.totals,
          packing_charge_minor: packing.charge_minor || 0,
          packing_tax_minor: packingTaxMinor,
          payable_total_minor:
            priced.totals.payable_total_minor + (packing.charge_minor || 0) + packingTaxMinor,
        };
      }

      const orderId = await withTransaction(async (conn) => {
        const [orderResult] = await conn.execute(
          `INSERT INTO qr_orders
             (delivery_type, customer_type, customer_id, table_id, status, payment_status,
              tenant_id, session_token, guest_session_id, client_request_id,
              subtotal, tax_total, service_charge, total_amount, currency, order_source,
              customer_name, pickup_time)
           VALUES (?, ?, ?, ?, 'created', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            deliveryType,
            customerType,
            customerPhone,
            resolvedTableId,
            tenantId,
            session.session_token,
            session.id,
            clientRequestId || null,
            pricing.toMajor(finalTotals.items_total_minor, currency),
            pricing.toMajor(finalTotals.tax_total_minor, currency),
            pricing.toMajor(finalTotals.service_charge_minor, currency),
            pricing.toMajor(finalTotals.payable_total_minor, currency),
            currency,
            source,
            customerName,
            pickupDate || null,
          ]
        );

        const newOrderId = orderResult.insertId;

        for (const line of priced.lines) {
          const unitMinor = line.unit_base_minor + line.unit_addon_minor;
          await conn.execute(
            `INSERT INTO qr_order_items
               (order_id, item_id, variant_id, price, quantity, notes, addons, tenant_id,
                item_title, variant_title, unit_price, line_total, tax_amount, tax_rate, tax_type)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              newOrderId,
              line.item_id,
              line.variant_id,
              pricing.toMajor(unitMinor, currency),
              line.quantity,
              line.notes,
              JSON.stringify(line.addons || []),
              tenantId,
              line.title,
              line.variant_title,
              pricing.toMajor(unitMinor, currency),
              pricing.toMajor(line.line_total_minor, currency),
              pricing.toMajor(line.tax_minor, currency),
              line.tax_rate,
              line.tax_type,
            ]
          );
        }

        await recordOrderEvent(
          tenantId,
          {
            orderId: newOrderId,
            eventType: "received",
            actor: customerName || "Guest",
            actorRole: "guest",
            after: {
              totals: finalTotals,
              meta: {
                channel: activeChannel || null,
                delivery_type: deliveryType,
                customer_name: customerName,
                pickup_time: pickupDate ? pickupDate.toISOString() : null,
                packing: {
                  applied: Boolean(packing.applied),
                  charge_minor: packing.charge_minor || 0,
                  tax_minor: packing.tax_minor || 0,
                  tax_rate: packing.tax_rate || 0,
                },
              },
            },
          },
          conn
        );

        if (customerPhone) {
          await conn.execute(
            `INSERT INTO customers (phone, name, tenant_id)
             VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE name = COALESCE(VALUES(name), name)`,
            [customerPhone, customerName || "Guest", tenantId]
          );
        }

        return newOrderId;
      });

      await guestSession.clearCart(tenantId, session.session_token, orderId);

      events.emit("order.created", {
        tenant_id: tenantId,
        order_id: orderId,
        source: "guest",
        totals: finalTotals,
      });
      events.emit("guest_order.created", {
        tenant_id: tenantId,
        order_id: orderId,
        table_id: resolvedTableId,
        session_token: session.session_token,
      });

      const order = await queryOne(
        "SELECT * FROM qr_orders WHERE id = ? AND tenant_id = ? LIMIT 1",
        [orderId, tenantId]
      );

      const moneyPayload = pricing.toMoneyPayload({ ...priced, totals: finalTotals, currency });
      if (isTakeaway) {
        // `qr_orders` has no packing column: the charge lives only in the
        // payable total + the order-event meta above. Surface it here too
        // so the guest/poller sees the same number it paid.
        moneyPayload.packing_charge = {
          applied: Boolean(packing.applied),
          charge_minor: packing.charge_minor || 0,
          tax_minor: packing.tax_minor || 0,
          tax_rate: packing.tax_rate || 0,
          charge_formatted: pricing.toMajor(packing.charge_minor || 0, currency),
        };
        moneyPayload.packing_charge_minor = packing.charge_minor || 0;
        moneyPayload.packing_tax_minor = packing.tax_minor || 0;
      }
      return {
        order: mapOrder(order),
        totals: moneyPayload,
        rejected: priced.rejected,
        session_token: session.session_token,
      };
    },
    { store }
  );

  return { ...outcome.result, replayed: outcome.replayed };
}

/* -------------------------------------------------------------------------- */
/* Read                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * @param {number} tenantId
 * @param {number} orderId
 * @param {string|null} sessionToken
 */
async function getGuestOrder(tenantId, orderId, sessionToken) {
  const order = await loadGuestOrder(tenantId, orderId, sessionToken);

  const itemRows = await query(
    "SELECT * FROM qr_order_items WHERE order_id = ? AND tenant_id = ? ORDER BY id",
    [orderId, tenantId]
  );
  const timeline = await getOrderTimeline(tenantId, orderId);

  // FEA-03: the guest sees a promised-ready ETA, not just a polling status.
  let eta = null;
  try {
    eta = await deriveEtaForOrder(tenantId, Number(orderId));
  } catch (error) {
    eta = null;
  }

  return {
    order: mapOrder(order, {
      promised_ready_at: eta ? eta.promised_ready_at : null,
      eta_seconds: eta ? eta.eta_seconds : null,
      eta_minutes: eta ? eta.eta_minutes : null,
    }),
    items: itemRows.map(mapOrderItem),
    timeline,
    status: deriveGuestStatus(timeline),
    promised_ready_at: eta ? eta.promised_ready_at : null,
    eta_seconds: eta ? eta.eta_seconds : null,
    eta_minutes: eta ? eta.eta_minutes : null,
  };
}

/**
 * Orders placed from a guest session.
 * @param {number} tenantId
 * @param {string} sessionToken
 */
async function listGuestOrders(tenantId, sessionToken) {
  const rows = await query(
    `SELECT * FROM qr_orders
      WHERE tenant_id = ? AND session_token = ?
      ORDER BY id DESC
      LIMIT 50`,
    [tenantId, sessionToken]
  );

  const orders = [];
  for (const row of rows) {
    const timeline = await getOrderTimeline(tenantId, Number(row.id));
    let eta = null;
    try {
      eta = await deriveEtaForOrder(tenantId, Number(row.id));
    } catch (error) {
      eta = null;
    }
    orders.push({
      ...mapOrder(row, {
        promised_ready_at: eta ? eta.promised_ready_at : null,
        eta_seconds: eta ? eta.eta_seconds : null,
        eta_minutes: eta ? eta.eta_minutes : null,
      }),
      status: deriveGuestStatus(timeline),
      timeline,
      promised_ready_at: eta ? eta.promised_ready_at : null,
      eta_seconds: eta ? eta.eta_seconds : null,
      eta_minutes: eta ? eta.eta_minutes : null,
    });
  }
  return orders;
}

/* -------------------------------------------------------------------------- */
/* Update / cancel                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Replace the items of a guest order (only before it is served).
 * @param {number} tenantId
 * @param {number} orderId
 * @param {string} sessionToken
 * @param {{items:Array, notes?:string|null}} payload
 */
async function updateGuestOrder(tenantId, orderId, sessionToken, payload = {}) {
  const order = await loadGuestOrder(tenantId, orderId, sessionToken);
  const timeline = await getOrderTimeline(tenantId, orderId);
  const status = deriveGuestStatus(timeline);

  if (!EDITABLE_STATUSES.includes(status)) {
    throw AppError.conflict(
      "ORDER_NOT_EDITABLE",
      `An order that is "${status}" can no longer be edited`
    );
  }

  const storeConfig = await qrmenu.getStoreConfig(tenantId);
  const currency = storeConfig.currency;

  const priced = await pricing.repriceCart(tenantId, {
    items: payload.items,
    currency,
    serviceChargePercent: storeConfig.service_charge_percent,
  });

  const before = {
    subtotal: order.subtotal,
    tax_total: order.tax_total,
    service_charge: order.service_charge,
    total_amount: order.total_amount,
  };

  await withTransaction(async (conn) => {
    await conn.execute(
      "DELETE FROM qr_order_items WHERE order_id = ? AND tenant_id = ?",
      [orderId, tenantId]
    );

    for (const line of priced.lines) {
      const unitMinor = line.unit_base_minor + line.unit_addon_minor;
      await conn.execute(
        `INSERT INTO qr_order_items
           (order_id, item_id, variant_id, price, quantity, notes, addons, tenant_id,
            item_title, variant_title, unit_price, line_total, tax_amount, tax_rate, tax_type)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          line.item_id,
          line.variant_id,
          pricing.toMajor(unitMinor, currency),
          line.quantity,
          line.notes,
          JSON.stringify(line.addons || []),
          tenantId,
          line.title,
          line.variant_title,
          pricing.toMajor(unitMinor, currency),
          pricing.toMajor(line.line_total_minor, currency),
          pricing.toMajor(line.tax_minor, currency),
          line.tax_rate,
          line.tax_type,
        ]
      );
    }

    await conn.execute(
      `UPDATE qr_orders
          SET subtotal = ?, tax_total = ?, service_charge = ?, total_amount = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        pricing.toMajor(priced.totals.items_total_minor, currency),
        pricing.toMajor(priced.totals.tax_total_minor, currency),
        pricing.toMajor(priced.totals.service_charge_minor, currency),
        pricing.toMajor(priced.totals.payable_total_minor, currency),
        orderId,
        tenantId,
      ]
    );

    await recordOrderEvent(
      tenantId,
      {
        orderId,
        eventType: "order.updated",
        actor: "Guest",
        actorRole: "guest",
        before,
        after: { totals: priced.totals },
      },
      conn
    );
  });

  events.emit("guest_order.updated", { tenant_id: tenantId, order_id: orderId });

  return getGuestOrder(tenantId, orderId, sessionToken);
}

/**
 * Cancel a guest order (only before it is served).
 * @param {number} tenantId
 * @param {number} orderId
 * @param {string} sessionToken
 * @param {{reason?:string|null}} [opts]
 */
async function cancelGuestOrder(tenantId, orderId, sessionToken, { reason = null } = {}) {
  const order = await loadGuestOrder(tenantId, orderId, sessionToken);
  const timeline = await getOrderTimeline(tenantId, orderId);
  const status = deriveGuestStatus(timeline);

  if (!EDITABLE_STATUSES.includes(status)) {
    throw AppError.conflict(
      "ORDER_NOT_CANCELLABLE",
      `An order that is "${status}" can no longer be cancelled`
    );
  }

  await withTransaction(async (conn) => {
    await conn.execute(
      "UPDATE qr_orders SET status = 'cancelled' WHERE id = ? AND tenant_id = ?",
      [orderId, tenantId]
    );
    await recordOrderEvent(
      tenantId,
      {
        orderId,
        eventType: "cancelled",
        actor: "Guest",
        actorRole: "guest",
        reason,
      },
      conn
    );
  });

  events.emit("guest_order.cancelled", { tenant_id: tenantId, order_id: orderId });
  return getGuestOrder(tenantId, orderId, sessionToken);
}

/* -------------------------------------------------------------------------- */
/* Status transitions (staff)                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Advance a guest order to the next stage.
 * @param {number} tenantId
 * @param {number} orderId
 * @param {string} status
 * @param {{actor?:string|null, actorRole?:string|null, reason?:string|null}} [opts]
 */
async function setGuestOrderStatus(tenantId, orderId, status, opts = {}) {
  if (!GUEST_STATUSES.includes(status)) {
    throw AppError.badRequest("INVALID_STATUS", `Unknown order status "${status}"`);
  }

  const order = await queryOne(
    "SELECT * FROM qr_orders WHERE id = ? AND tenant_id = ? LIMIT 1",
    [orderId, tenantId]
  );
  if (!order) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");

  const orderStatus = status === "served" ? "completed" : status === "cancelled" ? "cancelled" : "created";

  await withTransaction(async (conn) => {
    await conn.execute(
      "UPDATE qr_orders SET status = ? WHERE id = ? AND tenant_id = ?",
      [orderStatus, orderId, tenantId]
    );
    await recordOrderEvent(
      tenantId,
      {
        orderId,
        eventType: status,
        actor: opts.actor || null,
        actorRole: opts.actorRole || "staff",
        reason: opts.reason || null,
      },
      conn
    );
  });

  events.emit("guest_order.status_changed", {
    tenant_id: tenantId,
    order_id: orderId,
    status,
  });
  events.emit("order.status_changed", { tenant_id: tenantId, order_id: orderId, status });

  return getGuestOrder(tenantId, orderId, null);
}

/* -------------------------------------------------------------------------- */
/* Call waiter                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Guest asks for a waiter.
 * @param {number} tenantId
 * @param {{sessionToken?:string|null, tableId?:number|null, orderId?:number|null,
 *          note?:string|null, idempotencyKey?:string|null}} params
 */
async function callWaiter(tenantId, params = {}) {
  const {
    sessionToken = null,
    tableId = null,
    orderId = null,
    note = null,
    idempotencyKey = null,
    store = dbIdempotencyStore,
  } = params;

  const outcome = await runIdempotent(
    tenantId,
    "guest.call_waiter",
    idempotencyKey,
    async () => {
      let session = null;
      if (sessionToken) {
        session = await guestSession.requireSession(tenantId, sessionToken);
      }

      const resolvedTableId = tableId ?? session?.table_id ?? null;
      const table = resolvedTableId
        ? await queryOne(
            "SELECT id, table_title FROM store_tables WHERE id = ? AND tenant_id = ? LIMIT 1",
            [resolvedTableId, tenantId]
          )
        : null;

      const tableLabel = table?.table_title ? `Table ${table.table_title}` : "A table";

      await withTransaction(async (conn) => {
        if (orderId) {
          await recordOrderEvent(
            tenantId,
            {
              orderId,
              eventType: "call_waiter",
              actor: session?.guest_name || "Guest",
              actorRole: "guest",
              reason: note,
            },
            conn
          );
        }

        await conn.execute(
          `INSERT INTO notifications
             (tenant_id, recipient_username, recipient_role, type, severity, title, body,
              entity_type, entity_id)
           VALUES (?, NULL, 'staff', 'call_waiter', 'warning', ?, ?, ?, ?)`,
          [
            tenantId,
            `${tableLabel} called a waiter`,
            note ? String(note).slice(0, 250) : `${tableLabel} requested assistance.`,
            "store_table",
            resolvedTableId === null ? null : String(resolvedTableId),
          ]
        );
      });

      events.emit("guest.call_waiter", {
        tenant_id: tenantId,
        table_id: resolvedTableId,
        order_id: orderId,
        note,
      });

      return {
        ok: true,
        table_id: resolvedTableId,
        order_id: orderId,
        requested_at: new Date().toISOString(),
      };
    },
    { store }
  );

  return { ...outcome.result, replayed: outcome.replayed };
}

/* -------------------------------------------------------------------------- */
/* Hold / restore                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Park the current cart so the guest can come back to it later.
 * @param {number} tenantId
 * @param {{sessionToken:string, payload:Array, title?:string|null, idempotencyKey?:string|null}} params
 */
async function holdGuestOrder(tenantId, params = {}) {
  const { sessionToken, payload = [], title = null, idempotencyKey = null, store = dbIdempotencyStore } = params;

  const outcome = await runIdempotent(
    tenantId,
    "guest.hold",
    idempotencyKey,
    async () => {
      const session = await guestSession.requireSession(tenantId, sessionToken);
      const sanitized = guestSession.sanitizeCartPayload(payload);
      const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);

      const result = await query(
        `INSERT INTO held_orders
           (tenant_id, table_id, customer_id, title, payload, status, expires_at, created_by, session_token)
         VALUES (?, ?, ?, ?, ?, 'held', ?, ?, ?)`,
        [
          tenantId,
          session.table_id,
          session.guest_phone,
          title ? String(title).slice(0, 150) : null,
          JSON.stringify({ items: sanitized }),
          expiresAt,
          session.guest_name || "Guest",
          session.session_token,
        ]
      );

      return { held_order_id: Number(result.insertId), expires_at: expiresAt, items: sanitized };
    },
    { store }
  );

  return { ...outcome.result, replayed: outcome.replayed };
}

/**
 * Holds of a guest session.
 * @param {number} tenantId
 * @param {string} sessionToken
 */
async function listHeldOrders(tenantId, sessionToken) {
  const rows = await query(
    `SELECT id, title, payload, status, expires_at, created_at
       FROM held_orders
      WHERE tenant_id = ? AND session_token = ? AND status = 'held'
      ORDER BY id DESC
      LIMIT 20`,
    [tenantId, sessionToken]
  );

  return rows.map((row) => {
    let items = [];
    try {
      const parsed = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
      items = Array.isArray(parsed?.items) ? parsed.items : [];
    } catch (error) {
      items = [];
    }
    return {
      id: Number(row.id),
      title: row.title,
      items,
      status: row.status,
      expires_at: row.expires_at,
      created_at: row.created_at,
    };
  });
}

/**
 * Restore a hold back into the guest cart.
 * @param {number} tenantId
 * @param {number} heldOrderId
 * @param {string} sessionToken
 */
async function restoreHeldOrder(tenantId, heldOrderId, sessionToken) {
  const row = await queryOne(
    "SELECT * FROM held_orders WHERE id = ? AND tenant_id = ? AND session_token = ? LIMIT 1",
    [heldOrderId, tenantId, sessionToken]
  );
  if (!row) throw AppError.notFound("HELD_ORDER_NOT_FOUND", "Hold not found");
  if (row.status !== "held") {
    throw AppError.conflict("HOLD_NOT_ACTIVE", "This hold is no longer active");
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    await query(
      "UPDATE held_orders SET status = 'expired' WHERE id = ? AND tenant_id = ?",
      [heldOrderId, tenantId]
    );
    throw AppError.conflict("HOLD_EXPIRED", "This hold has expired");
  }

  let items = [];
  try {
    const parsed = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
    items = Array.isArray(parsed?.items) ? parsed.items : [];
  } catch (error) {
    items = [];
  }

  await withTransaction(async (conn) => {
    await conn.execute(
      "UPDATE held_orders SET status = 'restored', restored_at = NOW() WHERE id = ? AND tenant_id = ?",
      [heldOrderId, tenantId]
    );
    await conn.execute(
      `UPDATE guest_sessions
          SET cart_payload = ?, cart_updated_at = NOW(), last_seen_at = NOW()
        WHERE session_token = ? AND tenant_id = ?`,
      [JSON.stringify(items), sessionToken, tenantId]
    );
  });

  return { held_order_id: Number(heldOrderId), items };
}

/* -------------------------------------------------------------------------- */
/* Self-order checkout                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Public projection of a checkout row.
 * @param {object} row
 */
function mapCheckout(row) {
  if (!row) return null;
  const isSandbox = Number(row.is_sandbox) === 1;
  return {
    checkout_token: row.checkout_token,
    status: row.status,
    payment_status: row.payment_status || PAYMENT_STATUS.INITIATED,
    settlement_status: row.settlement_status || "pending",
    is_sandbox: isSandbox,
    gateway: row.gateway,
    gateway_payment_id: row.gateway_payment_id,
    total_amount: row.total_amount,
    total_minor: pricing.toMinor(row.total_amount),
    currency: row.currency,
    order_id: row.order_id === null ? null : Number(row.order_id),
    invoice_id: row.invoice_id === null ? null : Number(row.invoice_id),
    failure_reason: row.failure_reason,
    client_payload: row.client_payload,
    notice: isSandbox ? SANDBOX_NOTICE : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function loadCheckout(tenantId, checkoutToken) {
  const row = await queryOne(
    "SELECT * FROM self_order_checkouts WHERE tenant_id = ? AND checkout_token = ? LIMIT 1",
    [tenantId, String(checkoutToken || "")]
  );
  if (!row) throw AppError.notFound("CHECKOUT_NOT_FOUND", "Checkout not found");
  return row;
}

/**
 * Create a self-order checkout and its payment intent.
 *
 * The cart is repriced on the server; the amount sent to the gateway is the
 * server computed total, never a client supplied one.
 *
 * @param {number} tenantId
 * @param {{sessionToken?:string|null, items?:Array, idempotencyKey?:string|null,
 *          gateway?:string|null, qrCode?:string|null, tableId?:number|null, customer?:object}} params
 */
async function createSelfOrderCheckout(tenantId, params = {}) {
  const {
    sessionToken = null,
    items = [],
    idempotencyKey = null,
    gateway = null,
    qrCode = null,
    tableId = null,
    customer = {},
    channel = null,
    store = dbIdempotencyStore,
  } = params;

  const outcome = await runIdempotent(
    tenantId,
    "guest.checkout",
    idempotencyKey,
    async () => {
      const session = await guestSession.createOrResumeSession(tenantId, {
        sessionToken,
        qrCode,
        tableId,
        guestName: customer?.name || null,
        guestPhone: customer?.phone || null,
      });

      const storeConfig = await qrmenu.getStoreConfig(tenantId);
      const currency = storeConfig.currency;

      // B12 (8.9): the delivery checkout sees the delivery menu.
      const activeChannel = channel ? qrmenu.normalizeChannel(channel) : null;
      const repriceDeps = activeChannel
        ? {
            loadMenuData: (tenantIdInner, requested, opts) =>
              qrmenu.loadChannelMenuData(tenantIdInner, requested, { ...opts, channel: activeChannel }),
          }
        : undefined;

      const priced = await pricing.repriceCart(
        tenantId,
        {
          items,
          currency,
          serviceChargePercent: storeConfig.service_charge_percent,
        },
        repriceDeps
      );

      const resolved = await resolveProviderForTenant(
        tenantId,
        gateway ? { gateway } : {}
      );

      const intent = await resolved.provider.createPaymentIntent({
        amountMinor: priced.totals.payable_total_minor,
        currency,
        receipt: `guest_${session.id}_${Date.now()}`,
        notes: { tenant_id: String(tenantId), session_id: String(session.id) },
      });

      const checkoutToken = `co_${crypto.randomBytes(16).toString("hex")}`;

      try {
        await query(
          `INSERT INTO self_order_checkouts
             (tenant_id, session_token, table_id, checkout_token, idempotency_key, status,
              total_amount, currency, gateway, gateway_payment_id, payload,
              payment_status, settlement_status, is_sandbox, client_payload)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [
            tenantId,
            session.session_token,
            session.table_id,
            checkoutToken,
            idempotencyKey ? String(idempotencyKey).slice(0, 191) : null,
            pricing.toMajor(priced.totals.payable_total_minor, currency),
            currency,
            resolved.gateway,
            intent.intentId || null,
            JSON.stringify({
              requested_items: pricing.normalizeRequestedItems(items),
              totals: priced.totals,
            }),
            intent.status || PAYMENT_STATUS.INITIATED,
            resolved.sandbox ? 1 : 0,
            JSON.stringify(intent.clientPayload || {}),
          ]
        );
      } catch (insertError) {
        if (insertError.code !== "ER_DUP_ENTRY" || !idempotencyKey) throw insertError;

        // The key was already used by an earlier attempt: return that checkout
        // instead of creating (and paying for) a second one.
        const existing = await queryOne(
          "SELECT * FROM self_order_checkouts WHERE tenant_id = ? AND idempotency_key = ? LIMIT 1",
          [tenantId, String(idempotencyKey).slice(0, 191)]
        );
        if (!existing) throw insertError;

        return {
          checkout_token: existing.checkout_token,
          payment_status: existing.payment_status || PAYMENT_STATUS.INITIATED,
          settlement_status: existing.settlement_status || "pending",
          is_sandbox: Number(existing.is_sandbox) === 1,
          gateway: existing.gateway,
          mode: Number(existing.is_sandbox) === 1 ? "sandbox" : "live",
          totals: pricing.toMoneyPayload({ ...priced, currency }),
          client_payload: existing.client_payload || {},
          notice: Number(existing.is_sandbox) === 1 ? SANDBOX_NOTICE : null,
        };
      }

      events.emit("guest.checkout.created", {
        tenant_id: tenantId,
        checkout_token: checkoutToken,
        gateway: resolved.gateway,
        sandbox: resolved.sandbox,
      });

      return {
        checkout_token: checkoutToken,
        payment_status: intent.status || PAYMENT_STATUS.INITIATED,
        settlement_status: "pending",
        is_sandbox: resolved.sandbox,
        gateway: resolved.gateway,
        mode: resolved.mode,
        totals: pricing.toMoneyPayload({ ...priced, currency }),
        client_payload: intent.clientPayload || {},
        notice: resolved.sandbox ? SANDBOX_NOTICE : null,
      };
    },
    { store }
  );

  return { ...outcome.result, replayed: outcome.replayed };
}

/**
 * Read a checkout.
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function getSelfOrderCheckout(tenantId, checkoutToken) {
  return mapCheckout(await loadCheckout(tenantId, checkoutToken));
}

/**
 * Capture the payment of a checkout and import the order into the POS.
 * @param {number} tenantId
 * @param {string} checkoutToken
 * @param {{paymentId?:string|null, signature?:string|null}} [opts]
 */
async function confirmSelfOrderCheckout(tenantId, checkoutToken, opts = {}) {
  const checkout = await loadCheckout(tenantId, checkoutToken);

  if (checkout.payment_status === PAYMENT_STATUS.SETTLED && checkout.status === "imported") {
    return mapCheckout(checkout);
  }
  if (checkout.payment_status === PAYMENT_STATUS.INITIATED) {
    const resolved = await resolveProviderForTenant(tenantId, {
      gateway: checkout.gateway === "mock" ? "mock" : checkout.gateway,
    });
    const capture = await resolved.provider.capturePayment(
      opts.paymentId || checkout.gateway_payment_id,
      pricing.toMinor(checkout.total_amount)
    );

    const clientPayload = { ...(checkout.client_payload || {}) };
    if (opts.paymentId) clientPayload.payment_id = opts.paymentId;

    await query(
      `UPDATE self_order_checkouts
          SET payment_status = ?, status = 'paid', client_payload = ?, failure_reason = NULL
        WHERE tenant_id = ? AND checkout_token = ?`,
      [capture.status, JSON.stringify(clientPayload), tenantId, checkoutToken]
    );

    events.emit("payment.captured", {
      tenant_id: tenantId,
      checkout_token: checkoutToken,
      gateway: resolved.gateway,
      sandbox: resolved.sandbox,
      amount_minor: pricing.toMinor(checkout.total_amount),
    });
  }

  await importCheckoutToPos(tenantId, checkoutToken);
  return mapCheckout(await loadCheckout(tenantId, checkoutToken));
}

/**
 * Import a paid checkout into the POS (creates the QR order).
 *
 * A failure never loses the payment: the row is marked `failed` and can be
 * retried — this is the "paid but not in POS" recovery path.
 *
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function importCheckoutToPos(tenantId, checkoutToken) {
  const checkout = await loadCheckout(tenantId, checkoutToken);

  if (checkout.status === "imported" && checkout.order_id) {
    return mapCheckout(checkout);
  }
  if (checkout.payment_status === PAYMENT_STATUS.INITIATED) {
    throw AppError.conflict(
      "PAYMENT_NOT_CAPTURED",
      "The payment has not been captured yet — nothing can be imported into the POS"
    );
  }

  let payload = {};
  try {
    payload = typeof checkout.payload === "string" ? JSON.parse(checkout.payload) : checkout.payload || {};
  } catch (error) {
    payload = {};
  }

  try {
    const order = await placeGuestOrder(tenantId, {
      sessionToken: checkout.session_token,
      items: payload.requested_items || [],
      source: "self_order",
      idempotencyKey: `checkout:${checkoutToken}`,
      tableId: checkout.table_id,
      allowNewSession: true,
    });

    await query(
      `UPDATE self_order_checkouts
          SET status = 'imported', order_id = ?, failure_reason = NULL, retried_at = NOW()
        WHERE tenant_id = ? AND checkout_token = ?`,
      [order.order.id, tenantId, checkoutToken]
    );

    events.emit("self_order.imported", {
      tenant_id: tenantId,
      checkout_token: checkoutToken,
      order_id: order.order.id,
    });

    return mapCheckout(await loadCheckout(tenantId, checkoutToken));
  } catch (error) {
    await query(
      `UPDATE self_order_checkouts
          SET status = 'failed', failure_reason = ?, retried_at = NOW()
        WHERE tenant_id = ? AND checkout_token = ?`,
      [String(error.message || "Import failed").slice(0, 500), tenantId, checkoutToken]
    );
    events.emit("self_order.import_failed", {
      tenant_id: tenantId,
      checkout_token: checkoutToken,
      reason: error.message,
    });
    throw error;
  }
}

/**
 * Retry a failed POS import.
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function retryCheckoutImport(tenantId, checkoutToken) {
  const checkout = await loadCheckout(tenantId, checkoutToken);
  if (checkout.status !== "failed") {
    throw AppError.conflict("CHECKOUT_NOT_FAILED", "This checkout does not need a retry");
  }
  await query(
    `UPDATE self_order_checkouts SET status = 'paid', failure_reason = NULL WHERE tenant_id = ? AND checkout_token = ?`,
    [tenantId, checkoutToken]
  );

  await audit.record(
    {
      action: audit.ACTIONS.IMPORT,
      entity: "self_order_checkout",
      entity_id: checkoutToken,
      summary: "Guest checkout import retried",
    },
    { tenant_id: tenantId }
  );

  return importCheckoutToPos(tenantId, checkoutToken);
}

/**
 * Explicitly settle a captured payment (staff action — used by the sandbox
 * flow where no real gateway confirmation will ever arrive).
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function settleSelfOrderCheckout(tenantId, checkoutToken) {
  const checkout = await loadCheckout(tenantId, checkoutToken);

  if (checkout.payment_status === PAYMENT_STATUS.INITIATED) {
    throw AppError.conflict(
      "PAYMENT_NOT_CAPTURED",
      "The payment has not been captured yet"
    );
  }

  const resolved = await resolveProviderForTenant(tenantId, {
    gateway: checkout.gateway === "mock" ? "mock" : checkout.gateway,
  });
  const settlement = await resolved.provider.settlePayment(checkout.gateway_payment_id);

  await query(
    `UPDATE self_order_checkouts
        SET payment_status = ?, settlement_status = 'settled'
      WHERE tenant_id = ? AND checkout_token = ?`,
    [settlement.status, tenantId, checkoutToken]
  );

  events.emit("payment.settled", {
    tenant_id: tenantId,
    checkout_token: checkoutToken,
    gateway: resolved.gateway,
    sandbox: resolved.sandbox,
  });

  await audit.record(
    {
      action: audit.ACTIONS.PAYMENT,
      entity: "self_order_checkout",
      entity_id: checkoutToken,
      summary: "Guest checkout settled",
      meta: {
        gateway: resolved.gateway,
        sandbox: resolved.sandbox,
        amount_minor: pricing.toMinor(checkout.total_amount),
      },
    },
    { tenant_id: tenantId }
  );

  return mapCheckout(await loadCheckout(tenantId, checkoutToken));
}

/**
 * Handle a provider webhook.
 * @param {number} tenantId
 * @param {string} gatewayName
 * @param {{rawBody:string|Buffer, signature?:string|null, payload?:object}} event
 */
async function handlePaymentWebhook(tenantId, gatewayName, { rawBody, signature = null, payload = null } = {}) {
  const resolved = await resolveProviderForTenant(tenantId, { gateway: gatewayName });

  const verified = await resolved.provider.verifyWebhookSignature({ rawBody, signature });
  if (!verified) {
    throw AppError.unauthorized("INVALID_WEBHOOK_SIGNATURE", "Invalid webhook signature");
  }

  const eventName = payload?.event || "";
  const paymentId = payload?.payload?.payment?.entity?.id || payload?.payload?.order?.entity?.id || null;

  let checkout = null;
  if (paymentId) {
    checkout = await queryOne(
      `SELECT * FROM self_order_checkouts
        WHERE tenant_id = ? AND gateway = ?
          AND (gateway_payment_id = ? OR JSON_UNQUOTE(JSON_EXTRACT(client_payload, '$.payment_id')) = ?)
        LIMIT 1`,
      [tenantId, resolved.gateway, paymentId, paymentId]
    );
  }

  if (!checkout) {
    return { ok: true, matched: false, event: eventName };
  }

  if (eventName === "payment.captured" || eventName === "order.paid") {
    await query(
      `UPDATE self_order_checkouts
          SET payment_status = 'captured', settlement_status = 'settled', status = IF(status = 'pending', 'paid', status)
        WHERE tenant_id = ? AND checkout_token = ?`,
      [tenantId, checkout.checkout_token]
    );
    events.emit("payment.captured", {
      tenant_id: tenantId,
      checkout_token: checkout.checkout_token,
      gateway: resolved.gateway,
      sandbox: resolved.sandbox,
    });
  }

  if (eventName === "payment.failed" || eventName === "order.failed") {
    await query(
      `UPDATE self_order_checkouts
          SET payment_status = 'failed', failure_reason = 'Gateway reported a failed payment'
        WHERE tenant_id = ? AND checkout_token = ?`,
      [tenantId, checkout.checkout_token]
    );
  }

  return { ok: true, matched: true, event: eventName };
}

/**
 * Kitchen → guest ready push (FEA-03).
 *
 * When a KOT batch goes ready/served the guest order is advanced through the
 * existing `setGuestOrderStatus` path, which emits
 * `guest_order.status_changed` — the channel the guest clients poll today and
 * the one the socket bridge should forward. Failures never break the kitchen.
 */
function registerKotReadyBridge() {
  const bridge = async (payload, target) => {
    try {
      const tenantId = payload?.tenant_id ?? payload?.tenantId;
      const orderId = payload?.order_id ?? payload?.orderId;
      if (!tenantId || !orderId) return;
      const order = await queryOne(
        "SELECT * FROM qr_orders WHERE id = ? AND tenant_id = ? LIMIT 1",
        [orderId, tenantId]
      );
      if (!order) return;
      const timeline = await getOrderTimeline(tenantId, Number(orderId));
      const status = deriveGuestStatus(timeline);
      if (status === "ready" || status === "served" || status === "cancelled") return;
      await setGuestOrderStatus(tenantId, Number(orderId), target, {
        actor: "Kitchen",
        actorRole: "kitchen",
      });
    } catch (error) {
      console.error("[guest_order] kot ready bridge failed:", error.message);
    }
  };

  events.on("kot.ready", (payload) => bridge(payload, "ready"), {
    name: "guest-kot-ready-bridge",
  });
  events.on("kot.served", (payload) => bridge(payload, "served"), {
    name: "guest-kot-served-bridge",
  });
}

if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== "test") {
  registerKotReadyBridge();
}

module.exports = {
  GUEST_STATUSES,
  EDITABLE_STATUSES,
  createDbIdempotencyStore,
  runIdempotent,
  verifyGuestOrderAccess,
  placeGuestOrder,
  getGuestOrder,
  listGuestOrders,
  updateGuestOrder,
  cancelGuestOrder,
  setGuestOrderStatus,
  getOrderTimeline,
  deriveGuestStatus,
  deriveEtaForOrder,
  normalizePickupTime,
  resolveTakeawayPacking,
  registerKotReadyBridge,
  callWaiter,
  holdGuestOrder,
  listHeldOrders,
  restoreHeldOrder,
  recordOrderEvent,
  mapOrder,
  mapOrderItem,
  createSelfOrderCheckout,
  getSelfOrderCheckout,
  confirmSelfOrderCheckout,
  importCheckoutToPos,
  retryCheckoutImport,
  settleSelfOrderCheckout,
  handlePaymentWebhook,
  mapCheckout,
};

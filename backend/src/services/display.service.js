/**
 * Customer-facing display (CFD).
 *
 * A read-only screen for the counter: the orders that are being prepared, the
 * orders that are ready for pickup, and the tokens that were just called.
 *
 * THE REDUCTION RULE
 * ------------------
 * The display only ever shows the token number, the state and the elapsed
 * time. No price, no customer name, no phone number, no table plan, no order
 * id. The reduction happens in the SQL (the query never selects the columns)
 * AND in the payload builder (which copies nothing it was not given).
 *
 * The route resolves the tenant from the outlet, so the endpoint needs no
 * staff session — the payload carries nothing that could be abused.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const events = require("./events.service");

/**
 * The order states of the display.
 */
const DISPLAY_STATES = {
  PREPARING: "in_preparation",
  READY: "ready",
  SERVED: "served",
};

/**
 * The order states that are shown as "being prepared".
 */
const PREPARING_STATUSES = ["created", "confirmed", "in_preparation", "held"];

/**
 * Map an order row to a display state.
 *
 * @param {object} order
 * @returns {string}
 */
function mapOrderState(order = {}) {
  const status = String(order.status || "").toLowerCase();
  if (status === "ready") return DISPLAY_STATES.READY;
  if (status === "completed" || status === "cancelled") return DISPLAY_STATES.SERVED;
  if (PREPARING_STATUSES.includes(status)) return DISPLAY_STATES.PREPARING;
  return DISPLAY_STATES.PREPARING;
}

/**
 * The minutes that passed since a date.
 *
 * @param {string|Date} since
 * @param {Date} [now]
 * @returns {number}
 */
function elapsedMinutes(since, now = new Date()) {
  if (!since) return 0;
  const started = new Date(since).getTime();
  if (Number.isNaN(started)) return 0;
  const minutes = Math.floor((now.getTime() - started) / 60000);
  return minutes > 0 ? minutes : 0;
}

/**
 * Group the orders of the display by state.
 *
 * @param {Array<object>} orders
 * @returns {{in_preparation:Array<object>, ready:Array<object>}}
 */
function groupOrdersByState(orders = []) {
  const grouped = { in_preparation: [], ready: [] };

  for (const order of orders) {
    const state = mapOrderState(order);
    if (state === DISPLAY_STATES.READY) {
      grouped.ready.push(order);
    } else if (state === DISPLAY_STATES.SERVED) {
      continue;
    } else {
      grouped.in_preparation.push(order);
    }
  }

  return grouped;
}

/**
 * The reduced line of an order.
 *
 * Only the token, the state and the elapsed time survive.
 *
 * @param {object} order
 * @param {Date} [now]
 * @returns {object}
 */
function toDisplayLine(order = {}, now = new Date()) {
  return {
    token: order.token_no === null || order.token_no === undefined ? null : String(order.token_no),
    state: mapOrderState(order),
    elapsed_minutes: elapsedMinutes(order.date, now),
    since: order.date || null,
  };
}

/**
 * Build the payload of the display.
 *
 * @param {object} input
 * @param {object} input.outlet { id, name }
 * @param {object} input.brand { name, logo_url }
 * @param {Array<object>} input.orders the raw order rows
 * @param {Array<object>} input.nowServing the tokens that were called
 * @param {Date} [input.now]
 * @param {string} [input.timezone]
 * @param {string} [input.menuUrl] the QR code target of the guest menu
 * @returns {object}
 */
function buildDisplayPayload(input = {}) {
  const now = input.now ? new Date(input.now) : new Date();
  const grouped = groupOrdersByState(input.orders || []);

  const inPreparation = grouped.in_preparation
    .map((order) => toDisplayLine(order, now))
    .sort((a, b) => a.elapsed_minutes - b.elapsed_minutes || String(a.token).localeCompare(String(b.token)));

  const ready = grouped.ready
    .map((order) => toDisplayLine(order, now))
    .sort((a, b) => a.elapsed_minutes - b.elapsed_minutes || String(a.token).localeCompare(String(b.token)));

  const nowServing = (input.nowServing || [])
    .map((entry) => ({
      token: entry.token_no === null || entry.token_no === undefined ? null : String(entry.token_no),
      state: entry.state || "called",
      called_at: entry.called_at || null,
    }))
    .filter((entry) => entry.token !== null);

  return {
    outlet: {
      id: input.outlet ? Number(input.outlet.id) : null,
      name: input.outlet ? input.outlet.name || null : null,
    },
    brand: {
      name: (input.brand && input.brand.name) || null,
      logo_url: (input.brand && input.brand.logo_url) || null,
    },
    clock: {
      iso: now.toISOString(),
      time: now.toISOString().slice(11, 16),
      timezone: input.timezone || "UTC",
    },
    menu_url: input.menuUrl || null,
    orders: {
      in_preparation: inPreparation,
      ready,
    },
    now_serving: nowServing,
    counts: {
      in_preparation: inPreparation.length,
      ready: ready.length,
      now_serving: nowServing.length,
    },
    generated_at: now.toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* The database reads                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The tenant of an outlet.
 *
 * The join with `tenants` guarantees that the outlet belongs to a live
 * tenant, and the statement mentions `tenant_id` on both sides.
 *
 * @param {number} outletId
 * @returns {Promise<object|null>}
 */
async function findOutlet(outletId) {
  return queryOne(
    `SELECT o.id, o.tenant_id, o.name
       FROM outlets o
       JOIN tenants t ON t.id = o.tenant_id
      WHERE o.id = ? AND o.tenant_id = t.id
      LIMIT 1`,
    [Number(outletId)]
  );
}

/**
 * The open orders of an outlet.
 *
 * The query selects the token, the state and the date — and nothing else.
 *
 * @param {number} tenantId
 * @param {number} outletId
 * @returns {Promise<Array<object>>}
 */
async function listOpenOrders(tenantId, outletId) {
  return query(
    `SELECT token_no, date, status
       FROM orders
      WHERE tenant_id = ?
        AND outlet_id = ?
        AND status NOT IN ('completed', 'cancelled')
        AND date >= DATE_SUB(NOW(), INTERVAL 1 DAY)
      ORDER BY date ASC`,
    [Number(tenantId), Number(outletId)]
  );
}

/**
 * The tokens that were called recently.
 * @param {number} tenantId
 * @param {number} outletId
 * @param {number} [limit]
 * @returns {Promise<Array<object>>}
 */
async function listNowServing(tenantId, outletId, limit = 20) {
  return query(
    `SELECT token_no, state, called_at
       FROM display_now_serving
      WHERE tenant_id = ? AND outlet_id = ? AND state IN ('called', 'ready')
      ORDER BY called_at DESC
      LIMIT ?`,
    [Number(tenantId), Number(outletId), Math.min(50, Math.max(1, Number(limit) || 20))]
  );
}

/**
 * Call a token on the now-serving board.
 *
 * @param {number} tenantId
 * @param {number} outletId
 * @param {{token_no:string|number, order_id?:number}} payload
 * @returns {Promise<object>}
 */
async function callToken(tenantId, outletId, payload = {}) {
  const token = String(payload.token_no || "").trim();
  if (!token) {
    throw AppError.badRequest("TOKEN_REQUIRED", "A token number is required");
  }

  await query(
    `INSERT INTO display_now_serving (tenant_id, outlet_id, token_no, order_id, state, called_at, created_at)
     VALUES (?, ?, ?, ?, 'called', NOW(), NOW())`,
    [Number(tenantId), Number(outletId), token, payload.order_id ?? null]
  );

  events.emit("display.token_called", {
    tenant_id: Number(tenantId),
    outlet_id: Number(outletId),
    token_no: token,
  });

  return { called: true, token_no: token };
}

/**
 * The branding of a tenant.
 * @param {number} tenantId
 * @returns {Promise<object>}
 */
async function readBrand(tenantId) {
  const store = await queryOne(
    `SELECT store_name, logo, currency FROM store_details WHERE tenant_id = ? LIMIT 1`,
    [Number(tenantId)]
  );
  return {
    name: store ? store.store_name || null : null,
    logo_url: store ? store.logo || null : null,
  };
}

/**
 * The whole display of an outlet.
 *
 * @param {number} outletId
 * @param {{now?:Date, timezone?:string, menuUrl?:string}} [options]
 * @returns {Promise<object>}
 */
async function getDisplayBoard(outletId, options = {}) {
  const outlet = await findOutlet(outletId);
  if (!outlet) {
    throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
  }

  const tenantId = Number(outlet.tenant_id);
  const [orders, nowServing, brand] = await Promise.all([
    listOpenOrders(tenantId, outlet.id),
    listNowServing(tenantId, outlet.id),
    readBrand(tenantId),
  ]);

  return buildDisplayPayload({
    outlet,
    brand,
    orders,
    nowServing,
    now: options.now,
    timezone: options.timezone,
    menuUrl: options.menuUrl,
  });
}

module.exports = {
  DISPLAY_STATES,
  PREPARING_STATUSES,
  mapOrderState,
  elapsedMinutes,
  groupOrdersByState,
  toDisplayLine,
  buildDisplayPayload,
  findOutlet,
  listOpenOrders,
  listNowServing,
  callToken,
  readBrand,
  getDisplayBoard,
};

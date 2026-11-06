/**
 * Guest "now serving" token board (backlog 6.15).
 *
 * A public screen for takeaway / counter orders: the tokens that are READY and
 * the tokens that are still BEING PREPARED. The access key is the outlet's
 * public display token (`outlets.display_token`, see the 033 migration), so the
 * board URL can be put on a wall screen without a staff session.
 *
 * THE REDUCTION RULE — reused from `display.service.js` (B6):
 * the payload carries the token, the state and the elapsed time only. No
 * price, no customer name, no phone, no order id. The reduction happens in
 * the SQL (the columns are never selected) and in the payload builder.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const displayService = require("./display.service");

/** The refresh hint for the screen (ms). */
const REFRESH_INTERVAL_MS = 5000;

/* -------------------------------------------------------------------------- */
/* Access                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Resolve an outlet by its public display token.
 * @param {string} token
 * @returns {Promise<object|null>} { id, tenant_id, name }
 */
async function findOutletByDisplayToken(token) {
  const clean = String(token || "").trim();
  if (!clean) return null;
  return queryOne(
    `SELECT o.id, o.tenant_id, o.name
       FROM outlets o
       JOIN tenants t ON t.id = o.tenant_id
      WHERE o.display_token = ? AND o.tenant_id = t.id
      LIMIT 1`,
    [clean]
  );
}

/**
 * The outlet for a board request — by display token, or (staff screens) by id.
 * @param {{outletId?:number, token?:string}} ref
 */
async function requireOutletForBoard(ref = {}) {
  if (ref.token) {
    const outlet = await findOutletByDisplayToken(ref.token);
    if (!outlet) {
      throw AppError.unauthorized("BOARD_TOKEN_INVALID", "This board link is not valid");
    }
    if (ref.outletId && Number(outlet.id) !== Number(ref.outletId)) {
      throw AppError.forbidden("BOARD_OUTLET_MISMATCH", "This board link belongs to another outlet");
    }
    return outlet;
  }
  if (ref.outletId) {
    const outlet = await displayService.findOutlet(Number(ref.outletId));
    if (!outlet) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
    return outlet;
  }
  throw AppError.badRequest("BOARD_ACCESS_REQUIRED", "A board token or an outlet id is required");
}

/* -------------------------------------------------------------------------- */
/* Payload (pure — unit tested)                                                */
/* -------------------------------------------------------------------------- */

/**
 * The reduced line of the token board. Reuses the display reduction
 * (`display.toDisplayLine`) and strips everything but token / state / time.
 *
 * @param {object} order an order row reduced to { token_no, date, status }
 * @param {Date} [now]
 * @returns {{token:string, state:string, elapsed_minutes:number}|null}
 */
function toTokenLine(order = {}, now = new Date()) {
  const line = displayService.toDisplayLine(order, now);
  if (line.token === null) return null;
  return {
    token: line.token,
    state: line.state,
    elapsed_minutes: line.elapsed_minutes,
  };
}

/**
 * Build the token board payload.
 *
 * @param {object} input
 * @param {object} input.outlet { id, name }
 * @param {object} input.brand { name, logo_url }
 * @param {Array<object>} input.orders rows reduced to { token_no, date, status }
 * @param {Array<object>} [input.nowServing] rows { token_no, state, called_at }
 * @param {Date} [input.now]
 * @returns {object}
 */
function buildTokenBoardPayload(input = {}) {
  const now = input.now ? new Date(input.now) : new Date();
  const orders = input.orders || [];

  const ready = [];
  const preparing = [];

  for (const order of orders) {
    const line = toTokenLine(order, now);
    if (!line) continue;
    if (line.state === displayService.DISPLAY_STATES.READY) ready.push(line);
    else if (line.state === displayService.DISPLAY_STATES.SERVED) continue;
    else preparing.push(line);
  }

  // Ready tokens: oldest first (serve them before they go cold).
  ready.sort((a, b) => b.elapsed_minutes - a.elapsed_minutes || String(a.token).localeCompare(String(b.token)));
  // Preparing tokens: longest waiting first.
  preparing.sort((a, b) => b.elapsed_minutes - a.elapsed_minutes || String(a.token).localeCompare(String(b.token)));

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
    ready,
    preparing: preparing.map((line) => line.token),
    preparing_detail: preparing,
    now_serving: nowServing,
    counts: {
      ready: ready.length,
      preparing: preparing.length,
      now_serving: nowServing.length,
    },
    refresh_interval_ms: REFRESH_INTERVAL_MS,
    clock: {
      iso: now.toISOString(),
      time: now.toISOString().slice(11, 16),
    },
    generated_at: now.toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* The board                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The open takeaway / counter orders of an outlet.
 *
 * The query selects the token, the state and the date — nothing else (the
 * reduction rule of `display.service.js`).
 *
 * @param {number} tenantId
 * @param {number} outletId
 */
async function listOpenCounterOrders(tenantId, outletId) {
  return query(
    `SELECT token_no, date, status
       FROM orders
      WHERE tenant_id = ?
        AND outlet_id = ?
        AND (order_type IN ('takeaway', 'counter') OR delivery_type IN ('takeaway', 'pickup'))
        AND status NOT IN ('completed', 'cancelled')
        AND date >= DATE_SUB(NOW(), INTERVAL 1 DAY)
      ORDER BY date ASC`,
    [Number(tenantId), Number(outletId)]
  );
}

/**
 * The whole board of an outlet.
 *
 * @param {{outletId?:number, token?:string}} ref how the board is addressed
 * @param {{now?:Date}} [options]
 */
async function getTokenBoard(ref = {}, options = {}) {
  const outlet = await requireOutletForBoard(ref);
  const tenantId = Number(outlet.tenant_id);

  const [orders, nowServing, brand] = await Promise.all([
    listOpenCounterOrders(tenantId, outlet.id),
    displayService.listNowServing(tenantId, outlet.id),
    displayService.readBrand(tenantId),
  ]);

  return buildTokenBoardPayload({
    outlet,
    brand,
    orders,
    nowServing,
    now: options.now,
  });
}

module.exports = {
  REFRESH_INTERVAL_MS,
  findOutletByDisplayToken,
  requireOutletForBoard,
  toTokenLine,
  buildTokenBoardPayload,
  listOpenCounterOrders,
  getTokenBoard,
};

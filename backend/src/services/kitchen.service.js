const { getMySqlPromiseConnection } = require("../config/mysql.db")

/**
 * Kitchen service.
 *
 * LEGACY (flat) API - kept for backward compatibility with the original KDS
 * screen: `getKitchenOrdersDB` returns every open order with its items.
 *
 * STATION AWARE API - the KDS board: tickets are split per station, carry
 * elapsed timers, wait thresholds and prep-time analytics.
 */

const kotService = require("./kot.service");
const stationService = require("./station.service");

exports.getKitchenOrdersDB = async (tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {

    const sql = `
    SELECT
      o.id,
      o.date,
      o.delivery_type,
      o.customer_type,
      o.customer_id,
      c. \`name\` AS customer_name,
      o.table_id,
      st.table_title,
      st. \`floor\`,
      o.status,
      o.payment_status,
      o.token_no
    FROM
      orders o
      LEFT JOIN customers c ON o.customer_id = c.phone AND c.tenant_id = o.tenant_id
      LEFT JOIN store_tables st ON o.table_id = st.id
    WHERE
      date >= DATE_SUB(NOW(), INTERVAL 1 DAY)
      AND date <= DATE_ADD(NOW(), INTERVAL 1 DAY)
      AND o.status NOT IN ('completed', 'cancelled')
      AND o.tenant_id = ?
    `;

    const [kitchenOrders] = await conn.query(sql, [tenantId]);

    let kitchenOrdersItems = [];
    let addons = [];

    if(kitchenOrders.length > 0) {
      const orderIds = kitchenOrders.map(o=>o.id);
      const orderPlaceholders = orderIds.map(() => "?").join(",");
      const sql2 = `
      SELECT
        oi.id,
        oi.order_id,
        oi.item_id,
        mi.title AS item_title,
        oi.variant_id,
        miv.title as variant_title,
        oi.quantity,
        oi.status,
        oi.date,
        oi.addons,
        oi.notes
      FROM
        order_items oi
        LEFT JOIN menu_items mi ON oi.item_id = mi.id
        LEFT join menu_item_variants miv ON oi.item_id = miv.item_id AND oi.variant_id = miv.id

      WHERE oi.order_id IN (${orderPlaceholders})
        AND oi.tenant_id = ?
      `
      const [kitchenOrdersItemsResult] = await conn.query(sql2, [...orderIds, tenantId]);
      kitchenOrdersItems = kitchenOrdersItemsResult;

      const addonIdSet = new Set();
      kitchenOrdersItems.forEach((o) => {
        let parsed = [];
        try { parsed = o.addons ? JSON.parse(o.addons) : []; } catch (e) { parsed = []; }
        (Array.isArray(parsed) ? parsed : []).forEach((id) => addonIdSet.add(Number(id)));
      });
      const addonIds = [...addonIdSet].filter((id) => Number.isInteger(id) && id > 0);
      if (addonIds.length > 0) {
        const addonPlaceholders = addonIds.map(() => "?").join(",");
        const [addonsResult] = await conn.query(
          `SELECT id, item_id, title FROM menu_item_addons WHERE tenant_id = ? AND id IN (${addonPlaceholders});`,
          [tenantId, ...addonIds]
        );
        addons = addonsResult;
      } else {
        addons = [];
      }
    }

    return {
      kitchenOrders,
      kitchenOrdersItems,
      addons
    }

  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

exports.updateOrderItemStatusDB = async (orderItemId, status, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    // tenant_id MUST be part of the predicate: without it any tenant could
    // mutate another tenant's order items.
    const sql = `
    UPDATE order_items SET
    status = ?
    WHERE id = ?
      AND tenant_id = ?
    `;

    const [result] = await conn.query(sql, [status, orderItemId, tenantId]);
    if (!result || result.affectedRows === 0) {
      const error = new Error("Order item not found");
      error.code = "ORDER_ITEM_NOT_FOUND";
      throw error;
    }
    return result;
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

/**
 * The station aware KDS board.
 *
 * Tickets are grouped per station so a chef only sees their own tickets, and
 * every ticket carries its elapsed time plus the wait level (normal / warn /
 * critical) derived from the kitchen display settings.
 *
 * @param {number} tenantId
 * @param {object} [filters]
 * @param {number} [filters.stationId] only one station
 * @param {boolean} [filters.includeClosed]
 * @returns {Promise<{stations: Array, settings: object, totals: object}>}
 */
exports.getKdsBoardDB = async (tenantId, filters = {}) => {
  const [stations, batches, settings] = await Promise.all([
    stationService.listStations(tenantId),
    kotService.listBatches(tenantId, filters),
    kotService.getDisplaySettings(tenantId, filters.stationId || null),
  ]);

  const byStation = new Map();
  for (const station of stations) {
    byStation.set(Number(station.id), {
      id: station.id,
      name: station.name,
      code: station.code,
      color: station.color,
      is_bar: station.is_bar,
      made_on_send: station.made_on_send,
      tickets: [],
    });
  }

  for (const batch of batches) {
    const key = Number(batch.station_id);
    if (!byStation.has(key)) {
      byStation.set(key, {
        id: key,
        name: batch.station_name || `Station ${key}`,
        code: batch.station_code || null,
        color: batch.station_color || null,
        is_bar: batch.is_bar,
        made_on_send: batch.made_on_send,
        tickets: [],
      });
    }
    byStation.get(key).tickets.push(batch);
  }

  const grouped = [...byStation.values()].filter((station) => {
    if (filters.stationId) return Number(station.id) === Number(filters.stationId);
    return station.tickets.length > 0 || !filters.hideEmptyStations;
  });

  const totals = {
    tickets: batches.length,
    pending: batches.filter((b) => b.status === "pending").length,
    preparing: batches.filter((b) => b.status === "preparing").length,
    ready: batches.filter((b) => b.status === "ready").length,
    rush: batches.filter((b) => b.priority === "rush").length,
    warn: batches.filter((b) => b.wait_level === "warn").length,
    critical: batches.filter((b) => b.wait_level === "critical").length,
  };

  // Multi-stage prep workflows (opt-in): attach per-item stage state. Tenants
  // without stage routes get no stage rows and see exactly the data above.
  try {
    const prepStages = require("./prep_stage.service");
    await prepStages.attachStageState(tenantId, batches);
    const stages = await prepStages.listStages(tenantId).catch(() => []);
    const stageBoard = prepStages.groupTicketsByStage(batches, stages);
    return {
      stations: grouped,
      settings,
      totals,
      stages,
      stage_board: stageBoard,
      uses_prep_stages: stageBoard.some((bucket) => bucket.tickets.length > 0),
    };
  } catch (error) {
    // Stage tables missing / driver absent: the plain board still works.
    return { stations: grouped, settings, totals, stages: [], stage_board: [], uses_prep_stages: false };
  }
};

/**
 * Average prep time + per station counters.
 */
exports.getKdsAnalyticsDB = async (tenantId, filters = {}) => {
  return kotService.getAnalytics(tenantId, filters);
};

/**
 * Station throughput (count + avg + p50 + p95 prep time per station).
 */
exports.getStationThroughputDB = async (tenantId, filters = {}) => {
  return kotService.getStationThroughput(tenantId, filters);
};

/**
 * "All dishes" tally for the kitchen.
 */
exports.getKdsTallyDB = async (tenantId, filters = {}) => {
  return kotService.getDishTally(tenantId, filters);
};

/**
 * KDS display settings.
 */
exports.getKdsSettingsDB = async (tenantId, stationId) => {
  return kotService.getDisplaySettings(tenantId, stationId || null);
};

/**
 * Update the KDS display settings.
 */
exports.updateKdsSettingsDB = async (tenantId, stationId, data) => {
  return kotService.updateDisplaySettings(tenantId, stationId || null, data);
};

/**
 * Route registration note.
 *
 * The kitchen / KOT / printing routers are mounted explicitly in `src/app.js`.
 * Do NOT auto-mount from a service module: requiring `src/app.js` from here
 * creates a circular import and splicing the Express router stack is fragile.
 * The KDS endpoints live on the kitchen router itself (see `src/routes/kitchen.routes.js`).
 */

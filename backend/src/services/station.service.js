/**
 * Kitchen stations + dish routing.
 *
 * A station is a physical prep point (grill, tandoor, salad, bar ...).
 * `dish_station_routes` maps a menu item to one or more stations with a
 * priority and an optional prep-time estimate. Items without an explicit route
 * fall back to the tenant default station (food or bar).
 *
 * The DB layer is required lazily so the pure routing helpers in this module
 * stay unit-testable without a MySQL driver present.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/** Category names that identify a beverage counter. */
const BEVERAGE_CATEGORY_PATTERN =
  /bar|beverage|beverages|drink|drinks|juice|juices|milk|coffee|tea|cocktail|mocktail|wine|beer|smoothie/i;

/**
 * Pure: pick the stations that prepare each item.
 *
 * @param {Array<{id: number, menuItemId: number, isBeverage?: boolean}>} items
 * @param {object} context
 * @param {Object<string, Array<{stationId: number, priority: number, prepSeconds: number|null}>>} context.routesByItem
 *        explicit routes keyed by menu item id
 * @param {{id: number}|null} context.defaultFoodStation
 * @param {{id: number}|null} context.defaultBarStation
 * @returns {Array<{itemId: number, menuItemId: number, stations: Array<{stationId: number, priority: number, prepSeconds: number|null, fallback: boolean}>}>}
 */
function resolveItemStations(items, context = {}) {
  const routesByItem = context.routesByItem || {};
  const defaultFood = context.defaultFoodStation || null;
  const defaultBar = context.defaultBarStation || null;

  return (items || []).map((item) => {
    const explicit = routesByItem[item.menuItemId] || routesByItem[String(item.menuItemId)] || [];
    if (explicit.length) {
      const stations = explicit
        .slice()
        .sort((a, b) => (a.priority || 0) - (b.priority || 0) || a.stationId - b.stationId)
        .map((route) => ({
          stationId: route.stationId,
          priority: route.priority === undefined || route.priority === null ? 100 : route.priority,
          prepSeconds: route.prepSeconds === undefined ? null : route.prepSeconds,
          fallback: false,
        }));
      return { itemId: item.id, menuItemId: item.menuItemId, stations };
    }

    const fallbackStation = item.isBeverage ? defaultBar : defaultFood;
    if (!fallbackStation) {
      return { itemId: item.id, menuItemId: item.menuItemId, stations: [] };
    }
    return {
      itemId: item.id,
      menuItemId: item.menuItemId,
      stations: [
        {
          stationId: fallbackStation.id,
          priority: 100,
          prepSeconds: fallbackStation.defaultPrepSeconds === undefined ? null : fallbackStation.defaultPrepSeconds,
          fallback: true,
        },
      ],
    };
  });
}

/**
 * Pure: group routed items into one batch per station.
 *
 * @param {Array} items order items ({id, menuItemId, quantity, ...})
 * @param {Array} routed output of resolveItemStations
 * @returns {Array<{stationId: number, items: Array<object>, prepSecondsTotal: number}>}
 */
function groupItemsByStation(items, routed) {
  const byStation = new Map();

  for (const entry of routed || []) {
    const source = (items || []).find((item) => item.id === entry.itemId);
    if (!source) continue;
    for (const station of entry.stations || []) {
      const bucket = byStation.get(station.stationId) || {
        stationId: station.stationId,
        items: [],
        prepSecondsTotal: 0,
      };
      bucket.items.push({
        ...source,
        prepSeconds: station.prepSeconds,
        viaFallback: station.fallback,
      });
      if (Number.isFinite(station.prepSeconds) && station.prepSeconds > 0) {
        bucket.prepSecondsTotal += Math.round(station.prepSeconds * (Number(source.quantity) || 1));
      }
      byStation.set(station.stationId, bucket);
    }
  }

  return [...byStation.values()].sort((a, b) => a.stationId - b.stationId);
}

/**
 * Run a query against either the pool or a transaction connection.
 * `pool.query()` resolves to rows, `conn.query()` resolves to [rows, fields].
 * @param {object} runner
 * @param {string} sql
 * @param {Array} params
 * @returns {Promise<Array>}
 */
async function runQuery(runner, sql, params = []) {
  const result = await runner.query(sql, params);
  if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0])) return result[0];
  return result;
}

const STATION_COLUMNS = `
  id, tenant_id, outlet_id, name, code, description, color, is_bar, made_on_send,
  is_default, is_active, sort_order, default_prep_seconds, created_at, updated_at
`;

/**
 * List stations for a tenant.
 * @param {number} tenantId
 * @param {object} [options]
 * @param {boolean} [options.includeInactive=false]
 */
async function listStations(tenantId, options = {}) {
  const { query } = db();
  const params = [tenantId];
  let sql = `SELECT ${STATION_COLUMNS} FROM kitchen_stations WHERE tenant_id = ?`;
  if (!options.includeInactive) sql += " AND is_active = 1";
  sql += " ORDER BY sort_order ASC, name ASC";
  const rows = await query(sql, params);
  return rows.map(mapStation);
}

/**
 * @param {number} tenantId
 * @param {number} stationId
 */
async function getStation(tenantId, stationId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT ${STATION_COLUMNS} FROM kitchen_stations WHERE id = ? AND tenant_id = ?`,
    [stationId, tenantId]
  );
  if (!row) throw AppError.notFound("STATION_NOT_FOUND", "Kitchen station not found");
  return mapStation(row);
}

/**
 * Normalise a station row (mysql2 returns TINYINT as number, but be safe).
 */
function mapStation(row) {
  return {
    ...row,
    is_bar: Number(row.is_bar) ? 1 : 0,
    made_on_send: Number(row.made_on_send) ? 1 : 0,
    is_default: Number(row.is_default) ? 1 : 0,
    is_active: Number(row.is_active) ? 1 : 0,
  };
}

/**
 * Create a station. Enforces "one default station per kind" (food / bar).
 * @param {number} tenantId
 * @param {object} data
 * @param {string} [createdBy]
 */
async function createStation(tenantId, data, createdBy) {
  const { withTransaction } = db();
  const name = String(data.name || "").trim();
  const code = String(data.code || "").trim().toUpperCase();
  if (!name) throw AppError.badRequest("STATION_NAME_REQUIRED", "Station name is required");
  if (!code) throw AppError.badRequest("STATION_CODE_REQUIRED", "Station code is required");

  return withTransaction(async (conn) => {
    const [dupe] = await conn.query(
      `SELECT id FROM kitchen_stations WHERE tenant_id = ? AND code = ?`,
      [tenantId, code]
    );
    if (dupe.length) {
      throw AppError.conflict("STATION_CODE_EXISTS", "A station with this code already exists");
    }

    const isDefault = data.is_default ? 1 : 0;
    const isBar = data.is_bar ? 1 : 0;

    if (isDefault) {
      await conn.query(
        `UPDATE kitchen_stations SET is_default = 0 WHERE tenant_id = ? AND is_bar = ?`,
        [tenantId, isBar]
      );
    }

    const [result] = await conn.query(
      `INSERT INTO kitchen_stations
        (tenant_id, outlet_id, name, code, description, color, is_bar, made_on_send,
         is_default, is_active, sort_order, default_prep_seconds, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        data.outlet_id || null,
        name,
        code,
        data.description || null,
        data.color || null,
        isBar,
        data.made_on_send ? 1 : 0,
        isDefault,
        data.is_active === false ? 0 : 1,
        Number.isFinite(Number(data.sort_order)) ? Number(data.sort_order) : 100,
        Number(data.default_prep_seconds) || 0,
        createdBy || null,
      ]
    );

    const [rows] = await conn.query(
      `SELECT ${STATION_COLUMNS} FROM kitchen_stations WHERE id = ? AND tenant_id = ?`,
      [result.insertId, tenantId]
    );
    return mapStation(rows[0]);
  });
}

/**
 * Update a station.
 * @param {number} tenantId
 * @param {number} stationId
 * @param {object} data
 */
async function updateStation(tenantId, stationId, data) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id, is_bar FROM kitchen_stations WHERE id = ? AND tenant_id = ?`,
      [stationId, tenantId]
    );
    if (!existing.length) throw AppError.notFound("STATION_NOT_FOUND", "Kitchen station not found");
    const currentBar = Number(existing[0].is_bar) ? 1 : 0;

    if (data.code) {
      const code = String(data.code).trim().toUpperCase();
      const [dupe] = await conn.query(
        `SELECT id FROM kitchen_stations WHERE tenant_id = ? AND code = ? AND id <> ?`,
        [tenantId, code, stationId]
      );
      if (dupe.length) throw AppError.conflict("STATION_CODE_EXISTS", "A station with this code already exists");
    }

    const isBar = data.is_bar === undefined ? currentBar : data.is_bar ? 1 : 0;

    if (data.is_default) {
      await conn.query(
        `UPDATE kitchen_stations SET is_default = 0 WHERE tenant_id = ? AND is_bar = ? AND id <> ?`,
        [tenantId, isBar, stationId]
      );
    }

    const fields = [];
    const values = [];
    const push = (column, value) => {
      fields.push(`${column} = ?`);
      values.push(value);
    };

    if (data.name !== undefined) push("name", String(data.name).trim());
    if (data.code !== undefined) push("code", String(data.code).trim().toUpperCase());
    if (data.description !== undefined) push("description", data.description || null);
    if (data.color !== undefined) push("color", data.color || null);
    if (data.is_bar !== undefined) push("is_bar", isBar);
    if (data.made_on_send !== undefined) push("made_on_send", data.made_on_send ? 1 : 0);
    if (data.is_default !== undefined) push("is_default", data.is_default ? 1 : 0);
    if (data.is_active !== undefined) push("is_active", data.is_active ? 1 : 0);
    if (data.sort_order !== undefined) push("sort_order", Number(data.sort_order) || 0);
    if (data.default_prep_seconds !== undefined) push("default_prep_seconds", Number(data.default_prep_seconds) || 0);
    if (data.outlet_id !== undefined) push("outlet_id", data.outlet_id || null);

    if (fields.length) {
      values.push(stationId, tenantId);
      await conn.query(
        `UPDATE kitchen_stations SET ${fields.join(", ")} WHERE id = ? AND tenant_id = ?`,
        values
      );
    }

    const [rows] = await conn.query(
      `SELECT ${STATION_COLUMNS} FROM kitchen_stations WHERE id = ? AND tenant_id = ?`,
      [stationId, tenantId]
    );
    return mapStation(rows[0]);
  });
}

/**
 * Make a station the tenant default (food or bar depending on is_bar).
 */
async function setDefaultStation(tenantId, stationId) {
  return updateStation(tenantId, stationId, { is_default: true });
}

/**
 * Deactivate a station. Historical KOT batches keep their station reference.
 */
async function deactivateStation(tenantId, stationId) {
  const { query } = db();
  const result = await query(
    `UPDATE kitchen_stations SET is_active = 0, is_default = 0 WHERE id = ? AND tenant_id = ?`,
    [stationId, tenantId]
  );
  if (!result.affectedRows) throw AppError.notFound("STATION_NOT_FOUND", "Kitchen station not found");
  return { id: Number(stationId), is_active: 0 };
}

/**
 * The tenant default stations.
 * @param {number} tenantId
 * @param {object} [executor] transaction connection (defaults to the pool)
 */
async function resolveDefaultStations(tenantId, executor) {
  const runner = executor || db();
  const rows = await runQuery(
    runner,
    `SELECT id, name, code, is_bar, made_on_send, default_prep_seconds
       FROM kitchen_stations
      WHERE tenant_id = ? AND is_active = 1 AND is_default = 1`,
    [tenantId]
  );
  const food = rows.find((row) => !Number(row.is_bar)) || null;
  const bar = rows.find((row) => Number(row.is_bar)) || null;
  return { food, bar };
}

/**
 * Menu item ids whose category looks like a beverage counter.
 * @param {number} tenantId
 * @param {Array<number>} categoryIds
 * @param {object} [executor]
 */
async function resolveBeverageItemIds(tenantId, categoryIds, executor) {
  const ids = (categoryIds || []).filter((id) => Number.isInteger(Number(id)) && Number(id) > 0);
  if (!ids.length) return new Set();
  const runner = executor || db();
  const placeholders = ids.map(() => "?").join(",");
  const rows = await runQuery(
    runner,
    `SELECT mi.id
       FROM menu_items mi
       JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
      WHERE mi.tenant_id = ? AND mi.category IN (${placeholders})`,
    [tenantId, ...ids]
  );
  return new Set(rows.map((row) => Number(row.id)));
}

/**
 * Explicit dish routes for the given menu items.
 * @param {number} tenantId
 * @param {Array<number>} menuItemIds
 * @param {object} [executor]
 */
async function loadRoutesForItems(tenantId, menuItemIds, executor) {
  const ids = (menuItemIds || []).filter((id) => Number.isInteger(Number(id)) && Number(id) > 0);
  const map = {};
  if (!ids.length) return map;
  const runner = executor || db();
  const placeholders = ids.map(() => "?").join(",");
  const rows = await runQuery(
    runner,
    `SELECT menu_item_id, station_id, priority, prep_seconds
       FROM dish_station_routes
      WHERE tenant_id = ? AND menu_item_id IN (${placeholders})
      ORDER BY priority ASC, station_id ASC`,
    [tenantId, ...ids]
  );
  for (const row of rows) {
    const key = String(row.menu_item_id);
    if (!map[key]) map[key] = [];
    map[key].push({
      stationId: Number(row.station_id),
      priority: Number(row.priority) || 0,
      prepSeconds: row.prep_seconds === null ? null : Number(row.prep_seconds),
    });
  }
  return map;
}

/**
 * Resolve station routing for a set of order items (DB aware).
 *
 * @param {number} tenantId
 * @param {Array<{id: number, menu_item_id: number, category?: number}>} items
 * @param {object} [executor] transaction connection (defaults to the pool)
 * @returns {Promise<{routed: Array, defaults: object}>}
 */
async function resolveRoutingForItems(tenantId, items, executor) {
  const menuItemIds = (items || []).map((item) => Number(item.menu_item_id)).filter(Boolean);
  const categoryIds = (items || []).map((item) => Number(item.category)).filter(Boolean);
  const [routesByItem, defaults, beverageItemIds] = await Promise.all([
    loadRoutesForItems(tenantId, menuItemIds, executor),
    resolveDefaultStations(tenantId, executor),
    resolveBeverageItemIds(tenantId, categoryIds, executor),
  ]);

  const prepared = (items || []).map((item) => ({
    id: item.id,
    menuItemId: Number(item.menu_item_id),
    isBeverage: beverageItemIds.has(Number(item.menu_item_id)),
  }));

  const routed = resolveItemStations(prepared, {
    routesByItem,
    defaultFoodStation: defaults.food,
    defaultBarStation: defaults.bar,
  });

  return { routed, defaults, beverageItemIds };
}

/**
 * List the dish routes of a tenant.
 * @param {number} tenantId
 * @param {object} [options]
 * @param {number} [options.menuItemId]
 */
async function listDishRoutes(tenantId, options = {}) {
  const { query } = db();
  const params = [tenantId];
  let sql = `
    SELECT dsr.id, dsr.menu_item_id, dsr.station_id, dsr.priority, dsr.prep_seconds,
           ks.name AS station_name, ks.code AS station_code, mi.title AS item_title
      FROM dish_station_routes dsr
      JOIN kitchen_stations ks ON ks.id = dsr.station_id AND ks.tenant_id = dsr.tenant_id
      LEFT JOIN menu_items mi ON mi.id = dsr.menu_item_id AND mi.tenant_id = dsr.tenant_id
     WHERE dsr.tenant_id = ?`;
  if (options.menuItemId) {
    sql += " AND dsr.menu_item_id = ?";
    params.push(options.menuItemId);
  }
  sql += " ORDER BY mi.title ASC, dsr.priority ASC";
  const rows = await query(sql, params);
  return rows.map((row) => ({
    ...row,
    priority: Number(row.priority),
    prep_seconds: row.prep_seconds === null ? null : Number(row.prep_seconds),
  }));
}

/**
 * Replace the station routing of one dish.
 *
 * @param {number} tenantId
 * @param {number} menuItemId
 * @param {Array<{station_id: number, priority?: number, prep_seconds?: number|null}>} routes
 * @param {string} [createdBy]
 */
async function setDishRoutes(tenantId, menuItemId, routes, createdBy) {
  const { withTransaction } = db();
  const list = Array.isArray(routes) ? routes : [];

  return withTransaction(async (conn) => {
    const [itemRows] = await conn.query(
      `SELECT id FROM menu_items WHERE id = ? AND tenant_id = ?`,
      [menuItemId, tenantId]
    );
    if (!itemRows.length) throw AppError.notFound("MENU_ITEM_NOT_FOUND", "Menu item not found");

    const stationIds = list.map((route) => Number(route.station_id)).filter(Boolean);
    if (stationIds.length) {
      const placeholders = stationIds.map(() => "?").join(",");
      const [stations] = await conn.query(
        `SELECT id FROM kitchen_stations WHERE tenant_id = ? AND id IN (${placeholders})`,
        [tenantId, ...stationIds]
      );
      if (stations.length !== new Set(stationIds).size) {
        throw AppError.badRequest("STATION_NOT_FOUND", "One or more stations do not exist");
      }
    }

    await conn.query(`DELETE FROM dish_station_routes WHERE tenant_id = ? AND menu_item_id = ?`, [
      tenantId,
      menuItemId,
    ]);

    for (const route of list) {
      await conn.query(
        `INSERT INTO dish_station_routes (tenant_id, menu_item_id, station_id, priority, prep_seconds, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          menuItemId,
          Number(route.station_id),
          Number.isFinite(Number(route.priority)) ? Number(route.priority) : 100,
          route.prep_seconds === null || route.prep_seconds === undefined ? null : Number(route.prep_seconds),
          createdBy || null,
        ]
      );
    }

    const [rows] = await conn.query(
      `SELECT id, menu_item_id, station_id, priority, prep_seconds
         FROM dish_station_routes
        WHERE tenant_id = ? AND menu_item_id = ?
        ORDER BY priority ASC, station_id ASC`,
      [tenantId, menuItemId]
    );
    return rows;
  });
}

/**
 * Remove one dish route.
 */
async function removeDishRoute(tenantId, routeId) {
  const { query } = db();
  const result = await query(
    `DELETE FROM dish_station_routes WHERE id = ? AND tenant_id = ?`,
    [routeId, tenantId]
  );
  if (!result.affectedRows) throw AppError.notFound("ROUTE_NOT_FOUND", "Dish route not found");
  return { id: Number(routeId) };
}

module.exports = {
  BEVERAGE_CATEGORY_PATTERN,
  runQuery,
  resolveItemStations,
  groupItemsByStation,
  listStations,
  getStation,
  createStation,
  updateStation,
  setDefaultStation,
  deactivateStation,
  resolveDefaultStations,
  resolveBeverageItemIds,
  loadRoutesForItems,
  resolveRoutingForItems,
  listDishRoutes,
  setDishRoutes,
  removeDishRoute,
};

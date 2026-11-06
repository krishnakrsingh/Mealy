/**
 * Buffet menus & sessions.
 *
 * A buffet menu sells covers; a session is one service (breakfast/lunch…).
 * Opening a session snapshots the expected consumption per item for the
 * expected covers; closing it records the actual consumption, posts the
 * stock movements + wastage and computes consumption vs covers.
 *
 * The pool is loaded lazily so the module stays importable without a
 * database; every decision helper is pure and unit tested.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

let _inventory = null;
function inventory() {
  if (!_inventory) _inventory = require("./inventory.service");
  return _inventory;
}

/* -------------------------------------------------------------------------- */
/* Lifecycle + math (pure)                                                     */
/* -------------------------------------------------------------------------- */

const BUFFET_SESSION_STATUSES = ["open", "closed", "cancelled"];

/** Round a DECIMAL-precision value to `places` decimals (money-safe). */
function roundMoney(value, places = 2) {
  const factor = 10 ** places;
  return Math.round((Number(value) || 0) * factor) / factor;
}

const BUFFET_SESSION_TRANSITIONS = {
  open: ["closed", "cancelled"],
  closed: [],
  cancelled: [],
};

/**
 * May a session move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionBuffetSession(from, to) {
  const allowed = BUFFET_SESSION_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Expected consumption per item for a number of covers (pure).
 *
 * @param {Array<{inventory_item_id:number, expected_per_cover:number}>} menuItems
 * @param {number} covers
 * @returns {Array<{inventory_item_id:number, expected_quantity:number}>}
 */
function computeExpectedConsumption(menuItems = [], covers) {
  const coverCount = Math.max(Math.round(Number(covers) || 0), 0);
  return (menuItems || []).map((item) => ({
    inventory_item_id: Number(item.inventory_item_id),
    expected_quantity:
      roundMoney((Number(item.expected_per_cover) || 0) * coverCount, 4),
  }));
}

/**
 * Variance of actual vs expected consumption (pure).
 * The per-item variance is `expected - actual`: positive means less was used
 * than expected (a surplus), negative means over-consumption.
 *
 * @param {Array<{inventory_item_id:number, expected_quantity:number}>} expected
 * @param {Array<{inventory_item_id:number, actual_quantity:number, unit_cost?:number}>} actual
 * @param {number} covers
 * @returns {{lines:Array, summary:object}}
 */
function computeBuffetVariance(expected = [], actual = [], covers = 0) {
  const actualByItem = new Map(
    (actual || []).map((line) => [Number(line.inventory_item_id), line])
  );

  const lines = (expected || []).map((line) => {
    const itemId = Number(line.inventory_item_id);
    const expectedQty = roundMoney(line.expected_quantity, 4);
    const actualLine = actualByItem.get(itemId);
    const actualQty = roundMoney(actualLine?.actual_quantity, 4);
    const unitCost = roundMoney(actualLine?.unit_cost, 4);
    const variance = roundMoney(expectedQty - actualQty, 4);
    const wasteQty = variance < 0 ? roundMoney(-variance, 4) : 0;
    return {
      inventory_item_id: itemId,
      expected_quantity: expectedQty,
      actual_quantity: actualQty,
      variance_quantity: variance,
      unit_cost: unitCost,
      waste_quantity: wasteQty,
      waste_cost: roundMoney(wasteQty * unitCost),
      consumption_cost: roundMoney(actualQty * unitCost),
    };
  });

  const totalCost = lines.reduce((sum, line) => sum + line.consumption_cost, 0);
  const totalWaste = lines.reduce((sum, line) => sum + line.waste_quantity, 0);
  const totalWasteCost = lines.reduce((sum, line) => sum + line.waste_cost, 0);
  const coverCount = Math.max(Math.round(Number(covers) || 0), 0);

  return {
    lines,
    summary: {
      covers: coverCount,
      total_consumption_cost: roundMoney(totalCost),
      cost_per_cover: coverCount > 0 ? roundMoney(totalCost / coverCount) : 0,
      total_waste_quantity: Math.round(totalWaste * 10000) / 10000,
      total_waste_cost: roundMoney(totalWasteCost),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Menus                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List buffet menus.
 * @param {number} tenantId
 * @param {object} [filters] { is_active }
 */
exports.listBuffetMenusDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["m.tenant_id = ?"];
  const params = [tenantId];
  if (filters.is_active !== undefined && filters.is_active !== null && filters.is_active !== "") {
    where.push("m.is_active = ?");
    params.push(filters.is_active ? 1 : 0);
  }
  return query(
    `SELECT m.*, (SELECT COUNT(*) FROM buffet_menu_items x WHERE x.buffet_menu_id = m.id AND x.tenant_id = m.tenant_id) AS item_count
       FROM buffet_menus m
      WHERE ${where.join(" AND ")}
      ORDER BY m.name ASC`,
    params
  );
};

/**
 * One buffet menu with its items.
 * @param {number} tenantId
 * @param {number} menuId
 */
exports.getBuffetMenuDB = async (tenantId, menuId) => {
  const { queryOne, query } = db();
  const menu = await queryOne(
    `SELECT * FROM buffet_menus WHERE id = ? AND tenant_id = ?`,
    [menuId, tenantId]
  );
  if (!menu) throw AppError.notFound("BUFFET_MENU_NOT_FOUND", "Buffet menu not found");
  menu.items = await query(
    `SELECT bmi.*, i.title AS item_title, i.unit AS item_unit
       FROM buffet_menu_items bmi
       JOIN inventory_items i ON i.id = bmi.inventory_item_id AND i.tenant_id = bmi.tenant_id
      WHERE bmi.buffet_menu_id = ? AND bmi.tenant_id = ?`,
    [menuId, tenantId]
  );
  return menu;
};

/**
 * Create a buffet menu.
 * @param {number} tenantId
 * @param {object} payload { name, price_per_cover, notes, is_active, items:[{inventory_item_id, expected_per_cover}] }
 */
exports.createBuffetMenuDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "name is required");

  const menuId = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO buffet_menus (tenant_id, name, price_per_cover, is_active, notes)
       VALUES (?, ?, ?, ?, ?)`,
      [tenantId, name, roundMoney(payload.price_per_cover), payload.is_active === false ? 0 : 1, payload.notes || null]
    );
    for (const item of Array.isArray(payload.items) ? payload.items : []) {
      const itemId = Number(item.inventory_item_id);
      const perCover = Math.round((Number(item.expected_per_cover) || 0) * 10000) / 10000;
      if (!Number.isInteger(itemId) || itemId <= 0 || perCover <= 0) continue;
      await conn.query(
        `INSERT INTO buffet_menu_items (tenant_id, buffet_menu_id, inventory_item_id, expected_per_cover)
         VALUES (?, ?, ?, ?)`,
        [tenantId, result.insertId, itemId, perCover]
      );
    }
    return result.insertId;
  });

  return exports.getBuffetMenuDB(tenantId, menuId);
};

/**
 * Update a buffet menu.
 * @param {number} tenantId
 * @param {number} menuId
 * @param {object} payload
 */
exports.updateBuffetMenuDB = async (tenantId, menuId, payload = {}) => {
  const { query, queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM buffet_menus WHERE id = ? AND tenant_id = ?`,
    [menuId, tenantId]
  );
  if (!existing) throw AppError.notFound("BUFFET_MENU_NOT_FOUND", "Buffet menu not found");

  const sets = [];
  const params = [];
  if (payload.name !== undefined) {
    sets.push("name = ?");
    params.push(String(payload.name).trim());
  }
  if (payload.price_per_cover !== undefined) {
    sets.push("price_per_cover = ?");
    params.push(roundMoney(payload.price_per_cover));
  }
  if (payload.is_active !== undefined) {
    sets.push("is_active = ?");
    params.push(payload.is_active ? 1 : 0);
  }
  if (payload.notes !== undefined) {
    sets.push("notes = ?");
    params.push(payload.notes || null);
  }
  if (sets.length) {
    params.push(menuId, tenantId);
    await query(`UPDATE buffet_menus SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, params);
  }

  if (Array.isArray(payload.items)) {
    await query(
      `DELETE FROM buffet_menu_items WHERE buffet_menu_id = ? AND tenant_id = ?`,
      [menuId, tenantId]
    );
    for (const item of payload.items) {
      const itemId = Number(item.inventory_item_id);
      const perCover = Math.round((Number(item.expected_per_cover) || 0) * 10000) / 10000;
      if (!Number.isInteger(itemId) || itemId <= 0 || perCover <= 0) continue;
      await query(
        `INSERT INTO buffet_menu_items (tenant_id, buffet_menu_id, inventory_item_id, expected_per_cover)
         VALUES (?, ?, ?, ?)`,
        [tenantId, menuId, itemId, perCover]
      );
    }
  }

  return exports.getBuffetMenuDB(tenantId, menuId);
};

/* -------------------------------------------------------------------------- */
/* Sessions                                                                    */
/* -------------------------------------------------------------------------- */

/** Next buffet session number inside a transaction. */
async function nextSessionNumber(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total FROM buffet_sessions WHERE tenant_id = ?`,
    [tenantId]
  );
  return `BF-${new Date().getFullYear()}-${String((Number(rows[0]?.total) || 0) + 1).padStart(5, "0")}`;
}

/**
 * Open a buffet session: snapshots the expected stock consumption for the
 * expected covers.
 *
 * @param {number} tenantId
 * @param {object} payload { buffet_menu_id, location_id, outlet_id, expected_covers, created_by }
 */
exports.openBuffetSessionDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();

  const menuId = Number(payload.buffet_menu_id);
  if (!Number.isInteger(menuId) || menuId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "buffet_menu_id is required");
  }

  const sessionId = await withTransaction(async (conn) => {
    const [menus] = await conn.query(
      `SELECT * FROM buffet_menus WHERE id = ? AND tenant_id = ?`,
      [menuId, tenantId]
    );
    if (!menus[0]) throw AppError.notFound("BUFFET_MENU_NOT_FOUND", "Buffet menu not found");

    const [items] = await conn.query(
      `SELECT inventory_item_id, expected_per_cover
         FROM buffet_menu_items
        WHERE buffet_menu_id = ? AND tenant_id = ?`,
      [menuId, tenantId]
    );

    const expectedCovers = Math.max(Math.round(Number(payload.expected_covers) || 0), 0);
    const snapshot = computeExpectedConsumption(items, expectedCovers);

    const sessionNumber = await nextSessionNumber(conn, tenantId);
    const [result] = await conn.query(
      `INSERT INTO buffet_sessions
        (tenant_id, buffet_menu_id, location_id, outlet_id, session_number, status,
         expected_covers, expected_consumption, revenue, created_by)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
      [
        tenantId,
        menuId,
        payload.location_id || null,
        payload.outlet_id || null,
        sessionNumber,
        expectedCovers,
        JSON.stringify(snapshot),
        roundMoney((Number(menus[0].price_per_cover) || 0) * expectedCovers),
        payload.created_by || null,
      ]
    );
    return result.insertId;
  });

  return exports.getBuffetSessionDB(tenantId, sessionId);
};

/**
 * One buffet session.
 * @param {number} tenantId
 * @param {number} sessionId
 */
exports.getBuffetSessionDB = async (tenantId, sessionId) => {
  const { queryOne } = db();
  const session = await queryOne(
    `SELECT s.*, m.name AS menu_name, m.price_per_cover, l.name AS location_name
       FROM buffet_sessions s
       JOIN buffet_menus m ON m.id = s.buffet_menu_id AND m.tenant_id = s.tenant_id
       LEFT JOIN locations l ON l.id = s.location_id AND l.tenant_id = s.tenant_id
      WHERE s.id = ? AND s.tenant_id = ?`,
    [sessionId, tenantId]
  );
  if (!session) throw AppError.notFound("BUFFET_SESSION_NOT_FOUND", "Buffet session not found");
  return session;
};

/**
 * List buffet sessions.
 * @param {number} tenantId
 * @param {object} [filters] { status, from, to }
 */
exports.listBuffetSessionsDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["s.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status && filters.status !== "all") {
    where.push("s.status = ?");
    params.push(filters.status);
  }
  if (filters.from) {
    where.push("s.opened_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("s.opened_at <= ?");
    params.push(filters.to);
  }
  return query(
    `SELECT s.*, m.name AS menu_name
       FROM buffet_sessions s
       JOIN buffet_menus m ON m.id = s.buffet_menu_id AND m.tenant_id = s.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY s.id DESC
      LIMIT 200`,
    params
  );
};

/**
 * Record covers on an open session (a top-up mid-service).
 * @param {number} tenantId
 * @param {number} sessionId
 * @param {object} payload { actual_covers }
 */
exports.recordBuffetCoversDB = async (tenantId, sessionId, payload = {}) => {
  const { query, queryOne } = db();
  const session = await queryOne(
    `SELECT * FROM buffet_sessions WHERE id = ? AND tenant_id = ?`,
    [sessionId, tenantId]
  );
  if (!session) throw AppError.notFound("BUFFET_SESSION_NOT_FOUND", "Buffet session not found");
  if (session.status !== "open") {
    throw AppError.conflict("BUFFET_SESSION_CLOSED", "Covers can only be recorded on an open session");
  }

  const actualCovers = Math.max(Math.round(Number(payload.actual_covers) || 0), 0);
  const expectedConsumption = Array.isArray(session.expected_consumption)
    ? session.expected_consumption
    : safeParse(session.expected_consumption) || [];

  const [menu] = await query(
    `SELECT price_per_cover FROM buffet_menus WHERE id = ? AND tenant_id = ?`,
    [session.buffet_menu_id, tenantId]
  );

  await query(
    `UPDATE buffet_sessions
        SET actual_covers = ?, revenue = ?
      WHERE id = ? AND tenant_id = ?`,
    [
      actualCovers,
      roundMoney((Number(menu?.price_per_cover) || 0) * actualCovers),
      sessionId,
      tenantId,
    ]
  );

  /* refresh the expected snapshot when the covers grew */
  if (actualCovers > Number(session.expected_covers || 0)) {
    const [items] = await query(
      `SELECT inventory_item_id, expected_per_cover
         FROM buffet_menu_items WHERE buffet_menu_id = ? AND tenant_id = ?`,
      [session.buffet_menu_id, tenantId]
    );
    await query(
      `UPDATE buffet_sessions SET expected_consumption = ?, expected_covers = ? WHERE id = ? AND tenant_id = ?`,
      [JSON.stringify(computeExpectedConsumption(items, actualCovers)), actualCovers, sessionId, tenantId]
    );
  }

  void expectedConsumption;
  return exports.getBuffetSessionDB(tenantId, sessionId);
};

/**
 * Close a buffet session: post the actual consumption as stock OUT, the
 * over-consumption (waste) as a wastage log entry and compute the variance.
 *
 * The whole close is atomic.
 *
 * @param {number} tenantId
 * @param {number} sessionId
 * @param {object} payload { actual_covers, consumption:[{inventory_item_id, actual_quantity, unit_cost?}], closed_by }
 */
exports.closeBuffetSessionDB = async (tenantId, sessionId, payload = {}) => {
  const { withTransaction, queryOne } = db();

  const actualCovers = Math.max(Math.round(Number(payload.actual_covers) || 0), 0);
  const consumption = Array.isArray(payload.consumption) ? payload.consumption : [];

  await withTransaction(async (conn) => {
    const [sessions] = await conn.query(
      `SELECT * FROM buffet_sessions WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [sessionId, tenantId]
    );
    const session = sessions[0];
    if (!session) throw AppError.notFound("BUFFET_SESSION_NOT_FOUND", "Buffet session not found");
    assertSessionTransition(session.status, "closed");

    const expected = Array.isArray(session.expected_consumption)
      ? session.expected_consumption
      : safeParse(session.expected_consumption) || [];

    const { lines, summary } = computeBuffetVariance(expected, consumption, actualCovers);

    /* post the stock movements */
    for (const line of lines) {
      if (line.actual_quantity <= 0) continue;
      /* eslint-disable-next-line no-await-in-loop */
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId: line.inventory_item_id,
        delta: -line.actual_quantity,
        type: "OUT",
        log: {
          note: `Buffet session ${session.session_number}`,
          referenceType: "buffet_session",
          referenceId: String(sessionId),
          unitCost: line.unit_cost,
          locationId: session.location_id,
          createdBy: payload.closed_by || null,
        },
      });
      /* over-consumption above the expectation is booked as waste */
      if (line.waste_quantity > 0) {
        /* eslint-disable-next-line no-await-in-loop */
        await inventory().applyStockDelta(conn, {
          tenantId,
          itemId: line.inventory_item_id,
          delta: -line.waste_quantity,
          type: "WASTAGE",
          log: {
            note: `Buffet waste ${session.session_number}`,
            referenceType: "buffet_session",
            referenceId: String(sessionId),
            unitCost: line.unit_cost,
            locationId: session.location_id,
            createdBy: payload.closed_by || null,
          },
        });
      }
    }

    await conn.query(
      `UPDATE buffet_sessions
          SET status = 'closed', closed_at = NOW(), actual_covers = ?,
              actual_consumption = ?, total_cost = ?, waste_cost = ?,
              revenue = GREATEST(revenue, ?), closed_by = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        actualCovers,
        JSON.stringify(lines),
        summary.total_consumption_cost,
        summary.total_waste_cost,
        roundMoney(Number(payload.revenue) || Number(session.revenue) || 0),
        payload.closed_by || null,
        sessionId,
        tenantId,
      ]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "buffet_session",
      entity_id: sessionId,
      summary: `Closed buffet session #${sessionId}`,
    },
    { tenant_id: tenantId, username: payload.closed_by || null }
  ).catch(() => {});

  try {
    events().emit("buffet.session_closed", { tenant_id: tenantId, session_id: sessionId });
  } catch (e) {
    /* ignore */
  }

  return queryOne(`SELECT * FROM buffet_sessions WHERE id = ? AND tenant_id = ?`, [sessionId, tenantId]);
};

/**
 * Assert a session transition (module-level so closeBuffetSessionDB can use
 * it before the exports are frozen).
 * @param {string} from
 * @param {string} to
 */
function assertSessionTransition(from, to) {
  if (!BUFFET_SESSION_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_BUFFET_STATUS", `Unknown buffet status "${to}"`);
  }
  if (!canTransitionBuffetSession(from, to)) {
    throw AppError.conflict(
      "INVALID_BUFFET_TRANSITION",
      `A buffet session cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * The buffet session report (cost per cover, variance).
 * @param {number} tenantId
 * @param {object} [filters] { from, to, buffet_menu_id }
 */
exports.getBuffetSessionReportDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["s.tenant_id = ?", "s.status = 'closed'"];
  const params = [tenantId];
  if (filters.from) {
    where.push("s.closed_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("s.closed_at <= ?");
    params.push(filters.to);
  }
  if (filters.buffet_menu_id) {
    where.push("s.buffet_menu_id = ?");
    params.push(Number(filters.buffet_menu_id));
  }

  const sessions = await query(
    `SELECT s.id, s.session_number, s.opened_at, s.closed_at, s.expected_covers,
            s.actual_covers, s.total_cost, s.waste_cost, s.revenue, m.name AS menu_name,
            s.actual_consumption
       FROM buffet_sessions s
       JOIN buffet_menus m ON m.id = s.buffet_menu_id AND m.tenant_id = s.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY s.closed_at DESC`,
    params
  );

  const rows = sessions.map((session) => {
    const covers = Math.max(Math.round(Number(session.actual_covers) || 0), 0);
    const totalCost = Number(session.total_cost) || 0;
    const revenue = Number(session.revenue) || 0;
    return {
      session_number: session.session_number,
      menu_name: session.menu_name,
      opened_at: session.opened_at,
      closed_at: session.closed_at,
      expected_covers: Number(session.expected_covers) || 0,
      actual_covers: covers,
      total_cost: totalCost,
      cost_per_cover: covers > 0 ? roundMoney(totalCost / covers) : 0,
      revenue,
      food_cost_percent:
        revenue > 0 ? Math.round((totalCost / revenue) * 1e4) / 1e2 : 0,
      waste_cost: Number(session.waste_cost) || 0,
      cover_variance: covers - (Number(session.expected_covers) || 0),
    };
  });

  const totals = rows.reduce(
    (acc, row) => ({
      covers: acc.covers + row.actual_covers,
      total_cost: acc.total_cost + row.total_cost,
      revenue: acc.revenue + row.revenue,
      waste_cost: acc.waste_cost + row.waste_cost,
    }),
    { covers: 0, total_cost: 0, revenue: 0, waste_cost: 0 }
  );

  return {
    rows,
    summary: {
      session_count: rows.length,
      covers: totals.covers,
      total_cost: roundMoney(totals.total_cost),
      revenue: roundMoney(totals.revenue),
      cost_per_cover:
        totals.covers > 0 ? roundMoney(totals.total_cost / totals.covers) : 0,
      waste_cost: roundMoney(totals.waste_cost),
    },
  };
};

/** Safely parse a JSON column value. */
function safeParse(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers)                                                      */
/* -------------------------------------------------------------------------- */

exports.BUFFET_SESSION_STATUSES = BUFFET_SESSION_STATUSES;
exports.BUFFET_SESSION_TRANSITIONS = BUFFET_SESSION_TRANSITIONS;
exports.canTransitionBuffetSession = canTransitionBuffetSession;
exports.assertBuffetSessionTransition = assertSessionTransition;
exports.computeExpectedConsumption = computeExpectedConsumption;
exports.computeBuffetVariance = computeBuffetVariance;
exports.safeParseJson = safeParse;

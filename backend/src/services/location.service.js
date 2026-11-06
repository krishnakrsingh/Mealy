/**
 * Stock locations (main store, kitchen, bar, warehouse).
 *
 * A location is a physical place where stock is held. The quantity per
 * location lives in `location_stock`, the per item average cost lives in the
 * same row.
 *
 * The pool is loaded lazily so the module stays importable without a database.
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

let _inventory = null;
function inventory() {
  if (!_inventory) _inventory = require("./inventory.service");
  return _inventory;
}

/** The lifecycle of a stock count. */
const STOCK_COUNT_STATUSES = [
  "draft",
  "counted",
  "pending_approval",
  "approved",
  "posted",
  "cancelled",
];

/** The location types the platform understands. */
const LOCATION_TYPES = ["main_store", "kitchen", "bar", "warehouse", "storage", "other"];

/**
 * Normalise a location payload.
 * @param {object} payload
 * @returns {object}
 */
function pickLocationFields(payload = {}) {
  const out = {};
  if (payload.name !== undefined) out.name = String(payload.name).trim();
  if (payload.code !== undefined) out.code = payload.code ? String(payload.code).trim() : null;
  if (payload.location_type !== undefined) {
    const type = String(payload.location_type);
    out.location_type = LOCATION_TYPES.includes(type) ? type : "other";
  }
  if (payload.outlet_id !== undefined) out.outlet_id = payload.outlet_id || null;
  if (payload.is_active !== undefined) out.is_active = payload.is_active ? 1 : 0;
  if (payload.is_default !== undefined) out.is_default = payload.is_default ? 1 : 0;
  return out;
}

/**
 * List the locations of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { includeInactive, outletId }
 */
exports.listLocationsDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["l.tenant_id = ?"];
  const params = [tenantId];

  if (!filters.includeInactive) where.push("l.is_active = 1");
  if (filters.outletId) {
    where.push("l.outlet_id = ?");
    params.push(filters.outletId);
  }

  const rows = await query(
    `SELECT l.id, l.tenant_id, l.outlet_id, l.name, l.code, l.location_type,
            l.is_default, l.is_active, l.created_at, l.updated_at,
            (SELECT COUNT(*) FROM location_stock ls
              WHERE ls.location_id = l.id AND ls.tenant_id = l.tenant_id) AS stock_lines,
            (SELECT COALESCE(SUM(ls.quantity), 0) FROM location_stock ls
              WHERE ls.location_id = l.id AND ls.tenant_id = l.tenant_id) AS total_quantity
       FROM locations l
      WHERE ${where.join(" AND ")}
      ORDER BY l.is_default DESC, l.name ASC`,
    params
  );

  return rows;
};

/**
 * A single location.
 * @param {number} tenantId
 * @param {number} locationId
 */
exports.getLocationDB = async (tenantId, locationId) => {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, outlet_id, name, code, location_type, is_default, is_active,
            created_at, updated_at
       FROM locations
      WHERE id = ? AND tenant_id = ?`,
    [locationId, tenantId]
  );
  if (!row) throw AppError.notFound("LOCATION_NOT_FOUND", "Location not found");
  return row;
};

/**
 * Create a location.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createLocationDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = db();
  const fields = pickLocationFields(payload);

  if (!fields.name) throw AppError.badRequest("VALIDATION_ERROR", "Location name is required");

  const locationId = await withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT COUNT(*) AS total FROM locations WHERE tenant_id = ?`,
      [tenantId]
    );
    const isFirst = Number(existing[0]?.total || 0) === 0;

    const columns = ["tenant_id", ...Object.keys(fields)];
    const values = [tenantId, ...Object.values(fields)];
    const placeholders = columns.map(() => "?").join(", ");

    const [result] = await conn.query(
      `INSERT INTO locations (${columns.join(", ")}) VALUES (${placeholders})`,
      values
    );

    if (fields.is_default) {
      await conn.query(
        `UPDATE locations SET is_default = 0 WHERE tenant_id = ? AND id <> ?`,
        [tenantId, result.insertId]
      );
    } else if (isFirst) {
      await conn.query(`UPDATE locations SET is_default = 1 WHERE id = ? AND tenant_id = ?`, [
        result.insertId,
        tenantId,
      ]);
    }

    return result.insertId;
  });

  await audit().record(
    {
      action: audit().ACTIONS.CREATE,
      entity: "location",
      entity_id: locationId,
      summary: `Created location ${fields.name}`,
    },
    { tenant_id: tenantId, username }
  );

  return exports.getLocationDB(tenantId, locationId);
};

/**
 * Update a location.
 * @param {number} tenantId
 * @param {number} locationId
 * @param {object} payload
 */
exports.updateLocationDB = async (tenantId, locationId, payload = {}) => {
  const { withTransaction, query } = db();
  const fields = pickLocationFields(payload);

  const existing = await query(
    `SELECT id FROM locations WHERE id = ? AND tenant_id = ?`,
    [locationId, tenantId]
  );
  if (!existing.length) throw AppError.notFound("LOCATION_NOT_FOUND", "Location not found");

  await withTransaction(async (conn) => {
    const keys = Object.keys(fields);
    if (keys.length) {
      const sets = keys.map((column) => `${column} = ?`);
      await conn.query(
        `UPDATE locations SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
        [...Object.values(fields), locationId, tenantId]
      );
    }
    if (fields.is_default) {
      await conn.query(
        `UPDATE locations SET is_default = 0 WHERE tenant_id = ? AND id <> ?`,
        [tenantId, locationId]
      );
    }
  });

  return exports.getLocationDB(tenantId, locationId);
};

/**
 * Delete a location. A location that still holds stock is deactivated
 * instead of deleted.
 *
 * @param {number} tenantId
 * @param {number} locationId
 * @param {string} [username]
 */
exports.deleteLocationDB = async (tenantId, locationId, username = null) => {
  const { withTransaction, query, queryOne } = db();

  const existing = await queryOne(
    `SELECT id, name FROM locations WHERE id = ? AND tenant_id = ?`,
    [locationId, tenantId]
  );
  if (!existing) throw AppError.notFound("LOCATION_NOT_FOUND", "Location not found");

  const stockRows = await query(
    `SELECT COALESCE(SUM(quantity), 0) AS total
       FROM location_stock
      WHERE location_id = ? AND tenant_id = ?`,
    [locationId, tenantId]
  );
  const hasStock = Number(stockRows[0]?.total || 0) > 0;

  if (hasStock) {
    await withTransaction(async (conn) => {
      await conn.query(
        `UPDATE locations SET is_active = 0, is_default = 0 WHERE id = ? AND tenant_id = ?`,
        [locationId, tenantId]
      );
    });
    await audit().record(
      {
        action: audit().ACTIONS.DELETE,
        entity: "location",
        entity_id: locationId,
        summary: `Deactivated location ${existing.name} (it still holds stock)`,
      },
      { tenant_id: tenantId, username }
    );
    return { id: locationId, deleted: false, deactivated: true };
  }

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM locations WHERE id = ? AND tenant_id = ?`, [locationId, tenantId]);
  });

  await audit().record(
    {
      action: audit().ACTIONS.DELETE,
      entity: "location",
      entity_id: locationId,
      summary: `Deleted location ${existing.name}`,
    },
    { tenant_id: tenantId, username }
  );

  return { id: locationId, deleted: true, deactivated: false };
};

/**
 * The stock of one location, item by item.
 *
 * @param {number} tenantId
 * @param {number} locationId
 * @param {object} [filters] { search }
 */
exports.getLocationStockDB = async (tenantId, locationId, filters = {}) => {
  const { query } = db();

  const where = ["ls.tenant_id = ?", "ls.location_id = ?"];
  const params = [tenantId, locationId];

  if (filters.search) {
    where.push("i.title LIKE ?");
    params.push(`%${filters.search}%`);
  }

  const rows = await query(
    `SELECT ls.id, ls.location_id, ls.inventory_item_id, ls.quantity, ls.average_cost, ls.updated_at,
            i.title, i.unit, i.status, i.min_quantity_threshold, i.cost_price,
            l.name AS location_name
       FROM location_stock ls
       JOIN inventory_items i ON i.id = ls.inventory_item_id AND i.tenant_id = ls.tenant_id
       LEFT JOIN locations l ON l.id = ls.location_id AND l.tenant_id = ls.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY i.title ASC`,
    params
  );

  return rows;
};

/**
 * The stock of every location of a tenant (the per location overview).
 * @param {number} tenantId
 */
exports.getAllLocationStockDB = async (tenantId) => {
  const { query } = db();
  return query(
    `SELECT l.id AS location_id, l.name AS location_name, l.code, l.location_type,
            i.id AS inventory_item_id, i.title, i.unit, i.status,
            ls.quantity, ls.average_cost
       FROM locations l
       JOIN location_stock ls ON ls.location_id = l.id AND ls.tenant_id = l.tenant_id
       JOIN inventory_items i ON i.id = ls.inventory_item_id AND i.tenant_id = ls.tenant_id
      WHERE l.tenant_id = ?
      ORDER BY l.name ASC, i.title ASC`,
    [tenantId]
  );
};

/**
 * The default location of a tenant (used when a receipt does not name one).
 * @param {number} tenantId
 */
exports.getDefaultLocationDB = async (tenantId) => {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, name, code, location_type, outlet_id
       FROM locations
      WHERE tenant_id = ? AND is_active = 1
      ORDER BY is_default DESC, id ASC
      LIMIT 1`,
    [tenantId]
  );
  return row || null;
};

/* -------------------------------------------------------------------------- */
/* Stock counts & reconciliation                                               */
/* -------------------------------------------------------------------------- */

/**
 * Create a stock count session for a location. The theoretical (system)
 * quantity of every item stocked at the location is snapshotted so the
 * physical count can be compared against it later.
 *
 * @param {number} tenantId
 * @param {object} payload { location_id, outlet_id, notes }
 * @param {string} [username]
 */
exports.createStockCountDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = db();

  const locationId = Number(payload.location_id);
  if (!Number.isInteger(locationId) || locationId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "location_id is required");
  }

  return withTransaction(async (conn) => {
    const [locations] = await conn.query(
      `SELECT id FROM locations WHERE id = ? AND tenant_id = ?`,
      [locationId, tenantId]
    );
    if (!locations.length) throw AppError.notFound("LOCATION_NOT_FOUND", "Location not found");

    const year = new Date().getFullYear();
    const [counter] = await conn.query(
      `SELECT id, current_value
         FROM po_number_counters
        WHERE tenant_id = ? AND entity = 'stock_count' AND outlet_id = 0 AND year = ?
        FOR UPDATE`,
      [tenantId, year]
    );
    let next = 1;
    if (counter.length) {
      next = (Number(counter[0].current_value) || 0) + 1;
      await conn.query(
        `UPDATE po_number_counters SET current_value = ? WHERE id = ? AND tenant_id = ?`,
        [next, counter[0].id, tenantId]
      );
    } else {
      await conn.query(
        `INSERT INTO po_number_counters (tenant_id, entity, outlet_id, year, current_value)
         VALUES (?, 'stock_count', 0, ?, 1)`,
        [tenantId, year]
      );
    }
    const countNumber = `CNT-${year}-${String(next).padStart(4, "0")}`;

    const [inserted] = await conn.query(
      `INSERT INTO stock_count_sessions
        (tenant_id, outlet_id, location_id, count_number, status, notes, created_by)
       VALUES (?, ?, ?, ?, 'draft', ?, ?)`,
      [
        tenantId,
        payload.outlet_id || null,
        locationId,
        countNumber,
        payload.notes || null,
        username,
      ]
    );

    /* snapshot the theoretical quantity of every item at the location */
    const [items] = await conn.query(
      `SELECT ls.inventory_item_id, ls.quantity, ls.average_cost
         FROM location_stock ls
        WHERE ls.location_id = ? AND ls.tenant_id = ?`,
      [locationId, tenantId]
    );

    for (const item of items) {
      const quantity = Math.round((Number(item.quantity) || 0) * 10000) / 10000;
      await conn.query(
        `INSERT INTO stock_count_items
          (tenant_id, stock_count_id, inventory_item_id, system_quantity, counted_quantity,
           variance_quantity, unit_cost, variance_value, status)
         VALUES (?, ?, ?, ?, NULL, 0, ?, 0, 'pending')`,
        [
          tenantId,
          inserted.insertId,
          item.inventory_item_id,
          quantity,
          Math.round((Number(item.average_cost) || 0) * 10000) / 10000,
        ]
      );
    }

    return {
      id: inserted.insertId,
      count_number: countNumber,
      location_id: locationId,
      status: "draft",
      item_count: items.length,
    };
  });
};

/**
 * List the stock count sessions of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { status, locationId }
 */
exports.listStockCountsDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["sc.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status && filters.status !== "all") {
    where.push("sc.status = ?");
    params.push(filters.status);
  }
  if (filters.locationId) {
    where.push("sc.location_id = ?");
    params.push(filters.locationId);
  }

  const rows = await query(
    `SELECT sc.id, sc.count_number, sc.status, sc.location_id, sc.outlet_id, sc.notes,
            sc.counted_by, sc.counted_at, sc.approved_by, sc.approved_at, sc.posted_at,
            sc.created_by, sc.created_at,
            l.name AS location_name,
            (SELECT COUNT(*) FROM stock_count_items sci
              WHERE sci.stock_count_id = sc.id AND sci.tenant_id = sc.tenant_id) AS item_count,
            (SELECT COALESCE(SUM(sci.variance_value), 0) FROM stock_count_items sci
              WHERE sci.stock_count_id = sc.id AND sci.tenant_id = sc.tenant_id) AS total_variance
       FROM stock_count_sessions sc
       LEFT JOIN locations l ON l.id = sc.location_id AND l.tenant_id = sc.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY sc.id DESC
      LIMIT 200`,
    params
  );

  return rows;
};

/**
 * A stock count session with its lines.
 * @param {number} tenantId
 * @param {number} stockCountId
 */
exports.getStockCountDB = async (tenantId, stockCountId) => {
  const { queryOne, query } = db();

  const session = await queryOne(
    `SELECT sc.id, sc.count_number, sc.status, sc.location_id, sc.outlet_id, sc.notes,
            sc.counted_by, sc.counted_at, sc.approved_by, sc.approved_at, sc.posted_at,
            sc.created_by, sc.created_at, l.name AS location_name
       FROM stock_count_sessions sc
       LEFT JOIN locations l ON l.id = sc.location_id AND l.tenant_id = sc.tenant_id
      WHERE sc.id = ? AND sc.tenant_id = ?`,
    [stockCountId, tenantId]
  );
  if (!session) throw AppError.notFound("STOCK_COUNT_NOT_FOUND", "Stock count not found");

  const items = await query(
    `SELECT sci.id, sci.inventory_item_id, sci.system_quantity, sci.counted_quantity,
            sci.variance_quantity, sci.unit_cost, sci.variance_value, sci.status, sci.notes,
            i.title, i.unit
       FROM stock_count_items sci
       JOIN inventory_items i ON i.id = sci.inventory_item_id AND i.tenant_id = sci.tenant_id
      WHERE sci.stock_count_id = ? AND sci.tenant_id = ?
      ORDER BY i.title ASC`,
    [stockCountId, tenantId]
  );

  const totalVariance = Math.round(
    items.reduce((sum, item) => sum + (Number(item.variance_value) || 0), 0) * 100
  ) / 100;

  return {
    ...session,
    items: items.map((item) => ({
      ...item,
      variance_value_minor: Math.round((Number(item.variance_value) || 0) * 100),
    })),
    summary: {
      item_count: items.length,
      counted_items: items.filter((item) => item.counted_quantity !== null).length,
      variance_items: items.filter((item) => Number(item.variance_quantity) !== 0).length,
      total_variance: totalVariance,
    },
  };
};

/**
 * Record the physical count of one or more items and compute the variance.
 *
 * @param {number} tenantId
 * @param {number} stockCountId
 * @param {Array<{inventory_item_id:number, counted_quantity:number, notes?:string}>} counts
 */
exports.recordStockCountsDB = async (tenantId, stockCountId, counts = []) => {
  const { withTransaction } = db();

  const list = Array.isArray(counts) ? counts : [];
  if (!list.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "At least one counted item is required");
  }

  await withTransaction(async (conn) => {
    const sessionRows = await conn.query(
      `SELECT id, status FROM stock_count_sessions WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [stockCountId, tenantId]
    );
    if (!sessionRows.length) {
      throw AppError.notFound("STOCK_COUNT_NOT_FOUND", "Stock count not found");
    }
    if (!["draft", "counted"].includes(sessionRows[0].status)) {
      throw AppError.conflict(
        "STOCK_COUNT_NOT_EDITABLE",
        "Only a draft stock count can be edited"
      );
    }

    for (const count of list) {
      const itemId = Number(count.inventory_item_id);
      const counted = Math.round((Number(count.counted_quantity) || 0) * 10000) / 10000;

      const rows = await conn.query(
        `SELECT sci.id, sci.system_quantity, sci.unit_cost
           FROM stock_count_items sci
          WHERE sci.stock_count_id = ? AND sci.inventory_item_id = ? AND sci.tenant_id = ?
          FOR UPDATE`,
        [stockCountId, itemId, tenantId]
      );
      if (!rows.length) {
        throw AppError.notFound("STOCK_COUNT_ITEM_NOT_FOUND", "The item is not part of this count");
      }

      const system = Math.round((Number(rows[0].system_quantity) || 0) * 10000) / 10000;
      const variance = Math.round((counted - system) * 10000) / 10000;
      const unitCost = Math.round((Number(rows[0].unit_cost) || 0) * 10000) / 10000;
      const varianceValue = Math.round(variance * unitCost * 100) / 100;

      await conn.query(
        `UPDATE stock_count_items
            SET counted_quantity = ?, variance_quantity = ?, variance_value = ?, notes = ?
          WHERE id = ? AND tenant_id = ?`,
        [counted, variance, varianceValue, count.notes || null, rows[0].id, tenantId]
      );
    }

    await conn.query(
      `UPDATE stock_count_sessions
          SET status = 'counted', counted_by = ?, counted_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [list.username || null, stockCountId, tenantId]
    );
  });

  return exports.getStockCountDB(tenantId, stockCountId);
};

/**
 * Submit a counted stock count for approval.
 * @param {number} tenantId
 * @param {number} stockCountId
 * @param {string} [username]
 */
exports.submitStockCountDB = async (tenantId, stockCountId, username = null) => {
  const { query } = db();
  const rows = await query(
    `SELECT id, status FROM stock_count_sessions WHERE id = ? AND tenant_id = ?`,
    [stockCountId, tenantId]
  );
  if (!rows.length) throw AppError.notFound("STOCK_COUNT_NOT_FOUND", "Stock count not found");
  if (rows[0].status !== "counted") {
    throw AppError.conflict(
      "STOCK_COUNT_NOT_SUBMITTABLE",
      "Only a counted stock count can be submitted"
    );
  }
  await query(
    `UPDATE stock_count_sessions SET status = 'pending_approval' WHERE id = ? AND tenant_id = ?`,
    [stockCountId, tenantId]
  );
  return exports.getStockCountDB(tenantId, stockCountId);
};

/**
 * Approve the variances of a stock count.
 * @param {number} tenantId
 * @param {number} stockCountId
 * @param {string} [username]
 */
exports.approveStockCountDB = async (tenantId, stockCountId, username = null) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, status FROM stock_count_sessions WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [stockCountId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("STOCK_COUNT_NOT_FOUND", "Stock count not found");
    if (rows[0].status !== "pending_approval") {
      throw AppError.conflict(
        "STOCK_COUNT_NOT_APPROVABLE",
        "Only a stock count waiting for approval can be approved"
      );
    }

    await conn.query(
      `UPDATE stock_count_items SET status = 'approved'
        WHERE stock_count_id = ? AND tenant_id = ? AND status = 'pending'`,
      [stockCountId, tenantId]
    );

    await conn.query(
      `UPDATE stock_count_sessions
          SET status = 'approved', approved_by = ?, approved_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [username, stockCountId, tenantId]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.APPROVAL,
      entity: "stock_count",
      entity_id: stockCountId,
      summary: "Approved stock count variance",
    },
    { tenant_id: tenantId, username }
  );

  return exports.getStockCountDB(tenantId, stockCountId);
};

/**
 * Post the approved variances: the stock is adjusted and the movement is
 * written to the inventory log.
 *
 * @param {number} tenantId
 * @param {number} stockCountId
 * @param {string} [username]
 */
exports.postStockCountDB = async (tenantId, stockCountId, username = null) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const sessionRows = await conn.query(
      `SELECT id, status, location_id, count_number FROM stock_count_sessions
        WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [stockCountId, tenantId]
    );
    if (!sessionRows.length) {
      throw AppError.notFound("STOCK_COUNT_NOT_FOUND", "Stock count not found");
    }
    if (sessionRows[0].status !== "approved") {
      throw AppError.conflict(
        "STOCK_COUNT_NOT_POSTABLE",
        "Only an approved stock count can be posted"
      );
    }
    const session = sessionRows[0];

    const [lines] = await conn.query(
      `SELECT id, inventory_item_id, system_quantity, counted_quantity, variance_quantity, unit_cost
         FROM stock_count_items
        WHERE stock_count_id = ? AND tenant_id = ? AND status = 'approved'
        FOR UPDATE`,
      [stockCountId, tenantId]
    );

    for (const line of lines) {
      const variance = Math.round((Number(line.variance_quantity) || 0) * 10000) / 10000;
      if (variance === 0) {
        await conn.query(
          `UPDATE stock_count_items SET status = 'posted' WHERE id = ? AND tenant_id = ?`,
          [line.id, tenantId]
        );
        continue;
      }

      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId: line.inventory_item_id,
        delta: variance,
        type: variance > 0 ? "IN" : "OUT",
        log: {
          note: `Stock count ${session.count_number} adjustment`,
          createdBy: username,
          locationId: session.location_id,
          referenceType: "adjustment",
          referenceId: stockCountId,
          unitCost: Number(line.unit_cost) || 0,
        },
      });

      if (session.location_id) {
        await inventory().applyLocationStockDelta(conn, {
          tenantId,
          locationId: session.location_id,
          itemId: line.inventory_item_id,
          delta: variance,
        });
      }

      await conn.query(
        `UPDATE stock_count_items SET status = 'posted' WHERE id = ? AND tenant_id = ?`,
        [line.id, tenantId]
      );
    }

    await conn.query(
      `UPDATE stock_count_sessions
          SET status = 'posted', posted_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [stockCountId, tenantId]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "stock_count",
      entity_id: stockCountId,
      summary: "Posted stock count adjustments",
    },
    { tenant_id: tenantId, username }
  );

  return exports.getStockCountDB(tenantId, stockCountId);
};

exports.STOCK_COUNT_STATUSES = STOCK_COUNT_STATUSES;
exports.LOCATION_TYPES = LOCATION_TYPES;
exports.pickLocationFields = pickLocationFields;

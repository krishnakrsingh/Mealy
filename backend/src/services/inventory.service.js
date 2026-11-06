/**
 * Inventory items, stock movements and the shared stock primitives.
 *
 * This module is the foundation of the inventory & procurement area:
 *
 *   - the legacy item endpoints (`/inventory`, `/inventory/logs`,
 *     `/inventory/dashboard`) keep working exactly as before;
 *   - the shared stock primitives (`lockInventoryRow`, `applyStockDelta`,
 *     `rollForwardAverageCost`) are used by every other procurement service so
 *     that a stock mutation is ALWAYS
 *       * executed inside `withTransaction`,
 *       * executed against a row locked with `SELECT ... FOR UPDATE`,
 *       * written to `inventory_logs` with the new reference columns.
 *
 * The database pool is loaded lazily so this module stays importable in a
 * test process that has no `DATABASE_URL` configured (pure helpers are
 * unit tested without a database).
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

/* -------------------------------------------------------------------------- */
/* Lazy DB access                                                              */
/* -------------------------------------------------------------------------- */

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/** Row lock helper (`SELECT ... FOR UPDATE`) on the shared pool. */
function lockRows(conn, sql, params = []) {
  return db().lockRows(conn, sql, params);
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

/* -------------------------------------------------------------------------- */
/* Pure numeric helpers                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Every quantity in the platform is stored as DECIMAL(14,4). To keep the
 * arithmetic exact the helpers below work on integers scaled by 10^4
 * ("ten-thousandths") and only convert back to a number at the boundary.
 */
const QTY_SCALE = 10000;

/**
 * @param {*} value
 * @returns {number} integer scaled by 10^4
 */
function toScaledQty(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * QTY_SCALE);
}

/**
 * @param {number} scaled integer scaled by 10^4
 * @returns {number} number rounded to 4 decimal places
 */
function fromScaledQty(scaled) {
  const n = Number(scaled);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / QTY_SCALE;
}

/**
 * Round a quantity to 4 decimal places (the DECIMAL(14,4) precision).
 * @param {*} value
 * @returns {number}
 */
function roundQty(value) {
  return fromScaledQty(toScaledQty(value));
}

/**
 * Add two quantities without float drift.
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function addQty(a, b) {
  return fromScaledQty(toScaledQty(a) + toScaledQty(b));
}

/**
 * Subtract two quantities without float drift.
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function subQty(a, b) {
  return fromScaledQty(toScaledQty(a) - toScaledQty(b));
}

/**
 * Compare two quantities.
 * @param {number} a
 * @param {number} b
 * @returns {number} -1 | 0 | 1
 */
function cmpQty(a, b) {
  const d = toScaledQty(a) - toScaledQty(b);
  return d < 0 ? -1 : d > 0 ? 1 : 0;
}

/**
 * Weighted average cost roll-forward (pure).
 *
 *   newCost = (oldQty * oldCost + receivedQty * receivedCost) / (oldQty + receivedQty)
 *
 * When the item had no stock the received cost simply becomes the new average.
 *
 * @param {number} currentQty
 * @param {number} currentAvgCost
 * @param {number} receivedQty
 * @param {number} receivedCost
 * @returns {number} the new weighted average unit cost (4 dp)
 */
function rollForwardAverageCost(currentQty, currentAvgCost, receivedQty, receivedCost) {
  const cq = toScaledQty(currentQty);
  const cc = toScaledQty(currentAvgCost);
  const rq = toScaledQty(receivedQty);
  const rc = toScaledQty(receivedCost);

  const newQty = cq + rq;
  if (newQty <= 0) return 0;

  // value is scaled by 10^8 (qty 10^4 * cost 10^4); dividing by newQty (10^4)
  // yields a cost scaled by 10^4 again.
  const value = cq * cc + rq * rc;
  return fromScaledQty(Math.round(value / newQty));
}

/**
 * Stock status of an item, derived from its quantity and threshold.
 * Mirrors the legacy behaviour: `out` when empty, `low` at or below the
 * threshold, `in` otherwise.
 *
 * @param {number} quantity
 * @param {number} minQuantityThreshold
 * @returns {"in"|"low"|"out"}
 */
function computeStockStatus(quantity, minQuantityThreshold) {
  const q = Number(quantity) || 0;
  const t = Number(minQuantityThreshold) || 0;
  if (q > 0 && q <= t) return "low";
  if (q > t) return "in";
  return "out";
}

/**
 * Shape a money amount for the API: minor units + a formatted string.
 * @param {number} major
 * @param {string} [currency]
 * @returns {{minor:number, formatted:string}}
 */
function shapeMoney(major, currency = "INR") {
  const minor = money.toMinor(major, currency);
  return { minor, formatted: money.format(minor, currency) };
}

/* -------------------------------------------------------------------------- */
/* Shared stock primitives                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Lock an inventory item row for the current transaction.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {number} itemId
 * @returns {Promise<object|null>} the locked row
 */
async function lockInventoryRow(conn, tenantId, itemId) {
  const rows = await lockRows(
    conn,
    `SELECT id, title, quantity, unit, min_quantity_threshold, status, cost_price,
            location_id, supplier_id, track_batches
       FROM inventory_items
      WHERE id = ? AND tenant_id = ?`,
    [itemId, tenantId]
  );
  return rows[0] || null;
}

/**
 * Apply a signed quantity delta to an inventory item and write the matching
 * `inventory_logs` row.
 *
 * The caller MUST already hold the row lock (see `lockInventoryRow`) and be
 * inside a transaction.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {object} params
 * @param {number} params.tenantId
 * @param {number} params.itemId
 * @param {number} params.delta signed quantity change (may be negative)
 * @param {string} params.type "IN" | "OUT" | "WASTAGE"
 * @param {boolean} [params.allowNegative=false] when the tenant allows
 *        overselling, a movement may take the quantity below zero. Every such
 *        movement is written to the audit trail as `negative_stock`.
 * @param {object} [params.log] { note, referenceType, referenceId, unitCost, locationId, createdBy }
 * @returns {Promise<{previousQuantity:number,newQuantity:number,status:string}>}
 */
async function applyStockDelta(conn, params) {
  const {
    tenantId,
    itemId,
    delta,
    type,
    allowNegative = false,
    log = {},
  } = params;

  const row = await lockInventoryRow(conn, tenantId, itemId);
  if (!row) throw AppError.notFound("INVENTORY_ITEM_NOT_FOUND", "Inventory item not found");

  const previousQuantity = roundQty(Number(row.quantity) || 0);
  const newQuantity = addQty(previousQuantity, delta);

  /* One policy for every stock writer (MON-04): the movement is refused
     unless the caller explicitly says the tenant allows negative stock. */
  if (newQuantity < 0 && !allowNegative) {
    throw AppError.conflict(
      "INSUFFICIENT_STOCK",
      "Not enough stock to complete this movement"
    );
  }

  const threshold = Number(row.min_quantity_threshold) || 0;
  const status = computeStockStatus(newQuantity, threshold);

  await conn.query(
    `UPDATE inventory_items
        SET quantity = ?, status = ?
      WHERE id = ? AND tenant_id = ?`,
    [newQuantity, status, itemId, tenantId]
  );

  await conn.query(
    `INSERT INTO inventory_logs
      (tenant_id, inventory_item_id, type, quantity_change, previous_quantity, new_quantity,
       note, created_by, location_id, reason_id, reference_type, reference_id, unit_cost, balance_after)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      itemId,
      type,
      Math.abs(roundQty(delta)),
      previousQuantity,
      newQuantity,
      log.note || null,
      log.createdBy || null,
      log.locationId || null,
      log.reasonId || null,
      log.referenceType || null,
      log.referenceId === undefined || log.referenceId === null ? null : String(log.referenceId),
      roundQty(log.unitCost || 0),
      newQuantity,
    ]
  );

  /* A negative balance is only possible when the caller passed
     `allowNegative`; record who did it and what the movement was, in the same
     transaction as the movement itself. */
  if (newQuantity < 0) {
    await audit().record(
      {
        action: audit().ACTIONS.NEGATIVE_STOCK,
        entity: "inventory_item",
        entity_id: itemId,
        summary: `${row.title || `Inventory item ${itemId}`} went negative: ${previousQuantity} -> ${newQuantity}`,
        before: { quantity: previousQuantity },
        after: { quantity: newQuantity },
        meta: {
          type,
          delta: roundQty(delta),
          reference_type: log.referenceType || null,
          reference_id:
            log.referenceId === undefined || log.referenceId === null
              ? null
              : String(log.referenceId),
          source: log.note || null,
          allowed_by: "allow_negative_stock",
        },
      },
      { tenant_id: tenantId, username: log.createdBy || null },
      conn
    );
  }

  /* the low stock alert fires the moment the stock crosses the threshold */
  if (status === "low" || status === "out") {
    emitLowStock({
      tenant_id: tenantId,
      inventory_item_id: itemId,
      title: row.title,
      quantity: newQuantity,
      min_quantity_threshold: threshold,
      unit: row.unit,
      status,
    });
  }

  return { previousQuantity, newQuantity, status };
}

/**
 * ARC-04: the single writer of inventory cost fields. Every service that
 * needs to move cost_price / last_purchase_price must call this on its open
 * transaction connection, so stock rules cannot diverge again. Quantity and
 * movement writes stay in applyStockDelta; this owns cost only.
 *
 * @param {import('mysql2/promise').PoolConnection} conn open transaction
 * @param {object} params { tenantId, itemId, costPrice?, lastPurchasePrice? }
 */
async function updateInventoryCost(conn, params) {
  const { tenantId, itemId, costPrice, lastPurchasePrice } = params;
  const sets = [];
  const values = [];
  if (costPrice !== undefined && costPrice !== null) {
    const v = Number(costPrice);
    if (!Number.isFinite(v) || v < 0) throw AppError.badRequest("VALIDATION_ERROR", "costPrice must be non-negative");
    sets.push("cost_price = ?");
    values.push(v);
  }
  if (lastPurchasePrice !== undefined && lastPurchasePrice !== null) {
    const v = Number(lastPurchasePrice);
    if (!Number.isFinite(v) || v < 0) throw AppError.badRequest("VALIDATION_ERROR", "lastPurchasePrice must be non-negative");
    sets.push("last_purchase_price = ?");
    values.push(v);
  }
  if (!sets.length) return { updated: false };
  const [result] = await conn.query(
    `UPDATE inventory_items SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
    [...values, itemId, tenantId]
  );
  return { updated: result.affectedRows > 0 };
}

/**
 * Read (and create when missing) the `location_stock` row of an item.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {number} locationId
 * @param {number} itemId
 * @returns {Promise<{id:number, quantity:number, average_cost:number}>}
 */
async function ensureLocationStock(conn, tenantId, locationId, itemId) {
  const rows = await lockRows(
    conn,
    `SELECT id, quantity, average_cost
       FROM location_stock
      WHERE location_id = ? AND inventory_item_id = ? AND tenant_id = ?`,
    [locationId, itemId, tenantId]
  );
  if (rows[0]) {
    return {
      id: rows[0].id,
      quantity: roundQty(Number(rows[0].quantity) || 0),
      average_cost: roundQty(Number(rows[0].average_cost) || 0),
    };
  }

  const [result] = await conn.query(
    `INSERT INTO location_stock (location_id, inventory_item_id, tenant_id, quantity, average_cost)
     VALUES (?, ?, ?, 0, 0)`,
    [locationId, itemId, tenantId]
  );
  return { id: result.insertId, quantity: 0, average_cost: 0 };
}

/**
 * Does a `location_stock` row exist for an item at a location?
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {number} locationId
 * @param {number} itemId
 * @returns {Promise<boolean>}
 */
async function locationStockExists(conn, tenantId, locationId, itemId) {
  const rows = await conn.query(
    `SELECT id
       FROM location_stock
      WHERE location_id = ? AND inventory_item_id = ? AND tenant_id = ?
      LIMIT 1`,
    [locationId, itemId, tenantId]
  );
  return rows[0].length > 0;
}

/**
 * Add (or remove) stock at a location and roll the location weighted average
 * cost forward.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {object} params
 * @param {number} params.tenantId
 * @param {number} params.locationId
 * @param {number} params.itemId
 * @param {number} params.delta signed quantity change
 * @param {number} [params.unitCost] the cost of the incoming stock
 * @param {boolean} [params.skipWhenMissing] do nothing when the item was
 *        never stocked at this location (the item level quantity is still
 *        authoritative)
 * @returns {Promise<{quantity:number, average_cost:number, skipped?:boolean}>}
 */
async function applyLocationStockDelta(conn, params) {
  const {
    tenantId,
    locationId,
    itemId,
    delta,
    unitCost = 0,
    skipWhenMissing = false,
  } = params;

  if (skipWhenMissing) {
    const exists = await locationStockExists(conn, tenantId, locationId, itemId);
    if (!exists) return { quantity: 0, average_cost: 0, skipped: true };
  }

  const stock = await ensureLocationStock(conn, tenantId, locationId, itemId);
  const newQuantity = addQty(stock.quantity, delta);
  if (newQuantity < 0) {
    throw AppError.conflict(
      "INSUFFICIENT_LOCATION_STOCK",
      "Not enough stock at the source location"
    );
  }

  const newCost =
    delta >= 0
      ? rollForwardAverageCost(stock.quantity, stock.average_cost, delta, unitCost)
      : stock.average_cost;

  await conn.query(
    `UPDATE location_stock
        SET quantity = ?, average_cost = ?
      WHERE id = ? AND tenant_id = ?`,
    [newQuantity, newCost, stock.id, tenantId]
  );

  return { quantity: newQuantity, average_cost: newCost };
}

/**
 * Publish a low-stock event when an item drops to or below its threshold.
 * @param {object} payload
 */
function emitLowStock(payload) {
  try {
    events().emit("inventory.low_stock", payload);
  } catch (e) {
    /* events must never break a stock mutation */
  }
}

/* -------------------------------------------------------------------------- */
/* Legacy inventory item endpoints                                             */
/* -------------------------------------------------------------------------- */

/**
 * Create an inventory item and its opening log entry.
 *
 * @param {string} title
 * @param {number} quantity
 * @param {string} unit
 * @param {number} minQuantityThreshold
 * @param {number} tenantId
 * @param {string} username
 * @param {object} [details] optional procurement fields (cost_price, supplier_id, ...)
 * @returns {Promise<number>} the new item id
 */
exports.addInventoryItemDB = async (
  title,
  quantity,
  unit,
  minQuantityThreshold,
  tenantId,
  username,
  details = {}
) => {
  const { withTransaction } = db();

  return withTransaction(async (conn) => {
    const qty = roundQty(quantity);
    const status = computeStockStatus(qty, minQuantityThreshold);

    const [result] = await conn.query(
      `INSERT INTO inventory_items
        (title, quantity, unit, min_quantity_threshold, status, tenant_id,
         cost_price, supplier_id, barcode, reorder_quantity, location_id, outlet_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        qty,
        unit,
        roundQty(minQuantityThreshold),
        status,
        tenantId,
        roundQty(details.cost_price || 0),
        details.supplier_id || null,
        details.barcode || null,
        details.reorder_quantity === undefined || details.reorder_quantity === null
          ? null
          : roundQty(details.reorder_quantity),
        details.location_id || null,
        details.outlet_id || null,
        details.notes || null,
      ]
    );

    const inventoryItemId = result.insertId;

    await conn.query(
      `INSERT INTO inventory_logs
        (tenant_id, inventory_item_id, type, quantity_change, previous_quantity, new_quantity, note, created_by)
       VALUES (?, ?, 'IN', ?, 0, ?, 'Initial stock', ?)`,
      [tenantId, inventoryItemId, qty, qty, username]
    );

    return inventoryItemId;
  });
};

/**
 * List inventory items filtered by stock status.
 *
 * @param {string|null} status "in" | "low" | "out" | "all" | null
 * @param {number} tenantId
 * @returns {Promise<{items:object[], statusCounts:object}>}
 */
exports.getInventoryItemsDB = async (status, tenantId) => {
  const { query } = db();

  const countsSql = `
    SELECT
      status,
      COUNT(*) AS count
    FROM inventory_items
    WHERE tenant_id = ?
    GROUP BY status
  `;

  const statusCounts = { in: 0, low: 0, out: 0 };
  const statusRows = await query(countsSql, [tenantId]);
  statusRows.forEach(({ status: rowStatus, count }) => {
    if (statusCountMapHas(statusCounts, rowStatus)) {
      statusCounts[rowStatus] = count;
    }
  });

  const baseColumns = `
    id,
    title,
    quantity,
    unit,
    min_quantity_threshold,
    status,
    tenant_id,
    created_at,
    updated_at
  `;

  if (status != "all") {
    const rows = await query(
      `SELECT ${baseColumns}
         FROM inventory_items
        WHERE tenant_id = ? AND status = ?
        ORDER BY id DESC`,
      [tenantId, status]
    );
    return { items: rows, statusCounts };
  }

  const rows = await query(
    `SELECT ${baseColumns}
       FROM inventory_items
      WHERE tenant_id = ?
      ORDER BY id DESC`,
    [tenantId]
  );
  return { items: rows, statusCounts };
};

function statusCountMapHas(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key);
}

/**
 * Update the editable fields of an inventory item.
 *
 * @param {number} itemId
 * @param {string} title
 * @param {string} unit
 * @param {number} minQuantityThreshold
 * @param {number} tenantId
 * @returns {Promise<void>}
 */
exports.updateInventoryItemDB = async (
  itemId,
  title,
  unit,
  minQuantityThreshold,
  tenantId
) => {
  const { query } = db();

  const rows = await query(
    `SELECT quantity FROM inventory_items WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [itemId, tenantId]
  );

  if (rows.length === 0) return;

  const quantity = roundQty(Number(rows[0].quantity) || 0);
  const status = computeStockStatus(quantity, minQuantityThreshold);

  await query(
    `UPDATE inventory_items
        SET title = ?, unit = ?, min_quantity_threshold = ?, status = ?
      WHERE id = ? AND tenant_id = ?`,
    [title, unit, roundQty(minQuantityThreshold), status, itemId, tenantId]
  );
};

/**
 * Update the procurement extensions of an inventory item (cost price,
 * supplier, barcode, reorder quantity, default location, notes).
 *
 * @param {number} tenantId
 * @param {number} itemId
 * @param {object} payload
 * @returns {Promise<object>} the updated row
 */
exports.updateInventoryItemDetailsDB = async (tenantId, itemId, payload = {}) => {
  const { queryOne, query } = db();

  const columns = {
    title: payload.title,
    unit: payload.unit,
    cost_price: payload.cost_price === undefined ? undefined : roundQty(payload.cost_price),
    supplier_id: payload.supplier_id === undefined ? undefined : payload.supplier_id,
    barcode: payload.barcode === undefined ? undefined : payload.barcode,
    hsn_code: payload.hsn_code === undefined ? undefined : payload.hsn_code,
    reorder_quantity:
      payload.reorder_quantity === undefined || payload.reorder_quantity === null
        ? undefined
        : roundQty(payload.reorder_quantity),
    location_id: payload.location_id === undefined ? undefined : payload.location_id,
    outlet_id: payload.outlet_id === undefined ? undefined : payload.outlet_id,
    track_batches: payload.track_batches === undefined ? undefined : payload.track_batches ? 1 : 0,
    is_active: payload.is_active === undefined ? undefined : payload.is_active ? 1 : 0,
    notes: payload.notes === undefined ? undefined : payload.notes,
  };

  const sets = [];
  const params = [];
  Object.entries(columns).forEach(([column, value]) => {
    if (value === undefined) return;
    sets.push(`${column} = ?`);
    params.push(value);
  });

  if (sets.length) {
    params.push(itemId, tenantId);
    await query(
      `UPDATE inventory_items SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      params
    );
  }

  const updated = await queryOne(
    `SELECT id, title, quantity, unit, min_quantity_threshold, status, cost_price, supplier_id,
            barcode, hsn_code, reorder_quantity, location_id, outlet_id, track_batches, is_active, notes
       FROM inventory_items
      WHERE id = ? AND tenant_id = ?`,
    [itemId, tenantId]
  );
  if (!updated) throw AppError.notFound("INVENTORY_ITEM_NOT_FOUND", "Inventory item not found");
  return updated;
};

/**
 * Record a manual stock movement (the legacy `add-stock-movement` endpoint).
 *
 * @param {import('express').Request} req
 * @param {number} itemId
 * @param {string} movementType "IN" | "OUT" | "WASTAGE"
 * @param {number} quantity
 * @param {string} note
 * @param {number} tenantId
 * @param {string} username
 * @returns {Promise<void>}
 */
exports.addInventoryItemStockMovementDB = async (
  req,
  itemId,
  movementType,
  quantity,
  note,
  tenantId,
  username
) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const rows = await lockRows(
      conn,
      `SELECT quantity, min_quantity_threshold, location_id, cost_price
         FROM inventory_items
        WHERE id = ? AND tenant_id = ?`,
      [itemId, tenantId]
    );
    if (rows.length === 0) throw new Error(req.__("inventory_item_not_found_message"));

    let deltaQuantity;    switch (movementType) {
      case "IN":
        deltaQuantity = roundQty(quantity);
        break;
      case "OUT":
      case "WASTAGE":
        deltaQuantity = -1 * roundQty(quantity);
        break;
      default:
        throw new Error(req.__("invalid_movement_type_message"));
    }

    try {
      await applyStockDelta(conn, {
        tenantId,
        itemId,
        delta: deltaQuantity,
        type: movementType,
        log: {
          note: note || null,
          createdBy: username,
          referenceType: "manual",
          unitCost: roundQty(rows[0].cost_price || 0),
          locationId: rows[0].location_id || null,
        },
      });
    } catch (error) {
      /* keep the legacy endpoint's translated 400 instead of leaking the
         shared primitive's machine-readable error */
      if (error.code === "INSUFFICIENT_STOCK") {
        throw new Error(req.__("insufficient_inventory_quantity_message"));
      }
      throw error;
    }

    /* keep the location breakdown in sync with the item quantity when the
       item has a home location */
    if (rows[0].location_id) {
      await applyLocationStockDelta(conn, {
        tenantId,
        locationId: rows[0].location_id,
        itemId,
        delta: deltaQuantity,
        unitCost: roundQty(rows[0].cost_price || 0),
        skipWhenMissing: true,
      });
    }
  });
};

/**
 * Delete an inventory item.
 * @param {number} itemId
 * @param {number} tenantId
 */
exports.deleteInventoryItemDB = async (itemId, tenantId) => {
  const { query } = db();
  await query(`DELETE FROM inventory_items WHERE id = ? AND tenant_id = ?`, [itemId, tenantId]);
};

/* -------------------------------------------------------------------------- */
/* Logs & dashboard                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Build the WHERE fragment + parameters of a date filter.
 * @param {string} field
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @returns {{filter:string, params:Array}}
 */
const getFilterCondition = (field, type, from, to) => {
  const params = [];
  let filter = "";

  switch (type) {
    case "custom": {
      params.push(from, to);
      filter = `DATE(${field}) >= ? AND DATE(${field}) <= ?`;
      break;
    }
    case "today": {
      filter = `DATE(${field}) = CURDATE()`;
      break;
    }
    case "this_month": {
      filter = `YEAR(${field}) = YEAR(NOW()) AND MONTH(${field}) = MONTH(NOW())`;
      break;
    }
    case "last_month": {
      filter = `MONTH(${field}) = MONTH(DATE_ADD(NOW(), INTERVAL -1 MONTH)) AND YEAR(${field}) = YEAR(DATE_ADD(NOW(), INTERVAL -1 MONTH))`;
      break;
    }
    case "last_7days": {
      filter = `DATE(${field}) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND DATE(${field}) <= CURDATE()`;
      break;
    }
    case "yesterday": {
      filter = `DATE(${field}) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    case "tomorrow": {
      filter = `DATE(${field}) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    default: {
      filter = "1 = 1";
    }
  }

  return { params, filter };
};

exports.getFilterCondition = getFilterCondition;

/**
 * List inventory movement logs.
 * @param {string} movementType
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @param {number} tenantId
 */
exports.getInventoryLogsDB = async (movementType, type, from, to, tenantId) => {
  const { query } = db();

  const { filter, params } = getFilterCondition("l.created_at", type, from, to);
  const queryParams = [tenantId, ...params];
  const movementTypeFilter = movementType && movementType != "all" ? "AND l.type = ?" : "";

  if (movementTypeFilter) {
    queryParams.push(movementType);
  }

  const rows = await query(
    `SELECT
        l.id,
        l.inventory_item_id,
        i.title,
        i.unit,
        l.type,
        l.quantity_change AS quantity,
        l.note,
        l.created_by,
        l.created_at,
        l.location_id,
        l.reason_id,
        l.reference_type,
        l.reference_id,
        l.unit_cost,
        l.balance_after
      FROM inventory_logs l
      JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE l.tenant_id = ? AND ${filter} ${movementTypeFilter}
      ORDER BY l.created_at DESC`,
    queryParams
  );
  return rows;
};

/**
 * Cumulative stock movements per item.
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @param {number} tenantId
 */
exports.getCummulativeInventoryMovementsDB = async (type, from, to, tenantId) => {
  const { query } = db();
  const { filter, params } = getFilterCondition("l.created_at", type, from, to);

  return query(
    `SELECT
        l.inventory_item_id,
        i.title,
        i.unit,
        SUM(CASE WHEN l.type = 'IN' THEN l.quantity_change ELSE 0 END) AS total_in,
        SUM(CASE WHEN l.type = 'OUT' THEN l.quantity_change ELSE 0 END) AS total_out,
        SUM(CASE WHEN l.type = 'WASTAGE' THEN l.quantity_change ELSE 0 END) AS total_wastage,
        COUNT(*) AS movement_count
      FROM inventory_logs l
      JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE l.tenant_id = ? AND ${filter}
      GROUP BY l.inventory_item_id
      ORDER BY (total_in + total_out + total_wastage) DESC`,
    [tenantId, ...params]
  );
};

/**
 * Usage versus current stock per item.
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @param {number} tenantId
 */
exports.getInventoryUsageVsCurrentStockDB = async (type, from, to, tenantId) => {
  const { query } = db();
  const { filter, params } = getFilterCondition("l.created_at", type, from, to);

  return query(
    `SELECT
        i.id AS inventory_item_id,
        i.title,
        i.quantity AS current_stock,
        i.min_quantity_threshold,
        i.unit,
        i.status,
        SUM(CASE WHEN l.type = 'OUT' THEN l.quantity_change ELSE 0 END) AS total_usage
      FROM inventory_items i
      LEFT JOIN inventory_logs l
        ON l.inventory_item_id = i.id AND l.tenant_id = i.tenant_id AND ${filter}
      WHERE i.tenant_id = ?
      GROUP BY i.id
      ORDER BY total_usage DESC`,
    [...params, tenantId]
  );
};

/* -------------------------------------------------------------------------- */
/* Procurement extensions of the item list                                     */
/* -------------------------------------------------------------------------- */

/**
 * List inventory items with their procurement fields (cost price, supplier,
 * barcode, reorder quantity, location) — used by the procurement screens.
 *
 * @param {number} tenantId
 * @param {object} [filters] { search, status, locationId, supplierId, page, perPage }
 */
exports.listInventoryItemsExtendedDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["i.tenant_id = ?"];
  const params = [tenantId];

  if (filters.search) {
    where.push("(i.title LIKE ? OR i.barcode LIKE ?)");
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.status && filters.status !== "all") {
    where.push("i.status = ?");
    params.push(filters.status);
  }
  if (filters.locationId) {
    where.push("i.location_id = ?");
    params.push(filters.locationId);
  }
  if (filters.supplierId) {
    where.push("i.supplier_id = ?");
    params.push(filters.supplierId);
  }

  const perPage = Math.min(Math.max(Number(filters.perPage) || 50, 1), 200);
  const page = Math.max(Number(filters.page) || 1, 1);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT i.id, i.title, i.quantity, i.unit, i.min_quantity_threshold, i.status,
            i.cost_price, i.supplier_id, i.barcode, i.hsn_code, i.reorder_quantity,
            i.location_id, i.outlet_id, i.track_batches, i.is_active, i.notes,
            s.name AS supplier_name,
            l.name AS location_name,
            COALESCE(ls.quantity, 0) AS location_quantity,
            COALESCE(ls.average_cost, 0) AS location_average_cost
       FROM inventory_items i
       LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
       LEFT JOIN locations l ON l.id = i.location_id AND l.tenant_id = i.tenant_id
       LEFT JOIN location_stock ls
              ON ls.inventory_item_id = i.id AND ls.tenant_id = i.tenant_id
             AND ls.location_id = COALESCE(i.location_id, 0)
      WHERE ${where.join(" AND ")}
      ORDER BY i.id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const totals = await query(
    `SELECT COUNT(*) AS total FROM inventory_items i WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    items: rows,
    pagination: {
      page,
      perPage,
      total: Number(totals[0]?.total || 0),
      totalPages: Math.ceil(Number(totals[0]?.total || 0) / perPage),
    },
  };
};

/**
 * Bulk update the cost price (and optionally the supplier) of many items.
 *
 * @param {number} tenantId
 * @param {Array<{id:number, cost_price?:number, supplier_id?:number|null}>} updates
 * @param {string} [username]
 * @returns {Promise<{updated:number}>}
 */
exports.bulkUpdateItemPricesDB = async (tenantId, updates, username = null) => {
  const { withTransaction } = db();
  const list = Array.isArray(updates) ? updates : [];

  return withTransaction(async (conn) => {
    let updated = 0;
    for (const update of list) {
      const id = Number(update.id);
      if (!Number.isInteger(id) || id <= 0) continue;

      const sets = [];
      const params = [];
      if (update.cost_price !== undefined && update.cost_price !== null) {
        sets.push("cost_price = ?");
        params.push(roundQty(update.cost_price));
      }
      if (update.supplier_id !== undefined) {
        sets.push("supplier_id = ?");
        params.push(update.supplier_id || null);
      }
      if (!sets.length) continue;

      params.push(id, tenantId);
      const [result] = await conn.query(
        `UPDATE inventory_items SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
        params
      );
      updated += result.affectedRows || 0;
    }

    if (updated) {
      await audit().record(
        {
          action: audit().ACTIONS.UPDATE,
          entity: "inventory_item",
          entity_id: null,
          summary: `Bulk updated prices of ${updated} inventory item(s)`,
          meta: { updated },
        },
        { tenant_id: tenantId, username }
      );
    }

    return { updated };
  });
};

/**
 * Preview a bulk stock adjustment (what WOULD change).
 *
 * @param {number} tenantId
 * @param {Array<{id:number, quantity:number}>} adjustments
 */
exports.previewBulkStockAdjustmentDB = async (tenantId, adjustments) => {
  const { query } = db();
  const list = (Array.isArray(adjustments) ? adjustments : []).filter(
    (a) => Number.isInteger(Number(a.id)) && Number(a.id) > 0
  );
  if (!list.length) return { items: [] };

  const ids = list.map((a) => Number(a.id));
  const placeholders = ids.map(() => "?").join(",");

  const rows = await query(
    `SELECT id, title, quantity, unit, min_quantity_threshold, status, cost_price
       FROM inventory_items
      WHERE tenant_id = ? AND id IN (${placeholders})`,
    [tenantId, ...ids]
  );

  const byId = new Map(rows.map((r) => [Number(r.id), r]));

  return {
    items: list.map((adjustment) => {
      const id = Number(adjustment.id);
      const row = byId.get(id);
      const current = roundQty(Number(row?.quantity) || 0);
      const target = roundQty(Number(adjustment.quantity));
      const newQuantity = target;
      return {
        id,
        title: row?.title || null,
        unit: row?.unit || null,
        current_quantity: current,
        new_quantity: newQuantity,
        delta: subQty(newQuantity, current),
        cost_price: roundQty(Number(row?.cost_price) || 0),
        current_status: row?.status || null,
        new_status: computeStockStatus(newQuantity, Number(row?.min_quantity_threshold) || 0),
        found: !!row,
      };
    }),
  };
};

/**
 * Apply a bulk stock adjustment. Every line is applied inside one
 * transaction with the inventory row locked.
 *
 * @param {number} tenantId
 * @param {Array<{id:number, quantity:number, note?:string}>} adjustments
 * @param {string} [username]
 */
exports.applyBulkStockAdjustmentDB = async (tenantId, adjustments, username = null) => {
  const { withTransaction } = db();
  const list = (Array.isArray(adjustments) ? adjustments : []).filter(
    (a) => Number.isInteger(Number(a.id)) && Number(a.id) > 0
  );

  return withTransaction(async (conn) => {
    const applied = [];
    for (const adjustment of list) {
      const id = Number(adjustment.id);
      const row = await lockInventoryRow(conn, tenantId, id);
      if (!row) throw AppError.notFound("INVENTORY_ITEM_NOT_FOUND", "Inventory item not found");

      const current = roundQty(Number(row.quantity) || 0);
      const target = roundQty(Number(adjustment.quantity));
      const delta = subQty(target, current);
      if (delta === 0) {
        applied.push({ id, quantity: current, changed: false });
        continue;
      }

      const result = await applyStockDelta(conn, {
        tenantId,
        itemId: id,
        delta,
        type: delta > 0 ? "IN" : "OUT",
        log: {
          note: adjustment.note || "Bulk stock adjustment",
          createdBy: username,
          referenceType: "adjustment",
          unitCost: roundQty(row.cost_price || 0),
        },
      });

      applied.push({ id, quantity: result.newQuantity, changed: true });
    }

    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "inventory_item",
        entity_id: null,
        summary: `Bulk stock adjustment of ${applied.length} item(s)`,
        meta: { applied },
      },
      { tenant_id: tenantId, username }
    );

    return { applied };
  });
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                     */
/* -------------------------------------------------------------------------- */

exports.QTY_SCALE = QTY_SCALE;
exports.toScaledQty = toScaledQty;
exports.fromScaledQty = fromScaledQty;
exports.roundQty = roundQty;
exports.addQty = addQty;
exports.subQty = subQty;
exports.cmpQty = cmpQty;
exports.rollForwardAverageCost = rollForwardAverageCost;
exports.computeStockStatus = computeStockStatus;
exports.shapeMoney = shapeMoney;
exports.lockInventoryRow = lockInventoryRow;
exports.applyStockDelta = applyStockDelta;
exports.updateInventoryCost = updateInventoryCost;
exports.ensureLocationStock = ensureLocationStock;
exports.locationStockExists = locationStockExists;
exports.applyLocationStockDelta = applyLocationStockDelta;
exports.emitLowStock = emitLowStock;

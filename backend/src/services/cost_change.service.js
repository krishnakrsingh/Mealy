/**
 * Inventory cost-change provenance (feature 5.23).
 *
 * "Why did the food cost jump?" is only answerable if every move of an item's
 * unit cost is attributed to the purchase, recipe, wastage, production run,
 * revaluation or import that caused it. Each move is one `cost_change_log`
 * row with the old and new cost, the variance and a reference back to the
 * source document.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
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

const SOURCES = ["purchase", "recipe", "manual", "wastage", "revaluation", "import", "production"];

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/** Round a cost to the 4 decimals the DECIMAL(14,4) columns store. */
function roundCost(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10000) / 10000;
}

/**
 * Variance between two unit costs.
 * @param {number} oldCost
 * @param {number} newCost
 * @returns {{ variance:number, percent:number, direction:'up'|'down'|'flat' }}
 */
function computeCostVariance(oldCost, newCost) {
  const before = roundCost(oldCost);
  const after = roundCost(newCost);
  const variance = roundCost(after - before);
  const percent = before === 0 ? (after === 0 ? 0 : 100) : roundCost((variance / before) * 100);
  return {
    variance,
    percent,
    direction: variance > 0 ? "up" : variance < 0 ? "down" : "flat",
  };
}

/** Reject an unknown source before it reaches the enum. */
function normaliseSource(source) {
  const value = String(source || "").trim();
  if (!SOURCES.includes(value)) {
    throw AppError.badRequest("VALIDATION_ERROR", `source must be one of ${SOURCES.join(", ")}`);
  }
  return value;
}

/** A log row as the API returns it. */
function toCostChange(row) {
  return {
    id: row.id,
    inventory_item_id: row.inventory_item_id,
    item_title: row.title || null,
    source: row.source,
    old_cost: Number(row.old_cost) || 0,
    new_cost: Number(row.new_cost) || 0,
    variance: Number(row.variance) || 0,
    reference_type: row.reference_type || null,
    reference_id: row.reference_id || null,
    note: row.note || null,
    changed_by: row.changed_by || null,
    created_at: row.created_at,
  };
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

exports.recordCostChangeDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const source = normaliseSource(payload.source);
  const itemId = Number(payload.inventory_item_id);
  if (!itemId) throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id is required");

  const rawCost =
    payload.new_cost !== undefined && payload.new_cost !== null
      ? payload.new_cost
      : payload.new_cost_minor !== undefined && payload.new_cost_minor !== null
        ? Number(payload.new_cost_minor) / 100
        : null;
  const numericCost = rawCost === null ? NaN : Number(rawCost);
  if (!Number.isFinite(numericCost) || numericCost < 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "new_cost is required and must be non-negative");
  }
  const newCost = roundCost(numericCost);

  const logged = await withTransaction(async (conn) => {
    const [items] = await conn.query(
      `SELECT id, title, cost_price FROM inventory_items
        WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [itemId, tenantId]
    );
    const item = items[0];
    if (!item) throw AppError.notFound("INVENTORY_ITEM_NOT_FOUND", "Inventory item not found");

    const oldCost = roundCost(item.cost_price);
    const { variance } = computeCostVariance(oldCost, newCost);

    if (payload.update_item !== false) {
      await inventory().updateInventoryCost(conn, { tenantId, itemId, costPrice: newCost });
    }

    const [ins] = await conn.query(
      `INSERT INTO cost_change_log
         (tenant_id, inventory_item_id, source, old_cost, new_cost, variance,
          reference_type, reference_id, note, changed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        itemId,
        source,
        oldCost,
        newCost,
        variance,
        payload.reference_type ? String(payload.reference_type).slice(0, 64) : null,
        payload.reference_id ? String(payload.reference_id).slice(0, 64) : null,
        payload.note ? String(payload.note).slice(0, 500) : null,
        username,
      ]
    );

    const [rows] = await conn.query(
      `SELECT c.*, i.title FROM cost_change_log c
        LEFT JOIN inventory_items i ON i.id = c.inventory_item_id AND i.tenant_id = c.tenant_id
        WHERE c.id = ? AND c.tenant_id = ?`,
      [ins.insertId, tenantId]
    );
    return rows[0];
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "inventory_item_cost",
        entity_id: itemId,
        summary: `Cost changed by ${logged.variance} (${source})`,
        before: { cost: Number(logged.old_cost) },
        after: { cost: Number(logged.new_cost) },
        meta: { source, reference_type: logged.reference_type, reference_id: logged.reference_id },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return toCostChange(logged);
};

exports.listCostChangesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["c.tenant_id = ?"];
  const params = [tenantId];
  if (filters.inventory_item_id) {
    where.push("c.inventory_item_id = ?");
    params.push(Number(filters.inventory_item_id));
  }
  if (filters.source) {
    where.push("c.source = ?");
    params.push(normaliseSource(filters.source));
  }
  if (filters.from) {
    where.push("c.created_at >= ?");
    params.push(String(filters.from));
  }
  if (filters.to) {
    where.push("c.created_at <= ?");
    params.push(String(filters.to));
  }
  const rows = await query(
    `SELECT c.*, i.title FROM cost_change_log c
       LEFT JOIN inventory_items i ON i.id = c.inventory_item_id AND i.tenant_id = c.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY c.created_at DESC, c.id DESC LIMIT 500`,
    params
  );
  return rows.map(toCostChange);
};

/** Everything that ever moved one item's cost, newest first. */
exports.itemCostHistoryDB = async (tenantId, itemId) => {
  return exports.listCostChangesDB(tenantId, { inventory_item_id: itemId });
};

/** How much each source moved costs in a period. */
exports.costChangeSummaryDB = async (tenantId, from, to) => {
  const { query } = pool();
  const end = to || new Date().toISOString().slice(0, 10) + " 23:59:59";
  const start =
    from ||
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) + " 00:00:00";
  const rows = await query(
    `SELECT source, COUNT(*) AS changes,
            SUM(CASE WHEN variance > 0 THEN variance ELSE 0 END) AS increases,
            SUM(CASE WHEN variance < 0 THEN variance ELSE 0 END) AS decreases,
            SUM(variance) AS net
       FROM cost_change_log
      WHERE tenant_id = ? AND created_at >= ? AND created_at <= ?
      GROUP BY source ORDER BY source`,
    [tenantId, start, end]
  );
  return rows.map((row) => ({
    source: row.source,
    changes: Number(row.changes) || 0,
    increases: Number(row.increases) || 0,
    decreases: Number(row.decreases) || 0,
    net: Number(row.net) || 0,
  }));
};

exports.SOURCES = SOURCES;
exports.roundCost = roundCost;
exports.computeCostVariance = computeCostVariance;
exports.normaliseSource = normaliseSource;
exports.toCostChange = toCostChange;

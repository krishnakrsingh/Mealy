/**
 * Inventory valuation.
 *
 * Two methods are supported:
 *
 *   - `weighted_average`: the value of the stock at the average cost of the
 *     location (`location_stock.average_cost`);
 *   - `fifo`: the value of the stock per batch, oldest batch first
 *     (`stock_batches`).
 *
 * The pool is loaded lazily so the module stays importable without a database.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/** The supported valuation methods. */
const VALUATION_METHODS = ["weighted_average", "fifo"];

/**
 * Compute a weighted average valuation from the rows of `location_stock`
 * (pure).
 *
 * @param {Array<{quantity:number, average_cost:number}>} rows
 * @returns {{total_value:number, total_quantity:number, lines:Array}}
 */
function computeWeightedAverageValuation(rows = []) {
  const lines = rows.map((row) => {
    const quantity = Number(row.quantity) || 0;
    const averageCost = Number(row.average_cost) || 0;
    const value = Math.round(quantity * averageCost * 100) / 100;
    return {
      inventory_item_id: row.inventory_item_id ?? null,
      location_id: row.location_id ?? null,
      location_name: row.location_name ?? null,
      title: row.title ?? null,
      unit: row.unit ?? null,
      quantity,
      average_cost: averageCost,
      value,
    };
  });

  const totalValue = Math.round(lines.reduce((sum, line) => sum + line.value, 0) * 100) / 100;
  const totalQuantity = Math.round(lines.reduce((sum, line) => sum + line.quantity, 0) * 10000) / 10000;

  return { total_value: totalValue, total_quantity: totalQuantity, lines };
}

/**
 * Compute a FIFO valuation from the batches of an item (pure).
 *
 * The batches are consumed oldest first; the value of the remaining stock is
 * the sum of `quantity_remaining x unit_cost` per batch.
 *
 * @param {Array<{id:number, quantity_received:number, quantity_remaining:number, unit_cost:number, received_at?:string, expires_at?:string}>} batches
 * @returns {{total_value:number, total_quantity:number, layers:Array}}
 */
function computeFifoValuation(batches = []) {
  const ordered = [...batches].sort((a, b) => {
    const aReceived = a.received_at ? new Date(a.received_at).getTime() : 0;
    const bReceived = b.received_at ? new Date(b.received_at).getTime() : 0;
    if (aReceived !== bReceived) return aReceived - bReceived;
    return Number(a.id) - Number(b.id);
  });

  const layers = ordered.map((batch) => {
    const remaining = Number(batch.quantity_remaining) || 0;
    const unitCost = Number(batch.unit_cost) || 0;
    const value = Math.round(remaining * unitCost * 100) / 100;
    return {
      batch_id: batch.id,
      batch_code: batch.batch_code ?? null,
      inventory_item_id: batch.inventory_item_id ?? null,
      title: batch.title ?? null,
      unit: batch.unit ?? null,
      received_at: batch.received_at ?? null,
      expires_at: batch.expires_at ?? null,
      quantity_remaining: remaining,
      unit_cost: unitCost,
      value,
    };
  });

  const totalValue = Math.round(layers.reduce((sum, layer) => sum + layer.value, 0) * 100) / 100;
  const totalQuantity = Math.round(
    layers.reduce((sum, layer) => sum + layer.quantity_remaining, 0) * 10000
  ) / 10000;

  return { total_value: totalValue, total_quantity: totalQuantity, layers };
}

/**
 * The inventory valuation of a tenant.
 *
 * @param {number} tenantId
 * @param {object} [options] { method, locationId }
 */
exports.getInventoryValuationDB = async (tenantId, options = {}) => {
  const { query } = db();

  const method = options.method || "weighted_average";
  if (!VALUATION_METHODS.includes(method)) {
    throw AppError.badRequest(
      "INVALID_VALUATION_METHOD",
      `method must be one of ${VALUATION_METHODS.join(", ")}`
    );
  }

  if (method === "fifo") {
    const where = ["b.tenant_id = ?", "b.quantity_remaining > 0"];
    const params = [tenantId];
    if (options.locationId) {
      where.push("b.location_id = ?");
      params.push(options.locationId);
    }

    const batches = await query(
      `SELECT b.id, b.inventory_item_id, b.location_id, b.batch_code, b.quantity_remaining,
              b.unit_cost, b.received_at, b.expires_at,
              i.title, i.unit
         FROM stock_batches b
         JOIN inventory_items i ON i.id = b.inventory_item_id AND i.tenant_id = b.tenant_id
        WHERE ${where.join(" AND ")}
        ORDER BY b.received_at ASC, b.id ASC`,
      params
    );

    /* group the batches per item so every item gets its own valuation */
    const byItem = new Map();
    batches.forEach((batch) => {
      const key = String(batch.inventory_item_id);
      if (!byItem.has(key)) byItem.set(key, []);
      byItem.get(key).push(batch);
    });

    const items = [...byItem.entries()].map(([key, itemBatches]) => {
      const valuation = computeFifoValuation(itemBatches);
      const first = itemBatches[0] || {};
      return {
        inventory_item_id: Number(key),
        title: first.title,
        unit: first.unit,
        total_quantity: valuation.total_quantity,
        total_value: valuation.total_value,
        total_value_minor: money.toMinor(valuation.total_value),
        total_value_formatted: money.format(money.toMinor(valuation.total_value)),
        layers: valuation.layers,
      };
    });

    const totalValue = Math.round(items.reduce((sum, item) => sum + item.total_value, 0) * 100) / 100;

    return {
      method,
      items,
      summary: {
        total_value: totalValue,
        total_value_minor: money.toMinor(totalValue),
        total_value_formatted: money.format(money.toMinor(totalValue)),
        item_count: items.length,
      },
    };
  }

  const where = ["ls.tenant_id = ?"];
  const params = [tenantId];
  if (options.locationId) {
    where.push("ls.location_id = ?");
    params.push(options.locationId);
  }

  const rows = await query(
    `SELECT ls.inventory_item_id, ls.location_id, ls.quantity, ls.average_cost,
            i.title, i.unit, l.name AS location_name
       FROM location_stock ls
       JOIN inventory_items i ON i.id = ls.inventory_item_id AND i.tenant_id = ls.tenant_id
       LEFT JOIN locations l ON l.id = ls.location_id AND l.tenant_id = ls.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY i.title ASC`,
    params
  );

  /* P061-01: stock that lives only in `inventory_items.quantity` (legacy
     items, opening stock, bulk adjustments) has no `location_stock` row and is
     otherwise invisible to valuation. Fold the unassigned remainder
     (quantity - SUM of all the item's location_stock rows) back in as an
     "Unassigned" line, valued at the item's own cost_price. This is done only
     for the tenant-wide report — a location-filtered report must not claim
     stock that belongs to no location. */
  if (!options.locationId) {
    const residualRows = await query(
      `SELECT i.id AS inventory_item_id, i.title, i.unit,
              i.cost_price AS average_cost,
              i.quantity - COALESCE(stocked.total, 0) AS residual_quantity
         FROM inventory_items i
         LEFT JOIN (
           SELECT inventory_item_id, SUM(quantity) AS total
             FROM location_stock
            WHERE tenant_id = ?
            GROUP BY inventory_item_id
         ) stocked ON stocked.inventory_item_id = i.id
        WHERE i.tenant_id = ? AND (i.quantity - COALESCE(stocked.total, 0)) > 0
        ORDER BY i.title ASC`,
      [tenantId, tenantId]
    );
    residualRows.forEach((row) => {
      rows.push({
        inventory_item_id: row.inventory_item_id,
        location_id: null,
        location_name: "Unassigned",
        title: row.title,
        unit: row.unit,
        quantity: row.residual_quantity,
        average_cost: row.average_cost,
      });
    });
  }

  const valuation = computeWeightedAverageValuation(rows);

  /* group per item so the report is readable */
  const byItem = new Map();
  valuation.lines.forEach((line) => {
    const key = String(line.inventory_item_id);
    if (!byItem.has(key)) {
      byItem.set(key, {
        inventory_item_id: line.inventory_item_id,
        title: line.title,
        unit: line.unit,
        total_quantity: 0,
        total_value: 0,
        locations: [],
      });
    }
    const item = byItem.get(key);
    item.total_quantity = Math.round((item.total_quantity + line.quantity) * 10000) / 10000;
    item.total_value = Math.round((item.total_value + line.value) * 100) / 100;
    item.locations.push({
      location_id: line.location_id,
      location_name: line.location_name ?? null,
      quantity: line.quantity,
      average_cost: line.average_cost,
      value: line.value,
    });
  });

  const items = [...byItem.values()].map((item) => ({
    ...item,
    total_value_minor: money.toMinor(item.total_value),
    total_value_formatted: money.format(money.toMinor(item.total_value)),
  }));

  return {
    method,
    items,
    summary: {
      total_value: valuation.total_value,
      total_value_minor: money.toMinor(valuation.total_value),
      total_value_formatted: money.format(money.toMinor(valuation.total_value)),
      total_quantity: valuation.total_quantity,
      item_count: items.length,
    },
  };
};

exports.VALUATION_METHODS = VALUATION_METHODS;
exports.computeWeightedAverageValuation = computeWeightedAverageValuation;
exports.computeFifoValuation = computeFifoValuation;

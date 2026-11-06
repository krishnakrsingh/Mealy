/**
 * Auto reorder and low stock alerts.
 *
 * The consumption velocity of an item is derived from the `inventory_logs`
 * (the OUT movements of the last N days). When the stock of an item falls to
 * or below its reorder level, a reorder suggestion is produced:
 *
 *   suggested quantity = max(reorder quantity, velocity x lead time)
 *
 * The preferred supplier of the item (the `supplier_items` row flagged as
 * preferred, otherwise the item's own supplier) provides the price and the
 * lead time, so a suggestion can be turned into a draft purchase order with
 * one click.
 *
 * The pool is loaded lazily so the module stays importable without a database.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/**
 * Compute the daily consumption velocity of an item (pure).
 *
 * @param {Array<{quantity_change:number}>} movements the OUT movements
 * @param {number} days the size of the window
 * @returns {number} the average daily consumption
 */
function computeConsumptionVelocity(movements = [], days = 30) {
  const requested = days === undefined || days === null || days === "" ? 30 : Number(days);
  const window =
    Number.isFinite(requested) && requested > 0 ? Math.min(requested, 365) : 1;
  const total = movements.reduce(
    (sum, movement) => sum + (Number(movement.quantity_change) || 0),
    0
  );
  return Math.round((total / window) * 10000) / 10000;
}

/**
 * Decide whether an item needs to be reordered (pure).
 *
 * @param {object} params
 * @param {number} params.quantity the stock on hand
 * @param {number} params.reorderLevel the level at which the item is reordered
 * @param {number} [params.reorderQuantity] the fixed quantity to order
 * @param {number} [params.dailyConsumption] the daily consumption
 * @param {number} [params.leadTimeDays] the lead time of the supplier
 * @returns {{needs_reorder:boolean, suggested_quantity:number, reason:string}}
 */
function computeReorderSuggestion(params = {}) {
  const quantity = Number(params.quantity) || 0;
  const reorderLevel = Number(params.reorderLevel) || 0;
  const reorderQuantity = Number(params.reorderQuantity) || 0;
  const dailyConsumption = Number(params.dailyConsumption) || 0;
  const leadTimeDays = Number(params.leadTimeDays) || 0;

  if (reorderLevel <= 0) {
    return { needs_reorder: false, suggested_quantity: 0, reason: "no_reorder_level" };
  }

  if (quantity > reorderLevel) {
    return { needs_reorder: false, suggested_quantity: 0, reason: "above_reorder_level" };
  }

  /* the arithmetic runs on integers scaled by 10^4 so the result never
     drifts and is never rounded down. */
  const SCALE = 10000;
  const quantityScaled = Math.round(quantity * SCALE);
  const reorderQuantityScaled = Math.round(reorderQuantity * SCALE);
  const consumptionScaled = Math.round(dailyConsumption * SCALE);
  const leadTimeScaled = Math.round(leadTimeDays * SCALE);

  const coverScaled = Math.ceil((consumptionScaled * leadTimeScaled) / SCALE);
  const suggestedScaled = Math.max(reorderQuantityScaled, coverScaled);
  const rounded = suggestedScaled / SCALE;

  return {
    needs_reorder: rounded > 0,
    suggested_quantity: rounded,
    reason: quantity <= 0 ? "out_of_stock" : "below_reorder_level",
  };
}

/**
 * The reorder suggestions of a tenant.
 *
 * @param {number} tenantId
 * @param {object} [options] { days, locationId }
 */
exports.getReorderSuggestionsDB = async (tenantId, options = {}) => {
  const { query } = db();
  const days = Math.min(Math.max(Number(options.days) || 30, 1), 365);

  const where = ["i.tenant_id = ?", "i.is_active = 1"];
  const params = [tenantId];
  if (options.locationId) {
    where.push("i.location_id = ?");
    params.push(options.locationId);
  }

  const items = await query(
    `SELECT i.id, i.title, i.unit, i.quantity, i.min_quantity_threshold, i.reorder_quantity,
            i.cost_price, i.supplier_id, i.location_id,
            s.name AS supplier_name,
            (SELECT si.unit_price FROM supplier_items si
              WHERE si.inventory_item_id = i.id AND si.tenant_id = i.tenant_id
                AND (si.is_preferred = 1 OR si.supplier_id = i.supplier_id)
              ORDER BY si.is_preferred DESC, si.id ASC LIMIT 1) AS supplier_unit_price,
            (SELECT si.lead_time_days FROM supplier_items si
              WHERE si.inventory_item_id = i.id AND si.tenant_id = i.tenant_id
                AND (si.is_preferred = 1 OR si.supplier_id = i.supplier_id)
              ORDER BY si.is_preferred DESC, si.id ASC LIMIT 1) AS lead_time_days,
            (SELECT si.supplier_id FROM supplier_items si
              WHERE si.inventory_item_id = i.id AND si.tenant_id = i.tenant_id
                AND (si.is_preferred = 1 OR si.supplier_id = i.supplier_id)
              ORDER BY si.is_preferred DESC, si.id ASC LIMIT 1) AS preferred_supplier_id
       FROM inventory_items i
       LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY i.title ASC`,
    params
  );

  /* the consumption of every item over the window */
  const movements = await query(
    `SELECT inventory_item_id, SUM(quantity_change) AS consumed
       FROM inventory_logs
      WHERE tenant_id = ? AND type = 'OUT' AND created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
      GROUP BY inventory_item_id`,
    [tenantId, days]
  );
  const consumedByItem = new Map(
    movements.map((row) => [Number(row.inventory_item_id), Number(row.consumed) || 0])
  );

  const suggestions = items.map((item) => {
    const dailyConsumption = computeConsumptionVelocity(
      [{ quantity_change: consumedByItem.get(Number(item.id)) || 0 }],
      days
    );
    const suggestion = computeReorderSuggestion({
      quantity: item.quantity,
      reorderLevel: item.min_quantity_threshold,
      reorderQuantity: item.reorder_quantity,
      dailyConsumption,
      leadTimeDays: item.lead_time_days || 0,
    });

    const unitPrice = Number(item.supplier_unit_price) || Number(item.cost_price) || 0;

    return {
      inventory_item_id: item.id,
      title: item.title,
      unit: item.unit,
      quantity: Number(item.quantity) || 0,
      reorder_level: Number(item.min_quantity_threshold) || 0,
      reorder_quantity: Number(item.reorder_quantity) || 0,
      daily_consumption: dailyConsumption,
      lead_time_days: Number(item.lead_time_days) || 0,
      supplier_id: item.preferred_supplier_id || item.supplier_id || null,
      supplier_name: item.supplier_name,
      unit_price: unitPrice,
      estimated_cost: Math.round(suggestion.suggested_quantity * unitPrice * 100) / 100,
      ...suggestion,
    };
  });

  const needsReorder = suggestions.filter((suggestion) => suggestion.needs_reorder);

  return {
    days,
    suggestions,
    items_needing_reorder: needsReorder,
    summary: {
      total_items: suggestions.length,
      needs_reorder: needsReorder.length,
      out_of_stock: suggestions.filter((s) => s.reason === "out_of_stock").length,
      estimated_total_cost: Math.round(
        needsReorder.reduce((sum, suggestion) => sum + suggestion.estimated_cost, 0) * 100
      ) / 100,
    },
  };
};

/**
 * The items at or below their reorder level (the low stock alert list).
 *
 * @param {number} tenantId
 * @param {object} [options]
 */
exports.getLowStockAlertsDB = async (tenantId, options = {}) => {
  const { query } = db();

  const where = ["i.tenant_id = ?", "i.is_active = 1", "i.min_quantity_threshold > 0"];
  const params = [tenantId];

  if (options.locationId) {
    where.push("i.location_id = ?");
    params.push(options.locationId);
  }

  const rows = await query(
    `SELECT i.id, i.title, i.unit, i.quantity, i.min_quantity_threshold, i.status,
            i.reorder_quantity, i.supplier_id, s.name AS supplier_name
       FROM inventory_items i
       LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
      WHERE ${where.join(" AND ")}
        AND i.quantity <= i.min_quantity_threshold
      ORDER BY (i.quantity / i.min_quantity_threshold) ASC, i.title ASC`,
    params
  );

  return rows.map((row) => ({
    ...row,
    alert_level: Number(row.quantity) <= 0 ? "out" : "low",
  }));
};

/**
 * Turn the reorder suggestions into a draft purchase order.
 *
 * @param {number} tenantId
 * @param {object} payload { supplierId, items: [{ inventory_item_id, quantity }] }
 * @param {string} [username]
 */
exports.createReorderPurchaseOrderDB = async (tenantId, payload = {}, username = null) => {
  const { query } = db();

  const suggestions = await exports.getReorderSuggestionsDB(tenantId, {
    days: payload.days || 30,
  });
  const suggestionByItem = new Map(
    suggestions.suggestions.map((suggestion) => [Number(suggestion.inventory_item_id), suggestion])
  );

  const requested = Array.isArray(payload.items) && payload.items.length
    ? payload.items
    : suggestions.items_needing_reorder.map((suggestion) => ({
        inventory_item_id: suggestion.inventory_item_id,
        quantity: suggestion.suggested_quantity,
      }));

  const lines = [];
  for (const item of requested) {
    const itemId = Number(item.inventory_item_id);
    const suggestion = suggestionByItem.get(itemId);
    if (!suggestion) continue;

    const quantity =
      item.quantity === undefined || item.quantity === null
        ? suggestion.suggested_quantity
        : Number(item.quantity);
    if (!(quantity > 0)) continue;

    lines.push({
      inventory_item_id: itemId,
      quantity,
      unit_price: suggestion.unit_price,
      supplier_id: suggestion.supplier_id,
    });
  }

  if (!lines.length) {
    throw AppError.badRequest("NO_REORDER_NEEDED", "There is nothing to reorder");
  }

  /* every line must go to the same supplier */
  const supplierIds = [...new Set(lines.map((line) => line.supplier_id).filter(Boolean))];
  const supplierId = payload.supplierId || (supplierIds.length === 1 ? supplierIds[0] : null);

  /* eslint-disable-next-line global-require */
  const purchaseService = require("./purchase.service");
  const purchaseOrder = await purchaseService.createPurchaseOrderDB(
    {
      supplierId,
      outletId: payload.outletId || null,
      expectedDate: payload.expectedDate || null,
      notes: payload.notes || "Created from the auto reorder suggestions",
      status: "draft",
      items: lines.map((line) => ({
        inventory_item_id: line.inventory_item_id,
        quantity: line.quantity,
        unit_price: line.unit_price,
      })),
    },
    tenantId,
    username
  );

  events().emit("inventory.reorder_po_created", {
    tenant_id: tenantId,
    purchase_order_id: purchaseOrder.id,
  });

  return purchaseOrder;
};

exports.computeConsumptionVelocity = computeConsumptionVelocity;
exports.computeReorderSuggestion = computeReorderSuggestion;

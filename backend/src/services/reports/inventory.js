const {
  money,
  query,
  makeReport,
  getFilterCondition,
  getInvoiceTotals,
  getOrderTotals,
  getTopSellingItems,
  getPaymentRows,
  classifyMenuItem,
  recommendHeadcount,
  computeRetentionMetrics,
} = require("./shared");

const getInventoryRows = async (conn, tenantId, where = "", params = []) => query(conn, `
  SELECT
    id AS item_id,
    title,
    COALESCE(quantity, 0) AS quantity,
    unit,
    COALESCE(min_quantity_threshold, 0) AS min_quantity_threshold,
    COALESCE(status, CASE
      WHEN COALESCE(quantity, 0) <= 0 THEN 'out'
      WHEN COALESCE(quantity, 0) <= COALESCE(min_quantity_threshold, 0) THEN 'low'
      ELSE 'in'
    END) AS status,
    GREATEST(COALESCE(min_quantity_threshold, 0) - COALESCE(quantity, 0), 0) AS reorder_quantity,
    updated_at
  FROM inventory_items
  WHERE tenant_id = ? ${where}
  ORDER BY status ASC, title ASC
`, [tenantId, ...params]);

const getInventorySummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await getInventoryRows(conn, tenantId);

  return makeReport({
    reportId: "inventory-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Inventory Items", value: rows.length, type: "number" },
      { label: "Low Stock", value: rows.filter((row) => row.status === "low").length, type: "number" },
      { label: "Out of Stock", value: rows.filter((row) => row.status === "out" || money(row.quantity) <= 0).length, type: "number" },
      { label: "Units Tracked", value: new Set(rows.map((row) => row.unit).filter(Boolean)).size, type: "number" },
    ],
    tables: [{
      title: "Inventory Summary",
      columns: [
        { key: "title", label: "Item" },
        { key: "quantity", label: "Quantity", type: "quantity" },
        { key: "unit", label: "Unit" },
        { key: "min_quantity_threshold", label: "Minimum", type: "quantity" },
        { key: "reorder_quantity", label: "Reorder Qty", type: "quantity" },
        { key: "status", label: "Status" },
        { key: "updated_at", label: "Updated", type: "datetime" },
      ],
      rows,
    }],
  });
};

const getLowStockReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await getInventoryRows(conn, tenantId, "AND COALESCE(quantity, 0) <= COALESCE(min_quantity_threshold, 0)");

  return makeReport({
    reportId: "low-stock",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Low Stock Items", value: rows.length, type: "number" },
      { label: "Out of Stock", value: rows.filter((row) => money(row.quantity) <= 0).length, type: "number" },
      { label: "Reorder Units", value: rows.reduce((sum, row) => sum + money(row.reorder_quantity), 0), type: "quantity" },
    ],
    tables: [{
      title: "Low Stock",
      columns: [
        { key: "title", label: "Item" },
        { key: "quantity", label: "Quantity", type: "quantity" },
        { key: "unit", label: "Unit" },
        { key: "min_quantity_threshold", label: "Minimum", type: "quantity" },
        { key: "reorder_quantity", label: "Reorder Qty", type: "quantity" },
        { key: "status", label: "Status" },
      ],
      rows,
    }],
  });
};

const getStockMovementsReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("il.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      il.id AS movement_id,
      il.created_at,
      ii.title AS item,
      ii.unit,
      il.type AS movement_type,
      COALESCE(il.quantity_change, 0) AS quantity_change,
      COALESCE(il.previous_quantity, 0) AS previous_quantity,
      COALESCE(il.new_quantity, 0) AS new_quantity,
      COALESCE(u.name, il.created_by, '-') AS staff,
      COALESCE(il.note, '') AS note
    FROM inventory_logs il
    INNER JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.tenant_id = il.tenant_id
    LEFT JOIN users u ON u.username = il.created_by AND u.tenant_id = il.tenant_id
    WHERE il.tenant_id = ? AND ${filter}
    ORDER BY il.created_at DESC, il.id DESC
    LIMIT 1000
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "stock-movements",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Movements", value: rows.length, type: "number" },
      { label: "Stock In", value: rows.filter((row) => row.movement_type === "IN").reduce((sum, row) => sum + money(row.quantity_change), 0), type: "quantity" },
      { label: "Stock Out", value: rows.filter((row) => row.movement_type === "OUT").reduce((sum, row) => sum + money(row.quantity_change), 0), type: "quantity" },
      { label: "Wastage", value: rows.filter((row) => row.movement_type === "WASTAGE").reduce((sum, row) => sum + money(row.quantity_change), 0), type: "quantity" },
    ],
    tables: [{
      title: "Stock Movements",
      columns: [
        { key: "created_at", label: "Date", type: "datetime" },
        { key: "item", label: "Item" },
        { key: "movement_type", label: "Type" },
        { key: "quantity_change", label: "Change", type: "quantity" },
        { key: "previous_quantity", label: "Previous", type: "quantity" },
        { key: "new_quantity", label: "New", type: "quantity" },
        { key: "unit", label: "Unit" },
        { key: "staff", label: "Staff" },
        { key: "note", label: "Note" },
      ],
      rows,
    }],
  });
};

const getWastageReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("il.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      ii.title AS item,
      ii.unit,
      COUNT(il.id) AS movement_count,
      COALESCE(SUM(il.quantity_change), 0) AS wasted_quantity,
      MAX(il.created_at) AS last_wasted_at,
      COALESCE(MAX(il.note), '') AS last_note
    FROM inventory_logs il
    INNER JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.tenant_id = il.tenant_id
    WHERE il.tenant_id = ? AND il.type = 'WASTAGE' AND ${filter}
    GROUP BY ii.id, ii.title, ii.unit
    ORDER BY wasted_quantity DESC, movement_count DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "wastage",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Wastage Items", value: rows.length, type: "number" },
      { label: "Wastage Quantity", value: rows.reduce((sum, row) => sum + money(row.wasted_quantity), 0), type: "quantity" },
      { label: "Movements", value: rows.reduce((sum, row) => sum + money(row.movement_count), 0), type: "number" },
    ],
    tables: [{
      title: "Wastage",
      columns: [
        { key: "item", label: "Item" },
        { key: "wasted_quantity", label: "Wasted Qty", type: "quantity" },
        { key: "unit", label: "Unit" },
        { key: "movement_count", label: "Movements", type: "number" },
        { key: "last_wasted_at", label: "Last Wasted", type: "datetime" },
        { key: "last_note", label: "Last Note" },
      ],
      rows,
    }],
  });
};

const getRecipeUsageReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      ii.title AS inventory_item,
      ii.unit,
      COALESCE(mi.title, 'Deleted item') AS menu_item,
      COALESCE(miv.title, CASE WHEN mir.variant_id = 0 THEN 'Base item' ELSE 'Variant #' END) AS variant,
      COALESCE(mia.title, CASE WHEN mir.addon_id = 0 THEN '-' ELSE 'Addon #' END) AS addon,
      COALESCE(mir.quantity, 0) AS recipe_quantity,
      COALESCE(SUM(oi.quantity), 0) AS sold_quantity,
      COALESCE(SUM(oi.quantity * mir.quantity), 0) AS estimated_usage
    FROM menu_item_recipes mir
    INNER JOIN inventory_items ii ON ii.id = mir.inventory_item_id AND ii.tenant_id = mir.tenant_id
    LEFT JOIN menu_items mi ON mi.id = mir.menu_item_id AND mi.tenant_id = mir.tenant_id
    LEFT JOIN menu_item_variants miv ON miv.id = mir.variant_id AND miv.item_id = mir.menu_item_id AND miv.tenant_id = mir.tenant_id
    LEFT JOIN menu_item_addons mia ON mia.id = mir.addon_id AND mia.item_id = mir.menu_item_id AND mia.tenant_id = mir.tenant_id
    LEFT JOIN order_items oi ON oi.item_id = mir.menu_item_id
      AND oi.tenant_id = mir.tenant_id
      AND oi.status <> 'cancelled'
      AND (mir.variant_id = 0 OR COALESCE(oi.variant_id, 0) = mir.variant_id)
      AND mir.addon_id = 0
      AND ${filter}
    WHERE mir.tenant_id = ?
    GROUP BY ii.id, ii.title, ii.unit, mi.id, mi.title, miv.id, miv.title, mia.id, mia.title, mir.variant_id, mir.addon_id, mir.quantity
    ORDER BY estimated_usage DESC, inventory_item ASC
  `, [...params, tenantId]);

  return makeReport({
    reportId: "recipe-usage",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Recipe Lines", value: rows.length, type: "number" },
      { label: "Estimated Usage", value: rows.reduce((sum, row) => sum + money(row.estimated_usage), 0), type: "quantity" },
      { label: "Items Sold", value: rows.reduce((sum, row) => sum + money(row.sold_quantity), 0), type: "number" },
    ],
    tables: [{
      title: "Recipe Usage Estimate",
      columns: [
        { key: "inventory_item", label: "Inventory Item" },
        { key: "menu_item", label: "Menu Item" },
        { key: "variant", label: "Variant" },
        { key: "addon", label: "Addon" },
        { key: "recipe_quantity", label: "Recipe Qty", type: "quantity" },
        { key: "sold_quantity", label: "Sold Qty", type: "number" },
        { key: "estimated_usage", label: "Estimated Usage", type: "quantity" },
        { key: "unit", label: "Unit" },
      ],
      rows,
    }],
  });
};

const getStockReorderReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await getInventoryRows(conn, tenantId, "AND COALESCE(quantity, 0) <= COALESCE(min_quantity_threshold, 0)");

  return makeReport({
    reportId: "stock-reorder",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Reorder Items", value: rows.length, type: "number" },
      { label: "Suggested Quantity", value: rows.reduce((sum, row) => sum + money(row.reorder_quantity), 0), type: "quantity" },
      { label: "Out of Stock", value: rows.filter((row) => money(row.quantity) <= 0).length, type: "number" },
    ],
    tables: [{
      title: "Reorder List",
      columns: [
        { key: "title", label: "Item" },
        { key: "quantity", label: "Current", type: "quantity" },
        { key: "min_quantity_threshold", label: "Minimum", type: "quantity" },
        { key: "reorder_quantity", label: "Suggested Qty", type: "quantity" },
        { key: "unit", label: "Unit" },
        { key: "status", label: "Status" },
      ],
      rows,
    }],
  });
};


const getWastageAnalysisReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("il.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      ii.id AS item_id,
      ii.title AS item,
      ii.unit,
      COALESCE(wr.reason, MAX(il.note), 'Unspecified') AS reason,
      COALESCE(wr.category, 'other') AS category,
      COUNT(il.id) AS movement_count,
      COALESCE(SUM(ABS(il.quantity_change)), 0) AS wasted_quantity,
      COALESCE(SUM(ABS(il.quantity_change) * COALESCE(ii.cost_price, 0)), 0) AS wastage_cost,
      MAX(il.created_at) AS last_wasted_at
    FROM inventory_logs il
    INNER JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.tenant_id = il.tenant_id
    LEFT JOIN wastage_reasons wr ON wr.id = il.reason_id AND wr.tenant_id = il.tenant_id
    WHERE il.tenant_id = ? AND il.type = 'WASTAGE' AND ${filter}
    GROUP BY ii.id, ii.title, ii.unit, wr.reason, wr.category
    ORDER BY wastage_cost DESC, wasted_quantity DESC
  `, [tenantId, ...params]);

  const byReason = new Map();
  for (const row of rows) {
    const entry = byReason.get(row.reason) || { reason: row.reason, movements: 0, quantity: 0, cost: 0 };
    entry.movements += money(row.movement_count);
    entry.quantity += money(row.wasted_quantity);
    entry.cost += money(row.wastage_cost);
    byReason.set(row.reason, entry);
  }

  return makeReport({
    reportId: "wastage-analysis",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Wastage Cost", value: rows.reduce((sum, row) => sum + money(row.wastage_cost), 0), type: "money" },
      { label: "Wastage Quantity", value: rows.reduce((sum, row) => sum + money(row.wasted_quantity), 0), type: "quantity" },
      { label: "Items Affected", value: new Set(rows.map((row) => row.item_id)).size, type: "number" },
      { label: "Wastage Reasons", value: byReason.size, type: "number" },
    ],
    tables: [
      {
        title: "Wastage by Item",
        columns: [
          { key: "item", label: "Item" },
          { key: "reason", label: "Reason" },
          { key: "category", label: "Category" },
          { key: "unit", label: "Unit" },
          { key: "wasted_quantity", label: "Wasted Qty", type: "quantity" },
          { key: "wastage_cost", label: "Cost", type: "money" },
          { key: "movement_count", label: "Movements", type: "number" },
          { key: "last_wasted_at", label: "Last Wasted", type: "datetime" },
        ],
        rows,
      },
      {
        title: "Wastage by Reason",
        columns: [
          { key: "reason", label: "Reason" },
          { key: "movements", label: "Movements", type: "number" },
          { key: "quantity", label: "Quantity", type: "quantity" },
          { key: "cost", label: "Cost", type: "money" },
        ],
        rows: [...byReason.values()].sort((a, b) => b.cost - a.cost),
      },
    ],
    charts: [{ type: "bar", title: "Wastage Cost by Item", data: rows.slice(0, 20) }],
  });
};

/** Inventory value by item and location. */
const getStockValuationReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await query(conn, `
    SELECT
      ii.id AS item_id,
      ii.title AS item,
      ii.unit,
      COALESCE(ii.quantity, 0) AS quantity,
      COALESCE(ii.cost_price, 0) AS cost_price,
      COALESCE(ii.quantity * ii.cost_price, 0) AS item_value,
      COALESCE(l.name, 'Main store') AS location,
      COALESCE(ls.quantity, 0) AS location_quantity,
      COALESCE(ls.average_cost, 0) AS average_cost,
      COALESCE(ls.quantity * ls.average_cost, 0) AS location_value
    FROM location_stock ls
    INNER JOIN inventory_items ii ON ii.id = ls.inventory_item_id AND ii.tenant_id = ls.tenant_id
    LEFT JOIN locations l ON l.id = ls.location_id AND l.tenant_id = ls.tenant_id
    WHERE ls.tenant_id = ?
    ORDER BY location_value DESC, item ASC
  `, [tenantId]);

  const byLocation = new Map();
  for (const row of rows) {
    const entry = byLocation.get(row.location) || { location: row.location, items: 0, value: 0, quantity: 0 };
    entry.items += 1;
    entry.value += money(row.location_value);
    entry.quantity += money(row.location_quantity);
    byLocation.set(row.location, entry);
  }

  const totalValue = rows.reduce((sum, row) => sum + money(row.location_value), 0);

  return makeReport({
    reportId: "stock-valuation",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Stock Value", value: totalValue, type: "money" },
      { label: "Stock Lines", value: rows.length, type: "number" },
      { label: "Locations", value: byLocation.size, type: "number" },
      { label: "Distinct Items", value: new Set(rows.map((row) => row.item_id)).size, type: "number" },
    ],
    tables: [
      {
        title: "Stock Valuation",
        columns: [
          { key: "item", label: "Item" },
          { key: "location", label: "Location" },
          { key: "unit", label: "Unit" },
          { key: "location_quantity", label: "Quantity", type: "quantity" },
          { key: "average_cost", label: "Avg Cost", type: "money" },
          { key: "location_value", label: "Value", type: "money" },
        ],
        rows,
      },
      {
        title: "Value by Location",
        columns: [
          { key: "location", label: "Location" },
          { key: "items", label: "Lines", type: "number" },
          { key: "quantity", label: "Quantity", type: "quantity" },
          { key: "value", label: "Value", type: "money" },
        ],
        rows: [...byLocation.values()].sort((a, b) => b.value - a.value),
      },
    ],
    charts: [{ type: "pie", title: "Value by Location", data: [...byLocation.values()] }],
  });
};

/** Items below the reorder level, with the consumption velocity. */
const getReorderSuggestionsReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("il.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      ii.id AS item_id,
      ii.title AS item,
      ii.unit,
      COALESCE(ii.quantity, 0) AS quantity,
      COALESCE(ii.min_quantity_threshold, 0) AS reorder_level,
      COALESCE(ii.reorder_quantity, 0) AS reorder_quantity,
      COALESCE(ii.cost_price, 0) AS cost_price,
      COALESCE(cons.used_quantity, 0) AS used_quantity,
      COALESCE(cons.usage_days, 0) AS usage_days,
      CASE
        WHEN COALESCE(cons.usage_days, 0) > 0
          THEN COALESCE(cons.used_quantity, 0) / cons.usage_days
          ELSE 0
      END AS daily_usage
    FROM inventory_items ii
    LEFT JOIN (
      SELECT
        il.inventory_item_id,
        SUM(CASE WHEN il.type = 'OUT' THEN ABS(il.quantity_change) ELSE 0 END) AS used_quantity,
        COUNT(DISTINCT DATE(il.created_at)) AS usage_days
      FROM inventory_logs il
      WHERE il.tenant_id = ? AND ${filter}
      GROUP BY il.inventory_item_id
    ) cons ON cons.inventory_item_id = ii.id
    WHERE ii.tenant_id = ?
      AND COALESCE(ii.quantity, 0) <= COALESCE(ii.min_quantity_threshold, 0)
    ORDER BY ii.quantity ASC, ii.title ASC
  `, [tenantId, ...params, tenantId]);

  const LEAD_TIME_DAYS = 30;
  const enriched = rows.map((row) => {
    const dailyUsage = Number(row.daily_usage || 0);
    const usageBased = Math.ceil(dailyUsage * LEAD_TIME_DAYS);
    const suggested = Math.max(money(row.reorder_quantity), usageBased);
    return {
      ...row,
      daily_usage: Number(dailyUsage.toFixed(3)),
      days_of_cover: dailyUsage > 0 ? Number((money(row.quantity) / dailyUsage).toFixed(1)) : null,
      suggested_order: suggested,
      estimated_cost: Number((suggested * money(row.cost_price)).toFixed(2)),
    };
  });

  return makeReport({
    reportId: "reorder-suggestions",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Items Below Reorder Level", value: enriched.length, type: "number" },
      { label: "Out of Stock", value: enriched.filter((row) => money(row.quantity) <= 0).length, type: "number" },
      { label: "Estimated Order Cost", value: enriched.reduce((sum, row) => sum + money(row.estimated_cost), 0), type: "money" },
      { label: "Items With Velocity", value: enriched.filter((row) => money(row.daily_usage) > 0).length, type: "number" },
    ],
    tables: [{
      title: "Reorder Suggestions",
      columns: [
        { key: "item", label: "Item" },
        { key: "unit", label: "Unit" },
        { key: "quantity", label: "On Hand", type: "quantity" },
        { key: "reorder_level", label: "Reorder Level", type: "quantity" },
        { key: "daily_usage", label: "Daily Usage", type: "number" },
        { key: "days_of_cover", label: "Days Cover", type: "number" },
        { key: "suggested_order", label: "Suggested Order", type: "quantity" },
        { key: "cost_price", label: "Unit Cost", type: "money" },
        { key: "estimated_cost", label: "Estimated Cost", type: "money" },
      ],
      rows: enriched,
    }],
  });
};

/** Table turnover extended with covers, dwell time and revenue per table. */

const computeReconciliationVariance = (theoretical = [], actual = []) => {
  const actualByItem = new Map(
    (actual || []).map((row) => [Number(row.inventory_item_id), row])
  );

  const rows = (theoretical || []).map((row) => {
    const itemId = Number(row.inventory_item_id);
    const theoreticalQty = Math.round((Number(row.theoretical_quantity) || 0) * 10000) / 10000;
    const actualRow = actualByItem.get(itemId);
    const actualQty = Math.round((Number(actualRow?.actual_quantity) || 0) * 10000) / 10000;
    const unitCost = Math.round((Number(actualRow?.unit_cost) || 0) * 10000) / 10000;
    const varianceQty = Math.round((actualQty - theoreticalQty) * 10000) / 10000;
    const variancePercent =
      theoreticalQty > 0 ? Math.round((varianceQty / theoreticalQty) * 10000) / 100 : null;
    return {
      inventory_item_id: itemId,
      item: row.item,
      unit: row.unit,
      theoretical_quantity: theoreticalQty,
      actual_quantity: actualQty,
      variance_quantity: varianceQty,
      variance_percent: variancePercent,
      unit_cost: unitCost,
      variance_cost: Math.round(varianceQty * unitCost * 100) / 100,
    };
  });

  const totalTheoretical = rows.reduce((sum, row) => sum + row.theoretical_quantity, 0);
  const totalActual = rows.reduce((sum, row) => sum + row.actual_quantity, 0);
  const totalVarianceCost = rows.reduce((sum, row) => sum + row.variance_cost, 0);

  return {
    rows,
    summary: {
      item_count: rows.length,
      total_theoretical_quantity: Math.round(totalTheoretical * 10000) / 10000,
      total_actual_quantity: Math.round(totalActual * 10000) / 10000,
      total_variance_cost: Math.round(totalVarianceCost * 100) / 100,
      overall_variance_percent:
        totalTheoretical > 0
          ? Math.round(((totalActual - totalTheoretical) / totalTheoretical) * 10000) / 100
          : 0,
    },
  };
};

/**
 * Kitchen reconciliation: theoretical consumption (recipes x items sold) vs
 * actual usage (OUT + WASTAGE stock movements) per item, with a variance
 * percent and cost.
 */
const getKitchenReconciliationReport = async (conn, type, from, to, tenantId, currency, store) => {
  const soldFilter = getFilterCondition("oi.date", type, from, to);
  const usageFilter = getFilterCondition("il.created_at", type, from, to);

  const theoretical = await query(conn, `
    SELECT
      ii.id AS inventory_item_id,
      ii.title AS item,
      ii.unit,
      COALESCE(SUM(oi.quantity * mir.quantity), 0) AS theoretical_quantity
    FROM order_items oi
    INNER JOIN orders o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
    INNER JOIN menu_item_recipes mir ON mir.menu_item_id = oi.menu_item_id AND mir.tenant_id = oi.tenant_id
    INNER JOIN inventory_items ii ON ii.id = mir.inventory_item_id AND ii.tenant_id = mir.tenant_id
    WHERE oi.tenant_id = ? AND o.status <> 'cancelled' AND ${soldFilter.filter}
    GROUP BY ii.id, ii.title, ii.unit
  `, [tenantId, ...soldFilter.params]);

  const actualRows = await query(conn, `
    SELECT
      il.inventory_item_id,
      ii.title AS item,
      ii.unit,
      COALESCE(SUM(il.quantity_change), 0) AS actual_quantity,
      COALESCE(MAX(il.unit_cost), 0) AS unit_cost
    FROM inventory_logs il
    INNER JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.tenant_id = il.tenant_id
    WHERE il.tenant_id = ? AND il.type IN ('OUT', 'WASTAGE') AND ${usageFilter.filter}
    GROUP BY il.inventory_item_id, ii.title, ii.unit
  `, [tenantId, ...usageFilter.params]);

  const actual = actualRows.map((row) => ({
    inventory_item_id: Number(row.inventory_item_id),
    item: row.item,
    unit: row.unit,
    actual_quantity: money(row.actual_quantity),
    unit_cost: money(row.unit_cost),
  }));

  /* items consumed but never sold through a recipe are still reconciled */
  const theoreticalIds = new Set(theoretical.map((row) => Number(row.inventory_item_id)));
  actualRows.forEach((row) => {
    const itemId = Number(row.inventory_item_id);
    if (!theoreticalIds.has(itemId)) {
      theoretical.push({
        inventory_item_id: itemId,
        item: row.item,
        unit: row.unit,
        theoretical_quantity: 0,
      });
      theoreticalIds.add(itemId);
    }
  });

  const reconciliation = computeReconciliationVariance(theoretical, actual);
  const rows = [...reconciliation.rows].sort(
    (a, b) => Math.abs(b.variance_cost) - Math.abs(a.variance_cost)
  );

  return makeReport({
    reportId: "kitchen-reconciliation",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Reconciled Items", value: reconciliation.summary.item_count, type: "number" },
      { label: "Theoretical Qty", value: reconciliation.summary.total_theoretical_quantity, type: "quantity" },
      { label: "Actual Qty", value: reconciliation.summary.total_actual_quantity, type: "quantity" },
      { label: "Variance %", value: reconciliation.summary.overall_variance_percent, type: "number" },
      { label: "Variance Cost", value: reconciliation.summary.total_variance_cost, type: "money" },
    ],
    tables: [{
      title: "Kitchen Reconciliation",
      columns: [
        { key: "item", label: "Item" },
        { key: "unit", label: "Unit" },
        { key: "theoretical_quantity", label: "Theoretical", type: "quantity" },
        { key: "actual_quantity", label: "Actual", type: "quantity" },
        { key: "variance_quantity", label: "Variance Qty", type: "quantity" },
        { key: "variance_percent", label: "Variance %", type: "number" },
        { key: "unit_cost", label: "Unit Cost", type: "money" },
        { key: "variance_cost", label: "Variance Cost", type: "money" },
      ],
      rows,
    }],
  });
};

/** B12 — orders, revenue, delivery time and courier performance per zone. */

module.exports = { getInventoryRows, getInventorySummaryReport, getLowStockReport, getStockMovementsReport, getWastageReport, getRecipeUsageReport, getStockReorderReport, getWastageAnalysisReport, getStockValuationReport, getReorderSuggestionsReport, computeReconciliationVariance, getKitchenReconciliationReport };

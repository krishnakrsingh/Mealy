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

const getItemSalesRows = async (conn, type, from, to, tenantId, orderBy = "gross_sales DESC") => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  return query(conn, `
    SELECT
      mi.id AS item_id,
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(mi.price, 0) AS current_price,
      COALESCE(mi.net_price, 0) AS current_net_price,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS gross_sales,
      COALESCE(AVG(oi.price), 0) AS average_sold_price
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, c.title, mi.price, mi.net_price
    ORDER BY ${orderBy}
  `, [tenantId, ...params]);
};

const makeItemSalesReport = ({ reportId, title, rows, currency, store, type, from, to }) => makeReport({
  reportId,
  currency,
  store,
  type,
  from,
  to,
  summary: [
    { label: "Gross Sales", value: rows.reduce((sum, row) => sum + money(row.gross_sales), 0), type: "money" },
    { label: "Quantity Sold", value: rows.reduce((sum, row) => sum + money(row.quantity_sold), 0), type: "number" },
    { label: "Items", value: rows.length, type: "number" },
  ],
  tables: [{
    title,
    columns: [
      { key: "item", label: "Item" },
      { key: "category", label: "Category" },
      { key: "quantity_sold", label: "Qty", type: "number" },
      { key: "gross_sales", label: "Gross Sales", type: "money" },
      { key: "average_sold_price", label: "Avg Sold Price", type: "money" },
      { key: "current_price", label: "Current Price", type: "money" },
    ],
    rows,
  }],
  charts: [{ type: "bar", title, data: rows.slice(0, 12) }],
});

const getTopSellingItemsReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await getItemSalesRows(conn, type, from, to, tenantId, "quantity_sold DESC, gross_sales DESC");
  return makeItemSalesReport({ reportId: "top-selling-items", title: "Top Selling Items", rows: rows.slice(0, 50), currency, store, type, from, to });
};

const getLowSellingItemsReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      mi.id AS item_id,
      COALESCE(mi.title, 'Untitled item') AS item,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(mi.price, 0) AS current_price,
      COALESCE(mi.net_price, 0) AS current_net_price,
      COALESCE(SUM(CASE WHEN oi.status <> 'cancelled' AND ${filter} THEN oi.quantity ELSE 0 END), 0) AS quantity_sold,
      COALESCE(SUM(CASE WHEN oi.status <> 'cancelled' AND ${filter} THEN oi.price * oi.quantity ELSE 0 END), 0) AS gross_sales,
      COALESCE(AVG(CASE WHEN oi.status <> 'cancelled' AND ${filter} THEN oi.price ELSE NULL END), 0) AS average_sold_price
    FROM menu_items mi
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    LEFT JOIN order_items oi ON oi.item_id = mi.id AND oi.tenant_id = mi.tenant_id
    WHERE mi.tenant_id = ?
    GROUP BY mi.id, mi.title, c.title, mi.price, mi.net_price
    ORDER BY quantity_sold ASC, gross_sales ASC, mi.title ASC
  `, [...params, ...params, ...params, tenantId]);

  return makeItemSalesReport({ reportId: "low-selling-items", title: "Low Selling Items", rows: rows.slice(0, 50), currency, store, type, from, to });
};

const getItemSalesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await getItemSalesRows(conn, type, from, to, tenantId);
  return makeItemSalesReport({ reportId: "item-sales", title: "Item Sales", rows, currency, store, type, from, to });
};

const getCategorySalesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(c.title, 'Uncategorized') AS category,
      COUNT(DISTINCT oi.item_id) AS items_sold,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS gross_sales,
      COALESCE(AVG(oi.price), 0) AS average_sold_price
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY c.id, c.title
    ORDER BY gross_sales DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "category-sales",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Gross Sales", value: rows.reduce((sum, row) => sum + money(row.gross_sales), 0), type: "money" },
      { label: "Quantity Sold", value: rows.reduce((sum, row) => sum + money(row.quantity_sold), 0), type: "number" },
      { label: "Categories", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Category Sales",
      columns: [
        { key: "category", label: "Category" },
        { key: "items_sold", label: "Items", type: "number" },
        { key: "quantity_sold", label: "Qty", type: "number" },
        { key: "gross_sales", label: "Gross Sales", type: "money" },
        { key: "average_sold_price", label: "Avg Sold Price", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Category Sales", data: rows }],
  });
};

const getVariantSalesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(miv.title, 'Base item') AS variant,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS gross_sales,
      COALESCE(AVG(oi.price), 0) AS average_sold_price,
      COALESCE(miv.price, mi.price, 0) AS current_price
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN menu_item_variants miv ON miv.id = oi.variant_id AND miv.item_id = oi.item_id AND miv.tenant_id = oi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, miv.id, miv.title, miv.price, mi.price
    ORDER BY gross_sales DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "variant-sales",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Gross Sales", value: rows.reduce((sum, row) => sum + money(row.gross_sales), 0), type: "money" },
      { label: "Quantity Sold", value: rows.reduce((sum, row) => sum + money(row.quantity_sold), 0), type: "number" },
      { label: "Variants", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Variant Sales",
      columns: [
        { key: "item", label: "Item" },
        { key: "variant", label: "Variant" },
        { key: "quantity_sold", label: "Qty", type: "number" },
        { key: "gross_sales", label: "Gross Sales", type: "money" },
        { key: "average_sold_price", label: "Avg Sold Price", type: "money" },
        { key: "current_price", label: "Current Price", type: "money" },
      ],
      rows,
    }],
  });
};

const getAddonSalesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(mia.title, CONCAT('Addon #', addon_ids.addon_id)) AS addon,
      COALESCE(mia.price, 0) AS addon_price,
      COUNT(*) AS order_lines,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(mia.price * oi.quantity), 0) AS addon_sales
    FROM order_items oi
    JOIN JSON_TABLE(
      CASE WHEN JSON_VALID(oi.addons) THEN oi.addons ELSE '[]' END,
      '$[*]' COLUMNS (addon_id INT PATH '$')
    ) addon_ids
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN menu_item_addons mia ON mia.id = addon_ids.addon_id AND mia.item_id = oi.item_id AND mia.tenant_id = oi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, addon_ids.addon_id, mia.title, mia.price
    ORDER BY addon_sales DESC, quantity_sold DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "addon-sales",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Addon Sales", value: rows.reduce((sum, row) => sum + money(row.addon_sales), 0), type: "money" },
      { label: "Quantity Sold", value: rows.reduce((sum, row) => sum + money(row.quantity_sold), 0), type: "number" },
      { label: "Addons", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Addon Sales",
      columns: [
        { key: "item", label: "Item" },
        { key: "addon", label: "Addon" },
        { key: "order_lines", label: "Lines", type: "number" },
        { key: "quantity_sold", label: "Qty", type: "number" },
        { key: "addon_price", label: "Addon Price", type: "money" },
        { key: "addon_sales", label: "Addon Sales", type: "money" },
      ],
      rows,
    }],
  });
};

const getMenuPriceAuditReport = async (conn, type, from, to, tenantId, currency, store) => {
  const itemRows = await query(conn, `
    SELECT
      'Item' AS type,
      mi.title AS item,
      '-' AS option_name,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(mi.price, 0) AS price,
      COALESCE(mi.net_price, 0) AS net_price,
      COALESCE(t.title, '-') AS tax,
      COALESCE(t.rate, 0) AS tax_rate,
      CASE WHEN mi.is_enabled = 1 THEN 'Enabled' ELSE 'Disabled' END AS status
    FROM menu_items mi
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    LEFT JOIN taxes t ON t.id = mi.tax_id AND t.tenant_id = mi.tenant_id
    WHERE mi.tenant_id = ?
    ORDER BY mi.title ASC
  `, [tenantId]);

  const variantRows = await query(conn, `
    SELECT
      'Variant' AS type,
      mi.title AS item,
      miv.title AS option_name,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(miv.price, 0) AS price,
      COALESCE(mi.net_price, 0) AS net_price,
      COALESCE(t.title, '-') AS tax,
      COALESCE(t.rate, 0) AS tax_rate,
      CASE WHEN mi.is_enabled = 1 THEN 'Enabled' ELSE 'Disabled' END AS status
    FROM menu_item_variants miv
    INNER JOIN menu_items mi ON mi.id = miv.item_id AND mi.tenant_id = miv.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    LEFT JOIN taxes t ON t.id = mi.tax_id AND t.tenant_id = mi.tenant_id
    WHERE miv.tenant_id = ?
    ORDER BY mi.title ASC, miv.title ASC
  `, [tenantId]);

  const addonRows = await query(conn, `
    SELECT
      'Addon' AS type,
      mi.title AS item,
      mia.title AS option_name,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(mia.price, 0) AS price,
      COALESCE(mi.net_price, 0) AS net_price,
      COALESCE(t.title, '-') AS tax,
      COALESCE(t.rate, 0) AS tax_rate,
      CASE WHEN mi.is_enabled = 1 THEN 'Enabled' ELSE 'Disabled' END AS status
    FROM menu_item_addons mia
    INNER JOIN menu_items mi ON mi.id = mia.item_id AND mi.tenant_id = mia.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    LEFT JOIN taxes t ON t.id = mi.tax_id AND t.tenant_id = mi.tenant_id
    WHERE mia.tenant_id = ?
    ORDER BY mi.title ASC, mia.title ASC
  `, [tenantId]);

  const rows = [...itemRows, ...variantRows, ...addonRows];

  return makeReport({
    reportId: "menu-price-audit",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Items", value: itemRows.length, type: "number" },
      { label: "Variants", value: variantRows.length, type: "number" },
      { label: "Addons", value: addonRows.length, type: "number" },
    ],
    tables: [{
      title: "Menu Price Audit",
      columns: [
        { key: "type", label: "Type" },
        { key: "item", label: "Item" },
        { key: "option_name", label: "Option" },
        { key: "category", label: "Category" },
        { key: "price", label: "Price", type: "money" },
        { key: "net_price", label: "Net Price", type: "money" },
        { key: "tax", label: "Tax" },
        { key: "tax_rate", label: "Tax Rate", type: "number" },
        { key: "status", label: "Status" },
      ],
      rows,
    }],
  });
};


const getMenuEngineeringReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      mi.id AS item_id,
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS revenue,
      COALESCE(rc.recipe_cost, 0) AS food_cost
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    LEFT JOIN (
      SELECT mir.menu_item_id, SUM(mir.quantity * COALESCE(ii.cost_price, 0)) AS recipe_cost
        FROM menu_item_recipes mir
        LEFT JOIN inventory_items ii ON ii.id = mir.inventory_item_id AND ii.tenant_id = mir.tenant_id
       WHERE mir.tenant_id = ?
       GROUP BY mir.menu_item_id
    ) rc ON rc.menu_item_id = mi.id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, c.title, rc.recipe_cost
    ORDER BY revenue DESC
  `, [tenantId, tenantId, ...params]);

  const avgQuantity = rows.length
    ? rows.reduce((sum, row) => sum + money(row.quantity_sold), 0) / rows.length
    : 0;
  const marginRows = rows.map((row) => {
    const revenue = money(row.revenue);
    const foodCost = money(row.food_cost) * money(row.quantity_sold);
    const margin = revenue - foodCost;
    return {
      ...row,
      food_cost: foodCost,
      contribution_margin: margin,
      margin_percent: revenue > 0 ? Number(((margin / revenue) * 100).toFixed(2)) : 0,
    };
  });
  const avgMargin = marginRows.length
    ? marginRows.reduce((sum, row) => sum + row.margin_percent, 0) / marginRows.length
    : 0;

  const classified = marginRows.map((row) => {
    const popularityIndex = avgQuantity > 0 ? money(row.quantity_sold) / avgQuantity : 0;
    const marginIndex = avgMargin > 0 ? row.margin_percent / avgMargin : 0;
    return {
      ...row,
      popularity_index: Number(popularityIndex.toFixed(2)),
      margin_index: Number(marginIndex.toFixed(2)),
      classification: classifyMenuItem(popularityIndex, marginIndex),
    };
  });

  const counts = classified.reduce((acc, row) => {
    acc[row.classification] = (acc[row.classification] || 0) + 1;
    return acc;
  }, {});

  return makeReport({
    reportId: "menu-engineering",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Items Sold", value: classified.length, type: "number" },
      { label: "Stars", value: counts.star || 0, type: "number" },
      { label: "Plowhorses", value: counts.plowhorse || 0, type: "number" },
      { label: "Puzzles", value: counts.puzzle || 0, type: "number" },
      { label: "Dogs", value: counts.dog || 0, type: "number" },
    ],
    tables: [{
      title: "Popularity vs Profitability",
      columns: [
        { key: "item", label: "Item" },
        { key: "category", label: "Category" },
        { key: "quantity_sold", label: "Qty Sold", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "food_cost", label: "Food Cost", type: "money" },
        { key: "contribution_margin", label: "Margin", type: "money" },
        { key: "margin_percent", label: "Margin %", type: "number" },
        { key: "popularity_index", label: "Popularity", type: "number" },
        { key: "margin_index", label: "Margin Index", type: "number" },
        { key: "classification", label: "Class" },
      ],
      rows: classified,
    }],
    charts: [{ type: "pie", title: "Menu Engineering Mix", data: classified }],
  });
};

/** Recipe cost versus revenue % per item. */
const getFoodCostReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      mi.id AS item_id,
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS revenue,
      COALESCE(rc.recipe_cost, 0) AS unit_recipe_cost,
      COALESCE(SUM(oi.quantity * COALESCE(rc.recipe_cost, 0)), 0) AS food_cost
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    LEFT JOIN (
      SELECT mir.menu_item_id, SUM(mir.quantity * COALESCE(ii.cost_price, 0)) AS recipe_cost
        FROM menu_item_recipes mir
        LEFT JOIN inventory_items ii ON ii.id = mir.inventory_item_id AND ii.tenant_id = mir.tenant_id
       WHERE mir.tenant_id = ?
       GROUP BY mir.menu_item_id
    ) rc ON rc.menu_item_id = mi.id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, c.title, rc.recipe_cost
    ORDER BY revenue DESC
  `, [tenantId, tenantId, ...params]);

  const enriched = rows.map((row) => {
    const revenue = money(row.revenue);
    const foodCost = money(row.food_cost);
    return {
      ...row,
      food_cost: foodCost,
      gross_profit: revenue - foodCost,
      food_cost_percent: revenue > 0 ? Number(((foodCost / revenue) * 100).toFixed(2)) : 0,
    };
  });

  const totalRevenue = enriched.reduce((sum, row) => sum + money(row.revenue), 0);
  const totalFoodCost = enriched.reduce((sum, row) => sum + money(row.food_cost), 0);

  return makeReport({
    reportId: "food-cost",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Revenue", value: totalRevenue, type: "money" },
      { label: "Food Cost", value: totalFoodCost, type: "money" },
      { label: "Food Cost %", value: totalRevenue > 0 ? Number(((totalFoodCost / totalRevenue) * 100).toFixed(2)) : 0, type: "number" },
      { label: "Gross Profit", value: totalRevenue - totalFoodCost, type: "money" },
    ],
    tables: [{
      title: "Food Cost by Item",
      columns: [
        { key: "item", label: "Item" },
        { key: "category", label: "Category" },
        { key: "quantity_sold", label: "Qty Sold", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "unit_recipe_cost", label: "Unit Recipe Cost", type: "money" },
        { key: "food_cost", label: "Food Cost", type: "money" },
        { key: "food_cost_percent", label: "Food Cost %", type: "number" },
        { key: "gross_profit", label: "Gross Profit", type: "money" },
      ],
      rows: enriched,
    }],
    charts: [{ type: "bar", title: "Food Cost %", data: enriched.slice(0, 20) }],
  });
};

/** Wastage by item, reason and cost. */

module.exports = { getItemSalesRows, makeItemSalesReport, getTopSellingItemsReport, getLowSellingItemsReport, getItemSalesReport, getCategorySalesReport, getVariantSalesReport, getAddonSalesReport, getMenuPriceAuditReport, getMenuEngineeringReport, getFoodCostReport };

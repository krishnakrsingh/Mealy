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

const getSalesSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const [invoiceTotals, orderTotals, newCustomersRows, totalCustomersRows, topItems, payments] = await Promise.all([
    getInvoiceTotals(conn, type, from, to, tenantId),
    getOrderTotals(conn, type, from, to, tenantId),
    query(conn, `SELECT COUNT(*) AS new_customers FROM customers WHERE tenant_id = ? AND ${getFilterCondition("created_at", type, from, to).filter}`, [tenantId, ...getFilterCondition("created_at", type, from, to).params]),
    query(conn, "SELECT COUNT(*) AS total_customers FROM customers WHERE tenant_id = ?", [tenantId]),
    getTopSellingItems(conn, type, from, to, tenantId),
    getPaymentRows(conn, type, from, to, tenantId),
  ]);

  return makeReport({
    reportId: "sales-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Orders", value: orderTotals.orders_count || 0, type: "number" },
      { label: "Average Order Value", value: money(invoiceTotals.average_order_value), type: "money" },
      { label: "Total Customers", value: totalCustomersRows[0]?.total_customers || 0, type: "number" },
      { label: "New Customers", value: newCustomersRows[0]?.new_customers || 0, type: "number" },
      { label: "Repeat Customers", value: orderTotals.repeat_customers || 0, type: "number" },
      { label: "Revenue", value: money(invoiceTotals.total_sales), type: "money" },
      { label: "Net Sales", value: money(invoiceTotals.net_sales), type: "money" },
      { label: "Tax", value: money(invoiceTotals.tax_total), type: "money" },
      { label: "Service Charge", value: money(invoiceTotals.service_charge_total), type: "money" },
    ],
    tables: [
      {
        title: "Top Selling Items",
        columns: [
          { key: "title", label: "Item" },
          { key: "quantity_sold", label: "Qty", type: "number" },
          { key: "gross_sales", label: "Gross Sales", type: "money" },
          { key: "price", label: "Price", type: "money" },
        ],
        rows: topItems,
      },
      {
        title: "Payments by Method",
        columns: [
          { key: "payment_type", label: "Payment Type" },
          { key: "invoice_count", label: "Invoices", type: "number" },
          { key: "total", label: "Total", type: "money" },
        ],
        rows: payments,
      },
    ],
    charts: [{ type: "pie", title: "Payments by Method", data: payments }],
  });
};

const getGrossSalesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS gross_sales
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, c.title
    ORDER BY gross_sales DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "gross-sales",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Gross Sales", value: rows.reduce((sum, row) => sum + money(row.gross_sales), 0), type: "money" },
      { label: "Items Sold", value: rows.reduce((sum, row) => sum + money(row.quantity_sold), 0), type: "number" },
      { label: "Selling Items", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Gross Sales by Item",
      columns: [
        { key: "item", label: "Item" },
        { key: "category", label: "Category" },
        { key: "quantity_sold", label: "Qty", type: "number" },
        { key: "gross_sales", label: "Gross Sales", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Gross Sales by Item", data: rows.slice(0, 10) }],
  });
};

const getNetSalesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const totals = await getInvoiceTotals(conn, type, from, to, tenantId);
  const { filter, params } = getFilterCondition("created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(created_at) AS date,
      COUNT(*) AS invoices,
      COALESCE(SUM(sub_total), 0) AS net_sales,
      COALESCE(SUM(tax_total), 0) AS tax_total,
      COALESCE(SUM(service_charge_total), 0) AS service_charge_total,
      COALESCE(SUM(total), 0) AS total_sales
    FROM invoices
    WHERE tenant_id = ? AND ${filter}
    GROUP BY DATE(created_at)
    ORDER BY date DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "net-sales",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Net Sales", value: money(totals.net_sales), type: "money" },
      { label: "Tax", value: money(totals.tax_total), type: "money" },
      { label: "Service Charge", value: money(totals.service_charge_total), type: "money" },
      { label: "Revenue", value: money(totals.total_sales), type: "money" },
    ],
    tables: [{
      title: "Net Sales by Date",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "invoices", label: "Invoices", type: "number" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "tax_total", label: "Tax", type: "money" },
        { key: "service_charge_total", label: "Service Charge", type: "money" },
        { key: "total_sales", label: "Revenue", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "line", title: "Net Sales Trend", data: [...rows].reverse() }],
  });
};

const getGroupedInvoiceReport = async ({ conn, reportId, type, from, to, tenantId, currency, store, groupSelect, groupBy, orderBy = "revenue DESC", columns, tableTitle, summaryLabel }) => {
  const { filter, params } = getFilterCondition("i.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      ${groupSelect},
      COUNT(i.id) AS invoices,
      COALESCE(SUM(i.sub_total), 0) AS net_sales,
      COALESCE(SUM(i.tax_total), 0) AS tax_total,
      COALESCE(SUM(i.service_charge_total), 0) AS service_charge_total,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(AVG(i.total), 0) AS average_order_value
    FROM invoices i
    WHERE i.tenant_id = ? AND ${filter}
    GROUP BY ${groupBy}
    ORDER BY ${orderBy}
  `, [tenantId, ...params]);

  return makeReport({
    reportId,
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: summaryLabel, value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Invoices", value: rows.reduce((sum, row) => sum + money(row.invoices), 0), type: "number" },
      { label: "Average Order Value", value: rows.length ? rows.reduce((sum, row) => sum + money(row.revenue), 0) / rows.reduce((sum, row) => sum + money(row.invoices), 0) : 0, type: "money" },
    ],
    tables: [{ title: tableTitle, columns, rows }],
    charts: [{ type: "bar", title: tableTitle, data: rows }],
  });
};

const getSalesByOrderTypeReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(NULLIF(o.delivery_type, ''), 'Unassigned') AS order_type,
      COUNT(o.id) AS orders,
      COALESCE(SUM(i.sub_total), 0) AS net_sales,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(AVG(i.total), 0) AS average_order_value
    FROM orders o
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND ${filter}
    GROUP BY COALESCE(NULLIF(o.delivery_type, ''), 'Unassigned')
    ORDER BY revenue DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "sales-by-order-type",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Order Types", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Sales by Order Type",
      columns: [
        { key: "order_type", label: "Order Type" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "average_order_value", label: "AOV", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Revenue by Order Type", data: rows }],
  });
};

const getSalesByTableReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(st.table_title, 'No table') AS table_title,
      COALESCE(st.floor, '-') AS floor,
      COUNT(o.id) AS orders,
      COALESCE(SUM(i.sub_total), 0) AS net_sales,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(AVG(i.total), 0) AS average_order_value
    FROM orders o
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND ${filter}
    GROUP BY st.id, st.table_title, st.floor
    ORDER BY revenue DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "sales-by-table",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Tables", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Sales by Table",
      columns: [
        { key: "table_title", label: "Table" },
        { key: "floor", label: "Floor" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "average_order_value", label: "AOV", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Revenue by Table", data: rows.slice(0, 12) }],
  });
};

const getInvoiceDetailReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("i.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      i.id AS invoice_id,
      i.created_at,
      COALESCE(c.name, o.customer_id, 'Walk-in') AS customer,
      COALESCE(pt.title, 'Unassigned') AS payment_type,
      COALESCE(o.delivery_type, '-') AS order_type,
      COALESCE(i.sub_total, 0) AS net_sales,
      COALESCE(i.tax_total, 0) AS tax_total,
      COALESCE(i.service_charge_total, 0) AS service_charge_total,
      COALESCE(i.total, 0) AS total
    FROM invoices i
    LEFT JOIN orders o ON o.invoice_id = i.id AND o.tenant_id = i.tenant_id
    LEFT JOIN customers c ON c.phone = o.customer_id AND c.tenant_id = o.tenant_id
    LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
    WHERE i.tenant_id = ? AND ${filter}
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT 1000
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "invoice-detail",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Invoices", value: rows.length, type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.total), 0), type: "money" },
      { label: "Net Sales", value: rows.reduce((sum, row) => sum + money(row.net_sales), 0), type: "money" },
    ],
    tables: [{
      title: "Invoice Detail",
      columns: [
        { key: "invoice_id", label: "Invoice" },
        { key: "created_at", label: "Created", type: "datetime" },
        { key: "customer", label: "Customer" },
        { key: "payment_type", label: "Payment" },
        { key: "order_type", label: "Order Type" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "tax_total", label: "Tax", type: "money" },
        { key: "service_charge_total", label: "Service", type: "money" },
        { key: "total", label: "Total", type: "money" },
      ],
      rows,
    }],
  });
};

const getVoidsCancellationsReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      oi.id AS order_item_id,
      oi.order_id,
      oi.date,
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(oi.quantity, 0) AS quantity,
      COALESCE(oi.price, 0) AS price,
      COALESCE(oi.price * oi.quantity, 0) AS lost_sales,
      oi.status,
      oi.notes
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status = 'cancelled' AND ${filter}
    ORDER BY oi.date DESC
  `, [tenantId, ...params]);

  const orderFilter = getFilterCondition("date", type, from, to);
  const cancelledOrders = await query(conn, `
    SELECT COUNT(*) AS cancelled_orders
    FROM orders
    WHERE tenant_id = ? AND status = 'cancelled' AND ${orderFilter.filter}
  `, [tenantId, ...orderFilter.params]);

  return makeReport({
    reportId: "voids-cancellations",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Cancelled Orders", value: cancelledOrders[0]?.cancelled_orders || 0, type: "number" },
      { label: "Cancelled Items", value: rows.length, type: "number" },
      { label: "Lost Sales", value: rows.reduce((sum, row) => sum + money(row.lost_sales), 0), type: "money" },
    ],
    tables: [{
      title: "Cancelled Items",
      columns: [
        { key: "date", label: "Date", type: "datetime" },
        { key: "order_id", label: "Order" },
        { key: "item", label: "Item" },
        { key: "quantity", label: "Qty", type: "number" },
        { key: "price", label: "Price", type: "money" },
        { key: "lost_sales", label: "Lost Sales", type: "money" },
        { key: "notes", label: "Notes" },
      ],
      rows,
    }],
  });
};

const getAverageOrderValueReport = async (conn, type, from, to, tenantId, currency, store) => {
  const totals = await getInvoiceTotals(conn, type, from, to, tenantId);
  const { filter, params } = getFilterCondition("created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(created_at) AS date,
      COUNT(*) AS invoices,
      COALESCE(SUM(total), 0) AS revenue,
      COALESCE(AVG(total), 0) AS average_order_value
    FROM invoices
    WHERE tenant_id = ? AND ${filter}
    GROUP BY DATE(created_at)
    ORDER BY date DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "average-order-value",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Average Order Value", value: money(totals.average_order_value), type: "money" },
      { label: "Invoices", value: totals.invoice_count || 0, type: "number" },
      { label: "Revenue", value: money(totals.total_sales), type: "money" },
    ],
    tables: [{
      title: "Average Order Value by Date",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "invoices", label: "Invoices", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "average_order_value", label: "AOV", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "line", title: "AOV Trend", data: [...rows].reverse() }],
  });
};

const getPaymentSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await getPaymentRows(conn, type, from, to, tenantId);
  const total = rows.reduce((sum, row) => sum + money(row.total), 0);

  return makeReport({
    reportId: "payment-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Payments", value: total, type: "money" },
      { label: "Invoices", value: rows.reduce((sum, row) => sum + money(row.invoice_count), 0), type: "number" },
      { label: "Payment Types", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Payment Summary",
      columns: [
        { key: "payment_type", label: "Payment Type" },
        { key: "invoice_count", label: "Invoices", type: "number" },
        { key: "total", label: "Total", type: "money" },
        { key: "share", label: "Share %" },
      ],
      rows: rows.map((row) => ({ ...row, share: total ? `${((money(row.total) / total) * 100).toFixed(2)}%` : "0.00%" })),
    }],
    charts: [{ type: "pie", title: "Payment Mix", data: rows }],
  });
};


module.exports = { getSalesSummaryReport, getGrossSalesReport, getNetSalesReport, getGroupedInvoiceReport, getSalesByOrderTypeReport, getSalesByTableReport, getInvoiceDetailReport, getVoidsCancellationsReport, getAverageOrderValueReport, getPaymentSummaryReport };

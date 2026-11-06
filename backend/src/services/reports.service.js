const { getMySqlPromiseConnection } = require("../config/mysql.db");
const { getCurrencyDB, getStoreSettingDB } = require("./settings.service");

const REPORT_TITLES = {
  "sales-summary": "Sales Summary",
  "gross-sales": "Gross Sales",
  "net-sales": "Net Sales",
  "sales-by-hour": "Sales by Hour",
  "sales-by-day": "Sales by Day",
  "sales-by-month": "Sales by Month",
  "sales-by-order-type": "Sales by Order Type",
  "sales-by-table": "Sales by Table",
  "invoice-detail": "Invoice Detail",
  "voids-cancellations": "Voids & Cancellations",
  "average-order-value": "Average Order Value",
  "payment-summary": "Payment Summary",
  "cash-report": "Cash Report",
  "card-report": "Card Report",
  "unpaid-orders": "Unpaid Orders",
  "payment-type-mix": "Payment Type Mix",
  "top-selling-items": "Top Selling Items",
  "low-selling-items": "Low Selling Items",
  "item-sales": "Item Sales",
  "category-sales": "Category Sales",
  "variant-sales": "Variant Sales",
  "addon-sales": "Addon Sales",
  "menu-price-audit": "Menu Price Audit",
  "customer-summary": "Customer Summary",
  "new-customers": "New Customers",
  "returning-customers": "Returning Customers",
  "top-customers": "Top Customers",
  "customer-birthdays": "Customer Birthdays",
  "member-customers": "Member Customers",
  "order-status": "Order Status",
  "kitchen-performance": "Kitchen Performance",
  "token-report": "Token Report",
  "qr-order-report": "QR Order Report",
  "table-turnover": "Table Turnover",
  "staff-created-orders": "Staff Created Orders",
  "inventory-summary": "Inventory Summary",
  "low-stock": "Low Stock",
  "stock-movements": "Stock Movements",
  "wastage": "Wastage",
  "recipe-usage": "Recipe Usage",
  "stock-reorder": "Reorder List",
  "tax-summary": "Tax Summary",
  "tax-by-item": "Tax by Item",
  "service-charge": "Service Charge",
  "daily-close": "Daily Close",
  "invoice-register": "Invoice Register",
  "reservation-summary": "Reservation Summary",
  "upcoming-reservations": "Upcoming Reservations",
  "reservation-no-show": "Reservation No-Show",
  "feedback-summary": "Feedback Summary",
  "negative-feedback": "Negative Feedback",
  "recommendation-score": "Recommendation Score",
  // --- A8 â€” analytics workstream -----------------------------------------
  "discount-audit": "Discount Audit",
  "void-audit": "Void Audit",
  "refund-report": "Refund Report",
  "payment-method-summary": "Payment Method Summary",
  "tips-report": "Tips Report",
  "labour-cost": "Labour Cost",
  "overtime-report": "Overtime Report",
  "attendance-summary": "Attendance Summary",
  "menu-engineering": "Menu Engineering",
  "food-cost": "Food Cost",
  "wastage-analysis": "Wastage Analysis",
  "stock-valuation": "Stock Valuation",
  "reorder-suggestions": "Reorder Suggestions",
  "table-turnover-extended": "Table Turnover Extended",
  "waiter-performance": "Waiter Performance",
  "peak-hours-staffing": "Peak Hours Staffing",
  "crm-retention": "CRM & Retention",
  "gift-card-liability": "Gift Card Liability",
  "daily-close-summary": "Daily Close Summary",
  "gst-summary": "GST Summary",
  // --- B12 — delivery & guest completion -----------------------------------
  "delivery-density": "Delivery Density",
  // --- B1 â€” accounting & finance ------------------------------------------
  "trial-balance": "Trial Balance",
  "profit-loss": "Profit & Loss",
  "balance-sheet": "Balance Sheet",
  "cash-flow": "Cash Flow",
  "day-book": "Day Book",
  "general-ledger": "General Ledger",
  "aged-receivables": "Aged Receivables",
  "aged-payables": "Aged Payables",
  "expense-report": "Expense Report",
  "accounting-audit": "Accounting Audit",
  "cash-settlement-audit": "Cash Settlement Audit",
  "budget-vs-actual": "Budget vs Actual",
  // --- B10 â€” inventory deep-dive ---------------------------------------------
  "kitchen-reconciliation": "Kitchen Reconciliation",
  // --- 17.5 — demand forecasting ---------------------------------------------
  "demand-forecast": "Demand Forecast",
};

const money = (value) => Number(value || 0);

const buildDateRange = (type, from, to) => ({
  type,
  from: type === "custom" ? from : null,
  to: type === "custom" ? to : null,
});

const getFilterCondition = (field, type, from, to) => {
  const params = [];
  let filter = "";

  switch (type) {
    case "custom":
      params.push(from, to);
      filter = `DATE(${field}) >= ? AND DATE(${field}) <= ?`;
      break;
    case "today":
      filter = `DATE(${field}) = CURDATE()`;
      break;
    case "this_month":
      filter = `YEAR(${field}) = YEAR(NOW()) AND MONTH(${field}) = MONTH(NOW())`;
      break;
    case "last_month":
      filter = `MONTH(${field}) = MONTH(DATE_ADD(NOW(), INTERVAL -1 MONTH)) AND YEAR(${field}) = YEAR(DATE_ADD(NOW(), INTERVAL -1 MONTH))`;
      break;
    case "last_7days":
      filter = `DATE(${field}) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND DATE(${field}) <= CURDATE()`;
      break;
    case "yesterday":
      filter = `DATE(${field}) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`;
      break;
    case "tomorrow":
      filter = `DATE(${field}) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)`;
      break;
    default:
      filter = "1 = 1";
  }

  return { filter, params };
};

const query = async (conn, sql, params = []) => {
  const [rows] = await conn.query(sql, params);
  return rows;
};

const makeReport = ({ reportId, currency, store, type, from, to, summary = [], tables = [], charts = [] }) => ({
  reportId,
  title: REPORT_TITLES[reportId],
  currency,
  store,
  dateRange: buildDateRange(type, from, to),
  summary,
  tables,
  charts,
});

const getInvoiceTotals = async (conn, type, from, to, tenantId) => {
  const { filter, params } = getFilterCondition("created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      COUNT(*) AS invoice_count,
      COALESCE(SUM(sub_total), 0) AS net_sales,
      COALESCE(SUM(tax_total), 0) AS tax_total,
      COALESCE(SUM(service_charge_total), 0) AS service_charge_total,
      COALESCE(SUM(total), 0) AS total_sales,
      COALESCE(AVG(total), 0) AS average_order_value
    FROM invoices
    WHERE tenant_id = ? AND ${filter}
  `, [tenantId, ...params]);

  return rows[0] || {};
};

const getOrderTotals = async (conn, type, from, to, tenantId) => {
  const { filter, params } = getFilterCondition("date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COUNT(*) AS orders_count,
      SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_orders,
      SUM(CASE WHEN payment_status = 'pending' THEN 1 ELSE 0 END) AS unpaid_orders,
      COUNT(DISTINCT CASE WHEN customer_type = 'CUSTOMER' THEN customer_id END) AS repeat_customers
    FROM orders
    WHERE tenant_id = ? AND ${filter}
  `, [tenantId, ...params]);

  return rows[0] || {};
};

const getTopSellingItems = async (conn, type, from, to, tenantId) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  return query(conn, `
    SELECT
      mi.id,
      mi.title,
      COALESCE(mi.price, 0) AS price,
      COALESCE(mi.net_price, 0) AS net_price,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS gross_sales
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, mi.price, mi.net_price
    ORDER BY quantity_sold DESC
    LIMIT 20
  `, [tenantId, ...params]);
};

const getPaymentRows = async (conn, type, from, to, tenantId) => {
  const { filter, params } = getFilterCondition("i.created_at", type, from, to);
  return query(conn, `
    SELECT
      COALESCE(pt.title, 'Unassigned') AS payment_type,
      COUNT(i.id) AS invoice_count,
      COALESCE(SUM(i.total), 0) AS total
    FROM invoices i
    LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
    WHERE i.tenant_id = ? AND ${filter}
    GROUP BY i.payment_type_id, pt.title
    ORDER BY total DESC
  `, [tenantId, ...params]);
};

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

const getPaymentKeywordReport = async (conn, type, from, to, tenantId, currency, store, reportId, title, keywords) => {
  const { filter, params } = getFilterCondition("i.created_at", type, from, to);
  const keywordFilter = keywords.map(() => "LOWER(COALESCE(pt.title, '')) LIKE ?").join(" OR ");
  const rows = await query(conn, `
    SELECT
      i.id AS invoice_id,
      i.created_at,
      COALESCE(pt.title, 'Unassigned') AS payment_type,
      COALESCE(i.sub_total, 0) AS net_sales,
      COALESCE(i.tax_total, 0) AS tax_total,
      COALESCE(i.service_charge_total, 0) AS service_charge_total,
      COALESCE(i.total, 0) AS total
    FROM invoices i
    LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
    WHERE i.tenant_id = ? AND ${filter} AND (${keywordFilter})
    ORDER BY i.created_at DESC, i.id DESC
  `, [tenantId, ...params, ...keywords.map((keyword) => `%${keyword}%`)]);

  return makeReport({
    reportId,
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: title, value: rows.reduce((sum, row) => sum + money(row.total), 0), type: "money" },
      { label: "Invoices", value: rows.length, type: "number" },
      { label: "Average Payment", value: rows.length ? rows.reduce((sum, row) => sum + money(row.total), 0) / rows.length : 0, type: "money" },
    ],
    tables: [{
      title,
      columns: [
        { key: "invoice_id", label: "Invoice" },
        { key: "created_at", label: "Created", type: "datetime" },
        { key: "payment_type", label: "Payment Type" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "tax_total", label: "Tax", type: "money" },
        { key: "service_charge_total", label: "Service", type: "money" },
        { key: "total", label: "Total", type: "money" },
      ],
      rows,
    }],
  });
};

const getUnpaidOrdersReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      o.id AS order_id,
      o.date,
      COALESCE(o.delivery_type, '-') AS order_type,
      COALESCE(st.table_title, '-') AS table_title,
      COALESCE(c.name, o.customer_id, 'Walk-in') AS customer,
      o.status,
      o.payment_status,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS estimated_total
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id AND oi.tenant_id = o.tenant_id AND oi.status <> 'cancelled'
    LEFT JOIN customers c ON c.phone = o.customer_id AND c.tenant_id = o.tenant_id
    LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND o.payment_status = 'pending' AND ${filter}
    GROUP BY o.id, o.date, o.delivery_type, st.table_title, c.name, o.customer_id, o.status, o.payment_status
    ORDER BY o.date DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "unpaid-orders",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Unpaid Orders", value: rows.length, type: "number" },
      { label: "Estimated Total", value: rows.reduce((sum, row) => sum + money(row.estimated_total), 0), type: "money" },
      { label: "Customers", value: new Set(rows.map((row) => row.customer)).size, type: "number" },
    ],
    tables: [{
      title: "Unpaid Orders",
      columns: [
        { key: "order_id", label: "Order" },
        { key: "date", label: "Date", type: "datetime" },
        { key: "order_type", label: "Order Type" },
        { key: "table_title", label: "Table" },
        { key: "customer", label: "Customer" },
        { key: "status", label: "Status" },
        { key: "estimated_total", label: "Estimated Total", type: "money" },
      ],
      rows,
    }],
  });
};

const getPaymentTypeMixReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await getPaymentRows(conn, type, from, to, tenantId);
  const total = rows.reduce((sum, row) => sum + money(row.total), 0);
  const reportRows = rows.map((row) => ({
    ...row,
    share: total ? `${((money(row.total) / total) * 100).toFixed(2)}%` : "0.00%",
  }));

  return makeReport({
    reportId: "payment-type-mix",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Payment Total", value: total, type: "money" },
      { label: "Top Payment Type", value: reportRows[0]?.payment_type || "-", type: "text" },
      { label: "Payment Types", value: reportRows.length, type: "number" },
    ],
    tables: [{
      title: "Payment Type Mix",
      columns: [
        { key: "payment_type", label: "Payment Type" },
        { key: "invoice_count", label: "Invoices", type: "number" },
        { key: "total", label: "Total", type: "money" },
        { key: "share", label: "Share %" },
      ],
      rows: reportRows,
    }],
    charts: [{ type: "pie", title: "Payment Type Mix", data: reportRows }],
  });
};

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

const getCustomerSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const customerFilter = getFilterCondition("created_at", type, from, to);
  const orderFilter = getFilterCondition("o.date", type, from, to);

  const [totals, newCustomers, activeCustomers, topCustomers] = await Promise.all([
    query(conn, `
      SELECT
        COUNT(*) AS total_customers,
        SUM(CASE WHEN is_member = 1 THEN 1 ELSE 0 END) AS member_customers,
        SUM(CASE WHEN is_member = 0 THEN 1 ELSE 0 END) AS non_member_customers
      FROM customers
      WHERE tenant_id = ?
    `, [tenantId]),
    query(conn, `
      SELECT COUNT(*) AS new_customers
      FROM customers
      WHERE tenant_id = ? AND ${customerFilter.filter}
    `, [tenantId, ...customerFilter.params]),
    query(conn, `
      SELECT COUNT(DISTINCT o.customer_id) AS active_customers
      FROM orders o
      WHERE o.tenant_id = ? AND o.customer_type = 'CUSTOMER' AND o.customer_id IS NOT NULL AND ${orderFilter.filter}
    `, [tenantId, ...orderFilter.params]),
    query(conn, `
      SELECT
        c.phone,
        c.name,
        c.email,
        c.is_member,
        COUNT(o.id) AS orders,
        COALESCE(SUM(i.total), 0) AS revenue,
        COALESCE(AVG(i.total), 0) AS average_order_value
      FROM customers c
      LEFT JOIN orders o ON o.customer_id = c.phone AND o.tenant_id = c.tenant_id AND ${orderFilter.filter}
      LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
      WHERE c.tenant_id = ?
      GROUP BY c.phone, c.name, c.email, c.is_member
      HAVING orders > 0
      ORDER BY revenue DESC
      LIMIT 25
    `, [...orderFilter.params, tenantId]),
  ]);

  return makeReport({
    reportId: "customer-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Total Customers", value: totals[0]?.total_customers || 0, type: "number" },
      { label: "New Customers", value: newCustomers[0]?.new_customers || 0, type: "number" },
      { label: "Active Customers", value: activeCustomers[0]?.active_customers || 0, type: "number" },
      { label: "Members", value: totals[0]?.member_customers || 0, type: "number" },
    ],
    tables: [{
      title: "Top Active Customers",
      columns: [
        { key: "name", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "email", label: "Email" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "average_order_value", label: "AOV", type: "money" },
      ],
      rows: topCustomers,
    }],
  });
};

const getNewCustomersReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      phone,
      name,
      email,
      birth_date,
      gender,
      CASE WHEN is_member = 1 THEN 'Member' ELSE 'Guest' END AS membership,
      created_at
    FROM customers
    WHERE tenant_id = ? AND ${filter}
    ORDER BY created_at DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "new-customers",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "New Customers", value: rows.length, type: "number" },
      { label: "Members", value: rows.filter((row) => row.membership === "Member").length, type: "number" },
      { label: "With Email", value: rows.filter((row) => row.email).length, type: "number" },
    ],
    tables: [{
      title: "New Customers",
      columns: [
        { key: "created_at", label: "Created", type: "datetime" },
        { key: "name", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "email", label: "Email" },
        { key: "gender", label: "Gender" },
        { key: "membership", label: "Membership" },
      ],
      rows,
    }],
  });
};

const getReturningCustomersReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      c.phone,
      COALESCE(c.name, o.customer_id) AS name,
      c.email,
      CASE WHEN c.is_member = 1 THEN 'Member' ELSE 'Guest' END AS membership,
      COUNT(o.id) AS orders,
      COALESCE(SUM(i.total), 0) AS revenue,
      MAX(o.date) AS last_order_at
    FROM orders o
    LEFT JOIN customers c ON c.phone = o.customer_id AND c.tenant_id = o.tenant_id
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND o.customer_type = 'CUSTOMER' AND o.customer_id IS NOT NULL AND ${filter}
    GROUP BY c.phone, c.name, c.email, c.is_member, o.customer_id
    ORDER BY orders DESC, revenue DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "returning-customers",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Returning Customers", value: rows.length, type: "number" },
      { label: "Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
    ],
    tables: [{
      title: "Returning Customers",
      columns: [
        { key: "name", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "email", label: "Email" },
        { key: "membership", label: "Membership" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "last_order_at", label: "Last Order", type: "datetime" },
      ],
      rows,
    }],
  });
};

const getTopCustomersReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      c.phone,
      COALESCE(c.name, o.customer_id, 'Walk-in') AS name,
      c.email,
      CASE WHEN c.is_member = 1 THEN 'Member' ELSE 'Guest' END AS membership,
      COUNT(o.id) AS orders,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(AVG(i.total), 0) AS average_order_value,
      MAX(o.date) AS last_order_at
    FROM orders o
    LEFT JOIN customers c ON c.phone = o.customer_id AND c.tenant_id = o.tenant_id
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND o.customer_type = 'CUSTOMER' AND ${filter}
    GROUP BY c.phone, c.name, c.email, c.is_member, o.customer_id
    ORDER BY revenue DESC, orders DESC
    LIMIT 100
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "top-customers",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Top Customer Revenue", value: rows[0]?.revenue || 0, type: "money" },
      { label: "Customers", value: rows.length, type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
    ],
    tables: [{
      title: "Top Customers",
      columns: [
        { key: "name", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "email", label: "Email" },
        { key: "membership", label: "Membership" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "average_order_value", label: "AOV", type: "money" },
        { key: "last_order_at", label: "Last Order", type: "datetime" },
      ],
      rows,
    }],
  });
};

const getCustomerBirthdaysReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await query(conn, `
    SELECT
      phone,
      name,
      email,
      birth_date,
      gender,
      CASE WHEN is_member = 1 THEN 'Member' ELSE 'Guest' END AS membership,
      CASE
        WHEN birth_date IS NULL THEN NULL
        ELSE DATEDIFF(
          STR_TO_DATE(CONCAT(YEAR(CURDATE()) + (DATE_FORMAT(birth_date, '%m-%d') < DATE_FORMAT(CURDATE(), '%m-%d')), '-', DATE_FORMAT(birth_date, '%m-%d')), '%Y-%m-%d'),
          CURDATE()
        )
      END AS days_until_birthday
    FROM customers
    WHERE tenant_id = ? AND birth_date IS NOT NULL
    ORDER BY days_until_birthday ASC, name ASC
    LIMIT 100
  `, [tenantId]);

  return makeReport({
    reportId: "customer-birthdays",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Customers with Birthdays", value: rows.length, type: "number" },
      { label: "Next 7 Days", value: rows.filter((row) => Number(row.days_until_birthday) <= 7).length, type: "number" },
      { label: "Next 30 Days", value: rows.filter((row) => Number(row.days_until_birthday) <= 30).length, type: "number" },
    ],
    tables: [{
      title: "Upcoming Birthdays",
      columns: [
        { key: "days_until_birthday", label: "Days", type: "number" },
        { key: "name", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "email", label: "Email" },
        { key: "birth_date", label: "Birth Date", type: "date" },
        { key: "membership", label: "Membership" },
      ],
      rows,
    }],
  });
};

const getMemberCustomersReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await query(conn, `
    SELECT
      c.phone,
      c.name,
      c.email,
      c.birth_date,
      c.gender,
      c.created_at,
      COUNT(o.id) AS orders,
      COALESCE(SUM(i.total), 0) AS revenue,
      MAX(o.date) AS last_order_at
    FROM customers c
    LEFT JOIN orders o ON o.customer_id = c.phone AND o.tenant_id = c.tenant_id
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE c.tenant_id = ? AND c.is_member = 1
    GROUP BY c.phone, c.name, c.email, c.birth_date, c.gender, c.created_at
    ORDER BY revenue DESC, c.created_at DESC
  `, [tenantId]);

  return makeReport({
    reportId: "member-customers",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Members", value: rows.length, type: "number" },
      { label: "Member Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Member Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
    ],
    tables: [{
      title: "Member Customers",
      columns: [
        { key: "name", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "email", label: "Email" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "last_order_at", label: "Last Order", type: "datetime" },
        { key: "created_at", label: "Created", type: "datetime" },
      ],
      rows,
    }],
  });
};

const getOrderStatusReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("date", type, from, to);
  const rows = await query(conn, `
    SELECT
      status,
      payment_status,
      COUNT(*) AS orders
    FROM orders
    WHERE tenant_id = ? AND ${filter}
    GROUP BY status, payment_status
    ORDER BY status ASC, payment_status ASC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "order-status",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Completed", value: rows.filter((row) => row.status === "completed").reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Cancelled", value: rows.filter((row) => row.status === "cancelled").reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Pending Payment", value: rows.filter((row) => row.payment_status === "pending").reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
    ],
    tables: [{
      title: "Order Status",
      columns: [
        { key: "status", label: "Status" },
        { key: "payment_status", label: "Payment" },
        { key: "orders", label: "Orders", type: "number" },
      ],
      rows,
    }],
  });
};

const getKitchenPerformanceReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      oi.status,
      COUNT(*) AS item_lines,
      COALESCE(SUM(oi.quantity), 0) AS quantity,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS sales_value
    FROM order_items oi
    WHERE oi.tenant_id = ? AND ${filter}
    GROUP BY oi.status
    ORDER BY item_lines DESC
  `, [tenantId, ...params]);

  // --- A8 extension: prep times per kitchen station ------------------------
  const stationFilter = getFilterCondition("kb.created_at", type, from, to);
  const stationRows = await query(conn, `
    SELECT
      ks.id AS station_id,
      ks.name AS station,
      ks.code AS station_code,
      COUNT(kb.id) AS batches,
      SUM(CASE WHEN kb.status IN ('ready', 'served') THEN 1 ELSE 0 END) AS completed_batches,
      SUM(CASE WHEN kb.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_batches,
      COALESCE(AVG(
        CASE
          WHEN kb.sent_at IS NOT NULL AND kb.ready_at IS NOT NULL
            THEN TIMESTAMPDIFF(SECOND, kb.sent_at, kb.ready_at)
          ELSE NULL
        END
      ), 0) AS average_prep_seconds,
      COALESCE(MAX(
        CASE
          WHEN kb.sent_at IS NOT NULL AND kb.ready_at IS NOT NULL
            THEN TIMESTAMPDIFF(SECOND, kb.sent_at, kb.ready_at)
          ELSE NULL
        END
      ), 0) AS max_prep_seconds
    FROM kot_batches kb
    INNER JOIN kitchen_stations ks ON ks.id = kb.station_id AND ks.tenant_id = kb.tenant_id
    WHERE kb.tenant_id = ? AND ${stationFilter.filter}
    GROUP BY ks.id, ks.name, ks.code
    ORDER BY average_prep_seconds DESC
  `, [tenantId, ...stationFilter.params]);

  const prepRows = stationRows.map((row) => ({
    ...row,
    average_prep_minutes: Number((money(row.average_prep_seconds) / 60).toFixed(2)),
    max_prep_minutes: Number((money(row.max_prep_seconds) / 60).toFixed(2)),
  }));

  const averagePrepSeconds = prepRows.length
    ? prepRows.reduce((sum, row) => sum + money(row.average_prep_seconds), 0) / prepRows.length
    : 0;

  return makeReport({
    reportId: "kitchen-performance",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Item Lines", value: rows.reduce((sum, row) => sum + money(row.item_lines), 0), type: "number" },
      { label: "Quantity", value: rows.reduce((sum, row) => sum + money(row.quantity), 0), type: "number" },
      { label: "Completed Qty", value: rows.filter((row) => row.status === "completed" || row.status === "delivered").reduce((sum, row) => sum + money(row.quantity), 0), type: "number" },
      { label: "Cancelled Qty", value: rows.filter((row) => row.status === "cancelled").reduce((sum, row) => sum + money(row.quantity), 0), type: "number" },
      { label: "Stations", value: prepRows.length, type: "number" },
      { label: "Average Prep (min)", value: Number((averagePrepSeconds / 60).toFixed(2)), type: "number" },
    ],
    tables: [
      {
        title: "Kitchen Item Status",
        columns: [
          { key: "status", label: "Status" },
          { key: "item_lines", label: "Lines", type: "number" },
          { key: "quantity", label: "Quantity", type: "number" },
          { key: "sales_value", label: "Sales Value", type: "money" },
        ],
        rows,
      },
      {
        title: "Prep Times by Station",
        columns: [
          { key: "station", label: "Station" },
          { key: "station_code", label: "Code" },
          { key: "batches", label: "Batches", type: "number" },
          { key: "completed_batches", label: "Completed", type: "number" },
          { key: "cancelled_batches", label: "Cancelled", type: "number" },
          { key: "average_prep_minutes", label: "Avg Prep (min)", type: "number" },
          { key: "max_prep_minutes", label: "Max Prep (min)", type: "number" },
        ],
        rows: prepRows,
      },
    ],
    charts: [{ type: "bar", title: "Average Prep Time by Station", data: prepRows }],
  });
};

const getTokenReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      o.token_no,
      o.id AS order_id,
      o.date,
      COALESCE(o.delivery_type, '-') AS order_type,
      o.status,
      o.payment_status,
      COALESCE(c.name, o.customer_id, 'Walk-in') AS customer,
      COALESCE(i.total, 0) AS total
    FROM orders o
    LEFT JOIN customers c ON c.phone = o.customer_id AND c.tenant_id = o.tenant_id
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND o.token_no IS NOT NULL AND ${filter}
    ORDER BY o.date DESC, o.token_no DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "token-report",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Tokens", value: rows.length, type: "number" },
      { label: "Paid Tokens", value: rows.filter((row) => row.payment_status === "paid").length, type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.total), 0), type: "money" },
    ],
    tables: [{
      title: "Token Report",
      columns: [
        { key: "token_no", label: "Token" },
        { key: "order_id", label: "Order" },
        { key: "date", label: "Date", type: "datetime" },
        { key: "order_type", label: "Order Type" },
        { key: "customer", label: "Customer" },
        { key: "status", label: "Status" },
        { key: "payment_status", label: "Payment" },
        { key: "total", label: "Total", type: "money" },
      ],
      rows,
    }],
  });
};

const getQrOrderReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("qo.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      qo.id AS order_id,
      qo.date,
      COALESCE(qo.delivery_type, '-') AS order_type,
      COALESCE(st.table_title, '-') AS table_title,
      COALESCE(c.name, qo.customer_id, 'Walk-in') AS customer,
      qo.status,
      qo.payment_status,
      COUNT(qoi.id) AS item_lines,
      COALESCE(SUM(qoi.quantity), 0) AS quantity,
      COALESCE(SUM(qoi.price * qoi.quantity), 0) AS estimated_total
    FROM qr_orders qo
    LEFT JOIN qr_order_items qoi ON qoi.order_id = qo.id AND qoi.tenant_id = qo.tenant_id
    LEFT JOIN customers c ON c.phone = qo.customer_id AND c.tenant_id = qo.tenant_id
    LEFT JOIN store_tables st ON st.id = qo.table_id AND st.tenant_id = qo.tenant_id
    WHERE qo.tenant_id = ? AND ${filter}
    GROUP BY qo.id, qo.date, qo.delivery_type, st.table_title, c.name, qo.customer_id, qo.status, qo.payment_status
    ORDER BY qo.date DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "qr-order-report",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "QR Orders", value: rows.length, type: "number" },
      { label: "Quantity", value: rows.reduce((sum, row) => sum + money(row.quantity), 0), type: "number" },
      { label: "Estimated Total", value: rows.reduce((sum, row) => sum + money(row.estimated_total), 0), type: "money" },
    ],
    tables: [{
      title: "QR Orders",
      columns: [
        { key: "order_id", label: "Order" },
        { key: "date", label: "Date", type: "datetime" },
        { key: "order_type", label: "Order Type" },
        { key: "table_title", label: "Table" },
        { key: "customer", label: "Customer" },
        { key: "status", label: "Status" },
        { key: "payment_status", label: "Payment" },
        { key: "quantity", label: "Qty", type: "number" },
        { key: "estimated_total", label: "Estimated Total", type: "money" },
      ],
      rows,
    }],
  });
};

const getTableTurnoverReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(st.table_title, 'No table') AS table_title,
      COALESCE(st.floor, '-') AS floor,
      COALESCE(st.seating_capacity, 0) AS seating_capacity,
      COUNT(o.id) AS orders,
      COUNT(DISTINCT DATE(o.date)) AS active_days,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(AVG(i.total), 0) AS average_order_value,
      COALESCE(SUM(CASE WHEN st.seating_capacity IS NOT NULL THEN st.seating_capacity ELSE 1 END), 0) AS estimated_covers,
      COALESCE(AVG(
        CASE
          WHEN o.completed_at IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, o.date, o.completed_at)
          WHEN o.status = 'completed' THEN TIMESTAMPDIFF(MINUTE, o.date, NOW())
          ELSE NULL
        END
      ), 0) AS average_dwell_minutes
    FROM orders o
    LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND ${filter}
    GROUP BY st.id, st.table_title, st.floor, st.seating_capacity
    ORDER BY orders DESC, revenue DESC
  `, [tenantId, ...params]);

  const enriched = rows.map((row) => ({
    ...row,
    revenue_per_table: money(row.orders) > 0 ? Number((money(row.revenue) / money(row.orders)).toFixed(2)) : 0,
    turnover_rate: money(row.active_days) > 0 ? Number((money(row.orders) / money(row.active_days)).toFixed(2)) : 0,
  }));

  return makeReport({
    reportId: "table-turnover",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Table Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Tables", value: rows.length, type: "number" },
      { label: "Estimated Covers", value: rows.reduce((sum, row) => sum + money(row.estimated_covers), 0), type: "number" },
    ],
    tables: [{
      title: "Table Turnover",
      columns: [
        { key: "table_title", label: "Table" },
        { key: "floor", label: "Floor" },
        { key: "seating_capacity", label: "Seats", type: "number" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "active_days", label: "Active Days", type: "number" },
        { key: "turnover_rate", label: "Turns / Day", type: "number" },
        { key: "estimated_covers", label: "Est. Covers", type: "number" },
        { key: "average_dwell_minutes", label: "Dwell (min)", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "revenue_per_table", label: "Revenue / Order", type: "money" },
        { key: "average_order_value", label: "AOV", type: "money" },
      ],
      rows: enriched,
    }],
  });
};

const getStaffCreatedOrdersReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(o.created_by, 'Unassigned') AS username,
      COALESCE(u.name, o.created_by, 'Unassigned') AS staff_name,
      COUNT(o.id) AS orders,
      SUM(CASE WHEN o.status = 'completed' THEN 1 ELSE 0 END) AS completed_orders,
      SUM(CASE WHEN o.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_orders,
      SUM(CASE WHEN o.payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_orders,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(AVG(i.total), 0) AS average_order_value
    FROM orders o
    LEFT JOIN users u ON u.username = o.created_by AND u.tenant_id = o.tenant_id
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND ${filter}
    GROUP BY o.created_by, u.name
    ORDER BY orders DESC, revenue DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "staff-created-orders",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Staff", value: rows.length, type: "number" },
      { label: "Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Paid Orders", value: rows.reduce((sum, row) => sum + money(row.paid_orders), 0), type: "number" },
    ],
    tables: [{
      title: "Staff Created Orders",
      columns: [
        { key: "staff_name", label: "Staff" },
        { key: "username", label: "Username" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "completed_orders", label: "Completed", type: "number" },
        { key: "cancelled_orders", label: "Cancelled", type: "number" },
        { key: "paid_orders", label: "Paid", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "average_order_value", label: "AOV", type: "money" },
      ],
      rows,
    }],
  });
};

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

const getTaxSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(created_at) AS date,
      COUNT(*) AS invoices,
      COALESCE(SUM(sub_total), 0) AS taxable_sales,
      COALESCE(SUM(tax_total), 0) AS tax_total,
      COALESCE(SUM(total), 0) AS revenue
    FROM invoices
    WHERE tenant_id = ? AND ${filter}
    GROUP BY DATE(created_at)
    ORDER BY date DESC
  `, [tenantId, ...params]);

  const taxSetupRows = await query(conn, `
    SELECT
      title,
      COALESCE(rate, 0) AS rate,
      type
    FROM taxes
    WHERE tenant_id = ?
    ORDER BY title ASC
  `, [tenantId]);

  return makeReport({
    reportId: "tax-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Tax Collected", value: rows.reduce((sum, row) => sum + money(row.tax_total), 0), type: "money" },
      { label: "Taxable Sales", value: rows.reduce((sum, row) => sum + money(row.taxable_sales), 0), type: "money" },
      { label: "Invoices", value: rows.reduce((sum, row) => sum + money(row.invoices), 0), type: "number" },
      { label: "Tax Rules", value: taxSetupRows.length, type: "number" },
    ],
    tables: [
      {
        title: "Tax by Date",
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "invoices", label: "Invoices", type: "number" },
          { key: "taxable_sales", label: "Taxable Sales", type: "money" },
          { key: "tax_total", label: "Tax", type: "money" },
          { key: "revenue", label: "Revenue", type: "money" },
        ],
        rows,
      },
      {
        title: "Tax Setup",
        columns: [
          { key: "title", label: "Tax" },
          { key: "rate", label: "Rate", type: "number" },
          { key: "type", label: "Type" },
        ],
        rows: taxSetupRows,
      },
    ],
    charts: [{ type: "line", title: "Tax Trend", data: [...rows].reverse() }],
  });
};

const getTaxByItemReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(mi.title, 'Deleted item') AS item,
      COALESCE(c.title, 'Uncategorized') AS category,
      COALESCE(t.title, 'No tax') AS tax,
      COALESCE(t.rate, 0) AS tax_rate,
      COALESCE(t.type, 'other') AS tax_type,
      COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS item_sales,
      COALESCE(SUM(CASE
        WHEN t.type = 'inclusive' AND COALESCE(t.rate, 0) > 0 THEN (oi.price * oi.quantity) - ((oi.price * oi.quantity) / (1 + (t.rate / 100)))
        WHEN t.type = 'exclusive' THEN (oi.price * oi.quantity) * (t.rate / 100)
        ELSE 0
      END), 0) AS estimated_tax
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
    LEFT JOIN taxes t ON t.id = mi.tax_id AND t.tenant_id = mi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.id, mi.title, c.title, t.id, t.title, t.rate, t.type
    ORDER BY estimated_tax DESC, item_sales DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "tax-by-item",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Estimated Tax", value: rows.reduce((sum, row) => sum + money(row.estimated_tax), 0), type: "money" },
      { label: "Item Sales", value: rows.reduce((sum, row) => sum + money(row.item_sales), 0), type: "money" },
      { label: "Items", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Tax by Item",
      columns: [
        { key: "item", label: "Item" },
        { key: "category", label: "Category" },
        { key: "tax", label: "Tax" },
        { key: "tax_rate", label: "Rate", type: "number" },
        { key: "tax_type", label: "Type" },
        { key: "quantity_sold", label: "Qty", type: "number" },
        { key: "item_sales", label: "Item Sales", type: "money" },
        { key: "estimated_tax", label: "Estimated Tax", type: "money" },
      ],
      rows,
    }],
  });
};

const getServiceChargeReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(created_at) AS date,
      COUNT(*) AS invoices,
      COALESCE(SUM(sub_total), 0) AS net_sales,
      COALESCE(SUM(service_charge_total), 0) AS service_charge_total,
      COALESCE(SUM(total), 0) AS revenue
    FROM invoices
    WHERE tenant_id = ? AND ${filter}
    GROUP BY DATE(created_at)
    ORDER BY date DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "service-charge",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Service Charge", value: rows.reduce((sum, row) => sum + money(row.service_charge_total), 0), type: "money" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Invoices", value: rows.reduce((sum, row) => sum + money(row.invoices), 0), type: "number" },
    ],
    tables: [{
      title: "Service Charge by Date",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "invoices", label: "Invoices", type: "number" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "service_charge_total", label: "Service Charge", type: "money" },
        { key: "revenue", label: "Revenue", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "line", title: "Service Charge Trend", data: [...rows].reverse() }],
  });
};

const getDailyCloseReport = async (conn, type, from, to, tenantId, currency, store) => {
  const invoiceFilter = getFilterCondition("created_at", type, from, to);
  const orderFilter = getFilterCondition("date", type, from, to);
  const paymentFilter = getFilterCondition("i.created_at", type, from, to);

  const [invoiceRows, orderRows, paymentRows] = await Promise.all([
    query(conn, `
      SELECT
        DATE(created_at) AS date,
        COUNT(*) AS invoices,
        COALESCE(SUM(sub_total), 0) AS net_sales,
        COALESCE(SUM(tax_total), 0) AS tax_total,
        COALESCE(SUM(service_charge_total), 0) AS service_charge_total,
        COALESCE(SUM(total), 0) AS revenue
      FROM invoices
      WHERE tenant_id = ? AND ${invoiceFilter.filter}
      GROUP BY DATE(created_at)
    `, [tenantId, ...invoiceFilter.params]),
    query(conn, `
      SELECT
        DATE(date) AS date,
        COUNT(*) AS orders,
        SUM(CASE WHEN payment_status = 'pending' THEN 1 ELSE 0 END) AS unpaid_orders,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_orders
      FROM orders
      WHERE tenant_id = ? AND ${orderFilter.filter}
      GROUP BY DATE(date)
    `, [tenantId, ...orderFilter.params]),
    query(conn, `
      SELECT
        DATE(i.created_at) AS date,
        COALESCE(pt.title, 'Unassigned') AS payment_type,
        COALESCE(SUM(i.total), 0) AS total
      FROM invoices i
      LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
      WHERE i.tenant_id = ? AND ${paymentFilter.filter}
      GROUP BY DATE(i.created_at), i.payment_type_id, pt.title
    `, [tenantId, ...paymentFilter.params]),
  ]);

  const rowsByDate = new Map();
  invoiceRows.forEach((row) => rowsByDate.set(String(row.date), { ...row, orders: 0, unpaid_orders: 0, cancelled_orders: 0, payment_mix: "" }));
  orderRows.forEach((row) => {
    const key = String(row.date);
    rowsByDate.set(key, { ...(rowsByDate.get(key) || { date: row.date, invoices: 0, net_sales: 0, tax_total: 0, service_charge_total: 0, revenue: 0 }), ...row });
  });
  paymentRows.forEach((row) => {
    const key = String(row.date);
    const current = rowsByDate.get(key) || { date: row.date, invoices: 0, net_sales: 0, tax_total: 0, service_charge_total: 0, revenue: 0, orders: 0, unpaid_orders: 0, cancelled_orders: 0, payment_mix: "" };
    current.payment_mix = [current.payment_mix, `${row.payment_type}: ${money(row.total).toFixed(2)}`].filter(Boolean).join(" | ");
    rowsByDate.set(key, current);
  });

  const rows = [...rowsByDate.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));

  return makeReport({
    reportId: "daily-close",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Orders", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Tax", value: rows.reduce((sum, row) => sum + money(row.tax_total), 0), type: "money" },
      { label: "Service Charge", value: rows.reduce((sum, row) => sum + money(row.service_charge_total), 0), type: "money" },
    ],
    tables: [{
      title: "Daily Close",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "invoices", label: "Invoices", type: "number" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "tax_total", label: "Tax", type: "money" },
        { key: "service_charge_total", label: "Service Charge", type: "money" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "unpaid_orders", label: "Unpaid", type: "number" },
        { key: "cancelled_orders", label: "Cancelled", type: "number" },
        { key: "payment_mix", label: "Payment Mix" },
      ],
      rows,
    }],
  });
};

const getInvoiceRegisterReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("i.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      i.id AS invoice_id,
      i.created_at,
      COALESCE(pt.title, 'Unassigned') AS payment_type,
      COALESCE(u.name, i.created_by, '-') AS staff,
      COALESCE(i.sub_total, 0) AS net_sales,
      COALESCE(i.tax_total, 0) AS tax_total,
      COALESCE(i.service_charge_total, 0) AS service_charge_total,
      COALESCE(i.total, 0) AS total
    FROM invoices i
    LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
    LEFT JOIN users u ON u.username = i.created_by AND u.tenant_id = i.tenant_id
    WHERE i.tenant_id = ? AND ${filter}
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT 2000
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "invoice-register",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Invoices", value: rows.length, type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.total), 0), type: "money" },
      { label: "Tax", value: rows.reduce((sum, row) => sum + money(row.tax_total), 0), type: "money" },
      { label: "Service Charge", value: rows.reduce((sum, row) => sum + money(row.service_charge_total), 0), type: "money" },
    ],
    tables: [{
      title: "Invoice Register",
      columns: [
        { key: "invoice_id", label: "Invoice" },
        { key: "created_at", label: "Created", type: "datetime" },
        { key: "payment_type", label: "Payment" },
        { key: "staff", label: "Staff" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "tax_total", label: "Tax", type: "money" },
        { key: "service_charge_total", label: "Service", type: "money" },
        { key: "total", label: "Total", type: "money" },
      ],
      rows,
    }],
  });
};

const getReservationSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("r.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(r.status, 'Unassigned') AS status,
      COALESCE(st.table_title, '-') AS table_title,
      COUNT(r.id) AS reservations,
      COALESCE(SUM(r.people_count), 0) AS guests,
      MIN(r.date) AS first_reservation,
      MAX(r.date) AS last_reservation
    FROM reservations r
    LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
    WHERE r.tenant_id = ? AND ${filter}
    GROUP BY COALESCE(r.status, 'Unassigned'), st.id, st.table_title
    ORDER BY reservations DESC, guests DESC
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "reservation-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Reservations", value: rows.reduce((sum, row) => sum + money(row.reservations), 0), type: "number" },
      { label: "Guests", value: rows.reduce((sum, row) => sum + money(row.guests), 0), type: "number" },
      { label: "Statuses", value: new Set(rows.map((row) => row.status)).size, type: "number" },
    ],
    tables: [{
      title: "Reservation Summary",
      columns: [
        { key: "status", label: "Status" },
        { key: "table_title", label: "Table" },
        { key: "reservations", label: "Reservations", type: "number" },
        { key: "guests", label: "Guests", type: "number" },
        { key: "first_reservation", label: "First", type: "datetime" },
        { key: "last_reservation", label: "Last", type: "datetime" },
      ],
      rows,
    }],
  });
};

const getUpcomingReservationsReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("r.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      r.id AS reservation_id,
      r.date,
      COALESCE(c.name, r.customer_id, 'Walk-in') AS customer,
      r.customer_id AS phone,
      COALESCE(st.table_title, '-') AS table_title,
      COALESCE(r.people_count, 0) AS people_count,
      COALESCE(r.status, '-') AS status,
      COALESCE(r.notes, '') AS notes,
      r.unique_code
    FROM reservations r
    LEFT JOIN customers c ON c.phone = r.customer_id AND c.tenant_id = r.tenant_id
    LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
    WHERE r.tenant_id = ? AND r.date >= NOW() AND ${filter}
    ORDER BY r.date ASC
    LIMIT 500
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "upcoming-reservations",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Upcoming", value: rows.length, type: "number" },
      { label: "Guests", value: rows.reduce((sum, row) => sum + money(row.people_count), 0), type: "number" },
      { label: "Tables", value: new Set(rows.map((row) => row.table_title).filter((value) => value && value !== "-")).size, type: "number" },
    ],
    tables: [{
      title: "Upcoming Reservations",
      columns: [
        { key: "date", label: "Date", type: "datetime" },
        { key: "customer", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "table_title", label: "Table" },
        { key: "people_count", label: "Guests", type: "number" },
        { key: "status", label: "Status" },
        { key: "unique_code", label: "Code" },
        { key: "notes", label: "Notes" },
      ],
      rows,
    }],
  });
};

const getReservationNoShowReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("r.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      r.id AS reservation_id,
      r.date,
      COALESCE(c.name, r.customer_id, 'Walk-in') AS customer,
      r.customer_id AS phone,
      COALESCE(st.table_title, '-') AS table_title,
      COALESCE(r.people_count, 0) AS people_count,
      COALESCE(r.status, '-') AS status,
      COALESCE(r.notes, '') AS notes
    FROM reservations r
    LEFT JOIN customers c ON c.phone = r.customer_id AND c.tenant_id = r.tenant_id
    LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
    WHERE r.tenant_id = ?
      AND r.date < NOW()
      AND ${filter}
      AND (
        LOWER(COALESCE(r.status, '')) IN ('no-show', 'no show', 'noshow')
        OR LOWER(COALESCE(r.status, '')) NOT IN ('completed', 'seated', 'arrived', 'checked-in', 'checked in', 'cancelled')
      )
    ORDER BY r.date DESC
    LIMIT 500
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "reservation-no-show",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Possible No-Shows", value: rows.length, type: "number" },
      { label: "Guests", value: rows.reduce((sum, row) => sum + money(row.people_count), 0), type: "number" },
      { label: "Explicit No-Show", value: rows.filter((row) => ["no-show", "no show", "noshow"].includes(String(row.status || "").toLowerCase())).length, type: "number" },
    ],
    tables: [{
      title: "Possible Reservation No-Shows",
      columns: [
        { key: "date", label: "Date", type: "datetime" },
        { key: "customer", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "table_title", label: "Table" },
        { key: "people_count", label: "Guests", type: "number" },
        { key: "status", label: "Status" },
        { key: "notes", label: "Notes" },
      ],
      rows,
    }],
  });
};

const getFeedbackSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("f.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(f.date) AS date,
      COUNT(f.id) AS feedback_count,
      COALESCE(AVG(f.average_rating), 0) AS average_rating,
      COALESCE(AVG(f.food_quality_rating), 0) AS food_quality_rating,
      COALESCE(AVG(f.service_rating), 0) AS service_rating,
      COALESCE(AVG(f.staff_behavior_rating), 0) AS staff_behavior_rating,
      COALESCE(AVG(f.ambiance_rating), 0) AS ambiance_rating,
      COALESCE(AVG(f.recommend_rating), 0) AS recommend_rating
    FROM feedbacks f
    WHERE f.tenant_id = ? AND ${filter}
    GROUP BY DATE(f.date)
    ORDER BY date DESC
  `, [tenantId, ...params]);

  const totalFeedback = rows.reduce((sum, row) => sum + money(row.feedback_count), 0);
  const weightedAverage = (key) => totalFeedback ? rows.reduce((sum, row) => sum + money(row[key]) * money(row.feedback_count), 0) / totalFeedback : 0;

  return makeReport({
    reportId: "feedback-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Feedback", value: totalFeedback, type: "number" },
      { label: "Average Rating", value: weightedAverage("average_rating"), type: "number" },
      { label: "Service", value: weightedAverage("service_rating"), type: "number" },
      { label: "Recommend", value: weightedAverage("recommend_rating"), type: "number" },
    ],
    tables: [{
      title: "Feedback Summary",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "feedback_count", label: "Feedback", type: "number" },
        { key: "average_rating", label: "Average", type: "number" },
        { key: "food_quality_rating", label: "Food", type: "number" },
        { key: "service_rating", label: "Service", type: "number" },
        { key: "staff_behavior_rating", label: "Staff", type: "number" },
        { key: "ambiance_rating", label: "Ambiance", type: "number" },
        { key: "recommend_rating", label: "Recommend", type: "number" },
      ],
      rows,
    }],
    charts: [{ type: "line", title: "Feedback Trend", data: [...rows].reverse() }],
  });
};

const getNegativeFeedbackReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("f.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      f.id AS feedback_id,
      f.date,
      f.invoice_id,
      COALESCE(c.name, f.phone, 'Guest') AS customer,
      f.phone,
      COALESCE(f.average_rating, 0) AS average_rating,
      COALESCE(f.food_quality_rating, 0) AS food_quality_rating,
      COALESCE(f.service_rating, 0) AS service_rating,
      COALESCE(f.staff_behavior_rating, 0) AS staff_behavior_rating,
      COALESCE(f.ambiance_rating, 0) AS ambiance_rating,
      COALESCE(f.recommend_rating, 0) AS recommend_rating,
      COALESCE(f.remarks, '') AS remarks
    FROM feedbacks f
    LEFT JOIN customers c ON c.phone = f.phone AND c.tenant_id = f.tenant_id
    WHERE f.tenant_id = ?
      AND ${filter}
      AND (
        COALESCE(f.average_rating, 0) <= 3
        OR COALESCE(f.service_rating, 0) <= 3
        OR COALESCE(f.food_quality_rating, 0) <= 3
        OR COALESCE(f.recommend_rating, 0) <= 3
      )
    ORDER BY f.date DESC
    LIMIT 500
  `, [tenantId, ...params]);

  return makeReport({
    reportId: "negative-feedback",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Negative Feedback", value: rows.length, type: "number" },
      { label: "Avg Rating", value: rows.length ? rows.reduce((sum, row) => sum + money(row.average_rating), 0) / rows.length : 0, type: "number" },
      { label: "With Remarks", value: rows.filter((row) => row.remarks).length, type: "number" },
    ],
    tables: [{
      title: "Negative Feedback",
      columns: [
        { key: "date", label: "Date", type: "datetime" },
        { key: "invoice_id", label: "Invoice" },
        { key: "customer", label: "Customer" },
        { key: "phone", label: "Phone" },
        { key: "average_rating", label: "Average", type: "number" },
        { key: "food_quality_rating", label: "Food", type: "number" },
        { key: "service_rating", label: "Service", type: "number" },
        { key: "recommend_rating", label: "Recommend", type: "number" },
        { key: "remarks", label: "Remarks" },
      ],
      rows,
    }],
  });
};

const getRecommendationScoreReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("f.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      CASE
        WHEN COALESCE(f.recommend_rating, 0) >= 9 THEN 'Promoters'
        WHEN COALESCE(f.recommend_rating, 0) >= 7 THEN 'Passives'
        WHEN COALESCE(f.recommend_rating, 0) > 0 THEN 'Detractors'
        ELSE 'Unrated'
      END AS recommendation_group,
      COUNT(f.id) AS feedback_count,
      COALESCE(AVG(f.recommend_rating), 0) AS average_recommend_rating,
      COALESCE(AVG(f.average_rating), 0) AS average_rating
    FROM feedbacks f
    WHERE f.tenant_id = ? AND ${filter}
    GROUP BY recommendation_group
    ORDER BY average_recommend_rating DESC
  `, [tenantId, ...params]);

  const total = rows.reduce((sum, row) => sum + money(row.feedback_count), 0);
  const promoters = rows.filter((row) => row.recommendation_group === "Promoters").reduce((sum, row) => sum + money(row.feedback_count), 0);
  const detractors = rows.filter((row) => row.recommendation_group === "Detractors").reduce((sum, row) => sum + money(row.feedback_count), 0);
  const score = total ? ((promoters - detractors) / total) * 100 : 0;

  return makeReport({
    reportId: "recommendation-score",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Recommendation Score", value: score, type: "number" },
      { label: "Feedback", value: total, type: "number" },
      { label: "Promoters", value: promoters, type: "number" },
      { label: "Detractors", value: detractors, type: "number" },
    ],
    tables: [{
      title: "Recommendation Score",
      columns: [
        { key: "recommendation_group", label: "Group" },
        { key: "feedback_count", label: "Feedback", type: "number" },
        { key: "average_recommend_rating", label: "Avg Recommend", type: "number" },
        { key: "average_rating", label: "Avg Rating", type: "number" },
      ],
      rows,
    }],
    charts: [{ type: "pie", title: "Recommendation Mix", data: rows }],
  });
};

/* ==========================================================================
 * A8 â€” analytics workstream reports.
 *
 * Every builder below follows the same envelope as the original 52 reports:
 *   { reportId, title, currency, store, dateRange, summary[], tables[], charts[] }
 * and every query is tenant scoped and parameterised.
 * ========================================================================== */

/**
 * Classify a menu item in the popularity / profitability matrix.
 *
 * @param {number} popularityIndex quantity sold relative to the average
 * @param {number} marginIndex contribution margin relative to the average
 * @returns {"star"|"plowhorse"|"puzzle"|"dog"}
 */
const classifyMenuItem = (popularityIndex, marginIndex) => {
  const popular = Number(popularityIndex) >= 1;
  const profitable = Number(marginIndex) >= 1;
  if (popular && profitable) return "star";
  if (!popular && profitable) return "plowhorse";
  if (popular && !profitable) return "puzzle";
  return "dog";
};

/**
 * Recommended headcount for a service slot.
 *
 * @param {object} input { orders, averageCoversPerOrder, coversPerServer }
 * @returns {number} whole servers, never below 0
 */
const recommendHeadcount = ({ orders, averageCoversPerOrder = 2.5, coversPerServer = 3 } = {}) => {
  const orderCount = Math.max(0, Number(orders) || 0);
  const covers = orderCount * (Number(averageCoversPerOrder) || 0);
  const perServer = Math.max(1, Number(coversPerServer) || 1);
  return Math.max(0, Math.ceil(covers / perServer));
};

/**
 * Retention metrics of a customer base.
 *
 * @param {object} input { totalCustomers, newCustomers, orderingCustomers, repeatCustomers, revenue }
 */
const computeRetentionMetrics = ({
  totalCustomers = 0,
  newCustomers = 0,
  orderingCustomers = 0,
  repeatCustomers = 0,
  revenue = 0,
} = {}) => {
  const customers = Math.max(0, Number(totalCustomers) || 0);
  const repeat = Math.max(0, Number(repeatCustomers) || 0);
  const ordering = Math.max(0, Number(orderingCustomers) || 0);
  const sales = Number(revenue) || 0;

  return {
    totalCustomers: customers,
    newCustomers: Math.max(0, Number(newCustomers) || 0),
    returningCustomers: Math.max(0, customers - (Number(newCustomers) || 0)),
    orderingCustomers: ordering,
    repeatCustomers: repeat,
    repeatRate: ordering > 0 ? Number(((repeat / ordering) * 100).toFixed(2)) : 0,
    averageLifetimeValue: customers > 0 ? Number((sales / customers).toFixed(2)) : 0,
    averageRevenuePerOrderingCustomer: ordering > 0 ? Number((sales / ordering).toFixed(2)) : 0,
  };
};

/** The discount of every order, item and invoice with its approval trail. */
const getDiscountAuditReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("od.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      od.id,
      od.created_at,
      od.order_id,
      od.order_item_id,
      od.invoice_id,
      od.type,
      od.value,
      od.discount_amount,
      COALESCE(d.name, 'Coupon / manual') AS discount_name,
      COALESCE(dr.reason, '-') AS reason,
      COALESCE(mi.title, '-') AS item,
      od.created_by,
      od.approved_by,
      od.approved_at
    FROM order_discounts od
    LEFT JOIN discounts d ON d.id = od.discount_id AND d.tenant_id = od.tenant_id
    LEFT JOIN discount_reasons dr ON dr.id = od.reason_id AND dr.tenant_id = od.tenant_id
    LEFT JOIN order_items oi ON oi.id = od.order_item_id AND oi.tenant_id = od.tenant_id
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    WHERE od.tenant_id = ? AND ${filter}
    ORDER BY od.created_at DESC, od.id DESC
  `, [tenantId, ...params]);

  const invoiceTotals = await getInvoiceTotals(conn, type, from, to, tenantId);
  const discountTotal = rows.reduce((sum, row) => sum + money(row.discount_amount), 0);
  const revenue = money(invoiceTotals.total_sales);

  return makeReport({
    reportId: "discount-audit",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Discounts Applied", value: rows.length, type: "number" },
      { label: "Discount Amount", value: discountTotal, type: "money" },
      { label: "Discounted Orders", value: new Set(rows.map((row) => row.order_id)).size, type: "number" },
      { label: "Approved Discounts", value: rows.filter((row) => row.approved_by).length, type: "number" },
      { label: "Discount % of Revenue", value: revenue > 0 ? Number(((discountTotal / revenue) * 100).toFixed(2)) : 0, type: "number" },
    ],
    tables: [{
      title: "Discount Audit",
      columns: [
        { key: "created_at", label: "Applied At", type: "datetime" },
        { key: "order_id", label: "Order" },
        { key: "item", label: "Item" },
        { key: "discount_name", label: "Discount" },
        { key: "type", label: "Type" },
        { key: "value", label: "Value", type: "number" },
        { key: "discount_amount", label: "Amount", type: "money" },
        { key: "reason", label: "Reason" },
        { key: "created_by", label: "Applied By" },
        { key: "approved_by", label: "Approved By" },
        { key: "approved_at", label: "Approved At", type: "datetime" },
      ],
      rows,
    }],
    charts: [{ type: "pie", title: "Discounts by Discount", data: rows }],
  });
};

/** Every void and cancellation with its reason and approver. */
const getVoidAuditReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oe.created_at", type, from, to);
  const events = await query(conn, `
    SELECT
      oe.id,
      oe.created_at,
      oe.order_id,
      oe.order_item_id,
      oe.event_type,
      oe.actor,
      oe.actor_role,
      oe.reason,
      COALESCE(mi.title, '-') AS item,
      COALESCE(oi.price * oi.quantity, 0) AS voided_value
    FROM order_events oe
    LEFT JOIN order_items oi ON oi.id = oe.order_item_id AND oi.tenant_id = oe.tenant_id
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    WHERE oe.tenant_id = ?
      AND (LOWER(oe.event_type) LIKE '%void%' OR LOWER(oe.event_type) LIKE '%cancel%' OR LOWER(oe.event_type) LIKE '%refund%')
      AND ${filter}
    ORDER BY oe.created_at DESC, oe.id DESC
  `, [tenantId, ...params]);

  const orderFilter = getFilterCondition("o.date", type, from, to);
  const cancelledOrders = await query(conn, `
    SELECT
      o.id AS order_id,
      o.date,
      o.cancelled_reason,
      o.cancelled_by,
      o.status,
      COALESCE(i.total, 0) AS order_value
    FROM orders o
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND o.status = 'cancelled' AND ${orderFilter.filter}
    ORDER BY o.date DESC
  `, [tenantId, ...orderFilter.params]);

  const voidedValue = events.reduce((sum, row) => sum + money(row.voided_value), 0);

  return makeReport({
    reportId: "void-audit",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Void / Cancel Events", value: events.length, type: "number" },
      { label: "Cancelled Orders", value: cancelledOrders.length, type: "number" },
      { label: "Voided Value", value: voidedValue, type: "money" },
      { label: "Approved Voids", value: events.filter((row) => row.actor_role === "admin").length, type: "number" },
    ],
    tables: [
      {
        title: "Void & Cancellation Events",
        columns: [
          { key: "created_at", label: "At", type: "datetime" },
          { key: "order_id", label: "Order" },
          { key: "item", label: "Item" },
          { key: "event_type", label: "Event" },
          { key: "reason", label: "Reason" },
          { key: "voided_value", label: "Value", type: "money" },
          { key: "actor", label: "By" },
          { key: "actor_role", label: "Role" },
        ],
        rows: events,
      },
      {
        title: "Cancelled Orders",
        columns: [
          { key: "date", label: "Date", type: "datetime" },
          { key: "order_id", label: "Order" },
          { key: "cancelled_reason", label: "Reason" },
          { key: "cancelled_by", label: "Cancelled By" },
          { key: "order_value", label: "Value", type: "money" },
        ],
        rows: cancelledOrders,
      },
    ],
  });
};

/** Refunds by method, reason and approver. */
const getRefundReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("pr.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      pr.id,
      pr.created_at,
      pr.payment_id,
      pr.amount,
      pr.reason,
      pr.status,
      pr.requested_by,
      pr.approved_by,
      pr.approved_at,
      pr.completed_at,
      COALESCE(pm.title, 'Unknown') AS method,
      COALESCE(pm.method_type, 'other') AS method_type,
      p.gateway,
      p.status AS payment_status
    FROM payment_refunds pr
    LEFT JOIN payments p ON p.id = pr.payment_id AND p.tenant_id = pr.tenant_id
    LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id
    WHERE pr.tenant_id = ? AND ${filter}
    ORDER BY pr.created_at DESC, pr.id DESC
  `, [tenantId, ...params]);

  const byMethod = new Map();
  for (const row of rows) {
    const key = row.method || "Unknown";
    const entry = byMethod.get(key) || { method: key, refunds: 0, amount: 0, pending: 0 };
    entry.refunds += 1;
    entry.amount += money(row.amount);
    if (row.status === "requested" || row.status === "approved") entry.pending += 1;
    byMethod.set(key, entry);
  }

  const refundedTotal = rows.reduce((sum, row) => sum + money(row.amount), 0);

  return makeReport({
    reportId: "refund-report",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Refunds", value: rows.length, type: "number" },
      { label: "Refunded Amount", value: refundedTotal, type: "money" },
      { label: "Pending Refunds", value: rows.filter((row) => row.status === "requested" || row.status === "approved").length, type: "number" },
      { label: "Rejected", value: rows.filter((row) => row.status === "rejected").length, type: "number" },
    ],
    tables: [
      {
        title: "Refunds",
        columns: [
          { key: "created_at", label: "Requested At", type: "datetime" },
          { key: "payment_id", label: "Payment" },
          { key: "method", label: "Method" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "reason", label: "Reason" },
          { key: "status", label: "Status" },
          { key: "requested_by", label: "Requested By" },
          { key: "approved_by", label: "Approved By" },
          { key: "approved_at", label: "Approved At", type: "datetime" },
        ],
        rows,
      },
      {
        title: "Refunds by Method",
        columns: [
          { key: "method", label: "Method" },
          { key: "refunds", label: "Refunds", type: "number" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "pending", label: "Pending", type: "number" },
        ],
        rows: [...byMethod.values()].sort((a, b) => b.amount - a.amount),
      },
    ],
    charts: [{ type: "pie", title: "Refunds by Method", data: [...byMethod.values()] }],
  });
};

/** The split versus single tender mix. */
const getPaymentMethodSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("i.created_at", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(pt.title, 'Unassigned') AS payment_type,
      COALESCE(pt.method_type, 'other') AS method_type,
      COUNT(i.id) AS invoices,
      SUM(CASE WHEN i.split_group_id IS NOT NULL THEN 1 ELSE 0 END) AS split_invoices,
      SUM(CASE WHEN i.split_group_id IS NULL THEN 1 ELSE 0 END) AS single_invoices,
      COALESCE(SUM(i.total), 0) AS total
    FROM invoices i
    LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
    WHERE i.tenant_id = ? AND ${filter}
    GROUP BY i.payment_type_id, pt.title, pt.method_type
    ORDER BY total DESC
  `, [tenantId, ...params]);

  const paymentFilter = getFilterCondition("p.created_at", type, from, to);
  const tenders = await query(conn, `
    SELECT
      COALESCE(pm.method_type, p.method_type, 'other') AS method_type,
      COUNT(p.id) AS payments,
      COALESCE(SUM(p.amount), 0) AS amount,
      COALESCE(SUM(p.tip_amount), 0) AS tips
    FROM payments p
    LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id
    WHERE p.tenant_id = ? AND p.status <> 'cancelled' AND ${paymentFilter.filter}
    GROUP BY COALESCE(pm.method_type, p.method_type, 'other')
    ORDER BY amount DESC
  `, [tenantId, ...paymentFilter.params]);

  const totalInvoices = rows.reduce((sum, row) => sum + money(row.invoices), 0);
  const splitInvoices = rows.reduce((sum, row) => sum + money(row.split_invoices), 0);
  const singleInvoices = rows.reduce((sum, row) => sum + money(row.single_invoices), 0);

  return makeReport({
    reportId: "payment-method-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Invoices", value: totalInvoices, type: "number" },
      { label: "Single Tender Invoices", value: singleInvoices, type: "number" },
      { label: "Split Tender Invoices", value: splitInvoices, type: "number" },
      { label: "Split Tender Share", value: totalInvoices > 0 ? Number(((splitInvoices / totalInvoices) * 100).toFixed(2)) : 0, type: "number" },
      { label: "Total Collected", value: rows.reduce((sum, row) => sum + money(row.total), 0), type: "money" },
    ],
    tables: [
      {
        title: "Tender Mix",
        columns: [
          { key: "payment_type", label: "Payment Type" },
          { key: "method_type", label: "Method" },
          { key: "invoices", label: "Invoices", type: "number" },
          { key: "single_invoices", label: "Single", type: "number" },
          { key: "split_invoices", label: "Split", type: "number" },
          { key: "total", label: "Amount", type: "money" },
        ],
        rows,
      },
      {
        title: "Tender Volume",
        columns: [
          { key: "method_type", label: "Method" },
          { key: "payments", label: "Payments", type: "number" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "tips", label: "Tips", type: "money" },
        ],
        rows: tenders,
      },
    ],
    charts: [{ type: "pie", title: "Tender Mix", data: rows }],
  });
};

/** Tips collected, by server and by shift. */
const getTipsReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("it.created_at", type, from, to);
  const byDay = await query(conn, `
    SELECT
      DATE(it.created_at) AS date,
      COUNT(*) AS tips,
      COALESCE(SUM(it.tip_amount), 0) AS tip_total,
      SUM(CASE WHEN it.tip_type = 'percent' THEN 1 ELSE 0 END) AS percentage_tips
    FROM invoice_tips it
    WHERE it.tenant_id = ? AND ${filter}
    GROUP BY DATE(it.created_at)
    ORDER BY date DESC
  `, [tenantId, ...params]);

  const byServer = await query(conn, `
    SELECT
      COALESCE(it.created_by, 'Unassigned') AS server,
      COUNT(*) AS tips,
      COALESCE(SUM(it.tip_amount), 0) AS tip_total,
      COALESCE(SUM(i.total), 0) AS revenue,
      CASE WHEN COALESCE(SUM(i.total), 0) > 0
        THEN (SUM(it.tip_amount) / SUM(i.total)) * 100
        ELSE 0 END AS tip_percentage
    FROM invoice_tips it
    LEFT JOIN invoices i ON i.id = it.invoice_id AND i.tenant_id = it.tenant_id
    WHERE it.tenant_id = ? AND ${filter}
    GROUP BY it.created_by
    ORDER BY tip_total DESC
  `, [tenantId, ...params]);

  const distributionRows = await query(conn, `
    SELECT
      DATE(tde.paid_at) AS date,
      COALESCE(e.full_name, tde.username, 'Unknown') AS server,
      COUNT(tde.id) AS entries,
      COALESCE(SUM(tde.amount), 0) AS amount
    FROM tip_distribution_entries tde
    LEFT JOIN employees e ON e.id = tde.employee_id AND e.tenant_id = tde.tenant_id
    WHERE tde.tenant_id = ? AND tde.paid_at IS NOT NULL
    GROUP BY DATE(tde.paid_at), e.id, e.full_name, tde.username
    ORDER BY date DESC, amount DESC
  `, [tenantId]);

  const tipTotal = byDay.reduce((sum, row) => sum + money(row.tip_total), 0);

  return makeReport({
    reportId: "tips-report",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Tips Collected", value: tipTotal, type: "money" },
      { label: "Tip Entries", value: byDay.reduce((sum, row) => sum + money(row.tips), 0), type: "number" },
      { label: "Servers With Tips", value: byServer.length, type: "number" },
      { label: "Best Server", value: byServer.length ? byServer[0].server : "-", type: "text" },
    ],
    tables: [
      {
        title: "Tips by Day",
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "tips", label: "Tips", type: "number" },
          { key: "tip_total", label: "Tip Total", type: "money" },
          { key: "percentage_tips", label: "Percentage Tips", type: "number" },
        ],
        rows: byDay,
      },
      {
        title: "Tips by Server",
        columns: [
          { key: "server", label: "Server" },
          { key: "tips", label: "Tips", type: "number" },
          { key: "tip_total", label: "Tip Total", type: "money" },
          { key: "revenue", label: "Revenue", type: "money" },
          { key: "tip_percentage", label: "Tip %", type: "number" },
        ],
        rows: byServer,
      },
      {
        title: "Tips by Shift",
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "server", label: "Server" },
          { key: "entries", label: "Entries", type: "number" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: distributionRows,
      },
    ],
    charts: [{ type: "bar", title: "Tips by Server", data: byServer }],
  });
};

/** Labour cost and labour cost % of revenue, by day. */
const getLabourCostReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("ae.attendance_date", type, from, to);
  const labour = await query(conn, `
    SELECT
      DATE(ae.attendance_date) AS date,
      COUNT(DISTINCT ae.employee_id) AS employees,
      COALESCE(SUM(ae.worked_minutes), 0) AS worked_minutes,
      COALESCE(SUM(ae.overtime_minutes), 0) AS overtime_minutes,
      COALESCE(SUM((ae.worked_minutes / 60) * e.hourly_rate), 0) AS labour_cost,
      COALESCE(SUM((ae.overtime_minutes / 60) * e.hourly_rate * 1.5), 0) AS overtime_cost
    FROM attendance_entries ae
    INNER JOIN employees e ON e.id = ae.employee_id AND e.tenant_id = ae.tenant_id
    WHERE ae.tenant_id = ? AND ${filter}
    GROUP BY DATE(ae.attendance_date)
    ORDER BY date ASC
  `, [tenantId, ...params]);

  const revenueFilter = getFilterCondition("i.created_at", type, from, to);
  const revenueRows = await query(conn, `
    SELECT
      DATE(i.created_at) AS date,
      COALESCE(SUM(i.total), 0) AS revenue
    FROM invoices i
    WHERE i.tenant_id = ? AND ${revenueFilter.filter}
    GROUP BY DATE(i.created_at)
  `, [tenantId, ...revenueFilter.params]);

  const revenueByDate = new Map(revenueRows.map((row) => [String(row.date), money(row.revenue)]));

  const rows = labour.map((row) => {
    const revenue = revenueByDate.get(String(row.date)) || 0;
    const labourCost = money(row.labour_cost) + money(row.overtime_cost);
    return {
      ...row,
      revenue,
      labour_cost: labourCost,
      labour_cost_percent: revenue > 0 ? Number(((labourCost / revenue) * 100).toFixed(2)) : 0,
    };
  });

  const totalRevenue = rows.reduce((sum, row) => sum + money(row.revenue), 0);
  const totalLabour = rows.reduce((sum, row) => sum + money(row.labour_cost), 0);

  return makeReport({
    reportId: "labour-cost",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Labour Cost", value: totalLabour, type: "money" },
      { label: "Labour Cost %", value: totalRevenue > 0 ? Number(((totalLabour / totalRevenue) * 100).toFixed(2)) : 0, type: "number" },
      { label: "Revenue", value: totalRevenue, type: "money" },
      { label: "Hours Worked", value: Number((rows.reduce((sum, row) => sum + money(row.worked_minutes), 0) / 60).toFixed(2)), type: "number" },
    ],
    tables: [{
      title: "Labour Cost by Day",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "employees", label: "Employees", type: "number" },
        { key: "worked_minutes", label: "Worked (min)", type: "number" },
        { key: "overtime_minutes", label: "Overtime (min)", type: "number" },
        { key: "labour_cost", label: "Labour Cost", type: "money" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "labour_cost_percent", label: "Labour %", type: "number" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Labour Cost by Day", data: rows }],
  });
};

/** Overtime hours and cost. */
const getOvertimeReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("ae.attendance_date", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(ae.attendance_date) AS date,
      e.id AS employee_id,
      COALESCE(e.full_name, e.username, 'Unknown') AS employee,
      COALESCE(e.employee_code, '-') AS employee_code,
      COALESCE(e.designation, '-') AS designation,
      COALESCE(SUM(ae.overtime_minutes), 0) AS overtime_minutes,
      COALESCE(SUM(ae.worked_minutes), 0) AS worked_minutes,
      COALESCE(SUM(ae.late_minutes), 0) AS late_minutes,
      COALESCE(SUM((ae.overtime_minutes / 60) * e.hourly_rate * 1.5), 0) AS overtime_cost
    FROM attendance_entries ae
    INNER JOIN employees e ON e.id = ae.employee_id AND e.tenant_id = ae.tenant_id
    WHERE ae.tenant_id = ? AND ae.overtime_minutes > 0 AND ${filter}
    GROUP BY DATE(ae.attendance_date), e.id, e.full_name, e.username, e.employee_code, e.designation
    ORDER BY date DESC, overtime_minutes DESC
  `, [tenantId, ...params]);

  const totalMinutes = rows.reduce((sum, row) => sum + money(row.overtime_minutes), 0);

  return makeReport({
    reportId: "overtime-report",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Overtime Hours", value: Number((totalMinutes / 60).toFixed(2)), type: "number" },
      { label: "Overtime Cost", value: rows.reduce((sum, row) => sum + money(row.overtime_cost), 0), type: "money" },
      { label: "Employees With Overtime", value: new Set(rows.map((row) => row.employee_id)).size, type: "number" },
      { label: "Late Minutes", value: rows.reduce((sum, row) => sum + money(row.late_minutes), 0), type: "number" },
    ],
    tables: [{
      title: "Overtime",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "employee", label: "Employee" },
        { key: "employee_code", label: "Code" },
        { key: "designation", label: "Designation" },
        { key: "worked_minutes", label: "Worked (min)", type: "number" },
        { key: "overtime_minutes", label: "Overtime (min)", type: "number" },
        { key: "late_minutes", label: "Late (min)", type: "number" },
        { key: "overtime_cost", label: "Overtime Cost", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Overtime Cost", data: rows.slice(0, 20) }],
  });
};

/** Present / absent / late / leave counts. */
const getAttendanceSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("ae.attendance_date", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(ae.attendance_date) AS date,
      e.id AS employee_id,
      COALESCE(e.full_name, e.username, 'Unknown') AS employee,
      COALESCE(e.department_id, NULL) AS department_id,
      SUM(CASE WHEN ae.status = 'present' THEN 1 ELSE 0 END) AS present_days,
      SUM(CASE WHEN ae.status = 'absent' THEN 1 ELSE 0 END) AS absent_days,
      SUM(CASE WHEN ae.status = 'late' THEN 1 ELSE 0 END) AS late_days,
      SUM(CASE WHEN ae.status = 'leave' THEN 1 ELSE 0 END) AS leave_days,
      SUM(CASE WHEN ae.status = 'half_day' THEN 1 ELSE 0 END) AS half_day_days,
      SUM(CASE WHEN ae.status = 'week_off' OR ae.status = 'holiday' THEN 1 ELSE 0 END) AS off_days,
      COALESCE(SUM(ae.worked_minutes), 0) AS worked_minutes,
      COALESCE(SUM(ae.late_minutes), 0) AS late_minutes
    FROM attendance_entries ae
    INNER JOIN employees e ON e.id = ae.employee_id AND e.tenant_id = ae.tenant_id
    WHERE ae.tenant_id = ? AND ${filter}
    GROUP BY DATE(ae.attendance_date), e.id, e.full_name, e.username, e.department_id
    ORDER BY date DESC, employee ASC
  `, [tenantId, ...params]);

  const total = (key) => rows.reduce((sum, row) => sum + money(row[key]), 0);

  return makeReport({
    reportId: "attendance-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Present Days", value: total("present_days"), type: "number" },
      { label: "Absent Days", value: total("absent_days"), type: "number" },
      { label: "Late Days", value: total("late_days"), type: "number" },
      { label: "Leave Days", value: total("leave_days"), type: "number" },
      { label: "Attendance Records", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Attendance Summary",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "employee", label: "Employee" },
        { key: "present_days", label: "Present", type: "number" },
        { key: "absent_days", label: "Absent", type: "number" },
        { key: "late_days", label: "Late", type: "number" },
        { key: "leave_days", label: "Leave", type: "number" },
        { key: "half_day_days", label: "Half Day", type: "number" },
        { key: "off_days", label: "Off", type: "number" },
        { key: "worked_minutes", label: "Worked (min)", type: "number" },
      ],
      rows,
    }],
  });
};

/** Popularity versus profitability matrix. */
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
const getTableTurnoverExtendedReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      COALESCE(st.table_title, 'No table') AS table_title,
      COALESCE(st.floor, '-') AS floor,
      COALESCE(st.seating_capacity, 0) AS seating_capacity,
      COUNT(DISTINCT o.id) AS orders,
      COUNT(DISTINCT DATE(o.date)) AS active_days,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(SUM(CASE WHEN o.status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled_orders,
      COALESCE(SUM(o.id IS NOT NULL AND st.seating_capacity IS NOT NULL THEN st.seating_capacity ELSE 1 END), 0) AS estimated_covers,
      COALESCE(AVG(
        CASE
          WHEN o.completed_at IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, o.date, o.completed_at)
          WHEN o.status = 'completed' THEN TIMESTAMPDIFF(MINUTE, o.date, NOW())
          ELSE NULL
        END
      ), 0) AS average_dwell_minutes
    FROM orders o
    LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
    LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
    WHERE o.tenant_id = ? AND ${filter}
    GROUP BY st.id, st.table_title, st.floor, st.seating_capacity
    ORDER BY orders DESC, revenue DESC
  `, [tenantId, ...params]);

  const enriched = rows.map((row) => {
    const orders = money(row.orders);
    return {
      ...row,
      revenue_per_table: orders > 0 ? Number((money(row.revenue) / orders).toFixed(2)) : 0,
      revenue_per_cover: money(row.estimated_covers) > 0
        ? Number((money(row.revenue) / money(row.estimated_covers)).toFixed(2))
        : 0,
      turnover_rate: money(row.active_days) > 0
        ? Number((orders / money(row.active_days)).toFixed(2))
        : 0,
    };
  });

  return makeReport({
    reportId: "table-turnover-extended",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Tables", value: enriched.length, type: "number" },
      { label: "Orders", value: enriched.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Revenue", value: enriched.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Average Dwell (min)", value: Number((enriched.reduce((sum, row) => sum + money(row.average_dwell_minutes), 0) / (enriched.length || 1)).toFixed(1)), type: "number" },
    ],
    tables: [{
      title: "Extended Table Turnover",
      columns: [
        { key: "table_title", label: "Table" },
        { key: "floor", label: "Floor" },
        { key: "seating_capacity", label: "Seats", type: "number" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "active_days", label: "Active Days", type: "number" },
        { key: "turnover_rate", label: "Turns / Day", type: "number" },
        { key: "estimated_covers", label: "Est. Covers", type: "number" },
        { key: "average_dwell_minutes", label: "Dwell (min)", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "revenue_per_table", label: "Revenue / Order", type: "money" },
        { key: "revenue_per_cover", label: "Revenue / Cover", type: "money" },
      ],
      rows: enriched,
    }],
    charts: [{ type: "bar", title: "Revenue per Table", data: enriched.slice(0, 20) }],
  });
};

/** Sales, covers, tips and average ticket per waiter. */
const getWaiterPerformanceReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("o.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      o.created_by AS username,
      COALESCE(u.name, o.username, 'Unassigned') AS waiter,
      SUM(o.orders) AS orders,
      SUM(o.revenue) AS revenue,
      CASE WHEN SUM(o.orders) > 0 THEN SUM(o.revenue) / SUM(o.orders) ELSE 0 END AS average_ticket,
      SUM(o.tips) AS tips,
      SUM(o.covers) AS covers,
      CASE WHEN SUM(o.orders) > 0 THEN SUM(o.covers) / SUM(o.orders) ELSE 0 END AS average_covers
    FROM (
      SELECT
        o2.created_by AS username,
        COUNT(*) AS orders,
        COALESCE(SUM(i.total), 0) AS revenue,
        COALESCE(SUM(i.tip_total), 0) AS tips,
        COALESCE(SUM((
          SELECT COALESCE(SUM(oi.quantity), 0)
            FROM order_items oi
           WHERE oi.order_id = o2.id AND oi.tenant_id = o2.tenant_id AND oi.status <> 'cancelled'
        )), 0) AS covers
      FROM orders o2
      LEFT JOIN invoices i ON i.id = o2.invoice_id AND i.tenant_id = o2.tenant_id
      WHERE o2.tenant_id = ? AND o2.status <> 'cancelled' AND ${filter}
      GROUP BY o2.created_by
    ) o
    LEFT JOIN users u ON u.username = o.username AND u.tenant_id = ?
    GROUP BY o.username, u.name
    ORDER BY revenue DESC
  `, [tenantId, ...params, tenantId]);

  return makeReport({
    reportId: "waiter-performance",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Waiters", value: rows.length, type: "number" },
      { label: "Orders Served", value: rows.reduce((sum, row) => sum + money(row.orders), 0), type: "number" },
      { label: "Revenue", value: rows.reduce((sum, row) => sum + money(row.revenue), 0), type: "money" },
      { label: "Tips", value: rows.reduce((sum, row) => sum + money(row.tips), 0), type: "money" },
    ],
    tables: [{
      title: "Waiter Performance",
      columns: [
        { key: "waiter", label: "Waiter" },
        { key: "username", label: "Username" },
        { key: "orders", label: "Orders", type: "number" },
        { key: "covers", label: "Covers", type: "number" },
        { key: "average_covers", label: "Avg Covers", type: "number" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "average_ticket", label: "Avg Ticket", type: "money" },
        { key: "tips", label: "Tips", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Revenue by Waiter", data: rows }],
  });
};

/** The busiest hours and days with a recommended headcount. */
const getPeakHoursStaffingReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("i.created_at", type, from, to);
  const hours = await query(conn, `
    SELECT
      LPAD(HOUR(i.created_at), 2, '0') AS hour,
      COUNT(*) AS orders,
      COALESCE(SUM(i.total), 0) AS revenue,
      COALESCE(AVG(i.total), 0) AS average_ticket,
      COUNT(DISTINCT DATE(i.created_at)) AS service_days
    FROM invoices i
    WHERE i.tenant_id = ? AND ${filter}
    GROUP BY LPAD(HOUR(i.created_at), 2, '0')
    ORDER BY hour ASC
  `, [tenantId, ...params]);

  const days = await query(conn, `
    SELECT
      DAYNAME(i.created_at) AS day_name,
      DAYOFWEEK(i.created_at) AS day_number,
      COUNT(*) AS orders,
      COALESCE(SUM(i.total), 0) AS revenue
    FROM invoices i
    WHERE i.tenant_id = ? AND ${filter}
    GROUP BY DAYOFWEEK(i.created_at), DAYNAME(i.created_at)
    ORDER BY revenue DESC
  `, [tenantId, ...params]);

  const serviceDays = Math.max(1, ...hours.map((row) => money(row.service_days)));
  const averageCoversPerOrder = 2.5;
  const coversPerServer = 3;

  const hourRows = hours.map((row) => {
    const ordersPerDay = money(row.orders) / serviceDays;
    return {
      ...row,
      orders_per_day: Number(ordersPerDay.toFixed(2)),
      recommended_headcount: recommendHeadcount({
        orders: ordersPerDay,
        averageCoversPerOrder,
        coversPerServer,
      }),
    };
  });

  const dayRows = days.map((row) => ({
    ...row,
    recommended_headcount: recommendHeadcount({
      orders: money(row.orders) / serviceDays,
      averageCoversPerOrder,
      coversPerServer,
    }),
  }));

  return makeReport({
    reportId: "peak-hours-staffing",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Service Days", value: serviceDays, type: "number" },
      { label: "Busiest Hour", value: hourRows.length ? hourRows.reduce((a, b) => (money(b.revenue) > money(a.revenue) ? b : a)).hour : "-", type: "text" },
      { label: "Peak Headcount", value: hourRows.reduce((max, row) => Math.max(max, money(row.recommended_headcount)), 0), type: "number" },
      { label: "Peak Revenue Hour", value: hourRows.length ? money(hourRows.reduce((a, b) => (money(b.revenue) > money(a.revenue) ? b : a)).revenue) : 0, type: "money" },
    ],
    tables: [
      {
        title: "Hourly Staffing",
        columns: [
          { key: "hour", label: "Hour" },
          { key: "orders", label: "Orders", type: "number" },
          { key: "orders_per_day", label: "Orders / Day", type: "number" },
          { key: "revenue", label: "Revenue", type: "money" },
          { key: "average_ticket", label: "Avg Ticket", type: "money" },
          { key: "recommended_headcount", label: "Recommended Staff", type: "number" },
        ],
        rows: hourRows,
      },
      {
        title: "Staffing by Weekday",
        columns: [
          { key: "day_name", label: "Day" },
          { key: "orders", label: "Orders", type: "number" },
          { key: "revenue", label: "Revenue", type: "money" },
          { key: "recommended_headcount", label: "Recommended Staff", type: "number" },
        ],
        rows: dayRows,
      },
    ],
    charts: [{ type: "bar", title: "Revenue by Hour", data: hourRows }],
  });
};

/** New versus returning customers, repeat rate and lifetime value. */
const getCrmRetentionReport = async (conn, type, from, to, tenantId, currency, store) => {
  const customerFilter = getFilterCondition("c.created_at", type, from, to);
  const newCustomers = await query(conn, `
    SELECT COUNT(*) AS new_customers FROM customers c WHERE c.tenant_id = ? AND ${customerFilter.filter}
  `, [tenantId, ...customerFilter.params]);

  const totals = await query(conn, `
    SELECT
      COUNT(*) AS total_customers,
      COALESCE(SUM(c.total_spend), 0) AS lifetime_spend,
      COALESCE(SUM(c.total_visits), 0) AS total_visits,
      SUM(CASE WHEN c.is_member = 1 THEN 1 ELSE 0 END) AS members
    FROM customers c
    WHERE c.tenant_id = ?
  `, [tenantId]);

  const orderFilter = getFilterCondition("o.date", type, from, to);
  const repeatRows = await query(conn, `
    SELECT COUNT(*) AS repeat_customers
      FROM (
        SELECT o.customer_id
          FROM orders o
         WHERE o.tenant_id = ? AND o.customer_type = 'CUSTOMER' AND ${orderFilter.filter}
         GROUP BY o.customer_id
        HAVING COUNT(*) > 1
      ) repeated
  `, [tenantId, ...orderFilter.params]);

  const orderingRows = await query(conn, `
    SELECT COUNT(DISTINCT o.customer_id) AS ordering_customers
      FROM orders o
     WHERE o.tenant_id = ? AND o.customer_type = 'CUSTOMER' AND ${orderFilter.filter}
  `, [tenantId, ...orderFilter.params]);

  const revenueRows = await query(conn, `
    SELECT COALESCE(SUM(i.total), 0) AS revenue
      FROM invoices i
     WHERE i.tenant_id = ? AND ${getFilterCondition("i.created_at", type, from, to).filter}
  `, [tenantId, ...getFilterCondition("i.created_at", type, from, to).params]);

  const metrics = computeRetentionMetrics({
    totalCustomers: money(totals[0]?.total_customers),
    newCustomers: money(newCustomers[0]?.new_customers),
    orderingCustomers: money(orderingRows[0]?.ordering_customers),
    repeatCustomers: money(repeatRows[0]?.repeat_customers),
    revenue: money(revenueRows[0]?.revenue),
  });

  const topCustomers = await query(conn, `
    SELECT
      c.phone,
      COALESCE(c.name, 'Guest') AS customer,
      COALESCE(c.total_visits, 0) AS visits,
      COALESCE(c.total_spend, 0) AS spend,
      c.last_visit_at
    FROM customers c
    WHERE c.tenant_id = ?
    ORDER BY spend DESC, visits DESC
    LIMIT 25
  `, [tenantId]);

  return makeReport({
    reportId: "crm-retention",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Total Customers", value: metrics.totalCustomers, type: "number" },
      { label: "New Customers", value: metrics.newCustomers, type: "number" },
      { label: "Returning Customers", value: metrics.returningCustomers, type: "number" },
      { label: "Repeat Rate %", value: metrics.repeatRate, type: "number" },
      { label: "Average Lifetime Value", value: metrics.averageLifetimeValue, type: "money" },
    ],
    tables: [
      {
        title: "Retention Summary",
        columns: [
          { key: "metric", label: "Metric" },
          { key: "value", label: "Value", type: "number" },
        ],
        rows: [
          { metric: "Total customers", value: metrics.totalCustomers },
          { metric: "New customers", value: metrics.newCustomers },
          { metric: "Returning customers", value: metrics.returningCustomers },
          { metric: "Ordering customers", value: metrics.orderingCustomers },
          { metric: "Repeat customers", value: metrics.repeatCustomers },
          { metric: "Repeat rate %", value: metrics.repeatRate },
          { metric: "Average lifetime value", value: metrics.averageLifetimeValue },
          { metric: "Members", value: money(totals[0]?.members) },
        ],
      },
      {
        title: "Top Customers by Lifetime Value",
        columns: [
          { key: "customer", label: "Customer" },
          { key: "phone", label: "Phone" },
          { key: "visits", label: "Visits", type: "number" },
          { key: "spend", label: "Lifetime Spend", type: "money" },
          { key: "last_visit_at", label: "Last Visit", type: "datetime" },
        ],
        rows: topCustomers,
      },
    ],
  });
};

/** The outstanding gift-card balance. */
const getGiftCardLiabilityReport = async (conn, type, from, to, tenantId, currency, store) => {
  const rows = await query(conn, `
    SELECT
      gc.status,
      COUNT(*) AS cards,
      COALESCE(SUM(gc.initial_balance), 0) AS issued_value,
      COALESCE(SUM(gc.balance), 0) AS outstanding_balance,
      SUM(CASE WHEN gc.expires_at IS NOT NULL AND gc.expires_at <= NOW() THEN 1 ELSE 0 END) AS expired_cards,
      SUM(CASE WHEN gc.expires_at IS NOT NULL AND gc.expires_at > NOW() AND gc.expires_at <= DATE_ADD(NOW(), INTERVAL 30 DAY) THEN 1 ELSE 0 END) AS expiring_soon
    FROM gift_cards gc
    WHERE gc.tenant_id = ?
    GROUP BY gc.status
    ORDER BY outstanding_balance DESC
  `, [tenantId]);

  const expiring = await query(conn, `
    SELECT
      gc.id,
      gc.card_number,
      gc.customer_name,
      gc.customer_phone,
      gc.balance,
      gc.expires_at
    FROM gift_cards gc
    WHERE gc.tenant_id = ?
      AND gc.balance > 0
      AND gc.expires_at IS NOT NULL
      AND gc.expires_at <= DATE_ADD(NOW(), INTERVAL 60 DAY)
    ORDER BY gc.expires_at ASC
    LIMIT 100
  `, [tenantId]);

  const outstanding = rows.reduce((sum, row) => sum + money(row.outstanding_balance), 0);
  const issued = rows.reduce((sum, row) => sum + money(row.issued_value), 0);

  return makeReport({
    reportId: "gift-card-liability",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Outstanding Liability", value: outstanding, type: "money" },
      { label: "Issued Value", value: issued, type: "money" },
      { label: "Active Cards", value: rows.filter((row) => row.status === "active").length, type: "number" },
      { label: "Redeemed Value", value: issued - outstanding, type: "money" },
    ],
    tables: [
      {
        title: "Liability by Status",
        columns: [
          { key: "status", label: "Status" },
          { key: "cards", label: "Cards", type: "number" },
          { key: "issued_value", label: "Issued", type: "money" },
          { key: "outstanding_balance", label: "Outstanding", type: "money" },
          { key: "expired_cards", label: "Expired", type: "number" },
          { key: "expiring_soon", label: "Expiring < 30d", type: "number" },
        ],
        rows,
      },
      {
        title: "Expiring Gift Cards",
        columns: [
          { key: "card_number", label: "Card" },
          { key: "customer_name", label: "Customer" },
          { key: "customer_phone", label: "Phone" },
          { key: "balance", label: "Balance", type: "money" },
          { key: "expires_at", label: "Expires", type: "datetime" },
        ],
        rows: expiring,
      },
    ],
    charts: [{ type: "pie", title: "Liability by Status", data: rows }],
  });
};

/** The day-close Z report of every business day. */
const getDailyCloseSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("bd.business_date", type, from, to);
  const rows = await query(conn, `
    SELECT
      bd.id,
      bd.business_date,
      bd.opened_at,
      bd.closed_at,
      bd.status,
      bd.opened_by,
      bd.closed_by,
      COALESCE(inv.invoices, 0) AS invoices,
      COALESCE(inv.gross_sales, 0) AS gross_sales,
      COALESCE(inv.discount_total, 0) AS discount_total,
      COALESCE(inv.net_sales, 0) AS net_sales,
      COALESCE(inv.tax_total, 0) AS tax_total,
      COALESCE(inv.service_charge_total, 0) AS service_charge_total,
      COALESCE(inv.total_sales, 0) AS total_sales,
      COALESCE(pay.payments, 0) AS payments,
      COALESCE(pay.paid_amount, 0) AS paid_amount,
      COALESCE(pay.tip_amount, 0) AS tip_amount
    FROM business_days bd
    LEFT JOIN (
      SELECT
        COALESCE(i.business_date, DATE(i.created_at)) AS business_date,
        COUNT(*) AS invoices,
        COALESCE(SUM(i.sub_total + COALESCE(i.discount_total, 0)), 0) AS gross_sales,
        COALESCE(SUM(i.discount_total), 0) AS discount_total,
        COALESCE(SUM(i.sub_total), 0) AS net_sales,
        COALESCE(SUM(i.tax_total), 0) AS tax_total,
        COALESCE(SUM(i.service_charge_total), 0) AS service_charge_total,
        COALESCE(SUM(i.total), 0) AS total_sales
      FROM invoices i
      WHERE i.tenant_id = ?
      GROUP BY COALESCE(i.business_date, DATE(i.created_at))
    ) inv ON inv.business_date = bd.business_date
    LEFT JOIN (
      SELECT
        COALESCE(i.business_date, DATE(i.created_at)) AS business_date,
        COUNT(p.id) AS payments,
        COALESCE(SUM(p.amount), 0) AS paid_amount,
        COALESCE(SUM(p.tip_amount), 0) AS tip_amount
      FROM payments p
      LEFT JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = p.tenant_id
      WHERE p.tenant_id = ?
      GROUP BY COALESCE(i.business_date, DATE(i.created_at))
    ) pay ON pay.business_date = bd.business_date
    WHERE bd.tenant_id = ? AND ${filter}
    ORDER BY bd.business_date DESC
  `, [tenantId, tenantId, tenantId, ...params]);

  const enriched = rows.map((row) => ({
    ...row,
    variance: money(row.total_sales) - money(row.paid_amount),
  }));

  return makeReport({
    reportId: "daily-close-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Business Days", value: enriched.length, type: "number" },
      { label: "Open Days", value: enriched.filter((row) => row.status === "open").length, type: "number" },
      { label: "Gross Sales", value: enriched.reduce((sum, row) => sum + money(row.gross_sales), 0), type: "money" },
      { label: "Net Sales", value: enriched.reduce((sum, row) => sum + money(row.net_sales), 0), type: "money" },
      { label: "Total Variance", value: enriched.reduce((sum, row) => sum + money(row.variance), 0), type: "money" },
    ],
    tables: [{
      title: "Z Report",
      columns: [
        { key: "business_date", label: "Business Date", type: "date" },
        { key: "status", label: "Status" },
        { key: "opened_at", label: "Opened At", type: "datetime" },
        { key: "closed_at", label: "Closed At", type: "datetime" },
        { key: "opened_by", label: "Opened By" },
        { key: "closed_by", label: "Closed By" },
        { key: "invoices", label: "Invoices", type: "number" },
        { key: "gross_sales", label: "Gross Sales", type: "money" },
        { key: "discount_total", label: "Discounts", type: "money" },
        { key: "net_sales", label: "Net Sales", type: "money" },
        { key: "tax_total", label: "Tax", type: "money" },
        { key: "service_charge_total", label: "Service Charge", type: "money" },
        { key: "total_sales", label: "Total Sales", type: "money" },
        { key: "paid_amount", label: "Paid", type: "money" },
        { key: "variance", label: "Variance", type: "money" },
      ],
      rows: enriched,
    }],
    charts: [{ type: "bar", title: "Net Sales by Business Day", data: enriched }],
  });
};

/** Tax collected by rate, the CGST / SGST / IGST split and the HSN summary. */
const getGstSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("oi.date", type, from, to);
  const byRate = await query(conn, `
    SELECT
      COALESCE(oi.tax_rate, 0) AS tax_rate,
      COALESCE(oi.tax_type, 'exclusive') AS tax_type,
      COUNT(*) AS line_count,
      COALESCE(SUM(oi.quantity), 0) AS quantity,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS taxable_value,
      COALESCE(SUM(oi.tax_amount), 0) AS tax_amount
    FROM order_items oi
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY oi.tax_rate, oi.tax_type
    ORDER BY oi.tax_rate DESC
  `, [tenantId, ...params]);

  const { splitTaxHalfUp } = require("./gst.service");

  const splitRows = byRate.map((row) => {
    const taxMinor = Math.round(money(row.tax_amount) * 100);
    const rate = Number(row.tax_rate) || 0;
    const split = splitTaxHalfUp(taxMinor, {
      cgst_rate: rate / 2,
      sgst_rate: rate / 2,
      igst_rate: 0,
      cess_rate: 0,
    });
    return {
      ...row,
      cgst: Number((split.cgst_minor / 100).toFixed(2)),
      sgst: Number((split.sgst_minor / 100).toFixed(2)),
      igst: Number((split.igst_minor / 100).toFixed(2)),
    };
  });

  const hsn = await query(conn, `
    SELECT
      COALESCE(mi.hsn_code, 'Unmapped') AS hsn_code,
      COALESCE(h.description, '-') AS description,
      COALESCE(h.gst_rate, 0) AS gst_rate,
      COUNT(DISTINCT mi.id) AS items,
      COALESCE(SUM(oi.quantity), 0) AS quantity,
      COALESCE(SUM(oi.price * oi.quantity), 0) AS taxable_value,
      COALESCE(SUM(oi.tax_amount), 0) AS tax_amount
    FROM order_items oi
    LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
    LEFT JOIN hsn_codes h ON h.hsn_code = mi.hsn_code AND h.tenant_id = oi.tenant_id
    WHERE oi.tenant_id = ? AND oi.status <> 'cancelled' AND ${filter}
    GROUP BY mi.hsn_code, h.description, h.gst_rate
    ORDER BY taxable_value DESC
  `, [tenantId, ...params]);

  const taxTotal = byRate.reduce((sum, row) => sum + money(row.tax_amount), 0);

  return makeReport({
    reportId: "gst-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Tax Collected", value: taxTotal, type: "money" },
      { label: "Taxable Value", value: byRate.reduce((sum, row) => sum + money(row.taxable_value), 0), type: "money" },
      { label: "CGST", value: splitRows.reduce((sum, row) => sum + money(row.cgst), 0), type: "money" },
      { label: "SGST", value: splitRows.reduce((sum, row) => sum + money(row.sgst), 0), type: "money" },
      { label: "IGST", value: splitRows.reduce((sum, row) => sum + money(row.igst), 0), type: "money" },
    ],
    tables: [
      {
        title: "Tax by Rate",
        columns: [
          { key: "tax_rate", label: "Rate %", type: "number" },
          { key: "tax_type", label: "Type" },
          { key: "line_count", label: "Lines", type: "number" },
          { key: "quantity", label: "Qty", type: "number" },
          { key: "taxable_value", label: "Taxable Value", type: "money" },
          { key: "tax_amount", label: "Tax", type: "money" },
          { key: "cgst", label: "CGST", type: "money" },
          { key: "sgst", label: "SGST", type: "money" },
          { key: "igst", label: "IGST", type: "money" },
        ],
        rows: splitRows,
      },
      {
        title: "HSN Summary",
        columns: [
          { key: "hsn_code", label: "HSN" },
          { key: "description", label: "Description" },
          { key: "gst_rate", label: "GST Rate", type: "number" },
          { key: "items", label: "Items", type: "number" },
          { key: "quantity", label: "Qty", type: "number" },
          { key: "taxable_value", label: "Taxable Value", type: "money" },
          { key: "tax_amount", label: "Tax", type: "money" },
        ],
        rows: hsn,
      },
    ],
    charts: [{ type: "bar", title: "Tax by Rate", data: splitRows }],
  });
};

/* -------------------------------------------------------------------------- */
/* B1 â€” Accounting & finance report builders                                    */
/*                                                                             */
/* Every statement is derived from the general ledger, so the reports can never */
/* disagree with the books.                                                    */
/* -------------------------------------------------------------------------- */

const accountingLedger = require("./general_ledger.service");
const accountingAuditService = require("./accounting_audit.service");
const budgetService = require("./budget.service");
const forecast = require("./forecast.service");
const moneyLib = require("../utils/money");

/**
 * The date range of an accounting report.
 * @param {string} type
 * @param {string} from
 * @param {string} to
 */
const getAccountingRange = (type, from, to) => {
  if (type === "custom" && from && to) {
    return { from: String(from).slice(0, 10), to: String(to).slice(0, 10) };
  }
  const now = new Date();
  if (type === "today") {
    const day = now.toISOString().slice(0, 10);
    return { from: day, to: day };
  }
  if (type === "last_month") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
};

/**
 * The period right before the range, of the same length.
 * @param {{from:string, to:string}} range
 */
const getPreviousRange = (range) => {
  const from = new Date(`${range.from}T00:00:00Z`);
  const to = new Date(`${range.to}T00:00:00Z`);
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const previousTo = new Date(from.getTime());
  previousTo.setUTCDate(previousTo.getUTCDate() - 1);
  const previousFrom = new Date(previousTo.getTime());
  previousFrom.setUTCDate(previousFrom.getUTCDate() - (days - 1));
  return {
    from: previousFrom.toISOString().slice(0, 10),
    to: previousTo.toISOString().slice(0, 10),
  };
};

/**
 * The executor the accounting services expect.
 * @param {object} conn
 */
const accountingExecutor = (conn) => ({
  query: (sql, params) => query(conn, sql, params),
});

/** Trial balance â€” the ledger must sum to zero. */
const getTrialBalanceReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const trial = await accountingLedger.getTrialBalance(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  return makeReport({
    reportId: "trial-balance",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Debit", value: trial.total_debit, type: "money" },
      { label: "Total Credit", value: trial.total_credit, type: "money" },
      { label: "Difference", value: trial.difference, type: "money" },
    ],
    tables: [
      {
        title: "Trial Balance",
        columns: [
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "root_type", label: "Group" },
          { key: "debit", label: "Debit", type: "money" },
          { key: "credit", label: "Credit", type: "money" },
          { key: "balance", label: "Balance", type: "money" },
        ],
        rows: trial.accounts,
      },
    ],
    charts: [{ type: "bar", title: "Trial Balance", data: trial.accounts }],
  });
};

/** Profit & loss with the comparison period and the revenue reconciliation. */
const getProfitLossReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const previous = getPreviousRange(range);
  const executor = accountingExecutor(conn);

  const profit = await accountingLedger.getProfitAndLoss(executor, tenantId, {
    from: range.from,
    to: range.to,
    compareFrom: previous.from,
    compareTo: previous.to,
  });
  const reconciliation = await accountingLedger.getRevenueReconciliation(executor, tenantId, range);

  const comparison = [
    {
      metric: "Income",
      current: profit.totals.income,
      previous: profit.totals.previous_income,
    },
    {
      metric: "Expenses",
      current: profit.totals.expense,
      previous: profit.totals.previous_expense,
    },
    {
      metric: "Net Profit",
      current: profit.totals.net_profit,
      previous: profit.totals.previous_net_profit,
    },
  ];

  return makeReport({
    reportId: "profit-loss",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Income", value: profit.totals.income, type: "money" },
      { label: "Expenses", value: profit.totals.expense, type: "money" },
      { label: "Net Profit", value: profit.totals.net_profit, type: "money" },
      { label: "Previous Net Profit", value: profit.totals.previous_net_profit, type: "money" },
    ],
    tables: [
      {
        title: "Income",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: profit.income,
      },
      {
        title: "Expenses",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: profit.expense,
      },
      {
        title: "Period Comparison",
        columns: [
          { key: "metric", label: "Metric" },
          { key: "current", label: "Current", type: "money" },
          { key: "previous", label: "Previous", type: "money" },
        ],
        rows: comparison,
      },
      {
        title: "Revenue Reconciliation",
        columns: [
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "revenue", label: "Ledger Revenue", type: "money" },
        ],
        rows: reconciliation.accounts,
      },
    ],
    charts: [{ type: "bar", title: "Income vs Expenses", data: profit.income }],
  });
};

/** Balance sheet. */
const getBalanceSheetReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const sheet = await accountingLedger.getBalanceSheet(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  return makeReport({
    reportId: "balance-sheet",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Assets", value: sheet.totals.assets, type: "money" },
      { label: "Liabilities", value: sheet.totals.liabilities, type: "money" },
      { label: "Total Equity", value: sheet.totals.total_equity, type: "money" },
      { label: "Difference", value: sheet.totals.difference, type: "money" },
    ],
    tables: [
      {
        title: "Assets",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: sheet.assets,
      },
      {
        title: "Liabilities",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: sheet.liabilities,
      },
      {
        title: "Equity",
        columns: [
          { key: "code", label: "Code" },
          { key: "name", label: "Account" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: sheet.equity,
      },
    ],
    charts: [{ type: "bar", title: "Assets", data: sheet.assets }],
  });
};

/** Cash flow statement (indirect method). */
const getCashFlowReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const flow = await accountingLedger.getCashFlow(accountingExecutor(conn), tenantId, range);

  const rows = [
    { item: "Net Profit", amount: flow.net_income },
    { item: "Depreciation", amount: flow.depreciation },
    { item: "Working Capital Changes", amount: flow.working_capital },
    { item: "Cash from Operating Activities", amount: flow.operating },
    { item: "Cash from Investing Activities", amount: flow.investing },
    { item: "Cash from Financing Activities", amount: flow.financing },
    { item: "Net Change in Cash", amount: flow.net_change },
  ];

  return makeReport({
    reportId: "cash-flow",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Operating", value: flow.operating, type: "money" },
      { label: "Investing", value: flow.investing, type: "money" },
      { label: "Financing", value: flow.financing, type: "money" },
      { label: "Net Change", value: flow.net_change, type: "money" },
    ],
    tables: [
      {
        title: "Cash Flow Statement",
        columns: [
          { key: "item", label: "Item" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows,
      },
    ],
    charts: [{ type: "bar", title: "Cash Flow", data: rows }],
  });
};

/** Day book â€” every posting of the period, grouped by day. */
const getDayBookReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const days = await accountingLedger.getDayBook(accountingExecutor(conn), tenantId, range);

  return makeReport({
    reportId: "day-book",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      {
        label: "Total Debit",
        value: days.reduce((sum, day) => sum + Number(day.debit || 0), 0),
        type: "money",
      },
      {
        label: "Total Credit",
        value: days.reduce((sum, day) => sum + Number(day.credit || 0), 0),
        type: "money",
      },
      { label: "Days", value: days.length, type: "number" },
    ],
    tables: [
      {
        title: "Day Book",
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "debit", label: "Debit", type: "money" },
          { key: "credit", label: "Credit", type: "money" },
          { key: "difference", label: "Difference", type: "money" },
        ],
        rows: days,
      },
    ],
    charts: [{ type: "line", title: "Daily Movement", data: days }],
  });
};

/** General ledger â€” every posting with the running balance of its account. */
const getGeneralLedgerReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const executor = accountingExecutor(conn);
  const rows = await accountingLedger.selectLedgerRows(executor, tenantId, range);

  const running = new Map();
  const enriched = rows.map((row) => {
    const previous = running.get(row.account_id) || 0;
    const next = previous + row.debit_minor - row.credit_minor;
    running.set(row.account_id, next);
    return {
      entry_date: row.entry_date,
      account_code: row.account_code,
      account_name: row.account_name,
      description: row.description,
      reference: row.reference,
      debit: moneyLib.toMajor(row.debit_minor),
      credit: moneyLib.toMajor(row.credit_minor),
      running_balance: moneyLib.toMajor(next),
    };
  });

  return makeReport({
    reportId: "general-ledger",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Postings", value: enriched.length, type: "number" },
      {
        label: "Total Debit",
        value: enriched.reduce((sum, row) => sum + Number(row.debit || 0), 0),
        type: "money",
      },
      {
        label: "Total Credit",
        value: enriched.reduce((sum, row) => sum + Number(row.credit || 0), 0),
        type: "money",
      },
    ],
    tables: [
      {
        title: "General Ledger",
        columns: [
          { key: "entry_date", label: "Date", type: "date" },
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "description", label: "Description" },
          { key: "debit", label: "Debit", type: "money" },
          { key: "credit", label: "Credit", type: "money" },
          { key: "running_balance", label: "Balance", type: "money" },
        ],
        rows: enriched,
      },
    ],
    charts: [{ type: "line", title: "Ledger Movement", data: enriched }],
  });
};

/** Accounts receivable ageing. */
const getAgedReceivablesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const ageing = await accountingLedger.getAgedReceivables(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  const buckets = accountingLedger.AGEING_BUCKETS.map((bucket) => ({
    bucket,
    amount: Number(ageing.buckets[bucket] || 0),
  }));

  return makeReport({
    reportId: "aged-receivables",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Receivable", value: ageing.total, type: "money" },
      ...buckets.map((row) => ({ label: `Bucket ${row.bucket}`, value: row.amount, type: "money" })),
    ],
    tables: [
      {
        title: "Receivable Ageing",
        columns: [
          { key: "reference_no", label: "Invoice" },
          { key: "party_name", label: "Customer" },
          { key: "due_date", label: "Due Date", type: "date" },
          { key: "overdue_days", label: "Days Overdue", type: "number" },
          { key: "bucket", label: "Bucket" },
          { key: "outstanding", label: "Outstanding", type: "money" },
        ],
        rows: ageing.rows,
      },
      {
        title: "Ageing Buckets",
        columns: [
          { key: "bucket", label: "Bucket" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: buckets,
      },
    ],
    charts: [{ type: "bar", title: "Receivable Ageing", data: buckets }],
  });
};

/** Accounts payable ageing. */
const getAgedPayablesReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const ageing = await accountingLedger.getAgedPayables(accountingExecutor(conn), tenantId, {
    asOf: range.to,
  });

  const buckets = accountingLedger.AGEING_BUCKETS.map((bucket) => ({
    bucket,
    amount: Number(ageing.buckets[bucket] || 0),
  }));

  return makeReport({
    reportId: "aged-payables",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Payable", value: ageing.total, type: "money" },
      ...buckets.map((row) => ({ label: `Bucket ${row.bucket}`, value: row.amount, type: "money" })),
    ],
    tables: [
      {
        title: "Payable Ageing",
        columns: [
          { key: "reference_no", label: "Bill" },
          { key: "party_name", label: "Supplier" },
          { key: "due_date", label: "Due Date", type: "date" },
          { key: "overdue_days", label: "Days Overdue", type: "number" },
          { key: "bucket", label: "Bucket" },
          { key: "outstanding", label: "Outstanding", type: "money" },
        ],
        rows: ageing.rows,
      },
      {
        title: "Ageing Buckets",
        columns: [
          { key: "bucket", label: "Bucket" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: buckets,
      },
    ],
    charts: [{ type: "bar", title: "Payable Ageing", data: buckets }],
  });
};

/** Expense report. */
const getExpenseReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const expenses = await accountingLedger.getExpenseReport(accountingExecutor(conn), tenantId, range);

  return makeReport({
    reportId: "expense-report",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Total Expenses", value: expenses.total, type: "money" },
      { label: "Entries", value: expenses.count, type: "number" },
      { label: "Categories", value: expenses.by_category.length, type: "number" },
    ],
    tables: [
      {
        title: "Expenses",
        columns: [
          { key: "expense_date", label: "Date", type: "date" },
          { key: "category", label: "Category" },
          { key: "description", label: "Description" },
          { key: "vendor", label: "Vendor" },
          { key: "payment_method", label: "Payment" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: expenses.rows,
      },
      {
        title: "Expenses by Category",
        columns: [
          { key: "category", label: "Category" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: expenses.by_category,
      },
    ],
    charts: [{ type: "bar", title: "Expenses by Category", data: expenses.by_category }],
  });
};

/** Accounting audit â€” the integrity checks of the books. */
const getAccountingAuditReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const executor = accountingExecutor(conn);
  const audit = await accountingAuditService.runAudit(executor, tenantId, { from: range.from, to: range.to });

  return makeReport({
    reportId: "accounting-audit",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Findings", value: audit.summary.total, type: "number" },
      { label: "Errors", value: audit.summary.by_severity.error || 0, type: "number" },
      { label: "Warnings", value: audit.summary.by_severity.warning || 0, type: "number" },
      { label: "Integrity", value: audit.summary.passed ? "Passed" : "Failed" },
    ],
    tables: [
      {
        title: "Audit Findings",
        columns: [
          { key: "check_type", label: "Check" },
          { key: "severity", label: "Severity" },
          { key: "entity_type", label: "Entity" },
          { key: "entity_id", label: "Id" },
          { key: "message", label: "Finding" },
        ],
        rows: audit.findings,
      },
    ],
    charts: [],
  });
};

/** Cash settlement audit â€” every cash session with its variance. */
const getCashSettlementAuditReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const settlement = await accountingAuditService.getCashSettlementAudit(
    accountingExecutor(conn),
    tenantId,
    range
  );

  return makeReport({
    reportId: "cash-settlement-audit",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Cash Sessions", value: settlement.sessions, type: "number" },
      { label: "Total Variance", value: settlement.total_variance, type: "money" },
    ],
    tables: [
      {
        title: "Cash Sessions",
        columns: [
          { key: "opened_at", label: "Opened", type: "datetime" },
          { key: "username", label: "Cashier" },
          { key: "outlet_name", label: "Outlet" },
          { key: "expected_amount", label: "Expected", type: "money" },
          { key: "actual_amount", label: "Actual", type: "money" },
          { key: "variance_amount", label: "Variance", type: "money" },
          { key: "approver", label: "Approver" },
        ],
        rows: settlement.rows,
      },
    ],
    charts: [{ type: "bar", title: "Cash Variance", data: settlement.rows }],
  });
};

/** Budget versus actual. */
const getBudgetVsActualReport = async (conn, type, from, to, tenantId, currency, store) => {
  const range = getAccountingRange(type, from, to);
  const comparison = await budgetService.getBudgetVsActual(
    accountingExecutor(conn),
    tenantId,
    range
  );

  return makeReport({
    reportId: "budget-vs-actual",
    currency,
    store,
    type,
    from: range.from,
    to: range.to,
    summary: [
      { label: "Planned", value: comparison.total_planned, type: "money" },
      { label: "Actual", value: comparison.total_actual, type: "money" },
      {
        label: "Variance",
        value: Number(comparison.total_planned || 0) - Number(comparison.total_actual || 0),
        type: "money",
      },
    ],
    tables: [
      {
        title: "Budget vs Actual",
        columns: [
          { key: "budget_name", label: "Budget" },
          { key: "account_code", label: "Code" },
          { key: "account_name", label: "Account" },
          { key: "control_action", label: "Control" },
          { key: "planned", label: "Planned", type: "money" },
          { key: "actual", label: "Actual", type: "money" },
          { key: "variance", label: "Variance", type: "money" },
          { key: "usage_percent", label: "Usage %", type: "number" },
        ],
        rows: comparison.rows,
      },
    ],
    charts: [{ type: "bar", title: "Budget vs Actual", data: comparison.rows }],
  });
};

/**
 * Kitchen reconciliation variance (pure): theoretical consumption (recipes x
 * items sold) vs actual usage (stock movements) per item, with a variance
 * percent and cost.
 *
 * @param {Array<{inventory_item_id:number, item:string, unit:string, theoretical_quantity:number}>} theoretical
 * @param {Array<{inventory_item_id:number, actual_quantity:number, unit_cost:number}>} actual
 * @returns {{rows:Array, summary:object}}
 */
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
const getDeliveryDensityReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("do.created_at", type, from, to);

  const zones = await query(conn, `
    SELECT
      COALESCE(dz.name, 'Unzoned') AS zone,
      DATE(do.created_at) AS date,
      COUNT(*) AS orders,
      COUNT(do.courier_id) AS courier_assigned,
      COALESCE(AVG(CASE WHEN do.delivered_at IS NOT NULL
        THEN TIMESTAMPDIFF(MINUTE, do.created_at, do.delivered_at) END), 0) AS avg_delivery_minutes,
      COALESCE(SUM(CASE WHEN do.status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_orders,
      COALESCE(SUM(CASE WHEN do.status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled_orders,
      COALESCE(SUM(oi.revenue), 0) AS revenue
    FROM delivery_orders do
    LEFT JOIN delivery_zones dz ON dz.id = do.delivery_zone_id AND dz.tenant_id = do.tenant_id
    LEFT JOIN (
      SELECT order_id, tenant_id, SUM(price * quantity) AS revenue
      FROM order_items
      WHERE tenant_id = ? AND status <> 'cancelled'
      GROUP BY order_id, tenant_id
    ) oi ON oi.order_id = do.order_id AND oi.tenant_id = do.tenant_id
    WHERE do.tenant_id = ? AND ${filter}
    GROUP BY dz.name, DATE(do.created_at)
    ORDER BY date DESC, orders DESC
  `, [tenantId, tenantId, ...params]);

  const couriers = await query(conn, `
    SELECT
      COALESCE(c.name, 'Unassigned') AS courier,
      COUNT(*) AS jobs,
      COALESCE(SUM(CASE WHEN do.status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
      COALESCE(SUM(CASE WHEN do.status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
      COALESCE(AVG(CASE WHEN do.delivered_at IS NOT NULL AND do.courier_id IS NOT NULL
        THEN TIMESTAMPDIFF(MINUTE, do.created_at, do.delivered_at) END), 0) AS avg_delivery_minutes
    FROM delivery_orders do
    LEFT JOIN couriers c ON c.id = do.courier_id AND c.tenant_id = do.tenant_id
    WHERE do.tenant_id = ? AND ${filter}
    GROUP BY c.name
    ORDER BY jobs DESC
  `, [tenantId, ...params]);

  const totals = zones.reduce(
    (acc, row) => ({
      orders: acc.orders + Number(row.orders || 0),
      revenue: acc.revenue + Number(row.revenue || 0),
      failed: acc.failed + Number(row.failed_orders || 0) + Number(row.cancelled_orders || 0),
    }),
    { orders: 0, revenue: 0, failed: 0 }
  );
  const delivered = couriers.reduce((sum, row) => sum + Number(row.delivered || 0), 0);
  const avgMinutes = delivered
    ? couriers.reduce((sum, row) => sum + Number(row.avg_delivery_minutes || 0) * Number(row.delivered || 0), 0) / delivered
    : 0;

  const zoneTotals = Object.values(
    zones.reduce((acc, row) => {
      const key = row.zone;
      acc[key] = acc[key] || { zone: row.zone, orders: 0, revenue: 0, weighted_minutes: 0 };
      acc[key].orders += Number(row.orders || 0);
      acc[key].revenue += Number(row.revenue || 0);
      acc[key].weighted_minutes += Number(row.avg_delivery_minutes || 0) * Number(row.orders || 0);
      return acc;
    }, {})
  ).map((row) => ({
    zone: row.zone,
    orders: row.orders,
    revenue: row.revenue,
    avg_delivery_minutes: Math.round((row.weighted_minutes / Math.max(1, row.orders)) * 10) / 10,
  }));

  return makeReport({
    reportId: "delivery-density",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Delivery Orders", value: totals.orders, type: "number" },
      { label: "Revenue", value: totals.revenue, type: "money" },
      { label: "Avg Delivery (min)", value: Math.round(avgMinutes * 10) / 10, type: "number" },
      { label: "Failed / Cancelled", value: totals.failed, type: "number" },
    ],
    tables: [
      {
        title: "Orders per Zone per Period",
        columns: [
          { key: "zone", label: "Zone" },
          { key: "date", label: "Date", type: "date" },
          { key: "orders", label: "Orders", type: "number" },
          { key: "revenue", label: "Revenue", type: "money" },
          { key: "avg_delivery_minutes", label: "Avg Delivery (min)", type: "number" },
          { key: "courier_assigned", label: "With Courier", type: "number" },
          { key: "failed_orders", label: "Failed", type: "number" },
          { key: "cancelled_orders", label: "Cancelled", type: "number" },
        ],
        rows: zones,
      },
      {
        title: "Zone Totals",
        columns: [
          { key: "zone", label: "Zone" },
          { key: "orders", label: "Orders", type: "number" },
          { key: "revenue", label: "Revenue", type: "money" },
          { key: "avg_delivery_minutes", label: "Avg Delivery (min)", type: "number" },
        ],
        rows: zoneTotals,
      },
      {
        title: "Courier Performance",
        columns: [
          { key: "courier", label: "Courier" },
          { key: "jobs", label: "Jobs", type: "number" },
          { key: "delivered", label: "Delivered", type: "number" },
          { key: "failed", label: "Failed", type: "number" },
          { key: "avg_delivery_minutes", label: "Avg Delivery (min)", type: "number" },
        ],
        rows: couriers,
      },
    ],
    charts: [{ type: "bar", title: "Revenue per Zone", data: zoneTotals }],
  });
};

// --- 17.5 — demand forecasting -----------------------------------------------

const FORECAST_HISTORY_DAYS = 56;
const FORECAST_HORIZON_DAYS = 14;
const FORECAST_LEAD_TIME_DAYS = 7;
const FORECAST_INVENTORY_ROWS = 30;
const FORECAST_SALES_PER_STAFF_HOUR = 1000;

const shiftIsoDay = (isoDay, days) => {
  const date = new Date(`${isoDay}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const getDemandForecastReport = async (conn, type, from, to, tenantId, currency, store) => {
  const endDay = /^\d{4}-\d{2}-\d{2}$/.test(String(to || "")) ? to : shiftIsoDay(new Date().toISOString().slice(0, 10), 0);
  const startDay = shiftIsoDay(endDay, -(FORECAST_HISTORY_DAYS - 1));

  const historyRows = await query(conn, `
    SELECT
      DATE(created_at) AS day,
      COALESCE(SUM(total), 0) AS day_sales
    FROM invoices
    WHERE tenant_id = ? AND DATE(created_at) >= ? AND DATE(created_at) <= ?
    GROUP BY DATE(created_at)
    ORDER BY day ASC
  `, [tenantId, startDay, endDay]);

  const salesByDay = new Map();
  for (const row of historyRows) {
    const day = row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day || "").slice(0, 10);
    if (day) salesByDay.set(day, moneyLib.toMinor(row.day_sales, currency));
  }

  const salesSeries = [];
  for (let i = 0; i < FORECAST_HISTORY_DAYS; i += 1) {
    const day = shiftIsoDay(startDay, i);
    salesSeries.push({ date: day, value: salesByDay.get(day) || 0 });
  }

  const salesForecast = forecast.forecastSales(salesSeries, FORECAST_HORIZON_DAYS);
  const salesRows = salesForecast.points.map((point) => ({
    date: point.date,
    weekday: point.weekday,
    forecast: moneyLib.toMajor(point.forecast, currency),
    lower_bound: moneyLib.toMajor(point.lower, currency),
    upper_bound: moneyLib.toMajor(point.upper, currency),
  }));

  const usageRows = await query(conn, `
    SELECT
      ii.id AS item_id,
      ii.title AS item,
      ii.unit,
      COALESCE(ii.quantity, 0) AS stock,
      DATE(oi.date) AS day,
      COALESCE(SUM(oi.quantity * mir.quantity), 0) AS used
    FROM menu_item_recipes mir
    INNER JOIN inventory_items ii ON ii.id = mir.inventory_item_id AND ii.tenant_id = mir.tenant_id
    LEFT JOIN order_items oi ON oi.item_id = mir.menu_item_id
      AND oi.tenant_id = mir.tenant_id
      AND oi.status <> 'cancelled'
      AND (mir.variant_id = 0 OR COALESCE(oi.variant_id, 0) = mir.variant_id)
      AND mir.addon_id = 0
      AND DATE(oi.date) >= ? AND DATE(oi.date) <= ?
    WHERE mir.tenant_id = ?
    GROUP BY ii.id, ii.title, ii.unit, ii.quantity, DATE(oi.date)
    ORDER BY ii.title ASC, day ASC
    LIMIT 4000
  `, [startDay, endDay, tenantId]);

  const itemsByStock = new Map();
  for (const row of usageRows) {
    if (!itemsByStock.has(row.item_id)) {
      itemsByStock.set(row.item_id, {
        item: row.item,
        unit: row.unit,
        stock: money(row.stock),
        usageByDay: new Map(),
        usageSum: 0,
      });
    }
    const entry = itemsByStock.get(row.item_id);
    const day = row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day || "").slice(0, 10);
    const used = money(row.used);
    if (day && used > 0) {
      entry.usageByDay.set(day, used);
      entry.usageSum += used;
    }
  }

  const inventoryRows = [...itemsByStock.values()]
    .sort((a, b) => b.usageSum - a.usageSum)
    .slice(0, FORECAST_INVENTORY_ROWS)
    .map((entry) => {
      const usageSeries = [];
      for (let i = 0; i < FORECAST_HISTORY_DAYS; i += 1) {
        const day = shiftIsoDay(startDay, i);
        usageSeries.push({ date: day, value: entry.usageByDay.get(day) || 0 });
      }
      const plan = forecast.forecastInventory(usageSeries, entry.stock, FORECAST_LEAD_TIME_DAYS, {
        horizonDays: FORECAST_HORIZON_DAYS,
      });
      return {
        item: entry.item,
        unit: entry.unit || "-",
        stock: entry.stock,
        avg_daily_usage: plan.avgDailyUsage,
        days_of_cover: plan.daysOfCover === null ? "-" : plan.daysOfCover,
        safety_stock: plan.safetyStock,
        reorder_date: plan.reorderDate || "-",
        suggested_reorder_qty: plan.suggestedReorderQty,
        status: plan.reorderNeeded ? (plan.reorderInDays === 0 ? "Order now" : "Order soon") : "OK",
      };
    });

  const staffPlan = forecast.forecastStaffNeed(salesSeries, {
    horizonDays: FORECAST_HORIZON_DAYS,
    currency,
    salesPerStaffHour: FORECAST_SALES_PER_STAFF_HOUR,
    shiftHours: 8,
  });
  const staffRows = staffPlan.days.map((day) => ({
    date: day.date,
    weekday: day.weekday,
    forecast_sales: moneyLib.toMajor(day.forecast, currency),
    staff_hours: day.staffHours,
    staff_needed: day.headcount,
    morning: day.parts[0] ? day.parts[0].headcount : 0,
    afternoon: day.parts[1] ? day.parts[1].headcount : 0,
    evening: day.parts[2] ? day.parts[2].headcount : 0,
  }));

  const nextWeek = salesForecast.points.slice(0, 7);
  const nextWeekMinor = nextWeek.reduce((sum, point) => sum + point.forecast, 0);
  const weeklyDrift = salesForecast.slope * 7;
  const trendLabel = salesForecast.level <= 0
    ? "Stable"
    : weeklyDrift > salesForecast.level * 0.02
      ? "Rising"
      : weeklyDrift < -(salesForecast.level * 0.02)
        ? "Falling"
        : "Stable";

  return makeReport({
    reportId: "demand-forecast",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Forecast Sales (Next 7 Days)", value: moneyLib.toMajor(nextWeekMinor, currency), type: "money" },
      { label: "Forecast Daily Average", value: moneyLib.toMajor(Math.round(nextWeekMinor / Math.max(1, nextWeek.length)), currency), type: "money" },
      { label: "Demand Trend", value: trendLabel, type: "text" },
      { label: "Items to Reorder", value: inventoryRows.filter((row) => row.status !== "OK").length, type: "number" },
      { label: "Peak Staff Needed", value: staffPlan.peakHeadcount, type: "number" },
      { label: "History Days", value: salesForecast.historyDays, type: "number" },
    ],
    tables: [
      {
        title: "Sales Forecast",
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "weekday", label: "Day" },
          { key: "forecast", label: "Forecast", type: "money" },
          { key: "lower_bound", label: "Low Estimate", type: "money" },
          { key: "upper_bound", label: "High Estimate", type: "money" },
        ],
        rows: salesRows,
      },
      {
        title: "Inventory Forecast",
        columns: [
          { key: "item", label: "Item" },
          { key: "stock", label: "Current Stock", type: "quantity" },
          { key: "avg_daily_usage", label: "Daily Usage", type: "quantity" },
          { key: "days_of_cover", label: "Days of Cover", type: "number" },
          { key: "reorder_date", label: "Reorder By", type: "date" },
          { key: "suggested_reorder_qty", label: "Suggested Qty", type: "quantity" },
          { key: "unit", label: "Unit" },
          { key: "status", label: "Status" },
        ],
        rows: inventoryRows,
      },
      {
        title: "Staff Need",
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "weekday", label: "Day" },
          { key: "forecast_sales", label: "Forecast Sales", type: "money" },
          { key: "staff_hours", label: "Staff Hours", type: "number" },
          { key: "staff_needed", label: "Staff Needed", type: "number" },
          { key: "morning", label: "Morning", type: "number" },
          { key: "afternoon", label: "Afternoon", type: "number" },
          { key: "evening", label: "Evening", type: "number" },
        ],
        rows: staffRows,
      },
    ],
    charts: [{ type: "line", title: "Sales Forecast", data: salesRows }],
  });
};

const REPORT_BUILDERS = {
  "sales-summary": getSalesSummaryReport,
  "gross-sales": getGrossSalesReport,
  "net-sales": getNetSalesReport,
  "sales-by-hour": (conn, type, from, to, tenantId, currency, store) => getGroupedInvoiceReport({
    conn,
    reportId: "sales-by-hour",
    type,
    from,
    to,
    tenantId,
    currency,
    store,
    groupSelect: "LPAD(HOUR(i.created_at), 2, '0') AS hour",
    groupBy: "LPAD(HOUR(i.created_at), 2, '0')",
    orderBy: "hour ASC",
    tableTitle: "Sales by Hour",
    summaryLabel: "Revenue",
    columns: [
      { key: "hour", label: "Hour" },
      { key: "invoices", label: "Invoices", type: "number" },
      { key: "net_sales", label: "Net Sales", type: "money" },
      { key: "revenue", label: "Revenue", type: "money" },
      { key: "average_order_value", label: "AOV", type: "money" },
    ],
  }),
  "sales-by-day": (conn, type, from, to, tenantId, currency, store) => getGroupedInvoiceReport({
    conn,
    reportId: "sales-by-day",
    type,
    from,
    to,
    tenantId,
    currency,
    store,
    groupSelect: "DATE(i.created_at) AS date",
    groupBy: "DATE(i.created_at)",
    orderBy: "date DESC",
    tableTitle: "Sales by Day",
    summaryLabel: "Revenue",
    columns: [
      { key: "date", label: "Date", type: "date" },
      { key: "invoices", label: "Invoices", type: "number" },
      { key: "net_sales", label: "Net Sales", type: "money" },
      { key: "revenue", label: "Revenue", type: "money" },
      { key: "average_order_value", label: "AOV", type: "money" },
    ],
  }),
  "sales-by-month": (conn, type, from, to, tenantId, currency, store) => getGroupedInvoiceReport({
    conn,
    reportId: "sales-by-month",
    type,
    from,
    to,
    tenantId,
    currency,
    store,
    groupSelect: "DATE_FORMAT(i.created_at, '%Y-%m') AS month",
    groupBy: "DATE_FORMAT(i.created_at, '%Y-%m')",
    orderBy: "month DESC",
    tableTitle: "Sales by Month",
    summaryLabel: "Revenue",
    columns: [
      { key: "month", label: "Month" },
      { key: "invoices", label: "Invoices", type: "number" },
      { key: "net_sales", label: "Net Sales", type: "money" },
      { key: "revenue", label: "Revenue", type: "money" },
      { key: "average_order_value", label: "AOV", type: "money" },
    ],
  }),
  "sales-by-order-type": getSalesByOrderTypeReport,
  "sales-by-table": getSalesByTableReport,
  "invoice-detail": getInvoiceDetailReport,
  "voids-cancellations": getVoidsCancellationsReport,
  "average-order-value": getAverageOrderValueReport,
  "payment-summary": getPaymentSummaryReport,
  "cash-report": (conn, type, from, to, tenantId, currency, store) => getPaymentKeywordReport(conn, type, from, to, tenantId, currency, store, "cash-report", "Cash Report", ["cash"]),
  "card-report": (conn, type, from, to, tenantId, currency, store) => getPaymentKeywordReport(conn, type, from, to, tenantId, currency, store, "card-report", "Card Report", ["card", "credit", "debit"]),
  "unpaid-orders": getUnpaidOrdersReport,
  "payment-type-mix": getPaymentTypeMixReport,
  "top-selling-items": getTopSellingItemsReport,
  "low-selling-items": getLowSellingItemsReport,
  "item-sales": getItemSalesReport,
  "category-sales": getCategorySalesReport,
  "variant-sales": getVariantSalesReport,
  "addon-sales": getAddonSalesReport,
  "menu-price-audit": getMenuPriceAuditReport,
  "customer-summary": getCustomerSummaryReport,
  "new-customers": getNewCustomersReport,
  "returning-customers": getReturningCustomersReport,
  "top-customers": getTopCustomersReport,
  "customer-birthdays": getCustomerBirthdaysReport,
  "member-customers": getMemberCustomersReport,
  "order-status": getOrderStatusReport,
  "kitchen-performance": getKitchenPerformanceReport,
  "token-report": getTokenReport,
  "qr-order-report": getQrOrderReport,
  "table-turnover": getTableTurnoverReport,
  "staff-created-orders": getStaffCreatedOrdersReport,
  "inventory-summary": getInventorySummaryReport,
  "low-stock": getLowStockReport,
  "stock-movements": getStockMovementsReport,
  "wastage": getWastageReport,
  "recipe-usage": getRecipeUsageReport,
  "stock-reorder": getStockReorderReport,
  "tax-summary": getTaxSummaryReport,
  "tax-by-item": getTaxByItemReport,
  "service-charge": getServiceChargeReport,
  "daily-close": getDailyCloseReport,
  "invoice-register": getInvoiceRegisterReport,
  "reservation-summary": getReservationSummaryReport,
  "upcoming-reservations": getUpcomingReservationsReport,
  "reservation-no-show": getReservationNoShowReport,
  "feedback-summary": getFeedbackSummaryReport,
  "negative-feedback": getNegativeFeedbackReport,
  "recommendation-score": getRecommendationScoreReport,
  // --- A8 â€” analytics workstream -----------------------------------------
  "discount-audit": getDiscountAuditReport,
  "void-audit": getVoidAuditReport,
  "refund-report": getRefundReport,
  "payment-method-summary": getPaymentMethodSummaryReport,
  "tips-report": getTipsReport,
  "labour-cost": getLabourCostReport,
  "overtime-report": getOvertimeReport,
  "attendance-summary": getAttendanceSummaryReport,
  "menu-engineering": getMenuEngineeringReport,
  "food-cost": getFoodCostReport,
  "wastage-analysis": getWastageAnalysisReport,
  "stock-valuation": getStockValuationReport,
  "reorder-suggestions": getReorderSuggestionsReport,
  "table-turnover-extended": getTableTurnoverExtendedReport,
  "waiter-performance": getWaiterPerformanceReport,
  "peak-hours-staffing": getPeakHoursStaffingReport,
  "crm-retention": getCrmRetentionReport,
  "gift-card-liability": getGiftCardLiabilityReport,
  "daily-close-summary": getDailyCloseSummaryReport,
  "gst-summary": getGstSummaryReport,
  // --- B1 â€” accounting & finance ------------------------------------------
  "trial-balance": getTrialBalanceReport,
  "profit-loss": getProfitLossReport,
  "balance-sheet": getBalanceSheetReport,
  "cash-flow": getCashFlowReport,
  "day-book": getDayBookReport,
  "general-ledger": getGeneralLedgerReport,
  "aged-receivables": getAgedReceivablesReport,
  "aged-payables": getAgedPayablesReport,
  "expense-report": getExpenseReport,
  "accounting-audit": getAccountingAuditReport,
  "cash-settlement-audit": getCashSettlementAuditReport,
  "budget-vs-actual": getBudgetVsActualReport,
  "kitchen-reconciliation": getKitchenReconciliationReport,
  // --- B12 — delivery completion -------------------------------------------
  "delivery-density": getDeliveryDensityReport,
  // --- 17.5 — demand forecasting ---------------------------------------------
  "demand-forecast": getDemandForecastReport,
};


exports.getReportByIdDB = async (reportId, type, from, to, tenantId) => {
  const builder = REPORT_BUILDERS[reportId];
  if (!builder) {
    const error = new Error("Unknown report");
    error.statusCode = 404;
    throw error;
  }

  const conn = await getMySqlPromiseConnection();
  try {
    const currency = await getCurrencyDB(tenantId);
    const storeSettings = await getStoreSettingDB(tenantId);
    const store = {
      name: storeSettings?.store_name || "RestroPro",
      address: storeSettings?.address || "",
      phone: storeSettings?.phone || "",
      email: storeSettings?.email || "",
      image: storeSettings?.store_image || null,
    };
    return builder(conn, type, from, to, tenantId, currency, store);
  } finally {
    conn.release();
  }
};

exports.getOrdersCountDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const { filter, params } = getFilterCondition("date", type, from, to);
    const rows = await query(conn, `SELECT COUNT(*) AS todays_orders FROM orders WHERE tenant_id = ? AND ${filter}`, [tenantId, ...params]);
    return rows[0].todays_orders;
  } finally {
    conn.release();
  }
};

exports.getNewCustomerCountDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const { filter, params } = getFilterCondition("created_at", type, from, to);
    const rows = await query(conn, `SELECT COUNT(*) AS new_customers_count FROM customers WHERE tenant_id = ? AND ${filter}`, [tenantId, ...params]);
    return rows[0].new_customers_count;
  } finally {
    conn.release();
  }
};

exports.getRepeatCustomerCountDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const { filter, params } = getFilterCondition("date", type, from, to);
    const rows = await query(conn, `SELECT COUNT(DISTINCT customer_id) AS todays_repeat_customers FROM orders WHERE tenant_id = ? AND ${filter} AND customer_type = 'CUSTOMER'`, [tenantId, ...params]);
    return rows[0].todays_repeat_customers;
  } finally {
    conn.release();
  }
};

exports.getAverageOrderValueDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const totals = await getInvoiceTotals(conn, type, from, to, tenantId);
    return totals.average_order_value;
  } finally {
    conn.release();
  }
};

exports.getTotalPaymentsByPaymentTypesDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const rows = await getPaymentRows(conn, type, from, to, tenantId);
    return rows.map((row) => ({ title: row.payment_type, total: row.total, invoice_count: row.invoice_count }));
  } finally {
    conn.release();
  }
};

exports.getTotalCustomersDB = async (tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const rows = await query(conn, "SELECT COUNT(*) AS total_customer FROM customers WHERE tenant_id = ?", [tenantId]);
    return rows[0].total_customer;
  } finally {
    conn.release();
  }
};

exports.getRevenueDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const totals = await getInvoiceTotals(conn, type, from, to, tenantId);
    return totals.total_sales;
  } finally {
    conn.release();
  }
};

exports.getTotalTaxDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const totals = await getInvoiceTotals(conn, type, from, to, tenantId);
    return totals.tax_total;
  } finally {
    conn.release();
  }
};

exports.getTotalServiceChargeDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const totals = await getInvoiceTotals(conn, type, from, to, tenantId);
    return totals.service_charge_total;
  } finally {
    conn.release();
  }
};

exports.getTotalNetRevenueDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const totals = await getInvoiceTotals(conn, type, from, to, tenantId);
    return totals.net_sales;
  } finally {
    conn.release();
  }
};

exports.getTopSellingItemsDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const rows = await getTopSellingItems(conn, type, from, to, tenantId);
    return rows.map((row) => ({ ...row, orders_count: row.quantity_sold }));
  } finally {
    conn.release();
  }
};

// --- Registry & pure helpers ------------------------------------------------
// Exported so the frontend catalog can be verified against the backend in the
// test suite (see `test/analytics/report-catalog.test.js`).
exports.REPORT_TITLES = REPORT_TITLES;
exports.REPORT_BUILDERS = REPORT_BUILDERS;
exports.REPORT_IDS = Object.keys(REPORT_BUILDERS);
exports.classifyMenuItem = classifyMenuItem;
exports.recommendHeadcount = recommendHeadcount;
exports.computeRetentionMetrics = computeRetentionMetrics;
exports.getFilterCondition = getFilterCondition;
exports.makeReport = makeReport;
exports.computeReconciliationVariance = computeReconciliationVariance;

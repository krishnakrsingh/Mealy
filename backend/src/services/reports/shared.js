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

module.exports = { REPORT_TITLES, money, buildDateRange, getFilterCondition, query, makeReport, getInvoiceTotals, getOrderTotals, getTopSellingItems, getPaymentRows, classifyMenuItem, recommendHeadcount, computeRetentionMetrics };

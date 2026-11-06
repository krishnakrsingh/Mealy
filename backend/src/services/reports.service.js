const { getMySqlPromiseConnection } = require("../config/mysql.db");
const { getCurrencyDB, getStoreSettingDB } = require("./settings.service");
const {
  REPORT_TITLES,
  getFilterCondition,
  query,
  getInvoiceTotals,
  getPaymentRows,
  getTopSellingItems,
  makeReport,
  classifyMenuItem,
  recommendHeadcount,
  computeRetentionMetrics,
} = require("./reports/shared");
const sales = require("./reports/sales");
const payments = require("./reports/payments");
const items = require("./reports/items");
const customers = require("./reports/customers");
const operations = require("./reports/operations");
const inventory = require("./reports/inventory");
const gst = require("./reports/gst");
const community = require("./reports/community");
const hr = require("./reports/hr");
const accounting = require("./reports/accounting");
const forecastMod = require("./reports/forecast");
const {
  getSalesSummaryReport,
  getGrossSalesReport,
  getNetSalesReport,
  getGroupedInvoiceReport,
  getSalesByOrderTypeReport,
  getSalesByTableReport,
  getInvoiceDetailReport,
  getVoidsCancellationsReport,
  getAverageOrderValueReport,
  getPaymentSummaryReport,
} = sales;
const {
  getPaymentKeywordReport,
  getUnpaidOrdersReport,
  getPaymentTypeMixReport,
  getDiscountAuditReport,
  getVoidAuditReport,
  getRefundReport,
  getPaymentMethodSummaryReport,
  getTipsReport,
} = payments;
const {
  getItemSalesRows,
  makeItemSalesReport,
  getTopSellingItemsReport,
  getLowSellingItemsReport,
  getItemSalesReport,
  getCategorySalesReport,
  getVariantSalesReport,
  getAddonSalesReport,
  getMenuPriceAuditReport,
  getMenuEngineeringReport,
  getFoodCostReport,
} = items;
const {
  getCustomerSummaryReport,
  getNewCustomersReport,
  getReturningCustomersReport,
  getTopCustomersReport,
  getCustomerBirthdaysReport,
  getMemberCustomersReport,
  getCrmRetentionReport,
  getGiftCardLiabilityReport,
} = customers;
const {
  getOrderStatusReport,
  getKitchenPerformanceReport,
  getTokenReport,
  getQrOrderReport,
  getTableTurnoverReport,
  getStaffCreatedOrdersReport,
  getTableTurnoverExtendedReport,
  getWaiterPerformanceReport,
  getPeakHoursStaffingReport,
  getDeliveryDensityReport,
} = operations;
const {
  getInventoryRows,
  getInventorySummaryReport,
  getLowStockReport,
  getStockMovementsReport,
  getWastageReport,
  getRecipeUsageReport,
  getStockReorderReport,
  getWastageAnalysisReport,
  getStockValuationReport,
  getReorderSuggestionsReport,
  computeReconciliationVariance,
  getKitchenReconciliationReport,
} = inventory;
const {
  getTaxSummaryReport,
  getTaxByItemReport,
  getServiceChargeReport,
  getDailyCloseReport,
  getInvoiceRegisterReport,
  getDailyCloseSummaryReport,
  getGstSummaryReport,
} = gst;
const {
  getReservationSummaryReport,
  getUpcomingReservationsReport,
  getReservationNoShowReport,
  getFeedbackSummaryReport,
  getNegativeFeedbackReport,
  getRecommendationScoreReport,
} = community;
const {
  getLabourCostReport,
  getOvertimeReport,
  getAttendanceSummaryReport,
} = hr;
const {
  getAccountingRange,
  getPreviousRange,
  accountingExecutor,
  getTrialBalanceReport,
  getProfitLossReport,
  getBalanceSheetReport,
  getCashFlowReport,
  getDayBookReport,
  getGeneralLedgerReport,
  getAgedReceivablesReport,
  getAgedPayablesReport,
  getExpenseReport,
  getAccountingAuditReport,
  getCashSettlementAuditReport,
  getBudgetVsActualReport,
} = accounting;
const {
  FORECAST_HISTORY_DAYS,
  FORECAST_HORIZON_DAYS,
  FORECAST_LEAD_TIME_DAYS,
  FORECAST_INVENTORY_ROWS,
  FORECAST_SALES_PER_STAFF_HOUR,
  shiftIsoDay,
  getDemandForecastReport,
} = forecastMod;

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

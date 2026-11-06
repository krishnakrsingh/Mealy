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

  const { splitTaxHalfUp } = require("../gst.service");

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


module.exports = { getTaxSummaryReport, getTaxByItemReport, getServiceChargeReport, getDailyCloseReport, getInvoiceRegisterReport, getDailyCloseSummaryReport, getGstSummaryReport };

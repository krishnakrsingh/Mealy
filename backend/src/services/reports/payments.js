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

module.exports = { getPaymentKeywordReport, getUnpaidOrdersReport, getPaymentTypeMixReport, getDiscountAuditReport, getVoidAuditReport, getRefundReport, getPaymentMethodSummaryReport, getTipsReport };

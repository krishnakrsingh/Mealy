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

module.exports = { getCustomerSummaryReport, getNewCustomersReport, getReturningCustomersReport, getTopCustomersReport, getCustomerBirthdaysReport, getMemberCustomersReport, getCrmRetentionReport, getGiftCardLiabilityReport };

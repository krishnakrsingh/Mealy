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
      COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND st.seating_capacity IS NOT NULL THEN st.seating_capacity ELSE 1 END), 0) AS estimated_covers,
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
  const { filter, params } = getFilterCondition("o2.date", type, from, to);
  const rows = await query(conn, `
    SELECT
      o.username AS username,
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


module.exports = { getOrderStatusReport, getKitchenPerformanceReport, getTokenReport, getQrOrderReport, getTableTurnoverReport, getStaffCreatedOrdersReport, getTableTurnoverExtendedReport, getWaiterPerformanceReport, getPeakHoursStaffingReport, getDeliveryDensityReport };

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

module.exports = { getReservationSummaryReport, getUpcomingReservationsReport, getReservationNoShowReport, getFeedbackSummaryReport, getNegativeFeedbackReport, getRecommendationScoreReport };

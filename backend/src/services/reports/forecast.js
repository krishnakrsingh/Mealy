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

const forecast = require("../forecast.service");
const moneyLib = require("../../utils/money");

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


module.exports = { FORECAST_HISTORY_DAYS, FORECAST_HORIZON_DAYS, FORECAST_LEAD_TIME_DAYS, FORECAST_INVENTORY_ROWS, FORECAST_SALES_PER_STAFF_HOUR, shiftIsoDay, getDemandForecastReport };

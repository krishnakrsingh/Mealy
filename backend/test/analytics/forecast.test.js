/**
 * 17.5 — Demand forecasting engine and report.
 *
 * The engine is pure: every test below runs without a database. The report
 * builder is exercised through a scripted fake connection (same pattern as
 * test/analytics/report-sql.test.js) so placeholder counts and tenant
 * scoping are verified without MySQL.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  forecastSales,
  forecastInventory,
  forecastStaffNeed,
  linearTrend,
  standardDeviation,
  toIsoDay,
  addDays,
  parseIsoDay,
} = require("../../src/services/forecast.service");
const money = require("../../src/utils/money");
const { REPORT_BUILDERS } = require("../../src/services/reports.service");

/* -------------------------------------------------------------------------- */
/* forecastSales                                                               */
/* -------------------------------------------------------------------------- */

test("a flat series produces a stable forecast with tight bounds", () => {
  const history = Array.from({ length: 28 }, () => 100);
  const forecast = forecastSales(history, 7);

  assert.equal(forecast.historyDays, 28);
  assert.equal(forecast.slope, 0);
  for (const point of forecast.points) {
    assert.equal(point.forecast, 100, `forecast drifted to ${point.forecast}`);
    assert.equal(point.lower, 100);
    assert.equal(point.upper, 100);
  }
});

test("a trending series rises with a positive slope and keeps rising", () => {
  const history = Array.from({ length: 28 }, (_, t) => 100 + 10 * t);
  const forecast = forecastSales(history, 14);

  assert.equal(forecast.slope, 10);
  for (let i = 7; i < forecast.points.length; i += 1) {
    assert.ok(
      forecast.points[i].forecast > forecast.points[i - 7].forecast,
      "a rising series must forecast next week above this week (same weekday)"
    );
  }
  assert.ok(forecast.points[13].forecast > forecast.level, "the horizon must project above the level");

  const falling = forecastSales(history.map((value) => 400 - value), 14);
  assert.ok(falling.slope < 0);
  assert.ok(forecast.points[13].forecast > falling.points[13].forecast);
});

test("weekly seasonality is detected: weekends forecast higher than midweek", () => {
  // Four full weeks starting Monday 2026-09-07; weekends sell double.
  const history = [];
  for (let week = 0; week < 4; week += 1) {
    for (let day = 0; day < 7; day += 1) {
      const date = addDays(parseIsoDay("2026-09-07"), week * 7 + day);
      const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
      history.push({ date: toIsoDay(date), value: weekend ? 200 : 100 });
    }
  }

  const forecast = forecastSales(history, 10);
  const byDate = new Map(forecast.points.map((point) => [point.date, point]));
  const saturday = byDate.get("2026-10-10");
  const wednesday = byDate.get("2026-10-07");

  assert.ok(saturday, "the horizon must reach the next Saturday");
  assert.ok(wednesday, "the horizon must reach the next Wednesday");
  assert.ok(saturday.forecast > wednesday.forecast, "weekends must forecast above midweek");
  assert.ok(forecast.seasonalIndices.Saturday.index > 1, "Saturday index must sit above the mean");
  assert.ok(forecast.seasonalIndices.Wednesday.index < 1, "Wednesday index must sit below the mean");
  assert.ok(forecast.seasonalIndices.Sunday.index > 1, "Sunday index must sit above the mean");
});

test("the prediction bounds always contain the point forecast", () => {
  const history = [12, 18, 9, 22, 15, 30, 11, 26, 19, 8, 24, 17, 31, 14, 21, 10, 28, 16, 23, 13];
  const forecast = forecastSales(history, 21);
  for (const point of forecast.points) {
    assert.ok(point.lower <= point.forecast, `lower ${point.lower} above point ${point.forecast}`);
    assert.ok(point.forecast <= point.upper, `upper ${point.upper} below point ${point.forecast}`);
  }
});

test("bounds grow with the horizon", () => {
  const history = [12, 18, 9, 22, 15, 30, 11, 26, 19, 8, 24, 17, 31, 14, 21, 10, 28, 16, 23, 13];
  const forecast = forecastSales(history, 14);
  const widths = forecast.points.map((point) => point.upper - point.lower);
  assert.ok(widths[widths.length - 1] >= widths[0], "far days need at least as much room as near days");
});

test("a short history degrades gracefully: no crash and wider bounds", () => {
  const single = forecastSales([50], 7);
  assert.equal(single.historyDays, 1);
  assert.equal(single.points[0].forecast, 50);
  assert.ok(single.points.every((point) => point.lower <= point.forecast && point.forecast <= point.upper));

  const long = forecastSales([12, 18, 9, 22, 15, 30, 11, 26, 19, 8, 24, 17, 31, 14, 21, 10, 28, 16, 23, 13], 7);
  const singleWidth = single.points[0].upper - single.points[0].lower;
  const longWidth = long.points[0].upper - long.points[0].lower;
  assert.ok(singleWidth > longWidth, "one observation must yield wider bounds than twenty");

  const empty = forecastSales([], 7);
  assert.equal(empty.points.length, 7);
  assert.ok(empty.points.every((point) => point.forecast === 0 && point.lower === 0 && point.upper === 0));
});

test("dated series continue from the last observed date", () => {
  const history = Array.from({ length: 7 }, (_, i) => ({
    date: toIsoDay(addDays(parseIsoDay("2026-10-04"), -(6 - i))),
    value: 100,
  }));
  const forecast = forecastSales(history, 3);
  assert.deepEqual(
    forecast.points.map((point) => point.date),
    ["2026-10-05", "2026-10-06", "2026-10-07"]
  );
});

test("the trend helper reproduces an exact slope and the stdev helper matches", () => {
  const trend = linearTrend([100, 110, 120, 130, 140]);
  assert.equal(trend.slope, 10);
  assert.equal(trend.intercept, 100);

  assert.equal(standardDeviation([8, 12, 8, 12, 8, 12, 8, 12]), 2);
});

/* -------------------------------------------------------------------------- */
/* forecastInventory                                                           */
/* -------------------------------------------------------------------------- */

test("inventory cover: healthy stock needs no reorder yet", () => {
  const usage = Array.from({ length: 14 }, () => 10);
  const plan = forecastInventory(usage, 100, 3, { horizonDays: 7 });

  assert.equal(plan.avgDailyUsage, 10);
  assert.equal(plan.safetyStock, 0);
  assert.equal(plan.daysOfCover, 10);
  assert.equal(plan.reorderInDays, 7);
  assert.equal(plan.suggestedReorderQty, 0);
  assert.equal(plan.reorderNeeded, false);

  const reorder = parseIsoDay(plan.reorderDate);
  const runOut = parseIsoDay(plan.runOutDate);
  assert.equal((runOut.getTime() - reorder.getTime()) / 86400000, 3, "reorder must land exactly one lead time before run-out");
});

test("inventory cover: thin stock orders now with the full buffer quantity", () => {
  const usage = Array.from({ length: 14 }, () => 10);
  const plan = forecastInventory(usage, 25, 3, { horizonDays: 7 });

  assert.equal(plan.daysOfCover, 2.5);
  assert.equal(plan.reorderInDays, 0);
  assert.equal(plan.suggestedReorderQty, 75, "cover lead time + horizon minus stock on hand");
  assert.equal(plan.reorderNeeded, true);
});

test("inventory safety stock covers demand variability", () => {
  const usage = [8, 12, 8, 12, 8, 12, 8, 12];
  const plan = forecastInventory(usage, 0, 3, { horizonDays: 7 });

  assert.equal(plan.avgDailyUsage, 10);
  assert.equal(plan.safetyStock, 5, "ceil(z * sigma * sqrt(leadTime)) = ceil(1.28 * 2 * sqrt(3))");
  assert.equal(plan.suggestedReorderQty, 105, "ceil(10 * (3 + 7)) + 5 safety stock");
});

test("inventory with no usage never divides by zero", () => {
  const plan = forecastInventory([0, 0, 0], 50, 3, { horizonDays: 7 });
  assert.equal(plan.avgDailyUsage, 0);
  assert.equal(plan.daysOfCover, null);
  assert.equal(plan.reorderDate, null);
  assert.equal(plan.suggestedReorderQty, 0);
  assert.equal(plan.reorderNeeded, false);
});

/* -------------------------------------------------------------------------- */
/* forecastStaffNeed                                                           */
/* -------------------------------------------------------------------------- */

test("staff need converts forecast sales into hours and headcount per part", () => {
  const sales = Array.from({ length: 28 }, () => money.toMinor(16000, "INR"));
  const plan = forecastStaffNeed(sales, {
    horizonDays: 7,
    salesPerStaffHour: 1000,
    currency: "INR",
    shiftHours: 4,
  });

  assert.equal(plan.salesPerStaffHourMinor, money.toMinor(1000, "INR"));
  const day = plan.days[0];
  assert.equal(day.forecast, money.toMinor(16000, "INR"));
  assert.equal(day.staffHours, 16);
  assert.equal(day.headcount, 4, "16 staff-hours on a 4-hour shift");
  assert.equal(plan.peakHeadcount, 4);
  assert.equal(plan.totalStaffHours, 112);

  assert.equal(day.parts[0].label, "Morning");
  assert.equal(day.parts[0].hours, 5.6);
  assert.equal(day.parts[0].headcount, 2);
  assert.equal(day.parts[1].hours, 4.8);
  assert.equal(day.parts[1].headcount, 2);
  assert.equal(day.parts[2].hours, 5.6);
  assert.equal(day.parts[2].headcount, 2);
});

test("quiet days keep at least the minimum staff on the floor", () => {
  const sales = Array.from({ length: 28 }, () => money.toMinor(500, "INR"));
  const plan = forecastStaffNeed(sales, { horizonDays: 7, salesPerStaffHour: 1000, shiftHours: 8, minStaff: 1 });
  for (const day of plan.days) {
    assert.equal(day.headcount, 1);
  }
});

test("staff forecast values stay in whole minor units", () => {
  const sales = Array.from({ length: 28 }, (_, i) => money.toMinor(1000 + i * 37, "INR"));
  const plan = forecastStaffNeed(sales, { horizonDays: 7 });
  for (const day of plan.days) {
    assert.ok(Number.isInteger(day.forecast), "a forecast in minor units must never carry fractions");
  }
});

/* -------------------------------------------------------------------------- */
/* the demand-forecast report builder                                          */
/* -------------------------------------------------------------------------- */

const STORE = {
  name: "RestroPro Test",
  address: "",
  phone: "",
  email: "",
  image: null,
};

function createFakeConnection(responses = []) {
  const statements = [];
  return {
    statements,
    async query(sql, params = []) {
      statements.push({ sql, params });
      const match = responses.find((response) => response.test(sql));
      return [match ? match.rows : [], []];
    },
    release() {},
  };
}

function isoShift(isoDay, days) {
  return toIsoDay(addDays(parseIsoDay(isoDay), days));
}

test("the demand-forecast builder produces the standard envelope on an empty database", async () => {
  const conn = createFakeConnection();
  const report = await REPORT_BUILDERS["demand-forecast"](conn, "custom", "2026-01-01", "2026-01-31", 7, "INR", STORE);

  assert.equal(report.reportId, "demand-forecast");
  assert.equal(report.title, "Demand Forecast");
  assert.equal(report.currency, "INR");
  assert.deepEqual(report.store, STORE);
  assert.equal(report.dateRange.from, "2026-01-01");
  assert.equal(report.dateRange.to, "2026-01-31");
  assert.ok(Array.isArray(report.summary) && report.summary.length > 0);
  assert.ok(Array.isArray(report.tables) && report.tables.length === 3);
  assert.ok(Array.isArray(report.charts));
  assert.equal(report.tables[0].rows.length, 14, "the sales forecast table covers the full horizon");
});

test("every demand-forecast statement binds one parameter per placeholder and is tenant scoped", async () => {
  const conn = createFakeConnection();
  await REPORT_BUILDERS["demand-forecast"](conn, "custom", "2026-01-01", "2026-01-31", 7, "INR", STORE);

  assert.ok(conn.statements.length > 0, "the builder ran no statement");
  for (const statement of conn.statements) {
    const placeholders = (statement.sql.match(/\?/g) || []).length;
    assert.equal(placeholders, statement.params.length, `placeholder mismatch:\n${statement.sql}`);
    assert.match(statement.sql, /tenant_id\s*=/, `statement is not tenant scoped:\n${statement.sql}`);
  }
});

test("the demand-forecast builder turns sales history into forecast and staff rows", async () => {
  const endDay = "2026-01-31";
  const startDay = isoShift(endDay, -55);
  const salesRows = [];
  for (let i = 42; i < 56; i += 1) {
    salesRows.push({ day: isoShift(startDay, i), day_sales: "1000.00" });
  }

  const conn = createFakeConnection([
    { test: (sql) => sql.includes("FROM invoices"), rows: salesRows },
    { test: (sql) => sql.includes("FROM menu_item_recipes"), rows: [] },
  ]);
  const report = await REPORT_BUILDERS["demand-forecast"](conn, "custom", "2026-01-01", "2026-01-31", 7, "INR", STORE);

  const series = [];
  for (let i = 0; i < 56; i += 1) {
    series.push({ date: isoShift(startDay, i), value: i >= 42 ? money.toMinor("1000.00") : 0 });
  }
  const expected = forecastSales(series, 14);
  const expectedNextWeek = expected.points.slice(0, 7).reduce((sum, point) => sum + point.forecast, 0);

  const forecastSummary = report.summary.find((item) => item.label === "Forecast Sales (Next 7 Days)");
  assert.ok(forecastSummary, "the next-week forecast KPI is missing");
  assert.equal(forecastSummary.value, money.toMajor(expectedNextWeek), "the KPI must come straight from the engine");

  const forecastRows = report.tables[0].rows;
  assert.equal(forecastRows.length, 14);
  const lastWeekLevel = money.toMinor("1000.00");
  assert.ok(
    forecastRows.every((row) => row.forecast >= money.toMajor(Math.round(lastWeekLevel * 0.5))),
    "recent active days must keep the forecast above half the recent level"
  );

  const staffRows = report.tables[2].rows;
  assert.equal(staffRows.length, 14);
  assert.ok(staffRows.every((row) => row.staff_needed >= 1), "every day needs at least one person");
  assert.ok(
    staffRows.every((row) => row.morning + row.afternoon + row.evening >= row.staff_needed - 2),
    "the day parts must roughly add up to the daily headcount"
  );
});

test("the demand-forecast builder plans reorders from recipe usage history", async () => {
  const endDay = "2026-01-31";
  const startDay = isoShift(endDay, -55);
  const usageRows = [];
  for (let i = 28; i < 56; i += 1) {
    usageRows.push({
      item_id: 1,
      item: "Flour",
      unit: "kg",
      stock: "10.000",
      day: isoShift(startDay, i),
      used: "5.000",
    });
  }

  const conn = createFakeConnection([
    { test: (sql) => sql.includes("FROM invoices"), rows: [] },
    { test: (sql) => sql.includes("FROM menu_item_recipes"), rows: usageRows },
  ]);
  const report = await REPORT_BUILDERS["demand-forecast"](conn, "custom", "2026-01-01", "2026-01-31", 7, "INR", STORE);

  const inventoryRows = report.tables[1].rows;
  assert.equal(inventoryRows.length, 1);
  const flour = inventoryRows[0];
  assert.equal(flour.item, "Flour");
  assert.equal(flour.stock, 10);
  assert.equal(flour.avg_daily_usage, 5);
  assert.equal(flour.days_of_cover, 2);
  assert.equal(flour.status, "Order now", "two days of cover against a 7-day lead time is already late");
  assert.ok(flour.suggested_reorder_qty > 0);

  const reorderSummary = report.summary.find((item) => item.label === "Items to Reorder");
  assert.equal(reorderSummary.value, 1);
});

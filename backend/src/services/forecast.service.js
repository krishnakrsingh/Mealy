/**
 * Demand forecasting engine (17.5) — sales, inventory and staff-need.
 *
 * Pure, DB-independent statistics. No network, no pool, no clock dependence
 * beyond the calendar dates carried by the history itself (a date-less series
 * is assumed to end "today", UTC).
 *
 * Method (forecastSales): a weighted blend of three hand-implemented
 * estimators per future day —
 *   1. moving average  — the mean of the last `windowDays` observations,
 *   2. linear trend    — ordinary least squares regression, evaluated at the
 *                        future time index,
 *   3. seasonality     — the moving-average level scaled by a day-of-week
 *                        index shrunk toward 1 (pseudo-count k = 4) so short
 *                        histories cannot produce extreme factors.
 * Prediction bounds use the residual standard deviation of the trend fit,
 * widened with the horizon (sqrt(1 + h/7)) and with short histories
 * (sqrt(14/n) below 14 observations), at an 80% interval (z = 1.28) by
 * default. Point forecasts and lower bounds never go below zero.
 *
 * All money values are expected in integer minor units (see src/utils/money.js)
 * so the engine itself never touches floats for money.
 */

const money = require("../utils/money");

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const DEFAULT_WEIGHTS = { movingAverage: 0.3, trend: 0.4, seasonal: 0.3 };
const DEFAULT_WINDOW_DAYS = 7;
const DEFAULT_Z = 1.28; // 80% two-sided interval
const SEASONAL_SHRINKAGE = 4; // pseudo-count: samples/(samples+4)
const SHORT_HISTORY_DAYS = 14;

const DEFAULT_PARTS = [
  { label: "Morning", share: 0.35 },
  { label: "Afternoon", share: 0.3 },
  { label: "Evening", share: 0.35 },
];

/**
 * UTC calendar helpers (kept here so the engine never needs a Date library).
 */
function toIsoDay(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate()
  ).padStart(2, "0")}`;
}

function parseIsoDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function utcToday() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Accept `number[]` or `[{ date: "YYYY-MM-DD", value: number }]` (any order;
 * dated series are sorted ascending) and return parallel arrays.
 */
function normalizeHistory(history) {
  if (!Array.isArray(history) || history.length === 0) {
    return { values: [], dates: null };
  }
  if (typeof history[0] === "object" && history[0] !== null) {
    const entries = history
      .map((entry) => ({
        value: Number(entry && entry.value) || 0,
        date: parseIsoDay(entry && entry.date),
      }))
      .filter((entry) => entry.date !== null)
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    if (entries.length === 0) return { values: [], dates: null };
    return { values: entries.map((entry) => entry.value), dates: entries.map((entry) => entry.date) };
  }
  return { values: history.map((value) => Number(value) || 0), dates: null };
}

function mean(values) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values) {
  const n = values.length;
  if (n < 2) return 0;
  const average = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / n;
  return Math.sqrt(variance);
}

/**
 * Ordinary least squares over t = 0..n-1.
 */
function linearTrend(values) {
  const n = values.length;
  if (n === 0) return { intercept: 0, slope: 0 };
  if (n === 1) return { intercept: values[0], slope: 0 };
  const tCenter = (n - 1) / 2;
  const yCenter = mean(values);
  let numerator = 0;
  let denominator = 0;
  for (let t = 0; t < n; t += 1) {
    numerator += (t - tCenter) * (values[t] - yCenter);
    denominator += (t - tCenter) ** 2;
  }
  const slope = denominator === 0 ? 0 : numerator / denominator;
  return { intercept: yCenter - slope * tCenter, slope };
}

/**
 * Day-of-week indices shrunk toward 1 so a lucky sample cannot explode.
 */
function weekdayIndices(values, dates) {
  const indices = {};
  for (let dow = 0; dow < 7; dow += 1) indices[dow] = { index: 1, samples: 0 };
  const n = values.length;
  const overall = mean(values);
  if (n === 0 || overall <= 0) return indices;

  const buckets = {};
  const reference = utcToday();
  for (let i = 0; i < n; i += 1) {
    const date = dates ? dates[i] : addDays(reference, i - (n - 1));
    const dow = date.getUTCDay();
    if (!buckets[dow]) buckets[dow] = [];
    buckets[dow].push(values[i]);
  }

  for (let dow = 0; dow < 7; dow += 1) {
    const bucket = buckets[dow];
    if (!bucket || bucket.length === 0) continue;
    const raw = mean(bucket) / overall;
    const shrink = bucket.length / (bucket.length + SEASONAL_SHRINKAGE);
    indices[dow] = {
      index: 1 + shrink * (raw - 1),
      samples: bucket.length,
    };
  }
  return indices;
}

/**
 * Residual standard deviation of the trend fit — the scale the prediction
 * interval is built from.
 */
function forecastSigma(values, intercept, slope) {
  const n = values.length;
  if (n === 0) return 0;
  if (n <= 2) return standardDeviation(values) || mean(values) * 0.25;
  const residuals = values.map((value, t) => value - (intercept + slope * t));
  return standardDeviation(residuals);
}

function shortHistoryFactor(n) {
  if (n >= SHORT_HISTORY_DAYS) return 1;
  return Math.sqrt(SHORT_HISTORY_DAYS / Math.max(1, n));
}

/**
 * Forecast demand per day for the next `horizonDays` days.
 *
 * @param {number[]|Array<{date: string, value: number}>} history
 * @param {number} [horizonDays]
 * @param {{windowDays?: number, z?: number, weights?: {movingAverage?: number, trend?: number, seasonal?: number}}} [options]
 */
function forecastSales(history, horizonDays = 7, options = {}) {
  const opts = {
    windowDays: DEFAULT_WINDOW_DAYS,
    z: DEFAULT_Z,
    weights: { ...DEFAULT_WEIGHTS, ...(options && options.weights ? options.weights : {}) },
    ...options,
  };
  const { values, dates } = normalizeHistory(history);
  const horizon = Math.max(1, Math.floor(Number(horizonDays) || 7));
  const n = values.length;

  const windowSize = Math.min(Math.max(1, opts.windowDays), n);
  const level = mean(values.slice(n - windowSize));
  const trend = linearTrend(values);
  const indices = weekdayIndices(values, dates);
  const sigma = forecastSigma(values, trend.intercept, trend.slope);
  const historyFactor = shortHistoryFactor(n);

  const lastDate = dates ? dates[n - 1] : utcToday();
  const points = [];
  for (let h = 1; h <= horizon; h += 1) {
    const date = addDays(lastDate, h);
    const dow = date.getUTCDay();
    const maEstimate = level;
    const trendEstimate = trend.intercept + trend.slope * (n - 1 + h);
    const seasonalEstimate = level * indices[dow].index;

    let point =
      opts.weights.movingAverage * maEstimate +
      opts.weights.trend * trendEstimate +
      opts.weights.seasonal * seasonalEstimate;
    point = Math.max(0, Math.round(point));

    const sigmaH = sigma * Math.sqrt(1 + h / 7) * historyFactor;
    const lower = Math.max(0, Math.round(point - opts.z * sigmaH));
    const upper = Math.max(0, Math.round(point + opts.z * sigmaH));

    points.push({
      date: toIsoDay(date),
      dayIndex: h,
      weekdayIndex: dow,
      weekday: WEEKDAYS[dow],
      forecast: point,
      lower,
      upper,
    });
  }

  return {
    horizonDays: horizon,
    historyDays: n,
    level: Math.round(level * 100) / 100,
    slope: Math.round(trend.slope * 100) / 100,
    seasonalIndices: WEEKDAYS.reduce((acc, name, dow) => {
      acc[name] = {
        index: Math.round(indices[dow].index * 1000) / 1000,
        samples: indices[dow].samples,
      };
      return acc;
    }, {}),
    weights: opts.weights,
    confidenceZ: opts.z,
    points,
  };
}

/**
 * Inventory cover plan from the daily usage series of ONE stock-keeping unit.
 *
 * @param {number[]|Array<{date: string, value: number}>} usageSeries daily usage (units, not money)
 * @param {number} currentStock units on hand
 * @param {number} [leadTimeDays] supplier lead time
 * @param {{horizonDays?: number, z?: number}} [options]
 */
function forecastInventory(usageSeries, currentStock, leadTimeDays = 7, options = {}) {
  const opts = { horizonDays: 14, z: DEFAULT_Z, ...options };
  const { values, dates } = normalizeHistory(usageSeries);
  const stock = Math.max(0, Number(currentStock) || 0);
  const leadTime = Math.max(0, Math.floor(Number(leadTimeDays) || 0));
  const horizon = Math.max(1, Math.floor(Number(opts.horizonDays) || 14));

  const recent = values.slice(-14);
  const avgDailyUsage = Math.round(mean(recent) * 100) / 100;
  const usageSigma = standardDeviation(recent);
  const safetyStock = Math.ceil(opts.z * usageSigma * Math.sqrt(leadTime));

  const cover = avgDailyUsage > 0 ? stock / avgDailyUsage : null;
  const daysOfCover = cover === null ? null : Math.round(cover * 10) / 10;
  const reorderInDays = cover === null ? null : Math.max(0, Math.ceil(cover - leadTime));

  const reference = dates ? dates[dates.length - 1] : utcToday();
  const targetQuantity =
    avgDailyUsage > 0 ? Math.ceil(avgDailyUsage * (leadTime + horizon)) + safetyStock : 0;
  const suggestedReorderQty = Math.max(0, targetQuantity - stock);

  return {
    avgDailyUsage,
    safetyStock,
    daysOfCover,
    runOutDate: cover === null ? null : toIsoDay(addDays(reference, Math.floor(cover))),
    reorderInDays,
    reorderDate: reorderInDays === null ? null : toIsoDay(addDays(reference, reorderInDays)),
    horizonDays: horizon,
    suggestedReorderQty,
    reorderNeeded: reorderInDays !== null && (reorderInDays === 0 || suggestedReorderQty > 0),
  };
}

/**
 * Staff plan derived from a sales series.
 *
 * @param {number[]|Array<{date: string, value: number}>} salesSeries sales in MINOR units
 * @param {{
 *   horizonDays?: number,
 *   salesPerStaffHour?: number,   // major units one staff hour is expected to serve
 *   currency?: string,
 *   shiftHours?: number,
 *   minStaff?: number,
 *   parts?: Array<{label: string, share: number}>,
 * }} [config]
 */
function forecastStaffNeed(salesSeries, config = {}) {
  const opts = {
    horizonDays: 7,
    salesPerStaffHour: 1000,
    currency: "INR",
    shiftHours: 8,
    minStaff: 1,
    parts: DEFAULT_PARTS,
    ...config,
  };
  const perStaffHourMinor = Math.max(1, money.toMinor(opts.salesPerStaffHour, opts.currency));
  const shiftHours = Math.max(0.5, Number(opts.shiftHours) || 8);
  const minStaff = Math.max(0, Math.floor(Number(opts.minStaff) || 0));

  const forecast = forecastSales(salesSeries, opts.horizonDays);
  const days = forecast.points.map((point) => {
    const staffHours = Math.round((point.forecast / perStaffHourMinor) * 10) / 10;
    const headcount = Math.max(minStaff, Math.ceil(staffHours / shiftHours));
    const parts = (opts.parts || []).map((part) => {
      const partHours = Math.round(staffHours * (Number(part.share) || 0) * 10) / 10;
      return {
        label: part.label,
        hours: partHours,
        headcount: Math.ceil(partHours / shiftHours),
      };
    });
    return {
      date: point.date,
      weekday: point.weekday,
      forecast: point.forecast,
      staffHours,
      headcount,
      parts,
    };
  });

  return {
    horizonDays: forecast.horizonDays,
    salesPerStaffHourMinor: perStaffHourMinor,
    shiftHours,
    days,
    peakHeadcount: days.reduce((peak, day) => Math.max(peak, day.headcount), 0),
    totalStaffHours: Math.round(days.reduce((sum, day) => sum + day.staffHours, 0) * 10) / 10,
  };
}

module.exports = {
  WEEKDAYS,
  forecastSales,
  forecastInventory,
  forecastStaffNeed,
  normalizeHistory,
  linearTrend,
  standardDeviation,
  weekdayIndices,
  toIsoDay,
  parseIsoDay,
  addDays,
};

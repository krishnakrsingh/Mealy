"use strict";
/**
 * Kitchen analytics, station throughput, and dish tally queries.
 * Extracted from ../kot.service.js (no logic change).
 */
const { summarizePrepTimes } = require("./pure");

function db() {
  return require("../../db/pool");
}

async function getAnalytics(tenantId, options = {}) {
  const { query } = db();
  const params = [tenantId];
  const clauses = ["kb.tenant_id = ?"];
  if (options.stationId) {
    clauses.push("kb.station_id = ?");
    params.push(options.stationId);
  }
  if (options.from) {
    clauses.push("kb.sent_at >= ?");
    params.push(options.from);
  }
  if (options.to) {
    clauses.push("kb.sent_at <= ?");
    params.push(options.to);
  }

  const rows = await query(
    `SELECT kb.station_id, ks.name AS station_name, ks.color AS station_color,
            COUNT(*) AS total,
            SUM(kb.status = 'ready') AS ready_count,
            SUM(kb.status = 'served') AS served_count,
            SUM(kb.status = 'cancelled') AS cancelled_count,
            SUM(kb.status = 'recalled') AS recalled_count,
            AVG(CASE WHEN kb.ready_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, kb.sent_at, kb.ready_at) END) AS avg_prep_seconds,
            MIN(CASE WHEN kb.ready_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, kb.sent_at, kb.ready_at) END) AS min_prep_seconds,
            MAX(CASE WHEN kb.ready_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, kb.sent_at, kb.ready_at) END) AS max_prep_seconds,
            AVG(CASE WHEN kb.served_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, kb.sent_at, kb.served_at) END) AS avg_total_seconds
       FROM kot_batches kb
       JOIN kitchen_stations ks ON ks.id = kb.station_id AND ks.tenant_id = kb.tenant_id
      WHERE ${clauses.join(" AND ")}
      GROUP BY kb.station_id, ks.name, ks.color
      ORDER BY kb.station_id ASC`,
    params
  );

  const overall = rows.reduce(
    (acc, row) => {
      acc.total += Number(row.total) || 0;
      const prep = Number(row.avg_prep_seconds);
      if (Number.isFinite(prep)) {
        acc.prepSum += prep * (Number(row.total) || 0);
        acc.prepCount += Number(row.total) || 0;
      }
      return acc;
    },
    { total: 0, prepSum: 0, prepCount: 0 }
  );

  // p50 / p95 per station: list each completed ticket's prep time and reduce
  // in JS so every MySQL version supports it (no window functions needed).
  let percentileMap = new Map();
  try {
    const ticketClauses = [...clauses, "kb.tenant_id = ?", "kb.ready_at IS NOT NULL", "kb.sent_at IS NOT NULL"];
    const ticketParams = [...params, tenantId];
    const ticketRows = await query(
      `SELECT kb.station_id, TIMESTAMPDIFF(SECOND, kb.sent_at, kb.ready_at) AS prep_seconds
         FROM kot_batches kb
        WHERE ${ticketClauses.join(" AND ")}
        ORDER BY kb.station_id ASC, prep_seconds ASC`,
      ticketParams
    );
    for (const ticket of ticketRows) {
      const key = Number(ticket.station_id);
      if (!percentileMap.has(key)) percentileMap.set(key, []);
      const value = Number(ticket.prep_seconds);
      if (Number.isFinite(value) && value >= 0) percentileMap.get(key).push(value);
    }
  } catch (error) {
    // Percentiles are best-effort; aggregates above still describe the window.
    percentileMap = new Map();
  }

  return {
    stations: rows.map((row) => {
      const summary = summarizePrepTimes(percentileMap.get(Number(row.station_id)));
      return {
        ...row,
        total: Number(row.total) || 0,
        ready_count: Number(row.ready_count) || 0,
        served_count: Number(row.served_count) || 0,
        cancelled_count: Number(row.cancelled_count) || 0,
        recalled_count: Number(row.recalled_count) || 0,
        avg_prep_seconds: row.avg_prep_seconds === null ? null : Math.round(Number(row.avg_prep_seconds)),
        min_prep_seconds: row.min_prep_seconds === null ? null : Number(row.min_prep_seconds),
        max_prep_seconds: row.max_prep_seconds === null ? null : Number(row.max_prep_seconds),
        p50_prep_seconds: summary.count ? summary.p50 : null,
        p95_prep_seconds: summary.count ? summary.p95 : null,
        completed_count: summary.count,
      };
    }),
    total_tickets: overall.total,
    avg_prep_seconds: overall.prepCount ? Math.round(overall.prepSum / overall.prepCount) : null,
  };
}

/**
 * Station throughput for a window: completed-ticket count + avg + p50 + p95
 * prep seconds per station, plus the live pending backlog.
 *
 * @param {number} tenantId
 * @param {object} [options]
 * @param {number} [options.stationId]
 * @param {string} [options.from] inclusive lower bound (defaults to month start)
 * @param {string} [options.to]   inclusive upper bound
 * @param {number} [options.windowHours] rolling window when `from` is omitted
 */
async function getStationThroughput(tenantId, options = {}) {
  const { query } = db();
  const params = [tenantId];
  const clauses = ["kb.tenant_id = ?", "kb.ready_at IS NOT NULL", "kb.sent_at IS NOT NULL"];
  if (options.stationId) {
    clauses.push("kb.station_id = ?");
    params.push(options.stationId);
  }
  let from = options.from;
  if (!from && options.windowHours) {
    from = new Date(Date.now() - Number(options.windowHours) * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");
  }
  if (!from) {
    const now = new Date();
    from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01 00:00:00`;
  }
  clauses.push("kb.sent_at >= ?");
  params.push(from);
  if (options.to) {
    clauses.push("kb.sent_at <= ?");
    params.push(options.to);
  }

  const rows = await query(
    `SELECT kb.station_id, ks.name AS station_name, ks.color AS station_color,
            TIMESTAMPDIFF(SECOND, kb.sent_at, kb.ready_at) AS prep_seconds
       FROM kot_batches kb
       JOIN kitchen_stations ks ON ks.id = kb.station_id AND ks.tenant_id = kb.tenant_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY kb.station_id ASC, prep_seconds ASC`,
    params
  );

  const pendingRows = await query(
    `SELECT station_id, COUNT(*) AS pending_count
       FROM kot_batches
      WHERE tenant_id = ? AND status IN ('pending','preparing')
      GROUP BY station_id`,
    [tenantId]
  );
  const pendingMap = new Map(
    pendingRows.map((row) => [Number(row.station_id), Number(row.pending_count) || 0])
  );

  const grouped = new Map();
  for (const row of rows) {
    const key = Number(row.station_id);
    if (!grouped.has(key)) {
      grouped.set(key, {
        station_id: key,
        station_name: row.station_name || null,
        station_color: row.station_color || null,
        values: [],
      });
    }
    const value = Number(row.prep_seconds);
    if (Number.isFinite(value) && value >= 0) grouped.get(key).values.push(value);
  }

  const stations = [...grouped.values()]
    .map((entry) => {
      const summary = summarizePrepTimes(entry.values);
      return {
        station_id: entry.station_id,
        station_name: entry.station_name,
        station_color: entry.station_color,
        count: summary.count,
        avg_prep_seconds: summary.avg,
        p50_prep_seconds: summary.p50,
        p95_prep_seconds: summary.p95,
        min_prep_seconds: summary.min,
        max_prep_seconds: summary.max,
        pending_count: pendingMap.get(entry.station_id) || 0,
      };
    })
    .sort((a, b) => a.station_id - b.station_id);

  // Stations with open backlog but no completions in the window still show up.
  for (const [stationId, pending] of pendingMap.entries()) {
    if (!stations.some((station) => station.station_id === stationId)) {
      stations.push({
        station_id: stationId,
        station_name: null,
        station_color: null,
        count: 0,
        avg_prep_seconds: null,
        p50_prep_seconds: null,
        p95_prep_seconds: null,
        min_prep_seconds: null,
        max_prep_seconds: null,
        pending_count: pending,
      });
    }
  }

  return {
    from,
    to: options.to || null,
    stations: stations.sort((a, b) => a.station_id - b.station_id),
  };
}

/**
 * "All dishes" tally for the kitchen.
 * @param {number} tenantId
 * @param {object} [options]
 */
async function getDishTally(tenantId, options = {}) {
  const { query } = db();
  const params = [tenantId];
  const clauses = ["kb.tenant_id = ?", "kb.status <> 'cancelled'"];

  if (options.from) {
    clauses.push("kb.sent_at >= ?");
    params.push(options.from);
  }
  if (options.to) {
    clauses.push("kb.sent_at <= ?");
    params.push(options.to);
  }
  if (options.stationId) {
    clauses.push("kb.station_id = ?");
    params.push(options.stationId);
  }

  const rows = await query(
    `SELECT kbi.menu_item_id, kbi.title, kbi.variant_title,
            SUM(kbi.quantity) AS total_quantity,
            COUNT(DISTINCT kb.id) AS ticket_count,
            SUM(kbi.status = 'ready') AS ready_count,
            SUM(kbi.status = 'served') AS served_count
       FROM kot_batch_items kbi
       JOIN kot_batches kb ON kb.id = kbi.batch_id AND kb.tenant_id = kbi.tenant_id
      WHERE ${clauses.join(" AND ")}
      GROUP BY kbi.menu_item_id, kbi.title, kbi.variant_title
      ORDER BY total_quantity DESC, kbi.title ASC`,
    params
  );

  return rows.map((row) => ({
    menu_item_id: row.menu_item_id,
    title: row.title,
    variant_title: row.variant_title,
    total_quantity: Number(row.total_quantity) || 0,
    ticket_count: Number(row.ticket_count) || 0,
    ready_count: Number(row.ready_count) || 0,
    served_count: Number(row.served_count) || 0,
  }));
}

module.exports = { getAnalytics, getStationThroughput, getDishTally };

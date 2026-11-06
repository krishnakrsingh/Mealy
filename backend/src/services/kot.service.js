/**
 * Kitchen order tickets (KOT).
 *
 * Firing an order to the kitchen splits its items by station and creates one
 * KOT batch (ticket) per station. Each batch gets a per-station, per-business
 * -day KOT number backed by a row-locked counter in `kot_sequences`.
 *
 * Lifecycle: pending -> preparing -> ready -> served, plus `cancelled` and
 * `recalled` (recall of a completed ticket).
 *
 * The DB layer is required lazily so the pure lifecycle helpers below stay
 * unit-testable without a MySQL driver present.
 */

const { AppError } = require("../utils/errors");
const events = require("./events.service");
const stationService = require("./station.service");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

const KOT_STATUSES = ["pending", "preparing", "ready", "served", "cancelled", "recalled"];

/** Allowed status transitions. */
const KOT_TRANSITIONS = {
  pending: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["served", "cancelled", "recalled"],
  served: ["recalled"],
  cancelled: ["recalled"],
  recalled: [],
};

/** Statuses that still occupy a kitchen slot. */
const OPEN_STATUSES = ["pending", "preparing"];

/**
 * Pure: derive the send state of items routed to a station.
 *
 * - `made_on_send` stations (bar / pre-made counters) consider the item
 *   prepared the moment the KOT is fired: batch + items are created "ready",
 *   ready_at == sent_at, and the ticket NEVER sits in the preparing queue.
 * - `holds_items` stations (pass / expo) keep the order items uncompleted
 *   ("held") until the waiter collects — collection is the "served" bump.
 *
 * @param {object|number} station station row or 0/1 flag for made_on_send
 * @param {boolean} [holdsItems] holds_items flag (when passing a bare flag)
 * @returns {{kotStatus: "pending"|"ready", itemStatus: "pending"|"ready", orderItemStatus: "preparing"|"completed"|"held", readyAtEqualsSentAt: boolean, inPreparingQueue: boolean, held: boolean}}
 */
function deriveSendState(station, holdsItems) {
  const row = typeof station === "object" && station !== null ? station : {};
  const madeOnSend =
    typeof station === "object" ? Number(station.made_on_send) === 1 : Number(station) === 1;
  const holds =
    typeof station === "object" ? Number(station.holds_items) === 1 : holdsItems === true;

  if (madeOnSend) {
    return {
      kotStatus: "ready",
      itemStatus: "ready",
      orderItemStatus: holds ? "held" : "completed",
      readyAtEqualsSentAt: true,
      inPreparingQueue: false,
      held: holds,
    };
  }

  return {
    kotStatus: "pending",
    itemStatus: "pending",
    orderItemStatus: "preparing",
    readyAtEqualsSentAt: false,
    inPreparingQueue: true,
    held: holds,
  };
}

/**
 * Pure: would a batch with this status appear in the "preparing" queue?
 * Made-on-send tickets jump straight to ready, so they must never surface
 * there.
 */
function isInPreparingQueue(status, station) {
  if (status === "preparing") return true;
  return status === "pending" && !(station && Number(station.made_on_send) === 1);
}

/**
 * Pure: is a status transition allowed?
 * @param {string} from
 * @param {string} to
 */
function canTransition(from, to) {
  if (!KOT_STATUSES.includes(from) || !KOT_STATUSES.includes(to)) return false;
  if (from === to) return true;
  return (KOT_TRANSITIONS[from] || []).includes(to);
}

/**
 * Pure: apply a status change and return the timestamp columns to write.
 *
 * @param {object} batch current batch (snake_case columns)
 * @param {string} to next status
 * @param {Date|string} [now]
 * @returns {{status: string, started_at: any, ready_at: any, served_at: any, cancelled_at: any, recalled_at: any}}
 */
function applyStatusChange(batch, to, now) {
  const stamp = now || new Date();
  const current = batch || {};
  const next = {
    status: to,
    started_at: current.started_at || null,
    ready_at: current.ready_at || null,
    served_at: current.served_at || null,
    cancelled_at: current.cancelled_at || null,
    recalled_at: current.recalled_at || null,
  };

  if (to === "preparing" && !next.started_at) next.started_at = stamp;
  if (to === "ready") {
    if (!next.started_at) next.started_at = stamp;
    next.ready_at = stamp;
  }
  if (to === "served") {
    if (!next.started_at) next.started_at = stamp;
    if (!next.ready_at) next.ready_at = stamp;
    next.served_at = stamp;
  }
  if (to === "cancelled") next.cancelled_at = stamp;
  if (to === "recalled") next.recalled_at = stamp;

  return next;
}

/**
 * Pure: build the human readable KOT number.
 * @param {string} stationCode
 * @param {string|Date} businessDate
 * @param {number} sequence
 */
function formatKotNumber(stationCode, businessDate, sequence) {
  const code = String(stationCode || "KOT").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const date = businessDate instanceof Date ? businessDate : new Date(businessDate);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${code}-${y}${m}${d}-${String(sequence).padStart(3, "0")}`;
}

/**
 * Pure: elapsed seconds between two timestamps.
 */
function secondsBetween(from, to) {
  if (!from || !to) return null;
  const start = from instanceof Date ? from.getTime() : new Date(from).getTime();
  const end = to instanceof Date ? to.getTime() : new Date(to).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / 1000));
}

/**
 * Pure: wait level of a ticket against the configured thresholds.
 * @param {number|null} elapsedSeconds
 * @param {number} warnMinutes
 * @param {number} criticalMinutes
 * @returns {"normal"|"warn"|"critical"}
 */
function waitLevel(elapsedSeconds, warnMinutes = 10, criticalMinutes = 20) {
  if (elapsedSeconds === null || elapsedSeconds === undefined) return "normal";
  const minutes = elapsedSeconds / 60;
  if (minutes >= criticalMinutes) return "critical";
  if (minutes >= warnMinutes) return "warn";
  return "normal";
}

/** Default cap on open tickets per station before new fires are held. */
const DEFAULT_MAX_TICKETS_PER_STATION = 50;
/** Fallback prep estimate (seconds) when a station has no completed history. */
const DEFAULT_AVG_PREP_SECONDS = 300;

/**
 * Pure: nearest-rank percentile of an ascending-sorted list.
 * @param {number[]} sorted
 * @param {number} p 0-100
 */
function percentile(sorted, p) {
  if (!sorted || !sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[index];
}

/**
 * Pure: summarise a list of prep times (seconds) into count + avg + p50 + p95.
 */
function summarizePrepTimes(values) {
  const sorted = (values || [])
    .filter((value) => Number.isFinite(Number(value)))
    .map(Number)
    .sort((a, b) => a - b);
  if (!sorted.length) {
    return { count: 0, avg: null, p50: null, p95: null, min: null, max: null };
  }
  const avg = Math.round(sorted.reduce((sum, v) => sum + v, 0) / sorted.length);
  return {
    count: sorted.length,
    avg,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

/**
 * Pure: should a new fire be held because the station is at its cap?
 */
function shouldHoldTicket(openCount, limit) {
  const cap = Number(limit) || DEFAULT_MAX_TICKETS_PER_STATION;
  return Number(openCount || 0) >= cap;
}

/** Pure: resolve the throttle cap from options / env / default. */
function resolveThrottleLimit(options = {}) {
  const fromOption = options.maxTicketsPerStation ?? options.max_tickets_per_station;
  if (Number.isInteger(fromOption) && fromOption > 0) return fromOption;
  const env = Number(process.env.KOT_MAX_TICKETS_PER_STATION);
  if (Number.isInteger(env) && env > 0) return env;
  return DEFAULT_MAX_TICKETS_PER_STATION;
}

/**
 * Pure: promised-ready estimate = now + own prep + backlog (pending x avg).
 * @returns {{promised_ready_at: Date, eta_seconds: number, eta_minutes: number}}
 */
function computePromisedReadyAt({ now, prepSecondsTotal, pendingCount = 0, avgPrepSeconds } = {}) {
  const base = now instanceof Date ? now : new Date(now ?? Date.now());
  const own = Math.max(0, Math.round(Number(prepSecondsTotal) || 0));
  const pending = Math.max(0, Number(pendingCount) || 0);
  let avg = Number(avgPrepSeconds);
  if (!Number.isFinite(avg) || avg <= 0) avg = own > 0 ? own : DEFAULT_AVG_PREP_SECONDS;
  avg = Math.round(avg);
  const etaSeconds = own > 0 || pending > 0 ? own + pending * avg : avg;
  const at = new Date(base.getTime() + etaSeconds * 1000);
  return {
    promised_ready_at: at,
    eta_seconds: etaSeconds,
    eta_minutes: Math.max(1, Math.ceil(etaSeconds / 60)),
  };
}

/**
 * Count open (pending+preparing) tickets for a station, pool- or conn-aware.
 */
async function countOpenTickets(runner, tenantId, stationId) {
  const rows = await stationService.runQuery(
    runner,
    `SELECT COUNT(*) AS open_count FROM kot_batches
      WHERE tenant_id = ? AND station_id = ? AND status IN ('pending','preparing')`,
    [tenantId, stationId]
  );
  return Number(rows[0]?.open_count || 0);
}

/** Recent average prep seconds for a station (null when no history). */
async function stationAvgPrepSeconds(runner, tenantId, stationId, limit = 50) {
  const rows = await stationService.runQuery(
    runner,
    `SELECT TIMESTAMPDIFF(SECOND, sent_at, ready_at) AS prep_seconds
       FROM kot_batches
      WHERE tenant_id = ? AND station_id = ? AND ready_at IS NOT NULL AND sent_at IS NOT NULL
      ORDER BY sent_at DESC LIMIT ?`,
    [tenantId, stationId, limit]
  );
  const values = rows
    .map((row) => Number(row.prep_seconds))
    .filter((value) => Number.isFinite(value) && value >= 0);
  if (!values.length) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/**
 * Resolve the business day of the tenant (open business day, else today).
 * @param {object} conn transaction connection
 * @param {number} tenantId
 */
async function resolveBusinessDate(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT business_date
       FROM business_days
      WHERE tenant_id = ? AND status = 'open'
      ORDER BY business_date DESC
      LIMIT 1`,
    [tenantId]
  );
  if (rows.length) return rows[0].business_date;
  const [today] = await conn.query("SELECT CURDATE() AS d");
  return today[0].d;
}

/**
 * Allocate the next KOT number for a station inside the current transaction.
 * The counter row is locked (INSERT ... ON DUPLICATE KEY UPDATE + FOR UPDATE)
 * so two concurrent fires cannot take the same number.
 */
async function allocateKotNumber(conn, tenantId, stationId, stationCode, businessDate) {
  await conn.query(
    `INSERT INTO kot_sequences (tenant_id, station_id, business_date, sequence_no)
     VALUES (?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE sequence_no = sequence_no + 1`,
    [tenantId, stationId, businessDate]
  );
  const [rows] = await conn.query(
    `SELECT sequence_no
       FROM kot_sequences
      WHERE tenant_id = ? AND station_id = ? AND business_date = ?
      FOR UPDATE`,
    [tenantId, stationId, businessDate]
  );
  let sequence = Number(rows[0].sequence_no) || 1;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const number = formatKotNumber(stationCode, businessDate, sequence);
    const [dupes] = await conn.query(
      `SELECT id FROM kot_batches WHERE tenant_id = ? AND kot_number = ? LIMIT 1 FOR UPDATE`,
      [tenantId, number]
    );
    if (!dupes.length) return number;
    sequence += 1;
    await conn.query(
      `UPDATE kot_sequences SET sequence_no = ? WHERE tenant_id = ? AND station_id = ? AND business_date = ?`,
      [sequence, tenantId, stationId, businessDate]
    );
  }
  throw AppError.conflict("KOT_NUMBER_EXHAUSTED", "Could not allocate a KOT number, please retry");
}

/**
 * Fire an order to the kitchen: split the items by station, create one KOT
 * batch per station and queue a KOT print job for every station that has a
 * printer configured.
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @param {object} [options]
 * @param {"normal"|"rush"} [options.priority="normal"]
 * @param {Array<number>} [options.stationIds] restrict to these stations
 * @param {string} [options.notes]
 * @param {string} [options.createdBy]
 * @param {boolean} [options.print=true] queue the KOT print jobs
 * @returns {Promise<{batches: Array, skipped: Array}>}
 */
async function fireOrderToKitchen(tenantId, orderId, options = {}) {
  const { withTransaction } = db();
  const priority = options.priority === "rush" ? "rush" : "normal";
  const onlyStations = (options.stationIds || []).map(Number).filter(Boolean);

  const created = await withTransaction(async (conn) => {
    const [orderRows] = await conn.query(
      `SELECT id, token_no, date, delivery_type, customer_type, customer_id, table_id, status
         FROM orders
        WHERE id = ? AND tenant_id = ?`,
      [orderId, tenantId]
    );
    if (!orderRows.length) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");
    const order = orderRows[0];

    const [itemRows] = await conn.query(
      `SELECT oi.id, oi.item_id, oi.variant_id, oi.quantity, oi.status, oi.notes, oi.addons, oi.price,
              mi.title, mi.category, miv.title AS variant_title
         FROM order_items oi
         LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
         LEFT JOIN menu_item_variants miv ON miv.id = oi.variant_id AND miv.tenant_id = oi.tenant_id
        WHERE oi.order_id = ? AND oi.tenant_id = ? AND oi.status <> 'cancelled'
        ORDER BY oi.id ASC`,
      [orderId, tenantId]
    );
    if (!itemRows.length) {
      throw AppError.badRequest("ORDER_HAS_NO_ITEMS", "Order has no items that can be fired to the kitchen");
    }

    const businessDate = await resolveBusinessDate(conn, tenantId);

    // The station router works on `menu_item_id`; order_items expose `item_id`.
    const routableItems = itemRows.map((row) => ({ ...row, menu_item_id: row.item_id }));

    const { routed, defaults } = await stationService.resolveRoutingForItems(
      tenantId,
      routableItems,
      conn
    );

    const groups = stationService
      .groupItemsByStation(routableItems, routed)
      .filter((group) => !onlyStations.length || onlyStations.includes(group.stationId));

    if (!groups.length) {
      throw AppError.badRequest(
        "NO_STATION_ROUTE",
        "No kitchen station is configured for these dishes. Create a station or assign a route."
      );
    }

    const stationIds = groups.map((group) => group.stationId);
    const placeholders = stationIds.map(() => "?").join(",");
    const [stationRows] = await conn.query(
      `SELECT id, name, code, color, is_bar, made_on_send, holds_items, is_default, is_active
         FROM kitchen_stations
        WHERE tenant_id = ? AND id IN (${placeholders})`,
      [tenantId, ...stationIds]
    );
    const stationMap = new Map(stationRows.map((row) => [Number(row.id), row]));

    const now = new Date();
    const batches = [];
    const skipped = [];

    // Resolve addon titles once - order_items only stores addon ids.
    const addonIds = new Set();
    for (const item of itemRows) {
      for (const id of parseAddonIds(item.addons)) {
        const numeric = Number(id);
        if (Number.isInteger(numeric) && numeric > 0) addonIds.add(numeric);
      }
    }
    const addonTitles = new Map();
    if (addonIds.size) {
      const addonPlaceholders = [...addonIds].map(() => "?").join(",");
      const [addonRows] = await conn.query(
        `SELECT id, title FROM menu_item_addons WHERE tenant_id = ? AND id IN (${addonPlaceholders})`,
        [tenantId, ...addonIds]
      );
      for (const row of addonRows) addonTitles.set(Number(row.id), row.title);
    }
    const titlesFor = (value) =>
      parseAddonIds(value).map((id) => addonTitles.get(Number(id)) || String(id));

    for (const group of groups) {
      const station = stationMap.get(group.stationId);
      if (!station || !Number(station.is_active)) {
        skipped.push({ stationId: group.stationId, reason: "station_inactive" });
        continue;
      }

      const kotNumber = await allocateKotNumber(
        conn,
        tenantId,
        station.id,
        station.code,
        businessDate
      );

      const sendState = deriveSendState(station);
      const status = sendState.kotStatus;
      // Throttling (FEA-03): made_on_send tickets never occupy the preparing
      // queue, so only normal stations can be held. A held fire still creates
      // its KOT batch, but its order items stay "held" (uses the existing
      // order_items 'held' enum — no schema change), no print job is queued,
      // and the batch is flagged throttled until the station drains.
      const openCount = await countOpenTickets(conn, tenantId, station.id);
      const throttleLimit = resolveThrottleLimit(options);
      const held = !sendState.readyAtEqualsSentAt && shouldHoldTicket(openCount, throttleLimit);
      const avgPrep = await stationAvgPrepSeconds(conn, tenantId, station.id);
      const eta = computePromisedReadyAt({
        now,
        prepSecondsTotal: group.prepSecondsTotal,
        pendingCount: openCount,
        avgPrepSeconds: avgPrep,
      });
      const startedAt = held ? null : sendState.readyAtEqualsSentAt ? now : null;
      const readyAt = held ? null : sendState.readyAtEqualsSentAt ? now : null;

      const [insert] = await conn.query(
        `INSERT INTO kot_batches
           (tenant_id, outlet_id, order_id, station_id, kot_number, status, priority, notes,
            sent_at, started_at, ready_at, business_date, station_code, item_count,
            prep_seconds_total, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          order.outlet_id || null,
          order.id,
          station.id,
          kotNumber,
          status,
          priority,
          options.notes || null,
          now,
          startedAt,
          readyAt,
          businessDate,
          station.code,
          group.items.length,
          group.prepSecondsTotal,
          options.createdBy || null,
        ]
      );
      const batchId = insert.insertId;

      for (const item of group.items) {
        await conn.query(
          `INSERT INTO kot_batch_items
             (tenant_id, batch_id, order_item_id, menu_item_id, title, variant_title, quantity,
              notes, addons, status, prep_seconds_estimate, started_at, ready_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tenantId,
            batchId,
            item.id,
            item.item_id,
            item.title || "Item",
            item.variant_title || null,
            Number(item.quantity) || 1,
            item.notes || null,
            JSON.stringify(titlesFor(item.addons)),
            sendState.itemStatus,
            item.prepSeconds || null,
            startedAt,
            readyAt,
          ]
        );

        const orderItemStatus = held
          ? "held"
          : sendState.orderItemStatus === "held"
            ? "preparing"
            : sendState.orderItemStatus;
        await conn.query(
          `UPDATE order_items SET status = ? WHERE id = ? AND tenant_id = ?`,
          [orderItemStatus, item.id, tenantId]
        );
      }

      batches.push({
        id: batchId,
        order_id: order.id,
        station_id: station.id,
        station_name: station.name,
        station_code: station.code,
        kot_number: kotNumber,
        status,
        priority,
        held,
        throttled: held,
        throttle_limit: throttleLimit,
        pending_before: openCount,
        avg_prep_seconds: avgPrep,
        promised_ready_at: eta.promised_ready_at,
        eta_seconds: eta.eta_seconds,
        eta_minutes: eta.eta_minutes,
        business_date: businessDate,
        sent_at: now,
        started_at: startedAt,
        ready_at: readyAt,
        item_count: group.items.length,
        prep_seconds_total: group.prepSecondsTotal,
        items: group.items.map((item) => ({
          order_item_id: item.id,
          menu_item_id: item.item_id,
          title: item.title,
          variant_title: item.variant_title,
          quantity: item.quantity,
          notes: item.notes,
          addons: titlesFor(item.addons),
          prep_seconds_estimate: item.prepSeconds || null,
        })),
      });
    }

    if (!batches.length) {
      throw AppError.badRequest("NO_STATION_ROUTE", "No active kitchen station could accept this order");
    }

    return { batches, order, skipped, defaults };
  });

  for (const batch of created.batches) {
    events.emit("kot.created", {
      tenant_id: tenantId,
      batch_id: batch.id,
      order_id: batch.order_id,
      station_id: batch.station_id,
      station_name: batch.station_name,
      kot_number: batch.kot_number,
      priority: batch.priority,
      status: batch.status,
      held: Boolean(batch.held),
      promised_ready_at: batch.promised_ready_at,
      sent_at: batch.sent_at,
    });
    if (batch.held) {
      events.emit("kot.held", {
        tenant_id: tenantId,
        batch_id: batch.id,
        order_id: batch.order_id,
        station_id: batch.station_id,
        station_name: batch.station_name,
        kot_number: batch.kot_number,
        throttle_limit: batch.throttle_limit,
        pending_before: batch.pending_before,
        promised_ready_at: batch.promised_ready_at,
      });
    }
  }

  // Multi-stage prep workflow (opt-in): seed stage rows only when the station
  // has a stage route. Failures never block the fire path. Held (throttled)
  // tickets are excluded until the station drains.
  try {
    const prepStages = require("./prep_stage.service");
    await prepStages.seedBatchStages(
      tenantId,
      created.batches.filter((batch) => !batch.held)
    );
  } catch (error) {
    console.error("[kot] prep stage seeding failed:", error.message);
  }

  if (options.print !== false) {
    try {
      const printJobService = require("./print_job.service");
      for (const batch of created.batches) {
        if (batch.held) continue;
        await printJobService.queueKotPrint(tenantId, batch, {
          createdBy: options.createdBy,
          priority: batch.priority,
        });
      }
    } catch (error) {
      console.error("[kot] failed to queue KOT print jobs:", error.message);
    }
  }

  return { batches: created.batches, skipped: created.skipped };
}

/**
 * Parse the JSON addon id list stored on order_items.
 * @param {string|Array|null} value
 * @returns {Array}
 */
function parseAddonIds(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

/**
 * List KOT batches for the KDS board.
 *
 * @param {number} tenantId
 * @param {object} [filters]
 * @param {number} [filters.stationId]
 * @param {Array<string>} [filters.status]
 * @param {number} [filters.limit=200]
 * @param {boolean} [filters.includeClosed=false] include served/cancelled/recalled
 */
async function listBatches(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  const clauses = ["kb.tenant_id = ?"];

  if (filters.stationId) {
    clauses.push("kb.station_id = ?");
    params.push(filters.stationId);
  }

  const statuses = Array.isArray(filters.status) && filters.status.length
    ? filters.status.filter((status) => KOT_STATUSES.includes(status))
    : OPEN_STATUSES.concat(["ready"]);

  if (!filters.includeClosed) {
    clauses.push(`kb.status IN (${statuses.map(() => "?").join(",")})`);
    params.push(...statuses);
  } else if (Array.isArray(filters.status) && filters.status.length) {
    clauses.push(`kb.status IN (${statuses.map(() => "?").join(",")})`);
    params.push(...statuses);
  }

  if (filters.from) {
    clauses.push("kb.sent_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    clauses.push("kb.sent_at <= ?");
    params.push(filters.to);
  }

  const limit = Math.min(Number(filters.limit) || 200, 500);
  params.push(limit);

  const rows = await query(
    `SELECT kb.id, kb.order_id, kb.station_id, kb.kot_number, kb.status, kb.priority, kb.notes,
            kb.sent_at, kb.started_at, kb.ready_at, kb.served_at, kb.cancelled_at, kb.recalled_at,
            kb.business_date, kb.station_code, kb.item_count, kb.prep_seconds_total,
            ks.name AS station_name, ks.code AS station_code_name, ks.color AS station_color,
            ks.is_bar, ks.made_on_send,
            o.token_no, o.delivery_type, o.customer_type, o.customer_id,
            c.name AS customer_name, st.table_title, st.floor
       FROM kot_batches kb
       JOIN kitchen_stations ks ON ks.id = kb.station_id AND ks.tenant_id = kb.tenant_id
       LEFT JOIN orders o ON o.id = kb.order_id AND o.tenant_id = kb.tenant_id
       LEFT JOIN customers c ON c.tenant_id = kb.tenant_id AND c.phone = o.customer_id
       LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = kb.tenant_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY kb.priority = 'rush' DESC, kb.sent_at ASC
      LIMIT ?`,
    params
  );

  if (!rows.length) return [];

  const batchIds = rows.map((row) => Number(row.id));
  const placeholders = batchIds.map(() => "?").join(",");
  const itemRows = await query(
    `SELECT id, batch_id, order_item_id, menu_item_id, title, variant_title, quantity, notes,
            addons, status, prep_seconds_estimate, started_at, ready_at, served_at
       FROM kot_batch_items
      WHERE tenant_id = ? AND batch_id IN (${placeholders})
      ORDER BY id ASC`,
    [tenantId, ...batchIds]
  );

  const itemsByBatch = new Map();
  for (const row of itemRows) {
    const key = Number(row.batch_id);
    if (!itemsByBatch.has(key)) itemsByBatch.set(key, []);
    itemsByBatch.get(key).push({
      ...row,
      addons: parseAddonIds(row.addons),
    });
  }

  const settings = await getDisplaySettings(tenantId, filters.stationId || null);

  // Derived promised_ready_at per ticket: closed tickets use the actual
  // ready time; open tickets are queued behind earlier open tickets on the
  // same station (position-in-queue x own prep estimate). No column needed.
  const queuePosition = new Map();
  return rows.map((row) => {
    const elapsed = secondsBetween(row.sent_at, new Date());
    let promisedReadyAt = null;
    let etaSeconds = null;
    if (row.ready_at) {
      promisedReadyAt = row.ready_at;
      etaSeconds = secondsBetween(row.sent_at, row.ready_at);
    } else {
      const stationKey = Number(row.station_id);
      const position = queuePosition.get(stationKey) || 0;
      queuePosition.set(stationKey, position + 1);
      const eta = computePromisedReadyAt({
        now: row.sent_at || new Date(),
        prepSecondsTotal: row.prep_seconds_total,
        pendingCount: position,
        avgPrepSeconds: row.prep_seconds_total,
      });
      promisedReadyAt = eta.promised_ready_at;
      etaSeconds = eta.eta_seconds;
    }
    return {
      ...row,
      items: itemsByBatch.get(Number(row.id)) || [],
      elapsed_seconds: elapsed,
      wait_level: waitLevel(elapsed, settings.wait_warn_minutes, settings.wait_critical_minutes),
      prep_seconds: secondsBetween(row.sent_at, row.ready_at),
      promised_ready_at: promisedReadyAt,
      eta_seconds: etaSeconds,
      eta_minutes: etaSeconds === null ? null : Math.max(1, Math.ceil(etaSeconds / 60)),
    };
  });
}

/**
 * Fetch a single batch with its items.
 */
async function getBatch(tenantId, batchId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT kb.*, ks.name AS station_name, ks.color AS station_color, ks.is_bar, ks.made_on_send,
            o.token_no, o.delivery_type, o.customer_type, o.customer_id,
            c.name AS customer_name, st.table_title
       FROM kot_batches kb
       JOIN kitchen_stations ks ON ks.id = kb.station_id AND ks.tenant_id = kb.tenant_id
       LEFT JOIN orders o ON o.id = kb.order_id AND o.tenant_id = kb.tenant_id
       LEFT JOIN customers c ON c.tenant_id = kb.tenant_id AND c.phone = o.customer_id
       LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = kb.tenant_id
      WHERE kb.id = ? AND kb.tenant_id = ?`,
    [batchId, tenantId]
  );
  if (!row) throw AppError.notFound("KOT_NOT_FOUND", "KOT ticket not found");

  const { query } = db();
  const items = await query(
    `SELECT id, batch_id, order_item_id, menu_item_id, title, variant_title, quantity, notes,
            addons, status, prep_seconds_estimate, started_at, ready_at, served_at
       FROM kot_batch_items
      WHERE tenant_id = ? AND batch_id = ? ORDER BY id ASC`,
    [tenantId, batchId]
  );

  // Derived promised_ready_at: actual ready time when closed, else queued
  // behind earlier open tickets on the same station.
  let promisedReadyAt = null;
  let etaSeconds = null;
  if (row.ready_at) {
    promisedReadyAt = row.ready_at;
    etaSeconds = secondsBetween(row.sent_at, row.ready_at);
  } else {
    const pendingRows = await query(
      `SELECT COUNT(*) AS ahead FROM kot_batches
        WHERE tenant_id = ? AND station_id = ? AND status IN ('pending','preparing')
          AND sent_at < ?`,
      [tenantId, row.station_id, row.sent_at]
    );
    const ahead = Number(pendingRows[0]?.ahead || 0);
    const eta = computePromisedReadyAt({
      now: row.sent_at || new Date(),
      prepSecondsTotal: row.prep_seconds_total,
      pendingCount: ahead,
      avgPrepSeconds: row.prep_seconds_total,
    });
    promisedReadyAt = eta.promised_ready_at;
    etaSeconds = eta.eta_seconds;
  }

  return {
    ...row,
    items: items.map((item) => ({ ...item, addons: parseAddonIds(item.addons) })),
    elapsed_seconds: secondsBetween(row.sent_at, new Date()),
    prep_seconds: secondsBetween(row.sent_at, row.ready_at),
    promised_ready_at: promisedReadyAt,
    eta_seconds: etaSeconds,
    eta_minutes: etaSeconds === null ? null : Math.max(1, Math.ceil(etaSeconds / 60)),
  };
}

/**
 * Promote held (throttled) tickets back to "preparing" once the station has
 * drained below its cap. Order items in the existing 'held' status flip to
 * 'preparing' and a `kot.released` event is emitted per ticket.
 *
 * @param {number} tenantId
 * @param {number} stationId
 * @returns {Promise<{released: number}>}
 */
async function releaseHeldTickets(tenantId, stationId) {
  try {
    const { query } = db();
    const throttleLimit = resolveThrottleLimit({});
    const openRows = await query(
      `SELECT COUNT(*) AS open_count FROM kot_batches
        WHERE tenant_id = ? AND station_id = ? AND status IN ('pending','preparing')`,
      [tenantId, stationId]
    );
    const open = Number(openRows[0]?.open_count || 0);
    if (open >= throttleLimit) return { released: 0 };
    const slots = throttleLimit - open;

    const heldBatches = await query(
      `SELECT DISTINCT kb.id FROM kot_batches kb
         JOIN kot_batch_items kbi ON kbi.batch_id = kb.id AND kbi.tenant_id = kb.tenant_id
         JOIN order_items oi ON oi.id = kbi.order_item_id AND oi.tenant_id = kb.tenant_id
        WHERE kb.tenant_id = ? AND kb.station_id = ? AND kb.status = 'pending' AND oi.status = 'held'
        ORDER BY kb.sent_at ASC LIMIT ?`,
      [tenantId, stationId, slots]
    );
    let released = 0;
    for (const batch of heldBatches) {
      await query(
        `UPDATE order_items oi
           JOIN kot_batch_items kbi ON kbi.order_item_id = oi.id
           SET oi.status = 'preparing'
         WHERE kbi.batch_id = ? AND oi.tenant_id = ? AND oi.status = 'held'`,
        [batch.id, tenantId]
      );
      released += 1;
      events.emit("kot.released", {
        tenant_id: tenantId,
        batch_id: batch.id,
        station_id: stationId,
      });
    }
    return { released };
  } catch (error) {
    console.error("[kot] release held tickets failed:", error.message);
    return { released: 0 };
  }
}

/**
 * Move a batch to a new status.
 *
 * @param {number} tenantId
 * @param {number} batchId
 * @param {string} status
 * @param {object} [options]
 * @param {string} [options.reason] reason (used for recall / cancel)
 * @param {string} [options.actor] username performing the action
 */
async function updateBatchStatus(tenantId, batchId, status, options = {}) {
  const { withTransaction } = db();
  if (!KOT_STATUSES.includes(status)) {
    throw AppError.badRequest("INVALID_KOT_STATUS", `Unknown KOT status: ${status}`);
  }

  const batch = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id, status, station_id, order_id, kot_number, sent_at, started_at, ready_at,
              served_at, cancelled_at, recalled_at
         FROM kot_batches
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [batchId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("KOT_NOT_FOUND", "KOT ticket not found");
    const current = rows[0];

    if (!canTransition(current.status, status)) {
      throw AppError.conflict(
        "INVALID_KOT_TRANSITION",
        `A ticket in "${current.status}" cannot move to "${status}"`
      );
    }

    const next = applyStatusChange(current, status, new Date());

    await conn.query(
      `UPDATE kot_batches
          SET status = ?, started_at = ?, ready_at = ?, served_at = ?, cancelled_at = ?, recalled_at = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        next.status,
        next.started_at,
        next.ready_at,
        next.served_at,
        next.cancelled_at,
        next.recalled_at,
        batchId,
        tenantId,
      ]
    );

    // Mirror the state onto the ticket lines.
    const itemStatus = status === "served" ? "served" : status === "cancelled" ? "cancelled" : status;
    await conn.query(
      `UPDATE kot_batch_items
          SET status = ?, started_at = COALESCE(started_at, ?), ready_at = COALESCE(ready_at, ?), served_at = COALESCE(served_at, ?)
        WHERE tenant_id = ? AND batch_id = ?`,
      [itemStatus, next.started_at, next.ready_at, next.served_at, tenantId, batchId]
    );

    if (status === "served" || status === "cancelled") {
      await conn.query(
        `UPDATE order_items oi
            JOIN kot_batch_items kbi ON kbi.order_item_id = oi.id
           SET oi.status = ?
          WHERE kbi.batch_id = ? AND oi.tenant_id = ?`,
        [status === "served" ? "completed" : "cancelled", batchId, tenantId]
      );
    }

    return { ...current, ...next };
  });

  if (status === "ready") {
    events.emit("kot.ready", {
      tenant_id: tenantId,
      batch_id: batch.id,
      station_id: batch.station_id,
      order_id: batch.order_id,
      kot_number: batch.kot_number,
    });
  }
  if (status === "served") {
    events.emit("kot.served", {
      tenant_id: tenantId,
      batch_id: batch.id,
      station_id: batch.station_id,
      order_id: batch.order_id,
      kot_number: batch.kot_number,
    });
  }
  if (status === "recalled") {
    events.emit("kot.recalled", {
      tenant_id: tenantId,
      batch_id: batch.id,
      station_id: batch.station_id,
      order_id: batch.order_id,
      kot_number: batch.kot_number,
      reason: options.reason || null,
    });
  }

  // A ticket leaving the open set frees a throttle slot: release held fires.
  if (status === "ready" || status === "served" || status === "cancelled") {
    await releaseHeldTickets(tenantId, batch.station_id);
  }

  return batch;
}

/**
 * Bulk action: mark every open ticket of a station as ready.
 * @param {number} tenantId
 * @param {number} stationId
 */
async function completeAllOpen(tenantId, stationId) {
  const { withTransaction } = db();
  const result = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id, station_id, order_id, kot_number, status, sent_at, started_at
         FROM kot_batches
        WHERE tenant_id = ? AND station_id = ? AND status IN ('pending','preparing')
        FOR UPDATE`,
      [tenantId, stationId]
    );
    const now = new Date();
    for (const row of rows) {
      const next = applyStatusChange(row, "ready", now);
      await conn.query(
        `UPDATE kot_batches SET status = ?, started_at = ?, ready_at = ? WHERE id = ? AND tenant_id = ?`,
        [next.status, next.started_at, next.ready_at, row.id, tenantId]
      );
      await conn.query(
        `UPDATE kot_batch_items SET status = 'ready', ready_at = COALESCE(ready_at, ?) WHERE tenant_id = ? AND batch_id = ?`,
        [now, tenantId, row.id]
      );
    }
    return rows.map((row) => ({ id: row.id, kot_number: row.kot_number, status: "ready" }));
  });
  await releaseHeldTickets(tenantId, stationId);
  return result;
}

/**
 * Bulk action: mark every ready ticket of a station as served.
 */
async function markAllServed(tenantId, stationId) {
  const { withTransaction } = db();
  const result = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id, station_id, order_id, kot_number, status, sent_at, started_at, ready_at
         FROM kot_batches
        WHERE tenant_id = ? AND station_id = ? AND status = 'ready'
        FOR UPDATE`,
      [tenantId, stationId]
    );
    const now = new Date();
    for (const row of rows) {
      const next = applyStatusChange(row, "served", now);
      await conn.query(
        `UPDATE kot_batches SET status = ?, served_at = ? WHERE id = ? AND tenant_id = ?`,
        [next.status, next.served_at, row.id, tenantId]
      );
      await conn.query(
        `UPDATE kot_batch_items SET status = 'served', served_at = COALESCE(served_at, ?) WHERE tenant_id = ? AND batch_id = ?`,
        [now, tenantId, row.id]
      );
      await conn.query(
        `UPDATE order_items oi
            JOIN kot_batch_items kbi ON kbi.order_item_id = oi.id
           SET oi.status = 'completed'
          WHERE kbi.batch_id = ? AND oi.tenant_id = ?`,
        [row.id, tenantId]
      );
    }
    return rows.map((row) => ({ id: row.id, kot_number: row.kot_number, status: "served" }));
  });
  await releaseHeldTickets(tenantId, stationId);
  return result;
}

/**
 * Recall a completed ticket (served / ready / cancelled).
 */
async function recallBatch(tenantId, batchId, options = {}) {
  const batch = await updateBatchStatus(tenantId, batchId, "recalled", options);
  const { query } = db();
  await query(
    `UPDATE kot_batches SET recalled_by = ?, recall_reason = ? WHERE id = ? AND tenant_id = ?`,
    [options.actor || null, options.reason || null, batchId, tenantId]
  );
  return batch;
}

/**
 * KDS display settings (wait thresholds, sound, voice).
 * @param {number} tenantId
 * @param {number|null} [stationId]
 */
async function getDisplaySettings(tenantId, stationId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, station_id, wait_warn_minutes, wait_critical_minutes, sound_enabled, sound_on_ready,
            voice_announcements, auto_bump, show_notes, group_by_station, auto_refresh_seconds,
            tally_view, show_prep_estimate
       FROM kitchen_display_settings
      WHERE tenant_id = ? AND (station_id = ? OR station_id IS NULL)
      ORDER BY station_id IS NULL ASC
      LIMIT 1`,
    [tenantId, stationId ?? null]
  );
  if (!row) {
    return {
      id: null,
      station_id: stationId ?? null,
      wait_warn_minutes: 10,
      wait_critical_minutes: 20,
      sound_enabled: 1,
      sound_on_ready: 0,
      voice_announcements: 0,
      auto_bump: 0,
      show_notes: 1,
      group_by_station: 1,
      auto_refresh_seconds: 10,
      tally_view: 1,
      show_prep_estimate: 1,
    };
  }
  return row;
}

/**
 * Update the KDS display settings.
 */
async function updateDisplaySettings(tenantId, stationId, data) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id FROM kitchen_display_settings WHERE tenant_id = ? AND station_id <=> ?`,
      [tenantId, stationId ?? null]
    );
    const fields = [];
    const values = [];
    const push = (column, value) => {
      fields.push(`${column} = ?`);
      values.push(value);
    };

    if (data.wait_warn_minutes !== undefined) push("wait_warn_minutes", Number(data.wait_warn_minutes) || 0);
    if (data.wait_critical_minutes !== undefined) {
      push("wait_critical_minutes", Number(data.wait_critical_minutes) || 0);
    }
    if (data.sound_enabled !== undefined) push("sound_enabled", data.sound_enabled ? 1 : 0);
    if (data.sound_on_ready !== undefined) push("sound_on_ready", data.sound_on_ready ? 1 : 0);
    if (data.voice_announcements !== undefined) push("voice_announcements", data.voice_announcements ? 1 : 0);
    if (data.auto_bump !== undefined) push("auto_bump", data.auto_bump ? 1 : 0);
    if (data.show_notes !== undefined) push("show_notes", data.show_notes ? 1 : 0);
    if (data.group_by_station !== undefined) push("group_by_station", data.group_by_station ? 1 : 0);
    if (data.auto_refresh_seconds !== undefined) push("auto_refresh_seconds", Number(data.auto_refresh_seconds) || 10);
    if (data.tally_view !== undefined) push("tally_view", data.tally_view ? 1 : 0);
    if (data.show_prep_estimate !== undefined) push("show_prep_estimate", data.show_prep_estimate ? 1 : 0);

    if (!fields.length) return getDisplaySettings(tenantId, stationId);

    if (existing.length) {
      values.push(existing[0].id, tenantId);
      await conn.query(
        `UPDATE kitchen_display_settings SET ${fields.join(", ")} WHERE id = ? AND tenant_id = ?`,
        values
      );
    } else {
      const columns = fields.map((field) => field.split(" ")[0]);
      await conn.query(
        `INSERT INTO kitchen_display_settings (tenant_id, station_id, ${columns.join(", ")})
         VALUES (?, ?, ${fields.map(() => "?").join(", ")})`,
        [tenantId, stationId ?? null, ...values]
      );
    }

    const [rows] = await conn.query(
      `SELECT * FROM kitchen_display_settings WHERE tenant_id = ? AND station_id <=> ?`,
      [tenantId, stationId ?? null]
    );
    return rows[0];
  });
}

/**
 * Prep time analytics per station.
 * @param {number} tenantId
 * @param {object} [options]
 * @param {number} [options.stationId]
 * @param {string} [options.from]
 * @param {string} [options.to]
 */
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

/**
 * Auto fire.
 *
 * Orders that announce themselves on the event bus (guest / QR orders) are
 * sent to the kitchen automatically as soon as the tenant has stations
 * configured. POS orders are fired explicitly through POST /api/v1/kot/fire.
 */
function registerAutoFire() {
  events.on(
    "order.created",
    async (payload) => {
      try {
        const tenantId = payload?.tenant_id ?? payload?.tenantId;
        const orderId = payload?.order_id ?? payload?.id;
        if (!tenantId || !orderId) return;

        const stations = await stationService.listStations(tenantId);
        if (!stations.length) return;

        await fireOrderToKitchen(tenantId, orderId, {
          createdBy: payload?.created_by || payload?.username || null,
          priority: payload?.priority,
        });
      } catch (error) {
        console.error("[kot] auto fire failed:", error.message);
      }
    },
    { name: "kot-auto-fire" }
  );
}

if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== "test") {
  registerAutoFire();
}

module.exports = {
  KOT_STATUSES,
  KOT_TRANSITIONS,
  OPEN_STATUSES,
  canTransition,
  applyStatusChange,
  formatKotNumber,
  secondsBetween,
  waitLevel,
  parseAddonIds,
  deriveSendState,
  isInPreparingQueue,
  fireOrderToKitchen,
  listBatches,
  getBatch,
  updateBatchStatus,
  completeAllOpen,
  markAllServed,
  recallBatch,
  getDisplaySettings,
  updateDisplaySettings,
  getAnalytics,
  getStationThroughput,
  getDishTally,
  releaseHeldTickets,
  percentile,
  summarizePrepTimes,
  shouldHoldTicket,
  resolveThrottleLimit,
  computePromisedReadyAt,
  countOpenTickets,
  stationAvgPrepSeconds,
  DEFAULT_MAX_TICKETS_PER_STATION,
  DEFAULT_AVG_PREP_SECONDS,
};

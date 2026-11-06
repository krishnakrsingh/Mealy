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
      const startedAt = sendState.readyAtEqualsSentAt ? now : null;
      const readyAt = sendState.readyAtEqualsSentAt ? now : null;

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

        const orderItemStatus =
          sendState.orderItemStatus === "held" ? "preparing" : sendState.orderItemStatus;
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
      sent_at: batch.sent_at,
    });
  }

  // Multi-stage prep workflow (opt-in): seed stage rows only when the station
  // has a stage route. Failures never block the fire path.
  try {
    const prepStages = require("./prep_stage.service");
    await prepStages.seedBatchStages(tenantId, created.batches);
  } catch (error) {
    console.error("[kot] prep stage seeding failed:", error.message);
  }

  if (options.print !== false) {
    try {
      const printJobService = require("./print_job.service");
      for (const batch of created.batches) {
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

  return rows.map((row) => {
    const elapsed = secondsBetween(row.sent_at, new Date());
    return {
      ...row,
      items: itemsByBatch.get(Number(row.id)) || [],
      elapsed_seconds: elapsed,
      wait_level: waitLevel(elapsed, settings.wait_warn_minutes, settings.wait_critical_minutes),
      prep_seconds: secondsBetween(row.sent_at, row.ready_at),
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

  return {
    ...row,
    items: items.map((item) => ({ ...item, addons: parseAddonIds(item.addons) })),
    elapsed_seconds: secondsBetween(row.sent_at, new Date()),
    prep_seconds: secondsBetween(row.sent_at, row.ready_at),
  };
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

  return batch;
}

/**
 * Bulk action: mark every open ticket of a station as ready.
 * @param {number} tenantId
 * @param {number} stationId
 */
async function completeAllOpen(tenantId, stationId) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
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
}

/**
 * Bulk action: mark every ready ticket of a station as served.
 */
async function markAllServed(tenantId, stationId) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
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

  return {
    stations: rows.map((row) => ({
      ...row,
      total: Number(row.total) || 0,
      ready_count: Number(row.ready_count) || 0,
      served_count: Number(row.served_count) || 0,
      cancelled_count: Number(row.cancelled_count) || 0,
      recalled_count: Number(row.recalled_count) || 0,
      avg_prep_seconds: row.avg_prep_seconds === null ? null : Math.round(Number(row.avg_prep_seconds)),
      min_prep_seconds: row.min_prep_seconds === null ? null : Number(row.min_prep_seconds),
      max_prep_seconds: row.max_prep_seconds === null ? null : Number(row.max_prep_seconds),
    })),
    total_tickets: overall.total,
    avg_prep_seconds: overall.prepCount ? Math.round(overall.prepSum / overall.prepCount) : null,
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
  getDishTally,
};

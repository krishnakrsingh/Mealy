/**
 * Tables: CRUD, status machine, waiter assignment, floor-plan layout.
 *
 * A table status has two sources:
 *   1. DERIVED — computed from the open orders of the table (an order that was
 *      just created means the table is "ordering", a fired order means
 *      "preparing", and so on). The status is recomputed whenever an order is
 *      created, closed or paid.
 *   2. OVERRIDDEN — a manager can pin a status by hand ("this table is out of
 *      service"). The override wins until it is cleared.
 *
 * The derivation helpers are pure so they can be unit tested without MySQL.
 */

const { query, queryOne, withTransaction, setClause } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");
const tableQr = require("./table_qr.service");

/** Every status a table may hold. */
const TABLE_STATUSES = [
  "available",
  "occupied",
  "reserved",
  "ordering",
  "preparing",
  "ready",
  "billing",
  "cleaning",
  "unavailable",
];

/** The happy path of a table lifecycle. */
const TABLE_STATUS_FLOW = {
  available: ["ordering", "reserved", "occupied", "cleaning", "unavailable"],
  occupied: ["ordering", "reserved", "billing", "cleaning", "unavailable"],
  reserved: ["seated", "ordering", "available", "unavailable"],
  ordering: ["preparing", "billing", "cleaning", "unavailable"],
  preparing: ["ready", "billing", "cleaning", "unavailable"],
  ready: ["billing", "served", "cleaning", "unavailable"],
  billing: ["cleaning", "available", "unavailable"],
  cleaning: ["available", "unavailable"],
  unavailable: ["available"],
  served: ["billing", "cleaning", "unavailable"],
  seated: ["ordering", "preparing", "billing", "cleaning"],
};

/** Order statuses that still keep a table busy. */
const OPEN_ORDER_STATUSES = ["created", "confirmed", "in_preparation", "ready", "held"];

/**
 * May a table move from one status to another?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionStatus(from, to) {
  if (!TABLE_STATUSES.includes(to)) return false;
  if (!from) return true;
  if (from === to) return true;
  const allowed = TABLE_STATUS_FLOW[from];
  if (!allowed) return true;
  return allowed.includes(to);
}

/**
 * Derive a table status from its open orders.
 * @param {object} input
 * @param {Array<{status:string,payment_status?:string}>} [input.orders]
 * @param {string|null} [input.override] manual override
 * @param {boolean} [input.isActive]
 * @returns {string} one of TABLE_STATUSES
 */
function deriveTableStatus({ orders = [], override = null, isActive = true } = {}) {
  if (isActive === false) return "unavailable";
  if (override && TABLE_STATUSES.includes(override)) return override;

  const list = orders || [];
  const statusOf = (order) => String((order && order.status) || "").toLowerCase();

  // A finished but unpaid order keeps the table at the billing stage.
  const billing = list.some(
    (order) => statusOf(order) === "completed" && statusOf(order.payment_status) !== "paid"
  );
  if (billing) return "billing";

  const open = list.filter((order) => OPEN_ORDER_STATUSES.includes(statusOf(order)));
  if (!open.length) return "available";

  if (open.some((order) => statusOf(order) === "ready")) return "ready";
  if (
    open.some(
      (order) => statusOf(order) === "in_preparation" || statusOf(order) === "confirmed"
    )
  ) {
    return "preparing";
  }
  return "ordering";
}

/**
 * Aggregate a list of tables into an occupancy summary.
 * @param {Array<object>} tables
 * @returns {{total:number,available:number,occupied:number,reserved:number,unavailable:number,seats:number}}
 */
function summarizeOccupancy(tables = []) {
  const summary = {
    total: tables.length,
    available: 0,
    occupied: 0,
    reserved: 0,
    unavailable: 0,
    seats: 0,
  };

  for (const table of tables) {
    const status = String(table.status || "available").toLowerCase();
    summary.seats += Number(table.seating_capacity || 0);
    if (status === "available") summary.available += 1;
    else if (status === "reserved") summary.reserved += 1;
    else if (status === "unavailable") summary.unavailable += 1;
    else summary.occupied += 1;
  }

  return summary;
}

const TABLE_COLUMNS = `
  id, table_title, floor, seating_capacity, outlet_id, floor_id, status, status_override,
  shape, pos_x, pos_y, width, height, rotation, section, assigned_waiter,
  merged_into_table_id, activated_at, is_active, notes, reserved_for_walkins,
  floor_sort_order
`;

/**
 * List the tables of a tenant.
 * @param {number} tenantId
 * @param {{floorId?:number, includeInactive?:boolean, section?:string}} [filters]
 */
async function listTables(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.floorId) {
    where.push("floor_id = ?");
    params.push(filters.floorId);
  }
  if (filters.section) {
    where.push("section = ?");
    params.push(filters.section);
  }
  if (!filters.includeInactive) where.push("is_active = 1");

  const rows = await query(
    `SELECT ${TABLE_COLUMNS} FROM store_tables
      WHERE ${where.join(" AND ")}
      ORDER BY floor_sort_order IS NULL, floor_sort_order ASC, id ASC`,
    params
  );

  return rows.map(decorateTable);
}

/**
 * @param {number} tenantId
 * @param {number} tableId
 */
async function getTable(tenantId, tableId) {
  const row = await queryOne(
    `SELECT ${TABLE_COLUMNS} FROM store_tables WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [tableId, tenantId]
  );
  if (!row) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");
  return decorateTable(row);
}

/**
 * Normalise the numeric columns of a table row.
 * @param {object} row
 */
function decorateTable(row) {
  if (!row) return row;
  return {
    ...row,
    id: Number(row.id),
    floor_id: row.floor_id === null ? null : Number(row.floor_id),
    outlet_id: row.outlet_id === null ? null : Number(row.outlet_id),
    seating_capacity:
      row.seating_capacity === null ? null : Number(row.seating_capacity),
    pos_x: Number(row.pos_x || 0),
    pos_y: Number(row.pos_y || 0),
    width: Number(row.width || 100),
    height: Number(row.height || 100),
    rotation: Number(row.rotation || 0),
    is_active: Number(row.is_active ?? 1),
    reserved_for_walkins: Number(row.reserved_for_walkins ?? 0),
    merged_into_table_id:
      row.merged_into_table_id === null ? null : Number(row.merged_into_table_id),
  };
}

/**
 * Create a table.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createTable(tenantId, payload = {}) {
  const title = String(payload.table_title || "").trim();
  if (!title) throw AppError.badRequest("TABLE_TITLE_REQUIRED", "Table title is required");

  const data = {
    table_title: title,
    floor: payload.floor ?? null,
    floor_id: payload.floor_id ?? null,
    outlet_id: payload.outlet_id ?? null,
    seating_capacity: payload.seating_capacity ?? null,
    shape: payload.shape || "rect",
    pos_x: payload.pos_x ?? 0,
    pos_y: payload.pos_y ?? 0,
    width: payload.width ?? 100,
    height: payload.height ?? 100,
    rotation: payload.rotation ?? 0,
    section: payload.section ?? null,
    assigned_waiter: payload.assigned_waiter ?? null,
    notes: payload.notes ?? null,
    reserved_for_walkins: payload.reserved_for_walkins ? 1 : 0,
    floor_sort_order: payload.floor_sort_order ?? null,
    status: "available",
    is_active: 1,
    tenant_id: tenantId,
  };

  const result = await query(
    `INSERT INTO store_tables
       (table_title, floor, floor_id, outlet_id, seating_capacity, shape, pos_x, pos_y,
        width, height, rotation, section, assigned_waiter, notes, reserved_for_walkins,
        floor_sort_order, status, is_active, tenant_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.table_title,
      data.floor,
      data.floor_id,
      data.outlet_id,
      data.seating_capacity,
      data.shape,
      data.pos_x,
      data.pos_y,
      data.width,
      data.height,
      data.rotation,
      data.section,
      data.assigned_waiter,
      data.notes,
      data.reserved_for_walkins,
      data.floor_sort_order,
      data.status,
      data.is_active,
      tenantId,
    ]
  );

  events.emit("table.created", { tenant_id: tenantId, table_id: Number(result.insertId) });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "store_table",
      entity_id: Number(result.insertId),
      summary: `Table ${title} created`,
    },
    { tenant_id: tenantId }
  );

  return getTable(tenantId, result.insertId);
}

/**
 * Update the mutable attributes of a table.
 * @param {number} tenantId
 * @param {number} tableId
 * @param {object} payload
 */
async function updateTable(tenantId, tableId, payload = {}) {
  const existing = await getTable(tenantId, tableId);

  const data = {};
  const map = {
    table_title: payload.table_title,
    floor: payload.floor,
    floor_id: payload.floor_id,
    outlet_id: payload.outlet_id,
    seating_capacity: payload.seating_capacity,
    shape: payload.shape,
    pos_x: payload.pos_x,
    pos_y: payload.pos_y,
    width: payload.width,
    height: payload.height,
    rotation: payload.rotation,
    section: payload.section,
    assigned_waiter: payload.assigned_waiter,
    notes: payload.notes,
    reserved_for_walkins:
      payload.reserved_for_walkins === undefined
        ? undefined
        : payload.reserved_for_walkins
          ? 1
          : 0,
    floor_sort_order: payload.floor_sort_order,
    is_active:
      payload.is_active === undefined ? undefined : payload.is_active ? 1 : 0,
  };

  for (const [key, value] of Object.entries(map)) {
    if (value !== undefined) data[key] = value;
  }

  if (!Object.keys(data).length) return existing;

  const clause = setClause(data);
  await query(
    `UPDATE store_tables SET ${clause.sql} WHERE id = ? AND tenant_id = ?`,
    [...clause.params, tableId, tenantId]
  );

  events.emit("table.updated", { tenant_id: tenantId, table_id: Number(tableId) });
  return getTable(tenantId, tableId);
}

/**
 * Soft-delete a table (it keeps its history).
 * @param {number} tenantId
 * @param {number} tableId
 */
async function deleteTable(tenantId, tableId) {
  const table = await getTable(tenantId, tableId);
  await query(
    "UPDATE store_tables SET is_active = 0, status = 'unavailable' WHERE id = ? AND tenant_id = ?",
    [tableId, tenantId]
  );
  events.emit("table.deleted", { tenant_id: tenantId, table_id: Number(tableId) });
  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "store_table",
      entity_id: Number(tableId),
      summary: `Table ${table.table_title} deactivated`,
    },
    { tenant_id: tenantId }
  );
  return { id: Number(tableId), is_active: 0 };
}

/**
 * Move a table to a new status.
 *
 * @param {number} tenantId
 * @param {number} tableId
 * @param {string} status
 * @param {{actor?:string, manual?:boolean, force?:boolean, reason?:string}} [opts]
 */
async function setTableStatus(tenantId, tableId, status, opts = {}) {
  const target = String(status || "").toLowerCase();
  if (!TABLE_STATUSES.includes(target)) {
    throw AppError.badRequest("INVALID_TABLE_STATUS", `Unknown table status: ${status}`);
  }

  const table = await getTable(tenantId, tableId);
  const current = String(table.status || "available").toLowerCase();

  if (!opts.force && !opts.manual && !canTransitionStatus(current, target)) {
    throw AppError.conflict(
      "INVALID_TABLE_TRANSITION",
      `A table cannot move from "${current}" to "${target}"`
    );
  }

  if (opts.manual) {
    // A manual status is pinned: it overrides the derived status.
    await query(
      `UPDATE store_tables
          SET status = ?, status_override = ?, status_override_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [target, target, tableId, tenantId]
    );
  } else {
    await query(
      `UPDATE store_tables
          SET status = ?, status_override = NULL, status_override_at = NULL
        WHERE id = ? AND tenant_id = ?`,
      [target, tableId, tenantId]
    );
  }

  events.emit("table.status_changed", {
    tenant_id: tenantId,
    table_id: Number(tableId),
    from: current,
    to: target,
    manual: Boolean(opts.manual),
  });

  return getTable(tenantId, tableId);
}

/**
 * Clear the manual status override — the derived status takes over again.
 * @param {number} tenantId
 * @param {number} tableId
 */
async function clearTableStatusOverride(tenantId, tableId) {
  await getTable(tenantId, tableId);
  const derived = await deriveStatusForTable(tenantId, tableId);
  await query(
    `UPDATE store_tables
        SET status = ?, status_override = NULL, status_override_at = NULL
      WHERE id = ? AND tenant_id = ?`,
    [derived, tableId, tenantId]
  );
  events.emit("table.status_changed", {
    tenant_id: tenantId,
    table_id: Number(tableId),
    to: derived,
    cleared: true,
  });
  return getTable(tenantId, tableId);
}

/**
 * Open orders of a table.
 * @param {number} tenantId
 * @param {number} tableId
 */
async function getOpenOrders(tenantId, tableId) {
  const statuses = [...OPEN_ORDER_STATUSES, "completed"];
  const placeholders = statuses.map(() => "?").join(",");
  return query(
    `SELECT id, status, payment_status, invoice_id, total_amount, created_at
       FROM orders
      WHERE tenant_id = ? AND table_id = ? AND status IN (${placeholders})
        AND (status <> 'completed' OR payment_status <> 'paid')
      ORDER BY id ASC`,
    [tenantId, tableId, ...statuses]
  );
}

/**
 * Derive (and optionally persist) the status of a table from its open orders.
 * @param {number} tenantId
 * @param {number} tableId
 * @param {{persist?:boolean}} [opts]
 */
async function deriveStatusForTable(tenantId, tableId, opts = {}) {
  const table = await getTable(tenantId, tableId);
  const orders = await getOpenOrders(tenantId, tableId);
  const status = deriveTableStatus({
    orders,
    override: table.status_override || null,
    isActive: Number(table.is_active ?? 1) === 1,
  });

  if (opts.persist !== false && status !== table.status) {
    await query("UPDATE store_tables SET status = ? WHERE id = ? AND tenant_id = ?", [
      status,
      tableId,
      tenantId,
    ]);
    events.emit("table.status_changed", {
      tenant_id: tenantId,
      table_id: Number(tableId),
      from: table.status,
      to: status,
      derived: true,
    });
  }

  return status;
}

/**
 * Recompute the status of every table of a tenant.
 * @param {number} tenantId
 */
async function recomputeTableStatuses(tenantId) {
  const tables = await listTables(tenantId, { includeInactive: true });
  const updated = [];
  for (const table of tables) {
    const status = await deriveStatusForTable(tenantId, table.id);
    updated.push({ table_id: table.id, status });
  }
  return updated;
}

/**
 * Assign a waiter to a table.
 * @param {number} tenantId
 * @param {number} tableId
 * @param {string|null} waiter
 */
async function assignWaiter(tenantId, tableId, waiter) {
  await getTable(tenantId, tableId);
  const value = waiter ? String(waiter).trim() : null;
  await query(
    "UPDATE store_tables SET assigned_waiter = ? WHERE id = ? AND tenant_id = ?",
    [value, tableId, tenantId]
  );
  events.emit("table.waiter_assigned", {
    tenant_id: tenantId,
    table_id: Number(tableId),
    waiter: value,
  });
  return getTable(tenantId, tableId);
}

/**
 * Replace the waiter roster of a floor.
 * @param {number} tenantId
 * @param {number} floorId
 * @param {string[]} waiters
 */
async function setFloorWaiters(tenantId, floorId, waiters = []) {
  const names = Array.from(
    new Set(
      (waiters || [])
        .map((w) => String(w || "").trim())
        .filter(Boolean)
        .slice(0, 100)
    )
  );

  await withTransaction(async (conn) => {
    await conn.query("DELETE FROM floor_waiters WHERE tenant_id = ? AND floor_id = ?", [
      tenantId,
      floorId,
    ]);
    for (const name of names) {
      await conn.query(
        `INSERT INTO floor_waiters (tenant_id, floor_id, waiter_name)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE is_active = 1`,
        [tenantId, floorId, name]
      );
    }
  });

  events.emit("floor.waiters_assigned", { tenant_id: tenantId, floor_id: Number(floorId) });
  return listFloorWaiters(tenantId, floorId);
}

/**
 * List the waiters of a floor.
 * @param {number} tenantId
 * @param {number} [floorId]
 */
async function listFloorWaiters(tenantId, floorId = null) {
  const where = ["tenant_id = ?", "is_active = 1"];
  const params = [tenantId];
  if (floorId) {
    where.push("floor_id = ?");
    params.push(floorId);
  }
  return query(
    `SELECT id, floor_id, waiter_name FROM floor_waiters
      WHERE ${where.join(" AND ")} ORDER BY floor_id ASC, waiter_name ASC`,
    params
  );
}

/**
 * Save the layout (position, size, shape, section) of the tables of a floor.
 *
 * @param {number} tenantId
 * @param {number} floorId
 * @param {Array<{id:number,pos_x:number,pos_y:number,width:number,height:number,rotation:number,shape:string,section:string|null}>} tables
 */
async function saveFloorLayout(tenantId, floorId, tables = []) {
  if (!Array.isArray(tables) || tables.length > 500) {
    throw AppError.badRequest("INVALID_LAYOUT", "A layout holds at most 500 tables");
  }

  const owned = await query(
    "SELECT id FROM store_tables WHERE tenant_id = ? AND floor_id = ?",
    [tenantId, floorId]
  );
  const ownedIds = new Set(owned.map((row) => Number(row.id)));

  await withTransaction(async (conn) => {
    for (const entry of tables) {
      const id = Number(entry.id);
      if (!ownedIds.has(id)) {
        throw AppError.badRequest("TABLE_NOT_ON_FLOOR", "Table does not belong to this floor");
      }

      await conn.query(
        `UPDATE store_tables
            SET pos_x = ?, pos_y = ?, width = ?, height = ?, rotation = ?,
                shape = ?, section = ?, floor_sort_order = ?
          WHERE id = ? AND tenant_id = ? AND floor_id = ?`,
        [
          Number(entry.pos_x || 0),
          Number(entry.pos_y || 0),
          Number(entry.width || 100),
          Number(entry.height || 100),
          Number(entry.rotation || 0),
          entry.shape || "rect",
          entry.section ?? null,
          entry.floor_sort_order ?? null,
          id,
          tenantId,
          floorId,
        ]
      );
    }
  });

  events.emit("floor.layout_saved", {
    tenant_id: tenantId,
    floor_id: Number(floorId),
    tables: tables.length,
  });
  return getFloorLayout(tenantId, floorId);
}

/**
 * The full layout of a floor: tables, sections and occupancy.
 * @param {number} tenantId
 * @param {number} floorId
 */
async function getFloorLayout(tenantId, floorId) {
  const tables = await listTables(tenantId, { floorId, includeInactive: false });

  const withOrders = [];
  for (const table of tables) {
    const orders = await getOpenOrders(tenantId, table.id);
    withOrders.push({
      ...table,
      open_orders: orders.length,
      open_order_ids: orders.map((o) => Number(o.id)),
      occupancy: deriveTableStatus({
        orders,
        override: table.status_override || null,
        isActive: Number(table.is_active ?? 1) === 1,
      }),
    });
  }

  const sections = Array.from(
    new Set(withOrders.map((t) => t.section).filter(Boolean))
  ).map((section) => ({
    section,
    tables: withOrders.filter((t) => t.section === section).length,
    seats: withOrders
      .filter((t) => t.section === section)
      .reduce((sum, t) => sum + Number(t.seating_capacity || 0), 0),
  }));

  return {
    floor_id: Number(floorId),
    tables: withOrders,
    sections,
    summary: summarizeOccupancy(withOrders),
  };
}

/* -------------------------------------------------------------------------- */
/* QR / PIN — delegated to the QR service (never re-implemented here).          */
/* -------------------------------------------------------------------------- */

const generateQrToken = (tenantId, tableId) => tableQr.generateTableQrToken(tenantId, tableId);
const rotateQrToken = (tenantId, tableId) => tableQr.rotateTableQrToken(tenantId, tableId);
const setPin = (tenantId, tableId, pin, opts) => tableQr.setTablePin(tenantId, tableId, pin, opts);
const clearPin = (tenantId, tableId) => tableQr.clearTablePin(tenantId, tableId);
const activate = (tenantId, tableId) => tableQr.activateTable(tenantId, tableId);
const close = (tenantId, tableId) => tableQr.closeTable(tenantId, tableId);

/* -------------------------------------------------------------------------- */
/* Subscriber — the status of a table follows its orders                        */
/* -------------------------------------------------------------------------- */

/**
 * Recompute the status of the table of an order event.
 *
 * The event payloads differ per module, so every known alias is accepted.
 *
 * @param {object} payload
 */
async function syncTableStatusFromOrder(payload = {}) {
  try {
    const tenantId = Number(payload.tenant_id ?? payload.tenantId ?? 0);
    if (!tenantId) return;

    let tableId = payload.table_id ?? payload.tableId ?? null;
    const orderId = payload.order_id ?? payload.orderId ?? null;

    if (!tableId && orderId) {
      const order = await queryOne(
        "SELECT table_id FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1",
        [Number(orderId), tenantId]
      );
      tableId = order?.table_id ?? null;
    }

    if (!tableId) return;

    await deriveStatusForTable(tenantId, Number(tableId));
  } catch (error) {
    console.error("[table] could not sync the table status:", error.message);
  }
}

for (const event of ["order.created", "order.status_changed", "order.paid", "order.completed"]) {
  events.on(event, syncTableStatusFromOrder, { name: `table.sync.${event}` });
}

module.exports = {
  TABLE_STATUSES,
  TABLE_STATUS_FLOW,
  OPEN_ORDER_STATUSES,
  canTransitionStatus,
  deriveTableStatus,
  summarizeOccupancy,
  decorateTable,
  listTables,
  getTable,
  createTable,
  updateTable,
  deleteTable,
  setTableStatus,
  clearTableStatusOverride,
  getOpenOrders,
  deriveStatusForTable,
  recomputeTableStatuses,
  syncTableStatusFromOrder,
  assignWaiter,
  setFloorWaiters,
  listFloorWaiters,
  saveFloorLayout,
  getFloorLayout,
  generateQrToken,
  rotateQrToken,
  setPin,
  clearPin,
  activate,
  close,
};

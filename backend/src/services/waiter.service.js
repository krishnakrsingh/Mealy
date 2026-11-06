/**
 * Waiter mode.
 *
 * A waiter works on a tablet: they see the tables they are responsible for,
 * take an order against a table, send it to the kitchen and can add more items
 * to the same check later.
 *
 * THE DIFFERENCE WITH THE CASHIER REGISTER
 * ----------------------------------------
 * A waiter NEVER takes the payment. The check stays open (`payment_status =
 * 'pending'`) and the money is collected at the counter. A waiter can ask the
 * counter to come over ("request payment"), which pushes a notification to the
 * counter staff.
 *
 * A "check" is an ordinary order row tagged with `source = 'waiter'`, so the
 * kitchen, the reports and the counter all see it without any special case.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");
const pricing = require("./pricing.service");
const ordersService = require("./orders.service");

/** The source tag of a waiter order. */
const WAITER_SOURCE = "waiter";

/**
 * The tables a waiter is responsible for.
 *
 * A table belongs to a waiter when `store_tables.assigned_waiter` matches the
 * username. The tables that already carry one of the waiter's open checks are
 * always included, even when the assignment changed in the meantime.
 *
 * @param {number} tenantId
 * @param {string} username
 * @returns {Promise<object[]>}
 */
async function getWaiterTablesDB(tenantId, username) {
  const rows = await query(
    `SELECT t.id, t.table_title, t.floor, t.section, t.floor_id, t.seating_capacity,
            t.status, t.assigned_waiter,
            o.id AS open_order_id, o.token_no AS open_token_no, o.created_at AS open_at
       FROM store_tables t
       LEFT JOIN orders o
         ON o.tenant_id = t.tenant_id
        AND o.table_id = t.id
        AND o.source = ?
        AND o.created_by = ?
        AND o.payment_status = 'pending'
        AND o.status NOT IN ('cancelled', 'completed')
      WHERE t.tenant_id = ?
        AND t.is_active = 1
        AND (
          t.assigned_waiter = ?
          OR o.id IS NOT NULL
        )
      ORDER BY t.floor, t.table_title`,
    [WAITER_SOURCE, username, tenantId, username]
  );

  return rows.map((row) => ({
    id: Number(row.id),
    table_title: row.table_title,
    floor: row.floor || null,
    section: row.section || null,
    floor_id: row.floor_id === null ? null : Number(row.floor_id),
    seating_capacity:
      row.seating_capacity === null ? null : Number(row.seating_capacity),
    status: row.status || "available",
    assigned_waiter: row.assigned_waiter || null,
    open_order_id: row.open_order_id === null ? null : Number(row.open_order_id),
    open_token_no: row.open_token_no === null ? null : Number(row.open_token_no),
    open_at: row.open_at || null,
  }));
}

/**
 * The sections (floors) the waiter works on.
 *
 * @param {number} tenantId
 * @param {string} username
 * @returns {Promise<object[]>}
 */
async function getWaiterSectionsDB(tenantId, username) {
  const tables = await getWaiterTablesDB(tenantId, username);
  const sections = new Map();

  for (const table of tables) {
    const key = table.floor || table.section || "unassigned";
    const section = sections.get(key) || {
      key,
      name: table.floor || table.section || "Unassigned",
      tables: [],
    };
    section.tables.push(table);
    sections.set(key, section);
  }

  return [...sections.values()];
}

/**
 * The open checks of a waiter.
 *
 * @param {number} tenantId
 * @param {string} username
 * @returns {Promise<object[]>}
 */
async function listMyChecksDB(tenantId, username) {
  const rows = await query(
    `SELECT o.id, o.token_no, o.table_id, o.order_type, o.status, o.payment_status,
            o.notes, o.created_at, o.kitchen_status,
            t.table_title, t.floor, t.section,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       LEFT JOIN store_tables t ON t.id = o.table_id AND t.tenant_id = o.tenant_id
      WHERE o.tenant_id = ?
        AND o.source = ?
        AND o.created_by = ?
        AND o.payment_status = 'pending'
        AND o.status NOT IN ('cancelled', 'completed')
      ORDER BY o.created_at DESC`,
    [tenantId, WAITER_SOURCE, username]
  );

  return rows.map(mapCheck);
}

/**
 * @param {object} row
 * @returns {object}
 */
function mapCheck(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    token_no: row.token_no === null ? null : Number(row.token_no),
    table_id: row.table_id === null ? null : Number(row.table_id),
    table_title: row.table_title || null,
    floor: row.floor || null,
    section: row.section || null,
    order_type: row.order_type || "dine_in",
    status: row.status,
    payment_status: row.payment_status,
    kitchen_status: row.kitchen_status || "none",
    notes: row.notes || null,
    item_count: Number(row.item_count || 0),
    created_at: row.created_at || null,
  };
}

/**
 * Load one check with its items.
 *
 * @param {number} tenantId
 * @param {string} username
 * @param {number} orderId
 * @returns {Promise<object|null>}
 */
async function getCheckDB(tenantId, username, orderId) {
  const row = await queryOne(
    `SELECT o.id, o.token_no, o.table_id, o.order_type, o.status, o.payment_status,
            o.notes, o.created_at, o.kitchen_status, o.created_by,
            t.table_title, t.floor, t.section,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       LEFT JOIN store_tables t ON t.id = o.table_id AND t.tenant_id = o.tenant_id
      WHERE o.tenant_id = ? AND o.id = ? AND o.source = ?`,
    [tenantId, orderId, WAITER_SOURCE]
  );

  if (!row) return null;

  const items = await query(
    `SELECT oi.id, oi.item_id, oi.variant_id, oi.price, oi.quantity, oi.notes,
            oi.addons, oi.tax_amount, oi.tax_rate, oi.tax_type,
            mi.title, miv.title AS variant_title
       FROM order_items oi
       LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
       LEFT JOIN menu_item_variants miv ON miv.id = oi.variant_id AND miv.tenant_id = oi.tenant_id
      WHERE oi.tenant_id = ? AND oi.order_id = ?
      ORDER BY oi.id`,
    [tenantId, orderId]
  );

  return {
    ...mapCheck(row),
    items: items.map((item) => ({
      id: Number(item.id),
      item_id: Number(item.item_id),
      title: item.title || null,
      variant_id: item.variant_id === null ? null : Number(item.variant_id),
      variant_title: item.variant_title || null,
      price: Number(item.price || 0),
      quantity: Number(item.quantity || 0),
      notes: item.notes || null,
      addons_ids: parseAddonIds(item.addons),
      tax_amount: Number(item.tax_amount || 0),
      tax_rate: Number(item.tax_rate || 0),
      tax_type: item.tax_type || null,
    })),
    is_owner: row.created_by === username,
  };
}

/**
 * The currency of the tenant, used to price a check.
 *
 * @param {number} tenantId
 * @returns {Promise<string>}
 */
async function getTenantCurrency(tenantId) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const settings = require("./settings.service");
    const currency = await settings.getCurrencyDB(tenantId);
    return String(currency || "INR").toUpperCase();
  } catch (error) {
    return "INR";
  }
}

/**
 * @param {*} raw
 * @returns {number[]}
 */
function parseAddonIds(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
  } catch (error) {
    return [];
  }
}

/**
 * Open a check on a table.
 *
 * @param {number} tenantId
 * @param {string} username
 * @param {object} params { table_id, notes, order_type, items }
 * @returns {Promise<object>}
 */
async function openCheckDB(tenantId, username, params = {}) {
  const tableId = Number(params.table_id);
  if (!Number.isInteger(tableId) || tableId <= 0) {
    throw AppError.badRequest("TABLE_REQUIRED", "A table is required");
  }

  const table = await queryOne(
    "SELECT id, table_title, status FROM store_tables WHERE id = ? AND tenant_id = ?",
    [tableId, tenantId]
  );
  if (!table) {
    throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");
  }

  const existing = await queryOne(
    `SELECT id FROM orders
      WHERE tenant_id = ? AND table_id = ? AND source = ?
        AND payment_status = 'pending' AND status NOT IN ('cancelled', 'completed')
      LIMIT 1`,
    [tenantId, tableId, WAITER_SOURCE]
  );
  if (existing) {
    throw AppError.conflict(
      "CHECK_ALREADY_OPEN",
      "There is already an open check on this table"
    );
  }

  const created = await ordersService.createOrderRecordDB(tenantId, {
    delivery_type: "dinein",
    customer_type: "WALKIN",
    table_id: tableId,
    order_type: params.order_type || "dine_in",
    source: WAITER_SOURCE,
    username,
    notes: params.notes || null,
  });

  await query(
    "UPDATE store_tables SET status = 'ordering' WHERE id = ? AND tenant_id = ?",
    [tableId, tenantId]
  );

  if (Array.isArray(params.items) && params.items.length) {
    await addItemsToCheckDB(tenantId, username, created.orderId, params.items);
  }

  events.emit("waiter.check.opened", {
    tenant_id: tenantId,
    order_id: created.orderId,
    table_id: tableId,
    created_by: username,
  });

  return getCheckDB(tenantId, username, created.orderId);
}

/**
 * Add items to an open check.
 *
 * The items are priced by the server — the tablet never decides what a dish
 * costs.
 *
 * @param {number} tenantId
 * @param {string} username
 * @param {number} orderId
 * @param {Array} items [{ item_id, variant_id, addon_ids, quantity, notes }]
 * @returns {Promise<object>}
 */
async function addItemsToCheckDB(tenantId, username, orderId, items = []) {
  const check = await queryOne(
    `SELECT id, table_id, payment_status, status
       FROM orders
      WHERE tenant_id = ? AND id = ? AND source = ?`,
    [tenantId, orderId, WAITER_SOURCE]
  );
  if (!check) {
    throw AppError.notFound("CHECK_NOT_FOUND", "Check not found");
  }
  if (check.payment_status !== "pending") {
    throw AppError.conflict("CHECK_ALREADY_PAID", "This check has already been paid");
  }

  const priced = await pricing.repriceCart(tenantId, {
    items,
    currency: await getTenantCurrency(tenantId),
  });

  const rows = priced.lines.map((line) => ({
    item_id: line.item_id,
    variant_id: line.variant_id,
    price: line.unit_base_minor / 100,
    quantity: line.quantity,
    notes: line.notes,
    addons_ids: line.addon_ids,
    tax_amount: line.tax_minor / 100,
    tax_rate: line.tax_rate,
    tax_type: line.tax_type,
  }));

  await withTransaction(async (conn) => {
    await ordersService.insertOrderItemsDB(conn, tenantId, orderId, rows);
  });

  events.emit("waiter.check.items_added", {
    tenant_id: tenantId,
    order_id: orderId,
    lines: rows.length,
    created_by: username,
  });

  return {
    order_id: Number(orderId),
    added: rows.length,
    totals: priced.totals,
    rejected: priced.rejected,
  };
}

/**
 * Send a check to the kitchen.
 *
 * @param {number} tenantId
 * @param {string} username
 * @param {number} orderId
 * @returns {Promise<object>}
 */
async function sendCheckToKitchenDB(tenantId, username, orderId) {
  const check = await queryOne(
    "SELECT id, table_id, status FROM orders WHERE tenant_id = ? AND id = ? AND source = ?",
    [tenantId, orderId, WAITER_SOURCE]
  );
  if (!check) {
    throw AppError.notFound("CHECK_NOT_FOUND", "Check not found");
  }

  await query(
    `UPDATE orders
        SET kitchen_status = 'sent', status = 'confirmed'
      WHERE id = ? AND tenant_id = ?`,
    [orderId, tenantId]
  );

  if (check.table_id) {
    await query(
      `UPDATE store_tables SET status = 'preparing'
        WHERE id = ? AND tenant_id = ? AND status IN ('ordering', 'available')`,
      [check.table_id, tenantId]
    );
  }

  events.emit("waiter.check.sent_to_kitchen", {
    tenant_id: tenantId,
    order_id: Number(orderId),
    table_id: check.table_id,
    created_by: username,
  });

  return { order_id: Number(orderId), kitchen_status: "sent" };
}

/**
 * The waiter asks the counter to collect the payment.
 *
 * A notification is pushed to the counter staff (the admins of the tenant).
 *
 * @param {number} tenantId
 * @param {string} username
 * @param {number} orderId
 * @param {object} [opts] { note }
 * @returns {Promise<object>}
 */
async function requestPaymentDB(tenantId, username, orderId, opts = {}) {
  const check = await queryOne(
    `SELECT o.id, o.table_id, o.token_no, o.notes,
            t.table_title, t.floor
       FROM orders o
       LEFT JOIN store_tables t ON t.id = o.table_id AND t.tenant_id = o.tenant_id
      WHERE o.tenant_id = ? AND o.id = ? AND o.source = ?`,
    [tenantId, orderId, WAITER_SOURCE]
  );
  if (!check) {
    throw AppError.notFound("CHECK_NOT_FOUND", "Check not found");
  }

  const pending = await queryOne(
    `SELECT id FROM waiter_payment_requests
      WHERE tenant_id = ? AND order_id = ? AND status = 'pending'
      LIMIT 1`,
    [tenantId, orderId]
  );
  if (pending) {
    throw AppError.conflict(
      "PAYMENT_REQUEST_PENDING",
      "The counter has already been asked for this table"
    );
  }

  const result = await query(
    `INSERT INTO waiter_payment_requests
       (tenant_id, order_id, table_id, requested_by, status, note)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
    [
      tenantId,
      orderId,
      check.table_id || null,
      username,
      opts.note ? String(opts.note).slice(0, 255) : null,
    ]
  );

  const tableLabel = check.table_title || `table #${check.table_id}`;

  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const notification = require("./notification.service");
    await notification.notify(tenantId, {
      type: "waiter.payment_requested",
      eventKey: "waiter.payment_requested",
      severity: "warning",
      title: `Payment requested — ${tableLabel}`,
      body: `${username} asks the counter to collect the payment of ${tableLabel}.`,
      entityType: "order",
      entityId: orderId,
      actionUrl: "/dashboard/pos",
      recipients: [],
    });
  } catch (error) {
    console.error("[waiter] could not push the payment request:", error.message);
  }

  events.emit("waiter.payment_requested", {
    tenant_id: tenantId,
    order_id: Number(orderId),
    table_id: check.table_id,
    requested_by: username,
  });

  return {
    id: result.insertId,
    order_id: Number(orderId),
    table_id: check.table_id,
    status: "pending",
    table_title: check.table_title,
  };
}

/**
 * The payment requests waiting at the counter.
 *
 * @param {number} tenantId
 * @returns {Promise<object[]>}
 */
async function listPaymentRequestsDB(tenantId) {
  const rows = await query(
    `SELECT r.id, r.order_id, r.table_id, r.requested_by, r.status, r.note,
            r.created_at, r.responded_at, r.responded_by,
            t.table_title, t.floor, o.token_no
       FROM waiter_payment_requests r
       LEFT JOIN store_tables t ON t.id = r.table_id AND t.tenant_id = r.tenant_id
       LEFT JOIN orders o ON o.id = r.order_id AND o.tenant_id = r.tenant_id
      WHERE r.tenant_id = ?
      ORDER BY (r.status = 'pending') DESC, r.created_at DESC
      LIMIT 200`,
    [tenantId]
  );

  return rows.map((row) => ({
    id: Number(row.id),
    order_id: row.order_id === null ? null : Number(row.order_id),
    table_id: row.table_id === null ? null : Number(row.table_id),
    table_title: row.table_title || null,
    floor: row.floor || null,
    token_no: row.token_no === null ? null : Number(row.token_no),
    requested_by: row.requested_by || null,
    status: row.status,
    note: row.note || null,
    created_at: row.created_at || null,
    responded_at: row.responded_at || null,
    responded_by: row.responded_by || null,
  }));
}

/**
 * The counter accepts (or cancels) a payment request.
 *
 * @param {number} tenantId
 * @param {number} requestId
 * @param {string} status accepted | cancelled
 * @param {string} username
 * @returns {Promise<object>}
 */
async function respondToPaymentRequestDB(tenantId, requestId, status, username) {
  const row = await queryOne(
    "SELECT id, order_id, status FROM waiter_payment_requests WHERE id = ? AND tenant_id = ?",
    [requestId, tenantId]
  );
  if (!row) {
    throw AppError.notFound("PAYMENT_REQUEST_NOT_FOUND", "Payment request not found");
  }
  if (row.status !== "pending") {
    throw AppError.conflict("PAYMENT_REQUEST_ANSWERED", "This request was already answered");
  }

  await query(
    `UPDATE waiter_payment_requests
        SET status = ?, responded_by = ?, responded_at = NOW()
      WHERE id = ? AND tenant_id = ?`,
    [status, username, requestId, tenantId]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "waiter_payment_request",
      entity_id: requestId,
      summary: `Payment request ${status}`,
      after: { status },
    },
    { tenant_id: tenantId, username }
  );

  return { id: Number(requestId), status };
}

module.exports = {
  WAITER_SOURCE,
  getWaiterTablesDB,
  getWaiterSectionsDB,
  listMyChecksDB,
  mapCheck,
  getCheckDB,
  openCheckDB,
  addItemsToCheckDB,
  sendCheckToKitchenDB,
  requestPaymentDB,
  listPaymentRequestsDB,
  respondToPaymentRequestDB,
  parseAddonIds,
  getTenantCurrency,
};

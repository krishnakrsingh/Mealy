/**
 * Bar tabs (feature 1.24).
 *
 * A tab is a running bill for a guest at the bar: drinks are added over the
 * evening, the tab is closed onto an order (or paid directly) and a void needs
 * a reason. Totals are computed from the live items, never stored, so a voided
 * line can never leak into the bill.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

const TAB_STATUSES = ["open", "closed", "void"];

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/** Is a tab still editable? */
function canMutateTab(status) {
  return String(status) === "open";
}

/**
 * Total a tab's items, ignoring voided lines.
 * @param {Array} items
 * @returns {{ lines:number, quantity:number, subtotal_minor:number }}
 */
function computeTabTotals(items) {
  const live = (Array.isArray(items) ? items : []).filter((item) => !item.voided_at);
  let quantity = 0;
  let subtotal = 0;
  for (const item of live) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unit =
      item.unit_price_minor !== undefined && item.unit_price_minor !== null
        ? Math.round(Number(item.unit_price_minor) || 0)
        : money.toMinor(item.unit_price);
    quantity += qty;
    subtotal += qty * unit;
  }
  return { lines: live.length, quantity, subtotal_minor: subtotal };
}

/** A tab row as the API returns it. */
function toBarTab(row, items = []) {
  const mapped = (items || []).map((item) => ({
    id: item.id,
    menu_item_id: item.menu_item_id ?? null,
    name: item.name,
    quantity: Number(item.quantity) || 0,
    unit_price_minor: money.toMinor(item.unit_price),
    notes: item.notes || null,
    voided_at: item.voided_at || null,
    added_by: item.added_by || null,
    created_at: item.created_at,
  }));
  return {
    id: row.id,
    name: row.name,
    table_id: row.table_id ?? null,
    customer_id: row.customer_id ?? null,
    status: row.status,
    order_id: row.order_id ?? null,
    opened_by: row.opened_by || null,
    closed_by: row.closed_by || null,
    opened_at: row.opened_at,
    closed_at: row.closed_at || null,
    notes: row.notes || null,
    items: mapped,
    totals: computeTabTotals(mapped),
  };
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

exports.createBarTabDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "A tab needs a name");

  const created = await withTransaction(async (conn) => {
    const [ins] = await conn.query(
      `INSERT INTO bar_tabs
         (tenant_id, outlet_id, table_id, customer_id, name, status, opened_by, notes)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
      [
        tenantId,
        payload.outlet_id ?? null,
        payload.table_id ?? null,
        payload.customer_id ?? null,
        name.slice(0, 150),
        username,
        payload.notes ? String(payload.notes).slice(0, 500) : null,
      ]
    );
    const [rows] = await conn.query(`SELECT * FROM bar_tabs WHERE id = ? AND tenant_id = ?`, [
      ins.insertId,
      tenantId,
    ]);
    return rows[0];
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "bar_tab",
        entity_id: created.id,
        summary: `Bar tab "${created.name}" opened`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* ignore */
  }
  events().emit("bar_tab.opened", { tenant_id: tenantId, tab_id: created.id });
  return toBarTab(created, []);
};

exports.listBarTabsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("status = ?");
    params.push(String(filters.status));
  }
  if (filters.outlet_id) {
    where.push("outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  const rows = await query(
    `SELECT * FROM bar_tabs WHERE ${where.join(" AND ")} ORDER BY opened_at DESC LIMIT 200`,
    params
  );
  const out = [];
  for (const row of rows) {
    const items = await query(
      `SELECT * FROM bar_tab_items WHERE tab_id = ? AND tenant_id = ? ORDER BY id`,
      [row.id, tenantId]
    );
    out.push(toBarTab(row, items));
  }
  return out;
};

exports.getBarTabDB = async (tenantId, id) => {
  const { queryOne, query } = pool();
  const row = await queryOne(`SELECT * FROM bar_tabs WHERE id = ? AND tenant_id = ? LIMIT 1`, [
    Number(id),
    tenantId,
  ]);
  if (!row) throw AppError.notFound("BAR_TAB_NOT_FOUND", "Bar tab not found");
  const items = await query(`SELECT * FROM bar_tab_items WHERE tab_id = ? AND tenant_id = ? ORDER BY id`, [
    Number(id),
    tenantId,
  ]);
  return toBarTab(row, items);
};

exports.addBarTabItemDB = async (tenantId, tabId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "An item needs a name");
  const quantity = Math.max(1, Number(payload.quantity) || 1);
  const unitMinor =
    payload.unit_price_minor !== undefined && payload.unit_price_minor !== null
      ? Math.max(0, Math.round(Number(payload.unit_price_minor) || 0))
      : Math.max(0, money.toMinor(payload.unit_price));

  await withTransaction(async (conn) => {
    const [tabs] = await conn.query(`SELECT * FROM bar_tabs WHERE id = ? AND tenant_id = ? FOR UPDATE`, [
      Number(tabId),
      tenantId,
    ]);
    const tab = tabs[0];
    if (!tab) throw AppError.notFound("BAR_TAB_NOT_FOUND", "Bar tab not found");
    if (!canMutateTab(tab.status)) {
      throw AppError.conflict("BAR_TAB_NOT_OPEN", `This tab is already ${tab.status}`);
    }
    await conn.query(
      `INSERT INTO bar_tab_items
         (tenant_id, tab_id, menu_item_id, name, quantity, unit_price, notes, added_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        Number(tabId),
        payload.menu_item_id ?? null,
        name.slice(0, 200),
        quantity,
        money.toMajor(unitMinor),
        payload.notes ? String(payload.notes).slice(0, 255) : null,
        username,
      ]
    );
  });

  return exports.getBarTabDB(tenantId, tabId);
};

exports.voidBarTabItemDB = async (tenantId, tabId, itemId, payload = {}, username = null) => {
  const reason = String(payload.reason || "").trim();
  if (!reason) throw AppError.badRequest("VALIDATION_ERROR", "A void needs a reason");

  const { query } = pool();
  const result = await query(
    `UPDATE bar_tab_items SET voided_at = NOW(), notes = CONCAT(COALESCE(notes, ''), ' [void: ', ?, ']')
      WHERE id = ? AND tab_id = ? AND tenant_id = ? AND voided_at IS NULL`,
    [reason.slice(0, 200), Number(itemId), Number(tabId), tenantId]
  );
  if (!result.affectedRows) {
    throw AppError.notFound("BAR_TAB_ITEM_NOT_FOUND", "Bar tab item not found or already voided");
  }

  try {
    await audit().record(
      {
        action: audit().ACTIONS.VOID,
        entity: "bar_tab_item",
        entity_id: Number(itemId),
        summary: `Bar tab item voided: ${reason}`,
        meta: { tab_id: Number(tabId) },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* ignore */
  }

  return exports.getBarTabDB(tenantId, tabId);
};

/**
 * Close a tab. When `order_id` is supplied the bar bill is handed to that
 * order for payment; otherwise the tab is settled directly and the caller
 * records the payment through the payments service.
 */
exports.closeBarTabDB = async (tenantId, tabId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const closed = await withTransaction(async (conn) => {
    const [rows] = await conn.query(`SELECT * FROM bar_tabs WHERE id = ? AND tenant_id = ? FOR UPDATE`, [
      Number(tabId),
      tenantId,
    ]);
    const tab = rows[0];
    if (!tab) throw AppError.notFound("BAR_TAB_NOT_FOUND", "Bar tab not found");
    if (!canMutateTab(tab.status)) {
      throw AppError.conflict("BAR_TAB_NOT_OPEN", `This tab is already ${tab.status}`);
    }
    const [items] = await conn.query(
      `SELECT * FROM bar_tab_items WHERE tab_id = ? AND tenant_id = ?`,
      [Number(tabId), tenantId]
    );
    const totals = computeTabTotals(items);
    if (totals.lines === 0) {
      throw AppError.badRequest("EMPTY_BAR_TAB", "A tab needs at least one live item before it can be closed");
    }
    await conn.query(
      `UPDATE bar_tabs SET status = 'closed', closed_by = ?, closed_at = NOW(), order_id = ?,
              notes = CONCAT(COALESCE(notes, ''), ?)
        WHERE id = ? AND tenant_id = ?`,
      [
        username,
        payload.order_id ?? null,
        payload.notes ? ` [closed: ${String(payload.notes).slice(0, 200)}]` : "",
        Number(tabId),
        tenantId,
      ]
    );
    return { ...tab, status: "closed", order_id: payload.order_id ?? null };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.PAYMENT,
        entity: "bar_tab",
        entity_id: Number(tabId),
        summary: `Bar tab "${closed.name}" closed`,
        meta: { order_id: payload.order_id ?? null },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* ignore */
  }
  events().emit("bar_tab.closed", { tenant_id: tenantId, tab_id: Number(tabId) });
  return exports.getBarTabDB(tenantId, tabId);
};

exports.voidBarTabDB = async (tenantId, tabId, payload = {}, username = null) => {
  const reason = String(payload.reason || "").trim();
  if (!reason) throw AppError.badRequest("VALIDATION_ERROR", "A void needs a reason");

  const { query } = pool();
  const result = await query(
    `UPDATE bar_tabs SET status = 'void', closed_by = ?, closed_at = NOW(),
            notes = CONCAT(COALESCE(notes, ''), ' [void: ', ?, ']')
      WHERE id = ? AND tenant_id = ? AND status = 'open'`,
    [username, reason.slice(0, 200), Number(tabId), tenantId]
  );
  if (!result.affectedRows) {
    throw AppError.conflict("BAR_TAB_NOT_OPEN", "Only an open tab can be voided");
  }
  try {
    await audit().record(
      {
        action: audit().ACTIONS.VOID,
        entity: "bar_tab",
        entity_id: Number(tabId),
        summary: `Bar tab voided: ${reason}`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* ignore */
  }
  return exports.getBarTabDB(tenantId, tabId);
};

exports.TAB_STATUSES = TAB_STATUSES;
exports.canMutateTab = canMutateTab;
exports.computeTabTotals = computeTabTotals;
exports.toBarTab = toBarTab;

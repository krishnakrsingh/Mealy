/**
 * Voids.
 *
 * Voiding an order item or a whole order always requires a reason. Some
 * reasons require a manager approval; some reasons restore the stock that was
 * deducted when the item was sold.
 *
 * Every void writes an `order_events` row (and an audit row) so the trail is
 * complete.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Row lock helper. The DB pool is loaded lazily so the pure helpers of this
 * module stay importable without a database.
 */
function lockRows(conn, sql, params = []) {
  return pool().lockRows(conn, sql, params);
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

let _inventory = null;
function inventory() {
  if (!_inventory) _inventory = require("./inventory.service");
  return _inventory;
}

/* -------------------------------------------------------------------------- */
/* Void reasons                                                                */
/* -------------------------------------------------------------------------- */

exports.getVoidReasonsDB = async (tenantId, appliesTo = null) => {
  const { query } = pool();
  const params = [tenantId];
  let filter = "";
  if (appliesTo) {
    filter = " AND applies_to = ?";
    params.push(appliesTo);
  }
  return query(
    `SELECT * FROM void_reasons WHERE tenant_id = ?${filter} ORDER BY applies_to ASC, reason ASC`,
    params
  );
};

exports.saveVoidReasonDB = async (tenantId, payload) => {
  const { query } = pool();
  const {
    id = null,
    reason,
    applies_to = "order_item",
    requires_manager = false,
    restores_stock = true,
    is_active = true,
  } = payload || {};
  if (!reason) throw AppError.badRequest("VALIDATION_ERROR", "reason is required");

  if (id) {
    await query(
      `UPDATE void_reasons SET reason = ?, applies_to = ?, requires_manager = ?, restores_stock = ?, is_active = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        reason,
        applies_to,
        requires_manager ? 1 : 0,
        restores_stock ? 1 : 0,
        is_active ? 1 : 0,
        id,
        tenantId,
      ]
    );
    return id;
  }
  const rows = await query(
    `INSERT INTO void_reasons (tenant_id, reason, applies_to, requires_manager, restores_stock, is_active)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tenantId, reason, applies_to, requires_manager ? 1 : 0, restores_stock ? 1 : 0, is_active ? 1 : 0]
  );
  return rows.insertId;
};

exports.deleteVoidReasonDB = async (tenantId, id) => {
  const { query } = pool();
  await query(`DELETE FROM void_reasons WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* Stock reversal (shared with refunds)                                        */
/* -------------------------------------------------------------------------- */

/**
 * Put the inventory that was consumed by a set of order items back into stock.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {Array} items order item rows (need id, item_id, variant_id, quantity, addons)
 * @param {object} options { note, username }
 * @returns {Promise<Array>} the inventory movements that were applied
 */
async function restoreStockForItems(conn, tenantId, items, options = {}) {
  const { note = "Stock restored", username = null } = options;
  if (!items || !items.length) return [];

  /* collect the recipe consumption per inventory item */
  const usage = new Map();
  for (const item of items) {
    if (!item.item_id) continue;
    const quantity = Number(item.quantity) || 0;
    if (quantity <= 0) continue;

    const addonIds = parseAddons(item.addons);
    const [recipes] = await conn.query(
      `SELECT mr.inventory_item_id, mr.quantity, mr.variant_id, mr.addon_id
         FROM menu_item_recipes mr
        WHERE mr.menu_item_id = ? AND mr.tenant_id = ?`,
      [item.item_id, tenantId]
    );

    for (const recipe of recipes) {
      if (recipe.variant_id && Number(recipe.variant_id) !== Number(item.variant_id || 0)) continue;
      if (recipe.addon_id && !addonIds.includes(Number(recipe.addon_id))) continue;
      const qty = Number(recipe.quantity) * quantity;
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const key = recipe.inventory_item_id;
      usage.set(key, (usage.get(key) || 0) + qty);
    }
  }

  const movements = [];
  for (const [inventoryItemId, quantity] of usage.entries()) {
    const rows = await lockRows(
        conn,
        `SELECT id, quantity, min_quantity_threshold FROM inventory_items WHERE id = ? AND tenant_id = ?`,
        [inventoryItemId, tenantId]
      );
    const current = rows[0];
    if (!current) continue;

    /* a restock always goes through the shared primitive (MON-04) */
    const result = await inventory().applyStockDelta(conn, {
      tenantId,
      itemId: Number(inventoryItemId),
      delta: quantity,
      type: "IN",
      log: {
        note,
        createdBy: username,
        referenceType: "void",
      },
    });

    movements.push({
      inventory_item_id: Number(inventoryItemId),
      quantity,
      previous_quantity: result.previousQuantity,
      new_quantity: result.newQuantity,
    });
  }

  return movements;
}

function parseAddons(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
  } catch (e) {
    return [];
  }
}

exports.restoreStockForItems = restoreStockForItems;

/* -------------------------------------------------------------------------- */
/* Void an order item                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Void a single order item.
 *
 * @param {number} tenantId
 * @param {number} orderItemId
 * @param {object} payload { reason_id, username, is_manager, note }
 */
exports.voidOrderItemDB = async (tenantId, orderItemId, payload = {}) => {
  const { withTransaction } = pool();
  const { reason_id, username = null, is_manager = false, note = null } = payload;

  if (!reason_id) throw AppError.badRequest("VOID_REASON_REQUIRED", "A void reason is required");

  const result = await withTransaction(async (conn) => {
    const [reasonRows] = await conn.query(
      `SELECT * FROM void_reasons WHERE id = ? AND tenant_id = ?`,
      [reason_id, tenantId]
    );
    const reason = reasonRows[0];
    if (!reason) throw AppError.notFound("VOID_REASON_NOT_FOUND", "Void reason not found");
    if (!reason.is_active) {
      throw AppError.badRequest("VOID_REASON_INACTIVE", "This void reason is not active");
    }
    if (reason.requires_manager && !is_manager) {
      throw AppError.forbidden("VOID_REQUIRES_MANAGER", "This void reason requires a manager approval");
    }

    const itemRows = await lockRows(
        conn,
        `SELECT oi.*, o.invoice_id, o.tenant_id AS order_tenant
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
        WHERE oi.id = ? AND oi.tenant_id = ?`,
        [orderItemId, tenantId]
      );
    const item = itemRows[0];
    if (!item) throw AppError.notFound("ORDER_ITEM_NOT_FOUND", "Order item not found");
    if (item.status === "voided") {
      throw AppError.conflict("ITEM_ALREADY_VOIDED", "This item has already been voided");
    }
    if (item.status === "served" || item.status === "delivered") {
      throw AppError.conflict("ITEM_ALREADY_SERVED", "A served item cannot be voided");
    }

    const before = {
      status: item.status,
      quantity: item.quantity,
      price: item.price,
      line_discount_amount: item.line_discount_amount,
      tax_amount: item.tax_amount,
    };

    await conn.query(
      `UPDATE order_items
          SET status = 'voided', void_reason_id = ?, voided_by = ?, voided_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [reason_id, username, orderItemId, tenantId]
    );

    /* remove the discount that was applied to this line */
    if (Number(item.line_discount_amount) > 0) {
      await conn.query(
        `UPDATE order_discounts SET discount_amount = GREATEST(0, discount_amount - ?) WHERE tenant_id = ? AND order_item_id = ?`,
        [item.line_discount_amount, tenantId, orderItemId]
      );
    }

    let movements = [];
    if (reason.restores_stock) {
      movements = await restoreStockForItems(conn, tenantId, [item], {
        note: `Void of order item #${orderItemId}: ${reason.reason}`,
        username,
      });
    }

    /* recompute the order totals */
    await recomputeOrderTotals(conn, tenantId, item.order_id);

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, order_item_id, invoice_id, event_type, actor, reason, before_data, after_data)
       VALUES (?, ?, ?, ?, 'order_item.voided', ?, ?, ?, ?)`,
      [
        tenantId,
        item.order_id,
        orderItemId,
        item.invoice_id,
        username,
        reason.reason,
        JSON.stringify(before),
        JSON.stringify({ status: "voided", void_reason_id: reason_id, note }),
      ]
    );

    return { item, reason, movements };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.VOID,
        entity: "order_item",
        entity_id: orderItemId,
        summary: `Voided order item #${orderItemId}: ${result.reason.reason}`,
        before: { status: result.item.status },
        after: { status: "voided" },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("order_item.voided", {
    tenant_id: tenantId,
    order_id: result.item.order_id,
    order_item_id: orderItemId,
    reason: result.reason.reason,
  });

  return result;
};

/**
 * Void a whole order.
 */
exports.voidOrderDB = async (tenantId, orderId, payload = {}) => {
  const { withTransaction } = pool();
  const { reason_id, username = null, is_manager = false, note = null } = payload;

  if (!reason_id) throw AppError.badRequest("VOID_REASON_REQUIRED", "A void reason is required");

  const result = await withTransaction(async (conn) => {
    const [reasonRows] = await conn.query(
      `SELECT * FROM void_reasons WHERE id = ? AND tenant_id = ?`,
      [reason_id, tenantId]
    );
    const reason = reasonRows[0];
    if (!reason) throw AppError.notFound("VOID_REASON_NOT_FOUND", "Void reason not found");
    if (!reason.is_active) {
      throw AppError.badRequest("VOID_REASON_INACTIVE", "This void reason is not active");
    }
    if (reason.requires_manager && !is_manager) {
      throw AppError.forbidden("VOID_REQUIRES_MANAGER", "This void reason requires a manager approval");
    }

    const orderRows = await lockRows(
        conn,
        `SELECT * FROM orders WHERE id = ? AND tenant_id = ?`,
        [orderId, tenantId]
      );
    const order = orderRows[0];
    if (!order) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");
    if (order.status === "cancelled") {
      throw AppError.conflict("ORDER_ALREADY_CANCELLED", "This order has already been cancelled");
    }

    /* a paid order cannot be voided — it must be refunded */
    const [paymentRows] = await conn.query(
      `SELECT COUNT(*) AS total FROM payments WHERE tenant_id = ? AND order_id = ? AND status IN ('captured','settled','authorized')`,
      [tenantId, orderId]
    );
    if (Number(paymentRows[0]?.total || 0) > 0) {
      throw AppError.conflict(
        "ORDER_HAS_PAYMENTS",
        "This order has payments. Refund them before voiding the order."
      );
    }

    const itemRows = await lockRows(
        conn,
        `SELECT oi.* FROM order_items oi WHERE oi.order_id = ? AND oi.tenant_id = ? AND oi.status <> 'voided'`,
        [orderId, tenantId]
      );

    await conn.query(
      `UPDATE order_items SET status = 'voided', void_reason_id = ?, voided_by = ?, voided_at = NOW()
        WHERE order_id = ? AND tenant_id = ? AND status <> 'voided'`,
      [reason_id, username, orderId, tenantId]
    );

    let movements = [];
    if (reason.restores_stock) {
      movements = await restoreStockForItems(conn, tenantId, itemRows, {
        note: `Void of order #${orderId}: ${reason.reason}`,
        username,
      });
    }

    await conn.query(
      `UPDATE orders SET status = 'cancelled', cancelled_reason = ?, cancelled_by = ?, payment_status = 'cancelled'
        WHERE id = ? AND tenant_id = ?`,
      [reason.reason, username, orderId, tenantId]
    );

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, reason, before_data, after_data)
       VALUES (?, ?, ?, 'order.voided', ?, ?, ?, ?)`,
      [
        tenantId,
        orderId,
        order.invoice_id,
        username,
        reason.reason,
        JSON.stringify({ status: order.status }),
        JSON.stringify({ status: "cancelled", note }),
      ]
    );

    return { order, reason, movements, items: itemRows.length };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.VOID,
        entity: "order",
        entity_id: orderId,
        summary: `Voided order #${orderId}: ${result.reason.reason}`,
        before: { status: result.order.status },
        after: { status: "cancelled" },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("order.voided", {
    tenant_id: tenantId,
    order_id: orderId,
    reason: result.reason.reason,
  });

  return result;
};

/**
 * Recompute the money of an order after its items changed.
 */
async function recomputeOrderTotals(conn, tenantId, orderId) {
  const [rows] = await conn.query(
    `SELECT oi.price, oi.quantity, oi.line_discount_amount, oi.tax_amount,
            COALESCE(mi.price, 0) AS item_price
       FROM order_items oi
       LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
      WHERE oi.order_id = ? AND oi.tenant_id = ? AND oi.status <> 'voided'`,
    [orderId, tenantId]
  );

  let subTotal = 0;
  let taxTotal = 0;
  for (const row of rows) {
    subTotal += (Number(row.price) || 0) * (Number(row.quantity) || 0);
    taxTotal += Number(row.tax_amount) || 0;
  }
  const discount = Math.round(subTotal * 100) / 100;

  await conn.query(
    `UPDATE orders SET discount_total = ? WHERE id = ? AND tenant_id = ?`,
    [discount, orderId, tenantId]
  );

  const [orderRows] = await conn.query(
    `SELECT invoice_id FROM orders WHERE id = ? AND tenant_id = ?`,
    [orderId, tenantId]
  );
  const invoiceId = orderRows[0]?.invoice_id;
  if (!invoiceId) return;

  const [invoiceRows] = await conn.query(
    `SELECT service_charge_total, tip_total FROM invoices WHERE id = ? AND tenant_id = ?`,
    [invoiceId, tenantId]
  );
  const invoice = invoiceRows[0];
  if (!invoice) return;

  const total = subTotal - discount + taxTotal + Number(invoice.service_charge_total || 0) + Number(invoice.tip_total || 0);
  await conn.query(
    `UPDATE invoices SET sub_total = ?, tax_total = ?, total = ? WHERE id = ? AND tenant_id = ?`,
    [subTotal, taxTotal, Math.round(total * 100) / 100, invoiceId, tenantId]
  );
}

exports.recomputeOrderTotals = recomputeOrderTotals;

/**
 * Discounts.
 *
 * The decision logic lives in the pure engine (`discount_engine.service.js`);
 * this module is the persistence + orchestration layer:
 *   - CRUD for `discounts`, `discount_targets`, `discount_conditions`
 *   - CRUD for `discount_reasons` (per-role % / amount limits, manager rules)
 *   - applying a discount to an order and persisting the result in
 *     `order_discounts` (with the exact per-line allocation).
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const { evaluateDiscounts } = require("./discount_engine.service");
const { assertDiscountApproval } = require("./pos/pricing");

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

/* -------------------------------------------------------------------------- */
/* CRUD: discounts                                                              */
/* -------------------------------------------------------------------------- */

const DISCOUNT_COLUMNS = `id, tenant_id, name, description, type, value, buy_x_quantity,
  get_y_quantity, buy_x_get_y_discount_percent, scope, application, stacking_mode, priority,
  tax_treatment, max_discount_amount, min_order_amount, valid_from, valid_to, valid_days,
  valid_from_time, valid_to_time, usage_limit, used_count, per_user_limit, requires_approval,
  is_active, created_by, created_at, updated_at`;

async function loadTargets(conn, tenantId, discountIds) {
  if (!discountIds.length) return new Map();
  const placeholders = discountIds.map(() => "?").join(",");
  const rows = await conn.query(
    `SELECT * FROM discount_targets WHERE tenant_id = ? AND discount_id IN (${placeholders})`,
    [tenantId, ...discountIds]
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.discount_id)) map.set(row.discount_id, []);
    map.get(row.discount_id).push({
      target_type: row.target_type,
      target_id: row.target_id,
    });
  }
  return map;
}

async function loadConditions(conn, tenantId, discountIds) {
  if (!discountIds.length) return new Map();
  const placeholders = discountIds.map(() => "?").join(",");
  const rows = await conn.query(
    `SELECT * FROM discount_conditions WHERE tenant_id = ? AND discount_id IN (${placeholders})`,
    [tenantId, ...discountIds]
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.discount_id)) map.set(row.discount_id, []);
    map.get(row.discount_id).push({
      condition_type: row.condition_type,
      operator: row.operator,
      value: row.value,
    });
  }
  return map;
}

exports.getDiscountsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["d.tenant_id = ?"];
  const params = [tenantId];
  if (filters.is_active !== undefined && filters.is_active !== null && filters.is_active !== "") {
    where.push("d.is_active = ?");
    params.push(Number(filters.is_active) ? 1 : 0);
  }
  if (filters.type) {
    where.push("d.type = ?");
    params.push(filters.type);
  }
  if (filters.scope) {
    where.push("d.scope = ?");
    params.push(filters.scope);
  }
  if (filters.application) {
    where.push("d.application = ?");
    params.push(filters.application);
  }
  if (filters.search) {
    where.push("(d.name LIKE ? OR d.description LIKE ?)");
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }

  const rows = await query(
    `SELECT ${DISCOUNT_COLUMNS}
       FROM discounts d
      WHERE ${where.join(" AND ")}
      ORDER BY d.priority ASC, d.id ASC`,
    params
  );

  const { withTransaction } = pool();
  const targets = await withTransaction((conn) => loadTargets(conn, tenantId, rows.map((r) => r.id)));
  const conditions = await withTransaction((conn) =>
    loadConditions(conn, tenantId, rows.map((r) => r.id))
  );

  return rows.map((row) => ({
    ...row,
    targets: targets.get(row.id) || [],
    conditions: conditions.get(row.id) || [],
  }));
};

exports.getDiscountDB = async (tenantId, discountId) => {
  const { query, queryOne } = pool();
  const row = await queryOne(
    `SELECT ${DISCOUNT_COLUMNS} FROM discounts d WHERE d.id = ? AND d.tenant_id = ?`,
    [discountId, tenantId]
  );
  if (!row) throw AppError.notFound("DISCOUNT_NOT_FOUND", "Discount not found");
  const { withTransaction } = pool();
  const targets = await withTransaction((conn) => loadTargets(conn, tenantId, [discountId]));
  const conditions = await withTransaction((conn) => loadConditions(conn, tenantId, [discountId]));
  return {
    ...row,
    targets: targets.get(discountId) || [],
    conditions: conditions.get(discountId) || [],
  };
};

exports.saveDiscountDB = async (tenantId, payload, username = null) => {
  const { withTransaction } = pool();
  const {
    id = null,
    name,
    description = null,
    type = "percentage",
    value = 0,
    buy_x_quantity = null,
    get_y_quantity = null,
    buy_x_get_y_discount_percent = 100,
    scope = "order",
    application = "manual",
    stacking_mode = "allow",
    priority = 100,
    tax_treatment = "tax_after_discount",
    max_discount_amount = null,
    min_order_amount = null,
    valid_from = null,
    valid_to = null,
    valid_days = null,
    valid_from_time = null,
    valid_to_time = null,
    usage_limit = null,
    per_user_limit = null,
    requires_approval = false,
    is_active = true,
    targets = [],
    conditions = [],
  } = payload || {};

  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "Discount name is required");
  if (!["percentage", "fixed", "buy_x_get_y"].includes(type)) {
    throw AppError.badRequest("VALIDATION_ERROR", "Invalid discount type");
  }
  if (type === "percentage" && (Number(value) < 0 || Number(value) > 100)) {
    throw AppError.badRequest("VALIDATION_ERROR", "A percentage discount must be between 0 and 100");
  }
  if (type === "buy_x_get_y" && (!buy_x_quantity || !get_y_quantity)) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "buy_x_quantity and get_y_quantity are required for a buy_x_get_y discount"
    );
  }

  return withTransaction(async (conn) => {
    let discountId = id;
    if (discountId) {
      const existing = await lockRows(
        conn,
        `SELECT id FROM discounts WHERE id = ? AND tenant_id = ?`,
        [discountId, tenantId]
      );
      if (!existing.length) {
        throw AppError.notFound("DISCOUNT_NOT_FOUND", "Discount not found");
      }
      await conn.query(
        `UPDATE discounts SET
            name = ?, description = ?, type = ?, value = ?, buy_x_quantity = ?, get_y_quantity = ?,
            buy_x_get_y_discount_percent = ?, scope = ?, application = ?, stacking_mode = ?, priority = ?,
            tax_treatment = ?, max_discount_amount = ?, min_order_amount = ?, valid_from = ?, valid_to = ?,
            valid_days = ?, valid_from_time = ?, valid_to_time = ?, usage_limit = ?, per_user_limit = ?,
            requires_approval = ?, is_active = ?
          WHERE id = ? AND tenant_id = ?`,
        [
          name,
          description,
          type,
          value,
          buy_x_quantity,
          get_y_quantity,
          buy_x_get_y_discount_percent,
          scope,
          application,
          stacking_mode,
          priority,
          tax_treatment,
          max_discount_amount,
          min_order_amount,
          valid_from,
          valid_to,
          valid_days ? JSON.stringify(valid_days) : null,
          valid_from_time,
          valid_to_time,
          usage_limit,
          per_user_limit,
          requires_approval ? 1 : 0,
          is_active ? 1 : 0,
          discountId,
          tenantId,
        ]
      );
      await conn.query(`DELETE FROM discount_targets WHERE discount_id = ? AND tenant_id = ?`, [
        discountId,
        tenantId,
      ]);
      await conn.query(`DELETE FROM discount_conditions WHERE discount_id = ? AND tenant_id = ?`, [
        discountId,
        tenantId,
      ]);
    } else {
      const [ins] = await conn.query(
        `INSERT INTO discounts
           (tenant_id, name, description, type, value, buy_x_quantity, get_y_quantity,
            buy_x_get_y_discount_percent, scope, application, stacking_mode, priority, tax_treatment,
            max_discount_amount, min_order_amount, valid_from, valid_to, valid_days, valid_from_time,
            valid_to_time, usage_limit, per_user_limit, requires_approval, is_active, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          name,
          description,
          type,
          value,
          buy_x_quantity,
          get_y_quantity,
          buy_x_get_y_discount_percent,
          scope,
          application,
          stacking_mode,
          priority,
          tax_treatment,
          max_discount_amount,
          min_order_amount,
          valid_from,
          valid_to,
          valid_days ? JSON.stringify(valid_days) : null,
          valid_from_time,
          valid_to_time,
          usage_limit,
          per_user_limit,
          requires_approval ? 1 : 0,
          is_active ? 1 : 0,
          username,
        ]
      );
      discountId = ins.insertId;
    }

    for (const target of targets || []) {
      if (!target || !target.target_id) continue;
      await conn.query(
        `INSERT IGNORE INTO discount_targets (discount_id, target_type, target_id, tenant_id)
         VALUES (?, ?, ?, ?)`,
        [discountId, target.target_type, String(target.target_id), tenantId]
      );
    }

    for (const condition of conditions || []) {
      if (!condition || !condition.condition_type) continue;
      await conn.query(
        `INSERT INTO discount_conditions (discount_id, condition_type, operator, value, tenant_id)
         VALUES (?, ?, ?, ?, ?)`,
        [
          discountId,
          condition.condition_type,
          condition.operator || "eq",
          condition.value === null || condition.value === undefined
            ? null
            : String(condition.value),
          tenantId,
        ]
      );
    }

    return discountId;
  });
};

exports.deleteDiscountDB = async (tenantId, discountId) => {
  const { query } = pool();
  await query(`DELETE FROM discounts WHERE id = ? AND tenant_id = ?`, [discountId, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* CRUD: discount reasons                                                       */
/* -------------------------------------------------------------------------- */

exports.getDiscountReasonsDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT * FROM discount_reasons WHERE tenant_id = ? ORDER BY reason ASC`,
    [tenantId]
  );
};

exports.saveDiscountReasonDB = async (tenantId, payload) => {
  const { query } = pool();
  const {
    id = null,
    reason,
    requires_manager = false,
    max_percent = null,
    max_amount = null,
    is_active = true,
  } = payload || {};
  if (!reason) throw AppError.badRequest("VALIDATION_ERROR", "Reason is required");

  if (id) {
    await query(
      `UPDATE discount_reasons SET reason = ?, requires_manager = ?, max_percent = ?, max_amount = ?, is_active = ?
        WHERE id = ? AND tenant_id = ?`,
      [reason, requires_manager ? 1 : 0, max_percent, max_amount, is_active ? 1 : 0, id, tenantId]
    );
    return id;
  }
  const rows = await query(
    `INSERT INTO discount_reasons (tenant_id, reason, requires_manager, max_percent, max_amount, is_active)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tenantId, reason, requires_manager ? 1 : 0, max_percent, max_amount, is_active ? 1 : 0]
  );
  return rows.insertId;
};

exports.deleteDiscountReasonDB = async (tenantId, id) => {
  const { query } = pool();
  await query(`DELETE FROM discount_reasons WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* Order discounts                                                              */
/* -------------------------------------------------------------------------- */

exports.getOrderDiscountsDB = async (tenantId, orderId) => {
  const { query } = pool();
  return query(
    `SELECT od.*, d.name AS discount_name, dr.reason AS reason_text, c.code AS coupon_code
       FROM order_discounts od
       LEFT JOIN discounts d ON d.id = od.discount_id AND d.tenant_id = od.tenant_id
       LEFT JOIN discount_reasons dr ON dr.id = od.reason_id AND dr.tenant_id = od.tenant_id
       LEFT JOIN coupons c ON c.id = od.coupon_id AND c.tenant_id = od.tenant_id
      WHERE od.tenant_id = ? AND od.order_id = ?
      ORDER BY od.id ASC`,
    [tenantId, orderId]
  );
};

/**
 * Load the order lines in the shape the pure engine expects.
 */
async function loadOrderLines(conn, tenantId, orderId) {
  const [rows] = await conn.query(
    `SELECT oi.id, oi.item_id, oi.quantity, oi.price, oi.line_discount_amount, oi.tax_rate,
            oi.tax_type, oi.tax_amount, oi.is_complimentary, oi.seat_number, oi.status,
            mi.category AS category_id, o.table_id, o.order_type, o.id AS order_id
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
       LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
      WHERE oi.order_id = ? AND oi.tenant_id = ? AND oi.status <> 'voided'
      ORDER BY oi.id ASC`,
    [orderId, tenantId]
  );

  return rows.map((row) => ({
    id: row.id,
    item_id: row.item_id,
    category_id: row.category_id,
    table_id: row.table_id,
    order_type: row.order_type,
    seat: row.seat_number,
    quantity: row.quantity,
    unit_price_minor: Math.round(Number(row.price || 0) * 100),
    tax_rate: Number(row.tax_rate) || 0,
    tax_type: row.tax_type === "inclusive" ? "inclusive" : "exclusive",
    order_id: row.order_id,
  }));
}

/**
 * Apply discounts to an order.
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @param {object} payload
 * @param {Array}  payload.discount_ids  discounts the user picked (manual)
 * @param {number} [payload.reason_id]    discount reason (limits + approval)
 * @param {boolean}[payload.is_manager]
 * @param {Array}  [payload.coupon_ids]   coupons redeemed on this order
 * @returns {Promise<object>} the evaluation result + persisted rows
 */
exports.applyDiscountsToOrderDB = async (tenantId, orderId, payload = {}) => {
  const { withTransaction, queryOne } = pool();
  const {
    discount_ids = [],
    coupon_ids = [],
    reason_id = null,
    is_manager = false,
    username = null,
    now = new Date(),
    customer_segment = null,
    item_quantity = null,
  } = payload;

  const result = await withTransaction(async (conn) => {
    const orderRows = await lockRows(
        conn,
        `SELECT * FROM orders WHERE id = ? AND tenant_id = ?`,
        [orderId, tenantId]
      );
    const order = orderRows[0];
    if (!order) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");

    const lines = await loadOrderLines(conn, tenantId, orderId);
    if (!lines.length) {
      throw AppError.badRequest("ORDER_HAS_NO_ITEMS", "The order has no items to discount");
    }

    /* the discounts we consider */
    const candidates = [];
    const manualIds = new Set(discount_ids.map(String));

    if (discount_ids.length) {
      const placeholders = discount_ids.map(() => "?").join(",");
      const [rows] = await conn.query(
        `SELECT * FROM discounts WHERE tenant_id = ? AND id IN (${placeholders})`,
        [tenantId, ...discount_ids]
      );
      const targets = await loadTargets(conn, tenantId, rows.map((r) => r.id));
      const conditions = await loadConditions(conn, tenantId, rows.map((r) => r.id));
      for (const row of rows) {
        candidates.push({
          ...row,
          targets: targets.get(row.id) || [],
          conditions: conditions.get(row.id) || [],
        });
      }
    }

    /* automatic discounts are always considered */
    const [autoRows] = await conn.query(
      `SELECT * FROM discounts WHERE tenant_id = ? AND application = 'automatic' AND is_active = 1`,
      [tenantId]
    );
    if (autoRows.length) {
      const autoIds = autoRows.map((r) => r.id);
      const targets = await loadTargets(conn, tenantId, autoIds);
      const conditions = await loadConditions(conn, tenantId, autoIds);
      for (const row of autoRows) {
        if (manualIds.has(String(row.id))) continue;
        candidates.push({
          ...row,
          targets: targets.get(row.id) || [],
          conditions: conditions.get(row.id) || [],
        });
      }
    }

    /* reason (limits + manager requirement) */
    let reason = null;
    if (reason_id) {
      const [reasonRows] = await conn.query(
        `SELECT * FROM discount_reasons WHERE id = ? AND tenant_id = ?`,
        [reason_id, tenantId]
      );
      reason = reasonRows[0] || null;
      if (!reason) throw AppError.notFound("REASON_NOT_FOUND", "Discount reason not found");
    }

    /* already applied discounts (so the same one is never applied twice) */
    const [appliedRows] = await conn.query(
      `SELECT discount_id FROM order_discounts WHERE tenant_id = ? AND order_id = ? AND discount_id IS NOT NULL`,
      [tenantId, orderId]
    );
    const alreadyApplied = appliedRows.map((r) => String(r.discount_id));

    const evaluation = evaluateDiscounts({
      lines,
      discounts: candidates,
      now,
      context: {
        isManager: Boolean(is_manager),
        reason,
        manualDiscountIds: [...manualIds],
        appliedDiscountIds: alreadyApplied,
        customerSegment: customer_segment,
        itemQuantity: item_quantity,
      },
    });

    /* Manager-approval gate (MON-06): a manager-only discount must never be
       quietly persisted/billed by a cashier without approval and a reason. */
    assertDiscountApproval(evaluation, {
      isManager: Boolean(is_manager),
      discountIds: candidates.map((d) => d.id),
      reasonId: reason_id,
      cashierCapPercent: Number(process.env.CASHIER_MAX_DISCOUNT_PERCENT ?? 10),
    });

    /* persist */
    const persisted = [];
    for (const applied of evaluation.applied) {
      const [ins] = await conn.query(
        `INSERT INTO order_discounts
           (order_id, order_item_id, invoice_id, discount_id, coupon_id, reason_id, type, value,
            discount_amount, approved_by, approved_at, created_by, tenant_id, line_allocations)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          null,
          order.invoice_id ?? null,
          applied.discount_id,
          coupon_ids.length ? coupon_ids[0] : null,
          reason_id,
          applied.type,
          applied.value,
          money.toMajor(applied.amount_minor),
          applied.needs_approval ? null : username,
          applied.needs_approval ? null : new Date(),
          username,
          tenantId,
          JSON.stringify(applied.allocations),
        ]
      );
      persisted.push({ id: ins.insertId, ...applied });

      for (const allocation of applied.allocations) {
        if (!allocation.amount_minor) continue;
        await conn.query(
          `UPDATE order_items
              SET line_discount_amount = line_discount_amount + ?,
                  is_complimentary = CASE WHEN ? = 1 THEN 1 ELSE is_complimentary END
            WHERE id = ? AND tenant_id = ? AND order_id = ?`,
          [
            money.toMajor(allocation.amount_minor),
            applied.complimentary ? 1 : 0,
            allocation.line_id,
            tenantId,
            orderId,
          ]
        );
      }
    }

    /* keep the order total in sync */
    const [sumRows] = await conn.query(
      `SELECT COALESCE(SUM(discount_amount), 0) AS total FROM order_discounts WHERE tenant_id = ? AND order_id = ?`,
      [tenantId, orderId]
    );
    const discountTotal = Number(sumRows[0]?.total || 0);
    await conn.query(
      `UPDATE orders SET discount_total = ? WHERE id = ? AND tenant_id = ?`,
      [discountTotal, orderId, tenantId]
    );

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, reason, after_data)
       VALUES (?, ?, ?, 'discount.applied', ?, ?, ?)`,
      [
        tenantId,
        orderId,
        order.invoice_id ?? null,
        username,
        reason?.reason || null,
        JSON.stringify({
          applied: persisted.map((p) => ({
            id: p.id,
            discount_id: p.discount_id,
            amount_minor: p.amount_minor,
            needs_approval: p.needs_approval,
          })),
          totals: evaluation.totals,
        }),
      ]
    );

    return { evaluation, persisted, order };
  });

  void queryOne;

  try {
    await audit().record(
      {
        action: audit().ACTIONS.DISCOUNT,
        entity: "order",
        entity_id: orderId,
        summary: `Applied ${result.persisted.length} discount(s)`,
        after: {
          applied: result.persisted.map((p) => ({
            discount_id: p.discount_id,
            amount_minor: p.amount_minor,
          })),
        },
      },
      { tenant_id: tenantId, username, role: is_manager ? "admin" : "user" }
    );
  } catch (e) {
    /* audit must never break the operation */
  }

  events().emit("discount.applied", {
    tenant_id: tenantId,
    order_id: orderId,
    applied: result.persisted.map((p) => ({
      discount_id: p.discount_id,
      amount_minor: p.amount_minor,
    })),
  });

  return result;
};

/**
 * Remove a discount that was applied to an order (and give the money back).
 */
exports.removeOrderDiscountDB = async (tenantId, orderDiscountId, username = null) => {
  const { withTransaction } = pool();

  const result = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM order_discounts WHERE id = ? AND tenant_id = ?`,
        [orderDiscountId, tenantId]
      );
    const row = rows[0];
    if (!row) throw AppError.notFound("ORDER_DISCOUNT_NOT_FOUND", "Discount not found on the order");

    let allocations = [];
    try {
      allocations = row.line_allocations ? JSON.parse(row.line_allocations) : [];
    } catch (e) {
      allocations = [];
    }

    for (const allocation of allocations) {
      await conn.query(
        `UPDATE order_items
            SET line_discount_amount = GREATEST(0, line_discount_amount - ?)
          WHERE id = ? AND tenant_id = ?`,
        [money.toMajor(allocation.amount_minor), allocation.line_id, tenantId]
      );
    }

    await conn.query(`DELETE FROM order_discounts WHERE id = ? AND tenant_id = ?`, [
      orderDiscountId,
      tenantId,
    ]);

    const [sumRows] = await conn.query(
      `SELECT COALESCE(SUM(discount_amount), 0) AS total FROM order_discounts WHERE tenant_id = ? AND order_id = ?`,
      [tenantId, row.order_id]
    );
    await conn.query(`UPDATE orders SET discount_total = ? WHERE id = ? AND tenant_id = ?`, [
      Number(sumRows[0]?.total || 0),
      row.order_id,
      tenantId,
    ]);

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, reason, before_data)
       VALUES (?, ?, ?, 'discount.removed', ?, 'removed discount', ?)`,
      [tenantId, row.order_id, row.invoice_id, username, JSON.stringify(row)]
    );

    return row;
  });

  return result;
};

exports.loadOrderLines = loadOrderLines;

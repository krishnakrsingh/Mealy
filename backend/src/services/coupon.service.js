/**
 * Coupons.
 *
 * CRUD + validation + atomic redemption. A redemption is always performed
 * inside a transaction with a row lock on the coupon, so the usage limit can
 * never be exceeded by concurrent requests.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const { evaluateDiscounts } = require("./discount_engine.service");
const { loadOrderLines } = require("./discount.service");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Row lock helper. The DB pool is loaded lazily so this module stays
 * importable without a database.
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

const COUPON_TYPES = Object.freeze(["percentage", "fixed"]);

/* -------------------------------------------------------------------------- */
/* CRUD                                                                         */
/* -------------------------------------------------------------------------- */

exports.getCouponsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.is_active !== undefined && filters.is_active !== null && filters.is_active !== "") {
    where.push("is_active = ?");
    params.push(Number(filters.is_active) ? 1 : 0);
  }
  if (filters.search) {
    where.push("(code LIKE ? OR description LIKE ?)");
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }
  return query(
    `SELECT * FROM coupons WHERE ${where.join(" AND ")} ORDER BY code ASC`,
    params
  );
};

exports.getCouponDB = async (tenantId, couponId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT * FROM coupons WHERE id = ? AND tenant_id = ?`,
    [couponId, tenantId]
  );
  if (!row) throw AppError.notFound("COUPON_NOT_FOUND", "Coupon not found");
  return row;
};

exports.getCouponByCodeDB = async (tenantId, code) => {
  const { queryOne } = pool();
  return queryOne(
    `SELECT * FROM coupons WHERE tenant_id = ? AND code = ?`,
    [tenantId, String(code || "").trim().toUpperCase()]
  );
};

exports.saveCouponDB = async (tenantId, payload) => {
  const { query } = pool();
  const {
    id = null,
    code,
    description = null,
    type = "percentage",
    value = 0,
    min_order_amount = null,
    max_discount_amount = null,
    usage_limit = null,
    per_user_limit = null,
    valid_from = null,
    valid_to = null,
    valid_days = null,
    valid_from_time = null,
    valid_to_time = null,
    is_stackable = false,
    first_order_only = false,
    is_active = true,
  } = payload || {};

  const normalisedCode = String(code || "").trim().toUpperCase();
  if (!normalisedCode) throw AppError.badRequest("VALIDATION_ERROR", "Coupon code is required");
  if (!COUPON_TYPES.includes(type)) {
    throw AppError.badRequest("VALIDATION_ERROR", "Coupon type must be percentage or fixed");
  }
  if (type === "percentage" && (Number(value) < 0 || Number(value) > 100)) {
    throw AppError.badRequest("VALIDATION_ERROR", "A percentage coupon must be between 0 and 100");
  }

  if (id) {
    await query(
      `UPDATE coupons SET code = ?, description = ?, type = ?, value = ?, min_order_amount = ?,
              max_discount_amount = ?, usage_limit = ?, per_user_limit = ?, valid_from = ?,
              valid_to = ?, valid_days = ?, valid_from_time = ?, valid_to_time = ?, is_stackable = ?,
              first_order_only = ?, is_active = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        normalisedCode,
        description,
        type,
        value,
        min_order_amount,
        max_discount_amount,
        usage_limit,
        per_user_limit,
        valid_from,
        valid_to,
        valid_days ? JSON.stringify(valid_days) : null,
        valid_from_time,
        valid_to_time,
        is_stackable ? 1 : 0,
        first_order_only ? 1 : 0,
        is_active ? 1 : 0,
        id,
        tenantId,
      ]
    );
    return id;
  }

  const rows = await query(
    `INSERT INTO coupons (tenant_id, code, description, type, value, min_order_amount,
        max_discount_amount, usage_limit, per_user_limit, valid_from, valid_to, valid_days,
        valid_from_time, valid_to_time, is_stackable, first_order_only, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      normalisedCode,
      description,
      type,
      value,
      min_order_amount,
      max_discount_amount,
      usage_limit,
      per_user_limit,
      valid_from,
      valid_to,
      valid_days ? JSON.stringify(valid_days) : null,
      valid_from_time,
      valid_to_time,
      is_stackable ? 1 : 0,
      first_order_only ? 1 : 0,
      is_active ? 1 : 0,
    ]
  );
  return rows.insertId;
};

exports.deleteCouponDB = async (tenantId, couponId) => {
  const { query } = pool();
  await query(`DELETE FROM coupons WHERE id = ? AND tenant_id = ?`, [couponId, tenantId]);
  return true;
};

exports.getCouponRedemptionsDB = async (tenantId, couponId = null, limit = 100) => {
  const { query } = pool();
  const where = ["cr.tenant_id = ?"];
  const params = [tenantId];
  if (couponId) {
    where.push("cr.coupon_id = ?");
    params.push(couponId);
  }
  params.push(Math.min(Math.max(Number(limit) || 100, 1), 500));
  return query(
    `SELECT cr.*, c.code AS coupon_code
       FROM coupon_redemptions cr
       JOIN coupons c ON c.id = cr.coupon_id AND c.tenant_id = cr.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY cr.id DESC LIMIT ?`,
    params
  );
};

/* -------------------------------------------------------------------------- */
/* Validation + redemption                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Build the engine-shaped discount of a coupon.
 */
function couponToDiscount(coupon) {
  return {
    id: `coupon_${coupon.id}`,
    name: `Coupon ${coupon.code}`,
    type: coupon.type,
    value: Number(coupon.value) || 0,
    value_minor:
      coupon.type === "fixed" ? Math.round(Number(coupon.value || 0) * 100) : 0,
    scope: "order",
    application: "manual",
    stacking_mode: "allow",
    priority: 10,
    tax_treatment: "tax_after_discount",
    max_discount_amount_minor:
      coupon.max_discount_amount === null || coupon.max_discount_amount === undefined
        ? null
        : Math.round(Number(coupon.max_discount_amount) * 100),
    min_order_amount_minor:
      coupon.min_order_amount === null || coupon.min_order_amount === undefined
        ? null
        : Math.round(Number(coupon.min_order_amount) * 100),
    valid_from: coupon.valid_from,
    valid_to: coupon.valid_to,
    valid_days: coupon.valid_days,
    valid_from_time: coupon.valid_from_time,
    valid_to_time: coupon.valid_to_time,
    is_active: Boolean(coupon.is_active),
    targets: [],
    conditions: [],
  };
}

/**
 * Validate a coupon WITHOUT redeeming it.
 *
 * @param {number} tenantId
 * @param {string} code
 * @param {object} context { orderTotalMinor, customerPhone, now, appliedCouponIds }
 * @returns {Promise<object>} { valid, coupon, discount_minor, error }
 */
exports.validateCouponDB = async (tenantId, code, context = {}) => {
  const { query, queryOne } = pool();
  const { orderTotalMinor = 0, customerPhone = null, now = new Date(), appliedCouponIds = [] } = context;

  const coupon = await exports.getCouponByCodeDB(tenantId, code);
  if (!coupon) {
    return { valid: false, code: "COUPON_NOT_FOUND", message: "Coupon not found" };
  }
  if (!coupon.is_active) {
    return { valid: false, code: "COUPON_INACTIVE", message: "Coupon is not active" };
  }

  const at = now instanceof Date ? now : new Date(now || Date.now());

  if (coupon.valid_from && at < new Date(coupon.valid_from)) {
    return { valid: false, code: "COUPON_NOT_STARTED", message: "Coupon is not valid yet" };
  }
  if (coupon.valid_to && at > new Date(coupon.valid_to)) {
    return { valid: false, code: "COUPON_EXPIRED", message: "Coupon has expired" };
  }
  if (coupon.valid_days) {
    let days = [];
    try {
      days = Array.isArray(coupon.valid_days)
        ? coupon.valid_days
        : JSON.parse(coupon.valid_days);
    } catch (e) {
      days = String(coupon.valid_days).split(",").map((d) => Number(d.trim()));
    }
    days = (days || []).map((d) => Number(d)).filter((d) => Number.isFinite(d));
    if (days.length && !days.includes(at.getDay())) {
      return { valid: false, code: "COUPON_INVALID_DAY", message: "Coupon is not valid today" };
    }
  }
  if (coupon.valid_from_time || coupon.valid_to_time) {
    const toMinutes = (value) => {
      if (!value) return null;
      const [h, m] = String(value).split(":").map((v) => Number(v));
      if (!Number.isFinite(h)) return null;
      return h * 60 + (Number.isFinite(m) ? m : 0);
    };
    const from = toMinutes(coupon.valid_from_time);
    const to = toMinutes(coupon.valid_to_time);
    const minutes = at.getHours() * 60 + at.getMinutes();
    const inside =
      from === null && to === null
        ? true
        : from !== null && to !== null
          ? from <= to
            ? minutes >= from && minutes <= to
            : minutes >= from || minutes <= to
          : from !== null
            ? minutes >= from
            : minutes <= to;
    if (!inside) {
      return { valid: false, code: "COUPON_OUTSIDE_TIME", message: "Coupon is not valid at this time" };
    }
  }

  if (coupon.usage_limit !== null && coupon.usage_limit !== undefined) {
    if (Number(coupon.used_count || 0) >= Number(coupon.usage_limit)) {
      return { valid: false, code: "COUPON_LIMIT_REACHED", message: "Coupon usage limit reached" };
    }
  }

  /* Per-user / first-order coupons cannot be anonymous: without a phone we
     cannot prove the per-customer limit or the first-order condition, so
     the coupon is rejected instead of silently bypassing both checks. */
  const hasPerUserLimit =
    coupon.per_user_limit !== null && coupon.per_user_limit !== undefined && coupon.per_user_limit !== "";
  const isFirstOrderOnly =
    coupon.first_order_only === true ||
    coupon.first_order_only === 1 ||
    coupon.first_order_only === "1" ||
    coupon.first_order_only === "true";
  const normalisedPhone = customerPhone ? String(customerPhone).trim() : "";
  if ((hasPerUserLimit || isFirstOrderOnly) && !normalisedPhone) {
    return {
      valid: false,
      code: "COUPON_CUSTOMER_REQUIRED",
      message: "Customer phone is required for this coupon",
    };
  }

  if (hasPerUserLimit && normalisedPhone) {
    const used = await queryOne(
      `SELECT COUNT(*) AS total FROM coupon_redemptions WHERE tenant_id = ? AND coupon_id = ? AND customer_phone = ?`,
      [tenantId, coupon.id, String(customerPhone)]
    );
    if (Number(used?.total || 0) >= Number(coupon.per_user_limit)) {
      return {
        valid: false,
        code: "COUPON_PER_USER_LIMIT",
        message: "Coupon per-customer limit reached",
      };
    }
  }

  if (isFirstOrderOnly && normalisedPhone) {
    const used = await queryOne(
      `SELECT COUNT(*) AS total FROM coupon_redemptions WHERE tenant_id = ? AND coupon_id = ? AND customer_phone = ?`,
      [tenantId, coupon.id, String(customerPhone)]
    );
    if (Number(used?.total || 0) > 0) {
      return {
        valid: false,
        code: "COUPON_FIRST_ORDER_ONLY",
        message: "Coupon can only be used on the first order",
      };
    }
  }

  if (
    coupon.min_order_amount !== null &&
    coupon.min_order_amount !== undefined &&
    orderTotalMinor < Math.round(Number(coupon.min_order_amount) * 100)
  ) {
    return {
      valid: false,
      code: "COUPON_MIN_ORDER",
      message: "Order does not meet the minimum amount for this coupon",
    };
  }

  if (!coupon.is_stackable && appliedCouponIds.length) {
    return {
      valid: false,
      code: "COUPON_NOT_STACKABLE",
      message: "This coupon cannot be combined with other coupons",
    };
  }

  /* how much does it give? */
  let discountMinor = 0;
  if (coupon.type === "percentage") {
    discountMinor = Math.round((orderTotalMinor * Number(coupon.value || 0)) / 100);
  } else {
    discountMinor = Math.round(Number(coupon.value || 0) * 100);
  }
  if (
    coupon.max_discount_amount !== null &&
    coupon.max_discount_amount !== undefined
  ) {
    discountMinor = Math.min(discountMinor, Math.round(Number(coupon.max_discount_amount) * 100));
  }
  discountMinor = Math.max(0, Math.min(discountMinor, orderTotalMinor));

  void query;
  return { valid: true, coupon, discount_minor: discountMinor };
};

/**
 * Redeem a coupon on an order. Atomic: the coupon row is locked, the usage
 * counters are incremented and the redemption row is written in one
 * transaction.
 */
exports.redeemCouponDB = async (tenantId, code, payload = {}) => {
  const { withTransaction } = pool();
  const {
    orderId = null,
    invoiceId = null,
    customerPhone = null,
    orderTotalMinor = 0,
    now = new Date(),
    username = null,
  } = payload;

  const result = await withTransaction(async (conn) => {
    const normalisedCode = String(code || "").trim().toUpperCase();
    const locked = await lockRows(
      conn,
      `SELECT * FROM coupons WHERE tenant_id = ? AND code = ?`,
      [tenantId, normalisedCode]
    );
    const coupon = locked[0];
    if (!coupon) throw AppError.notFound("COUPON_NOT_FOUND", "Coupon not found");

    /* re-run the validation against the locked row */
    const already = await conn.query(
      `SELECT coupon_id FROM order_discounts WHERE tenant_id = ? AND order_id = ? AND coupon_id IS NOT NULL`,
      [tenantId, orderId]
    );
    const appliedCouponIds = already.map((r) => String(r.coupon_id));

    /* Eligibility checks (in particular the minimum-spend check) must be based
       on a server-computed order total, never the client-supplied
       `order_total_minor`, which an attacker can inflate to bypass the minimum.
       When an order id is present, derive the gross total from the persisted
       order lines (same basis the discount engine uses). */
    let lines = null;
    let validationTotalMinor = orderTotalMinor;
    if (orderId) {
      lines = await loadOrderLines(conn, tenantId, orderId);
      validationTotalMinor = lines.reduce(
        (sum, line) =>
          sum +
          Math.round(Number(line.unit_price_minor) || 0) *
            Math.max(0, Number(line.quantity) || 0),
        0
      );
    }

    const validation = await exports.validateCouponDB(tenantId, normalisedCode, {
      orderTotalMinor: validationTotalMinor,
      customerPhone,
      now,
      appliedCouponIds,
    });
    if (!validation.valid) {
      throw AppError.badRequest(validation.code, validation.message);
    }

    /* compute the exact allocation with the pure engine */
    let allocations = [];
    let amountMinor = 0;
    if (orderId) {
      const evaluation = evaluateDiscounts({
        lines,
        discounts: [couponToDiscount(coupon)],
        now,
        /* the engine matches manual ids against `coupon_<id>` (see
           couponToDiscount); the bare id is kept for older callers */
        context: { manualDiscountIds: [`coupon_${coupon.id}`, String(coupon.id)] },
      });
      const applied = evaluation.applied[0];
      if (!applied) {
        throw AppError.badRequest("COUPON_NO_EFFECT", "The coupon cannot be applied to this order");
      }
      allocations = applied.allocations;
      amountMinor = applied.amount_minor;
    } else {
      amountMinor = validation.discount_minor;
    }

    await conn.query(
      `INSERT INTO coupon_redemptions (coupon_id, order_id, invoice_id, customer_phone, discount_amount, tenant_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [coupon.id, orderId, invoiceId, customerPhone, money.toMajor(amountMinor), tenantId]
    );

    await conn.query(`UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND tenant_id = ?`, [
      coupon.id,
      tenantId,
    ]);

    if (orderId) {
      await conn.query(
        `INSERT INTO order_discounts
           (order_id, order_item_id, invoice_id, discount_id, coupon_id, reason_id, type, value,
            discount_amount, approved_by, approved_at, created_by, tenant_id, line_allocations)
         VALUES (?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          null,
          invoiceId,
          coupon.id,
          coupon.type,
          Number(coupon.value) || 0,
          money.toMajor(amountMinor),
          username,
          new Date(),
          username,
          tenantId,
          JSON.stringify(allocations),
        ]
      );

      for (const allocation of allocations) {
        if (!allocation.amount_minor) continue;
        await conn.query(
          `UPDATE order_items SET line_discount_amount = line_discount_amount + ? WHERE id = ? AND tenant_id = ? AND order_id = ?`,
          [money.toMajor(allocation.amount_minor), allocation.line_id, tenantId, orderId]
        );
      }

      const [sumRows] = await conn.query(
        `SELECT COALESCE(SUM(discount_amount), 0) AS total FROM order_discounts WHERE tenant_id = ? AND order_id = ?`,
        [tenantId, orderId]
      );
      await conn.query(`UPDATE orders SET discount_total = ? WHERE id = ? AND tenant_id = ?`, [
        Number(sumRows[0]?.total || 0),
        orderId,
        tenantId,
      ]);
    }

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, reason, after_data)
       VALUES (?, ?, ?, 'coupon.redeemed', ?, ?, ?)`,
      [tenantId, orderId, invoiceId, username, `coupon ${coupon.code}`, JSON.stringify({ amount_minor: amountMinor })]
    );

    return { coupon, amount_minor: amountMinor, allocations };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.DISCOUNT,
        entity: "coupon",
        entity_id: result.coupon.id,
        summary: `Redeemed coupon ${result.coupon.code}`,
        after: { amount_minor: result.amount_minor, order_id: orderId },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("coupon.redeemed", {
    tenant_id: tenantId,
    coupon_id: result.coupon.id,
    order_id: orderId,
    amount_minor: result.amount_minor,
  });

  return result;
};

exports.couponToDiscount = couponToDiscount;
exports.COUPON_TYPES = COUPON_TYPES;

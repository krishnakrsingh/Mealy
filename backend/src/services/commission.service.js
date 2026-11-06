/**
 * Commissions (feature 4.14).
 *
 * Commission rates (per user / per service type / per category; percent or
 * flat; effective dates) are applied to the orders of a period attributed by
 * `created_by`. A payout run aggregates the entries per staff member with an
 * approval step (draft -> approved -> paid) and a payment record.
 *
 * The posting engine (B1) is fed through the event bus: `commission.payout_paid`.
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

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/**
 * Pick the most specific active rate for an order.
 * Specificity: employee username > employee id > service type > category > global.
 * Effective dates are honoured; the most recent effective_from wins on ties.
 *
 * @param {Array} rates  active rate rows (already filtered by date if desired)
 * @param {object} line  { username, employee_id, service_type, category_id, order_date }
 * @returns {object|null}
 */
function pickRate(rates, line) {
  const list = Array.isArray(rates) ? rates : [];
  const onDate = (r) => {
    const from = r.effective_from ? String(r.effective_from).slice(0, 10) : null;
    const to = r.effective_to ? String(r.effective_to).slice(0, 10) : null;
    const date = line.order_date ? String(line.order_date).slice(0, 10) : null;
    if (from && date && date < from) return false;
    if (to && date && date > to) return false;
    return true;
  };
  const isActive = (r) => Number(r.is_active ?? 1) === 1;
  const specificity = (r) => {
    let score = 0;
    if (r.username && line.username && String(r.username) === String(line.username)) score += 40;
    if (r.employee_id && line.employee_id && Number(r.employee_id) === Number(line.employee_id)) score += 32;
    if (r.service_type && line.service_type && String(r.service_type) === String(line.service_type)) score += 8;
    if (r.category_id && line.category_id && Number(r.category_id) === Number(line.category_id)) score += 4;
    return score;
  };

  const candidates = list
    .filter(isActive)
    .filter(onDate)
    .map((r) => ({ r, score: specificity(r) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || String(b.r.effective_from || "").localeCompare(String(a.r.effective_from || "")));
  return candidates.length ? candidates[0].r : null;
}

/**
 * Commission of one order for one rate. Money in minor units.
 *
 * @param {object} order { base_amount_minor }
 * @param {object} rate  { rate_type, rate_value }
 * @returns {{ commission_minor: number, base_amount_minor: number }}
 */
function computeLineCommission(order, rate) {
  const base = Math.round(Number(order.base_amount_minor) || 0);
  if (base <= 0) return { commission_minor: 0, base_amount_minor: base };
  const value = Number(rate.rate_value) || 0;
  const commission =
    rate.rate_type === "flat"
      ? Math.min(money.toMinor(value), base)
      : money.percentOf(base, value);
  return { commission_minor: Math.max(0, Math.round(commission)), base_amount_minor: base };
}

/**
 * Aggregate entries per staff member. The item amounts are exact (each entry
 * is already rounded), so the sum of the payouts ALWAYS equals the sum of the
 * commissions — no allocation drift.
 *
 * @param {Array} entries [{ username, employee_id, commission_minor }]
 * @returns {{ items: Array, total_minor: number }}
 */
function summariseByStaff(entries) {
  const byKey = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const key = entry.username ? `u:${entry.username}` : `e:${entry.employee_id}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        username: entry.username || null,
        employee_id: entry.employee_id ?? null,
        commission_minor: 0,
        entry_count: 0,
      });
    }
    const item = byKey.get(key);
    item.commission_minor += Math.round(Number(entry.commission_minor) || 0);
    item.entry_count += 1;
  }
  const items = [...byKey.values()].map((i) => ({
    ...i,
    commission_amount: money.toMajor(i.commission_minor),
  }));
  return {
    items,
    total_minor: items.reduce((acc, i) => acc + i.commission_minor, 0),
  };
}

/* ========================================================================== */
/* Rates                                                                      */
/* ========================================================================== */

exports.listRatesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.is_active !== undefined) {
    where.push("is_active = ?");
    params.push(filters.is_active ? 1 : 0);
  }
  if (filters.username) {
    where.push("username = ?");
    params.push(filters.username);
  }
  if (filters.employee_id) {
    where.push("employee_id = ?");
    params.push(Number(filters.employee_id));
  }
  return query(
    `SELECT * FROM commission_rates WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 500`,
    params
  );
};

exports.createRateDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const {
    employee_id = null,
    username: rateUsername = null,
    service_type = null,
    category_id = null,
    rate_type = "percent",
    rate_value = 0,
    effective_from = null,
    effective_to = null,
  } = payload;

  if (!["percent", "flat"].includes(rate_type)) {
    throw AppError.badRequest("VALIDATION_ERROR", "rate_type must be percent or flat");
  }
  if (!effective_from) {
    throw AppError.badRequest("VALIDATION_ERROR", "effective_from is required");
  }

  const result = await withTransaction(async (conn) => {
    const [ins] = await conn.query(
      `INSERT INTO commission_rates
         (tenant_id, employee_id, username, service_type, category_id, rate_type, rate_value,
          effective_from, effective_to, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        tenantId, employee_id, rateUsername, service_type, category_id, rate_type,
        Number(rate_value) || 0, effective_from, effective_to || null, username,
      ]
    );
    const [rows] = await conn.query(`SELECT * FROM commission_rates WHERE id = ? AND tenant_id = ?`, [ins.insertId, tenantId]);
    return rows[0];
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "commission_rate",
        entity_id: result.id,
        summary: `Commission rate created (${rate_type} ${rate_value})`,
        after: { rate_type, rate_value, effective_from },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }
  return result;
};

exports.updateRateDB = async (tenantId, rateId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const allowed = ["employee_id", "username", "service_type", "category_id", "rate_type", "rate_value", "effective_from", "effective_to", "is_active"];
  const sets = [];
  const params = [];
  for (const key of allowed) {
    if (payload[key] !== undefined) {
      sets.push(`${key} = ?`);
      params.push(payload[key]);
    }
  }
  if (!sets.length) throw AppError.badRequest("VALIDATION_ERROR", "Nothing to update");
  return withTransaction(async (conn) => {
    await conn.query(
      `UPDATE commission_rates SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, rateId, tenantId]
    );
    const [rows] = await conn.query(`SELECT * FROM commission_rates WHERE id = ? AND tenant_id = ?`, [rateId, tenantId]);
    return rows[0] || null;
  });
};

/* ========================================================================== */
/* Period calculation + payouts                                               */
/* ========================================================================== */

/**
 * Load the billable orders of a period (attributed by created_by) and compute
 * the commission entries against the active rates. Existing entries for the
 * period are NOT duplicated (unique key tenant/order/rate).
 */
exports.calculatePeriodDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const { from, to, outlet_id = null } = payload;
  if (!from || !to) throw AppError.badRequest("VALIDATION_ERROR", "from and to are required");

  const rates = (await exports.listRatesDB(tenantId, { is_active: true })) || [];
  if (!rates.length) {
    return { entries: [], total_minor: 0, message: "No active commission rates" };
  }

  return withTransaction(async (conn) => {
    const [orderRows] = await conn.query(
      `SELECT o.id AS order_id, o.invoice_id, o.created_by AS username, o.order_type AS service_type,
              o.business_date AS order_date, oi.item_id, mi.category AS category_id,
              oi.line_discount_amount, oi.tax_amount, oi.is_complimentary,
              oi.price, oi.quantity
         FROM orders o
         LEFT JOIN order_items oi ON oi.order_id = o.id AND oi.tenant_id = o.tenant_id
         LEFT JOIN menu_items mi ON mi.id = oi.item_id
        WHERE o.tenant_id = ? AND o.business_date BETWEEN ? AND ?
          AND o.status NOT IN ('cancelled')
          AND (o.outlet_id = ? OR (o.outlet_id IS NULL AND ? IS NULL))`,
      [tenantId, from, to, outlet_id, outlet_id]
    );

    /* net base per order: items minus line discounts (tax excluded) */
    const baseByOrder = new Map();
    for (const row of orderRows) {
      if (!row.order_id || Number(row.is_complimentary) === 1) continue;
      const qty = Number(row.quantity || 0);
      const price = Number(row.price || 0);
      const discount = Number(row.line_discount_amount || 0);
      const netMinor = Math.max(0, money.toMinor(qty * price) - money.toMinor(discount));
      const current = baseByOrder.get(Number(row.order_id)) || {
        order_id: Number(row.order_id),
        invoice_id: row.invoice_id,
        username: row.username,
        service_type: row.service_type,
        order_date: row.order_date,
        category_id: row.category_id,
        base_minor: 0,
      };
      current.base_minor += netMinor;
      current.category_id = row.category_id ?? current.category_id;
      baseByOrder.set(Number(row.order_id), current);
    }

    const created = [];
    for (const order of baseByOrder.values()) {
      if (order.base_minor <= 0) continue;
      const rate = pickRate(rates, order);
      if (!rate) continue;
      const { commission_minor } = computeLineCommission(order, rate);
      if (commission_minor <= 0) continue;
      const [ins] = await conn.query(
        `INSERT INTO commission_entries
           (tenant_id, rate_id, employee_id, username, order_id, invoice_id, service_type,
            category_id, order_date, base_amount, rate_type, rate_value, commission_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           base_amount = VALUES(base_amount), rate_value = VALUES(rate_value),
           commission_amount = VALUES(commission_amount)`,
        [
          tenantId, rate.id, rate.employee_id ?? null, order.username ?? null, order.order_id,
          order.invoice_id ?? null, order.service_type ?? null, order.category_id ?? null,
          order.order_date ?? null, order.base_minor / 100, rate.rate_type, rate.rate_value,
          commission_minor / 100,
        ]
      );
      created.push({ order_id: order.order_id, username: order.username, commission_minor });
      void ins;
    }

    const [totals] = await conn.query(
      `SELECT COALESCE(SUM(commission_amount), 0) AS total, COUNT(*) AS n
         FROM commission_entries WHERE tenant_id = ? AND order_date BETWEEN ? AND ? AND payout_id IS NULL`,
      [tenantId, from, to]
    );

    return {
      entries: created,
      total_minor: Math.round(Number(totals?.total || 0) * 100),
      entry_count: Number(totals?.n || 0),
    };
  });
};

/**
 * Create a payout run: aggregates the unassigned entries of the period per
 * staff member into a DRAFT payout.
 */
exports.createPayoutRunDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const { from, to } = payload;
  if (!from || !to) throw AppError.badRequest("VALIDATION_ERROR", "from and to are required");

  return withTransaction(async (conn) => {
    const [entries] = await conn.query(
      `SELECT id, employee_id, username, commission_amount
         FROM commission_entries
        WHERE tenant_id = ? AND order_date BETWEEN ? AND ? AND payout_id IS NULL
        ORDER BY id ASC`,
      [tenantId, from, to]
    );
    if (!entries.length) {
      throw AppError.unprocessable("NO_COMMISSIONS", "No unassigned commissions in that period");
    }

    const summary = summariseByStaff(
      entries.map((e) => ({
        username: e.username,
        employee_id: e.employee_id,
        commission_minor: Math.round(Number(e.commission_amount || 0) * 100),
      }))
    );

    const [ins] = await conn.query(
      `INSERT INTO commission_payouts
         (tenant_id, period_from, period_to, status, total_amount, item_count, created_by)
       VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
      [tenantId, from, to, summary.total_minor / 100, summary.items.length, username]
    );
    const payoutId = ins.insertId;

    for (const item of summary.items) {
      await conn.query(
        `INSERT INTO commission_payout_items
           (tenant_id, payout_id, employee_id, username, commission_amount, entry_count)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [tenantId, payoutId, item.employee_id, item.username, item.commission_amount, item.entry_count]
      );
    }

    const ids = entries.map((e) => Number(e.id));
    const placeholders = ids.map(() => "?").join(",");
    await conn.query(
      `UPDATE commission_entries SET payout_id = ? WHERE tenant_id = ? AND id IN (${placeholders})`,
      [payoutId, tenantId, ...ids]
    );

    const [payout] = await conn.query(
      `SELECT * FROM commission_payouts WHERE id = ? AND tenant_id = ?`,
      [payoutId, tenantId]
    );
    return { ...payout[0], items: summary.items };
  });
};

exports.listPayoutsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  const payouts = await query(
    `SELECT * FROM commission_payouts WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 200`,
    params
  );
  for (const payout of payouts) {
    payout.items = await query(
      `SELECT * FROM commission_payout_items WHERE payout_id = ? AND tenant_id = ? ORDER BY commission_amount DESC`,
      [payout.id, tenantId]
    );
  }
  return payouts;
};

exports.approvePayoutDB = async (tenantId, payoutId, username = null) => {
  const { withTransaction, queryOne } = pool();
  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM commission_payouts WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [payoutId, tenantId]
    );
    const payout = rows[0];
    if (!payout) throw AppError.notFound("PAYOUT_NOT_FOUND", "Commission payout not found");
    if (payout.status !== "draft") {
      throw AppError.conflict("PAYOUT_NOT_DRAFT", "Only a draft payout can be approved");
    }
    await conn.query(
      `UPDATE commission_payouts SET status = 'approved', approved_by = ?, approved_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [username, payoutId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM commission_payouts WHERE id = ? AND tenant_id = ?`,
      [payoutId, tenantId]
    );
    return updated[0];
  });
};

/**
 * Mark the payout paid and record the payment. Publishes
 * `commission.payout_paid` for the accounting posting engine (B1) through the
 * event bus — never a direct import.
 */
exports.payPayoutDB = async (tenantId, payoutId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const { payment_reference = null } = payload;

  const payout = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM commission_payouts WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [payoutId, tenantId]
    );
    const row = rows[0];
    if (!row) throw AppError.notFound("PAYOUT_NOT_FOUND", "Commission payout not found");
    if (row.status !== "approved") {
      throw AppError.conflict("PAYOUT_NOT_APPROVED", "Approve the payout before paying it");
    }
    await conn.query(
      `UPDATE commission_payouts SET status = 'paid', paid_by = ?, paid_at = NOW(),
          payment_reference = ? WHERE id = ? AND tenant_id = ?`,
      [username, payment_reference, payoutId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM commission_payouts WHERE id = ? AND tenant_id = ?`,
      [payoutId, tenantId]
    );
    return updated[0];
  });

  events().emit("commission.payout_paid", {
    tenant_id: tenantId,
    payout_id: payoutId,
    amount_minor: Math.round(Number(payout.total_amount || 0) * 100),
    period_from: payout.period_from,
    period_to: payout.period_to,
    payment_reference,
    username,
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.PAYMENT,
        entity: "commission_payout",
        entity_id: payoutId,
        summary: `Commission payout #${payoutId} paid (${payout.total_amount})`,
        after: { status: "paid", payment_reference },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return payout;
};

/**
 * The commission report of a period: per staff member totals + the payout
 * linkage. The report totals and the payout totals are the same rows, so
 * they always reconcile.
 */
exports.getReportDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const { from = null, to = null } = filters;
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (from) {
    where.push("order_date >= ?");
    params.push(from);
  }
  if (to) {
    where.push("order_date <= ?");
    params.push(to);
  }
  const rows = await query(
    `SELECT username, employee_id,
            COUNT(*) AS entry_count,
            COALESCE(SUM(base_amount), 0) AS base_amount,
            COALESCE(SUM(commission_amount), 0) AS commission_amount,
            MAX(payout_id) AS payout_id
       FROM commission_entries
      WHERE ${where.join(" AND ")}
      GROUP BY username, employee_id
      ORDER BY commission_amount DESC`,
    params
  );
  const total = rows.reduce((acc, r) => acc + Number(r.commission_amount || 0), 0);
  return {
    rows: rows.map((r) => ({
      ...r,
      entry_count: Number(r.entry_count || 0),
      base_amount: Number(r.base_amount || 0),
      commission_amount: Number(r.commission_amount || 0),
    })),
    total_amount: money.toMajor(money.toMinor(total)),
  };
};

exports.pickRate = pickRate;
exports.computeLineCommission = computeLineCommission;
exports.summariseByStaff = summariseByStaff;

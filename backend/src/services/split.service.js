/**
 * Bill splitting.
 *
 * A parent bill can be split into child bills:
 *   - by amount  : the caller states how much each child gets
 *   - equally   : the parent total is divided into N equal shares
 *   - by item    : the items are grouped (by menu item / allocation key)
 *   - by seat    : the items are grouped by seat
 *
 * HARD INVARIANT: the child amounts always sum EXACTLY to the parent amount.
 * Every split uses `money.allocate` (largest remainder) so no paise is created
 * or destroyed.
 */

const { allocate } = require("../utils/money");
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



/**
 * Allocate the next invoice id (the `invoices` table has no auto increment).
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 */
async function allocateInvoiceId(conn, tenantId) {
  const seqRows = await lockRows(
        conn,
        `SELECT sequence_no FROM invoice_sequences WHERE tenant_id = ? LIMIT 1`,
        [tenantId]
      );
  const [maxRows] = await conn.query(
    `SELECT COALESCE(MAX(id), 0) AS max_id FROM invoices WHERE tenant_id = ?`,
    [tenantId]
  );
  const next =
    Math.max(Number(seqRows[0]?.sequence_no || 0), Number(maxRows[0]?.max_id || 0)) + 1;
  await conn.query(
    `INSERT INTO invoice_sequences (tenant_id, sequence_no) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE sequence_no = VALUES(sequence_no)`,
    [tenantId, next]
  );
  return next;
}

const SPLIT_MODES = Object.freeze(["amount", "equal", "item", "seat"]);

/* -------------------------------------------------------------------------- */
/* Pure: planning                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Make a set of amounts sum exactly to `target` while preserving their
 * relative proportions. The amounts are used as weights.
 *
 * @param {number[]} amounts
 * @param {number} target
 * @returns {number[]}
 */
function reconcileToTarget(amounts, target) {
  const targetTotal = Math.round(Number(target) || 0);
  const weights = (amounts || []).map((a) => Math.max(0, Math.round(Number(a) || 0)));
  if (!weights.length) return [];
  return allocate(targetTotal, weights);
}

/**
 * Plan the split of a parent amount.
 *
 * @param {object} params
 * @param {number} params.parentTotalMinor  parent amount in minor units
 * @param {string} params.mode              amount | equal | item | seat
 * @param {Array}  [params.allocations]     [{ key, label, amount_minor, line_ids }]
 * @param {Array}  [params.lines]            [{ id, net_minor, allocation_key, seat }]
 * @returns {{mode:string, children:Array, total_minor:number}}
 */
function planSplit({ parentTotalMinor, mode = "equal", allocations = null, lines = [] } = {}) {
  const total = Math.round(Number(parentTotalMinor) || 0);
  if (!SPLIT_MODES.includes(mode)) {
    throw AppError.badRequest("INVALID_SPLIT_MODE", `mode must be one of ${SPLIT_MODES.join(", ")}`);
  }

  /* ---- by amount ----------------------------------------------------- */
  if (mode === "amount") {
    const requested = (allocations || []).map((a, index) => ({
      key: a.key ?? `share_${index + 1}`,
      label: a.label ?? null,
      amount_minor: Math.max(0, Math.round(Number(a.amount_minor) || 0)),
      line_ids: Array.isArray(a.line_ids) ? a.line_ids : [],
    }));
    if (!requested.length) {
      throw AppError.badRequest("SPLIT_ALLOCATION_REQUIRED", "At least one allocation is required");
    }
    const reconciled = reconcileToTarget(requested.map((a) => a.amount_minor), total);
    return {
      mode,
      children: requested.map((a, index) => ({ ...a, amount_minor: reconciled[index] })),
      total_minor: total,
    };
  }

  /* ---- equally ------------------------------------------------------- */
  if (mode === "equal") {
    const count = Math.max(1, (allocations || []).length || 2);
    const labels = (allocations || []).map((a, index) => ({
      key: a.key ?? `share_${index + 1}`,
      label: a.label ?? null,
      line_ids: Array.isArray(a.line_ids) ? a.line_ids : [],
    }));
    while (labels.length < count) {
      labels.push({ key: `share_${labels.length + 1}`, label: null, line_ids: [] });
    }
    const shares = allocate(total, new Array(count).fill(1));
    return {
      mode,
      children: labels.slice(0, count).map((l, index) => ({ ...l, amount_minor: shares[index] })),
      total_minor: total,
    };
  }

  /* ---- by item / by seat --------------------------------------------- */
  const field = mode === "seat" ? "seat" : "allocation_key";
  const groups = new Map();
  for (const line of lines || []) {
    const raw = line?.[field];
    const key =
      raw === null || raw === undefined || raw === "" ? `__${field}_none` : String(raw);
    if (!groups.has(key)) groups.set(key, { key, label: key, weight: 0, line_ids: [] });
    const group = groups.get(key);
    group.weight += Math.max(0, Math.round(Number(line.net_minor) || 0));
    group.line_ids.push(line.id);
  }

  if (!groups.size) {
    throw AppError.badRequest("SPLIT_ALLOCATION_REQUIRED", "No lines available to split");
  }

  const list = [...groups.values()];
  const shares = reconcileToTarget(list.map((g) => g.weight), total);
  return {
    mode,
    children: list.map((g, index) => ({
      key: g.key,
      label: g.label,
      amount_minor: shares[index],
      line_ids: g.line_ids,
    })),
    total_minor: total,
  };
}

/* -------------------------------------------------------------------------- */
/* DB: split groups                                                             */
/* -------------------------------------------------------------------------- */

exports.getSplitGroupDB = async (tenantId, groupKey) => {
  const { query, queryOne } = pool();
  const group = await queryOne(
    `SELECT * FROM split_groups WHERE tenant_id = ? AND group_key = ?`,
    [tenantId, groupKey]
  );
  if (!group) throw AppError.notFound("SPLIT_GROUP_NOT_FOUND", "Split group not found");
  const allocations = await query(
    `SELECT * FROM split_group_allocations WHERE split_group_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [group.id, tenantId]
  );
  return { ...group, allocations };
};

exports.listSplitGroupsDB = async (tenantId, limit = 50) => {
  const { query } = pool();
  return query(
    `SELECT * FROM split_groups WHERE tenant_id = ? ORDER BY id DESC LIMIT ?`,
    [tenantId, Math.min(Math.max(Number(limit) || 50, 1), 200)]
  );
};

/* -------------------------------------------------------------------------- */
/* DB: create the split                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Split a parent invoice into child orders + child invoices.
 *
 * The money is allocated with `money.allocate`, so the child invoices always
 * sum EXACTLY to the parent (sub total, tax and grand total alike).
 *
 * @param {number} tenantId
 * @param {number} parentInvoiceId
 * @param {string} mode amount | equal | item | seat
 * @param {Array}  allocations
 * @param {object} options { username, outletId, businessDate }
 */
exports.createSplitInvoices = async (
  tenantId,
  parentInvoiceId,
  mode = "equal",
  allocations = null,
  options = {}
) => {
  const { withTransaction, query, queryOne } = pool();
  const { username = null, outletId = null, businessDate = null } = options;

  return withTransaction(async (conn) => {
    /* lock the parent invoice */
    const parentRows = await lockRows(
        conn,
        `SELECT * FROM invoices WHERE id = ? AND tenant_id = ?`,
        [parentInvoiceId, tenantId]
      );
    const parent = parentRows[0];
    if (!parent) throw AppError.notFound("INVOICE_NOT_FOUND", "Invoice not found");
    if (parent.is_credit_note) {
      throw AppError.badRequest("INVOICE_NOT_CREDIT_NOTE", "A credit note cannot be split");
    }
    if (parent.split_group_id) {
      throw AppError.conflict("INVOICE_ALREADY_SPLIT", "This invoice has already been split");
    }

    /* refuse to split a bill that already has captured money */
    const [paymentRows] = await conn.query(
      `SELECT COUNT(*) AS captured FROM payments
        WHERE invoice_id = ? AND tenant_id = ? AND status IN ('captured','settled','authorized')`,
      [parentInvoiceId, tenantId]
    );
    if (Number(paymentRows[0]?.captured || 0) > 0) {
      throw AppError.conflict(
        "INVOICE_HAS_PAYMENTS",
        "Refund or void the payments on this invoice before splitting it"
      );
    }

    /* the orders + items covered by the invoice */
    const orderRows = await lockRows(
        conn,
        `SELECT * FROM orders WHERE invoice_id = ? AND tenant_id = ? ORDER BY id ASC`,
        [parentInvoiceId, tenantId]
      );
    const orders = orderRows || [];
    if (!orders.length) {
      throw AppError.badRequest("INVOICE_HAS_NO_ORDERS", "This invoice has no orders to split");
    }

    const orderIds = orders.map((o) => o.id);
    const placeholders = orderIds.map(() => "?").join(",");
    const [itemRows] = await conn.query(
      `SELECT oi.*, mi.title AS item_title, mi.hsn_code, mi.sac_code,
              o.token_no, o.delivery_type, o.customer_type, o.customer_id, o.table_id,
              o.order_type, o.source, o.date AS order_date
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
         LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
        WHERE oi.order_id IN (${placeholders}) AND oi.tenant_id = ? AND oi.status <> 'voided'
        ORDER BY oi.id ASC`,
      [...orderIds, tenantId]
    );

    const parentTotal = Math.round(Number(parent.total) * 100);
    const parentSubTotal = Math.round(Number(parent.sub_total) * 100);
    const parentTax = Math.round(Number(parent.tax_total) * 100);
    const parentDiscount = Math.round(Number(parent.discount_total || 0) * 100);

    /* Build the lines the planner works on. */
    const lines = itemRows.map((item) => ({
      id: item.id,
      order_id: item.order_id,
      net_minor: Math.round(Number(item.price || 0) * 100) * Number(item.quantity || 0) -
        Math.round(Number(item.line_discount_amount || 0) * 100),
      allocation_key: item.item_id ? `item_${item.item_id}` : `line_${item.id}`,
      seat: item.seat_number || null,
      raw: item,
    }));

    const plan = planSplit({
      parentTotalMinor: parentTotal,
      mode,
      allocations,
      lines,
    });

    /* Allocate the components of the parent exactly. */
    const weights = plan.children.map((c) => c.amount_minor);
    const childTotals = allocate(parentTotal, weights);
    const childSubTotals = allocate(parentSubTotal, weights);
    const childTaxes = allocate(parentTax, weights);
    const childDiscounts = allocate(parentDiscount, weights);

    /* create the split group */
    const groupKey = `SPLIT-${parentInvoiceId}-${Date.now()}`;
    const [groupIns] = await conn.query(
      `INSERT INTO split_groups (tenant_id, parent_invoice_id, parent_order_id, group_key, mode, total_amount, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'created', ?)`,
      [
        tenantId,
        parentInvoiceId,
        orders[0]?.id ?? null,
        groupKey,
        mode,
        parentTotal / 100,
        username,
      ]
    );
    const groupId = groupIns.insertId;

    const created = [];
    for (let index = 0; index < plan.children.length; index++) {
      const child = plan.children[index];

      /* child order */
      const parentOrder = orders.find((o) => o.id === (child.line_ids || [])[0]?.order_id) || orders[0];
      const [orderIns] = await conn.query(
        `INSERT INTO orders
           (delivery_type, customer_type, customer_id, table_id, status, token_no, payment_status,
            tenant_id, created_by, outlet_id, order_type, source, notes, business_date, parent_order_id,
            split_group_id)
         VALUES (?, ?, ?, ?, 'created', ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          parentOrder?.delivery_type ?? null,
          parentOrder?.customer_type ?? "WALKIN",
          parentOrder?.customer_id ?? null,
          parentOrder?.table_id ?? null,
          parentOrder?.token_no ?? null,
          tenantId,
          username,
          outletId ?? parentOrder?.outlet_id ?? null,
          parentOrder?.order_type ?? "dine_in",
          parentOrder?.source ?? "pos",
          `Split of invoice #${parentInvoiceId}`,
          businessDate ?? parentOrder?.business_date ?? null,
          parentOrder?.id ?? null,
          groupKey,
        ]
      );
      const childOrderId = orderIns.insertId;

      /* copy the allocated items into the child order */
      for (const lineId of child.line_ids || []) {
        const item = lines.find((l) => l.id === lineId);
        if (!item) continue;
        const raw = item.raw;
        await conn.query(
          `INSERT INTO order_items
             (order_id, item_id, variant_id, price, quantity, status, notes, addons, tenant_id,
              outlet_id, line_discount_amount, tax_amount, tax_rate, tax_type, is_complimentary, seat_number)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            childOrderId,
            raw.item_id,
            raw.variant_id,
            raw.price,
            raw.quantity,
            raw.status === "cancelled" ? "cancelled" : "created",
            raw.notes,
            raw.addons,
            tenantId,
            outletId ?? raw.outlet_id ?? null,
            raw.line_discount_amount,
            raw.tax_amount,
            raw.tax_rate,
            raw.tax_type,
            raw.is_complimentary,
            raw.seat_number,
          ]
        );
      }

      /* child invoice */
      const childInvoiceId = await allocateInvoiceId(conn, tenantId);
      await conn.query(
        `INSERT INTO invoices
           (id, sub_total, tax_total, service_charge_total, total, tenant_id, payment_type_id, created_by,
            outlet_id, discount_total, tip_total, rounding_amount, business_date, status, paid_amount,
            split_group_id, parent_invoice_id, notes, bill_number)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?, ?, ?, ?)`,
        [
          childInvoiceId,
          childSubTotals[index] / 100,
          childTaxes[index] / 100,
          0,
          childTotals[index] / 100,
          tenantId,
          parent.payment_type_id,
          username,
          outletId ?? parent.outlet_id ?? null,
          childDiscounts[index] / 100,
          0,
          0,
          businessDate ?? parent.business_date ?? null,
          groupKey,
          parentInvoiceId,
          `Split child bill of invoice #${parentInvoiceId}`,
          `${parent.bill_number || parentInvoiceId}/${index + 1}`,
        ]
      );

      await conn.query(
        `INSERT INTO split_group_allocations
           (split_group_id, tenant_id, child_invoice_id, child_order_id, allocated_amount, allocation_type, reference)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          groupId,
          tenantId,
          childInvoiceId,
          childOrderId,
          childTotals[index] / 100,
          mode,
          child.label || child.key,
        ]
      );

      created.push({
        invoice_id: childInvoiceId,
        order_id: childOrderId,
        amount_minor: childTotals[index],
        sub_total_minor: childSubTotals[index],
        tax_minor: childTaxes[index],
        discount_minor: childDiscounts[index],
        label: child.label || child.key,
        key: child.key,
      });
    }

    /* link the parent to the group and supersede it */
    await conn.query(
      `UPDATE invoices SET split_group_id = ?, status = 'cancelled', notes = CONCAT(COALESCE(notes,''), ' | split into ', ?) WHERE id = ? AND tenant_id = ?`,
      [groupKey, plan.children.length, parentInvoiceId, tenantId]
    );
    await conn.query(
      `UPDATE orders SET split_group_id = ?, parent_order_id = ? WHERE invoice_id = ? AND tenant_id = ?`,
      [groupKey, orders[0]?.id ?? null, parentInvoiceId, tenantId]
    );

    /* cancel any pending gateway payment attempts on the parent */
    await conn.query(
      `UPDATE payments SET status = 'cancelled', failure_reason = 'Invoice split' WHERE invoice_id = ? AND tenant_id = ? AND status IN ('pending','initiated')`,
      [parentInvoiceId, tenantId]
    );

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, reason, after_data)
       VALUES (?, ?, ?, 'invoice.split', ?, ?, ?)`,
      [
        tenantId,
        orders[0]?.id ?? null,
        parentInvoiceId,
        username,
        `split by ${mode}`,
        JSON.stringify({ group_key: groupKey, children: created }),
      ]
    );

    const sumOfChildren = created.reduce((a, c) => a + c.amount_minor, 0);
    if (sumOfChildren !== parentTotal) {
      // Defensive: this must never happen because money.allocate is exact.
      throw AppError.internal(
        "SPLIT_ALLOCATION_MISMATCH",
        `Split allocation mismatch: children ${sumOfChildren} != parent ${parentTotal}`
      );
    }

    void query;
    void queryOne;

    return {
      group_key: groupKey,
      group_id: groupId,
      parent_invoice_id: parentInvoiceId,
      mode,
      total_minor: parentTotal,
      children: created,
    };
  });
};

exports.planSplit = planSplit;
exports.reconcileToTarget = reconcileToTarget;
exports.SPLIT_MODES = SPLIT_MODES;

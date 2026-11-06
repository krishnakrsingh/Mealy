/**
 * Purchase orders, goods receipts (GRN) and supplier invoices.
 *
 * The legacy `inventory_purchase_orders*` helpers in `inventory.service.js`
 * targeted tables that do not exist in the schema. They are resurrected here
 * against the real `purchase_orders` / `purchase_order_items` /
 * `purchase_receipts` tables:
 *
 *   - the "draft" scratch pad became a purchase order in the `draft` state;
 *   - `createPurchaseOrderDB` creates a real, numbered purchase order;
 *   - `updatePurchaseOrderToCompleteDB` became the goods receipt flow
 *     (partial receipts supported, weighted average cost rolled forward);
 *   - `getPurchaseOrdersDB` / `getPurchaseOrderItemsDB` read the real tables.
 *
 * On top of that the module implements the full lifecycle
 *
 *   draft -> pending_approval -> approved -> ordered
 *         -> partially_received -> received
 *   (cancellable from every state before the goods are received)
 *
 * and the conversion of a purchase order into a supplier invoice.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function db() {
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

/** Inventory primitives (row locks, stock deltas, weighted average cost). */
let _inventory = null;
function inventory() {
  if (!_inventory) _inventory = require("./inventory.service");
  return _inventory;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The purchase order lifecycle. Every transition is validated against this
 * map so an order can never skip a state.
 */
const PO_STATUSES = [
  "draft",
  "pending_approval",
  "approved",
  "ordered",
  "partially_received",
  "received",
  "cancelled",
];

/** Allowed transitions, keyed by the current status. */
const PO_TRANSITIONS = {
  draft: ["pending_approval", "cancelled"],
  pending_approval: ["approved", "draft", "cancelled"],
  approved: ["ordered", "pending_approval", "cancelled"],
  ordered: ["partially_received", "received", "cancelled"],
  partially_received: ["partially_received", "received"],
  received: [],
  cancelled: [],
};

/**
 * May a purchase order move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionPoStatus(from, to) {
  const allowed = PO_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a transition, throwing an `AppError` when it is not allowed.
 * @param {string} from
 * @param {string} to
 */
function assertPoTransition(from, to) {
  if (!PO_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_PO_STATUS", `Unknown purchase order status "${to}"`);
  }
  if (!canTransitionPoStatus(from, to)) {
    throw AppError.conflict(
      "INVALID_PO_TRANSITION",
      `A purchase order cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Compute the totals of a purchase order (pure).
 *
 * Money is handled in integer minor units (paise) with `money.js`; only the
 * unit price keeps the 4 decimal precision of the DECIMAL(14,4) column.
 *
 * @param {Array<{quantity:number, unit_price:number, tax_rate:number}>} items
 * @returns {{sub_total:number, tax_total:number, total_amount:number,
 *            sub_total_minor:number, tax_total_minor:number, total_amount_minor:number,
 *            lines:Array}}
 */
function computePurchaseOrderTotals(items = []) {
  const PRICE_SCALE = 10000;
  const lines = [];
  let subTotalMinor = 0;
  let taxTotalMinor = 0;

  items.forEach((item) => {
    const qtyScaled = Math.round((Number(item.quantity) || 0) * PRICE_SCALE);
    const priceScaled = Math.round((Number(item.unit_price) || 0) * PRICE_SCALE);
    const taxRate = Number(item.tax_rate) || 0;

    // qty (1e4) * price (1e4) = 1e8 scaled major units
    const grossScaled = qtyScaled * priceScaled;
    const netMinor = Math.round(grossScaled / 1e6); // -> paise
    const taxMinor = money.percentOf(netMinor, taxRate);
    const lineTotalMinor = netMinor + taxMinor;

    subTotalMinor += netMinor;
    taxTotalMinor += taxMinor;

    lines.push({
      id: item.id ?? null,
      inventory_item_id: item.inventory_item_id ?? null,
      quantity: Number(item.quantity) || 0,
      unit_price: Number(item.unit_price) || 0,
      tax_rate: taxRate,
      net_minor: netMinor,
      tax_minor: taxMinor,
      line_total_minor: lineTotalMinor,
    });
  });

  const totalMinor = subTotalMinor + taxTotalMinor;

  return {
    sub_total: money.toMajor(subTotalMinor),
    tax_total: money.toMajor(taxTotalMinor),
    total_amount: money.toMajor(totalMinor),
    sub_total_minor: subTotalMinor,
    tax_total_minor: taxTotalMinor,
    total_amount_minor: totalMinor,
    lines,
  };
}

/**
 * The status a purchase order moves to after a goods receipt (pure).
 *
 * @param {string} currentStatus
 * @param {boolean} everythingReceived
 * @returns {string}
 */
function statusAfterReceipt(currentStatus, everythingReceived) {
  if (currentStatus !== "ordered" && currentStatus !== "partially_received") {
    throw AppError.conflict(
      "INVALID_PO_TRANSITION",
      `Goods cannot be received against a purchase order in "${currentStatus}"`
    );
  }
  return everythingReceived ? "received" : "partially_received";
}

/**
 * Price variance of a received line against the purchase order (pure).
 *
 * @param {number} poUnitPrice
 * @param {number} receivedUnitPrice
 * @param {number} quantity
 * @returns {{variance:number, variance_amount:number}}
 */
function computeReceiptPriceVariance(poUnitPrice, receivedUnitPrice, quantity) {
  const variance = Math.round(((Number(receivedUnitPrice) || 0) - (Number(poUnitPrice) || 0)) * 10000) / 10000;
  const amount = Math.round(variance * (Number(quantity) || 0) * 100) / 100;
  return { variance, variance_amount: amount };
}

/**
 * Build the fallback PO number `PO-{outlet}-{year}-{seq}`.
 * @param {number} outletId
 * @param {number} year
 * @param {number} seq
 * @returns {string}
 */
function formatPurchaseOrderNumber(outletId, year, seq) {
  return `PO-${Number(outletId) || 0}-${year}-${String(seq).padStart(4, "0")}`;
}

/**
 * Next purchase order number.
 *
 * The shared numbering service is used when the tenant configured a policy
 * for the `purchase_order` entity. Otherwise a row locked yearly counter
 * (`po_number_counters`) produces `PO-{outlet}-{year}-{seq}`.
 *
 * @param {number} tenantId
 * @param {number|null} outletId
 * @returns {Promise<string>}
 */
async function nextPurchaseOrderNumber(tenantId, outletId) {
  const outlet = Number(outletId) || 0;
  const year = new Date().getFullYear();

  let numbering = null;
  try {
    // eslint-disable-next-line global-require
    numbering = require("./number_policy.service");
  } catch (e) {
    numbering = null;
  }

  if (numbering && typeof numbering.getNumberPolicyDB === "function") {
    try {
      const policy = await numbering.getNumberPolicyDB(tenantId, "purchase_order", outlet || null);
      if (policy) {
        const result = await numbering.nextNumber(tenantId, "purchase_order", outlet || null, {
          prefix: "PO",
        });
        return result.number;
      }
    } catch (e) {
      /* fall through to the local counter */
    }
  }

  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, current_value
         FROM po_number_counters
        WHERE tenant_id = ? AND entity = 'purchase_order' AND outlet_id = ? AND year = ?
        FOR UPDATE`,
      [tenantId, outlet, year]
    );

    let next = 1;
    if (rows.length) {
      next = (Number(rows[0].current_value) || 0) + 1;
      await conn.query(
        `UPDATE po_number_counters SET current_value = ? WHERE id = ? AND tenant_id = ?`,
        [next, rows[0].id, tenantId]
      );
    } else {
      await conn.query(
        `INSERT INTO po_number_counters (tenant_id, entity, outlet_id, year, current_value)
         VALUES (?, 'purchase_order', ?, ?, 1)`,
        [tenantId, outlet, year]
      );
    }

    return formatPurchaseOrderNumber(outlet, year, next);
  });
}

/* -------------------------------------------------------------------------- */
/* Draft purchase orders (legacy "drafts" scratch pad)                         */
/* -------------------------------------------------------------------------- */

/**
 * Add one item to the draft purchase order of a tenant.
 *
 * The legacy version appended to a global `inventory_purchase_orders_drafts`
 * table. The equivalent today is a purchase order in the `draft` state: the
 * first draft of a tenant is reused so the scratch pad keeps its meaning.
 *
 * @param {number} inventoryItemId
 * @param {number} tenantId
 * @param {number} quantity
 * @param {object} [options] { supplierId, unitPrice, outletId }
 * @returns {Promise<{purchase_order_id:number, item_id:number}>}
 */
exports.addItemToPurchaseOrdersDraftsDB = async (
  inventoryItemId,
  tenantId,
  quantity,
  options = {}
) => {
  const { withTransaction } = db();

  /* the number is allocated BEFORE the transaction opens: the numbering
     service runs in its own transaction and must never be nested. */
  const poNumber = await nextPurchaseOrderNumber(tenantId, options.outletId || null);

  return withTransaction(async (conn) => {
    let draft = null;
    const [drafts] = await conn.query(
      `SELECT id, outlet_id, supplier_id
         FROM purchase_orders
        WHERE tenant_id = ? AND status = 'draft'
        ORDER BY id ASC
        LIMIT 1
        FOR UPDATE`,
      [tenantId]
    );
    if (drafts.length) draft = drafts[0];

    if (!draft) {
      const [inserted] = await conn.query(
        `INSERT INTO purchase_orders
          (tenant_id, outlet_id, supplier_id, po_number, status, order_date, sub_total, tax_total, total_amount, created_by)
         VALUES (?, ?, ?, ?, 'draft', CURDATE(), 0, 0, 0, ?)`,
        [
          tenantId,
          options.outletId || null,
          options.supplierId || null,
          poNumber,
          options.createdBy || null,
        ]
      );
      draft = { id: inserted.insertId, outlet_id: options.outletId || null, supplier_id: options.supplierId || null };
    }

    const unitPrice = Number(options.unitPrice) || 0;
    const qty = Number(quantity) || 0;

    await conn.query(
      `INSERT INTO purchase_order_items
        (purchase_order_id, inventory_item_id, tenant_id, quantity, received_quantity, unit_price, tax_rate, line_total)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
      [draft.id, inventoryItemId, tenantId, qty, unitPrice, Number(options.taxRate) || 0, 0]
    );

    await recalculatePurchaseOrderTotals(conn, tenantId, draft.id);

    return { purchase_order_id: draft.id, item_id: inventoryItemId };
  });
};

/**
 * Add several items to the draft purchase order in one transaction.
 * @param {Array<{item_id:number, quantity:number, unit_price?:number}>} items
 * @param {number} tenantId
 */
exports.addBulkItemsToPurchaseOrdersDraftsDB = async (items, tenantId) => {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { purchase_order_id: null, added: 0 };

  const { withTransaction } = db();

  /* the number is allocated BEFORE the transaction opens (see above). */
  const poNumber = await nextPurchaseOrderNumber(tenantId, null);

  return withTransaction(async (conn) => {
    const [drafts] = await conn.query(
      `SELECT id FROM purchase_orders
        WHERE tenant_id = ? AND status = 'draft'
        ORDER BY id ASC
        LIMIT 1
        FOR UPDATE`,
      [tenantId]
    );

    let purchaseOrderId = drafts.length ? drafts[0].id : null;

    if (!purchaseOrderId) {
      const [inserted] = await conn.query(
        `INSERT INTO purchase_orders
          (tenant_id, po_number, status, order_date, sub_total, tax_total, total_amount)
         VALUES (?, ?, 'draft', CURDATE(), 0, 0, 0)`,
        [tenantId, poNumber]
      );
      purchaseOrderId = inserted.insertId;
    }

    let added = 0;
    for (const item of list) {
      const itemId = Number(item.item_id || item.inventory_item_id);
      if (!Number.isInteger(itemId) || itemId <= 0) continue;
      await conn.query(
        `INSERT INTO purchase_order_items
          (purchase_order_id, inventory_item_id, tenant_id, quantity, received_quantity, unit_price, tax_rate, line_total)
         VALUES (?, ?, ?, ?, 0, ?, ?, 0)`,
        [
          purchaseOrderId,
          itemId,
          tenantId,
          Number(item.quantity) || 0,
          Number(item.unit_price) || 0,
          Number(item.tax_rate) || 0,
        ]
      );
      added += 1;
    }

    await recalculatePurchaseOrderTotals(conn, tenantId, purchaseOrderId);
    return { purchase_order_id: purchaseOrderId, added };
  });
};

/**
 * The draft purchase orders of a tenant (with their items).
 * @param {number} tenantId
 */
exports.getPurchaseOrderDraftsDB = async (tenantId) => {
  const { query } = db();
  const drafts = await query(
    `SELECT po.id, po.po_number, po.supplier_id, po.outlet_id, po.order_date, po.total_amount,
            po.created_at,
            poi.id AS item_id, poi.inventory_item_id, poi.quantity, poi.unit_price,
            i.title, i.unit
       FROM purchase_orders po
       LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id AND poi.tenant_id = po.tenant_id
       LEFT JOIN inventory_items i ON i.id = poi.inventory_item_id AND i.tenant_id = poi.tenant_id
      WHERE po.tenant_id = ? AND po.status = 'draft'
      ORDER BY po.id DESC, poi.id ASC`,
    [tenantId]
  );
  return drafts;
};

/**
 * Change the quantity of a draft line.
 * @param {number} id purchase order item id
 * @param {number} quantity
 * @param {number} tenantId
 */
exports.updatePurchaseOrderDraftItemQuantityDB = async (id, quantity, tenantId) => {
  const { withTransaction } = db();

  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT poi.purchase_order_id
         FROM purchase_order_items poi
         JOIN purchase_orders po ON po.id = poi.purchase_order_id AND po.tenant_id = poi.tenant_id
        WHERE poi.id = ? AND poi.tenant_id = ? AND po.status = 'draft'
        FOR UPDATE`,
      [id, tenantId]
    );
    if (!rows.length) {
      throw AppError.notFound("PURCHASE_ORDER_ITEM_NOT_FOUND", "Draft item not found");
    }

    await conn.query(
      `UPDATE purchase_order_items SET quantity = ? WHERE id = ? AND tenant_id = ?`,
      [Number(quantity) || 0, id, tenantId]
    );

    await recalculatePurchaseOrderTotals(conn, tenantId, rows[0].purchase_order_id);
    return true;
  });
};

/**
 * Remove a draft line.
 * @param {number} id
 * @param {number} tenantId
 */
exports.deletePurchaseOrderDraftItemDB = async (id, tenantId) => {
  const { withTransaction } = db();

  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT poi.purchase_order_id
         FROM purchase_order_items poi
         JOIN purchase_orders po ON po.id = poi.purchase_order_id AND po.tenant_id = poi.tenant_id
        WHERE poi.id = ? AND poi.tenant_id = ? AND po.status = 'draft'
        FOR UPDATE`,
      [id, tenantId]
    );
    if (!rows.length) {
      throw AppError.notFound("PURCHASE_ORDER_ITEM_NOT_FOUND", "Draft item not found");
    }

    await conn.query(`DELETE FROM purchase_order_items WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
    await recalculatePurchaseOrderTotals(conn, tenantId, rows[0].purchase_order_id);
    return true;
  });
};

/* -------------------------------------------------------------------------- */
/* Purchase orders                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Recalculate and persist the totals of a purchase order.
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 */
async function recalculatePurchaseOrderTotals(conn, tenantId, purchaseOrderId) {
  const [lines] = await conn.query(
    `SELECT id, quantity, unit_price, tax_rate
       FROM purchase_order_items
      WHERE purchase_order_id = ? AND tenant_id = ?`,
    [purchaseOrderId, tenantId]
  );

  const totals = computePurchaseOrderTotals(lines);

  for (const line of totals.lines) {
    const row = lines.find((l) => Number(l.id) === Number(line.id));
    if (!row) continue;
    await conn.query(
      `UPDATE purchase_order_items SET line_total = ? WHERE id = ? AND tenant_id = ?`,
      [money.toMajor(line.line_total_minor), row.id, tenantId]
    );
  }

  await conn.query(
    `UPDATE purchase_orders
        SET sub_total = ?, tax_total = ?, total_amount = ?
      WHERE id = ? AND tenant_id = ?`,
    [
      money.toMajor(totals.sub_total_minor),
      money.toMajor(totals.tax_total_minor),
      money.toMajor(totals.total_amount_minor),
      purchaseOrderId,
      tenantId,
    ]
  );

  return totals;
}

/**
 * Create a purchase order (in the `draft` state unless another status is
 * requested).
 *
 * @param {object} payload { supplierId, outletId, expectedDate, notes, status, items }
 * @param {number} tenantId
 * @param {string} [username]
 * @returns {Promise<object>} the created purchase order
 */
exports.createPurchaseOrderDB = async (payload = {}, tenantId, username = null) => {
  const { withTransaction } = db();

  const supplierId = payload.supplierId || payload.supplier_id || null;
  const outletId = payload.outletId || payload.outlet_id || null;
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (!items.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "A purchase order needs at least one item");
  }

  const status = payload.status || "draft";
  if (!PO_STATUSES.includes(status)) {
    throw AppError.badRequest("INVALID_PO_STATUS", `Unknown purchase order status "${status}"`);
  }

  const poNumber = await nextPurchaseOrderNumber(tenantId, outletId);

  const purchaseOrderId = await withTransaction(async (conn) => {
    const [inserted] = await conn.query(
      `INSERT INTO purchase_orders
        (tenant_id, outlet_id, supplier_id, po_number, status, order_date, expected_date,
         sub_total, tax_total, total_amount, notes, created_by)
       VALUES (?, ?, ?, ?, ?, CURDATE(), ?, 0, 0, 0, ?, ?)`,
      [
        tenantId,
        outletId,
        supplierId,
        poNumber,
        status,
        payload.expectedDate || payload.expected_date || null,
        payload.notes || null,
        username,
      ]
    );

    const id = inserted.insertId;

    for (const item of items) {
      const itemId = Number(item.inventory_item_id || item.item_id);
      if (!Number.isInteger(itemId) || itemId <= 0) continue;
      await conn.query(
        `INSERT INTO purchase_order_items
          (purchase_order_id, inventory_item_id, tenant_id, quantity, received_quantity, unit_price, tax_rate, line_total, notes)
         VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?)`,
        [
          id,
          itemId,
          tenantId,
          Number(item.quantity) || 0,
          Number(item.unit_price) || 0,
          Number(item.tax_rate) || 0,
          item.notes || null,
        ]
      );
    }

    await recalculatePurchaseOrderTotals(conn, tenantId, id);
    return id;
  });

  await audit().record(
    {
      action: audit().ACTIONS.CREATE,
      entity: "purchase_order",
      entity_id: purchaseOrderId,
      summary: `Created purchase order ${poNumber}`,
    },
    { tenant_id: tenantId, username }
  );

  events().emit("purchase_order.created", { tenant_id: tenantId, purchase_order_id: purchaseOrderId });

  return exports.getPurchaseOrderDB(tenantId, purchaseOrderId);
};

/**
 * List purchase orders.
 * @param {number} tenantId
 * @param {object} [filters] { status, supplierId, outletId, from, to, page, perPage }
 */
exports.getPurchaseOrdersDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["po.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status && filters.status !== "all") {
    where.push("po.status = ?");
    params.push(filters.status);
  }
  if (filters.supplierId) {
    where.push("po.supplier_id = ?");
    params.push(filters.supplierId);
  }
  if (filters.outletId) {
    where.push("po.outlet_id = ?");
    params.push(filters.outletId);
  }
  if (filters.from) {
    where.push("po.order_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("po.order_date <= ?");
    params.push(filters.to);
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;

  const perPage = Math.min(Math.max(Number(filters.perPage) || 25, 1), 100);
  const page = Math.max(Number(filters.page) || 1, 1);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT po.id, po.po_number, po.status, po.order_date, po.expected_date, po.sub_total,
            po.tax_total, po.total_amount, po.notes, po.approved_by, po.approved_at,
            po.created_by, po.created_at, po.updated_at, po.cancellation_reason,
            po.supplier_id, po.outlet_id,
            s.name AS supplier_name,
            (SELECT COUNT(*) FROM purchase_order_items poi
              WHERE poi.purchase_order_id = po.id AND poi.tenant_id = po.tenant_id) AS item_count,
            (SELECT COUNT(*) FROM purchase_receipts pr
              WHERE pr.purchase_order_id = po.id AND pr.tenant_id = po.tenant_id) AS receipt_count
       FROM purchase_orders po
       LEFT JOIN suppliers s ON s.id = po.supplier_id AND s.tenant_id = po.tenant_id
       ${whereSql}
       ORDER BY po.id DESC
       LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const totals = await query(
    `SELECT COUNT(*) AS total FROM purchase_orders po ${whereSql}`,
    params
  );

  const total = Number(totals[0]?.total || 0);

  return {
    purchase_orders: rows.map(shapePurchaseOrder),
    pagination: {
      page,
      perPage,
      total,
      totalPages: Math.ceil(total / perPage),
    },
  };
};

/**
 * A single purchase order with its items and receipts.
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 */
exports.getPurchaseOrderDB = async (tenantId, purchaseOrderId) => {
  const { queryOne, query } = db();

  const row = await queryOne(
    `SELECT po.*, s.name AS supplier_name, s.phone AS supplier_phone, s.email AS supplier_email
       FROM purchase_orders po
       LEFT JOIN suppliers s ON s.id = po.supplier_id AND s.tenant_id = po.tenant_id
      WHERE po.id = ? AND po.tenant_id = ?`,
    [purchaseOrderId, tenantId]
  );
  if (!row) throw AppError.notFound("PURCHASE_ORDER_NOT_FOUND", "Purchase order not found");

  const items = await query(
    `SELECT poi.id, poi.inventory_item_id, poi.quantity, poi.received_quantity, poi.unit_price,
            poi.tax_rate, poi.line_total, poi.notes,
            i.title, i.unit, i.cost_price
       FROM purchase_order_items poi
       LEFT JOIN inventory_items i ON i.id = poi.inventory_item_id AND i.tenant_id = poi.tenant_id
      WHERE poi.purchase_order_id = ? AND poi.tenant_id = ?
      ORDER BY poi.id ASC`,
    [purchaseOrderId, tenantId]
  );

  const receipts = await query(
    `SELECT pr.id, pr.grn_number, pr.invoice_number, pr.invoice_date, pr.received_at,
            pr.sub_total, pr.tax_total, pr.total_amount, pr.status, pr.notes
       FROM purchase_receipts pr
      WHERE pr.purchase_order_id = ? AND pr.tenant_id = ?
      ORDER BY pr.id DESC`,
    [purchaseOrderId, tenantId]
  );

  return {
    ...shapePurchaseOrder(row),
    items: items.map((item) => {
      const unitPriceMinor = money.toMinor(item.unit_price);
      return {
        ...item,
        unit_price_minor: unitPriceMinor,
        unit_price_formatted: money.format(unitPriceMinor),
        outstanding_quantity:
          Math.round(((Number(item.quantity) || 0) - (Number(item.received_quantity) || 0)) * 10000) /
          10000,
      };
    }),
    receipts: receipts.map((receipt) => ({
      ...receipt,
      total_amount_minor: money.toMinor(receipt.total_amount),
      total_amount_formatted: money.format(money.toMinor(receipt.total_amount)),
    })),
  };
};

/**
 * The items of one or many purchase orders.
 * @param {number|number[]} purchaseOrderIds
 * @param {number} tenantId
 */
exports.getPurchaseOrderItemsDB = async (purchaseOrderIds, tenantId) => {
  const { query } = db();
  const ids = (Array.isArray(purchaseOrderIds) ? purchaseOrderIds : [purchaseOrderIds])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return [];

  const placeholders = ids.map(() => "?").join(",");
  return query(
    `SELECT poi.id, poi.purchase_order_id, poi.inventory_item_id, poi.quantity,
            poi.received_quantity, poi.unit_price, poi.tax_rate, poi.line_total, poi.notes,
            i.title, i.unit
       FROM purchase_order_items poi
       LEFT JOIN inventory_items i ON i.id = poi.inventory_item_id AND i.tenant_id = poi.tenant_id
      WHERE poi.purchase_order_id IN (${placeholders}) AND poi.tenant_id = ?
      ORDER BY poi.purchase_order_id ASC, poi.id ASC`,
    [...ids, tenantId]
  );
};

/**
 * Update a purchase order. Only a draft (or a draft waiting for approval)
 * can be edited.
 *
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 * @param {object} payload
 */
exports.updatePurchaseOrderDB = async (tenantId, purchaseOrderId, payload = {}) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, status FROM purchase_orders WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [purchaseOrderId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("PURCHASE_ORDER_NOT_FOUND", "Purchase order not found");
    if (!["draft", "pending_approval"].includes(rows[0].status)) {
      throw AppError.conflict(
        "PURCHASE_ORDER_NOT_EDITABLE",
        "Only a draft purchase order can be edited"
      );
    }

    const sets = [];
    const params = [];
    if (payload.supplierId !== undefined) {
      sets.push("supplier_id = ?");
      params.push(payload.supplierId || null);
    }
    if (payload.expectedDate !== undefined) {
      sets.push("expected_date = ?");
      params.push(payload.expectedDate || null);
    }
    if (payload.notes !== undefined) {
      sets.push("notes = ?");
      params.push(payload.notes || null);
    }
    if (sets.length) {
      params.push(purchaseOrderId, tenantId);
      await conn.query(
        `UPDATE purchase_orders SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
        params
      );
    }

    if (Array.isArray(payload.items)) {
      await conn.query(
        `DELETE FROM purchase_order_items WHERE purchase_order_id = ? AND tenant_id = ?`,
        [purchaseOrderId, tenantId]
      );
      for (const item of payload.items) {
        const itemId = Number(item.inventory_item_id || item.item_id);
        if (!Number.isInteger(itemId) || itemId <= 0) continue;
        await conn.query(
          `INSERT INTO purchase_order_items
            (purchase_order_id, inventory_item_id, tenant_id, quantity, received_quantity, unit_price, tax_rate, line_total, notes)
           VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?)`,
          [
            purchaseOrderId,
            itemId,
            tenantId,
            Number(item.quantity) || 0,
            Number(item.unit_price) || 0,
            Number(item.tax_rate) || 0,
            item.notes || null,
          ]
        );
      }
    }

    await recalculatePurchaseOrderTotals(conn, tenantId, purchaseOrderId);
  });

  return exports.getPurchaseOrderDB(tenantId, purchaseOrderId);
};

/**
 * Move a purchase order to another status, validating the transition.
 *
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 * @param {string} nextStatus
 * @param {object} [options] { reason, username }
 */
exports.transitionPurchaseOrderDB = async (tenantId, purchaseOrderId, nextStatus, options = {}) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, status, po_number FROM purchase_orders WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [purchaseOrderId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("PURCHASE_ORDER_NOT_FOUND", "Purchase order not found");

    const current = rows[0].status;
    assertPoTransition(current, nextStatus);

    if (nextStatus === "approved") {
      await conn.query(
        `UPDATE purchase_orders
            SET status = ?, approved_by = ?, approved_at = NOW()
          WHERE id = ? AND tenant_id = ?`,
        [nextStatus, options.username || null, purchaseOrderId, tenantId]
      );
    } else if (nextStatus === "cancelled") {
      await conn.query(
        `UPDATE purchase_orders
            SET status = ?, cancellation_reason = ?
          WHERE id = ? AND tenant_id = ?`,
        [nextStatus, options.reason || null, purchaseOrderId, tenantId]
      );
    } else {
      await conn.query(
        `UPDATE purchase_orders SET status = ? WHERE id = ? AND tenant_id = ?`,
        [nextStatus, purchaseOrderId, tenantId]
      );
    }
  });

  await audit().record(
    {
      action: nextStatus === "approved" ? audit().ACTIONS.APPROVAL : audit().ACTIONS.UPDATE,
      entity: "purchase_order",
      entity_id: purchaseOrderId,
      summary: `Purchase order moved to ${nextStatus}`,
      meta: { status: nextStatus, reason: options.reason || null },
    },
    { tenant_id: tenantId, username: options.username }
  );

  events().emit(`purchase_order.${nextStatus}`, {
    tenant_id: tenantId,
    purchase_order_id: purchaseOrderId,
  });

  return exports.getPurchaseOrderDB(tenantId, purchaseOrderId);
};

/**
 * Delete a draft purchase order.
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 */
exports.deletePurchaseOrderDB = async (tenantId, purchaseOrderId) => {
  const { query } = db();
  const rows = await query(
    `SELECT id, status FROM purchase_orders WHERE id = ? AND tenant_id = ?`,
    [purchaseOrderId, tenantId]
  );
  if (!rows.length) throw AppError.notFound("PURCHASE_ORDER_NOT_FOUND", "Purchase order not found");
  if (rows[0].status !== "draft") {
    throw AppError.conflict(
      "PURCHASE_ORDER_NOT_DELETABLE",
      "Only a draft purchase order can be deleted"
    );
  }
  await query(`DELETE FROM purchase_orders WHERE id = ? AND tenant_id = ?`, [
    purchaseOrderId,
    tenantId,
  ]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* Goods receipt (GRN)                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Receive goods against a purchase order.
 *
 * Partial receipts are supported: the received quantity is added to the
 * line, the location stock and the item quantity are updated (weighted
 * average cost rolled forward) and an `inventory_logs` row is written with
 * `reference_type = 'purchase_receipt'`.
 *
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 * @param {object} payload
 * @param {Array} payload.items [{ purchase_order_item_id | inventory_item_id, quantity, unit_price, tax_rate, batch_code, expires_at, location_id }]
 * @param {number} [payload.locationId]
 * @param {string} [payload.invoiceNumber]
 * @param {string} [payload.invoiceDate]
 * @param {string} [payload.notes]
 * @param {string} [payload.username]
 */
exports.receivePurchaseOrderDB = async (tenantId, purchaseOrderId, payload = {}) => {
  const { withTransaction } = db();
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (!items.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "A goods receipt needs at least one item");
  }

  const grnNumber = await nextGoodsReceiptNumber(tenantId, payload.outletId || null);

  const result = await withTransaction(async (conn) => {
    const poRows = await conn.query(
      `SELECT id, status, supplier_id, outlet_id, po_number
         FROM purchase_orders
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [purchaseOrderId, tenantId]
    );
    if (!poRows.length) {
      throw AppError.notFound("PURCHASE_ORDER_NOT_FOUND", "Purchase order not found");
    }
    const po = poRows[0];

    const [poItems] = await conn.query(
      `SELECT id, inventory_item_id, quantity, received_quantity, unit_price, tax_rate
         FROM purchase_order_items
        WHERE purchase_order_id = ? AND tenant_id = ?
        FOR UPDATE`,
      [purchaseOrderId, tenantId]
    );
    const poItemById = new Map(poItems.map((row) => [Number(row.id), row]));

    const locationId = payload.locationId || payload.location_id || null;

    const [receipt] = await conn.query(
      `INSERT INTO purchase_receipts
        (tenant_id, outlet_id, purchase_order_id, supplier_id, grn_number, invoice_number,
         invoice_date, received_at, sub_total, tax_total, total_amount, status, notes,
         location_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), 0, 0, 0, 'received', ?, ?, ?)`,
      [
        tenantId,
        po.outlet_id,
        purchaseOrderId,
        po.supplier_id,
        grnNumber,
        payload.invoiceNumber || payload.invoice_number || null,
        payload.invoiceDate || payload.invoice_date || null,
        payload.notes || null,
        locationId,
        payload.username || null,
      ]
    );
    const receiptId = receipt.insertId;

    let subTotalMinor = 0;
    let taxTotalMinor = 0;
    let varianceTotal = 0;
    let everythingReceived = true;
    const touchedItems = new Set();

    for (const line of items) {
      const qty = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
      if (qty <= 0) continue;

      const poItem = poItemById.get(Number(line.purchase_order_item_id));
      const inventoryItemId = Number(
        line.inventory_item_id || (poItem ? poItem.inventory_item_id : 0)
      );
      if (!Number.isInteger(inventoryItemId) || inventoryItemId <= 0) {
        throw AppError.badRequest("VALIDATION_ERROR", "Every receipt line needs an inventory item");
      }

      const outstanding = poItem
        ? Math.round(
            ((Number(poItem.quantity) || 0) - (Number(poItem.received_quantity) || 0)) * 10000
          ) / 10000
        : qty;

      if (poItem && qty > outstanding + 0.0001) {
        throw AppError.conflict(
          "RECEIPT_EXCEEDS_ORDER",
          "The received quantity is larger than the outstanding quantity of the purchase order"
        );
      }
      if (!poItem) everythingReceived = false;

      const poUnitPrice = poItem ? Number(poItem.unit_price) || 0 : Number(line.unit_price) || 0;
      const receivedUnitPrice =
        line.unit_price === undefined || line.unit_price === null
          ? poUnitPrice
          : Number(line.unit_price) || 0;
      const taxRate =
        line.tax_rate === undefined || line.tax_rate === null
          ? poItem
            ? Number(poItem.tax_rate) || 0
            : 0
          : Number(line.tax_rate) || 0;

      const lineTotals = computePurchaseOrderTotals([
        { quantity: qty, unit_price: receivedUnitPrice, tax_rate: taxRate },
      ]).lines[0];

      subTotalMinor += lineTotals.net_minor;
      taxTotalMinor += lineTotals.tax_minor;

      const variance = computeReceiptPriceVariance(poUnitPrice, receivedUnitPrice, qty);
      varianceTotal += variance.variance_amount;

      const batchId = await upsertBatch(conn, {
        tenantId,
        itemId: inventoryItemId,
        locationId: line.location_id || locationId,
        batchCode: line.batch_code || null,
        expiresAt: line.expires_at || null,
        receivedQty: qty,
        unitCost: receivedUnitPrice,
      });

      await conn.query(
        `INSERT INTO purchase_receipt_items
          (purchase_receipt_id, inventory_item_id, tenant_id, quantity, unit_price, tax_rate,
           line_total, batch_id, expires_at, po_unit_price, price_variance)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          receiptId,
          inventoryItemId,
          tenantId,
          qty,
          receivedUnitPrice,
          taxRate,
          money.toMajor(lineTotals.line_total_minor),
          batchId,
          line.expires_at || null,
          poUnitPrice,
          variance.variance,
        ]
      );

      /* the purchase order line */
      if (poItem) {
        const newReceived = Math.round((Number(poItem.received_quantity) || 0) + qty * 10000) / 10000;
        await conn.query(
          `UPDATE purchase_order_items SET received_quantity = ? WHERE id = ? AND tenant_id = ?`,
          [newReceived, poItem.id, tenantId]
        );
        poItem.received_quantity = newReceived;
        if (newReceived + 0.0001 < Number(poItem.quantity || 0)) everythingReceived = false;
      } else {
        everythingReceived = false;
      }

      /* the stock itself — the weighted average cost of the item is rolled
         forward with the received cost */
      const itemRow = await inventory().lockInventoryRow(conn, tenantId, inventoryItemId);
      if (itemRow) {
        const previousQty = Math.round((Number(itemRow.quantity) || 0) * 10000) / 10000;
        const newCost = inventory().rollForwardAverageCost(
          previousQty,
          Number(itemRow.cost_price) || 0,
          qty,
          receivedUnitPrice
        );

        await inventory().applyStockDelta(conn, {
          tenantId,
          itemId: inventoryItemId,
          delta: qty,
          type: "IN",
          log: {
            note: `Goods received on ${grnNumber}`,
            createdBy: payload.username || null,
            locationId: line.location_id || locationId,
            referenceType: "purchase_receipt",
            referenceId: receiptId,
            unitCost: receivedUnitPrice,
          },
        });

        await conn.query(
          `UPDATE inventory_items SET cost_price = ?, last_purchase_price = ? WHERE id = ? AND tenant_id = ?`,
          [newCost, receivedUnitPrice, inventoryItemId, tenantId]
        );

        if (line.location_id || locationId) {
          await inventory().applyLocationStockDelta(conn, {
            tenantId,
            locationId: line.location_id || locationId,
            itemId: inventoryItemId,
            delta: qty,
            unitCost: receivedUnitPrice,
          });
        }

        touchedItems.add(inventoryItemId);
      } else {
        throw AppError.notFound("INVENTORY_ITEM_NOT_FOUND", "Inventory item not found");
      }

      /* remember the supplier's last price */
      if (po.supplier_id) {
        await conn.query(
          `UPDATE supplier_items
              SET last_purchased_at = NOW(), unit_price = ?
            WHERE supplier_id = ? AND inventory_item_id = ? AND tenant_id = ?`,
          [receivedUnitPrice, po.supplier_id, inventoryItemId, tenantId]
        );
      }
    }

    await conn.query(
      `UPDATE purchase_receipts
          SET sub_total = ?, tax_total = ?, total_amount = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        money.toMajor(subTotalMinor),
        money.toMajor(taxTotalMinor),
        money.toMajor(subTotalMinor + taxTotalMinor),
        receiptId,
        tenantId,
      ]
    );

    const nextStatus = statusAfterReceipt(po.status, everythingReceived);
    await conn.query(
      `UPDATE purchase_orders SET status = ? WHERE id = ? AND tenant_id = ?`,
      [nextStatus, purchaseOrderId, tenantId]
    );

    return {
      receipt_id: receiptId,
      grn_number: grnNumber,
      status: nextStatus,
      sub_total: money.toMajor(subTotalMinor),
      tax_total: money.toMajor(taxTotalMinor),
      total_amount: money.toMajor(subTotalMinor + taxTotalMinor),
      total_amount_minor: subTotalMinor + taxTotalMinor,
      price_variance_total: Math.round(varianceTotal * 100) / 100,
      touched_items: [...touchedItems],
    };
  });

  await audit().record(
    {
      action: audit().ACTIONS.CREATE,
      entity: "purchase_receipt",
      entity_id: result.receipt_id,
      summary: `Received goods on ${result.grn_number}`,
      meta: { purchase_order_id: purchaseOrderId, total: result.total_amount },
    },
    { tenant_id: tenantId, username: payload.username }
  );

  events().emit("purchase_order.received", {
    tenant_id: tenantId,
    purchase_order_id: purchaseOrderId,
    receipt_id: result.receipt_id,
  });

  return result;
};

/**
 * Next goods receipt number (`GRN-{outlet}-{year}-{seq}`).
 * @param {number} tenantId
 * @param {number|null} outletId
 */
async function nextGoodsReceiptNumber(tenantId, outletId) {
  const outlet = Number(outletId) || 0;
  const year = new Date().getFullYear();

  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, current_value
         FROM po_number_counters
        WHERE tenant_id = ? AND entity = 'goods_receipt' AND outlet_id = ? AND year = ?
        FOR UPDATE`,
      [tenantId, outlet, year]
    );

    let next = 1;
    if (rows.length) {
      next = (Number(rows[0].current_value) || 0) + 1;
      await conn.query(
        `UPDATE po_number_counters SET current_value = ? WHERE id = ? AND tenant_id = ?`,
        [next, rows[0].id, tenantId]
      );
    } else {
      await conn.query(
        `INSERT INTO po_number_counters (tenant_id, entity, outlet_id, year, current_value)
         VALUES (?, 'goods_receipt', ?, ?, 1)`,
        [tenantId, outlet, year]
      );
    }

    return `GRN-${outlet}-${year}-${String(next).padStart(4, "0")}`;
  });
}

/**
 * Create (or top up) a stock batch for a received line.
 * @param {import('mysql2/promise').PoolConnection} conn
 */
async function upsertBatch(conn, { tenantId, itemId, locationId, batchCode, expiresAt, receivedQty, unitCost }) {
  if (!batchCode) return null;

  const rows = await conn.query(
    `SELECT id, quantity_received, quantity_remaining, unit_cost, inventory_item_id
       FROM stock_batches
      WHERE tenant_id = ? AND batch_code = ?
      FOR UPDATE`,
    [tenantId, batchCode]
  );

  if (rows.length) {
    const row = rows[0];
    /* the batch code belongs to another item — the codes are unique per
       tenant, so the receipt cannot be filed against this code. */
    if (Number(row.inventory_item_id) !== Number(itemId)) {
      throw AppError.conflict(
        "BATCH_CODE_IN_USE",
        `The batch code "${batchCode}" already belongs to another item`
      );
    }
    const newReceived = Math.round((Number(row.quantity_received) || 0) + receivedQty * 10000) / 10000;
    const newRemaining = Math.round((Number(row.quantity_remaining) || 0) + receivedQty * 10000) / 10000;
    await conn.query(
      `UPDATE stock_batches
          SET quantity_received = ?, quantity_remaining = ?, expires_at = COALESCE(?, expires_at)
        WHERE id = ? AND tenant_id = ?`,
      [newReceived, newRemaining, expiresAt, row.id, tenantId]
    );
    return row.id;
  }

  const [inserted] = await conn.query(
    `INSERT INTO stock_batches
      (tenant_id, inventory_item_id, location_id, batch_code, quantity_received, quantity_remaining,
       unit_cost, received_at, expires_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?, 'active')`,
    [
      tenantId,
      itemId,
      locationId,
      batchCode,
      receivedQty,
      receivedQty,
      unitCost,
      expiresAt,
    ]
  );
  return inserted.insertId;
}

/**
 * The resurrected `updatePurchaseOrderToCompleteDB`: fulfil a purchase order
 * by receiving the outstanding goods.
 *
 * The legacy version marked the order `completed` and blindly added the
 * ordered quantity to the inventory. The new implementation goes through the
 * goods receipt so the stock, the weighted average cost, the logs and the
 * price variance are all handled correctly.
 *
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 * @param {object} [options] { receivedAt, locationId, username, invoiceNumber }
 */
exports.updatePurchaseOrderToCompleteDB = async (tenantId, purchaseOrderId, options = {}) => {
  const { query } = db();

  const rows = await query(
    `SELECT poi.id, poi.inventory_item_id, poi.quantity, poi.received_quantity, poi.unit_price,
            poi.tax_rate
       FROM purchase_order_items poi
      WHERE poi.purchase_order_id = ? AND poi.tenant_id = ?`,
    [purchaseOrderId, tenantId]
  );

  const items = rows
    .map((row) => {
      const outstanding =
        Math.round((Number(row.quantity) || 0) - (Number(row.received_quantity) || 0) * 10000) /
        10000;
      return {
        purchase_order_item_id: row.id,
        inventory_item_id: row.inventory_item_id,
        quantity: outstanding,
        unit_price: Number(row.unit_price) || 0,
        tax_rate: Number(row.tax_rate) || 0,
      };
    })
    .filter((item) => item.quantity > 0);

  if (!items.length) {
    throw AppError.conflict(
      "NOTHING_TO_RECEIVE",
      "Every line of this purchase order has already been received"
    );
  }

  return exports.receivePurchaseOrderDB(tenantId, purchaseOrderId, {
    items,
    locationId: options.locationId || null,
    invoiceNumber: options.invoiceNumber || null,
    invoiceDate: options.receivedAt || null,
    notes: options.notes || null,
    username: options.username || null,
  });
};

/**
 * Convert a purchase order into a supplier invoice (payable).
 *
 * @param {number} tenantId
 * @param {number} purchaseOrderId
 * @param {object} [payload] { invoiceNumber, invoiceDate, dueDate, notes }
 */
exports.convertToSupplierInvoiceDB = async (tenantId, purchaseOrderId, payload = {}) => {
  const { withTransaction, queryOne } = db();

  const invoiceNumber =
    payload.invoiceNumber || payload.invoice_number || `INV-${purchaseOrderId}`;

  const invoiceId = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, status, supplier_id, sub_total, tax_total, total_amount
         FROM purchase_orders
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [purchaseOrderId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("PURCHASE_ORDER_NOT_FOUND", "Purchase order not found");
    const po = rows[0];

    if (!["received", "partially_received", "ordered"].includes(po.status)) {
      throw AppError.conflict(
        "INVALID_PO_TRANSITION",
        "Only an ordered or received purchase order can be invoiced"
      );
    }

    const existing = await queryOne(
      `SELECT id FROM supplier_invoices WHERE tenant_id = ? AND purchase_order_id = ? LIMIT 1`,
      [tenantId, purchaseOrderId]
    );
    if (existing) {
      throw AppError.conflict(
        "SUPPLIER_INVOICE_EXISTS",
        "This purchase order already has a supplier invoice"
      );
    }

    const [inserted] = await conn.query(
      `INSERT INTO supplier_invoices
        (tenant_id, supplier_id, purchase_order_id, invoice_number, invoice_date, due_date,
         sub_total, tax_total, total_amount, amount_paid, status, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', ?, ?)`,
      [
        tenantId,
        po.supplier_id,
        purchaseOrderId,
        invoiceNumber,
        payload.invoiceDate || payload.invoice_date || null,
        payload.dueDate || payload.due_date || null,
        po.sub_total,
        po.tax_total,
        po.total_amount,
        payload.notes || null,
        payload.username || null,
      ]
    );

    if (po.supplier_id) {
      await conn.query(
        `UPDATE suppliers SET balance = balance + ? WHERE id = ? AND tenant_id = ?`,
        [po.total_amount, po.supplier_id, tenantId]
      );
    }

    return inserted.insertId;
  });

  await audit().record(
    {
      action: audit().ACTIONS.CREATE,
      entity: "supplier_invoice",
      entity_id: invoiceId,
      summary: `Converted purchase order #${purchaseOrderId} into supplier invoice ${invoiceNumber}`,
    },
    { tenant_id: tenantId, username: payload.username }
  );

  const { query } = db();
  const invoice = await query(
    `SELECT id, supplier_id, purchase_order_id, invoice_number, invoice_date, due_date,
            sub_total, tax_total, total_amount, amount_paid, status, notes, created_at
       FROM supplier_invoices
      WHERE id = ? AND tenant_id = ?`,
    [invoiceId, tenantId]
  );
  return invoice[0] || null;
};

/**
 * The supplier invoices of a tenant.
 * @param {number} tenantId
 * @param {object} [filters]
 */
exports.getSupplierInvoicesDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["si.tenant_id = ?"];
  const params = [tenantId];

  if (filters.supplierId) {
    where.push("si.supplier_id = ?");
    params.push(filters.supplierId);
  }
  if (filters.status && filters.status !== "all") {
    where.push("si.status = ?");
    params.push(filters.status);
  }

  const rows = await query(
    `SELECT si.id, si.supplier_id, si.purchase_order_id, si.invoice_number, si.invoice_date,
            si.due_date, si.sub_total, si.tax_total, si.total_amount, si.amount_paid,
            si.status, si.notes, si.created_at, s.name AS supplier_name
       FROM supplier_invoices si
       LEFT JOIN suppliers s ON s.id = si.supplier_id AND s.tenant_id = si.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY si.id DESC
      LIMIT 200`,
    params
  );

  return rows.map((row) => ({
    ...row,
    total_amount_minor: money.toMinor(row.total_amount),
    total_amount_formatted: money.format(money.toMinor(row.total_amount)),
    amount_paid_minor: money.toMinor(row.amount_paid),
  }));
};

/**
 * Record a payment against a supplier invoice and update the supplier
 * balance.
 *
 * @param {number} tenantId
 * @param {number} invoiceId
 * @param {number} amount
 * @param {string} [username]
 */
exports.paySupplierInvoiceDB = async (tenantId, invoiceId, amount, username = null) => {
  const { withTransaction, queryOne } = db();
  const payAmount = money.toMajor(money.toMinor(amount || 0));
  if (payAmount <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "The payment amount must be greater than zero");
  }

  return withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, supplier_id, total_amount, amount_paid, status
         FROM supplier_invoices
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [invoiceId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("SUPPLIER_INVOICE_NOT_FOUND", "Supplier invoice not found");
    const invoice = rows[0];
    if (invoice.status === "cancelled") {
      throw AppError.conflict("SUPPLIER_INVOICE_CANCELLED", "This invoice has been cancelled");
    }

    const newPaid = Math.round(((Number(invoice.amount_paid) || 0) + payAmount) * 100) / 100;
    const total = Number(invoice.total_amount) || 0;
    const status = newPaid >= total ? "paid" : newPaid > 0 ? "partially_paid" : "open";

    await conn.query(
      `UPDATE supplier_invoices SET amount_paid = ?, status = ? WHERE id = ? AND tenant_id = ?`,
      [newPaid, status, invoiceId, tenantId]
    );

    if (invoice.supplier_id) {
      await conn.query(
        `UPDATE suppliers SET balance = GREATEST(0, balance - ?) WHERE id = ? AND tenant_id = ?`,
        [payAmount, invoice.supplier_id, tenantId]
      );
    }

    return { invoice_id: invoiceId, amount_paid: newPaid, status };
  });
};

/**
 * Shape a purchase order row for the API.
 * @param {object} row
 */
function shapePurchaseOrder(row) {
  if (!row) return null;
  const shaped = { ...row };
  ["sub_total", "tax_total", "total_amount"].forEach((key) => {
    if (shaped[key] === null || shaped[key] === undefined) return;
    shaped[`${key}_minor`] = money.toMinor(shaped[key]);
    shaped[`${key}_formatted`] = money.format(shaped[`${key}_minor`]);
  });
  return shaped;
}

exports.shapePurchaseOrder = shapePurchaseOrder;

/* -------------------------------------------------------------------------- */
/* Exports                                                                     */
/* -------------------------------------------------------------------------- */

exports.PO_STATUSES = PO_STATUSES;
exports.PO_TRANSITIONS = PO_TRANSITIONS;
exports.canTransitionPoStatus = canTransitionPoStatus;
exports.assertPoTransition = assertPoTransition;
exports.computePurchaseOrderTotals = computePurchaseOrderTotals;
exports.statusAfterReceipt = statusAfterReceipt;
exports.computeReceiptPriceVariance = computeReceiptPriceVariance;
exports.formatPurchaseOrderNumber = formatPurchaseOrderNumber;
exports.nextPurchaseOrderNumber = nextPurchaseOrderNumber;
exports.recalculatePurchaseOrderTotals = recalculatePurchaseOrderTotals;

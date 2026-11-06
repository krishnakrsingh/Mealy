/**
 * Suppliers (the module the legacy `inventory_vendors` functions were meant
 * to serve).
 *
 * The legacy vendor helpers in `inventory.service.js` targeted an
 * `inventory_vendors` table that does not exist in the schema, so they could
 * never run. They are resurrected here against the real `suppliers` /
 * `supplier_items` tables with:
 *
 *   - strict tenant scoping on every query,
 *   - pagination + whitelisted sorting (no SQL injection through `sort`),
 *   - soft delete (`deleted_at`) instead of a destructive delete,
 *   - a supplier price list (`supplier_items`) with pack size / lead time,
 *   - supplier performance (delivery time, price variance vs the last
 *     purchase) and a balance reconciliation.
 *
 * The pool is loaded lazily so the module stays importable without a database.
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

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

const SUPPLIER_SORT_COLUMNS = {
  created_at: "s.created_at",
  name: "s.name",
  phone: "s.phone",
  city: "s.city",
  country: "s.country",
  balance: "s.balance",
};

/**
 * Build a safe ORDER BY clause. Unknown sort keys fall back to the newest
 * first ordering — the column can never come from user input unfiltered.
 *
 * @param {string} sort e.g. "name" or "-balance"
 * @returns {string}
 */
function getSupplierSortClause(sort) {
  if (!sort) return "ORDER BY s.created_at DESC";
  const sortValue = String(sort).trim();
  const direction = sortValue.startsWith("-") ? "DESC" : "ASC";
  const column = SUPPLIER_SORT_COLUMNS[sortValue.replace(/^-/, "")];
  if (!column) return "ORDER BY s.created_at DESC";
  return `ORDER BY ${column} ${direction}`;
}

/**
 * Normalise a supplier payload: only known, writable columns survive.
 * @param {object} payload
 * @returns {object}
 */
function pickSupplierFields(payload = {}) {
  const out = {};
  const columns = [
    "name",
    "contact_person",
    "phone",
    "email",
    "address",
    "gstin",
    "payment_terms",
    "notes",
  ];
  columns.forEach((column) => {
    if (payload[column] === undefined) return;
    const value = payload[column];
    out[column] = value === "" ? null : value;
  });
  if (payload.credit_limit !== undefined && payload.credit_limit !== null && payload.credit_limit !== "") {
    out.credit_limit = money.toMajor(money.toMinor(payload.credit_limit));
  }
  if (payload.is_active !== undefined) {
    out.is_active = payload.is_active ? 1 : 0;
  }
  return out;
}

/**
 * Compute the delivery statistics of a supplier (pure).
 *
 * @param {Array<{ordered_at:Date|string, received_at:Date|string}>} orders
 * @returns {{total_orders:number, delivered_orders:number, average_delivery_days:number,
 *            on_time_rate:number}}
 */
function computeDeliveryPerformance(orders = []) {
  let delivered = 0;
  let totalDays = 0;
  let onTime = 0;

  orders.forEach((order) => {
    if (!order.ordered_at || !order.received_at) return;
    const ordered = new Date(order.ordered_at).getTime();
    const received = new Date(order.received_at).getTime();
    if (!Number.isFinite(ordered) || !Number.isFinite(received)) return;
    const days = Math.max(0, Math.round((received - ordered) / 86400000));
    delivered += 1;
    totalDays += days;
    if (order.expected_date) {
      const expected = new Date(order.expected_date).getTime();
      if (Number.isFinite(expected) && received <= expected) onTime += 1;
    }
  });

  return {
    total_orders: orders.length,
    delivered_orders: delivered,
    average_delivery_days: delivered ? Math.round((totalDays / delivered) * 100) / 100 : 0,
    on_time_rate: delivered ? Math.round((onTime / delivered) * 100) / 100 : 0,
  };
}

/**
 * Compute the price variance of a supplier against its last purchase
 * (pure).
 *
 * @param {number} currentPrice
 * @param {number} lastPrice
 * @returns {{variance:number, variance_percent:number, direction:"up"|"down"|"flat"}}
 */
function computePriceVariance(currentPrice, lastPrice) {
  const current = Number(currentPrice) || 0;
  const previous = Number(lastPrice) || 0;
  const variance = Math.round((current - previous) * 10000) / 10000;
  const percent = previous ? Math.round((variance / previous) * 10000) / 100 : 0;
  return {
    variance,
    variance_percent: percent,
    direction: variance > 0 ? "up" : variance < 0 ? "down" : "flat",
  };
}

/* -------------------------------------------------------------------------- */
/* CRUD: suppliers                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Create a supplier.
 *
 * @param {object} payload
 * @param {number} tenantId
 * @param {string} [username]
 * @returns {Promise<number>} the new supplier id
 */
exports.addVendorDB = async (payload, tenantId, username = null) => {
  const { query } = db();
  const fields = pickSupplierFields(payload);

  if (!fields.name) throw AppError.badRequest("VALIDATION_ERROR", "Supplier name is required");

  const columns = ["tenant_id", ...Object.keys(fields)];
  const values = [tenantId, ...Object.values(fields)];
  const placeholders = columns.map(() => "?").join(", ");

  const rows = await query(
    `INSERT INTO suppliers (${columns.join(", ")}) VALUES (${placeholders})`,
    values
  );

  await audit().record(
    {
      action: audit().ACTIONS.CREATE,
      entity: "supplier",
      entity_id: rows.insertId,
      summary: `Created supplier ${fields.name}`,
    },
    { tenant_id: tenantId, username }
  );

  return rows.insertId;
};

/**
 * Paginated supplier list.
 *
 * @param {object} params { page, perPage, sort, filter }
 * @param {number} tenantId
 */
exports.getVendorsDB = async (params, tenantId) => {
  const { query } = db();
  const { page, perPage, sort, filter } = params || {};

  const currentPage = Math.max(Number(page) || 1, 1);
  const limit = Math.min(Math.max(Number(perPage) || 10, 1), 100);
  const offset = (currentPage - 1) * limit;
  const sortedBy = getSupplierSortClause(sort);

  const where = ["s.tenant_id = ?", "s.deleted_at IS NULL"];
  const filterParams = [tenantId];

  if (filter) {
    where.push("(s.name LIKE ? OR s.phone = ? OR s.gstin = ?)");
    filterParams.push(`%${filter}%`, filter, filter);
  }
  if (params.is_active !== undefined && params.is_active !== null && params.is_active !== "") {
    where.push("s.is_active = ?");
    filterParams.push(Number(params.is_active) ? 1 : 0);
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;

  const vendors = await query(
    `SELECT s.id, s.name, s.contact_person, s.phone, s.email, s.address, s.gstin,
            s.payment_terms, s.credit_limit, s.balance, s.is_active, s.notes, s.created_at,
            COUNT(si.id) AS item_count
       FROM suppliers s
       LEFT JOIN supplier_items si ON si.supplier_id = s.id AND si.tenant_id = s.tenant_id
       ${whereSql}
       ${sortedBy}
       LIMIT ${limit} OFFSET ${offset}`,
    filterParams
  );

  const totals = await query(
    `SELECT COUNT(*) AS total FROM suppliers s ${whereSql}`,
    filterParams
  );

  const total = Number(totals[0]?.total || 0);

  return {
    vendors: vendors.map(shapeSupplier),
    currentPage,
    perPage: limit,
    totalPages: Math.ceil(total / limit),
    totalVendors: total,
  };
};

/**
 * All suppliers of a tenant (no pagination) — used by the pickers.
 * @param {number} tenantId
 */
exports.getAllVendorsDB = async (tenantId) => {
  const { query } = db();
  const rows = await query(
    `SELECT id, name, contact_person, phone, email, address, gstin, payment_terms,
            credit_limit, balance, is_active, notes, created_at
       FROM suppliers
      WHERE tenant_id = ? AND deleted_at IS NULL
      ORDER BY name ASC`,
    [tenantId]
  );
  return rows.map(shapeSupplier);
};

/**
 * A single supplier with its price list.
 * @param {number} id
 * @param {number} tenantId
 */
exports.getVendorDB = async (id, tenantId) => {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, name, contact_person, phone, email, address, gstin, payment_terms,
            credit_limit, balance, is_active, notes, created_at, deleted_at
       FROM suppliers
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    [id, tenantId]
  );
  if (!row) throw AppError.notFound("SUPPLIER_NOT_FOUND", "Supplier not found");
  return shapeSupplier(row);
};

/**
 * Search suppliers by name / phone / gstin.
 * @param {string} searchString
 * @param {number} tenantId
 */
exports.searchVendorDB = async (searchString, tenantId) => {
  const { query } = db();
  const rows = await query(
    `SELECT id, name, contact_person, phone, email, address, gstin, payment_terms,
            credit_limit, balance, is_active, notes, created_at
       FROM suppliers
      WHERE tenant_id = ? AND deleted_at IS NULL
        AND (name LIKE ? OR phone LIKE ? OR gstin LIKE ?)
      ORDER BY name ASC
      LIMIT 10`,
    [tenantId, `%${searchString}%`, `%${searchString}%`, `%${searchString}%`]
  );
  return rows.map(shapeSupplier);
};

/**
 * Update a supplier.
 * @param {number} id
 * @param {object} payload
 * @param {number} tenantId
 */
exports.updateVendorDB = async (id, payload, tenantId) => {
  const { query, queryOne } = db();
  const fields = pickSupplierFields(payload);

  const existing = await queryOne(
    `SELECT id FROM suppliers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    [id, tenantId]
  );
  if (!existing) throw AppError.notFound("SUPPLIER_NOT_FOUND", "Supplier not found");

  const keys = Object.keys(fields);
  if (keys.length) {
    const sets = keys.map((column) => `${column} = ?`);
    await query(
      `UPDATE suppliers SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...Object.values(fields), id, tenantId]
    );
  }

  return exports.getVendorDB(id, tenantId);
};

/**
 * Soft delete a supplier. The row is kept for the audit trail and for the
 * historic purchase orders that reference it.
 *
 * @param {number} id
 * @param {number} tenantId
 * @param {string} [username]
 */
exports.deleteVendorDB = async (id, tenantId, username = null) => {
  const { query, queryOne } = db();

  const existing = await queryOne(
    `SELECT id, name FROM suppliers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    [id, tenantId]
  );
  if (!existing) throw AppError.notFound("SUPPLIER_NOT_FOUND", "Supplier not found");

  await query(
    `UPDATE suppliers
        SET deleted_at = NOW(), is_active = 0
      WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );

  await audit().record(
    {
      action: audit().ACTIONS.DELETE,
      entity: "supplier",
      entity_id: id,
      summary: `Deleted supplier ${existing.name}`,
    },
    { tenant_id: tenantId, username }
  );

  return true;
};

/**
 * Restore a soft deleted supplier.
 * @param {number} id
 * @param {number} tenantId
 */
exports.restoreVendorDB = async (id, tenantId) => {
  const { query } = db();
  await query(
    `UPDATE suppliers SET deleted_at = NULL, is_active = 1 WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  return exports.getVendorDB(id, tenantId);
};

/**
 * Shape a supplier row for the API.
 * @param {object} row
 */
function shapeSupplier(row) {
  if (!row) return null;
  const shaped = { ...row };
  if (shaped.credit_limit !== null && shaped.credit_limit !== undefined) {
    shaped.credit_limit_minor = money.toMinor(shaped.credit_limit);
    shaped.credit_limit_formatted = money.format(shaped.credit_limit_minor);
  }
  if (shaped.balance !== null && shaped.balance !== undefined) {
    shaped.balance_minor = money.toMinor(shaped.balance);
    shaped.balance_formatted = money.format(shaped.balance_minor);
  }
  shaped.is_active = !!shaped.is_active;
  return shaped;
}

exports.shapeSupplier = shapeSupplier;

/* -------------------------------------------------------------------------- */
/* Supplier price list (supplier_items)                                        */
/* -------------------------------------------------------------------------- */

/**
 * The price list of one supplier.
 * @param {number} tenantId
 * @param {number} supplierId
 */
exports.getSupplierItemsDB = async (tenantId, supplierId) => {
  const { query } = db();
  const rows = await query(
    `SELECT si.id, si.supplier_id, si.inventory_item_id, si.unit_price, si.pack_size,
            si.pack_unit, si.lead_time_days, si.is_preferred, si.last_purchased_at,
            i.title AS item_title, i.unit AS item_unit, i.quantity AS item_quantity,
            i.cost_price AS item_cost_price
       FROM supplier_items si
       JOIN inventory_items i ON i.id = si.inventory_item_id AND i.tenant_id = si.tenant_id
      WHERE si.tenant_id = ? AND si.supplier_id = ?
      ORDER BY i.title ASC`,
    [tenantId, supplierId]
  );
  return rows.map((row) => {
    const unitPriceMinor = money.toMinor(row.unit_price);
    return {
      ...row,
      is_preferred: !!row.is_preferred,
      unit_price_minor: unitPriceMinor,
      unit_price_formatted: money.format(unitPriceMinor),
    };
  });
};

/**
 * Add (or update) a supplier price for an inventory item.
 *
 * @param {number} tenantId
 * @param {number} supplierId
 * @param {object} payload { inventory_item_id, unit_price, pack_size, pack_unit, lead_time_days, is_preferred }
 */
exports.saveSupplierItemDB = async (tenantId, supplierId, payload = {}) => {
  const { query } = db();

  const itemId = Number(payload.inventory_item_id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id is required");
  }
  const unitPrice = money.toMajor(money.toMinor(payload.unit_price || 0));

  await query(
    `INSERT INTO supplier_items
       (supplier_id, inventory_item_id, tenant_id, unit_price, pack_size, pack_unit, lead_time_days, is_preferred)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       unit_price = VALUES(unit_price),
       pack_size = VALUES(pack_size),
       pack_unit = VALUES(pack_unit),
       lead_time_days = VALUES(lead_time_days),
       is_preferred = VALUES(is_preferred)`,
    [
      supplierId,
      itemId,
      tenantId,
      unitPrice,
      payload.pack_size ?? null,
      payload.pack_unit ?? null,
      payload.lead_time_days ?? null,
      payload.is_preferred ? 1 : 0,
    ]
  );

  return exports.getSupplierItemsDB(tenantId, supplierId);
};

/**
 * Remove a supplier price.
 * @param {number} tenantId
 * @param {number} supplierId
 * @param {number} supplierItemId
 */
exports.deleteSupplierItemDB = async (tenantId, supplierId, supplierItemId) => {
  const { query } = db();
  await query(
    `DELETE FROM supplier_items WHERE id = ? AND supplier_id = ? AND tenant_id = ?`,
    [supplierItemId, supplierId, tenantId]
  );
  return true;
};

/**
 * The preferred supplier of every inventory item of a tenant.
 * @param {number} tenantId
 */
exports.getPreferredSuppliersDB = async (tenantId) => {
  const { query } = db();
  return query(
    `SELECT si.inventory_item_id, si.supplier_id, si.unit_price, si.lead_time_days,
            s.name AS supplier_name
       FROM supplier_items si
       JOIN suppliers s ON s.id = si.supplier_id AND s.tenant_id = si.tenant_id AND s.deleted_at IS NULL
      WHERE si.tenant_id = ? AND si.is_preferred = 1`,
    [tenantId]
  );
};

/* -------------------------------------------------------------------------- */
/* Performance & balance                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Delivery time and price variance of a supplier.
 *
 * @param {number} tenantId
 * @param {number} supplierId
 */
exports.getSupplierPerformanceDB = async (tenantId, supplierId) => {
  const { query } = db();

  const orders = await query(
    `SELECT po.id, po.po_number, po.status, po.order_date AS ordered_at,
            po.expected_date, po.total_amount,
            pr.received_at
       FROM purchase_orders po
       LEFT JOIN purchase_receipts pr
              ON pr.purchase_order_id = po.id AND pr.tenant_id = po.tenant_id
             AND pr.status = 'received'
      WHERE po.tenant_id = ? AND po.supplier_id = ?
      ORDER BY po.id DESC
      LIMIT 200`,
    [tenantId, supplierId]
  );

  const performance = computeDeliveryPerformance(orders);

  const spendRows = await query(
    `SELECT COALESCE(SUM(pr.total_amount), 0) AS spend,
            COUNT(DISTINCT pr.id) AS receipts
       FROM purchase_receipts pr
       JOIN purchase_orders po ON po.id = pr.purchase_order_id AND po.tenant_id = pr.tenant_id
      WHERE pr.tenant_id = ? AND po.supplier_id = ? AND pr.status = 'received'`,
    [tenantId, supplierId]
  );

  /* price variance: current catalogue price vs the last received price */
  const varianceRows = await query(
    `SELECT si.inventory_item_id, si.unit_price AS current_price,
            i.title AS item_title,
            (SELECT pri.unit_price
               FROM purchase_receipt_items pri
               JOIN purchase_receipts pr
                 ON pr.id = pri.purchase_receipt_id AND pr.tenant_id = pri.tenant_id
               JOIN purchase_orders po
                 ON po.id = pr.purchase_order_id AND po.tenant_id = pr.tenant_id
              WHERE pri.tenant_id = ? AND pri.inventory_item_id = si.inventory_item_id
                AND po.supplier_id = si.supplier_id AND pr.status = 'received'
              ORDER BY pr.received_at DESC, pri.id DESC
              LIMIT 1) AS last_price
       FROM supplier_items si
       JOIN inventory_items i ON i.id = si.inventory_item_id AND i.tenant_id = si.tenant_id
      WHERE si.tenant_id = ? AND si.supplier_id = ?`,
    [tenantId, tenantId, supplierId]
  );

  const priceVariance = varianceRows.map((row) => ({
    inventory_item_id: row.inventory_item_id,
    item_title: row.item_title,
    current_price: Number(row.current_price) || 0,
    last_price: row.last_price === null ? null : Number(row.last_price) || 0,
    ...computePriceVariance(row.current_price, row.last_price || 0),
  }));

  return {
    ...performance,
    total_spend: Number(spendRows[0]?.spend || 0),
    total_receipts: Number(spendRows[0]?.receipts || 0),
    average_order_value:
      performance.delivered_orders > 0
        ? Math.round(
            (Number(spendRows[0]?.spend || 0) / performance.delivered_orders) * 100
          ) / 100
        : 0,
    price_variance: priceVariance,
  };
};

/**
 * Balance reconciliation of a supplier.
 *
 * The recorded `suppliers.balance` is compared against the balance derived
 * from the purchase receipts (goods received) minus the supplier invoices
 * that have been paid.
 *
 * @param {number} tenantId
 * @param {number} supplierId
 */
exports.getSupplierBalanceDB = async (tenantId, supplierId) => {
  const { query, queryOne } = db();

  const supplier = await queryOne(
    `SELECT id, name, balance, credit_limit
       FROM suppliers
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`,
    [supplierId, tenantId]
  );
  if (!supplier) throw AppError.notFound("SUPPLIER_NOT_FOUND", "Supplier not found");

  const receivedRows = await query(
    `SELECT COALESCE(SUM(pr.total_amount), 0) AS total
       FROM purchase_receipts pr
       JOIN purchase_orders po ON po.id = pr.purchase_order_id AND po.tenant_id = pr.tenant_id
      WHERE pr.tenant_id = ? AND po.supplier_id = ? AND pr.status = 'received'`,
    [tenantId, supplierId]
  );

  const invoicedRows = await query(
    `SELECT COALESCE(SUM(total_amount), 0) AS total, COALESCE(SUM(amount_paid), 0) AS paid
       FROM supplier_invoices
      WHERE tenant_id = ? AND supplier_id = ? AND status <> 'cancelled'`,
    [tenantId, supplierId]
  );

  const received = Number(receivedRows[0]?.total || 0);
  const invoiced = Number(invoicedRows[0]?.total || 0);
  const paid = Number(invoicedRows[0]?.paid || 0);
  const recorded = Number(supplier.balance) || 0;
  const computed = Math.round((received - paid) * 100) / 100;

  const invoices = await query(
    `SELECT id, invoice_number, invoice_date, total_amount, amount_paid, status
       FROM supplier_invoices
      WHERE tenant_id = ? AND supplier_id = ?
      ORDER BY id DESC
      LIMIT 50`,
    [tenantId, supplierId]
  );

  return {
    supplier_id: supplierId,
    supplier_name: supplier.name,
    recorded_balance: recorded,
    computed_balance: computed,
    difference: Math.round((computed - recorded) * 100) / 100,
    in_sync: Math.abs(computed - recorded) < 0.01,
    goods_received_total: received,
    invoiced_total: invoiced,
    paid_total: paid,
    outstanding_total: Math.round((invoiced - paid) * 100) / 100,
    credit_limit: Number(supplier.credit_limit) || 0,
    over_credit_limit:
      supplier.credit_limit !== null &&
      supplier.credit_limit !== undefined &&
      computed > Number(supplier.credit_limit),
    invoices: invoices.map((invoice) => ({
      ...invoice,
      total_amount_minor: money.toMinor(invoice.total_amount),
      amount_paid_minor: money.toMinor(invoice.amount_paid),
    })),
  };
};

/**
 * Write the computed balance back onto the supplier row.
 * @param {number} tenantId
 * @param {number} supplierId
 * @param {string} [username]
 */
exports.reconcileSupplierBalanceDB = async (tenantId, supplierId, username = null) => {
  const { query } = db();
  const balance = await exports.getSupplierBalanceDB(tenantId, supplierId);

  await query(
    `UPDATE suppliers SET balance = ? WHERE id = ? AND tenant_id = ?`,
    [balance.computed_balance, supplierId, tenantId]
  );

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "supplier",
      entity_id: supplierId,
      summary: `Reconciled supplier balance to ${balance.computed_balance}`,
      before: { balance: balance.recorded_balance },
      after: { balance: balance.computed_balance },
    },
    { tenant_id: tenantId, username }
  );

  return {
    ...balance,
    recorded_balance: balance.computed_balance,
    difference: 0,
    in_sync: true,
  };
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                     */
/* -------------------------------------------------------------------------- */

exports.getSupplierSortClause = getSupplierSortClause;
exports.pickSupplierFields = pickSupplierFields;
exports.computeDeliveryPerformance = computeDeliveryPerformance;
exports.computePriceVariance = computePriceVariance;

const { CONFIG } = require("../config");
const { getMySqlPromiseConnection } = require("../config/mysql.db")
const { withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const numberPolicy = require("./number_policy.service");

/**
 * Coerce an untrusted list of ids into a safe list of positive integers.
 *
 * Ids arrive from request bodies (`req.body.orderIds`). They MUST NEVER be
 * concatenated into SQL — this helper guarantees the result is a list of
 * integers so it can be bound with `?` placeholders.
 *
 * @param {*} raw
 * @returns {number[]}
 */
function toIdList(raw) {
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  const out = [];
  for (const value of list) {
    const n = Number(value);
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return [...new Set(out)];
}

/**
 * Build a `?,?,?` placeholder list for an id array.
 * @param {number[]} ids
 * @returns {string}
 */
function idPlaceholders(ids) {
  return ids.map(() => "?").join(",");
}

/** Round a money amount to the database's two-decimal precision. */
function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/** Parse the `order_items.addons` JSON into valid addon ids. */
function addonIdsFrom(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return toIdList(parsed);
  } catch {
    return [];
  }
}

/**
 * Price a set of kitchen-order lines.
 *
 * The arithmetic is the same one `getOrdersPaymentSummary` shows the cashier,
 * so the amount on screen and the amount on the invoice cannot drift apart:
 *
 *   exclusive tax  — the line price is net; tax is added on top.
 *   inclusive tax  — the line price already contains the tax; it is split out.
 *   no tax         — the line price is the billable amount.
 *
 * Add-ons are priced per unit (they sit inside the line price, like the item).
 * The service charge is a percentage of the net subtotal.
 *
 * Pure on purpose: no database, no request. Money arithmetic is the part that
 * must be provable, so it is tested directly.
 *
 * @param {Array<{quantity:*, price:*, variant_price?:*, tax_rate?:*, tax_type?:*, addons?:*}>} itemRows
 * @param {Map<number, number>} addonPrice addon id -> unit price
 * @param {number|string|null} serviceChargePercentage
 * @returns {{subtotal:number, taxTotal:number, serviceChargeTotal:number, total:number}}
 */
function priceOrderLines(itemRows, addonPrice = new Map(), serviceChargePercentage = 0) {
  let subtotal = 0;
  let taxTotal = 0;

  for (const item of itemRows || []) {
    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.variant_price ?? item.price) || 0;
    const addonsTotal = addonIdsFrom(item.addons).reduce(
      (sum, id) => sum + (addonPrice.get(Number(id)) || 0),
      0
    );
    const lineTotal = (unitPrice + addonsTotal) * quantity;
    const rate = Number(item.tax_rate) || 0;

    if (item.tax_type === "exclusive") {
      subtotal += lineTotal;
      taxTotal += (lineTotal * rate) / 100;
    } else if (item.tax_type === "inclusive") {
      const net = lineTotal * (100 / (100 + rate));
      subtotal += net;
      taxTotal += lineTotal - net;
    } else {
      subtotal += lineTotal;
    }
  }

  const percentage = Number(serviceChargePercentage) || 0;
  const serviceChargeTotal = percentage > 0 ? (subtotal * percentage) / 100 : 0;

  return {
    subtotal: roundMoney(subtotal),
    taxTotal: roundMoney(taxTotal),
    serviceChargeTotal: roundMoney(serviceChargeTotal),
    total: roundMoney(subtotal + taxTotal + serviceChargeTotal),
  };
}

exports.priceOrderLines = priceOrderLines;

exports.getOrdersDB = async (tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {

    const sql = `
    SELECT
      o.id,
      o.date,
      o.delivery_type,
      o.customer_type,
      o.customer_id,
      c. \`name\` AS customer_name,
      o.table_id,
      st.table_title,
      st. \`floor\`,
      o.status,
      o.payment_status,
      o.token_no
    FROM
      orders o
      LEFT JOIN customers c ON o.customer_id = c.phone AND c.tenant_id = o.tenant_id
      LEFT JOIN store_tables st ON o.table_id = st.id
    WHERE
      date >= DATE_SUB(NOW(), INTERVAL 1 DAY)
      AND date <= DATE_ADD(NOW(), INTERVAL 1 DAY)
      AND o.status NOT IN ('completed', 'cancelled')
      AND o.tenant_id = ?
    `;

    const [kitchenOrders] = await conn.query(sql, [tenantId]);

    let kitchenOrdersItems = [];
    let addons = [];

    if(kitchenOrders.length > 0) {
      const orderIds = kitchenOrders.map(o=>Number(o.id)).filter(Number.isInteger);
      const sql2 = `
      SELECT
        oi.id,
        oi.order_id,
        oi.item_id,
        mi.title AS item_title,
        oi.variant_id,
        miv.title as variant_title,
        oi.price,
        oi.quantity,
        oi.status,
        oi.date,
        oi.addons,
        oi.notes
      FROM
        order_items oi
        LEFT JOIN menu_items mi ON oi.item_id = mi.id
        LEFT join menu_item_variants miv ON oi.item_id = miv.item_id AND oi.variant_id = miv.id

      WHERE oi.order_id IN (${idPlaceholders(orderIds)}) AND oi.tenant_id = ?
      `
      const [kitchenOrdersItemsResult] = await conn.query(sql2, [...orderIds, tenantId]);
      kitchenOrdersItems = kitchenOrdersItemsResult;

      const addonIds = toIdList(
        [...kitchenOrdersItems.flatMap((o)=>o.addons?JSON.parse(o?.addons):[])]
      );
      const [addonsResult] = addonIds.length
        ? await conn.query(
            `SELECT id, item_id, title FROM menu_item_addons WHERE tenant_id = ? AND id IN (${idPlaceholders(addonIds)});`,
            [tenantId, ...addonIds]
          )
        : [[]];
      addons = addonsResult;
    }
    return {
      kitchenOrders,
      kitchenOrdersItems,
      addons
    }

  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
}
};

exports.updateOrderItemStatusDB = async (orderItemId, status, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {

    const sql = `
    UPDATE order_items SET
    status = ?
    WHERE id = ? AND tenant_id = ?;
    `;

    await conn.query(sql, [status, orderItemId, tenantId]);

    return;
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
}
};

exports.cancelOrderDB = async (orderIds, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const ids = toIdList(orderIds);
    if (!ids.length) return;

    await conn.query(
      `UPDATE orders SET status = 'cancelled' WHERE id IN (${idPlaceholders(ids)}) AND tenant_id = ?;`,
      [...ids, tenantId]
    );

    return;
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};


exports.completeOrderDB = async (orderIds, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const ids = toIdList(orderIds);
    if (!ids.length) return;

    const sql = `
    UPDATE orders SET
    status = 'completed'
    WHERE id IN (${idPlaceholders(ids)}) AND tenant_id = ?;
    `;

    await conn.query(sql, [...ids, tenantId]);

    return;
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

exports.getInvoiceIdFromOrderIdsDB = async (orderIds, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const ids = toIdList(orderIds);
    if (!ids.length) return null;

    const sql = `
    SELECT
      HEX(AES_ENCRYPT(hex(invoice_id), ?)) as invoice_id,
      customer_id
    FROM
      orders o
    WHERE
      id IN (${idPlaceholders(ids)}) AND tenant_id = ?
    LIMIT
      1
    `;

    const [result] = await conn.query(sql, [CONFIG.ENCRYPTION_KEY, ...ids, tenantId]);

    return result[0];
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

exports.getEncryptedInvoiceIdDB = async (invoiceId, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {

    const sql = `
    SELECT
      HEX(AES_ENCRYPT(hex(invoice_id), ?)) as invoice_id,
      customer_id
    FROM
      orders o
    WHERE
      invoice_id = ? AND tenant_id = ?
    LIMIT
      1
    `;

    const [result] = await conn.query(sql, [CONFIG.ENCRYPTION_KEY, invoiceId, tenantId]);

    return result[0];
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

exports.checkInvoiceIdDB = async (encryptedInvoiceId) => {
  const conn = await getMySqlPromiseConnection();
  try {

    const sql = `
    SELECT
      invoice_id,
      customer_id
    FROM
      orders o
    WHERE
      AES_DECRYPT(UNHEX(?), ?) = HEX(invoice_id)
    LIMIT
      1
    `;

    const [result] = await conn.query(sql, [encryptedInvoiceId, CONFIG.ENCRYPTION_KEY]);

    return result[0];
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

exports.getOrdersPaymentSummaryDB = async (orderIdsToFindSummary, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {
    const orderIdsToFind = toIdList(orderIdsToFindSummary);
    if (!orderIdsToFind.length) {
      return { kitchenOrders: [], kitchenOrdersItems: [], addons: [] };
    }

    const sql = `
    SELECT
      o.id,
      o.date,
      o.delivery_type,
      o.customer_type,
      o.customer_id,
      c. \`name\` AS customer_name,
      o.table_id,
      st.table_title,
      st. \`floor\`,
      o.status,
      o.payment_status,
      o.token_no
    FROM
      orders o
      LEFT JOIN customers c ON o.customer_id = c.phone AND c.tenant_id = o.tenant_id
      LEFT JOIN store_tables st ON o.table_id = st.id
    WHERE
      date >= DATE_SUB(NOW(), INTERVAL 1 DAY)
      AND date <= DATE_ADD(NOW(), INTERVAL 1 DAY)
      AND o.status NOT IN ('completed', 'cancelled')
      AND o.id IN (${idPlaceholders(orderIdsToFind)}) AND o.tenant_id = ?
    `;

    const [kitchenOrders] = await conn.query(sql, [...orderIdsToFind, tenantId]);

    let kitchenOrdersItems = [];
    let addons = [];

    if(kitchenOrders.length > 0) {
      const orderIds = kitchenOrders.map(o=>Number(o.id)).filter(Number.isInteger);
      const sql2 = `
      SELECT
        oi.id,
        oi.order_id,
        oi.item_id,
        mi.title AS item_title,
        oi.variant_id,
        miv.title as variant_title,
        miv.price as variant_price,
        mi.price,
        mi.tax_id,
        t.title as tax_title,
        t.rate as tax_rate,
        t.type as tax_type,
        oi.quantity,
        oi.status,
        oi.date,
        oi.addons,
        oi.notes
      FROM
        order_items oi
        LEFT JOIN menu_items mi ON oi.item_id = mi.id
        LEFT JOIN menu_item_variants miv ON oi.item_id = miv.item_id AND oi.variant_id = miv.id
        LEFT JOIN taxes t ON mi.tax_id = t.id

      WHERE oi.order_id IN (${idPlaceholders(orderIds)}) AND oi.tenant_id = ? AND oi.status NOT IN ('cancelled', 'voided')
      `
      const [kitchenOrdersItemsResult] = await conn.query(sql2, [...orderIds, tenantId]);
      kitchenOrdersItems = kitchenOrdersItemsResult;

      const addonIds = toIdList(
        [...kitchenOrdersItems.flatMap((o)=>o.addons?JSON.parse(o?.addons):[])]
      );
      const [addonsResult] = addonIds.length
        ? await conn.query(
            `SELECT id, item_id, title, price FROM menu_item_addons WHERE tenant_id = ? AND id IN (${idPlaceholders(addonIds)});`,
            [tenantId, ...addonIds]
          )
        : [[]];
      addons = addonsResult;
    }


    return {
      kitchenOrders,
      kitchenOrdersItems,
      addons
    }

  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
}
};

/**
 * Settle a set of open kitchen orders in one transaction.
 *
 * This endpoint used to trust `subTotal`, `taxTotal`, `serviceChargeTotal` and
 * `total` from the request body and write them straight into `invoices`, so a
 * cashier could complete a table for any amount. It was the same defect as
 * MON-01 on a second route.
 *
 * Every amount is now derived from the database: `order_items` joined to
 * `menu_items`, `menu_item_variants`, `taxes` and `menu_item_addons`, plus the
 * tenant's configured service charge. The invoice is created from those
 * numbers, the tender is recorded as a real `payments` row, and an order only
 * becomes `completed` when that payment settles it (MON-03).
 *
 * @param {number} tenantId
 * @param {{orderIds:Array, selectedPaymentType:number|string, username?:string}} input
 * @returns {Promise<{invoiceId:number, subtotal:number, taxTotal:number, serviceChargeTotal:number, total:number}>}
 */
exports.settleKitchenOrdersDB = async (tenantId, input = {}) => {
  const { orderIds, selectedPaymentType, username = null } = input;
  const ids = toIdList(orderIds);
  if (!ids.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "At least one order is required");
  }

  /* Reject an unknown or inactive tender before any write. */
  const [tender] = await require("./pos.service").resolvePaymentMethodsDB(tenantId, [
    { payment_method_id: selectedPaymentType },
  ]);

  return withTransaction(async (conn) => {
    const [lockedOrders] = await conn.query(
      `SELECT id, status, invoice_id
         FROM orders
        WHERE tenant_id = ? AND id IN (${idPlaceholders(ids)})
        FOR UPDATE`,
      [tenantId, ...ids]
    );

    if (lockedOrders.length !== ids.length) {
      throw AppError.notFound("ORDER_NOT_FOUND", "One or more orders do not exist");
    }

    const settlable = ["created", "confirmed", "in_preparation", "ready", "held"];
    for (const order of lockedOrders) {
      if (order.invoice_id) {
        throw AppError.conflict(
          "ORDER_ALREADY_INVOICED",
          `Order ${order.id} is already on invoice ${order.invoice_id}`
        );
      }
      if (!settlable.includes(order.status)) {
        throw AppError.conflict(
          "ORDER_NOT_OPEN",
          `Order ${order.id} cannot be settled from status ${order.status}`
        );
      }
    }

    const [itemRows] = await conn.query(
      `SELECT oi.id, oi.order_id, oi.quantity, oi.addons,
              mi.price, mi.tax_id,
              miv.price AS variant_price,
              t.rate AS tax_rate, t.type AS tax_type
         FROM order_items oi
         JOIN menu_items mi
           ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
         LEFT JOIN menu_item_variants miv
           ON miv.id = oi.variant_id AND miv.item_id = oi.item_id AND miv.tenant_id = oi.tenant_id
         LEFT JOIN taxes t
           ON t.id = mi.tax_id AND t.tenant_id = mi.tenant_id
        WHERE oi.tenant_id = ?
          AND oi.order_id IN (${idPlaceholders(ids)})
          AND oi.status NOT IN ('cancelled', 'voided')`,
      [tenantId, ...ids]
    );

    if (!itemRows.length) {
      throw AppError.conflict("ORDER_HAS_NO_ITEMS", "The selected orders have no billable items");
    }

    const addonIds = [...new Set(itemRows.flatMap((item) => addonIdsFrom(item.addons)))];
    const [addonRows] = addonIds.length
      ? await conn.query(
          `SELECT id, price FROM menu_item_addons
            WHERE tenant_id = ? AND id IN (${idPlaceholders(addonIds)})`,
          [tenantId, ...addonIds]
        )
      : [[]];
    const addonPrice = new Map(addonRows.map((row) => [Number(row.id), Number(row.price) || 0]));

    const serviceChargePercentage = await require("./settings.service").getServiceChargeDB(tenantId);
    const { subtotal, taxTotal, serviceChargeTotal, total } = priceOrderLines(
      itemRows,
      addonPrice,
      serviceChargePercentage
    );

    if (roundMoney(total) <= 0) {
      throw AppError.conflict("ORDER_TOTAL_INVALID", "The selected orders have no payable total");
    }

    const [sequenceRows] = await conn.query(
      "SELECT sequence_no FROM invoice_sequences WHERE tenant_id = ? LIMIT 1 FOR UPDATE",
      [tenantId]
    );
    const invoiceId = (Number(sequenceRows[0]?.sequence_no) || 0) + 1;

    await conn.query(
      `INSERT INTO invoices
         (id, sub_total, tax_total, service_charge_total, total, created_at,
          payment_type_id, tenant_id, created_by, status, business_date)
       VALUES (?, ?, ?, ?, ?, NOW(), ?, ?, ?, 'open', CURDATE())`,
      [
        invoiceId,
        subtotal,
        taxTotal,
        serviceChargeTotal,
        total,
        /* `invoices.payment_type_id` is the legacy column; the synced payment
           sets it from the payment method's legacy mapping. Never write a
           client-supplied id here. */
        null,
        tenantId,
        /* Attribution is a username, exactly like the POS checkout writes. */
        username,
      ]
    );

    await conn.query(
      `INSERT INTO invoice_sequences (sequence_no, tenant_id) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE sequence_no = VALUES(sequence_no)`,
      [invoiceId, tenantId]
    );

    await conn.query(
      `UPDATE orders SET invoice_id = ? WHERE tenant_id = ? AND id IN (${idPlaceholders(ids)})`,
      [invoiceId, tenantId, ...ids]
    );

    /* A real payment row, not a `payment_status = 'paid'` flag. This also
       syncs the invoice and every order attached to it. */
    await require("./payment.service").createPaymentDB(tenantId, {
      conn,
      invoice_id: invoiceId,
      payment_method_id: tender.payment_method_id,
      amount_minor: Math.round(total * 100),
      status: "captured",
      username,
    });

    /* MON-03: only a fully settled order completes. */
    await conn.query(
      `UPDATE orders
          SET status = 'completed', completed_at = NOW()
        WHERE tenant_id = ? AND id IN (${idPlaceholders(ids)})
          AND payment_status = 'paid'`,
      [tenantId, ...ids]
    );

    return {
      invoiceId,
      subtotal: roundMoney(subtotal),
      taxTotal: roundMoney(taxTotal),
      serviceChargeTotal: roundMoney(serviceChargeTotal),
      total: roundMoney(total),
    };
  });
};

/* ==========================================================================
 * Extended order helpers (agent A3 — billing).
 *
 * The functions above are the legacy helpers and are left untouched.
 * ======================================================================== */

/**
 * Create an order row with a server generated number and business date.
 *
 * @param {number} tenantId
 * @param {object} data
 * @returns {Promise<{orderId:number, orderNumber:string, tokenNo:number}>}
 */
exports.createOrderRecordDB = async (tenantId, data = {}) => {
  const {
    delivery_type = null,
    customer_type = "WALKIN",
    customer_id = null,
    table_id = null,
    order_type = "dine_in",
    source = "pos",
    outlet_id = null,
    business_date = null,
    shift_id = null,
    cash_session_id = null,
    token_no = null,
    username = null,
    notes = null,
  } = data;

  /* closing-cycle enforcement (3.5, B11): the guest/QR path is blocked while
     the outlet is closing; only an explicit bypass goes through */
  if (!data.bypass_close) {
    await require("./closing_cycle.service").assertOrderingAllowedDB(tenantId, outlet_id, {});
  }

  return withTransaction(async (conn) => {
    let orderNumber = null;
    try {
      const generated = await numberPolicy.nextNumber(tenantId, "order", outlet_id);
      orderNumber = generated.number;
    } catch (error) {
      orderNumber = null;
    }

    const [ins] = await conn.query(
      `INSERT INTO orders
         (delivery_type, customer_type, customer_id, table_id, status, token_no, payment_status,
          tenant_id, created_by, outlet_id, order_type, source, notes, business_date, shift_id,
          cash_session_id)
       VALUES (?, ?, ?, ?, 'created', ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        delivery_type,
        customer_type,
        customer_id,
        table_id,
        token_no,
        tenantId,
        username,
        outlet_id,
        order_type,
        source,
        notes,
        business_date,
        shift_id,
        cash_session_id,
      ]
    );

    return { orderId: ins.insertId, orderNumber, tokenNo: token_no };
  });
};

/**
 * Insert the order items of an order inside an existing transaction.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {number} orderId
 * @param {Array} cartItems [{ item_id, variant_id, price, quantity, notes, addons_ids, tax_rate, tax_type }]
 */
exports.insertOrderItemsDB = async (conn, tenantId, orderId, cartItems = []) => {
  if (!cartItems.length) return [];
  const rows = cartItems.map((item) => [
    orderId,
    item.item_id ?? item.id,
    item.variant_id ?? null,
    item.price,
    item.quantity,
    item.notes ?? null,
    item.addons_ids && item.addons_ids.length ? JSON.stringify(item.addons_ids) : null,
    tenantId,
    item.line_discount_amount ?? 0,
    item.tax_amount ?? 0,
    item.tax_rate ?? 0,
    item.tax_type ?? null,
    item.is_complimentary ? 1 : 0,
    item.seat_number ?? null,
  ]);

  await conn.query(
    `INSERT INTO order_items
       (order_id, item_id, variant_id, price, quantity, notes, addons, tenant_id,
        line_discount_amount, tax_amount, tax_rate, tax_type, is_complimentary, seat_number)
     VALUES ?`,
    [rows]
  );

  return rows.length;
};

/**
 * Link a set of orders to an invoice.
 */
exports.attachInvoiceToOrdersDB = async (conn, tenantId, orderIds, invoiceId) => {
  if (!orderIds || !orderIds.length) return;
  const placeholders = orderIds.map(() => "?").join(",");
  await conn.query(
    `UPDATE orders SET invoice_id = ? WHERE id IN (${placeholders}) AND tenant_id = ?`,
    [invoiceId, ...orderIds, tenantId]
  );
};

/**
 * Mark the orders of an invoice as completed (the money was collected).
 */
exports.completeOrdersForInvoiceDB = async (conn, tenantId, invoiceId, paymentStatus = "paid") => {
  await conn.query(
    `UPDATE orders
        SET status = 'completed', payment_status = ?, completed_at = NOW()
      WHERE invoice_id = ? AND tenant_id = ?`,
    [paymentStatus, invoiceId, tenantId]
  );
};

void AppError;

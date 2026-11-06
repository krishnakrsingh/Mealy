const { getMySqlPromiseConnection } = require("../config/mysql.db")
const { query, queryOne, withTransaction, lockRows } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const { computeGst, generateIrn, isValidGstin } = require("./gst.service");
const numberPolicy = require("./number_policy.service");

exports.getInvoicesDB = async (type, from, to, tenantId) => {
  const conn = await getMySqlPromiseConnection();
    try {

        const {filter, params} = getFilterConditionForInvoices(type, from, to, tenantId)

        const sql = `
        SELECT
            o.invoice_id,
            o.id AS order_id,
            i.created_at,
            i.sub_total,
            i.tax_total,
            i.service_charge_total,
            i.total,
            o.table_id,
            st.table_title,
            st.\`floor\`,
            o.payment_status,
            o.token_no,
            o.delivery_type,
            o.customer_type,
            o.customer_id,
            c.\`name\`,
            c.email,
            i.payment_type_id
        FROM
            orders o
            INNER JOIN invoices i ON o.invoice_id = i.id AND i.tenant_id = o.tenant_id
            LEFT JOIN customers c ON o.customer_id = c.phone AND c.tenant_id = o.tenant_id
            LEFT JOIN store_tables st ON o.table_id = st.id
        WHERE ${filter}
        ORDER BY
            i.created_at DESC
        `;

        const [results] = await conn.query(sql, params);
        return results;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
      conn.release();
  }
};
const getFilterConditionForInvoices = (type, from, to, tenantId) => {
    const params = [];
    let filter = '';

    switch (type) {
        case 'custom': {
            params.push(from, to, tenantId);
            filter = `DATE(i.created_at) >= ? AND DATE(i.created_at) <= ? AND i.tenant_id = ?`;
            break;
        }
        case 'today': {
            params.push(tenantId);
            filter = `DATE(i.created_at) = CURDATE() AND i.tenant_id = ?`;
            break;
        }
        case 'this_month': {
          params.push(tenantId);
            filter = `YEAR(i.created_at) = YEAR(NOW()) AND MONTH(i.created_at) = MONTH(NOW()) AND i.tenant_id = ?`;
            break;
        }
        case 'last_month': {
          params.push(tenantId);
            filter = `DATE(i.created_at) >= DATE_SUB(CURDATE(), INTERVAL 1 MONTH) AND DATE(i.created_at) <= CURDATE() AND i.tenant_id = ?`;
            break;
        }
        case 'last_7days': {
          params.push(tenantId);
            filter = `DATE(i.created_at) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND DATE(i.created_at) <= CURDATE() AND i.tenant_id = ?`;
            break;
        }
        case 'yesterday': {
          params.push(tenantId);
            filter = `DATE(i.created_at) = DATE_SUB(CURDATE(), INTERVAL 1 DAY) AND i.tenant_id = ?`;
            break;
        }
        case 'tomorrow': {
          params.push(tenantId);
            filter = `DATE(i.created_at) = DATE_ADD(CURDATE(), INTERVAL 1 DAY) AND i.tenant_id = ?`;
            break;
        }
        default: {
          params.push(tenantId);
            filter = 'i.tenant_id = ?';
        }
    }

    return { params, filter };
}

exports.searchInvoicesDB = async (search, tenantId) => {
  const conn = await getMySqlPromiseConnection();
  try {

    const sql = `
    SELECT
      o.invoice_id,
      o.id AS order_id,
      i.created_at,
      i.sub_total,
      i.tax_total,
      i.service_charge_total,
      i.total,
      o.table_id,
      st.table_title,
      st.\`floor\`,
      o.payment_status,
      o.token_no,
      o.delivery_type,
      o.customer_type,
      o.customer_id,
      c.\`name\`,
      c.email,
      i.payment_type_id
    FROM
      orders o
      INNER JOIN invoices i ON o.invoice_id = i.id AND i.tenant_id = o.tenant_id
      LEFT JOIN customers c ON o.customer_id = c.phone AND c.tenant_id = o.tenant_id
      LEFT JOIN store_tables st ON o.table_id = st.id
    WHERE (o.invoice_id = ? OR o.id = ? OR o.customer_id LIKE ? OR c.\`name\` LIKE ?) AND i.tenant_id = ?
    ORDER BY
      i.created_at DESC
    LIMIT 20
    `;

    const [results] = await conn.query(sql, [search, search, search, `%${search}%`, tenantId]);
    return results;
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};


exports.getInvoiceOrdersDB = async (orderIds, tenantId) => {
  const conn = await getMySqlPromiseConnection();
    try {

      const ids = (Array.isArray(orderIds) ? orderIds : String(orderIds || "").split(","))
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0);

      if (ids.length === 0) {
        return { kitchenOrders: [], kitchenOrdersItems: [], addons: [] };
      }

      const orderPlaceholders = ids.map(() => "?").join(",");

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
        st.\`floor\`,
        o.status,
        o.payment_status,
        o.token_no
      FROM
        orders o
        LEFT JOIN customers c ON o.customer_id = c.phone AND c.tenant_id = o.tenant_id
        LEFT JOIN store_tables st ON o.table_id = st.id
      WHERE
        o.status NOT IN ('cancelled')
        AND o.tenant_id = ?
        AND o.id IN (${orderPlaceholders})
      `;

      const [kitchenOrders] = await conn.query(sql, [tenantId, ...ids]);

      let kitchenOrdersItems = [];
      let addons = [];

      if(kitchenOrders.length > 0) {
        const foundIds = kitchenOrders.map(o=>o.id);
        const itemPlaceholders = foundIds.map(() => "?").join(",");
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

        WHERE oi.order_id IN (${itemPlaceholders})
          AND oi.tenant_id = ?
          AND oi.status NOT IN ('cancelled')
        `
        const [kitchenOrdersItemsResult] = await conn.query(sql2, [...foundIds, tenantId]);
        kitchenOrdersItems = kitchenOrdersItemsResult;

        const addonIdSet = new Set();
        kitchenOrdersItems.forEach((o) => {
          let parsed = [];
          try { parsed = o.addons ? JSON.parse(o.addons) : []; } catch (e) { parsed = []; }
          (Array.isArray(parsed) ? parsed : []).forEach((id) => addonIdSet.add(Number(id)));
        });
        const addonIds = [...addonIdSet].filter((id) => Number.isInteger(id) && id > 0);
        if (addonIds.length > 0) {
          const addonPlaceholders = addonIds.map(() => "?").join(",");
          const [addonsResult] = await conn.query(
            `SELECT id, item_id, title, price FROM menu_item_addons WHERE tenant_id = ? AND id IN (${addonPlaceholders});`,
            [tenantId, ...addonIds]
          );
          addons = addonsResult;
        } else {
          addons = [];
        }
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

  exports.getInvoiceByIdDB = async (id, tenantId) => {
    const conn = await getMySqlPromiseConnection();
      try {

          const sql = `
          SELECT
              id,
              created_at,
              sub_total,
              tax_total,
              service_charge_total,
              total,
              payment_type_id
          FROM
              invoices i
          WHERE id = ? AND tenant_id = ?
          `;

          const [results] = await conn.query(sql, [id, tenantId]);
          return results[0];
      } catch (error) {
          console.error(error);
          throw error;
      } finally {
        conn.release();
    }
  };

/* ==========================================================================
 * Extended invoice operations (agent A3 — billing).
 *
 * The functions above are the legacy read helpers and are left untouched.
 * Everything below is additive and tenant scoped.
 * ======================================================================== */

/**
 * List the invoices of a tenant.
 *
 * Split parents are excluded (their children carry the money) and credit notes
 * are excluded unless explicitly requested.
 *
 * @param {number} tenantId
 * @param {object} filters { from, to, business_date, outlet_id, status,
 *                           include_credit_notes, limit, offset }
 */
exports.listInvoicesDB = async (tenantId, filters = {}) => {
  const where = ["i.tenant_id = ?"];
  const params = [tenantId];

  if (!filters.include_credit_notes) where.push("i.is_credit_note = 0");
  if (!filters.include_split_parents) where.push("i.split_group_id IS NULL");
  if (filters.status) {
    where.push("i.status = ?");
    params.push(filters.status);
  }
  if (filters.outlet_id !== undefined && filters.outlet_id !== null) {
    where.push("(i.outlet_id = ? OR i.outlet_id IS NULL)");
    params.push(filters.outlet_id);
  }
  if (filters.business_date) {
    where.push("i.business_date = ?");
    params.push(filters.business_date);
  }
  if (filters.from) {
    where.push("COALESCE(i.business_date, DATE(i.created_at)) >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("COALESCE(i.business_date, DATE(i.created_at)) <= ?");
    params.push(filters.to);
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT i.id, i.bill_number, i.created_at, i.business_date, i.sub_total, i.tax_total,
            i.service_charge_total, i.discount_total, i.tip_total, i.total, i.paid_amount,
            i.status, i.is_credit_note, i.split_group_id, i.parent_invoice_id, i.outlet_id,
            i.payment_type_id, i.customer_name, i.customer_gstin, i.gstin
       FROM invoices i
      WHERE ${where.join(" AND ")}
      ORDER BY i.id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  return rows.map((row) => ({
    ...row,
    total_minor: money.toMinor(row.total),
    paid_minor: money.toMinor(row.paid_amount),
    tax_minor: money.toMinor(row.tax_total),
    sub_total_minor: money.toMinor(row.sub_total),
    discount_minor: money.toMinor(row.discount_total),
    tip_minor: money.toMinor(row.tip_total),
  }));
};

/**
 * Full detail of an invoice: the invoice, its orders, its items, its payments,
 * its discounts and its tips.
 */
exports.getInvoiceDetailDB = async (tenantId, invoiceId) => {
  const invoice = await queryOne(
    `SELECT * FROM invoices WHERE id = ? AND tenant_id = ?`,
    [invoiceId, tenantId]
  );
  if (!invoice) throw AppError.notFound("INVOICE_NOT_FOUND", "Invoice not found");

  const orders = await query(
    `SELECT o.id, o.token_no, o.table_id, o.customer_id, o.delivery_type, o.order_type,
            o.status, o.payment_status, o.date
       FROM orders o
      WHERE o.invoice_id = ? AND o.tenant_id = ?
      ORDER BY o.id ASC`,
    [invoiceId, tenantId]
  );

  const items = await query(
    `SELECT oi.*, mi.title AS item_title, mi.hsn_code, mi.sac_code
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
       LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
      WHERE o.invoice_id = ? AND oi.tenant_id = ?
      ORDER BY oi.id ASC`,
    [invoiceId, tenantId]
  );

  const payments = await query(
    `SELECT p.*, pm.title AS payment_method_title
       FROM payments p
       LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id
      WHERE p.invoice_id = ? AND p.tenant_id = ?
      ORDER BY p.id ASC`,
    [invoiceId, tenantId]
  );

  const discounts = await query(
    `SELECT od.*, d.name AS discount_name, c.code AS coupon_code, dr.reason AS reason_text
       FROM order_discounts od
       LEFT JOIN discounts d ON d.id = od.discount_id AND d.tenant_id = od.tenant_id
       LEFT JOIN coupons c ON c.id = od.coupon_id AND c.tenant_id = od.tenant_id
       LEFT JOIN discount_reasons dr ON dr.id = od.reason_id AND dr.tenant_id = od.tenant_id
      WHERE od.invoice_id = ? AND od.tenant_id = ?
      ORDER BY od.id ASC`,
    [invoiceId, tenantId]
  );

  const tips = await query(
    `SELECT * FROM invoice_tips WHERE invoice_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [invoiceId, tenantId]
  );

  const paidMinor = payments
    .filter((p) => ["captured", "settled", "authorized"].includes(p.status))
    .reduce((acc, p) => acc + money.toMinor(p.amount), 0);
  const settledMinor = payments
    .filter((p) => p.status === "settled")
    .reduce((acc, p) => acc + money.toMinor(p.amount), 0);

  return {
    ...invoice,
    total_minor: money.toMinor(invoice.total),
    paid_minor: paidMinor,
    settled_minor: settledMinor,
    outstanding_minor: money.toMinor(invoice.total) - paidMinor,
    sub_total_minor: money.toMinor(invoice.sub_total),
    tax_minor: money.toMinor(invoice.tax_total),
    discount_minor: money.toMinor(invoice.discount_total),
    tip_minor: money.toMinor(invoice.tip_total),
    orders,
    items,
    payments,
    discounts,
    tips,
  };
};

/**
 * Create an invoice with full billing metadata.
 *
 * The invoice number comes from the numbering policy (or the GST bill series)
 * so the number is generated on the server, never by the browser.
 *
 * @param {number} tenantId
 * @param {object} data
 * @returns {Promise<object>} the created invoice
 */
exports.createInvoiceRecordDB = async (tenantId, data = {}) => {
  const {
    conn: existingConn = null,
    sub_total_minor = 0,
    tax_minor = 0,
    service_charge_minor = 0,
    discount_minor = 0,
    tip_minor = 0,
    rounding_minor = 0,
    packing_charge_minor = 0,
    total_minor = null,
    payment_type_id = null,
    outlet_id = null,
    business_date = null,
    username = null,
    notes = null,
    bill_number = null,
    is_credit_note = false,
    parent_invoice_id = null,
    customer_name = null,
    customer_gstin = null,
    gstin = null,
    split_group_id = null,
    created_at = null,
  } = data;

  const computedTotal =
    total_minor === null
      ? sub_total_minor + tax_minor + service_charge_minor + tip_minor + rounding_minor + packing_charge_minor - discount_minor
      : Math.round(Number(total_minor));
  void packing_charge_minor; /* persisted below when the column exists (032) */

  const run = (fn) => (existingConn ? fn(existingConn) : withTransaction(fn));

  return run(async (conn) => {
    const invoiceId = await exports.allocateInvoiceId(conn, tenantId);

    let number = bill_number;
    if (!number) {
      try {
        const generated = await numberPolicy.nextNumber(tenantId, "invoice", outlet_id);
        number = generated.number;
      } catch (error) {
        number = `INV-${invoiceId}`;
      }
    }

    await conn.query(
      `INSERT INTO invoices
         (id, sub_total, tax_total, service_charge_total, total, tenant_id, payment_type_id,
          created_by, outlet_id, discount_total, tip_total, rounding_amount, business_date,
          status, paid_amount, split_group_id, parent_invoice_id, notes, bill_number,
          is_credit_note, created_at, customer_name, customer_gstin, gstin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invoiceId,
        sub_total_minor / 100,
        tax_minor / 100,
        service_charge_minor / 100,
        computedTotal / 100,
        tenantId,
        payment_type_id,
        username,
        outlet_id,
        discount_minor / 100,
        tip_minor / 100,
        rounding_minor / 100,
        business_date,
        split_group_id,
        parent_invoice_id,
        notes,
        number,
        is_credit_note ? 1 : 0,
        created_at || new Date(),
        customer_name,
        customer_gstin,
        gstin,
      ]
    );

    /* packing charge as its own line (1.22, B11) — column added by migration 032 */
    if (packing_charge_minor > 0) {
      try {
        await conn.query(`UPDATE invoices SET packing_charge = ? WHERE id = ? AND tenant_id = ?`, [
          packing_charge_minor / 100,
          invoiceId,
          tenantId,
        ]);
      } catch (error) {
        /* pre-migration DB: the total still carries the charge */
      }
    }

    /* FEA-07: B2B invoices (customer_gstin present & valid) get a deterministic
       IRN — best-effort persist, never fatal when the irn column is unmigrated. */
    let irn = null;
    if (isValidGstin(customer_gstin)) {
      irn = generateIrn({
        invoice_number: number,
        invoice_date: business_date || created_at || new Date(),
        supplier_gstin: gstin || "",
        recipient_gstin: customer_gstin,
        invoice_value_minor: computedTotal,
      });
      try {
        await conn.query(`UPDATE invoices SET irn = ? WHERE id = ? AND tenant_id = ?`, [
          irn,
          invoiceId,
          tenantId,
        ]);
      } catch (error) {
        if (!/unknown column|ER_BAD_FIELD_ERROR/i.test(error?.message || "") && error?.code !== "ER_BAD_FIELD_ERROR") {
          /* surface real DB errors; swallow only the missing-column case */
          if (!/irn/i.test(error?.message || "")) throw error;
        }
      }
    }

    const [rows] = await conn.query(`SELECT * FROM invoices WHERE id = ? AND tenant_id = ?`, [
      invoiceId,
      tenantId,
    ]);
    return { ...rows[0], irn };
  });
};

/**
 * Allocate the next invoice id (the `invoices` table has no auto increment).
 */
exports.allocateInvoiceId = async (conn, tenantId) => {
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
};

/**
 * Compute the tax of a set of invoice lines with the GST module and return the
 * totals in minor units.
 */
exports.computeInvoiceGst = (lines, options = {}) => computeGst(lines, options);

/**
 * Receipt / bill print payload builder (minor units).
 * Extracted from ../print_job.service.js.
 */

const { AppError } = require("../../utils/errors");
const money = require("../../utils/money");
const { parseAddonList } = require("./pure");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../../db/pool");
  return poolModule;
}

/**
 * Build the print payload of an order (receipt / bill / invoice source data).
 *
 * Money is returned in minor units (paise).
 *
 * @param {number} tenantId
 * @param {number} orderId
 */
async function buildOrderPayload(tenantId, orderId) {
  const { query, queryOne } = db();

  const order = await queryOne(
    `SELECT o.id, o.date, o.token_no, o.delivery_type, o.customer_type, o.customer_id, o.table_id,
            o.status, o.payment_status, o.invoice_id, o.created_by,
            c.name AS customer_name, st.table_title
       FROM orders o
       LEFT JOIN customers c ON c.tenant_id = o.tenant_id AND c.phone = o.customer_id
       LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
      WHERE o.id = ? AND o.tenant_id = ?`,
    [orderId, tenantId]
  );
  if (!order) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");

  const itemRows = await query(
    `SELECT oi.id, oi.item_id, oi.variant_id, oi.quantity, oi.price, oi.notes, oi.addons, oi.status,
            mi.title, mi.tax_id, miv.title AS variant_title
       FROM order_items oi
       LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
       LEFT JOIN menu_item_variants miv ON miv.id = oi.variant_id AND miv.tenant_id = oi.tenant_id
      WHERE oi.order_id = ? AND oi.tenant_id = ?
      ORDER BY oi.id ASC`,
    [orderId, tenantId]
  );

  const addonIds = new Set();
  for (const row of itemRows) {
    for (const id of parseAddonList(row.addons)) {
      const numeric = Number(id);
      if (Number.isInteger(numeric) && numeric > 0) addonIds.add(numeric);
    }
  }
  const addonMap = new Map();
  if (addonIds.size) {
    const placeholders = [...addonIds].map(() => "?").join(",");
    const addonRows = await query(
      `SELECT id, title, price FROM menu_item_addons WHERE tenant_id = ? AND id IN (${placeholders})`,
      [tenantId, ...addonIds]
    );
    for (const row of addonRows) addonMap.set(Number(row.id), row);
  }

  const taxIds = [...new Set(itemRows.map((row) => Number(row.tax_id)).filter(Boolean))];
  const taxMap = new Map();
  if (taxIds.length) {
    const placeholders = taxIds.map(() => "?").join(",");
    const taxRows = await query(
      `SELECT id, title, rate, type FROM taxes WHERE tenant_id = ? AND id IN (${placeholders})`,
      [tenantId, ...taxIds]
    );
    for (const row of taxRows) taxMap.set(Number(row.id), row);
  }

  let subtotalMinor = 0;
  const taxTotals = new Map();
  const items = itemRows.map((row) => {
    const quantity = Number(row.quantity) || 1;
    const priceMinor = money.toMinor(row.price);
    const addons = parseAddonList(row.addons).map((id) => {
      const addon = addonMap.get(Number(id));
      return {
        title: addon ? addon.title : `Addon ${id}`,
        price_minor: addon ? money.toMinor(addon.price) : 0,
      };
    });
    const addonTotal = addons.reduce((sum, addon) => sum + addon.price_minor, 0);
    const lineTotal = (priceMinor + addonTotal) * quantity;
    subtotalMinor += lineTotal;

    const tax = taxMap.get(Number(row.tax_id));
    if (tax && tax.type === "exclusive") {
      const amount = money.percentOf(lineTotal, Number(tax.rate) || 0);
      taxTotals.set(Number(tax.id), {
        name: `${tax.title || "Tax"}${tax.rate ? ` ${tax.rate}%` : ""}`,
        amount_minor: (taxTotals.get(Number(tax.id))?.amount_minor || 0) + amount,
      });
    }

    return {
      title: row.title || "Item",
      variant: row.variant_title || null,
      quantity,
      price_minor: priceMinor,
      addons,
      notes: row.notes || null,
    };
  });

  let taxTotalMinor = [...taxTotals.values()].reduce((sum, line) => sum + line.amount_minor, 0);
  let subtotal = subtotalMinor;
  let totalMinor = subtotalMinor + taxTotalMinor;
  let serviceChargeMinor = 0;

  if (order.invoice_id) {
    const invoice = await queryOne(
      `SELECT sub_total, tax_total, total, service_charge_total
         FROM invoices WHERE id = ? AND tenant_id = ?`,
      [order.invoice_id, tenantId]
    );
    if (invoice) {
      subtotal = money.toMinor(invoice.sub_total);
      taxTotalMinor = money.toMinor(invoice.tax_total);
      serviceChargeMinor = money.toMinor(invoice.service_charge_total);
      totalMinor = money.toMinor(invoice.total);
    }
  }

  if (!serviceChargeMinor) {
    const store = await queryOne(
      `SELECT service_charge FROM store_details WHERE tenant_id = ?`,
      [tenantId]
    );
    if (store && store.service_charge) {
      serviceChargeMinor = money.toMinor(store.service_charge);
      totalMinor += serviceChargeMinor;
    }
  }

  const store = await queryOne(
    `SELECT store_name, address, phone, currency FROM store_details WHERE tenant_id = ?`,
    [tenantId]
  );

  return {
    store: {
      name: store ? store.store_name : null,
      address: store ? store.address : null,
      phone: store ? store.phone : null,
      gstin: null,
    },
    order: {
      id: order.id,
      token_no: order.token_no,
      date: order.date,
      customer_name: order.customer_name,
      customer_type: order.customer_type,
      table_title: order.table_title,
      delivery_type: order.delivery_type,
      created_by: order.created_by,
      payment_status: order.payment_status,
    },
    items,
    taxes: [...taxTotals.values()],
    subtotal_minor: subtotal,
    tax_total_minor: taxTotalMinor,
    service_charge_minor: serviceChargeMinor,
    total_minor: totalMinor,
    currency: (store && store.currency) || "INR",
    qr: null,
  };
}


module.exports = { buildOrderPayload };

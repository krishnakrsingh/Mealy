/**
 * Delivery: zones, delivery orders, tracking events.
 *
 * The geometry helpers live in `geo.service.js` (a pure module) so the
 * point-in-zone logic can be unit tested without MySQL.
 */

const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const audit = require("./audit.service");
const events = require("./events.service");
const geo = require("./geo.service");
const inventoryService = require("./inventory.service");

/** The delivery statuses. */
const DELIVERY_STATUSES = [
  "pending",
  "accepted",
  "rider_assigned",
  "on_the_way",
  "delivered",
  "failed",
  "cancelled",
];

/** The allowed status transitions. */
const DELIVERY_TRANSITIONS = {
  pending: ["accepted", "cancelled", "failed"],
  accepted: ["rider_assigned", "failed", "cancelled"],
  rider_assigned: ["on_the_way", "failed", "cancelled"],
  on_the_way: ["delivered", "failed"],
  delivered: [],
  failed: [],
  cancelled: [],
};

/** The zone geometries. */
const ZONE_TYPES = ["polygon", "rectangle", "circle"];

/**
 * May a delivery move from one status to another?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionDelivery(from, to) {
  if (!DELIVERY_STATUSES.includes(to)) return false;
  if (!from) return true;
  if (from === to) return true;
  const allowed = DELIVERY_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Read a money amount from a payload.
 *
 * `*_minor` values are already in minor units, the others are in major units.
 *
 * @param {object} payload
 * @returns {number} minor units
 */
function readAmountMinor(payload = {}) {
  if (payload.amount_minor !== undefined && payload.amount_minor !== null) {
    return Math.max(0, Math.round(Number(payload.amount_minor) || 0));
  }
  if (payload.order_amount_minor !== undefined && payload.order_amount_minor !== null) {
    return Math.max(0, Math.round(Number(payload.order_amount_minor) || 0));
  }
  const major = payload.amount ?? payload.order_amount ?? 0;
  return money.toMinor(major);
}

/**
 * The delivery fee of a zone.
 *
 * The fee is the zone fee, waived above the free-delivery threshold of the
 * zone (when it has one).
 *
 * @param {object} zone
 * @param {number} orderAmountMinor
 * @returns {{feeMinor:number, waived:boolean, freeAboveMinor:number}}
 */
function computeDeliveryFee(zone, orderAmountMinor) {
  const amount = Math.max(0, Number(orderAmountMinor || 0));
  if (!zone) return { feeMinor: 0, waived: false, freeAboveMinor: 0 };

  const fee = money.toMinor(zone.delivery_fee || 0);
  const freeAbove = money.toMinor(
    zone.free_delivery_above !== undefined && zone.free_delivery_above !== null
      ? zone.free_delivery_above
      : 0
  );

  if (freeAbove > 0 && amount >= freeAbove) {
    return { feeMinor: 0, waived: true, freeAboveMinor: freeAbove };
  }

  return { feeMinor: fee, waived: false, freeAboveMinor: freeAbove };
}

/**
 * A guest facing token.
 * @returns {string}
 */
function generatePublicToken() {
  return `dlv_${crypto.randomBytes(16).toString("hex")}`;
}

/* -------------------------------------------------------------------------- */
/* Zones                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * List the delivery zones of a tenant.
 * @param {number} tenantId
 * @param {{includeInactive?:boolean, outlet_id?:number}} [filters]
 */
async function listZones(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (!filters.includeInactive) where.push("is_active = 1");
  if (filters.outlet_id) {
    where.push("outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }

  const rows = await query(
    `SELECT id, outlet_id, name, zone_type, shape_data, center_lat, center_lng,
            radius_meters, delivery_fee, min_order_amount, estimated_minutes, is_active
       FROM delivery_zones
      WHERE ${where.join(" AND ")}
      ORDER BY name ASC`,
    params
  );

  return rows.map(decorateZone);
}

/**
 * Normalise a zone row.
 * @param {object} row
 */
function decorateZone(row) {
  if (!row) return row;
  const shapeData = typeof row.shape_data === "string" ? safeJson(row.shape_data) : row.shape_data;
  return {
    ...row,
    id: Number(row.id),
    outlet_id: row.outlet_id === null ? null : Number(row.outlet_id),
    center_lat: row.center_lat === null ? null : Number(row.center_lat),
    center_lng: row.center_lng === null ? null : Number(row.center_lng),
    radius_meters: row.radius_meters === null ? null : Number(row.radius_meters),
    delivery_fee_minor: money.toMinor(row.delivery_fee || 0),
    delivery_fee: money.format(money.toMinor(row.delivery_fee || 0)),
    min_order_amount_minor: money.toMinor(row.min_order_amount || 0),
    min_order_amount: money.format(money.toMinor(row.min_order_amount || 0)),
    estimated_minutes:
      row.estimated_minutes === null ? null : Number(row.estimated_minutes),
    is_active: Number(row.is_active ?? 1),
    shape_data: shapeData ?? null,
  };
}

/**
 * Parse a JSON column without throwing.
 * @param {string} raw
 */
function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch (error) {
    return null;
  }
}

/**
 * @param {number} tenantId
 * @param {number} zoneId
 */
async function getZone(tenantId, zoneId) {
  const row = await queryOne(
    `SELECT id, outlet_id, name, zone_type, shape_data, center_lat, center_lng,
            radius_meters, delivery_fee, min_order_amount, estimated_minutes, is_active
       FROM delivery_zones
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [zoneId, tenantId]
  );
  if (!row) throw AppError.notFound("DELIVERY_ZONE_NOT_FOUND", "Delivery zone not found");
  return decorateZone(row);
}

/**
 * Create a delivery zone.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createZone(tenantId, payload = {}) {
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("ZONE_NAME_REQUIRED", "A zone name is required");

  const zoneType = String(payload.zone_type || "circle").toLowerCase();
  if (!ZONE_TYPES.includes(zoneType)) {
    throw AppError.badRequest("INVALID_ZONE_TYPE", "Unknown zone type");
  }

  const result = await query(
    `INSERT INTO delivery_zones
       (tenant_id, outlet_id, name, zone_type, shape_data, center_lat, center_lng,
        radius_meters, delivery_fee, min_order_amount, estimated_minutes, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      payload.outlet_id ?? null,
      name,
      zoneType,
      payload.shape_data ? JSON.stringify(payload.shape_data) : null,
      payload.center_lat ?? null,
      payload.center_lng ?? null,
      payload.radius_meters ?? null,
      money.toMajor(money.toMinor(payload.delivery_fee || 0)),
      money.toMajor(money.toMinor(payload.min_order_amount || 0)),
      payload.estimated_minutes ?? null,
      payload.is_active === false ? 0 : 1,
    ]
  );

  events.emit("delivery.zone_created", {
    tenant_id: tenantId,
    zone_id: Number(result.insertId),
  });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "delivery_zone",
      entity_id: Number(result.insertId),
      summary: `Delivery zone ${name} created`,
    },
    { tenant_id: tenantId }
  );

  return getZone(tenantId, result.insertId);
}

/**
 * Update a delivery zone.
 * @param {number} tenantId
 * @param {number} zoneId
 * @param {object} payload
 */
async function updateZone(tenantId, zoneId, payload = {}) {
  await getZone(tenantId, zoneId);

  const sets = [];
  const params = [];

  const push = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (payload.name !== undefined) push("name", String(payload.name).trim());
  if (payload.zone_type !== undefined) {
    const zoneType = String(payload.zone_type).toLowerCase();
    if (!ZONE_TYPES.includes(zoneType)) {
      throw AppError.badRequest("INVALID_ZONE_TYPE", "Unknown zone type");
    }
    push("zone_type", zoneType);
  }
  if (payload.shape_data !== undefined) {
    push("shape_data", payload.shape_data ? JSON.stringify(payload.shape_data) : null);
  }
  if (payload.center_lat !== undefined) push("center_lat", payload.center_lat);
  if (payload.center_lng !== undefined) push("center_lng", payload.center_lng);
  if (payload.radius_meters !== undefined) push("radius_meters", payload.radius_meters);
  if (payload.delivery_fee !== undefined) {
    push("delivery_fee", money.toMajor(money.toMinor(payload.delivery_fee)));
  }
  if (payload.min_order_amount !== undefined) {
    push("min_order_amount", money.toMajor(money.toMinor(payload.min_order_amount)));
  }
  if (payload.estimated_minutes !== undefined) {
    push("estimated_minutes", payload.estimated_minutes);
  }
  if (payload.outlet_id !== undefined) push("outlet_id", payload.outlet_id);
  if (payload.is_active !== undefined) push("is_active", payload.is_active ? 1 : 0);

  if (sets.length) {
    await query(
      `UPDATE delivery_zones SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, zoneId, tenantId]
    );
  }

  events.emit("delivery.zone_updated", {
    tenant_id: tenantId,
    zone_id: Number(zoneId),
  });
  return getZone(tenantId, zoneId);
}

/**
 * Delete a delivery zone.
 * @param {number} tenantId
 * @param {number} zoneId
 */
async function deleteZone(tenantId, zoneId) {
  await getZone(tenantId, zoneId);
  await query("DELETE FROM delivery_zones WHERE id = ? AND tenant_id = ?", [zoneId, tenantId]);
  events.emit("delivery.zone_deleted", { tenant_id: tenantId, zone_id: Number(zoneId) });
  return { id: Number(zoneId), deleted: true };
}

/**
 * The zone that contains a point.
 * @param {number} tenantId
 * @param {number} latitude
 * @param {number} longitude
 */
async function findZoneForPoint(tenantId, latitude, longitude) {
  const zones = await listZones(tenantId, {});
  const zone = geo.findZoneForPoint(zones, { lat: latitude, lng: longitude });
  return zone ? decorateZone(zone) : null;
}

/**
 * Check a point against the zones of a tenant.
 * @param {number} tenantId
 * @param {{latitude:number, longitude:number, order_amount?:number}} payload
 */
async function checkDeliveryAvailability(tenantId, payload = {}) {
  const zone = await findZoneForPoint(
    tenantId,
    Number(payload.latitude),
    Number(payload.longitude)
  );

  if (!zone) {
    return {
      deliverable: false,
      reason: "OUTSIDE_ZONE",
      zone: null,
      fee_minor: 0,
    };
  }

  const amountMinor = readAmountMinor(payload);
  const minimum = money.toMinor(zone.min_order_amount || 0);

  if (minimum > 0 && amountMinor < minimum) {
    return {
      deliverable: false,
      reason: "BELOW_MINIMUM_ORDER",
      zone,
      min_order_amount_minor: minimum,
      fee_minor: 0,
    };
  }

  const fee = computeDeliveryFee(zone, amountMinor);
  return {
    deliverable: true,
    reason: null,
    zone,
    fee_minor: fee.feeMinor,
    fee: money.format(fee.feeMinor),
    waived: fee.waived,
    eta_minutes: zone.estimated_minutes,
  };
}

/* -------------------------------------------------------------------------- */
/* POS order helper (shared with the aggregator ingestion)                      */
/* -------------------------------------------------------------------------- */

/**
 * Deduct the inventory consumed by a set of cart items.
 *
 * The caller MUST already be inside a transaction.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {Array<object>} items
 * @param {object} [options] { allowNegative, username }
 */
async function deductInventoryForItems(conn, tenantId, items = [], options = {}) {
  const { allowNegative = false, username = null } = options;
  const itemIds = Array.from(
    new Set(items.map((item) => Number(item.item_id ?? item.id)).filter(Boolean))
  );
  if (!itemIds.length) return [];

  const [recipes] = await conn.query(
    `SELECT mir.menu_item_id, mir.variant_id, mir.addon_id, mir.inventory_item_id,
            mir.quantity, ii.title, ii.unit
       FROM menu_item_recipes mir
       JOIN inventory_items ii ON ii.id = mir.inventory_item_id AND ii.tenant_id = mir.tenant_id
      WHERE mir.tenant_id = ? AND mir.menu_item_id IN (${itemIds.map(() => "?").join(",")})`,
    [tenantId, ...itemIds]
  );

  const usage = new Map();
  for (const item of items) {
    const itemId = Number(item.item_id ?? item.id);
    const quantity = Number(item.quantity || 1);
    for (const recipe of recipes) {
      if (Number(recipe.menu_item_id) !== itemId) continue;
      if (recipe.variant_id && Number(recipe.variant_id) !== Number(item.variant_id || 0)) {
        continue;
      }
      const addonIds = (item.addons_ids || []).map(Number);
      if (recipe.addon_id && !addonIds.includes(Number(recipe.addon_id))) continue;

      const key = Number(recipe.inventory_item_id);
      const entry = usage.get(key) || {
        title: recipe.title,
        unit: recipe.unit,
        quantity: 0,
      };
      entry.quantity += Number(recipe.quantity || 0) * quantity;
      usage.set(key, entry);
    }
  }

  const movements = [];
  for (const [inventoryItemId, entry] of usage.entries()) {
    /* One stock policy (MON-04): go through the shared primitive, never a
       second UPDATE against `inventory_items`. */
    const result = await inventoryService.applyStockDelta(conn, {
      tenantId,
      itemId: Number(inventoryItemId),
      delta: -Number(entry.quantity),
      type: "OUT",
      allowNegative: allowNegative === true,
      log: {
        note: `Auto deduction for ${entry.title}`,
        createdBy: username,
        referenceType: "delivery",
      },
    });

    movements.push({
      inventory_item_id: Number(inventoryItemId),
      quantity: entry.quantity,
      previous_quantity: result.previousQuantity,
      new_quantity: result.newQuantity,
    });
  }

  return movements;
}

/**
 * Create a POS order (with its items, the inventory deduction and the KOT).
 *
 * @param {number} tenantId
 * @param {object} payload
 * @param {Array<object>} payload.items
 * @param {string} [payload.source="delivery"]
 * @param {number} [payload.deliveryFeeMinor=0]
 * @param {boolean} [payload.fireKitchen=true]
 * @returns {Promise<{orderId:number, orderNumber:string|null}>}
 */
async function createPosOrder(tenantId, payload = {}) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (!items.length) {
    throw AppError.badRequest("ORDER_HAS_NO_ITEMS", "An order needs at least one item");
  }

  const feeMinor = Math.max(0, Number(payload.deliveryFeeMinor || 0));

  /* MON-04: the tenant's POS profile decides whether an order may oversell. */
  const allowNegative = await require("./pos_profile.service").getAllowNegativeStockDB(
    tenantId,
    payload.outlet_id ?? null
  );

  const created = await withTransaction(async (conn) => {
    let orderNumber = null;
    try {
      const numberPolicy = require("./number_policy.service");
      const generated = await numberPolicy.nextNumber(tenantId, "order", payload.outlet_id ?? null);
      orderNumber = generated.number;
    } catch (error) {
      orderNumber = null;
    }

    const [orderResult] = await conn.query(
      `INSERT INTO orders
         (delivery_type, customer_type, customer_id, table_id, status, payment_status,
          tenant_id, created_by, outlet_id, order_type, source, notes)
       VALUES (?, ?, ?, ?, 'created', 'pending', ?, ?, ?, 'delivery', ?, ?)`,
      [
        payload.delivery_type ?? "delivery",
        payload.customer_type || (payload.customer_phone ? "CUSTOMER" : "WALKIN"),
        payload.customer_phone ?? null,
        payload.table_id ?? null,
        tenantId,
        payload.actor ?? null,
        payload.outlet_id ?? null,
        payload.notes ?? null,
      ]
    );
    const orderId = Number(orderResult.insertId);

    const rows = items.map((item) => [
      orderId,
      Number(item.item_id ?? item.id),
      item.variant_id ?? null,
      item.price ?? 0,
      Number(item.quantity || 1),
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

    // The delivery fee is added to the bill as its own line when the tenant
    // configured a "delivery fee" dish.
    if (feeMinor > 0) {
      const [feeItems] = await conn.query(
        `SELECT id, price FROM menu_items
          WHERE tenant_id = ? AND is_enabled = 1 AND LOWER(title) LIKE '%delivery%'
          ORDER BY id ASC LIMIT 1`,
        [tenantId]
      );
      if (feeItems.length) {
        await conn.query(
          `INSERT INTO order_items
             (order_id, item_id, variant_id, price, quantity, notes, addons, tenant_id,
              line_discount_amount, tax_amount, tax_rate, tax_type, is_complimentary, seat_number)
           VALUES (?, ?, NULL, ?, 1, 'Delivery fee', NULL, ?, 0, 0, 0, NULL, 0, NULL)`,
          [
            orderId,
            Number(feeItems[0].id),
            money.toMajor(feeMinor),
            tenantId,
          ]
        );
      }
    }

    await deductInventoryForItems(conn, tenantId, items, {
      allowNegative,
      username: payload.actor ?? null,
    });

    return { orderId, orderNumber };
  });

  if (payload.fireKitchen !== false) {
    try {
      const kot = require("./kot.service");
      await kot.fireOrderToKitchen(tenantId, created.orderId, {
        createdBy: payload.actor ?? null,
        notes: payload.notes ?? null,
      });
    } catch (error) {
      console.error("[delivery] could not fire the order to the kitchen:", error.message);
    }
  }

  events.emit("order.created", {
    tenant_id: tenantId,
    order_id: created.orderId,
    source: payload.source || "delivery",
  });

  return created;
}

/* -------------------------------------------------------------------------- */
/* Delivery orders                                                              */
/* -------------------------------------------------------------------------- */

const DELIVERY_COLUMNS = `
  id, tenant_id, outlet_id, order_id, invoice_id, channel, aggregator, external_order_id,
  customer_name, customer_phone, address_line1, address_line2, city, pincode, latitude,
  longitude, delivery_fee, status, courier_id, eta_minutes, delivered_at, notes,
  created_by, public_token, delivery_zone_id, is_operator_supply, operator_gstin,
  tax_payable_by, failure_reason, created_at, updated_at
`;

/**
 * Normalise a delivery order row.
 * @param {object} row
 */
function decorateOrder(row) {
  if (!row) return row;
  const feeMinor = money.toMinor(row.delivery_fee || 0);
  return {
    ...row,
    id: Number(row.id),
    order_id: row.order_id === null ? null : Number(row.order_id),
    invoice_id: row.invoice_id === null ? null : Number(row.invoice_id),
    courier_id: row.courier_id === null ? null : Number(row.courier_id),
    delivery_zone_id:
      row.delivery_zone_id === null ? null : Number(row.delivery_zone_id),
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    delivery_fee_minor: feeMinor,
    delivery_fee: money.format(feeMinor),
    eta_minutes: row.eta_minutes === null ? null : Number(row.eta_minutes),
    is_operator_supply: Number(row.is_operator_supply ?? 0),
    tax_payable_by: row.tax_payable_by || "restaurant",
    status: String(row.status || "pending").toLowerCase(),
  };
}

/**
 * @param {number} tenantId
 * @param {number} deliveryOrderId
 */
async function getDeliveryOrder(tenantId, deliveryOrderId) {
  const row = await queryOne(
    `SELECT ${DELIVERY_COLUMNS} FROM delivery_orders WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [deliveryOrderId, tenantId]
  );
  if (!row) throw AppError.notFound("DELIVERY_ORDER_NOT_FOUND", "Delivery order not found");
  return decorateOrder(row);
}

/**
 * Look a delivery order up by its guest token.
 * @param {number} tenantId
 * @param {string} token
 */
async function getDeliveryOrderByToken(tenantId, token) {
  const row = await queryOne(
    `SELECT ${DELIVERY_COLUMNS} FROM delivery_orders WHERE public_token = ? AND tenant_id = ? LIMIT 1`,
    [String(token || ""), tenantId]
  );
  if (!row) throw AppError.notFound("DELIVERY_ORDER_NOT_FOUND", "Delivery order not found");
  return decorateOrder(row);
}

/**
 * List the delivery orders of a tenant.
 * @param {number} tenantId
 * @param {{status?:string, channel?:string, courier_id?:number, from?:string, to?:string, page?:number, perPage?:number}} [filters]
 */
async function listDeliveryOrders(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("status = ?");
    params.push(String(filters.status).toLowerCase());
  }
  if (filters.channel) {
    where.push("channel = ?");
    params.push(String(filters.channel).toLowerCase());
  }
  if (filters.courier_id) {
    where.push("courier_id = ?");
    params.push(Number(filters.courier_id));
  }
  if (filters.from) {
    where.push("created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("created_at <= ?");
    params.push(filters.to);
  }

  const page = Math.max(1, Number(filters.page || 1));
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage || 50)));
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT ${DELIVERY_COLUMNS} FROM delivery_orders
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const total = await queryOne(
    `SELECT COUNT(*) AS total FROM delivery_orders WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    orders: rows.map(decorateOrder),
    pagination: {
      page,
      perPage,
      total: Number(total?.total || 0),
      totalPages: Math.ceil(Number(total?.total || 0) / perPage),
    },
  };
}

/**
 * Create a delivery order.
 *
 * @param {number} tenantId
 * @param {object} payload
 * @returns {Promise<object>}
 */
async function createDeliveryOrder(tenantId, payload = {}) {
  const customerName = String(payload.customer_name || "").trim();
  const customerPhone = String(payload.customer_phone || "").trim();
  if (!customerName) {
    throw AppError.badRequest("CUSTOMER_NAME_REQUIRED", "A customer name is required");
  }
  if (!customerPhone) {
    throw AppError.badRequest("CUSTOMER_PHONE_REQUIRED", "A customer phone number is required");
  }

  let zone = null;
  if (payload.delivery_zone_id) {
    zone = await getZone(tenantId, Number(payload.delivery_zone_id));
  } else if (payload.latitude !== undefined && payload.longitude !== undefined) {
    zone = await findZoneForPoint(
      tenantId,
      Number(payload.latitude),
      Number(payload.longitude)
    );
  }

  const orderAmountMinor = readAmountMinor(payload);

  if (zone) {
    const minimum = money.toMinor(zone.min_order_amount || 0);
    if (minimum > 0 && orderAmountMinor < minimum) {
      throw AppError.badRequest(
        "BELOW_MINIMUM_ORDER",
        `This zone needs a minimum order of ${money.format(minimum)}`,
        { min_order_amount_minor: minimum }
      );
    }
  }

  const fee = computeDeliveryFee(zone, orderAmountMinor);

  let orderId = payload.order_id ? Number(payload.order_id) : null;
  if (!orderId && Array.isArray(payload.items) && payload.items.length) {
    const pos = await createPosOrder(tenantId, {
      items: payload.items,
      customer_phone: customerPhone,
      outlet_id: payload.outlet_id ?? null,
      deliveryFeeMinor: fee.feeMinor,
      source: payload.channel || "delivery",
      actor: payload.actor ?? null,
      notes: payload.notes ?? null,
    });
    orderId = pos.orderId;
  }

  const publicToken = generatePublicToken();
  const channel = payload.channel || "first_party";

  const result = await query(
    `INSERT INTO delivery_orders
       (tenant_id, outlet_id, order_id, invoice_id, channel, aggregator, external_order_id,
        customer_name, customer_phone, address_line1, address_line2, city, pincode,
        latitude, longitude, delivery_fee, status, courier_id, eta_minutes, notes, created_by,
        public_token, delivery_zone_id, is_operator_supply, operator_gstin, tax_payable_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      payload.outlet_id ?? null,
      orderId,
      payload.invoice_id ?? null,
      channel,
      payload.aggregator ?? null,
      payload.external_order_id ?? null,
      customerName,
      customerPhone,
      payload.address_line1 ?? null,
      payload.address_line2 ?? null,
      payload.city ?? null,
      payload.pincode ?? null,
      payload.latitude ?? null,
      payload.longitude ?? null,
      money.toMajor(fee.feeMinor),
      "pending",
      payload.courier_id ?? null,
      payload.eta_minutes ?? (zone ? zone.estimated_minutes : null),
      payload.notes ?? null,
      payload.actor ?? null,
      publicToken,
      zone ? zone.id : null,
      payload.is_operator_supply ? 1 : 0,
      payload.operator_gstin ?? null,
      payload.tax_payable_by || (payload.is_operator_supply ? "aggregator" : "restaurant"),
    ]
  );

  const deliveryOrderId = Number(result.insertId);

  await addTrackingEvent(tenantId, deliveryOrderId, {
    status: "pending",
    note: "Order received",
    actor: payload.actor ?? null,
  });

  events.emit("delivery.order_created", {
    tenant_id: tenantId,
    delivery_order_id: deliveryOrderId,
    order_id: orderId,
    channel,
  });

  const created = await getDeliveryOrder(tenantId, deliveryOrderId);
  return { ...created, public_token: publicToken, fee_minor: fee.feeMinor };
}

/**
 * Change the status of a delivery order.
 *
 * @param {number} tenantId
 * @param {number} deliveryOrderId
 * @param {string} status
 * @param {{actor?:string, note?:string, latitude?:number, longitude?:number, failure_reason?:string}} [payload]
 */
async function updateDeliveryStatus(tenantId, deliveryOrderId, status, payload = {}) {
  const target = String(status || "").toLowerCase();
  if (!DELIVERY_STATUSES.includes(target)) {
    throw AppError.badRequest("INVALID_DELIVERY_STATUS", `Unknown status: ${status}`);
  }

  const existing = await getDeliveryOrder(tenantId, deliveryOrderId);
  if (!canTransitionDelivery(existing.status, target)) {
    throw AppError.conflict(
      "INVALID_DELIVERY_TRANSITION",
      `A delivery cannot move from "${existing.status}" to "${target}"`
    );
  }

  const sets = ["status = ?"];
  const params = [target];

  if (target === "delivered") sets.push("delivered_at = NOW()");
  if (target === "failed" || target === "cancelled") {
    sets.push("failure_reason = ?");
    params.push(payload.failure_reason ?? payload.note ?? null);
  }

  await query(
    `UPDATE delivery_orders SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
    [...params, deliveryOrderId, tenantId]
  );

  await addTrackingEvent(tenantId, deliveryOrderId, {
    status: target,
    note: payload.note ?? null,
    latitude: payload.latitude ?? null,
    longitude: payload.longitude ?? null,
    actor: payload.actor ?? null,
  });

  events.emit(`delivery.${target}`, {
    tenant_id: tenantId,
    delivery_order_id: Number(deliveryOrderId),
    order_id: existing.order_id,
  });

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "delivery_order",
      entity_id: Number(deliveryOrderId),
      summary: `Delivery moved from ${existing.status} to ${target}`,
    },
    { tenant_id: tenantId, username: payload.actor }
  );

  return getDeliveryOrder(tenantId, deliveryOrderId);
}

/**
 * Assign a courier to a delivery order.
 * @param {number} tenantId
 * @param {number} deliveryOrderId
 * @param {number} courierId
 * @param {{actor?:string}} [payload]
 */
async function assignCourier(tenantId, deliveryOrderId, courierId, payload = {}) {
  const delivery = await getDeliveryOrder(tenantId, deliveryOrderId);

  const courier = await queryOne(
    "SELECT id, name, is_available, is_active FROM couriers WHERE id = ? AND tenant_id = ? LIMIT 1",
    [Number(courierId), tenantId]
  );
  if (!courier) throw AppError.notFound("COURIER_NOT_FOUND", "Courier not found");
  if (Number(courier.is_active ?? 1) !== 1) {
    throw AppError.conflict("COURIER_INACTIVE", "This courier is not active");
  }

  await query(
    "UPDATE delivery_orders SET courier_id = ? WHERE id = ? AND tenant_id = ?",
    [Number(courierId), deliveryOrderId, tenantId]
  );

  if (delivery.status === "accepted" || delivery.status === "pending") {
    await updateDeliveryStatus(tenantId, deliveryOrderId, "rider_assigned", {
      actor: payload.actor,
      note: `Courier ${courier.name} assigned`,
    }).catch(() => {});
  }

  events.emit("delivery.courier_assigned", {
    tenant_id: tenantId,
    delivery_order_id: Number(deliveryOrderId),
    courier_id: Number(courierId),
  });

  return getDeliveryOrder(tenantId, deliveryOrderId);
}

/**
 * Append a tracking event.
 * @param {number} tenantId
 * @param {number} deliveryOrderId
 * @param {{status:string, note?:string, latitude?:number, longitude?:number, actor?:string}} payload
 */
async function addTrackingEvent(tenantId, deliveryOrderId, payload = {}) {
  const result = await query(
    `INSERT INTO delivery_tracking_events
       (delivery_order_id, tenant_id, status, latitude, longitude, note, actor)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      deliveryOrderId,
      tenantId,
      String(payload.status || "pending"),
      payload.latitude ?? null,
      payload.longitude ?? null,
      payload.note ?? null,
      payload.actor ?? null,
    ]
  );
  return Number(result.insertId);
}

/**
 * The tracking events of a delivery order.
 * @param {number} tenantId
 * @param {number} deliveryOrderId
 */
async function listTrackingEvents(tenantId, deliveryOrderId) {
  await getDeliveryOrder(tenantId, deliveryOrderId);
  return query(
    `SELECT id, delivery_order_id, status, latitude, longitude, note, actor, created_at
       FROM delivery_tracking_events
      WHERE tenant_id = ? AND delivery_order_id = ?
      ORDER BY id ASC`,
    [tenantId, deliveryOrderId]
  );
}

module.exports = {
  DELIVERY_STATUSES,
  DELIVERY_TRANSITIONS,
  ZONE_TYPES,
  canTransitionDelivery,
  readAmountMinor,
  computeDeliveryFee,
  generatePublicToken,
  listZones,
  getZone,
  createZone,
  updateZone,
  deleteZone,
  findZoneForPoint,
  checkDeliveryAvailability,
  deductInventoryForItems,
  createPosOrder,
  getDeliveryOrder,
  getDeliveryOrderByToken,
  listDeliveryOrders,
  createDeliveryOrder,
  updateDeliveryStatus,
  assignCourier,
  addTrackingEvent,
  listTrackingEvents,
  decorateOrder,
  decorateZone,
};

const { getMySqlPromiseConnection } = require("../config/mysql.db")
const { withTransaction, query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const { evaluateDiscounts } = require("./discount_engine.service");
const { computeGst } = require("./gst.service");
const orderService = require("./orders.service");
const invoiceService = require("./invoice.service");
const businessDay = require("./business_day.service");
const paymentService = require("./payment.service");
const paymentMethodDiscount = require("./payment_method_discount.service");
const packingChargeService = require("./packing_charge.service");
const inventoryService = require("./inventory.service");
const audit = require("./audit.service");

const {
  assertDiscountApproval,
  resolveChosenPaymentMethodId,
  toIdList,
  isDuplicateClientRequest,
  addonIdsForItem,
} = require("./pos/pricing");
const { getPOSChannelsDB, getPOSInitDataDB } = require("./pos/init");

exports.assertDiscountApproval = assertDiscountApproval;
exports.getPOSChannelsDB = getPOSChannelsDB;
exports.getPOSInitDataDB = getPOSInitDataDB;

/**
 * Build a `?,?,?` placeholder list for an id array.
 * @param {number[]} ids
 * @returns {string}
 */
function idPlaceholders(ids) {
  return ids.map(() => "?").join(",");
}

/**
 * Translate the tender the register sends into canonical `payment_methods`.
 *
 * `/pos/init` still serves the legacy `payment_types` ids, and a queued
 * offline sale can be replayed long after the upgrade. A payment therefore
 * carries either a `payment_methods.id` or a legacy `payment_types.id`; the
 * bridge column `payment_methods.legacy_payment_type_id` maps the latter.
 *
 * Unknown or disabled methods are rejected here, before any totals are
 * computed, so a stale register cannot settle a bill with a method that no
 * longer exists.
 *
 * @param {number} tenantId
 * @param {Array} payments
 * @returns {Promise<Array>} the same payments with `payment_method_id` set
 */
async function resolvePaymentMethodsDB(tenantId, payments) {
  const list = Array.isArray(payments) ? payments : [];
  if (!list.length) return [];

  const rows = await query(
    `SELECT id, legacy_payment_type_id, is_active
       FROM payment_methods WHERE tenant_id = ?`,
    [tenantId]
  );
  const byId = new Map(rows.map((row) => [Number(row.id), row]));
  const byLegacyId = new Map(
    rows
      .filter((row) => row.legacy_payment_type_id !== null && row.legacy_payment_type_id !== undefined)
      .map((row) => [Number(row.legacy_payment_type_id), row])
  );

  return list.map((payment) => {
    const raw =
      payment?.payment_method_id ?? payment?.payment_type_id ?? payment?.payment_type ?? null;
    const numeric = Number(raw);
    const method =
      Number.isInteger(numeric) && numeric > 0
        ? byId.get(numeric) || byLegacyId.get(numeric) || null
        : null;

    if (!method) {
      throw AppError.badRequest(
        "PAYMENT_METHOD_NOT_FOUND",
        `Payment method ${raw} does not exist`
      );
    }
    if (Number(method.is_active) === 0) {
      throw AppError.badRequest(
        "PAYMENT_METHOD_INACTIVE",
        `Payment method ${raw} is no longer available`
      );
    }

    return { ...payment, payment_method_id: Number(method.id) };
  });
}

exports.resolvePaymentMethodsDB = resolvePaymentMethodsDB;

/**
 * Load the recipe rows of the cart's menu items from the database.
 *
 * The request NEVER supplies recipe data. A client that omits `recipeItems`
 * must still move stock, and a client that forges them must have no effect.
 * The rows are read inside the checkout transaction so they see the same
 * snapshot as the inventory rows they will decrement.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {number[]} menuItemIds
 * @returns {Promise<Map<number, Array>>} recipe rows keyed by menu_item_id
 */
const loadRecipeRows = async (conn, tenantId, menuItemIds) => {
  const byItem = new Map();
  if (!menuItemIds.length) return byItem;

  const placeholders = menuItemIds.map(() => "?").join(",");
  const [rows] = await conn.query(
    `SELECT mir.menu_item_id, mir.variant_id, mir.addon_id, mir.inventory_item_id,
            mir.quantity AS recipe_quantity,
            ii.title AS ingredient_title, ii.unit
       FROM menu_item_recipes mir
       JOIN inventory_items ii
         ON ii.id = mir.inventory_item_id AND ii.tenant_id = mir.tenant_id
      WHERE mir.tenant_id = ? AND mir.menu_item_id IN (${placeholders})`,
    [tenantId, ...menuItemIds]
  );

  for (const row of rows) {
    const key = Number(row.menu_item_id);
    if (!byItem.has(key)) byItem.set(key, []);
    byItem.get(key).push(row);
  }

  return byItem;
};

/**
 * Deduct the inventory consumed by a set of cart items.
 *
 * The caller MUST already be inside a transaction: the inventory rows are
 * locked with `FOR UPDATE` so two concurrent sales cannot go negative.
 *
 * The consumption is derived from the recipe rows stored for the menu item,
 * its variant and its addons. Anything the request says about recipes is
 * ignored — that is the difference between inventory and fiction.
 *
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {Array} cartItems
 * @param {object} options { invoiceId, username, allowNegative }
 */
const applyInventoryDeduction = async (conn, tenantId, cartItems, options = {}) => {
  const { invoiceId = null, username = null, allowNegative = false } = options;

  const menuItemIds = [
    ...new Set(
      cartItems
        .map((item) => Number(item.id ?? item.item_id))
        .filter((id) => Number.isInteger(id) && id > 0)
    ),
  ];
  const recipesByItem = await loadRecipeRows(conn, tenantId, menuItemIds);

  const inventoryUsage = {};

  cartItems.forEach(item => {
    const itemId = Number(item.id ?? item.item_id);
    const quantity = parseFloat(item.quantity) || 0;
    const selectedVariantId = Number(item.variant_id) || 0;
    const selectedAddonIds = (item.addons_ids || []).map(String);

    for (const recipe of recipesByItem.get(itemId) || []) {
      const { inventory_item_id, recipe_quantity, ingredient_title, unit } = recipe;
      const variantId = Number(recipe.variant_id) || 0;
      const addonId = Number(recipe.addon_id) || 0;

      if (variantId && variantId !== selectedVariantId) continue;
      if (addonId && !selectedAddonIds.includes(String(addonId))) continue;

      const invId = inventory_item_id;
      const qtyNeeded = parseFloat(recipe_quantity) * quantity;

      if (!inventoryUsage[invId]) {
        inventoryUsage[invId] = { ingredient_title, unit, total_quantity: 0 };
      }
      inventoryUsage[invId].total_quantity += qtyNeeded;
    }
  });

  const movements = [];
  for (const [inventoryItemId, usage] of Object.entries(inventoryUsage)) {
    const invId = parseInt(inventoryItemId, 10);
    const qtyUsed = parseFloat(usage.total_quantity);
    if (!Number.isFinite(qtyUsed) || qtyUsed <= 0) continue;

    /* One stock policy for the whole platform (MON-04): the POS does not
       write `inventory_items` itself. The shared primitive locks the row,
       enforces the tenant setting, writes the ledger row and, when the tenant
       allows it, audits the oversell. */
    const result = await inventoryService.applyStockDelta(conn, {
      tenantId,
      itemId: invId,
      delta: -qtyUsed,
      type: "OUT",
      allowNegative: allowNegative === true,
      log: {
        note: invoiceId
          ? `Auto deduction for recipe usage in invoice #${invoiceId}`
          : "Auto deduction for recipe usage in order",
        createdBy: username,
        referenceType: invoiceId ? "invoice" : "order",
        referenceId: invoiceId,
      },
    });

    movements.push({
      inventory_item_id: invId,
      quantity: qtyUsed,
      previous_quantity: result.previousQuantity,
      new_quantity: result.newQuantity,
    });
  }

  return movements;
};

/**
 * Create an order.
 *
 * The legacy signature is unchanged; the tenth argument carries the offline
 * options:
 *
 *   options.client_request_id — the id the terminal generated. The
 *     (tenant_id, client_request_id) pair is unique, so a replayed offline
 *     sale returns the ORIGINAL order instead of creating a second one.
 *
 * @returns {Promise<{tokenNo:number, orderId:number, replayed?:boolean}>}
 */
exports.createOrderDB = async (tenantId, cartItems, deliveryType, customerType, customerId, tableId, paymentStatus = 'pending', invoiceId=null, username = null, options = {}) => {
  const { client_request_id = null } = options || {};

  /* closing-cycle enforcement (3.5, B11) */
  await require("./closing_cycle.service").assertOrderingAllowedDB(tenantId, null, {
    bypass: options?.bypass_close === true,
  });

  /* MON-04: how a sale that would oversell is handled is a tenant setting. */
  const allowNegative = await require("./pos_profile.service").getAllowNegativeStockDB(
    tenantId,
    options?.outlet_id ?? null
  );

  const conn = await getMySqlPromiseConnection();

  try {
    // start transaction
    await conn.beginTransaction();

    /* ---- replay guard --------------------------------------------------- */
    /* An offline terminal may push the same sale again after a timeout. The
     * unique key on (tenant_id, client_request_id) makes a second insert
     * impossible, so the existing order is returned instead. */
    if (client_request_id) {
      const [existing] = await conn.query(
        "SELECT id, token_no FROM orders WHERE tenant_id = ? AND client_request_id = ? LIMIT 1 FOR UPDATE",
        [tenantId, client_request_id]
      );
      if (existing[0]) {
        await conn.commit();
        return {
          tokenNo: existing[0].token_no || 0,
          orderId: existing[0].id,
          replayed: true,
        };
      }
    }

    /* The browser sends quantities, not prices. Load the tenant's catalogue
       inside this transaction so a stale or edited terminal cannot insert a
       lower price into `order_items`. */
    const itemIds = [
      ...new Set(
        (cartItems || [])
          .map((item) => Number(item.id ?? item.item_id))
          .filter((v) => Number.isInteger(v) && v > 0)
      ),
    ];
    if (!itemIds.length) {
      throw AppError.badRequest("CART_EMPTY", "The cart has no valid items");
    }
    const itemPlaceholders = itemIds.map(() => "?").join(",");
    const [menuRows] = await conn.query(
      `SELECT id, price FROM menu_items WHERE tenant_id = ? AND id IN (${itemPlaceholders})`,
      [tenantId, ...itemIds]
    );
    const menuPrice = new Map(menuRows.map((row) => [Number(row.id), Number(row.price) || 0]));

    const variantIds = [
      ...new Set(
        (cartItems || [])
          .map((item) => Number(item.variant_id))
          .filter((v) => Number.isInteger(v) && v > 0)
      ),
    ];
    const variantRow = new Map();
    const variantPrice = new Map();
    if (variantIds.length) {
      const variantPlaceholders = variantIds.map(() => "?").join(",");
      const [variantRows] = await conn.query(
        `SELECT id, item_id, price FROM menu_item_variants WHERE tenant_id = ? AND id IN (${variantPlaceholders})`,
        [tenantId, ...variantIds]
      );
      for (const row of variantRows) {
        variantRow.set(Number(row.id), row);
        variantPrice.set(Number(row.id), Number(row.price) || 0);
      }
    }

    /* Addon prices are loaded server-side (same rule as the kitchen settle
       path). A stale terminal cannot zero them out. */
    const addonIds = [...new Set((cartItems || []).flatMap(addonIdsForItem))];
    const addonPrice = new Map();
    if (addonIds.length) {
      const [addonRows] = await conn.query(
        `SELECT id, price FROM menu_item_addons WHERE tenant_id = ? AND id IN (${idPlaceholders(addonIds)})`,
        [tenantId, ...addonIds]
      );
      for (const row of addonRows) addonPrice.set(Number(row.id), Number(row.price) || 0);
    }

    const pricedCart = (cartItems || []).map((item) => {
      const id = Number(item.id ?? item.item_id);
      if (!menuPrice.has(id)) {
        throw AppError.badRequest("MENU_ITEM_NOT_FOUND", `Menu item ${id} does not exist`);
      }
      const variantId = item.variant_id ? Number(item.variant_id) : null;
      let basePrice;
      if (variantId) {
        if (!variantPrice.has(variantId)) {
          throw AppError.badRequest("VARIANT_NOT_FOUND", `Variant ${variantId} does not exist`);
        }
        const variant = variantRow.get(variantId);
        if (variant && Number(variant.item_id) !== id) {
          throw AppError.badRequest(
            "VARIANT_ITEM_MISMATCH",
            `Variant ${variantId} does not belong to menu item ${id}`
          );
        }
        basePrice = variantPrice.get(variantId);
      } else {
        basePrice = menuPrice.get(id);
      }
      const addonsTotal = addonIdsForItem(item).reduce((sum, aid) => {
        if (!addonPrice.has(aid)) {
          throw AppError.badRequest("ADDON_NOT_FOUND", `Addon ${aid} does not exist`);
        }
        return sum + addonPrice.get(aid);
      }, 0);
      return { ...item, id, price: basePrice + addonsTotal, addons_ids: addonIdsForItem(item) };
    });

    // step 1: get current token no. from table token_sequences
    // if no data found give 0
    let tokenNo = 0;

    const [tokenSequence] = await conn.query("SELECT sequence_no, DATE(last_updated) as last_updated, DATE(NOW()) as todays_date FROM token_sequences WHERE tenant_id = ? LIMIT 1 FOR UPDATE", [tenantId]);
    tokenNo = tokenSequence[0]?.sequence_no || 0;
    const tokenLastUpdated = tokenSequence[0]?.last_updated ? new Date(tokenSequence[0]?.last_updated).toISOString().substring(0, 10) : new Date().toISOString().substring(0,10);

    const today = new Date(tokenSequence[0]?.todays_date || Date.now()).toISOString().substring(0,10);



    if(tokenLastUpdated != today) {
      tokenNo = 0;
    }

    // step 2: increase the token no. by +1
    tokenNo += 1;

    // step 3: save data to orders table
    const [orderResult] = await conn.query(`INSERT INTO orders (delivery_type, customer_type, customer_id, table_id, token_no, payment_status, invoice_id, tenant_id, created_by, client_request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [deliveryType, customerType, customerId, tableId, tokenNo, paymentStatus || 'pending', invoiceId || null, tenantId, username, client_request_id || null]);

    const orderId = orderResult.insertId;

    // step 4: save data to order_items
    const sqlOrderItems = `
    INSERT INTO order_items
    (order_id, item_id, variant_id, price, quantity, notes, addons, tenant_id)
    VALUES ?
    `;

    await conn.query(sqlOrderItems, [pricedCart.map((item)=>[orderId, item.id, item.variant_id, item.price, item.quantity, item.notes, item?.addons_ids?.length > 0 ? JSON.stringify(item.addons_ids):null, tenantId ])]);

    // step 6: Save updated token no. to table token_sequences
    await conn.query("INSERT INTO token_sequences ( sequence_no, last_updated, tenant_id) VALUES (?, NOW(), ?) ON DUPLICATE KEY UPDATE sequence_no = VALUES(sequence_no), last_updated = VALUES(last_updated) ;", [tokenNo, tenantId]);

     // Track Recipe/Inventory Item Usuage
     await applyInventoryDeduction(conn, tenantId, pricedCart, { invoiceId, username, allowNegative });

    // step 7: commit transaction / if any exception occurs then rollback
    await conn.commit();

    /* totals computed from server-priced lines — a receipt preview must never
       show browser totals that a stale terminal could have edited. */
    const orderTotalsMinor = pricedCart.reduce(
      (sum, item) => sum + (Number(item.price) || 0) * Number(item.quantity || 1),
      0
    );

    return {
      tokenNo,
      orderId,
      totals: {
        sub_total_minor: orderTotalsMinor,
        total_minor: orderTotalsMinor,
      },
    }
  } catch (error) {
    console.error(error);
    try {
      await conn.rollback();
    } catch {
      /* ignore rollback errors on the dup path */
    }
    if (isDuplicateClientRequest(error, client_request_id)) {
      /* Lost the unique-key race inside the transaction: replay the winner
         instead of surfacing a 500. */
      const existing = await queryOne(
        `SELECT id, token_no, invoice_id FROM orders WHERE tenant_id = ? AND client_request_id = ? LIMIT 1`,
        [tenantId, client_request_id]
      );
      if (existing) {
        return {
          tokenNo: existing.token_no || 0,
          orderId: existing.id,
          replayed: true,
        };
      }
    }
    throw error;
  } finally {
    conn.release();
  }
};

exports.getPOSQROrdersCountDB = async (tenantId) => {
  const conn = await getMySqlPromiseConnection();

    try {
      const sql = `
        SELECT COUNT(*) AS total_orders FROM qr_orders
        WHERE tenant_id = ? AND status NOT IN('completed', 'cancelled');
      `;

      const [result] = await conn.query(sql, [tenantId]);
      return result[0].total_orders ?? 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getPOSQROrdersDB = async (tenantId) => {
  const conn = await getMySqlPromiseConnection();

    try {
      const sql = `
       SELECT
        o.id,
        o.date,
        o.delivery_type,
        o.customer_type,
        o.customer_id,
        c.name AS customer_name,
        o.table_id,
        st.table_title,
        st.floor,
        o.status,
        o.payment_status
      FROM
        qr_orders o
        LEFT JOIN customers c ON o.customer_id = c.phone AND c.tenant_id = o.tenant_id
        LEFT JOIN store_tables st ON o.table_id = st.id
      WHERE
        o.status NOT IN('completed', 'cancelled')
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
            mi.tax_id,
            t.title as tax_title,
            t.rate as tax_rate,
            t.type as tax_type,
            oi.variant_id,
            miv.title AS variant_title,
            miv.price AS variant_price,
            oi.price,
            oi.quantity,
            oi.status,
            oi.date,
            oi.addons,
            oi.notes
          FROM
            qr_order_items oi
            LEFT JOIN menu_items mi ON oi.item_id = mi.id
            LEFT JOIN taxes t ON t.id = mi.tax_id
            LEFT JOIN menu_item_variants miv ON oi.item_id = miv.item_id
            AND oi.variant_id = miv.id
          WHERE
            oi.order_id IN (${idPlaceholders(orderIds)}) AND oi.tenant_id = ?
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

      // Get recipe items for all menu items
      const recipeSql = `
        SELECT
          mir.id,
          mir.menu_item_id,
          mir.variant_id,
          mir.addon_id,
          mir.inventory_item_id,
          mi.title AS menu_item_title,
          v.title AS variant_title,
          a.title AS addon_title,
          ii.title AS ingredient_title,
          ii.unit,
          ii.quantity as current_quantity,
          ii.min_quantity_threshold,
          mir.quantity as recipe_quantity
        FROM
          menu_item_recipes mir
        LEFT JOIN menu_items mi ON mir.menu_item_id = mi.id
        LEFT JOIN menu_item_variants v ON mir.variant_id = v.id
        LEFT JOIN menu_item_addons a ON mir.addon_id = a.id
        LEFT JOIN inventory_items ii ON mir.inventory_item_id = ii.id
        WHERE mir.tenant_id = ?
      `;

      const [recipeItemsResult] = await conn.query(recipeSql, [tenantId]);
      const recipeItems = recipeItemsResult;

      // Attach recipeItems to each kitchenOrderItem
      kitchenOrdersItems = kitchenOrdersItems.map(oi => {
        const relevantRecipeItems = recipeItems.filter(ri =>
          ri.menu_item_id === oi.item_id &&
          (ri.variant_id == 0 || ri.variant_id === oi.variant_id) &&
          (ri.addon_id === 0 || oi.addons?.includes(ri.addon_id))
        );
        return {
          ...oi,
          recipeItems: relevantRecipeItems
        };
      });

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

exports.updateQROrderStatusDB = async (tenantId, orderId, status) => {
  const conn = await getMySqlPromiseConnection();

  try {
    const sql = `
      UPDATE qr_orders
      SET status = ?
      WHERE tenant_id = ? AND id = ?;
    `;

    const [result] = await conn.query(sql, [status, tenantId, orderId]);
    return
  } catch (error) {
      console.error(error);
      throw error;
  } finally {
      conn.release();
  }
};


exports.cancelAllQROrdersDB = async (tenantId, status) => {
  const conn = await getMySqlPromiseConnection();

  try {
    const sql = `
      UPDATE qr_orders
      SET status = ?
      WHERE tenant_id = ?;
    `;

    const [result] = await conn.query(sql, [status, tenantId]);
    return;
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

/* The canonical getPOSInitDataDB lives below (after getPOSChannelsDB).
 * A duplicate profile-enriching variant formerly here was shadowed by it
 * (last assignment wins) and has been removed to avoid drift. */

/* ==========================================================================
 * Authoritative POS checkout (agent A3 — billing).
 *
 * The browser never decides what a bill costs: the prices, the discounts and
 * the tax are computed on the server from the database. Every amount is an
 * integer number of minor units.
 *
 * The whole checkout (invoice + order + items + stock + payments) runs inside a
 * single transaction with row locks, and it is idempotent through
 * `client_request_id`.
 * ======================================================================== */

exports.createPosCheckoutDB = async (tenantId, payload = {}) => {
  const {
    cart = [],
    delivery_type = null,
    customer_type = "WALKIN",
    customer_id = null,
    table_id = null,
    order_type = "dine_in",
    source = "pos",
    outlet_id = null,
    /* the service charge is the tenant's configuration, not a client number */
    discount_ids = [],
    coupon_code = null,
    reason_id = null,
    is_manager = false,
    gst = {},
    payments = [],
    client_request_id = null,
    username = null,
    notes = null,
    shift_id = null,
    cash_session_id = null,
  } = payload;

  /* ---- GST (scheme injection defence) ---------------------------------- */
  /* The client never decides the bill's GST treatment. `scheme`,
     `inter_state`, `inclusive` and `operator_supply_line_ids` used to be
     copied verbatim into computeGst(), so a forged `scheme: "composition"`
     (or operator-supply ids) silently zeroed the tax. Instead:
       - an unknown scheme value is rejected outright;
       - every recognised value is *ignored*: the bill is always computed
         under the server-side regular scheme, intra-state, exclusive —
         the tax-inclusive shape of each line still follows its `taxes.row`
         (tax_type), which the server loaded from the database above.
     No store_details column overrides the scheme today — the only safe
     default is "regular" — so the lookup is intentionally not performed. */
  const ALLOWED_GST_SCHEMES = ["regular", "composition", "unregistered", "operator_supply"];
  const rawGst = gst && typeof gst === "object" ? gst : {};
  if (
    rawGst.scheme !== undefined &&
    rawGst.scheme !== null &&
    rawGst.scheme !== "" &&
    !ALLOWED_GST_SCHEMES.includes(String(rawGst.scheme).toLowerCase())
  ) {
    throw AppError.badRequest("INVALID_GST_SCHEME", "Unknown GST scheme");
  }
  const gstConfig = {
    inclusive: false,
    interState: false,
    scheme: "regular",
    compositionRate: null,
    operatorSupplyLineIds: [],
  };

  if (!Array.isArray(cart) || cart.length === 0) {
    throw AppError.badRequest("CART_EMPTY", "The cart is empty");
  }

  /* ---- prepaid tenders: explicit apply is required --------------------- */
  /* A cover / deposit presented at checkout must be applied *explicitly*,
     otherwise silently ignoring it lets the guest be charged in full for
     money they already paid. */
  const coverCode = payload.cover_code || payload.coverCode || null;
  if (coverCode && payload.apply_cover !== true) {
    throw AppError.badRequest(
      "COVER_APPLY_FLAG_REQUIRED",
      "A cover must be explicitly applied (apply_cover: true) before checkout"
    );
  }
  if (payload.apply_cover === true && !coverCode) {
    throw AppError.badRequest("COVER_CODE_REQUIRED", "apply_cover requires a cover_code");
  }
  const depositIntent =
    payload.apply_deposit === true ||
    (Array.isArray(payload.deposit_ids) && payload.deposit_ids.length > 0) ||
    payload.deposit_amount !== undefined && payload.deposit_amount !== null;
  if (depositIntent && payload.apply_deposit !== true) {
    throw AppError.badRequest(
      "DEPOSIT_APPLY_FLAG_REQUIRED",
      "A deposit must be explicitly applied (apply_deposit: true) before checkout"
    );
  }
  if (payload.apply_deposit === true && !payload.reservation_id) {
    throw AppError.badRequest(
      "DEPOSIT_ORDER_REQUIRED",
      "Applying a deposit at checkout requires a reservation_id"
    );
  }
  if (payload.reservation_id && payload.apply_deposit !== true) {
    throw AppError.badRequest(
      "DEPOSIT_APPLY_FLAG_REQUIRED",
      "A reservation deposit must be explicitly applied (apply_deposit: true) before checkout"
    );
  }

  /* A legacy `payment_types` id is accepted and translated here; from this
     point on every payment carries a canonical `payment_methods.id`. */
  const tender = await resolvePaymentMethodsDB(tenantId, payments);

  /* ---- closing-cycle enforcement (3.5, B11) --------------------------- */
  /* While the outlet is closing, ordering is refused with POS_CLOSED. A
     manager (is_manager) carrying the bypass flag goes through. */
  await require("./closing_cycle.service").assertOrderingAllowedDB(tenantId, outlet_id, {
    bypass: payload.bypass_close === true && Boolean(is_manager),
  });

  /* ---- idempotency --------------------------------------------------- */
  if (client_request_id) {
    const existing = await queryOne(
      `SELECT id, invoice_id FROM orders WHERE tenant_id = ? AND client_request_id = ?`,
      [tenantId, client_request_id]
    );
    if (existing) {
      return {
        idempotent: true,
        orderId: existing.id,
        tokenNo: existing.token_no ?? null,
        invoiceId: existing.invoice_id,
      };
    }
  }

  /* ---- authoritative prices + taxes ---------------------------------- */
  const itemIds = [
    ...new Set(cart.map((i) => Number(i.id ?? i.item_id)).filter((v) => Number.isInteger(v) && v > 0)),
  ];
  if (!itemIds.length) {
    throw AppError.badRequest("CART_EMPTY", "The cart has no valid items");
  }
  const placeholders = itemIds.map(() => "?").join(",");
  const menuRows = await query(
    `SELECT id, title, price, tax_id, category, parcel_charge FROM menu_items WHERE tenant_id = ? AND id IN (${placeholders})`,
    [tenantId, ...itemIds]
  );
  const menuMap = new Map(menuRows.map((row) => [Number(row.id), row]));

  const variantIds = [
    ...new Set(cart.map((i) => Number(i.variant_id)).filter((v) => Number.isInteger(v) && v > 0)),
  ];
  let variantMap = new Map();
  if (variantIds.length) {
    const vp = variantIds.map(() => "?").join(",");
    const variantRows = await query(
      `SELECT id, item_id, title, price FROM menu_item_variants WHERE tenant_id = ? AND id IN (${vp})`,
      [tenantId, ...variantIds]
    );
    variantMap = new Map(variantRows.map((row) => [Number(row.id), row]));
  }

  /* Addon prices — server-side, like the kitchen settle path
     (orders.service settleKitchenOrdersDB). The register never supplies them. */
  const addonIds = [...new Set(cart.flatMap(addonIdsForItem))];
  const addonPriceMap = new Map();
  if (addonIds.length) {
    const addonRows = await query(
      `SELECT id, price FROM menu_item_addons WHERE tenant_id = ? AND id IN (${idPlaceholders(addonIds)})`,
      [tenantId, ...addonIds]
    );
    for (const row of addonRows) addonPriceMap.set(Number(row.id), Number(row.price) || 0);
  }

  const taxIds = [
    ...new Set(menuRows.map((m) => Number(m.tax_id)).filter((v) => Number.isInteger(v) && v > 0)),
  ];
  let taxMap = new Map();
  if (taxIds.length) {
    const tp = taxIds.map(() => "?").join(",");
    const taxRows = await query(
      `SELECT id, title, rate, type, cgst_rate, sgst_rate, igst_rate, cess_rate FROM taxes WHERE tenant_id = ? AND id IN (${tp})`,
      [tenantId, ...taxIds]
    );
    taxMap = new Map(taxRows.map((row) => [Number(row.id), row]));
  }

  const lines = cart.map((item, index) => {
    const itemId = Number(item.id ?? item.item_id);
    const menu = menuMap.get(itemId);
    if (!menu) {
      throw AppError.badRequest("MENU_ITEM_NOT_FOUND", `Menu item ${itemId} does not exist`);
    }
    const variant = item.variant_id ? variantMap.get(Number(item.variant_id)) : null;
    if (item.variant_id && !variant) {
      throw AppError.badRequest("VARIANT_NOT_FOUND", `Variant ${item.variant_id} does not exist`);
    }
    if (variant && Number(variant.item_id) !== itemId) {
      throw AppError.badRequest(
        "VARIANT_ITEM_MISMATCH",
        `Variant ${item.variant_id} does not belong to menu item ${itemId}`
      );
    }
    const baseUnitPrice = variant ? Number(variant.price) : Number(menu.price);
    const addonsMinor = addonIdsForItem(item).reduce((sum, aid) => {
      if (!addonPriceMap.has(aid)) {
        throw AppError.badRequest("ADDON_NOT_FOUND", `Addon ${aid} does not exist`);
      }
      return sum + money.toMinor(addonPriceMap.get(aid));
    }, 0);
    const unitPriceMinor = money.toMinor(baseUnitPrice) + addonsMinor;
    const tax = menu.tax_id ? taxMap.get(Number(menu.tax_id)) : null; console.error("DEBUGTAX", menu.id, JSON.stringify(tax));
    const quantity = Math.max(0, Math.round(Number(item.quantity) || 0));
    if (quantity <= 0) {
      throw AppError.badRequest("INVALID_QUANTITY", "Every cart line needs a quantity of at least 1");
    }

    return {
      id: `line_${index}`,
      cartIndex: index,
      item_id: menu.id,
      category_id: menu.category ?? null,
      table_id: table_id ?? null,
      order_type,
      quantity,
      unit_price_minor: unitPriceMinor,
      tax_rate: Number(tax?.rate) || 0,
      tax_type: tax?.type === "inclusive" ? "inclusive" : "exclusive",
      tax,
      menu,
      variant,
      cartItem: item,
    };
  });

  /* ---- discounts ------------------------------------------------------ */
  const discountRows = [];
  if (discount_ids.length) {
    const dp = discount_ids.map(() => "?").join(",");
    discountRows.push(
      ...(await query(`SELECT * FROM discounts WHERE tenant_id = ? AND id IN (${dp})`, [
        tenantId,
        ...discount_ids,
      ]))
    );
  }
  discountRows.push(
    ...(await query(
      `SELECT * FROM discounts WHERE tenant_id = ? AND application = 'automatic' AND is_active = 1`,
      [tenantId]
    ))
  );

  /* the payment method discounts (9.10): they only apply when the guest
     settles with the method the discount is attached to */
  const chosenPaymentMethodId = resolveChosenPaymentMethodId(tender);
  const methodDiscountRows = chosenPaymentMethodId
    ? await paymentMethodDiscount.loadPaymentMethodDiscountsDB(tenantId, chosenPaymentMethodId)
    : [];
  const methodDiscounts = paymentMethodDiscount.toEngineDiscounts(methodDiscountRows);

  /* ---- coupon (was silently ignored before) ---------------------------- */
  /* The coupon is validated with the coupon service and injected into the
     same discount evaluation as every other discount, so the engine — not
     the client — decides how much it takes off. The redemption (row lock,
     usage counter, redemption row) is written inside the checkout
     transaction below. */
  let coupon = null;
  let couponDiscount = null;
  let customerPhone = null;
  if (coupon_code) {
    const couponService = require("./coupon.service");
    const orderTotalMinor = lines.reduce(
      (sum, l) => sum + l.quantity * l.unit_price_minor,
      0
    );
    customerPhone =
      payload.customer_phone ||
      payload.customerPhone ||
      (typeof customer_id === "string" ? customer_id : null);
    const validation = await couponService.validateCouponDB(tenantId, coupon_code, {
      orderTotalMinor,
      customerPhone,
      appliedCouponIds: [],
    });
    if (!validation.valid) {
      throw AppError.badRequest(validation.code, validation.message);
    }
    coupon = validation.coupon;
    couponDiscount = couponService.couponToDiscount(coupon);
  }

  const discountIds = discountRows.map((d) => Number(d.id));
  const targets = new Map();
  const conditions = new Map();
  if (discountIds.length) {
    const dp = discountIds.map(() => "?").join(",");
    const targetRows = await query(
      `SELECT * FROM discount_targets WHERE tenant_id = ? AND discount_id IN (${dp})`,
      [tenantId, ...discountIds]
    );
    for (const row of targetRows) {
      if (!targets.has(row.discount_id)) targets.set(row.discount_id, []);
      targets.get(row.discount_id).push({ target_type: row.target_type, target_id: row.target_id });
    }
    const conditionRows = await query(
      `SELECT * FROM discount_conditions WHERE tenant_id = ? AND discount_id IN (${dp})`,
      [tenantId, ...discountIds]
    );
    for (const row of conditionRows) {
      if (!conditions.has(row.discount_id)) conditions.set(row.discount_id, []);
      conditions.get(row.discount_id).push({
        condition_type: row.condition_type,
        operator: row.operator,
        value: row.value,
      });
    }
  }

  let reason = null;
  if (reason_id) {
    reason = await queryOne(`SELECT * FROM discount_reasons WHERE id = ? AND tenant_id = ?`, [
      reason_id,
      tenantId,
    ]);
    if (!reason) throw AppError.notFound("REASON_NOT_FOUND", "Discount reason not found");
  }

  const manualIds = [
    ...discount_ids.map(String),
    ...(couponDiscount ? [couponDiscount.id] : []),
  ];
  const evaluation = evaluateDiscounts({
    lines: lines.map((l) => ({
      id: l.id,
      item_id: l.item_id,
      category_id: l.category_id,
      table_id: l.table_id,
      order_type: l.order_type,
      quantity: l.quantity,
      unit_price_minor: l.unit_price_minor,
      tax_rate: l.tax_rate,
      tax_type: l.tax_type,
      /* the engine matches the `payment_type` scope against this */
      payment_type_id: chosenPaymentMethodId ? String(chosenPaymentMethodId) : null,
    })),
    discounts: [
      ...discountRows.map((d) => ({
        ...d,
        targets: targets.get(d.id) || [],
        conditions: conditions.get(d.id) || [],
      })),
      ...methodDiscounts,
      ...(couponDiscount ? [couponDiscount] : []),
    ],
    now: new Date(),
    context: {
      isManager: Boolean(is_manager),
      reason,
      manualDiscountIds: manualIds,
    },
  });

  /* Cashier cap covers coupon + automatic + payment-method discounts too,
     not just the ids the cashier typed: pass every discount that reached
     the engine so a large automatic/coupon/method discount cannot slip
     past DISCOUNT_EXCEEDS_CASHIER_CAP. */
  const cappedDiscountIds = [
    ...discountRows.map((d) => d.id),
    ...methodDiscounts.map((d) => d.id),
    ...(couponDiscount ? [couponDiscount.id] : []),
  ];
  assertDiscountApproval(evaluation, {
    isManager: is_manager,
    discountIds: cappedDiscountIds,
    reasonId: reason_id,
    cashierCapPercent: Number(process.env.CASHIER_MAX_DISCOUNT_PERCENT ?? 10),
  });

  /* ---- packing charge (1.22, B11): takeaway/parcel only --------------- */
  const packing = await packingChargeService.resolveForCheckoutDB(tenantId, {
    order_type,
    apply_toggle: payload.apply_packing_charge !== false,
    items: lines.map((l) => ({
      item_id: l.item_id,
      quantity: l.quantity,
      parcel_charge: l.menu?.parcel_charge ?? null,
    })),
    gst_inclusive: gstConfig.inclusive,
  });
  const packingChargeMinor = packing.charge_minor;

  /* ---- tax ------------------------------------------------------------ */
  const taxTreatment = evaluation.applied.length ? evaluation.applied[0].tax_treatment : "tax_after_discount";
  const gstLines = evaluation.lines.map((l) => {
    const source = lines.find((x) => x.id === l.id);
    const base = taxTreatment === "tax_before_discount" ? l.gross_minor : l.net_minor;
    return {
      id: l.id,
      amount_minor: base,
      quantity: l.quantity,
      hsn_code: source?.menu?.hsn_code || null,
      sac_code: source?.menu?.sac_code || null,
      tax: {
        rate: l.tax_rate,
        type: l.tax_type,
        cgst_rate: source?.tax?.cgst_rate ?? null,
        sgst_rate: source?.tax?.sgst_rate ?? null,
        igst_rate: source?.tax?.igst_rate ?? null,
        cess_rate: source?.tax?.cess_rate ?? 0,
      },
    };
  });

  /* the packing charge is taxed per the tenant GST setting */
  if (packing.applied && packing.tax_rate > 0) {
    gstLines.push({
      id: "packing_charge",
      amount_minor: packingChargeMinor,
      quantity: 1,
      tax: {
        rate: packing.tax_rate,
        type: packing.gst_inclusive ? "inclusive" : "exclusive",
        cgst_rate: null,
        sgst_rate: null,
        igst_rate: null,
        cess_rate: 0,
      },
    });
  }

  const gstResult = computeGst(gstLines, {
    inclusive: gstConfig.inclusive,
    interState: gstConfig.interState,
    scheme: gstConfig.scheme,
    compositionRate: gstConfig.compositionRate,
    operatorSupplyLineIds: gstConfig.operatorSupplyLineIds,
  });

  /* ---- totals --------------------------------------------------------- */
  const subTotalMinor = evaluation.totals.gross_minor;
  const discountMinor = evaluation.totals.discount_minor;
  /* tax_minor already carries the packing-charge tax (the packing line was
     appended to the GST computation) */
  const taxMinor = gstResult.totals.tax_minor;

  /* The service charge is whatever the tenant configured on their store —
     never whatever a client passes over the wire. */
  let serviceChargePercent = 0;
  {
    const storeRow = await queryOne(
      `SELECT service_charge FROM store_details WHERE tenant_id = ?`,
      [tenantId]
    );
    const configured = Number(storeRow?.service_charge);
    serviceChargePercent = Number.isFinite(configured) && configured > 0 ? configured : 0;
  }
  const serviceChargeMinor = Math.round((subTotalMinor * serviceChargePercent) / 100);
  const totalMinor =
    subTotalMinor - discountMinor + taxMinor + serviceChargeMinor + packingChargeMinor;

  const businessDate = (await businessDay.getBusinessDate(tenantId, outlet_id, new Date()))
    .business_date;

  /* ---- persist -------------------------------------------------------- */
  /* MON-04: whether this sale may oversell is the tenant's setting. */
  const allowNegative = await require("./pos_profile.service").getAllowNegativeStockDB(
    tenantId,
    outlet_id
  );

  return withTransaction(async (conn) => {
    /* Idempotency inside the transaction: the pre-check above is outside,
       so two concurrent checkouts could both pass it. This locked read is
       the authoritative one — a loser returns the winner's order. */
    if (client_request_id) {
      const [existingInTxn] = await conn.query(
        `SELECT id, invoice_id, token_no FROM orders WHERE tenant_id = ? AND client_request_id = ? LIMIT 1 FOR UPDATE`,
        [tenantId, client_request_id]
      );
      if (existingInTxn[0]) {
        return {
          idempotent: true,
          orderId: existingInTxn[0].id,
          tokenNo: existingInTxn[0].token_no ?? null,
          invoiceId: existingInTxn[0].invoice_id,
        };
      }
    }
    const invoice = await invoiceService.createInvoiceRecordDB(tenantId, {
      conn,
      sub_total_minor: subTotalMinor,
      tax_minor: taxMinor,
      service_charge_minor: serviceChargeMinor,
      discount_minor: discountMinor,
      total_minor: totalMinor,
      packing_charge_minor: packingChargeMinor,
      outlet_id,
      business_date: businessDate,
      username,
      notes,
    });

    /* The daily token number the kitchen slip is printed with. `token_sequences`
       resets once a calendar day, and the row lock keeps two simultaneous
       checkouts from drawing the same number. */
    const [tokenSequence] = await conn.query(
      `SELECT sequence_no, DATE(last_updated) AS last_updated, DATE(NOW()) AS todays_date
         FROM token_sequences WHERE tenant_id = ? LIMIT 1 FOR UPDATE`,
      [tenantId]
    );
    const tokenRow = tokenSequence[0];
    const lastUpdatedDay = tokenRow?.last_updated
      ? new Date(tokenRow.last_updated).toISOString().substring(0, 10)
      : null;
    const today = new Date(tokenRow?.todays_date || Date.now()).toISOString().substring(0, 10);
    const tokenNo = (lastUpdatedDay === today ? Number(tokenRow.sequence_no) || 0 : 0) + 1;

    const [orderIns] = await conn.query(
      `INSERT INTO orders
         (delivery_type, customer_type, customer_id, table_id, status, token_no, payment_status,
          tenant_id, created_by, outlet_id, order_type, source, notes, business_date, shift_id,
          cash_session_id, client_request_id, packing_charge, apply_packing_charge)
       VALUES (?, ?, ?, ?, 'created', ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        delivery_type,
        customer_type,
        customer_id,
        table_id,
        tokenNo,
        tenantId,
        username,
        outlet_id,
        order_type,
        source,
        notes,
        businessDate,
        shift_id,
        cash_session_id,
        client_request_id,
        packingChargeMinor / 100,
        payload.apply_packing_charge === false ? 0 : 1,
      ]
    );
    const orderId = orderIns.insertId;

    await conn.query(
      `INSERT INTO token_sequences (sequence_no, last_updated, tenant_id)
       VALUES (?, NOW(), ?)
       ON DUPLICATE KEY UPDATE sequence_no = VALUES(sequence_no),
                               last_updated = VALUES(last_updated)`,
      [tokenNo, tenantId]
    );

    const itemRows = lines.map((line, index) => {
      const evaluated = evaluation.lines[index];
      const gstLine = gstResult.lines[index];
      return {
        item_id: line.item_id,
        variant_id: line.variant?.id ?? null,
        price: line.unit_price_minor / 100,
        quantity: line.quantity,
        notes: line.cartItem?.notes ?? null,
        addons_ids: line.cartItem?.addons_ids ?? [],
        line_discount_amount: evaluated.discount_minor / 100,
        tax_amount: gstLine.tax_minor / 100,
        tax_rate: line.tax_rate,
        tax_type: line.tax_type,
        is_complimentary: evaluated.is_complimentary,
        seat_number: line.cartItem?.seat_number ?? null,
      };
    });
    await orderService.insertOrderItemsDB(conn, tenantId, orderId, itemRows);

    /* the discounts are recorded against the order */
    for (const applied of evaluation.applied) {
      /* a payment method discount has no `discounts` row — it is recorded
         with its own id in the order event instead */
      const isMethodDiscount = applied.scope === "payment_type";
      /* a coupon has no `discounts` row either — it is recorded with its
         coupon id and linked from `coupon_redemptions` below */
      const isCouponDiscount =
        couponDiscount && String(applied.discount_id) === String(couponDiscount.id);
      /* a discount that needs approval can only get this far when a manager
         approved it with a reason (MON-06), so the approver is always known */
      const approvedAt = new Date();
      const [discountInsert] = await conn.query(
        `INSERT INTO order_discounts
           (order_id, order_item_id, invoice_id, discount_id, coupon_id, reason_id, type, value,
            discount_amount, approved_by, approved_at, created_by, tenant_id, line_allocations)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          null,
          invoice.id,
          isMethodDiscount || isCouponDiscount ? null : applied.discount_id,
          isCouponDiscount ? Number(coupon.id) : null,
          reason_id,
          applied.type,
          applied.value,
          money.toMajor(applied.amount_minor),
          username,
          approvedAt,
          username,
          tenantId,
          JSON.stringify([
            ...(applied.allocations || []),
            ...(isMethodDiscount
              ? [{ payment_method_discount_id: applied.discount_id, amount_minor: applied.amount_minor }]
              : []),
          ]),
        ]
      );

      if (applied.needs_approval) {
        /* auditable record of the manager's sign-off */
        await conn.query(
          `INSERT INTO discount_approvals
             (tenant_id, order_id, invoice_id, order_discount_id, discount_id, reason_id,
              requested_amount, status, requested_by, approved_by, approved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)`,
          [
            tenantId,
            orderId,
            invoice.id,
            discountInsert.insertId,
            isMethodDiscount ? null : applied.discount_id,
            reason_id,
            money.toMajor(applied.amount_minor),
            username,
            username,
            approvedAt,
          ]
        );
      }
    }

    await conn.query(`UPDATE orders SET discount_total = ? WHERE id = ? AND tenant_id = ?`, [
      discountMinor / 100,
      orderId,
      tenantId,
    ]);

    /* coupon redemption: lock the coupon row and consume one use *inside*
       the checkout transaction, so two concurrent checkouts cannot both
       pass the usage limit (mirrors coupon.service.redeemCouponDB). */
    if (coupon) {
      const couponApplied = evaluation.applied.find(
        (a) => String(a.discount_id) === String(couponDiscount.id)
      );
      const couponAmountMinor = couponApplied ? Number(couponApplied.amount_minor) || 0 : 0;
      if (couponAmountMinor <= 0) {
        throw AppError.badRequest("COUPON_NO_EFFECT", "The coupon cannot be applied to this order");
      }
      const [lockedCoupon] = await conn.query(
        `SELECT * FROM coupons WHERE id = ? AND tenant_id = ? FOR UPDATE`,
        [Number(coupon.id), tenantId]
      );
      const locked = lockedCoupon[0];
      if (!locked) throw AppError.notFound("COUPON_NOT_FOUND", "Coupon not found");
      if (
        locked.usage_limit !== null &&
        locked.usage_limit !== undefined &&
        Number(locked.used_count || 0) >= Number(locked.usage_limit)
      ) {
        throw AppError.badRequest("COUPON_LIMIT_REACHED", "Coupon usage limit reached");
      }
      /* Re-check the per-customer limits inside the transaction: the
         pre-transaction validation cannot see a redemption committed by a
         concurrent checkout, so without this lock-time recount two
         checkouts could both pass a per_user_limit of 1. */
      const lockedNeedsPhone =
        (locked.per_user_limit !== null &&
          locked.per_user_limit !== undefined &&
          locked.per_user_limit !== "") ||
        locked.first_order_only === true ||
        locked.first_order_only === 1 ||
        locked.first_order_only === "1" ||
        locked.first_order_only === "true";
      if (lockedNeedsPhone) {
        const phone = customerPhone ? String(customerPhone).trim() : "";
        if (!phone) {
          throw AppError.badRequest(
            "COUPON_CUSTOMER_REQUIRED",
            "Customer phone is required for this coupon"
          );
        }
        const [perUserRows] = await conn.query(
          `SELECT COUNT(*) AS total FROM coupon_redemptions WHERE tenant_id = ? AND coupon_id = ? AND customer_phone = ?`,
          [tenantId, Number(locked.id), phone]
        );
        const perUserCount = Number(perUserRows[0]?.total || 0);
        if (
          locked.per_user_limit !== null &&
          locked.per_user_limit !== undefined &&
          locked.per_user_limit !== "" &&
          perUserCount >= Number(locked.per_user_limit)
        ) {
          throw AppError.badRequest(
            "COUPON_PER_USER_LIMIT",
            "Coupon per-customer limit reached"
          );
        }
        if (
          (locked.first_order_only === true ||
            locked.first_order_only === 1 ||
            locked.first_order_only === "1" ||
            locked.first_order_only === "true") &&
          perUserCount > 0
        ) {
          throw AppError.badRequest(
            "COUPON_FIRST_ORDER_ONLY",
            "Coupon can only be used on the first order"
          );
        }
      }
      await conn.query(
        `INSERT INTO coupon_redemptions (coupon_id, order_id, invoice_id, customer_phone, discount_amount, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          Number(coupon.id),
          orderId,
          invoice.id,
          customerPhone,
          money.toMajor(couponAmountMinor),
          tenantId,
        ]
      );
      await conn.query(`UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND tenant_id = ?`, [
        Number(coupon.id),
        tenantId,
      ]);
    }

    /* stock */
    await applyInventoryDeduction(conn, tenantId, cart, { invoiceId: invoice.id, username, allowNegative });

    /* Attach the invoice BEFORE the payments are recorded. The payment ->
       order status sync resolves the amount due through `orders.invoice_id`,
       so linking it afterwards made the total look like zero and classified
       even a full tender as `partial`. */
    await conn.query(
      `UPDATE orders SET invoice_id = ? WHERE id = ? AND tenant_id = ?`,
      [invoice.id, orderId, tenantId]
    );

    /* ---- prepaid tenders: covers + reservation deposits ----------------- */
    /* Money the guest already paid (door cover, reservation deposit) is
       applied here, inside the transaction, and reduces the amount still
       due. Covers settle through the payment service exactly like any other
       tender (same as cover.service.redeemCoverDB); deposits are marked
       `applied` (same as deposit.service.reconcileOrderDepositsDB). */
    const recordedPayments = [];
    let coverAppliedMinor = 0;
    let depositAppliedMinor = 0;

    if (coverCode) {
      const coverService = require("./cover.service");
      const [coverRows] = await conn.query(
        `SELECT * FROM covers WHERE tenant_id = ? AND code = ? FOR UPDATE`,
        [tenantId, String(coverCode).toUpperCase()]
      );
      const cover = coverRows[0];
      if (!cover) throw AppError.notFound("COVER_NOT_FOUND", "Cover not found");
      if (!["active", "partially_redeemed"].includes(cover.status)) {
        throw AppError.conflict("COVER_NOT_REDEEMABLE", "This cover can no longer be redeemed");
      }
      const remainingMinor = Math.round(Number(cover.remaining || 0) * 100);
      const redemption = coverService.computeRedemption({ remainingMinor, dueMinor: totalMinor });
      if (redemption.applied_minor <= 0) {
        throw AppError.unprocessable("NOTHING_TO_REDEEM", "The due amount is zero");
      }
      const coverPayment = await paymentService.createPaymentDB(tenantId, {
        conn,
        invoice_id: invoice.id,
        order_id: orderId,
        payment_method_id: null,
        amount_minor: redemption.applied_minor,
        status: "captured",
        username,
        idempotency_key: `cover_redeem:${cover.id}:${invoice.id}`,
      });
      const coverPaymentId = coverPayment?.payment?.id ?? null;
      const nextRemainingMinor = remainingMinor - redemption.applied_minor;
      const nextStatus = nextRemainingMinor === 0 ? "redeemed" : "partially_redeemed";
      await conn.query(
        `INSERT INTO cover_redemptions
           (tenant_id, cover_id, invoice_id, order_id, payment_id, amount, redeemed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [tenantId, cover.id, invoice.id, orderId, coverPaymentId, redemption.applied_minor / 100, username]
      );
      await conn.query(
        `UPDATE covers SET remaining = ?, status = ? WHERE id = ? AND tenant_id = ?`,
        [nextRemainingMinor / 100, nextStatus, cover.id, tenantId]
      );
      if (coverPayment?.payment) recordedPayments.push(coverPayment.payment);
      coverAppliedMinor = redemption.applied_minor;
    }

    if (payload.apply_deposit === true && payload.reservation_id) {
      const depositService = require("./deposit.service");
      const [depRows] = await conn.query(
        `SELECT * FROM order_deposits WHERE tenant_id = ? AND reservation_id = ? AND status = 'held' FOR UPDATE`,
        [tenantId, Number(payload.reservation_id)]
      );
      /* depRows is the mysql2 result array itself; depRows[0] used to
         keep only the first deposit and silently drop the rest. */
      const held = depRows || [];
      const plan = depositService.reconcileDeposits(held, totalMinor);
      for (const id of plan.applied_ids) {
        await conn.query(
          `UPDATE order_deposits SET status = 'applied', applied_at = NOW() WHERE id = ? AND tenant_id = ?`,
          [id, tenantId]
        );
      }
      await conn.query(
        `UPDATE order_deposits SET order_id = ? WHERE tenant_id = ? AND reservation_id = ? AND order_id IS NULL`,
        [orderId, tenantId, Number(payload.reservation_id)]
      );
      depositAppliedMinor = plan.applied_minor;
      if (depositAppliedMinor > 0) {
        await conn.query(
          `UPDATE orders SET deposit_total = COALESCE(deposit_total, 0) + ? WHERE id = ? AND tenant_id = ?`,
          [money.toMajor(depositAppliedMinor), orderId, tenantId]
        );
      }
    }

    /* the payments */
    /* A payment with no amount settles the remainder. The register no longer
       sends a client-computed total, and a split tender still sends explicit
       amounts; either way the server derives what is due. */
    let outstandingMinor = totalMinor - coverAppliedMinor - depositAppliedMinor;
    if (outstandingMinor < 0) outstandingMinor = 0;
    for (const payment of tender) {
      const omitted =
        payment.amount_minor === undefined ||
        payment.amount_minor === null ||
        payment.amount_minor === "";
      const amountMinor = omitted
        ? Math.max(0, outstandingMinor)
        : Math.max(0, Math.round(Number(payment.amount_minor) || 0));
      outstandingMinor -= amountMinor;

      const result = await paymentService.createPaymentDB(tenantId, {
        conn,
        invoice_id: invoice.id,
        order_id: orderId,
        payment_method_id: payment.payment_method_id ? Number(payment.payment_method_id) : null,
        amount_minor: amountMinor,
        tip_minor: Number(payment.tip_minor) || 0,
        change_minor: Number(payment.change_minor) || 0,
        status: payment.status || null,
        idempotency_key: payment.idempotency_key || null,
        username,
      });
      recordedPayments.push(result.payment);
    }

    if (recordedPayments.length) {
      /* `payment_status` is derived from the payments that were actually
         captured — it is never asserted here. A 1-rupee tender on a
         1000-rupee bill must leave the order `partial`, not `paid`, and the
         order is only completed when the bill is settled in full. */
      const paymentStatus = await paymentService.syncOrderPaymentStatus(conn, tenantId, orderId);

      if (paymentStatus === "paid") {
        await conn.query(
          `UPDATE orders SET status = 'completed', completed_at = NOW() WHERE id = ? AND tenant_id = ?`,
          [orderId, tenantId]
        );
      }
    } else if (
      totalMinor > 0 &&
      coverAppliedMinor + depositAppliedMinor >= totalMinor
    ) {
      /* a bill settled entirely by prepaid tenders (e.g. a reservation
         deposit) has no new tender rows. Re-derive via the sync helper;
         syncOrderPaymentStatus already writes the derived status. */
      const paymentStatus = await paymentService.syncOrderPaymentStatus(conn, tenantId, orderId);
      if (paymentStatus === "paid") {
        await conn.query(
          `UPDATE orders SET status = 'completed', completed_at = NOW() WHERE id = ? AND tenant_id = ?`,
          [orderId, tenantId]
        );
      }
    }

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, after_data)
       VALUES (?, ?, ?, 'order.checked_out', ?, ?)`,
      [
        tenantId,
        orderId,
        invoice.id,
        username,
        JSON.stringify({
          total_minor: totalMinor,
          discount_minor: discountMinor,
          tax_minor: taxMinor,
          payments: recordedPayments.map((p) => ({
            id: p.id,
            status: p.status,
            amount_minor: Math.round(Number(p.amount || 0) * 100),
          })),
        }),
      ]
    );

    /* FEA-01: one audit event per sale, on the same transaction, so a
       rolled-back bill never leaves an audit trail behind. audit.record
       never throws, so this cannot break the sale. */
    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "order",
        entity_id: orderId,
        summary: `POS sale ${invoice.bill_number || ""} total ${totalMinor} paisa`.trim(),
        after: {
          invoice_id: invoice.id,
          bill_number: invoice.bill_number,
          sub_total_minor: subTotalMinor,
          tax_minor: taxMinor,
          total_minor: totalMinor,
        },
        meta: { client_request_id: client_request_id || null },
      },
      { tenant_id: tenantId, username },
      conn
    );

    return {
      idempotent: false,
      orderId,
      tokenNo,
      invoiceId: invoice.id,
      billNumber: invoice.bill_number,
      totals: {
        sub_total_minor: subTotalMinor,
        discount_minor: discountMinor,
        tax_minor: taxMinor,
        service_charge_minor: serviceChargeMinor,
        packing_charge_minor: packingChargeMinor,
        total_minor: totalMinor,
        cover_applied_minor: coverAppliedMinor,
        deposit_applied_minor: depositAppliedMinor,
        prepaid_applied_minor: coverAppliedMinor + depositAppliedMinor,
        due_minor: Math.max(0, totalMinor - coverAppliedMinor - depositAppliedMinor),
      },
      gst: {
        cgst_minor: gstResult.totals.cgst_minor,
        sgst_minor: gstResult.totals.sgst_minor,
        igst_minor: gstResult.totals.igst_minor,
        cess_minor: gstResult.totals.cess_minor,
        tax_payable_by: gstResult.tax_payable_by,
      },
      discounts: {
        applied: evaluation.applied,
        rejected: evaluation.rejected,
        needs_approval: evaluation.needs_approval,
      },
      payments: recordedPayments,
    };
  }).catch(async (error) => {
    if (isDuplicateClientRequest(error, client_request_id)) {
      const existing = await queryOne(
        `SELECT id, invoice_id, token_no FROM orders WHERE tenant_id = ? AND client_request_id = ? LIMIT 1`,
        [tenantId, client_request_id]
      );
      if (existing) {
        return {
          idempotent: true,
          orderId: existing.id,
          tokenNo: existing.token_no ?? null,
          invoiceId: existing.invoice_id,
        };
      }
    }
    throw error;
  });
};

/* Exposed for the inventory regression test: the deduction is a pure function of
   the cart plus the database, so it can be exercised without a checkout. */
exports.applyInventoryDeduction = applyInventoryDeduction;


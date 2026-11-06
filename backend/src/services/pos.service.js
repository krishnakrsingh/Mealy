const { getMySqlPromiseConnection } = require("../config/mysql.db")
const { withTransaction, query } = require("../db/pool");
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

/**
 * Manager approval gate for discounts (MON-06).
 *
 * A discount that needs approval is never quietly applied and billed:
 * a cashier is refused with `DISCOUNT_APPROVAL_REQUIRED`; a manager must
 * approve with a reason, and the approver is recorded on the order rows.
 * A non-manager's combined *manual* discounts are capped per role.
 */
function assertDiscountApproval(evaluation, context = {}) {
  const {
    isManager = false,
    discountIds = [],
    reasonId = null,
    cashierCapPercent = Number(process.env.CASHIER_MAX_DISCOUNT_PERCENT ?? 10),
  } = context;

  const manualIds = new Set((discountIds || []).map(String));
  const applied = evaluation?.applied || [];

  const needsApproval = applied.filter((a) => a.needs_approval);
  if (needsApproval.length) {
    if (!isManager) {
      throw AppError.forbidden(
        "DISCOUNT_APPROVAL_REQUIRED",
        "This discount requires a manager. Please ask a manager to approve it."
      );
    }
    if (!reasonId) {
      throw AppError.badRequest(
        "DISCOUNT_REASON_REQUIRED",
        "A manager-approved discount must carry a reason."
      );
    }
  }

  if (!isManager && Number.isFinite(cashierCapPercent) && cashierCapPercent >= 0) {
    const manualMinor = applied
      .filter((a) => manualIds.has(String(a.discount_id)))
      .reduce((sum, a) => sum + (a.amount_minor || 0), 0);
    const grossMinor = Number(evaluation?.totals?.gross_minor) || 0;
    const capMinor = Math.round((grossMinor * cashierCapPercent) / 100);
    if (manualMinor > capMinor) {
      throw AppError.forbidden(
        "DISCOUNT_EXCEEDS_CASHIER_CAP",
        `A cashier may not apply more than ${cashierCapPercent}% of the bill as a manual discount`
      );
    }
  }
}

/* Exposed so the gateway / kiosk / sync paths share one gate. */
exports.assertDiscountApproval = assertDiscountApproval;

/**
 * The payment method the guest settles with.
 *
 * A split bill can use several methods; the payment method discounts are
 * evaluated against the first (primary) method of the tender.
 *
 * @param {Array} payments
 * @returns {number|null}
 */
function resolveChosenPaymentMethodId(payments) {
  const list = Array.isArray(payments) ? payments : [];
  for (const payment of list) {
    const id = Number(payment?.payment_method_id);
    if (Number.isInteger(id) && id > 0) return id;
  }
  return null;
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
 * Coerce an untrusted list of ids into a safe list of positive integers so it
 * can be bound with `?` placeholders instead of being concatenated into SQL.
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
    const variantPrice = new Map();
    if (variantIds.length) {
      const variantPlaceholders = variantIds.map(() => "?").join(",");
      const [variantRows] = await conn.query(
        `SELECT id, price FROM menu_item_variants WHERE tenant_id = ? AND id IN (${variantPlaceholders})`,
        [tenantId, ...variantIds]
      );
      for (const row of variantRows) variantPrice.set(Number(row.id), Number(row.price) || 0);
    }

    const pricedCart = (cartItems || []).map((item) => {
      const id = Number(item.id ?? item.item_id);
      if (!menuPrice.has(id)) {
        throw AppError.badRequest("MENU_ITEM_NOT_FOUND", `Menu item ${id} does not exist`);
      }
      const variantId = item.variant_id ? Number(item.variant_id) : null;
      if (variantId) {
        if (!variantPrice.has(variantId)) {
          throw AppError.badRequest("VARIANT_NOT_FOUND", `Variant ${variantId} does not exist`);
        }
        return { ...item, id, price: variantPrice.get(variantId) };
      }
      return { ...item, id, price: menuPrice.get(id) };
    });

    // step 1: get current token no. from table token_sequences
    // if no data found give 0
    let tokenNo = 0;

    const [tokenSequence] = await conn.query("SELECT sequence_no, DATE(last_updated) as last_updated, DATE(NOW()) as todays_date FROM token_sequences WHERE tenant_id = ? LIMIT 1 FOR UPDATE", [tenantId]);
    tokenNo = tokenSequence[0]?.sequence_no || 0;
    const tokenLastUpdated = tokenSequence[0]?.last_updated ? new Date(tokenSequence[0]?.last_updated).toISOString().substring(0, 10) : new Date().toISOString().substring(0,10);

    const today = new Date(tokenSequence[0]?.todays_date || Date.now()).toISOString().substring(0,10);

    console.log(tokenLastUpdated, today);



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
    await conn.rollback();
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

/* ==========================================================================
 * POS init payload (agent B2).
 *
 * The payload of the POS screen carries the POS profile of the terminal and
 * the payment methods that the profile allows, so the cashier is never
 * offered a method the terminal may not use.
 *
 * When `base` is given the payload is enriched in place — the caller already
 * loaded the menu — otherwise the whole payload is loaded here.
 * ======================================================================== */

exports.getPOSInitDataDB = async (tenantId, options = {}) => {
  const { profileId = null, outletId = null, base = null } = options || {};

  const posProfileService = require("./pos_profile.service");
  const effective = await posProfileService.getAllowedPaymentMethods(profileId, tenantId);

  let payload = base;

  if (!payload) {
    const settingsService = require("./settings.service");
    const menuItemService = require("./menu_item.service");
    const printerService = require("./printer.service");

    const [categories, paymentTypes, printSettings, storeSettings, storeTables, serviceCharge, printerConfigs] =
      await Promise.all([
        settingsService.getCategoriesDB(tenantId),
        settingsService.getPaymentTypesDB(true, tenantId),
        settingsService.getPrintSettingDB(tenantId),
        settingsService.getStoreSettingDB(tenantId),
        settingsService.getStoreTablesDB(tenantId),
        settingsService.getServiceChargeDB(tenantId),
        printerService.getPrinterConfigsDB(tenantId),
      ]);

    const [menuItems, addons, variants, recipeItems] = await Promise.all([
      menuItemService.getAllMenuItemsDB(tenantId),
      menuItemService.getAllAddonsDB(tenantId),
      menuItemService.getAllVariantsDB(tenantId),
      menuItemService.getAllRecipeItemsDB(tenantId),
    ]);

    const formattedMenuItems = menuItems.map((item) => ({
      ...item,
      addons: addons.filter((addon) => addon.item_id == item.id),
      variants: variants.filter((variant) => variant.item_id == item.id),
      recipeItems: recipeItems.filter((recipeItem) => recipeItem.menu_item_id == item.id),
    }));

    payload = {
      categories,
      paymentTypes,
      printSettings,
      storeSettings,
      storeTables,
      menuItems: formattedMenuItems,
      serviceCharge,
      printerConfigs,
    };
  }

  return {
    ...payload,
    pos_profile: effective.profile,
    allowed_payment_methods: effective.allowed_payment_methods,
    allow_refunds: effective.allow_refunds,
    print_format: effective.print_format,
    allow_negative_stock: effective.allow_negative_stock,
    outlet_id: outletId ?? effective.profile?.outlet_id ?? null,
  };
};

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

  if (!Array.isArray(cart) || cart.length === 0) {
    throw AppError.badRequest("CART_EMPTY", "The cart is empty");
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
    const { queryOne } = require("../db/pool");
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
    const unitPrice = variant ? Number(variant.price) : Number(menu.price);
    const tax = menu.tax_id ? taxMap.get(Number(menu.tax_id)) : null;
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
      unit_price_minor: money.toMinor(unitPrice),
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
    const { queryOne } = require("../db/pool");
    reason = await queryOne(`SELECT * FROM discount_reasons WHERE id = ? AND tenant_id = ?`, [
      reason_id,
      tenantId,
    ]);
    if (!reason) throw AppError.notFound("REASON_NOT_FOUND", "Discount reason not found");
  }

  const manualIds = discount_ids.map(String);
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
    ],
    now: new Date(),
    context: {
      isManager: Boolean(is_manager),
      reason,
      manualDiscountIds: manualIds,
    },
  });

  assertDiscountApproval(evaluation, {
    isManager: is_manager,
    discountIds: discount_ids,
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
    gst_inclusive: gst?.inclusive === true,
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
    inclusive: gst?.inclusive === true,
    interState: gst?.inter_state === true,
    scheme: gst?.scheme || "regular",
    compositionRate: gst?.composition_rate ?? null,
    operatorSupplyLineIds: gst?.operator_supply_line_ids || [],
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
    const { queryOne } = require("../db/pool");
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
      /* a discount that needs approval can only get this far when a manager
         approved it with a reason (MON-06), so the approver is always known */
      const approvedAt = new Date();
      const [discountInsert] = await conn.query(
        `INSERT INTO order_discounts
           (order_id, order_item_id, invoice_id, discount_id, coupon_id, reason_id, type, value,
            discount_amount, approved_by, approved_at, created_by, tenant_id, line_allocations)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId,
          null,
          invoice.id,
          isMethodDiscount ? null : applied.discount_id,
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

    /* the payments */
    const recordedPayments = [];
    /* A payment with no amount settles the remainder. The register no longer
       sends a client-computed total, and a split tender still sends explicit
       amounts; either way the server derives what is due. */
    let outstandingMinor = totalMinor;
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
  });
};

/* ==========================================================================
 * The POS bootstrap payload.
 *
 * The register needs three things on top of the plain data: the menus that
 * are served right now (breakfast / lunch / dinner), the brand palette of the
 * tenant and the switches of the channels (waiter mode, kiosk mode, touch
 * mode). Everything is resolved on the server so the register never guesses.
 * ======================================================================== */

/**
 * The channel extension of the POS bootstrap.
 *
 * @param {number} tenantId
 * @param {{at?: Date, outletId?: number}} [opts]
 * @returns {Promise<{menus:object[], menuItems:object[], channels:object, branding:object, modes:object}>}
 */
exports.getPOSChannelsDB = async (tenantId, { at = new Date(), outletId = 0 } = {}) => {
  // Required lazily: the channel services use the POS service themselves.
  const menuChannel = require("./menu_channel.service");
  const branding = require("./branding.service");

  const [active, settings, brand, allMenus] = await Promise.all([
    menuChannel.resolveActiveMenus(tenantId, at),
    menuChannel.getChannelSettingsDB(tenantId, outletId),
    branding.getBrandingDB(tenantId, outletId),
    menuChannel.listMenusDB(tenantId, { includeInactive: false }),
  ]);

  // The dishes of every menu, so the register can offer the menus that are
  // not served right now as well.
  const menuItemsByMenu = {};
  for (const menu of allMenus) {
    const items = await menuChannel.listMenuItemsDB(tenantId, menu.id);
    menuItemsByMenu[menu.id] = items
      .filter((item) => item.is_active && item.is_available)
      .map((item) => Number(item.menu_item_id));
  }

  const modes = {
    waiter: settings.waiter_mode === 1,
    kiosk: settings.kiosk_mode === 1,
    touch: settings.touch_mode === 1,
  };

  return {
    menus: active.menus,
    allMenus,
    menuItems: active.items,
    menuItemsByMenu,
    channels: {
      waiter_mode: settings.waiter_mode,
      kiosk_mode: settings.kiosk_mode,
      touch_mode: settings.touch_mode,
      kiosk_session_ttl_minutes: settings.kiosk_session_ttl_minutes,
      kiosk_idle_timeout_seconds: settings.kiosk_idle_timeout_seconds,
      takeaway_menu_id: settings.takeaway_menu_id,
      takeaway_packing_charge: settings.takeaway_packing_charge,
    },
    branding: brand,
    modes,
  };
};

/**
 * The complete bootstrap payload of the register.
 *
 * It is the payload of `GET /pos/init` plus the channel extension.
 *
 * @param {number} tenantId
 * @param {{at?: Date, outletId?: number}} [opts]
 * @returns {Promise<object>}
 */
exports.getPOSInitDataDB = async (tenantId, opts = {}) => {
  // Required lazily to keep the module graph free of cycles.
  const {
    getCategoriesDB,
    getPaymentTypesDB,
    getPrintSettingDB,
    getStoreSettingDB,
    getStoreTablesDB,
    getServiceChargeDB,
  } = require("./settings.service");
  const {
    getAllMenuItemsDB,
    getAllAddonsDB,
    getAllVariantsDB,
  } = require("./menu_item.service");
  const { getPrinterConfigsDB } = require("./printer.service");

  const [
    categories,
    paymentTypes,
    printSettings,
    storeSettings,
    storeTables,
    serviceCharge,
    printerConfigs,
  ] = await Promise.all([
    getCategoriesDB(tenantId),
    getPaymentTypesDB(true, tenantId),
    getPrintSettingDB(tenantId),
    getStoreSettingDB(tenantId),
    getStoreTablesDB(tenantId),
    getServiceChargeDB(tenantId),
    getPrinterConfigsDB(tenantId),
  ]);

  const [menuItems, addons, variants] = await Promise.all([
    getAllMenuItemsDB(tenantId),
    getAllAddonsDB(tenantId),
    getAllVariantsDB(tenantId),
  ]);

  const formattedMenuItems = menuItems.map((item) => {
    const itemAddons = addons.filter((addon) => addon.item_id == item.id);
    const itemVariants = variants.filter(
      (variant) => variant.item_id == item.id
    );

    /* Recipes and cost prices are terminal-internal: the snapshot never
       ships them to a terminal. */
    const { recipeItems, net_price, ...itemTill } = item;

    return {
      ...itemTill,
      addons: [...itemAddons],
      variants: [...itemVariants],
    };
  });

  const channels = await exports.getPOSChannelsDB(tenantId, opts);

  return {
    categories,
    paymentTypes,
    printSettings,
    storeSettings,
    storeTables,
    menuItems: formattedMenuItems,
    serviceCharge,
    printerConfigs,
    ...channels,
  };
};

/* Exposed for the inventory regression test: the deduction is a pure function of
   the cart plus the database, so it can be exercised without a checkout. */
exports.applyInventoryDeduction = applyInventoryDeduction;


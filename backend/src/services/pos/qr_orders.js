"use strict";

/**
 * POS QR-order queue helpers (count, list, update status, cancel all).
 * Extracted from pos.service.js.
 */

const { getMySqlPromiseConnection } = require("../../config/mysql.db");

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


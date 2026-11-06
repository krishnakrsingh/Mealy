/**
 * Table groups: join tables together, dissolve them and move the orders of a
 * table to another table (merge / split / transfer).
 *
 * Every change is written to `order_events` so the audit trail of an order
 * explains why its items moved.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");
const tableService = require("./table.service");

const OPEN_ORDER_STATUSES = tableService.OPEN_ORDER_STATUSES;

/**
 * Which tables are absorbed by a merge?
 * @param {{primaryTableId:number, tables:Array<{id:number}>}} input
 * @returns {{primaryTableId:number, absorbed:number[]}}
 */
function planMerge({ primaryTableId, tables = [] }) {
  const primary = Number(primaryTableId);
  const absorbed = tables
    .map((t) => Number(t.id))
    .filter((id) => Number.isFinite(id) && id !== primary);
  return { primaryTableId: primary, absorbed };
}

/**
 * Which items move when a table is split off again?
 * @param {{items:Array<{id:number,from_table_id?:number}>, tableId:number}} input
 * @returns {number[]} the item ids that belong to the table
 */
function planSplit({ items = [], tableId }) {
  const target = Number(tableId);
  return items
    .filter((item) => Number(item.from_table_id) === target)
    .map((item) => Number(item.id))
    .filter(Boolean);
}

/**
 * Write an order event.
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {object} entry
 */
async function recordOrderEvent(conn, tenantId, entry) {
  await conn.query(
    `INSERT INTO order_events
       (tenant_id, order_id, event_type, actor, reason, before_data, after_data)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      entry.orderId ?? null,
      entry.eventType,
      entry.actor ?? null,
      entry.reason ?? null,
      entry.before ? JSON.stringify(entry.before) : null,
      entry.after ? JSON.stringify(entry.after) : null,
    ]
  );
}

/**
 * List the active table groups of a tenant.
 * @param {number} tenantId
 */
async function listGroups(tenantId) {
  const groups = await query(
    `SELECT id, tenant_id, name, primary_table_id, is_active, created_by, created_at
       FROM table_groups
      WHERE tenant_id = ? AND is_active = 1
      ORDER BY id DESC`,
    [tenantId]
  );

  if (!groups.length) return [];

  const members = await query(
    `SELECT gm.table_group_id, gm.table_id, st.table_title, st.status, st.seating_capacity
       FROM table_group_members gm
       LEFT JOIN store_tables st ON st.id = gm.table_id AND st.tenant_id = gm.tenant_id
      WHERE gm.tenant_id = ?
      ORDER BY gm.id ASC`,
    [tenantId]
  );

  const byGroup = new Map();
  for (const member of members) {
    const key = Number(member.table_group_id);
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push({
      table_id: Number(member.table_id),
      table_title: member.table_title,
      status: member.status,
      seating_capacity:
        member.seating_capacity === null ? null : Number(member.seating_capacity),
    });
  }

  return groups.map((group) => ({
    ...group,
    id: Number(group.id),
    primary_table_id:
      group.primary_table_id === null ? null : Number(group.primary_table_id),
    is_active: Number(group.is_active ?? 1),
    tables: byGroup.get(Number(group.id)) || [],
  }));
}

/**
 * @param {number} tenantId
 * @param {number} groupId
 */
async function getGroup(tenantId, groupId) {
  const groups = await listGroups(tenantId);
  const group = groups.find((g) => g.id === Number(groupId));
  if (!group) throw AppError.notFound("TABLE_GROUP_NOT_FOUND", "Table group not found");
  return group;
}

/**
 * Join tables into a group.
 * @param {number} tenantId
 * @param {{name?:string, table_ids:number[], primary_table_id?:number, created_by?:string}} payload
 */
async function createGroup(tenantId, payload = {}) {
  const tableIds = Array.from(
    new Set((payload.table_ids || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))
  );
  if (tableIds.length < 2) {
    throw AppError.badRequest(
      "TABLE_GROUP_TOO_SMALL",
      "A table group needs at least two tables"
    );
  }

  const owned = await query(
    `SELECT id FROM store_tables WHERE tenant_id = ? AND id IN (${tableIds.map(() => "?").join(",")})`,
    [tenantId, ...tableIds]
  );
  if (owned.length !== tableIds.length) {
    throw AppError.badRequest("TABLE_NOT_FOUND", "One of the tables does not exist");
  }

  const primaryTableId = Number(payload.primary_table_id || tableIds[0]);
  if (!tableIds.includes(primaryTableId)) {
    throw AppError.badRequest(
      "PRIMARY_TABLE_NOT_IN_GROUP",
      "The primary table must be part of the group"
    );
  }

  const groupId = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO table_groups (tenant_id, name, primary_table_id, is_active, created_by)
       VALUES (?, ?, ?, 1, ?)`,
      [
        tenantId,
        payload.name ? String(payload.name).trim() : null,
        primaryTableId,
        payload.created_by ?? null,
      ]
    );
    const newId = Number(result.insertId);

    for (const tableId of tableIds) {
      await conn.query(
        `INSERT INTO table_group_members (table_group_id, table_id, tenant_id)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE table_id = VALUES(table_id)`,
        [newId, tableId, tenantId]
      );
    }

    return newId;
  });

  events.emit("table_group.created", {
    tenant_id: tenantId,
    group_id: groupId,
    table_ids: tableIds,
  });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "table_group",
      entity_id: groupId,
      summary: `Table group created with ${tableIds.length} tables`,
      meta: { table_ids: tableIds },
    },
    { tenant_id: tenantId }
  );

  return getGroup(tenantId, groupId);
}

/**
 * Dissolve a group.
 * @param {number} tenantId
 * @param {number} groupId
 */
async function dissolveGroup(tenantId, groupId) {
  await getGroup(tenantId, groupId);

  await withTransaction(async (conn) => {
    await conn.query(
      "DELETE FROM table_group_members WHERE tenant_id = ? AND table_group_id = ?",
      [tenantId, groupId]
    );
    await conn.query(
      "UPDATE table_groups SET is_active = 0 WHERE id = ? AND tenant_id = ?",
      [groupId, tenantId]
    );
  });

  events.emit("table_group.dissolved", { tenant_id: tenantId, group_id: Number(groupId) });
  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "table_group",
      entity_id: Number(groupId),
      summary: "Table group dissolved",
    },
    { tenant_id: tenantId }
  );

  return { id: Number(groupId), is_active: 0 };
}

/**
 * Merge the open orders of the given tables onto the primary table.
 *
 * The items of every open order of the secondary tables move to the open order
 * of the primary table (one is created when the primary table has none). The
 * emptied source orders are cancelled and the secondary tables are flagged as
 * merged.
 *
 * @param {number} tenantId
 * @param {{primary_table_id:number, table_ids:number[], actor?:string, reason?:string}} payload
 */
async function mergeTables(tenantId, payload = {}) {
  const primaryTableId = Number(payload.primary_table_id);
  const tableIds = Array.from(
    new Set((payload.table_ids || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))
  );
  if (!Number.isInteger(primaryTableId)) {
    throw AppError.badRequest("PRIMARY_TABLE_REQUIRED", "A primary table is required");
  }

  const { absorbed } = planMerge({ primaryTableId, tables: tableIds.map((id) => ({ id })) });
  if (!absorbed.length) {
    throw AppError.badRequest("NOTHING_TO_MERGE", "No table to merge");
  }

  const allIds = [primaryTableId, ...absorbed];
  const owned = await query(
    `SELECT id, table_title FROM store_tables
      WHERE tenant_id = ? AND id IN (${allIds.map(() => "?").join(",")})`,
    [tenantId, ...allIds]
  );
  if (owned.length !== allIds.length) {
    throw AppError.notFound("TABLE_NOT_FOUND", "One of the tables does not exist");
  }

  const result = await withTransaction(async (conn) => {
    const [primaryRows] = await conn.query(
      `SELECT id FROM orders
        WHERE tenant_id = ? AND table_id = ? AND status IN (${OPEN_ORDER_STATUSES.map(() => "?").join(",")})
        ORDER BY id ASC LIMIT 1`,
      [tenantId, primaryTableId, ...OPEN_ORDER_STATUSES]
    );

    let targetOrderId = primaryRows.length ? Number(primaryRows[0].id) : null;

    if (!targetOrderId) {
      const [created] = await conn.query(
        `INSERT INTO orders
           (delivery_type, customer_type, table_id, status, payment_status, tenant_id, created_by,
            order_type, source)
         VALUES (NULL, 'WALKIN', ?, 'created', 'pending', ?, ?, 'dine_in', 'pos')`,
        [primaryTableId, tenantId, payload.actor ?? null]
      );
      targetOrderId = Number(created.insertId);
    }

    const movedItems = [];

    for (const tableId of absorbed) {
      const [sourceOrders] = await conn.query(
        `SELECT id FROM orders
          WHERE tenant_id = ? AND table_id = ? AND status IN (${OPEN_ORDER_STATUSES.map(() => "?").join(",")})
          ORDER BY id ASC`,
        [tenantId, tableId, ...OPEN_ORDER_STATUSES]
      );

      for (const sourceOrder of sourceOrders) {
        const sourceOrderId = Number(sourceOrder.id);
        const [items] = await conn.query(
          `SELECT id, item_id, quantity, price FROM order_items
            WHERE tenant_id = ? AND order_id = ? AND status <> 'cancelled'
            ORDER BY id ASC`,
          [tenantId, sourceOrderId]
        );

        if (items.length) {
          const itemIds = items.map((item) => Number(item.id));
          await conn.query(
            `UPDATE order_items SET order_id = ? WHERE tenant_id = ? AND id IN (${itemIds.map(() => "?").join(",")})`,
            [targetOrderId, tenantId, ...itemIds]
          );

          movedItems.push(
            ...items.map((item) => ({
              order_item_id: Number(item.id),
              from_table_id: tableId,
              to_table_id: primaryTableId,
            }))
          );
        }

        await conn.query(
          `UPDATE orders
              SET status = 'cancelled', cancelled_reason = ?, cancelled_by = ?, updated_at = NOW()
            WHERE id = ? AND tenant_id = ?`,
          [
            `Merged into table ${primaryTableId}`,
            payload.actor ?? null,
            sourceOrderId,
            tenantId,
          ]
        );

        await recordOrderEvent(conn, tenantId, {
          orderId: sourceOrderId,
          eventType: "table.merged",
          actor: payload.actor ?? null,
          reason: payload.reason || "Tables merged",
          before: { table_id: tableId, status: "open" },
          after: { table_id: primaryTableId, target_order_id: targetOrderId },
        });
      }

      await conn.query(
        `UPDATE store_tables
            SET merged_into_table_id = ?, status = 'unavailable'
          WHERE id = ? AND tenant_id = ?`,
        [primaryTableId, tableId, tenantId]
      );
    }

    await recordOrderEvent(conn, tenantId, {
      orderId: targetOrderId,
      eventType: "table.merged",
      actor: payload.actor ?? null,
      reason: payload.reason || "Tables merged",
      before: { primary_table_id: primaryTableId, absorbed },
      after: { target_order_id: targetOrderId, moved_items: movedItems },
    });

    return { targetOrderId, movedItems };
  });

  events.emit("table.merged", {
    tenant_id: tenantId,
    primary_table_id: primaryTableId,
    absorbed,
    moved_items: result.movedItems.length,
  });
  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "store_table",
      entity_id: primaryTableId,
      summary: `Tables ${absorbed.join(", ")} merged into ${primaryTableId}`,
      meta: { absorbed, moved_items: result.movedItems.length },
    },
    { tenant_id: tenantId }
  );

  await tableService.deriveStatusForTable(tenantId, primaryTableId);

  return {
    primary_table_id: primaryTableId,
    absorbed,
    order_id: result.targetOrderId,
    moved_items: result.movedItems.length,
  };
}

/**
 * Split the items of a merged table back onto their own table.
 *
 * @param {number} tenantId
 * @param {{table_id:number, order_item_ids?:number[], actor?:string, reason?:string}} payload
 */
async function splitTable(tenantId, payload = {}) {
  const tableId = Number(payload.table_id);
  if (!Number.isInteger(tableId)) {
    throw AppError.badRequest("TABLE_REQUIRED", "A table is required");
  }

  const table = await queryOne(
    "SELECT id, table_title, merged_into_table_id FROM store_tables WHERE id = ? AND tenant_id = ? LIMIT 1",
    [tableId, tenantId]
  );
  if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");

  const result = await withTransaction(async (conn) => {
    const [mergeEvents] = await conn.query(
      `SELECT id, order_id, after_data
         FROM order_events
        WHERE tenant_id = ? AND event_type = 'table.merged'
        ORDER BY id DESC
        LIMIT 100`,
      [tenantId]
    );

    const candidates = [];
    for (const event of mergeEvents) {
      let after = null;
      try {
        after = event.after_data ? JSON.parse(event.after_data) : null;
      } catch (error) {
        after = null;
      }
      const moved = Array.isArray(after?.moved_items) ? after.moved_items : [];
      for (const item of moved) {
        if (Number(item.from_table_id) === tableId) {
          /* merge events record the order item as `order_item_id`, while
             planSplit expects `id` — normalise here */
          candidates.push({
            id: item.order_item_id ?? item.id,
            from_table_id: item.from_table_id,
          });
        }
      }
    }

    const explicit = Array.from(
      new Set((payload.order_item_ids || []).map(Number).filter(Boolean))
    );
    const itemIds = explicit.length
      ? explicit
      : planSplit({ items: candidates, tableId });

    if (!itemIds.length) {
      throw AppError.badRequest("NOTHING_TO_SPLIT", "There is nothing to split off this table");
    }

    const [items] = await conn.query(
      `SELECT id, order_id FROM order_items
        WHERE tenant_id = ? AND id IN (${itemIds.map(() => "?").join(",")})`,
      [tenantId, ...itemIds]
    );
    if (!items.length) throw AppError.notFound("ORDER_ITEM_NOT_FOUND", "Order item not found");

    const [created] = await conn.query(
      `INSERT INTO orders
         (delivery_type, customer_type, table_id, status, payment_status, tenant_id, created_by,
          order_type, source)
       VALUES (NULL, 'WALKIN', ?, 'created', 'pending', ?, ?, 'dine_in', 'pos')`,
      [tableId, tenantId, payload.actor ?? null]
    );
    const newOrderId = Number(created.insertId);

    await conn.query(
      `UPDATE order_items SET order_id = ? WHERE tenant_id = ? AND id IN (${itemIds.map(() => "?").join(",")})`,
      [newOrderId, tenantId, ...itemIds]
    );

    await conn.query(
      `UPDATE store_tables
          SET merged_into_table_id = NULL, status = 'ordering'
        WHERE id = ? AND tenant_id = ?`,
      [tableId, tenantId]
    );

    await recordOrderEvent(conn, tenantId, {
      orderId: newOrderId,
      eventType: "table.split",
      actor: payload.actor ?? null,
      reason: payload.reason || "Table split",
      before: { table_id: table.merged_into_table_id },
      after: { table_id: tableId, order_item_ids: itemIds, order_id: newOrderId },
    });

    return { newOrderId, itemIds };
  });

  events.emit("table.split", {
    tenant_id: tenantId,
    table_id: tableId,
    order_id: result.newOrderId,
    items: result.itemIds.length,
  });
  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "store_table",
      entity_id: tableId,
      summary: `Table ${table.table_title} split off`,
      meta: { order_id: result.newOrderId, items: result.itemIds.length },
    },
    { tenant_id: tenantId }
  );

  return {
    table_id: tableId,
    order_id: result.newOrderId,
    moved_items: result.itemIds.length,
  };
}

/**
 * Transfer whole orders from one table to another.
 *
 * @param {number} tenantId
 * @param {{from_table_id:number, to_table_id:number, order_ids?:number[], actor?:string, reason?:string}} payload
 */
async function transferOrders(tenantId, payload = {}) {
  const fromTableId = Number(payload.from_table_id);
  const toTableId = Number(payload.to_table_id);
  if (!Number.isInteger(fromTableId) || !Number.isInteger(toTableId)) {
    throw AppError.badRequest("TABLES_REQUIRED", "A source and a target table are required");
  }
  if (fromTableId === toTableId) {
    throw AppError.badRequest("SAME_TABLE", "The source and the target table are the same");
  }

  const owned = await query(
    `SELECT id FROM store_tables WHERE tenant_id = ? AND id IN (?, ?)`,
    [tenantId, fromTableId, toTableId]
  );
  if (owned.length !== 2) {
    throw AppError.notFound("TABLE_NOT_FOUND", "One of the tables does not exist");
  }

  const orderIds = Array.from(
    new Set((payload.order_ids || []).map(Number).filter(Boolean))
  );

  const moved = await withTransaction(async (conn) => {
    let ids = orderIds;

    if (!ids.length) {
      const [rows] = await conn.query(
        `SELECT id FROM orders
          WHERE tenant_id = ? AND table_id = ? AND status IN (${OPEN_ORDER_STATUSES.map(() => "?").join(",")})`,
        [tenantId, fromTableId, ...OPEN_ORDER_STATUSES]
      );
      ids = rows.map((row) => Number(row.id));
    }

    if (!ids.length) {
      throw AppError.badRequest("NOTHING_TO_TRANSFER", "There is no open order to transfer");
    }

    await conn.query(
      `UPDATE orders SET table_id = ? WHERE tenant_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
      [toTableId, tenantId, ...ids]
    );

    for (const orderId of ids) {
      await recordOrderEvent(conn, tenantId, {
        orderId,
        eventType: "table.transferred",
        actor: payload.actor ?? null,
        reason: payload.reason || "Order transferred",
        before: { table_id: fromTableId },
        after: { table_id: toTableId },
      });
    }

    return ids;
  });

  events.emit("table.transferred", {
    tenant_id: tenantId,
    from_table_id: fromTableId,
    to_table_id: toTableId,
    orders: moved.length,
  });

  return { from_table_id: fromTableId, to_table_id: toTableId, orders: moved };
}

module.exports = {
  planMerge,
  planSplit,
  recordOrderEvent,
  listGroups,
  getGroup,
  createGroup,
  dissolveGroup,
  mergeTables,
  splitTable,
  transferOrders,
};

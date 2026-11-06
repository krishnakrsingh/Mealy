/**
 * Kitchen -> waiter messaging.
 *
 * A kitchen user sends a message about an order ("delayed 15 min", "out of
 * stock — need a substitute"). The message targets the waiter who created the
 * order, or broadcasts to the whole floor (to_username NULL). The waiter sees
 * it on the orders screen and in the badge; resolving the message clears it.
 *
 * Notifications go through the shared notification service and every message
 * is mirrored into `order_events`.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

const SEVERITIES = ["info", "warning", "critical"];

/* -------------------------------------------------------------------------- *
 * Pure helpers
 * -------------------------------------------------------------------------- */

/**
 * Pure: who receives a kitchen message?
 * @param {object} input { toUsername, isBroadcast, orderCreatedBy }
 * @returns {{kind: "targeted"|"broadcast", recipients: Array<string|null>}}
 */
function resolveRecipients(input = {}) {
  if (input.isBroadcast) return { kind: "broadcast", recipients: [null] };
  const target = input.to_username || input.toUsername || input.orderCreatedBy || null;
  if (!target) return { kind: "broadcast", recipients: [null] };
  return { kind: "targeted", recipients: [target] };
}

/**
 * Pure: does a message row land in this user's badge? Broadcast messages are
 * visible to everybody on the floor; targeted ones only to the recipient.
 */
function isInboxFor(message, username) {
  if (!message || message.status !== "open") return false;
  if (Number(message.is_broadcast) === 1 || !message.to_username) return true;
  return String(message.to_username) === String(username || "");
}

/* -------------------------------------------------------------------------- *
 * DB
 * -------------------------------------------------------------------------- */

/**
 * Send a message about an order.
 * @param {number} tenantId
 * @param {object} data { order_id, batch_id, message, severity, to_username, is_broadcast, from_username }
 */
async function createMessage(tenantId, data) {
  const { withTransaction, queryOne } = db();
  const text = String(data.message || "").trim();
  if (!text) throw AppError.badRequest("MESSAGE_REQUIRED", "Message text is required");

  const severity = SEVERITIES.includes(data.severity) ? data.severity : "info";
  const isBroadcast = data.is_broadcast ? 1 : 0;

  const created = await withTransaction(async (conn) => {
    let orderCreatedBy = null;
    if (data.order_id) {
      const [orders] = await conn.query(
        `SELECT id, created_by FROM orders WHERE id = ? AND tenant_id = ?`,
        [data.order_id, tenantId]
      );
      if (!orders.length) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");
      orderCreatedBy = orders[0].created_by || null;
    }

    const targeting = resolveRecipients({
      toUsername: data.to_username || null,
      isBroadcast,
      orderCreatedBy,
    });
    const toUsername = targeting.kind === "targeted" ? targeting.recipients[0] : null;

    const [result] = await conn.query(
      `INSERT INTO kitchen_messages
         (tenant_id, order_id, batch_id, from_username, to_username, is_broadcast, severity, message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        data.order_id || null,
        data.batch_id || null,
        data.from_username || null,
        toUsername,
        isBroadcast,
        severity,
        text.slice(0, 500),
      ]
    );

    // Mirror into the order timeline.
    if (data.order_id) {
      await conn.query(
        `INSERT INTO order_events (tenant_id, order_id, event_type, actor, reason)
         VALUES (?, ?, 'kitchen_message', ?, ?)`,
        [tenantId, data.order_id, data.from_username || null, text.slice(0, 500)]
      );
    }

    const [rows] = await conn.query(`SELECT * FROM kitchen_messages WHERE id = ? AND tenant_id = ?`, [result.insertId, tenantId]);
    return { message: rows[0], toUsername, kind: targeting.kind };
  });

  // In-app notification for the targeted waiter (best effort).
  try {
    const notification = require("./notification.service");
    await notification.notify(tenantId, {
      type: "kitchen.message",
      severity: created.message.severity,
      title: "Kitchen message",
      body: created.message.message,
      recipients: created.toUsername ? [created.toUsername] : undefined,
      entityType: "order",
      entityId: data.order_id || undefined,
    });
  } catch (error) {
    console.error("[kitchen-messages] notification failed:", error.message);
  }

  return created.message;
}

/**
 * List messages.
 * @param {number} tenantId
 * @param {object} [filters] { orderId, status, username (inbox), broadcast, limit }
 */
async function listMessages(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  const clauses = ["km.tenant_id = ?"];

  if (filters.orderId) {
    clauses.push("km.order_id = ?");
    params.push(filters.orderId);
  }
  if (filters.status) {
    clauses.push("km.status = ?");
    params.push(filters.status);
  }
  if (filters.inboxFor) {
    clauses.push(
      `km.status = 'open' AND (km.is_broadcast = 1 OR km.to_username IS NULL OR km.to_username = ?)`
    );
    params.push(filters.inboxFor);
  }
  if (filters.fromMe) {
    clauses.push("km.from_username = ?");
    params.push(filters.fromMe);
  }

  const limit = Math.min(Number(filters.limit) || 100, 500);
  params.push(limit);

  return query(
    `SELECT km.*, o.token_no, o.table_id
       FROM kitchen_messages km
       LEFT JOIN orders o ON o.id = km.order_id AND o.tenant_id = km.tenant_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY km.id DESC
      LIMIT ?`,
    params
  );
}

/**
 * Open (unresolved) messages for a user's badge — broadcast + targeted.
 */
async function badgeForUser(tenantId, username) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT COUNT(*) AS count
       FROM kitchen_messages
      WHERE tenant_id = ?
        AND status = 'open'
        AND (is_broadcast = 1 OR to_username IS NULL OR to_username = ?)`,
    [tenantId, username || ""]
  );
  return { count: Number(row ? row.count : 0) };
}

/**
 * Resolve a message ("handled").
 * @param {number} tenantId
 * @param {number} messageId
 * @param {string} [actor]
 */
async function resolveMessage(tenantId, messageId, actor) {
  const { query, queryOne } = db();
  const existing = await queryOne(
    `SELECT id, status FROM kitchen_messages WHERE id = ? AND tenant_id = ?`,
    [messageId, tenantId]
  );
  if (!existing) throw AppError.notFound("KITCHEN_MESSAGE_NOT_FOUND", "Kitchen message not found");
  if (existing.status === "resolved") return existing;

  await query(
    `UPDATE kitchen_messages
        SET status = 'resolved', resolved_by = ?, resolved_at = NOW()
      WHERE id = ? AND tenant_id = ?`,
    [actor || null, messageId, tenantId]
  );
  return queryOne(`SELECT * FROM kitchen_messages WHERE id = ? AND tenant_id = ?`, [
    messageId,
    tenantId,
  ]);
}

module.exports = {
  SEVERITIES,
  resolveRecipients,
  isInboxFor,
  createMessage,
  listMessages,
  badgeForUser,
  resolveMessage,
};

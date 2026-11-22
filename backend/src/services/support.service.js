/**
 * Support desk (in-app helpdesk).
 *
 * A conversation between a tenant and the platform support team:
 *
 *   support_conversations ──< support_messages ──< support_attachments
 *
 * Every read is tenant scoped. The super-admin sees the whole queue.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/** The conversation statuses. */
const CONVERSATION_STATUSES = ["open", "pending", "resolved", "closed"];

/** The priorities. */
const PRIORITIES = ["low", "normal", "high", "urgent"];

/** Who sent a message. */
const SENDER_TYPES = ["tenant", "support"];

/**
 * The conversations of a tenant.
 *
 * @param {number|null} tenantId null = the whole platform queue
 * @param {object} [filters] { status, priority, search, limit, offset }
 */
async function listConversations(tenantId, filters = {}) {
  const where = [];
  const params = [];

  if (tenantId) {
    where.push("c.tenant_id = ?");
    params.push(tenantId);
  }
  if (filters.status) {
    where.push("c.status = ?");
    params.push(filters.status);
  }
  if (filters.priority) {
    where.push("c.priority = ?");
    params.push(filters.priority);
  }
  if (filters.search) {
    where.push("c.subject LIKE ?");
    params.push(`%${filters.search}%`);
  }

  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT c.id, c.tenant_id, c.subject, c.category, c.priority, c.status, c.assigned_to,
            c.created_by, c.last_message_at, c.created_at, c.updated_at,
            t.name AS tenant_name,
            (SELECT COUNT(*) FROM support_messages m WHERE m.conversation_id = c.id) AS message_count,
            (SELECT COUNT(*) FROM support_messages m WHERE m.conversation_id = c.id AND m.is_read = 0 AND m.sender_type = 'tenant') AS unread_count
       FROM support_conversations c
       LEFT JOIN tenants t ON t.id = c.tenant_id
       ${clause}
      ORDER BY c.last_message_at DESC, c.id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  const total = await queryOne(
    `SELECT COUNT(*) AS total FROM support_conversations c ${clause}`,
    params
  );

  return { rows, total: total ? Number(total.total || 0) : 0, limit, offset };
}

/**
 * One conversation with its messages.
 * @param {number} conversationId
 * @param {number|null} tenantId when given, the conversation must belong to it
 */
async function getConversation(conversationId, tenantId = null) {
  const conversation = await queryOne(
    `SELECT c.id, c.tenant_id, c.subject, c.category, c.priority, c.status, c.assigned_to,
            c.created_by, c.last_message_at, c.created_at, c.updated_at, t.name AS tenant_name
       FROM support_conversations c
       LEFT JOIN tenants t ON t.id = c.tenant_id
      WHERE c.id = ? LIMIT 1`,
    [conversationId]
  );
  if (!conversation) throw AppError.notFound("CONVERSATION_NOT_FOUND", "The conversation was not found");
  if (tenantId && Number(conversation.tenant_id) !== Number(tenantId)) {
    throw AppError.notFound("CONVERSATION_NOT_FOUND", "The conversation was not found");
  }

  const messages = await query(
    `SELECT m.id, m.conversation_id, m.tenant_id, m.sender_type, m.sender_id, m.body, m.is_read,
            m.read_at, m.created_at,
            (SELECT COUNT(*) FROM support_attachments a WHERE a.message_id = m.id) AS attachment_count
       FROM support_messages m
      WHERE m.conversation_id = ? AND m.tenant_id <=> ?
      ORDER BY m.id ASC`,
    [conversationId, conversation.tenant_id ?? null]
  );

  const attachments = await query(
    `SELECT id, message_id, file_name, mime_type, size_bytes, created_at
       FROM support_attachments WHERE conversation_id = ? AND tenant_id <=> ? ORDER BY id ASC`,
    [conversationId, conversation.tenant_id ?? null]
  );

  return { conversation, messages, attachments };
}

/**
 * Open a conversation.
 *
 * @param {object} params { tenantId, subject, body, category, priority, createdBy, platform }
 *   `platform: true` opens a conversation that belongs to the platform (the
 *   public contact form of the marketing site) — it has no tenant.
 */
async function createConversation(params = {}) {
  const {
    tenantId,
    subject,
    body,
    category = null,
    priority = "normal",
    createdBy = null,
    platform = false,
  } = params;

  if (!tenantId && !platform) {
    throw AppError.badRequest("MISSING_TENANT", "A tenant is required");
  }
  if (!subject || !String(subject).trim()) {
    throw AppError.badRequest("MISSING_SUBJECT", "A subject is required");
  }
  if (!body || !String(body).trim()) {
    throw AppError.badRequest("MISSING_BODY", "A message is required");
  }
  if (!PRIORITIES.includes(priority)) {
    throw AppError.badRequest("INVALID_PRIORITY", `The priority must be one of ${PRIORITIES.join(", ")}`);
  }

  const conversation = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO support_conversations (tenant_id, subject, category, priority, status, created_by, last_message_at)
       VALUES (?, ?, ?, ?, 'open', ?, NOW())`,
      [tenantId || null, String(subject).trim(), category, priority, createdBy]
    );
    const conversationId = result.insertId;
    await conn.query(
      `INSERT INTO support_messages (conversation_id, tenant_id, sender_type, sender_id, body, is_read)
       VALUES (?, ?, 'tenant', ?, ?, 1)`,
      [conversationId, tenantId || null, createdBy, String(body).trim()]
    );
    const [rows] = await conn.query(
      `SELECT id, tenant_id, subject, category, priority, status, created_by, created_at FROM support_conversations WHERE id = ?`,
      [conversationId]
    );
    return rows[0];
  });

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "support_conversation",
      entity_id: conversation.id,
      summary: `Support conversation opened: ${subject}`,
    },
    { tenant_id: tenantId, username: createdBy }
  );

  events.emit("support.conversation_created", { tenantId, conversationId: conversation.id });
  return conversation;
}

/**
 * Post a message in a conversation.
 *
 * @param {object} params { conversationId, tenantId, senderType, senderId, body, attachments }
 */
async function postMessage(params = {}) {
  const {
    conversationId,
    tenantId,
    senderType = "tenant",
    senderId = null,
    body,
    attachments = [],
  } = params;

  if (!conversationId) throw AppError.badRequest("MISSING_CONVERSATION", "A conversation is required");
  if (!body || !String(body).trim()) {
    throw AppError.badRequest("MISSING_BODY", "A message is required");
  }
  if (!SENDER_TYPES.includes(senderType)) {
    throw AppError.badRequest("INVALID_SENDER", `The sender must be one of ${SENDER_TYPES.join(", ")}`);
  }

  const conversation = await queryOne(
    `SELECT id, tenant_id, status FROM support_conversations WHERE id = ? LIMIT 1`,
    [conversationId]
  );
  if (!conversation) throw AppError.notFound("CONVERSATION_NOT_FOUND", "The conversation was not found");
  if (tenantId && Number(conversation.tenant_id) !== Number(tenantId)) {
    throw AppError.forbidden("CONVERSATION_WRONG_TENANT", "The conversation belongs to another tenant");
  }

  const message = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO support_messages (conversation_id, tenant_id, sender_type, sender_id, body, is_read)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        conversationId,
        conversation.tenant_id,
        senderType,
        senderId,
        String(body).trim(),
        senderType === "support" ? 0 : 1,
      ]
    );
    const messageId = result.insertId;

    for (const attachment of attachments || []) {
      if (!attachment || !attachment.fileName || !attachment.filePath) continue;
      await conn.query(
        `INSERT INTO support_attachments (message_id, conversation_id, tenant_id, file_name, file_path, mime_type, size_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          messageId,
          conversationId,
          conversation.tenant_id,
          attachment.fileName,
          attachment.filePath,
          attachment.mimeType || null,
          Number(attachment.sizeBytes || 0),
        ]
      );
    }

    await conn.query(
      `UPDATE support_conversations SET last_message_at = NOW(), status = ? WHERE id = ? AND tenant_id <=> ?`,
      [senderType === "support" ? "pending" : "open", conversationId, conversation.tenant_id ?? null]
    );

    const [rows] = await conn.query(
      `SELECT id, conversation_id, tenant_id, sender_type, sender_id, body, is_read, created_at
         FROM support_messages WHERE id = ?`,
      [messageId]
    );
    return rows[0];
  });

  events.emit(senderType === "support" ? "support.replied" : "support.message_sent", {
    tenantId: conversation.tenant_id,
    conversationId,
    messageId: message.id,
  });

  return message;
}

/**
 * Update the status of a conversation.
 * @param {object} params { conversationId, status, tenantId, actor, assignedTo }
 */
async function setStatus(params = {}) {
  const { conversationId, status, tenantId = null, actor = null, assignedTo = undefined } = params;
  if (!CONVERSATION_STATUSES.includes(status)) {
    throw AppError.badRequest("INVALID_STATUS", `The status must be one of ${CONVERSATION_STATUSES.join(", ")}`);
  }

  const conversation = await queryOne(
    `SELECT id, tenant_id FROM support_conversations WHERE id = ? LIMIT 1`,
    [conversationId]
  );
  if (!conversation) throw AppError.notFound("CONVERSATION_NOT_FOUND", "The conversation was not found");
  if (tenantId && Number(conversation.tenant_id) !== Number(tenantId)) {
    throw AppError.forbidden("CONVERSATION_WRONG_TENANT", "The conversation belongs to another tenant");
  }

  if (assignedTo !== undefined) {
    await query(`UPDATE support_conversations SET status = ?, assigned_to = ? WHERE id = ? AND tenant_id <=> ?`, [
      status,
      assignedTo,
      conversationId,
      conversation.tenant_id ?? null,
    ]);
  } else {
    await query(`UPDATE support_conversations SET status = ? WHERE id = ? AND tenant_id <=> ?`, [
      status,
      conversationId,
      conversation.tenant_id ?? null,
    ]);
  }

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "support_conversation",
      entity_id: conversationId,
      summary: `Conversation status set to ${status}`,
    },
    { tenant_id: conversation.tenant_id, username: actor }
  );

  return getConversation(conversationId, tenantId);
}

/**
 * Mark the messages of a conversation as read.
 * @param {object} params { conversationId, tenantId, reader }
 */
async function markRead(params = {}) {
  const { conversationId, tenantId = null, reader = null } = params;
  const conversation = await queryOne(
    `SELECT id, tenant_id FROM support_conversations WHERE id = ? LIMIT 1`,
    [conversationId]
  );
  if (!conversation) throw AppError.notFound("CONVERSATION_NOT_FOUND", "The conversation was not found");
  if (tenantId && Number(conversation.tenant_id) !== Number(tenantId)) {
    throw AppError.forbidden("CONVERSATION_WRONG_TENANT", "The conversation belongs to another tenant");
  }

  const result = await query(
    `UPDATE support_messages SET is_read = 1, read_at = NOW()
      WHERE conversation_id = ? AND is_read = 0 AND sender_type != ? AND tenant_id <=> ?`,
    [conversationId, reader === "tenant" ? "tenant" : "support", conversation.tenant_id ?? null]
  );

  return { marked: Number(result?.affectedRows || 0) };
}

/**
 * The number of unread messages of a tenant.
 * @param {number} tenantId
 */
async function getUnreadCount(tenantId) {
  const row = await queryOne(
    `SELECT COUNT(*) AS c FROM support_messages WHERE tenant_id = ? AND is_read = 0 AND sender_type = 'support'`,
    [tenantId]
  );
  return row ? Number(row.c || 0) : 0;
}

module.exports = {
  CONVERSATION_STATUSES,
  PRIORITIES,
  SENDER_TYPES,
  listConversations,
  getConversation,
  createConversation,
  postMessage,
  setStatus,
  markRead,
  getUnreadCount,
};

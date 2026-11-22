/**
 * Notification engine.
 *
 * Turns domain events into notifications:
 *
 *   1. resolve the template (tenant override, otherwise the built-in default),
 *   2. resolve the recipients,
 *   3. claim a dedupe key so a repeated event cannot spam a user,
 *   4. honour the per-user channel/event preferences,
 *   5. respect the tenant's monthly quota,
 *   6. write the in-app notification rows,
 *   7. dispatch the out-of-app channels and record an honest delivery log.
 *
 * The module also registers the domain-event subscribers for the events the
 * rest of the platform emits (`order.paid`, `order.ready`, ...).
 */

const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const events = require("./events.service");
const channels = require("./notification_channel.service");
const templates = require("./notification_template.service");

/** Default monthly quota per tenant (0 = unlimited). */
const DEFAULT_MONTHLY_QUOTA = 5000;

/** Severity levels accepted by `notifications.severity`. */
const SEVERITIES = ["info", "success", "warning", "error"];

/** Event keys the engine subscribes to. */
const SUBSCRIBED_EVENTS = [
  "order.paid",
  "order.ready",
  "inventory.low_stock",
  "payment.failed",
  "reservation.reminder_due",
  "refund.requested",
  "kot.ready",
];

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The current billing period key (`YYYY-MM`).
 * @param {Date} [now]
 */
function currentPeriod(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Build the dedupe key of a notification.
 *
 * Two notifications with the same key are considered the same message and the
 * second one is dropped.
 *
 * @param {object} parts { eventKey, entityType, entityId, recipient }
 * @returns {string}
 */
function buildDedupeKey({ eventKey, entityType, entityId, recipient }) {
  const raw = [
    eventKey || "",
    entityType || "",
    entityId === undefined || entityId === null ? "" : String(entityId),
    recipient || "",
  ].join("|");
  return crypto.createHash("sha1").update(raw).digest("hex");
}

/**
 * Normalise the recipient list.
 *
 * Accepts plain usernames and objects. Staff members are enriched with their
 * email / phone / role from the `users` table so the out-of-app channels have
 * a destination.
 *
 * @param {number} tenantId
 * @param {Array<string|object>} recipients
 * @returns {Promise<Array<{username:?string, role:?string, email:?string, phone:?string}>>}
 */
async function normalizeRecipients(tenantId, recipients) {
  const list = Array.isArray(recipients) ? recipients : recipients ? [recipients] : [];
  const normalized = [];

  for (const entry of list) {
    if (!entry) continue;

    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      normalized.push({ username: trimmed, role: null, email: null, phone: null });
      continue;
    }

    if (typeof entry !== "object") continue;

    normalized.push({
      username: entry.username ? String(entry.username) : null,
      role: entry.role ? String(entry.role) : null,
      email: entry.email ? String(entry.email) : null,
      phone: entry.phone ? String(entry.phone) : null,
    });
  }

  // Enrich staff recipients with their contact details.
  const usernames = normalized.filter((r) => r.username && !r.email && !r.phone).map((r) => r.username);
  if (usernames.length) {
    const placeholders = usernames.map(() => "?").join(",");
    const rows = await query(
      `SELECT username, role, email, phone FROM users WHERE tenant_id = ? AND username IN (${placeholders})`,
      [tenantId, ...usernames]
    );
    const byUsername = new Map(rows.map((row) => [row.username, row]));
    for (const recipient of normalized) {
      if (!recipient.username) continue;
      const user = byUsername.get(recipient.username);
      if (!user) continue;
      recipient.role = recipient.role || user.role || null;
      recipient.email = recipient.email || user.email || null;
      recipient.phone = recipient.phone || user.phone || null;
    }
  }

  return normalized;
}

/**
 * All administrator accounts of a tenant.
 * @param {number} tenantId
 */
async function resolveAdminRecipients(tenantId) {
  const rows = await query(
    "SELECT username, role, email, phone FROM users WHERE tenant_id = ? AND role = 'admin'",
    [tenantId]
  );
  return rows.map((row) => ({
    username: row.username,
    role: row.role,
    email: row.email,
    phone: row.phone,
  }));
}

/**
 * Claim a dedupe key.
 *
 * @returns {Promise<boolean>} true when the key was free (and is now claimed).
 */
async function claimDedupe(tenantId, { dedupeKey, eventKey, entityType, entityId, recipient }) {
  if (!dedupeKey) return true;
  try {
    await query(
      `INSERT INTO notification_dedupe
         (tenant_id, event_key, entity_type, entity_id, recipient_username, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [tenantId, eventKey || null, entityType || null, entityId === undefined ? null : String(entityId), recipient || null, dedupeKey]
    );
    return true;
  } catch (error) {
    if (error && error.code === "ER_DUP_ENTRY") return false;
    // A dedupe table problem must never stop a notification.
    console.error("[notifications] dedupe claim failed:", error.message);
    return true;
  }
}

/**
 * Check the monthly quota of a tenant.
 * @param {number} tenantId
 * @param {string} [period]
 */
async function checkQuota(tenantId, period = currentPeriod()) {
  const row = await queryOne(
    "SELECT sent_count, quota_limit FROM notification_usage WHERE tenant_id = ? AND period = ? AND channel = 'all' LIMIT 1",
    [tenantId, period]
  );

  let limit = DEFAULT_MONTHLY_QUOTA;
  const configured = await queryOne(
    "SELECT setting_value FROM tenant_settings WHERE tenant_id = ? AND setting_key = 'notification_monthly_quota' LIMIT 1",
    [tenantId]
  );
  if (configured && configured.setting_value !== null && configured.setting_value !== "") {
    const parsed = Number(configured.setting_value);
    if (Number.isFinite(parsed) && parsed >= 0) limit = parsed;
  }

  const used = row ? Number(row.sent_count || 0) : 0;
  const remaining = limit > 0 ? Math.max(0, limit - used) : null;

  return {
    period,
    used,
    limit,
    remaining,
    exceeded: limit > 0 && used >= limit,
  };
}

/**
 * Increment the monthly usage counter.
 * @param {number} tenantId
 * @param {string} channel
 * @param {boolean} failed
 */
async function incrementUsage(tenantId, channel, failed = false) {
  const period = currentPeriod();
  try {
    await query(
      `INSERT INTO notification_usage (tenant_id, period, channel, sent_count, failed_count)
       VALUES (?, ?, 'all', ?, ?)
       ON DUPLICATE KEY UPDATE sent_count = sent_count + VALUES(sent_count),
                               failed_count = failed_count + VALUES(failed_count)`,
      [tenantId, period, failed ? 0 : 1, failed ? 1 : 0]
    );
  } catch (error) {
    console.error("[notifications] could not update usage counter:", error.message);
  }
}

/**
 * Read the preferences of a user.
 *
 * A missing row means "not configured" and therefore "allowed".
 *
 * @param {number} tenantId
 * @param {string} username
 * @returns {Promise<Array<{channel:string, event_key:string, enabled:boolean}>>}
 */
async function getPreferences(tenantId, username) {
  const rows = await query(
    "SELECT channel, event_key, enabled FROM notification_preferences WHERE tenant_id = ? AND username = ?",
    [tenantId, username]
  );
  return rows.map((row) => ({
    channel: row.channel,
    event_key: row.event_key,
    enabled: Number(row.enabled) === 1,
  }));
}

/**
 * Is a channel enabled for a user / event?
 * @param {Array} preferences
 * @param {string} channel
 * @param {string} eventKey
 */
function isChannelEnabled(preferences, channel, eventKey) {
  if (!preferences || preferences.length === 0) return true;
  const exact = preferences.find(
    (pref) => pref.channel === channel && pref.event_key === eventKey
  );
  if (exact) return exact.enabled;
  const wildcard = preferences.find((pref) => pref.channel === channel && pref.event_key === "*");
  if (wildcard) return wildcard.enabled;
  return true;
}

/**
 * Write a delivery log row.
 * @param {number} tenantId
 * @param {object} entry
 */
async function writeLog(tenantId, entry) {
  try {
    const rows = await query(
      `INSERT INTO notification_logs
         (tenant_id, notification_id, channel, event_key, recipient, destination, status,
          provider, provider_message_id, error_message, cost, attempt_count, campaign_id,
          subscription_id, meta)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        entry.notificationId || null,
        entry.channel,
        entry.eventKey || null,
        entry.recipient || null,
        entry.destination || null,
        entry.status,
        entry.provider || null,
        entry.providerMessageId || null,
        entry.error ? String(entry.error).slice(0, 1000) : null,
        Number(entry.cost || 0),
        Number(entry.attemptCount || 1),
        entry.campaignId || null,
        entry.subscriptionId || null,
        entry.meta ? JSON.stringify(entry.meta) : null,
      ]
    );
    return rows.insertId;
  } catch (error) {
    console.error("[notifications] could not write delivery log:", error.message);
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Core                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Create notifications and dispatch them.
 *
 * @param {number} tenantId
 * @param {object} options
 * @param {string} options.type notification type / event key
 * @param {string} [options.severity] info | success | warning | error
 * @param {string} [options.title]
 * @param {string} [options.body]
 * @param {Array} [options.recipients]
 * @param {string} [options.entityType]
 * @param {string|number} [options.entityId]
 * @param {string} [options.actionUrl]
 * @param {string[]} [options.channels] extra channels besides in_app
 * @param {string} [options.eventKey] template event key
 * @param {object} [options.variables] template variables
 * @param {string} [options.dedupeKey] explicit dedupe key
 * @param {Date} [options.expiresAt]
 * @param {number} [options.campaignId]
 * @param {number} [options.subscriptionId]
 * @param {boolean} [options.skipInApp] do not create an in-app inbox row
 * @returns {Promise<{notificationIds:number[], delivered:Array, skipped:Array, quota:object}>}
 */
async function notifyWithDelivery(tenantId, options = {}) {
  const type = String(options.type || options.eventKey || "general");
  const eventKey = options.eventKey || type;
  const severity = SEVERITIES.includes(options.severity) ? options.severity : "info";
  const extraChannels = Array.isArray(options.channels) ? options.channels : [];
  const variables = options.variables || {};

  let title = options.title;
  let body = options.body;
  let subject = options.subject;

  if (!title || !body) {
    const resolved = await templates.resolveTemplate(tenantId, "in_app", eventKey, variables);
    title = title || resolved.title;
    body = body || resolved.body;
    subject = subject || resolved.subject;
  }

  let recipients = await normalizeRecipients(tenantId, options.recipients);
  if (!recipients.length) {
    recipients = await resolveAdminRecipients(tenantId);
  }

  const quota = await checkQuota(tenantId);
  const notificationIds = [];
  const delivered = [];
  const skipped = [];

  for (const recipient of recipients) {
    const recipientKey = recipient.username || recipient.phone || recipient.email || "all";
    const dedupeKey =
      options.dedupeKey ||
      (eventKey
        ? buildDedupeKey({
            eventKey,
            entityType: options.entityType,
            entityId: options.entityId,
            recipient: recipientKey,
          })
        : null);

    const claimed = await claimDedupe(tenantId, {
      dedupeKey,
      eventKey,
      entityType: options.entityType,
      entityId: options.entityId,
      recipient: recipientKey,
    });

    if (!claimed) {
      skipped.push({ recipient: recipientKey, reason: "DUPLICATE" });
      continue;
    }

    const preferences = recipient.username ? await getPreferences(tenantId, recipient.username) : [];

    // --- in-app ------------------------------------------------------------
    const inAppEnabled = !options.skipInApp && isChannelEnabled(preferences, "in_app", eventKey);
    let notificationId = null;

    if (inAppEnabled) {
      try {
        const rows = await query(
          `INSERT INTO notifications
             (tenant_id, recipient_username, recipient_role, type, severity, title, body,
              entity_type, entity_id, action_url, expires_at, event_key, channel, dedupe_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_app', ?)`,
          [
            tenantId,
            recipient.username || null,
            recipient.role || null,
            type,
            severity,
            title,
            body,
            options.entityType || null,
            options.entityId === undefined || options.entityId === null ? null : String(options.entityId),
            options.actionUrl || null,
            options.expiresAt || null,
            eventKey,
            dedupeKey,
          ]
        );
        notificationId = rows.insertId;
        notificationIds.push(notificationId);
      } catch (error) {
        console.error("[notifications] could not insert notification:", error.message);
        skipped.push({ recipient: recipientKey, reason: "INSERT_FAILED" });
        continue;
      }
    } else {
      skipped.push({ recipient: recipientKey, channel: "in_app", reason: "MUTED" });
    }

    // --- out of app channels ----------------------------------------------
    for (const channel of extraChannels) {
      if (!channels.CHANNELS.includes(channel)) {
        skipped.push({ recipient: recipientKey, channel, reason: "UNSUPPORTED_CHANNEL" });
        continue;
      }
      if (!isChannelEnabled(preferences, channel, eventKey)) {
        skipped.push({ recipient: recipientKey, channel, reason: "MUTED" });
        continue;
      }
      if (quota.exceeded) {
        await writeLog(tenantId, {
          notificationId,
          channel,
          eventKey,
          recipient: recipient.username || recipientKey,
          destination: channel === "email" ? recipient.email : recipient.phone,
          status: channels.STATUS.SUPPRESSED,
          provider: channels.getProvider(channel)?.id || null,
          error: "QUOTA_EXCEEDED",
          campaignId: options.campaignId,
          subscriptionId: options.subscriptionId,
          meta: { quotaLimit: quota.limit, period: quota.period },
        });
        skipped.push({ recipient: recipientKey, channel, reason: "QUOTA_EXCEEDED" });
        continue;
      }

      const destination = channel === "email" ? recipient.email : channel === "in_app" ? recipient.username : recipient.phone;
      if (!destination) {
        await writeLog(tenantId, {
          notificationId,
          channel,
          eventKey,
          recipient: recipient.username || recipientKey,
          status: channels.STATUS.SUPPRESSED,
          provider: channels.getProvider(channel)?.id || null,
          error: "NO_DESTINATION",
          campaignId: options.campaignId,
          subscriptionId: options.subscriptionId,
        });
        skipped.push({ recipient: recipientKey, channel, reason: "NO_DESTINATION" });
        continue;
      }

      const channelTitle = channel === "email" ? subject || title : title;
      const result = await channels.dispatch({
        tenantId,
        channel,
        to: destination,
        subject: channelTitle,
        body,
        meta: { eventKey, type, notificationId },
      });

      const logId = await writeLog(tenantId, {
        notificationId,
        channel,
        eventKey,
        recipient: recipient.username || recipientKey,
        destination,
        status: result.status,
        provider: result.provider,
        providerMessageId: result.providerMessageId,
        error: result.error,
        cost: result.cost,
        campaignId: options.campaignId,
        subscriptionId: options.subscriptionId,
        meta: result.meta,
      });

      await incrementUsage(tenantId, channel, result.status === channels.STATUS.FAILED);

      delivered.push({
        recipient: recipient.username || recipientKey,
        channel,
        status: result.status,
        provider: result.provider,
        providerMessageId: result.providerMessageId,
        error: result.error,
        logId,
      });
    }
  }

  return { notificationIds, delivered, skipped, quota };
}

/**
 * Create notifications and return the ids of the created rows.
 *
 * @param {number} tenantId
 * @param {object} options see {@link notifyWithDelivery}
 * @returns {Promise<number[]>}
 */
async function notify(tenantId, options = {}) {
  const report = await notifyWithDelivery(tenantId, options);
  return report.notificationIds;
}

/* -------------------------------------------------------------------------- */
/* Inbox                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the notifications of a user / tenant.
 * @param {number} tenantId
 * @param {object} [filters] { username, type, isRead, severity, page, perPage }
 */
async function listNotifications(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.username) {
    where.push("recipient_username = ?");
    params.push(filters.username);
  }
  if (filters.type) {
    where.push("type = ?");
    params.push(filters.type);
  }
  if (filters.severity) {
    where.push("severity = ?");
    params.push(filters.severity);
  }
  if (filters.isRead !== undefined && filters.isRead !== null && filters.isRead !== "") {
    where.push("is_read = ?");
    params.push(Number(filters.isRead) ? 1 : 0);
  }

  const perPage = Math.min(Number(filters.perPage) || 25, 100);
  const page = Math.max(Number(filters.page) || 1, 1);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT id, recipient_username, recipient_role, type, severity, title, body,
            entity_type, entity_id, action_url, is_read, read_at, expires_at, created_at
       FROM notifications
      WHERE ${where.join(" AND ")}
      ORDER BY created_at DESC, id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const countRow = await queryOne(
    `SELECT COUNT(*) AS total FROM notifications WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    data: rows,
    page,
    perPage,
    total: countRow ? Number(countRow.total || 0) : 0,
  };
}

/**
 * Count the unread notifications.
 * @param {number} tenantId
 * @param {string} [username]
 */
async function countUnread(tenantId, username) {
  const where = ["tenant_id = ?", "is_read = 0"];
  const params = [tenantId];
  if (username) {
    where.push("recipient_username = ?");
    params.push(username);
  }
  const row = await queryOne(
    `SELECT COUNT(*) AS unread FROM notifications WHERE ${where.join(" AND ")}`,
    params
  );
  return row ? Number(row.unread || 0) : 0;
}

/**
 * Mark a notification as read.
 * @param {number} tenantId
 * @param {number} id
 * @param {string} [username] restricts the update to the owner
 */
async function markRead(tenantId, id, username) {
  const where = ["tenant_id = ?", "id = ?"];
  const params = [tenantId, id];
  if (username) {
    where.push("recipient_username = ?");
    params.push(username);
  }
  const result = await query(
    `UPDATE notifications SET is_read = 1, read_at = NOW() WHERE ${where.join(" AND ")} AND is_read = 0`,
    params
  );
  return result.affectedRows > 0;
}

/**
 * Mark every notification of a user as read.
 * @param {number} tenantId
 * @param {string} [username]
 */
async function markAllRead(tenantId, username) {
  const where = ["tenant_id = ?", "is_read = 0"];
  const params = [tenantId];
  if (username) {
    where.push("recipient_username = ?");
    params.push(username);
  }
  const result = await query(
    `UPDATE notifications SET is_read = 1, read_at = NOW() WHERE ${where.join(" AND ")}`,
    params
  );
  return result.affectedRows;
}

/**
 * Delete a notification.
 * @param {number} tenantId
 * @param {number} id
 * @param {string} [username]
 */
async function deleteNotification(tenantId, id, username) {
  const where = ["tenant_id = ?", "id = ?"];
  const params = [tenantId, id];
  if (username) {
    where.push("recipient_username = ?");
    params.push(username);
  }
  const result = await query(
    `DELETE FROM notifications WHERE ${where.join(" AND ")}`,
    params
  );
  if (!result.affectedRows) {
    throw AppError.notFound("NOTIFICATION_NOT_FOUND", "Notification not found");
  }
  return { deleted: true, id };
}

/**
 * List the delivery logs of a tenant.
 * @param {number} tenantId
 * @param {object} [filters]
 */
async function listLogs(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.channel) {
    where.push("channel = ?");
    params.push(filters.channel);
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  if (filters.eventKey) {
    where.push("event_key = ?");
    params.push(filters.eventKey);
  }
  if (filters.recipient) {
    where.push("recipient = ?");
    params.push(filters.recipient);
  }
  if (filters.from) {
    where.push("created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("created_at <= ?");
    params.push(filters.to);
  }

  const perPage = Math.min(Number(filters.perPage) || 50, 200);
  const page = Math.max(Number(filters.page) || 1, 1);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT id, notification_id, channel, event_key, recipient, destination, status,
            provider, provider_message_id, error_message, cost, attempt_count,
            campaign_id, subscription_id, meta, created_at
       FROM notification_logs
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const countRow = await queryOne(
    `SELECT COUNT(*) AS total FROM notification_logs WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    data: rows,
    page,
    perPage,
    total: countRow ? Number(countRow.total || 0) : 0,
  };
}

/* -------------------------------------------------------------------------- */
/* Preferences                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Replace the preference of a user for one channel / event.
 * @param {number} tenantId
 * @param {string} username
 * @param {string} channel
 * @param {string} eventKey
 * @param {boolean} enabled
 */
async function setPreference(tenantId, username, channel, eventKey, enabled) {
  if (!channels.CHANNELS.includes(channel)) {
    throw AppError.badRequest("INVALID_CHANNEL", "Unsupported notification channel");
  }
  const key = String(eventKey || "*").trim() || "*";

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT id FROM notification_preferences WHERE tenant_id = ? AND username = ? AND channel = ? AND event_key = ? LIMIT 1",
      [tenantId, username, channel, key]
    );
    if (rows.length) {
      await conn.query("UPDATE notification_preferences SET enabled = ? WHERE id = ? AND tenant_id = ?", [
        enabled ? 1 : 0,
        rows[0].id,
        tenantId,
      ]);
      return;
    }
    await conn.query(
      `INSERT INTO notification_preferences (tenant_id, username, channel, event_key, enabled)
       VALUES (?, ?, ?, ?, ?)`,
      [tenantId, username, channel, key, enabled ? 1 : 0]
    );
  });

  return { username, channel, event_key: key, enabled: Boolean(enabled) };
}

/**
 * Delete a preference.
 * @param {number} tenantId
 * @param {string} username
 * @param {string} channel
 * @param {string} eventKey
 */
async function deletePreference(tenantId, username, channel, eventKey) {
  const result = await query(
    "DELETE FROM notification_preferences WHERE tenant_id = ? AND username = ? AND channel = ? AND event_key = ?",
    [tenantId, username, channel, eventKey]
  );
  if (!result.affectedRows) {
    throw AppError.notFound("PREFERENCE_NOT_FOUND", "Notification preference not found");
  }
  return { deleted: true, username, channel, event_key: eventKey };
}

/* -------------------------------------------------------------------------- */
/* Domain event subscribers                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The channel each domain event is delivered on besides in-app.
 */
const EVENT_CHANNELS = {
  "order.paid": [],
  "order.ready": [],
  "inventory.low_stock": ["email"],
  "payment.failed": ["email"],
  "reservation.reminder_due": ["email"],
  "refund.requested": ["email"],
  "kot.ready": [],
};

/**
 * Extract the order number of an event payload, tolerating the different
 * shapes the platform emits.
 */
function readOrderNo(payload) {
  return (
    payload.order_no ||
    payload.orderNo ||
    payload.token_no ||
    (payload.order && (payload.order.order_no || payload.order.token_no)) ||
    (payload.order && payload.order.id) ||
    payload.order_id ||
    payload.orderId ||
    "-"
  );
}

/**
 * Handle `order.paid`.
 */
async function handleOrderPaid(payload = {}) {
  const tenantId = payload.tenant_id || payload.tenantId;
  if (!tenantId) return;

  await notifyWithDelivery(tenantId, {
    type: "order.paid",
    eventKey: "order.paid",
    severity: "success",
    recipients: payload.created_by ? [payload.created_by] : [],
    entityType: "order",
    entityId: payload.order_id || payload.orderId || payload.order?.id,
    actionUrl: `/dashboard/orders/${payload.order_id || payload.orderId || ""}`,
    channels: EVENT_CHANNELS["order.paid"],
    variables: {
      order_no: readOrderNo(payload),
      amount: payload.amount ?? payload.total ?? "",
      method: payload.method || payload.payment_method || "",
      invoice_no: payload.invoice_no || payload.invoice_number || "",
    },
  });
}

/**
 * Handle `order.ready`.
 */
async function handleOrderReady(payload = {}) {
  const tenantId = payload.tenant_id || payload.tenantId;
  if (!tenantId) return;

  await notifyWithDelivery(tenantId, {
    type: "order.ready",
    eventKey: "order.ready",
    severity: "info",
    recipients: payload.created_by ? [payload.created_by] : [],
    entityType: "order",
    entityId: payload.order_id || payload.orderId || payload.order?.id,
    actionUrl: `/dashboard/orders/${payload.order_id || payload.orderId || ""}`,
    channels: EVENT_CHANNELS["order.ready"],
    variables: {
      order_no: readOrderNo(payload),
      table: payload.table || payload.table_title || "",
      time: payload.time || payload.ready_at || new Date().toISOString(),
    },
  });
}

/**
 * Handle `inventory.low_stock`.
 */
async function handleLowStock(payload = {}) {
  const tenantId = payload.tenant_id || payload.tenantId;
  if (!tenantId) return;

  await notifyWithDelivery(tenantId, {
    type: "inventory.low_stock",
    eventKey: "low_stock",
    severity: "warning",
    recipients: payload.created_by ? [payload.created_by] : [],
    entityType: "inventory_item",
    entityId: payload.inventory_item_id || payload.item_id || payload.itemId,
    actionUrl: "/dashboard/inventory",
    channels: EVENT_CHANNELS["inventory.low_stock"],
    variables: {
      item: payload.title || payload.item_title || payload.item || "",
      quantity: payload.quantity ?? "",
      unit: payload.unit || "",
      reorder_level: payload.min_quantity_threshold ?? payload.reorder_level ?? "",
    },
  });
}

/**
 * Handle `payment.failed`.
 */
async function handlePaymentFailed(payload = {}) {
  const tenantId = payload.tenant_id || payload.tenantId;
  if (!tenantId) return;

  await notifyWithDelivery(tenantId, {
    type: "payment.failed",
    eventKey: "payment.failed",
    severity: "error",
    recipients: payload.created_by ? [payload.created_by] : [],
    entityType: "payment",
    entityId: payload.payment_id || payload.paymentId || payload.id,
    actionUrl: "/dashboard/invoices",
    channels: EVENT_CHANNELS["payment.failed"],
    variables: {
      amount: payload.amount ?? "",
      order_no: readOrderNo(payload),
      method: payload.method || payload.payment_method || "",
      reason: payload.reason || payload.failure_reason || "",
    },
  });
}

/**
 * Handle `reservation.reminder_due`.
 */
async function handleReservationReminder(payload = {}) {
  const tenantId = payload.tenant_id || payload.tenantId;
  if (!tenantId) return;

  // Canonical fields come from reservation_v2.service.js; the older aliases
  // are kept so events from other producers still render correctly.
  const guestName =
    payload.guest_name || payload.customer_name || payload.customer || payload.name || "";
  const bookingDate = payload.booking_date || payload.date || payload.reservation_date || "";
  const bookingTime = payload.booking_time || payload.time || payload.reservation_time || "";
  const guestEmail = payload.guest_email || payload.email || null;

  // The guest is the real recipient of a reminder; with no guest email the
  // engine falls back to the tenant admins.
  const recipients = guestEmail
    ? [{ email: guestEmail, username: guestName || null }]
    : [];

  await notifyWithDelivery(tenantId, {
    type: "reservation.reminder",
    eventKey: "reservation.reminder",
    severity: "info",
    recipients,
    entityType: "reservation",
    entityId: payload.reservation_id || payload.id,
    actionUrl: "/dashboard/reservation",
    channels: EVENT_CHANNELS["reservation.reminder_due"],
    dedupeKey: `reservation.reminder:${payload.window || "24h"}:${payload.reservation_id || payload.id}`,
    variables: {
      customer: guestName,
      date: bookingDate,
      time: bookingTime,
      people: payload.people_count ?? payload.guests ?? "",
    },
  });
}

/**
 * Handle `refund.requested`.
 */
async function handleRefundRequested(payload = {}) {
  const tenantId = payload.tenant_id || payload.tenantId;
  if (!tenantId) return;

  await notifyWithDelivery(tenantId, {
    type: "refund.requested",
    eventKey: "refund.requested",
    severity: "warning",
    recipients: payload.requested_by ? [payload.requested_by] : [],
    entityType: "refund",
    entityId: payload.refund_id || payload.id,
    actionUrl: "/dashboard/refunds",
    channels: EVENT_CHANNELS["refund.requested"],
    variables: {
      amount: payload.amount ?? "",
      invoice_no: payload.invoice_no || payload.invoice_number || "",
      requested_by: payload.requested_by || "",
      reason: payload.reason || "",
    },
  });
}

/**
 * Handle `kot.ready`.
 */
async function handleKotReady(payload = {}) {
  const tenantId = payload.tenant_id || payload.tenantId;
  if (!tenantId) return;

  await notifyWithDelivery(tenantId, {
    type: "kot.ready",
    eventKey: "order.ready",
    severity: "info",
    recipients: payload.created_by ? [payload.created_by] : [],
    entityType: "kot",
    entityId: payload.kot_id || payload.id,
    actionUrl: "/dashboard/kitchen",
    channels: EVENT_CHANNELS["kot.ready"],
    variables: {
      order_no: readOrderNo(payload),
      table: payload.table || payload.table_title || "",
      time: payload.time || payload.ready_at || new Date().toISOString(),
    },
  });
}

const EVENT_HANDLERS = {
  "order.paid": handleOrderPaid,
  "order.ready": handleOrderReady,
  "inventory.low_stock": handleLowStock,
  "payment.failed": handlePaymentFailed,
  "reservation.reminder_due": handleReservationReminder,
  "refund.requested": handleRefundRequested,
  "kot.ready": handleKotReady,
};

let subscribersRegistered = false;

/**
 * Subscribe the notification engine to the platform's domain events.
 * Safe to call more than once.
 */
function registerEventSubscribers() {
  if (subscribersRegistered) return;
  subscribersRegistered = true;

  for (const eventName of SUBSCRIBED_EVENTS) {
    const handler = EVENT_HANDLERS[eventName];
    if (!handler) continue;
    events.on(eventName, handler, { name: `notification:${eventName}`, priority: 200 });
  }
}

// Register as soon as the module is loaded so a booted API turns domain
// events into notifications without any extra wiring.
registerEventSubscribers();

module.exports = {
  DEFAULT_MONTHLY_QUOTA,
  SEVERITIES,
  SUBSCRIBED_EVENTS,
  EVENT_CHANNELS,
  currentPeriod,
  buildDedupeKey,
  normalizeRecipients,
  resolveAdminRecipients,
  claimDedupe,
  checkQuota,
  incrementUsage,
  getPreferences,
  setPreference,
  deletePreference,
  isChannelEnabled,
  writeLog,
  notify,
  notifyWithDelivery,
  listNotifications,
  countUnread,
  markRead,
  markAllRead,
  deleteNotification,
  listLogs,
  registerEventSubscribers,
};

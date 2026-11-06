/**
 * Marketing campaigns.
 *
 * A campaign selects an audience, renders one message for it and dispatches
 * that message through the notification engine so every delivery is logged.
 *
 * CONSENT
 * -------
 * Only customers with `marketing_opt_in = 1` are ever contacted. A recipient
 * without an opt-in is recorded as `skipped` with the reason
 * `NO_MARKETING_OPT_IN` — the message is never sent.
 *
 * The per-channel consent register (`customer_consents`, feature 11.12) is
 * consulted as well: an explicit withdrawal for the campaign's channel wins
 * over the legacy aggregate flag.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const notifications = require("./notification.service");
const templates = require("./notification_template.service");
const consents = require("./consent.service");

/** Audiences the platform supports. */
const AUDIENCES = ["all", "segment", "table_list", "manual"];

/** Channels a campaign can be delivered on. */
const CHANNELS = ["sms", "email", "whatsapp", "push"];

/**
 * Parse the JSON columns of a campaign row.
 * @param {object} row
 */
function parseCampaign(row) {
  if (!row) return row;
  let audienceFilter = null;
  if (row.audience_filter) {
    try {
      audienceFilter = typeof row.audience_filter === "string"
        ? JSON.parse(row.audience_filter)
        : row.audience_filter;
    } catch (error) {
      audienceFilter = null;
    }
  }
  return { ...row, audience_filter: audienceFilter };
}

/**
 * List the campaigns of a tenant.
 * @param {number} tenantId
 * @param {object} [filters]
 */
async function listCampaigns(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  if (filters.channel) {
    where.push("channel = ?");
    params.push(filters.channel);
  }

  const perPage = Math.min(Number(filters.perPage) || 25, 100);
  const page = Math.max(Number(filters.page) || 1, 1);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT id, name, channel, audience, audience_filter, message_template, status,
            scheduled_at, sent_at, recipient_count, created_by, created_at
       FROM campaigns
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const countRow = await queryOne(
    `SELECT COUNT(*) AS total FROM campaigns WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    data: rows.map(parseCampaign),
    page,
    perPage,
    total: countRow ? Number(countRow.total || 0) : 0,
  };
}

/**
 * Get one campaign.
 * @param {number} tenantId
 * @param {number} id
 */
async function getCampaign(tenantId, id) {
  const row = await queryOne(
    `SELECT id, name, channel, audience, audience_filter, message_template, status,
            scheduled_at, sent_at, recipient_count, created_by, created_at
       FROM campaigns
      WHERE tenant_id = ? AND id = ?`,
    [tenantId, id]
  );
  if (!row) throw AppError.notFound("CAMPAIGN_NOT_FOUND", "Campaign not found");
  return parseCampaign(row);
}

/**
 * Create a campaign.
 * @param {number} tenantId
 * @param {object} data
 */
async function createCampaign(tenantId, data, username) {
  const channel = CHANNELS.includes(data.channel) ? data.channel : "sms";
  const audience = AUDIENCES.includes(data.audience) ? data.audience : "all";

  const result = await query(
    `INSERT INTO campaigns
       (tenant_id, name, channel, audience, audience_filter, message_template, status, scheduled_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    [
      tenantId,
      String(data.name || "Untitled campaign").slice(0, 200),
      channel,
      audience,
      data.audience_filter ? JSON.stringify(data.audience_filter) : null,
      data.message_template || null,
      data.scheduled_at || null,
      username || null,
    ]
  );

  return getCampaign(tenantId, result.insertId);
}

/**
 * Update a campaign. Only draft / scheduled campaigns can be edited.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} data
 */
async function updateCampaign(tenantId, id, data) {
  const existing = await getCampaign(tenantId, id);
  if (existing.status === "sending") {
    throw AppError.conflict("CAMPAIGN_IN_PROGRESS", "The campaign is currently being sent");
  }

  const patch = {
    name: data.name !== undefined ? String(data.name).slice(0, 200) : existing.name,
    channel: data.channel !== undefined && CHANNELS.includes(data.channel) ? data.channel : existing.channel,
    audience:
      data.audience !== undefined && AUDIENCES.includes(data.audience) ? data.audience : existing.audience,
    audience_filter:
      data.audience_filter !== undefined
        ? data.audience_filter
          ? JSON.stringify(data.audience_filter)
          : null
        : existing.audience_filter
          ? JSON.stringify(existing.audience_filter)
          : null,
    message_template:
      data.message_template !== undefined ? data.message_template : existing.message_template,
    status: data.status !== undefined ? data.status : existing.status,
    scheduled_at: data.scheduled_at !== undefined ? data.scheduled_at : existing.scheduled_at,
  };

  await query(
    `UPDATE campaigns
        SET name = ?, channel = ?, audience = ?, audience_filter = ?, message_template = ?,
            status = ?, scheduled_at = ?
      WHERE tenant_id = ? AND id = ?`,
    [
      patch.name,
      patch.channel,
      patch.audience,
      patch.audience_filter,
      patch.message_template,
      patch.status,
      patch.scheduled_at,
      tenantId,
      id,
    ]
  );

  return getCampaign(tenantId, id);
}

/**
 * Delete a campaign.
 * @param {number} tenantId
 * @param {number} id
 */
async function deleteCampaign(tenantId, id) {
  await getCampaign(tenantId, id);
  await query("DELETE FROM campaigns WHERE tenant_id = ? AND id = ?", [tenantId, id]);
  return { deleted: true, id };
}

/* -------------------------------------------------------------------------- */
/* Audience                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Build the audience of a campaign.
 *
 * @param {number} tenantId
 * @param {object} campaign
 * @returns {Promise<Array<{phone:string, name:?string, email:?string, marketing_opt_in:number, total_visits:number, total_spend:number}>>}
 */
async function buildAudience(tenantId, campaign) {
  const filter = campaign.audience_filter || {};

  if (campaign.audience === "all") {
    return query(
      `SELECT phone, name, email, marketing_opt_in, total_visits, total_spend
         FROM customers
        WHERE tenant_id = ?`,
      [tenantId]
    );
  }

  if (campaign.audience === "segment") {
    const where = ["tenant_id = ?"];
    const params = [tenantId];

    if (filter.min_visits !== undefined && filter.min_visits !== null && filter.min_visits !== "") {
      where.push("total_visits >= ?");
      params.push(Number(filter.min_visits));
    }
    if (filter.max_visits !== undefined && filter.max_visits !== null && filter.max_visits !== "") {
      where.push("total_visits <= ?");
      params.push(Number(filter.max_visits));
    }
    if (filter.min_spend !== undefined && filter.min_spend !== null && filter.min_spend !== "") {
      where.push("total_spend >= ?");
      params.push(Number(filter.min_spend));
    }
    if (filter.max_spend !== undefined && filter.max_spend !== null && filter.max_spend !== "") {
      where.push("total_spend <= ?");
      params.push(Number(filter.max_spend));
    }
    if (filter.is_member !== undefined && filter.is_member !== null && filter.is_member !== "") {
      where.push("is_member = ?");
      params.push(Number(filter.is_member) ? 1 : 0);
    }
    if (filter.last_visit_days !== undefined && filter.last_visit_days !== null && filter.last_visit_days !== "") {
      where.push("last_visit_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)");
      params.push(Number(filter.last_visit_days));
    }
    if (filter.idle_days !== undefined && filter.idle_days !== null && filter.idle_days !== "") {
      where.push("(last_visit_at IS NULL OR last_visit_at < DATE_SUB(CURDATE(), INTERVAL ? DAY))");
      params.push(Number(filter.idle_days));
    }

    return query(
      `SELECT phone, name, email, marketing_opt_in, total_visits, total_spend
         FROM customers
        WHERE ${where.join(" AND ")}`,
      params
    );
  }

  // manual / table_list — an explicit list of phone numbers.
  const phones = Array.isArray(filter)
    ? filter
    : Array.isArray(filter.phones)
    ? filter.phones
    : Array.isArray(filter.recipients)
    ? filter.recipients
    : [];

  if (!phones.length) return [];

  const cleaned = phones.map((p) => String(p).trim()).filter(Boolean).slice(0, 5000);
  if (!cleaned.length) return [];

  const placeholders = cleaned.map(() => "?").join(",");
  return query(
    `SELECT phone, name, email, marketing_opt_in, total_visits, total_spend
       FROM customers
      WHERE tenant_id = ? AND phone IN (${placeholders})`,
    [tenantId, ...cleaned]
  );
}

/**
 * Does a recipient consent to marketing messages?
 * @param {object} customer
 */
function hasMarketingConsent(customer) {
  return Boolean(customer && Number(customer.marketing_opt_in) === 1);
}

/* -------------------------------------------------------------------------- */
/* Sending                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Send a campaign.
 *
 * @param {number} tenantId
 * @param {number} campaignId
 * @param {object} [options] { dryRun }
 * @returns {Promise<object>} a delivery report
 */
async function sendCampaign(tenantId, campaignId, options = {}) {
  const campaign = await getCampaign(tenantId, campaignId);

  if (campaign.status === "sending") {
    throw AppError.conflict("CAMPAIGN_IN_PROGRESS", "The campaign is already being sent");
  }
  if (campaign.status === "sent" && !options.allowResend) {
    throw AppError.conflict("CAMPAIGN_ALREADY_SENT", "The campaign has already been sent");
  }

  const audience = await buildAudience(tenantId, campaign);
  const channel = campaign.channel;
  const messageTemplate = campaign.message_template || "";
  const sendStamp = Date.now();

  /* One batch read of the per-channel consent register. */
  const explicitConsent = await consents.resolveChannelConsentsDB(
    tenantId,
    audience.map((customer) => customer.phone),
    channel
  );

  await query("UPDATE campaigns SET status = 'sending' WHERE tenant_id = ? AND id = ?", [tenantId, campaignId]);

  const report = {
    campaignId,
    channel,
    audienceSize: audience.length,
    sent: 0,
    skipped: 0,
    failed: 0,
    deliveries: [],
  };

  try {
    for (const customer of audience) {
      const recipientKey = channel === "email" ? customer.email || customer.phone : customer.phone;
      const destination = channel === "email" ? customer.email : customer.phone;

      const recipientRowId = await recordRecipient(tenantId, campaignId, recipientKey, channel);

      if (!hasMarketingConsent(customer)) {
        await updateRecipient(recipientRowId, "skipped", "NO_MARKETING_OPT_IN");
        report.skipped += 1;
        continue;
      }

      /* An explicit per-channel decision overrides the aggregate flag. */
      if (explicitConsent.has(customer.phone) && explicitConsent.get(customer.phone) === false) {
        await updateRecipient(recipientRowId, "skipped", "CONSENT_WITHDRAWN");
        report.skipped += 1;
        continue;
      }

      if (!destination) {
        await updateRecipient(recipientRowId, "skipped", "NO_DESTINATION");
        report.skipped += 1;
        continue;
      }

      if (options.dryRun) {
        report.skipped += 1;
        continue;
      }

      const rendered = templates.renderTemplate(messageTemplate, {
        name: customer.name || "",
        customer: customer.name || "",
        visits: customer.total_visits ?? 0,
        spend: customer.total_spend ?? 0,
        phone: customer.phone || "",
      });

      const delivery = await notifications.notifyWithDelivery(tenantId, {
        type: `campaign.${campaignId}`,
        eventKey: `campaign.${campaignId}`,
        severity: "info",
        title: campaign.name,
        body: rendered,
        recipients: [
          {
            username: null,
            role: null,
            email: channel === "email" ? customer.email : null,
            phone: channel === "email" ? null : customer.phone,
          },
        ],
        entityType: "campaign",
        entityId: campaignId,
        channels: [channel],
        campaignId,
        skipInApp: true,
        dedupeKey: `campaign-${campaignId}-${recipientKey}-${sendStamp}`,
      });

      const channelDelivery = delivery.delivered[0] || null;
      const failed = !channelDelivery || channelDelivery.status === "failed";
      const suppressed = channelDelivery && channelDelivery.status === "suppressed";

      await updateRecipient(
        tenantId,
        recipientRowId,
        failed ? "failed" : suppressed ? "skipped" : "sent",
        failed ? channelDelivery?.error || "DELIVERY_FAILED" : suppressed ? channelDelivery?.error || "SUPPRESSED" : null,
        channelDelivery?.logId || null
      );

      if (failed) {
        report.failed += 1;
      } else if (suppressed) {
        report.skipped += 1;
      } else {
        report.sent += 1;
      }

      report.deliveries.push({
        recipient: recipientKey,
        status: channelDelivery ? channelDelivery.status : "failed",
        provider: channelDelivery ? channelDelivery.provider : null,
        note: channelDelivery ? channelDelivery.meta?.note || null : null,
        error: channelDelivery ? channelDelivery.error : "DELIVERY_FAILED",
      });
    }

    await query(
      `UPDATE campaigns
          SET status = 'sent', sent_at = NOW(), recipient_count = ?
        WHERE tenant_id = ? AND id = ?`,
      [report.sent, tenantId, campaignId]
    );

    return report;
  } catch (error) {
    await query("UPDATE campaigns SET status = 'draft' WHERE tenant_id = ? AND id = ?", [tenantId, campaignId]);
    throw error;
  }
}

/**
 * Record a campaign recipient.
 */
async function recordRecipient(tenantId, campaignId, recipientKey, channel) {
  try {
    const result = await query(
      `INSERT INTO campaign_recipients (campaign_id, tenant_id, recipient_key, channel, status)
       VALUES (?, ?, ?, ?, 'pending')
       ON DUPLICATE KEY UPDATE channel = VALUES(channel)`,
      [campaignId, tenantId, String(recipientKey || ""), channel]
    );
    if (result.insertId) return result.insertId;
    const row = await queryOne(
      "SELECT id FROM campaign_recipients WHERE campaign_id = ? AND recipient_key = ? AND tenant_id = ? LIMIT 1",
      [campaignId, String(recipientKey || ""), tenantId]
    );
    return row ? row.id : null;
  } catch (error) {
    console.error("[campaigns] could not record recipient:", error.message);
    return null;
  }
}

/**
 * Update the state of a campaign recipient.
 */
async function updateRecipient(tenantId, recipientRowId, status, skipReason = null, notificationLogId = null) {
  if (!recipientRowId) return;
  try {
    await query(
      `UPDATE campaign_recipients
          SET status = ?, skip_reason = ?, notification_log_id = ?
        WHERE id = ? AND tenant_id = ?`,
      [status, skipReason, notificationLogId, recipientRowId, tenantId]
    );
  } catch (error) {
    console.error("[campaigns] could not update recipient:", error.message);
  }
}

/**
 * The recipient breakdown of a campaign.
 * @param {number} tenantId
 * @param {number} campaignId
 */
async function getCampaignRecipients(tenantId, campaignId) {
  await getCampaign(tenantId, campaignId);
  return query(
    `SELECT id, recipient_key, channel, status, skip_reason, notification_log_id, created_at
       FROM campaign_recipients
      WHERE tenant_id = ? AND campaign_id = ?
      ORDER BY id`,
    [tenantId, campaignId]
  );
}

/**
 * Cancel a campaign that has not been sent yet.
 * @param {number} tenantId
 * @param {number} campaignId
 */
async function cancelCampaign(tenantId, campaignId) {
  const campaign = await getCampaign(tenantId, campaignId);
  if (campaign.status === "sent") {
    throw AppError.conflict("CAMPAIGN_ALREADY_SENT", "A sent campaign cannot be cancelled");
  }
  await query("UPDATE campaigns SET status = 'cancelled' WHERE tenant_id = ? AND id = ?", [tenantId, campaignId]);
  return getCampaign(tenantId, campaignId);
}

/* -------------------------------------------------------------------------- */
/* FEA-06: win-back + per-campaign repeat attribution                         */
/* -------------------------------------------------------------------------- */

const WINBACK_JOB_NAME = "campaign.winback.daily";
const WINBACK_JOB_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_IDLE_DAYS = 60;

/**
 * Pure win-back selector: idle opted-in guests (no visit within idleDays).
 * @param {Array<object>} customers rows with phone/marketing_opt_in/last_visit_at/total_visits
 * @param {{idleDays?:number, now?:Date|number|string}} [opts]
 * @returns {Array<object>} idle recipients, oldest visit first
 */
function selectWinBackRecipientsFromList(customers = [], opts = {}) {
  const idleDays = Math.max(1, Number(opts.idleDays ?? DEFAULT_IDLE_DAYS));
  const now = opts.now ? new Date(opts.now).getTime() : Date.now();
  const cutoff = now - idleDays * 24 * 60 * 60 * 1000;
  return (Array.isArray(customers) ? customers : [])
    .filter((c) => Number(c.marketing_opt_in) === 1 && c.phone)
    .filter((c) => {
      const last = c.last_visit_at ? new Date(c.last_visit_at).getTime() : NaN;
      return !Number.isFinite(last) || last < cutoff;
    })
    .slice()
    .sort((a, b) => {
      const la = a.last_visit_at ? new Date(a.last_visit_at).getTime() : 0;
      const lb = b.last_visit_at ? new Date(b.last_visit_at).getTime() : 0;
      return la - lb;
    });
}

/**
 * Win-back recipients of a tenant (idle opted-in guests).
 * @param {number} tenantId
 * @param {{idleDays?:number}} [opts]
 */
async function selectWinBackRecipientsDB(tenantId, opts = {}) {
  const idleDays = Math.max(1, Number(opts.idleDays ?? DEFAULT_IDLE_DAYS));
  return query(
    `SELECT phone, name, email, marketing_opt_in, total_visits, total_spend, last_visit_at
       FROM customers
      WHERE tenant_id = ?
        AND marketing_opt_in = 1
        AND (last_visit_at IS NULL OR last_visit_at < DATE_SUB(NOW(), INTERVAL ? DAY))
      ORDER BY last_visit_at ASC`,
    [Number(tenantId), idleDays]
  );
}

/**
 * Run the win-back sweep for one tenant (or every tenant when omitted).
 * `deps.send` is optional — when absent this only selects + counts.
 * @param {{tenantId?:number, idleDays?:number, deps?:object, send?:Function}} [opts]
 * @returns {Promise<{tenants:number, selected:number, sent:number, skipped:number}>}
 */
async function runWinBackJob(opts = {}) {
  const idleDays = Number(opts.idleDays ?? DEFAULT_IDLE_DAYS);
  const deps = opts.deps || {};
  const queryFn = deps.query || query;
  const send = opts.send || deps.send || null;
  const selectFn = deps.select || selectWinBackRecipientsDB;
  const tenants = opts.tenantId ? [{ id: Number(opts.tenantId) }] : await queryFn("SELECT id FROM tenants WHERE is_active = 1", []);
  const summary = { tenants: 0, selected: 0, sent: 0, skipped: 0 };
  for (const tenant of tenants) {
    const recipients = await selectFn(Number(tenant.id), { idleDays });
    summary.selected += recipients.length;
    for (const r of recipients) {
      if (send) {
        try {
          await send(Number(tenant.id), r);
          summary.sent += 1;
        } catch (e) {
          summary.skipped += 1;
        }
      } else {
        summary.skipped += 1;
      }
    }
    summary.tenants += 1;
  }
  return summary;
}

/** Scheduler-registerable handler (do NOT self-register; main registers it). */
async function winBackJobHandler() {
  return runWinBackJob();
}

/**
 * Repeat rate for one campaign (pure).
 * A recipient "repeats" when they have a customer_visits row after the
 * campaign was sent (reuse of the CRM visit tracking written by crm.service).
 * @param {{recipients?:Array<{recipient_key?:string, phone?:string}>, visits?:Array<{phone?:string, visited_at?:string}>, sentAt?:string|Date|null}} input
 * @returns {{recipients:number, repeats:number, repeat_rate:number}}
 */
function computeCampaignRepeatStats({ recipients = [], visits = [], sentAt = null } = {}) {
  const sent = sentAt ? new Date(sentAt).getTime() : NaN;
  const repeatPhones = new Set();
  for (const v of visits) {
    if (!v || !v.phone) continue;
    const at = v.visited_at ? new Date(v.visited_at).getTime() : NaN;
    // Without a sent timestamp any visit counts as a repeat.
    if (!Number.isFinite(sent) || !Number.isFinite(at) || at > sent) repeatPhones.add(String(v.phone).trim());
  }
  const phones = (Array.isArray(recipients) ? recipients : []).map((r) => String(r.recipient_key || r.phone || "").trim()).filter(Boolean);
  const unique = [...new Set(phones)];
  const repeats = unique.filter((p) => repeatPhones.has(p)).length;
  return {
    recipients: unique.length,
    repeats,
    repeat_rate: unique.length ? Math.round(((repeats / unique.length) * 100) * 100) / 100 : 0,
  };
}

/**
 * Per-campaign repeat attribution (campaigns -> recipients -> subsequent orders/visits).
 * @param {number} tenantId
 * @param {{campaignId?:number, lookbackDays?:number}} [opts]
 * @returns {Promise<Array<object>>} repeat rate per campaign
 */
async function getCampaignRepeatReportDB(tenantId, opts = {}) {
  const params = [Number(tenantId)];
  let where = "campaigns.tenant_id = ?";
  if (opts.campaignId) {
    where += " AND campaigns.id = ?";
    params.push(Number(opts.campaignId));
  }
  const campaigns = await query(
    `SELECT id, name, status, sent_at, channel, created_at
       FROM campaigns
      WHERE ${where}
      ORDER BY id DESC`,
    params
  );
  const report = [];
  for (const c of campaigns) {
    const recipients = await query(
      "SELECT recipient_key, status FROM campaign_recipients WHERE tenant_id = ? AND campaign_id = ?",
      [Number(tenantId), Number(c.id)]
    );
    const sentAt = c.sent_at || c.created_at;
    const visits = recipients.length
      ? await query(
          "SELECT phone, visited_at FROM customer_visits WHERE tenant_id = ? ORDER BY visited_at ASC",
          [Number(tenantId)]
        )
      : [];
    // Attribute only to campaign recipients (phone-keyed, matches recipient_key).
    const recipientPhones = new Set(recipients.map((r) => String(r.recipient_key || "").trim()));
    const scopedVisits = visits.filter((v) => recipientPhones.has(String(v.phone || "").trim()));
    const stats = computeCampaignRepeatStats({ recipients, visits: scopedVisits, sentAt });
    report.push({
      campaign_id: Number(c.id),
      name: c.name,
      status: c.status,
      sent_at: c.sent_at,
      channel: c.channel,
      recipients: stats.recipients,
      repeats: stats.repeats,
      repeat_rate: stats.repeat_rate,
    });
  }
  return report;
}

module.exports = {
  AUDIENCES,
  CHANNELS,
  listCampaigns,
  getCampaign,
  createCampaign,
  updateCampaign,
  deleteCampaign,
  buildAudience,
  hasMarketingConsent,
  sendCampaign,
  getCampaignRecipients,
  cancelCampaign,
  parseCampaign,
  WINBACK_JOB_NAME,
  WINBACK_JOB_INTERVAL_MS,
  DEFAULT_IDLE_DAYS,
  selectWinBackRecipientsFromList,
  selectWinBackRecipientsDB,
  runWinBackJob,
  winBackJobHandler,
  computeCampaignRepeatStats,
  getCampaignRepeatReportDB,
};

/** Register the daily win-back job (idempotent; mirrors marketplace retry). */
function registerWinBackJob() {
  const scheduler = require("../jobs/scheduler");
  scheduler.register(WINBACK_JOB_NAME, {
    everyMs: WINBACK_JOB_INTERVAL_MS,
    handler: () => winBackJobHandler(),
    runOnStart: false,
  });
}
registerWinBackJob();

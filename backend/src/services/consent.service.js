/**
 * Marketing consent records (feature 11.12).
 *
 * `customers.marketing_opt_in` is a single boolean that cannot express "yes to
 * WhatsApp, no to e-mail", cannot say when consent was given, and cannot name
 * the policy version the guest agreed to. This module keeps one row per
 * customer + channel and mirrors the aggregate back onto the legacy column so
 * older campaign code keeps working.
 *
 * Consent defaults to DENIED for every marketing channel: a missing row is not
 * permission.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

const CHANNELS = [
  "marketing_email",
  "marketing_sms",
  "marketing_whatsapp",
  "analytics",
  "profiling",
  "third_party",
];

const MARKETING_CHANNELS = CHANNELS.filter((channel) => channel.startsWith("marketing_"));

/** Which consent a campaign channel needs. */
const CAMPAIGN_CONSENT = {
  email: "marketing_email",
  sms: "marketing_sms",
  whatsapp: "marketing_whatsapp",
  push: "marketing_sms",
};

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/** Normalise a consent request. */
function normaliseConsent(payload = {}) {
  const channel = String(payload.channel || "").trim();
  if (!CHANNELS.includes(channel)) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      `channel must be one of ${CHANNELS.join(", ")}`
    );
  }
  return {
    channel,
    granted: payload.granted === true || payload.granted === 1 || payload.granted === "1",
    source: payload.source ? String(payload.source).slice(0, 64) : null,
    policy_version: payload.policy_version ? String(payload.policy_version).slice(0, 32) : null,
  };
}

/**
 * Fold consent rows into a channel → decision map. Missing rows deny.
 * @param {Array} rows
 * @param {string[]} [channels]
 */
function summariseConsents(rows, channels = CHANNELS) {
  const summary = {};
  for (const channel of channels) summary[channel] = { granted: false, updated_at: null };
  for (const row of rows || []) {
    if (!summary[row.channel]) continue;
    summary[row.channel] = {
      granted: Number(row.granted) === 1,
      updated_at: row.updated_at || row.created_at || null,
      granted_at: row.granted_at || null,
      revoked_at: row.revoked_at || null,
      policy_version: row.policy_version || null,
    };
  }
  return summary;
}

/** May this channel be used for marketing? Default deny. */
function isMarketingAllowed(summary, channel) {
  const entry = summary && summary[channel];
  return Boolean(entry && entry.granted);
}

/** The aggregate `customers.marketing_opt_in` value for a consent summary. */
function aggregateOptIn(summary) {
  return MARKETING_CHANNELS.some((channel) => isMarketingAllowed(summary, channel)) ? 1 : 0;
}

/** The consent code a campaign channel requires. */
function consentForCampaignChannel(channel) {
  return CAMPAIGN_CONSENT[String(channel)] || null;
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

exports.recordConsentDB = async (tenantId, payload = {}, ctx = {}) => {
  const { withTransaction } = pool();
  const consent = normaliseConsent(payload);
  const phone = String(payload.customer_phone || "").trim();
  if (!phone || phone.length > 20) {
    throw AppError.badRequest("VALIDATION_ERROR", "customer_phone is required");
  }

  const row = await withTransaction(async (conn) => {
    const [existingRows] = await conn.query(
      `SELECT * FROM customer_consents
        WHERE tenant_id = ? AND customer_phone = ? AND channel = ? FOR UPDATE`,
      [tenantId, phone, consent.channel]
    );
    const existing = existingRows[0];

    if (existing) {
      await conn.query(
        `UPDATE customer_consents
            SET granted = ?, source = ?, policy_version = ?, ip_address = ?, user_agent = ?,
                granted_at = ?, revoked_at = ?
          WHERE id = ? AND tenant_id = ?`,
        [
          consent.granted ? 1 : 0,
          consent.source,
          consent.policy_version,
          ctx.ip || null,
          ctx.user_agent || null,
          consent.granted ? new Date() : existing.granted_at,
          consent.granted ? null : new Date(),
          existing.id,
          tenantId,
        ]
      );
    } else {
      await conn.query(
        `INSERT INTO customer_consents
           (tenant_id, customer_phone, channel, granted, source, policy_version,
            ip_address, user_agent, granted_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          phone,
          consent.channel,
          consent.granted ? 1 : 0,
          consent.source,
          consent.policy_version,
          ctx.ip || null,
          ctx.user_agent || null,
          consent.granted ? new Date() : null,
          consent.granted ? null : new Date(),
        ]
      );
    }

    /* Mirror the aggregate onto the legacy campaign filter. */
    if (MARKETING_CHANNELS.includes(consent.channel)) {
      const [aggregateRows] = await conn.query(
        `SELECT COUNT(*) AS n FROM customer_consents
          WHERE tenant_id = ? AND customer_phone = ? AND granted = 1
            AND channel IN (${MARKETING_CHANNELS.map(() => "?").join(",")})`,
        [tenantId, phone, ...MARKETING_CHANNELS]
      );
      const aggregate = Number(aggregateRows[0] && aggregateRows[0].n) > 0 ? 1 : 0;
      await conn.query(
        `UPDATE customers SET marketing_opt_in = ? WHERE tenant_id = ? AND phone = ?`,
        [aggregate, tenantId, phone]
      );
    }

    const [rows] = await conn.query(
      `SELECT * FROM customer_consents
        WHERE tenant_id = ? AND customer_phone = ? AND channel = ? LIMIT 1`,
      [tenantId, phone, consent.channel]
    );
    return rows[0];
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "customer_consent",
        entity_id: row.id,
        summary: `${consent.channel} consent ${consent.granted ? "granted" : "withdrawn"}`,
        after: { channel: consent.channel, granted: consent.granted, source: consent.source },
      },
      { tenant_id: tenantId, username: ctx.username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return row;
};

exports.listConsentsDB = async (tenantId, phone) => {
  const { query } = pool();
  if (!phone) throw AppError.badRequest("VALIDATION_ERROR", "customer_phone is required");
  return query(
    `SELECT * FROM customer_consents WHERE tenant_id = ? AND customer_phone = ? ORDER BY channel`,
    [tenantId, String(phone)]
  );
};

exports.getConsentSummaryDB = async (tenantId, phone) => {
  const rows = await exports.listConsentsDB(tenantId, phone);
  return summariseConsents(rows);
};

/** Withdraw every channel for one customer. */
exports.revokeAllDB = async (tenantId, phone, ctx = {}) => {
  const { withTransaction } = pool();
  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE customer_consents
          SET granted = 0, revoked_at = NOW()
        WHERE tenant_id = ? AND customer_phone = ? AND granted = 1`,
      [tenantId, String(phone)]
    );
    await conn.query(`UPDATE customers SET marketing_opt_in = 0 WHERE tenant_id = ? AND phone = ?`, [
      tenantId,
      String(phone),
    ]);
  });
  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "customer_consent",
        entity_id: String(phone),
        summary: "All marketing consent withdrawn",
      },
      { tenant_id: tenantId, username: ctx.username }
    );
  } catch (e) {
    /* ignore */
  }
  return exports.getConsentSummaryDB(tenantId, phone);
};

/**
 * Batch lookup used by the campaign sender: a Map of phone → allowed for the
 * consent the campaign channel requires. Customers without an explicit row are
 * absent from the map (the caller falls back to `marketing_opt_in`).
 */
exports.resolveChannelConsentsDB = async (tenantId, phones, campaignChannel) => {
  const consentChannel = consentForCampaignChannel(campaignChannel);
  const map = new Map();
  if (!consentChannel || !Array.isArray(phones) || !phones.length) return map;

  const { query } = pool();
  const cleaned = [...new Set(phones.map((phone) => String(phone || "").trim()).filter(Boolean))].slice(
    0,
    5000
  );
  if (!cleaned.length) return map;

  const rows = await query(
    `SELECT customer_phone, granted FROM customer_consents
      WHERE tenant_id = ? AND channel = ?
        AND customer_phone IN (${cleaned.map(() => "?").join(",")})`,
    [tenantId, consentChannel, ...cleaned]
  );
  for (const row of rows) map.set(row.customer_phone, Number(row.granted) === 1);
  return map;
};

exports.CHANNELS = CHANNELS;
exports.MARKETING_CHANNELS = MARKETING_CHANNELS;
exports.CAMPAIGN_CONSENT = CAMPAIGN_CONSENT;
exports.normaliseConsent = normaliseConsent;
exports.summariseConsents = summariseConsents;
exports.isMarketingAllowed = isMarketingAllowed;
exports.aggregateOptIn = aggregateOptIn;
exports.consentForCampaignChannel = consentForCampaignChannel;

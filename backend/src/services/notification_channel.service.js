/**
 * Notification channel providers.
 *
 * Every channel implements the same tiny provider interface:
 *
 *   {
 *     id: string,
 *     label: string,
 *     isSandbox: boolean,
 *     send(payload) -> Promise<DeliveryResult>
 *   }
 *
 * `DeliveryResult` is
 *   { status, provider, providerMessageId, cost, error, meta }
 * where `status` is one of the `notification_logs.status` values
 * ('queued' | 'sent' | 'delivered' | 'failed' | 'suppressed').
 *
 * HONESTY RULE
 * ------------
 * The SMS and WhatsApp providers shipped here are SANDBOX implementations.
 * They never talk to a carrier. They report status 'queued' (NOT 'sent' and
 * NOT 'delivered'), they are tagged `provider: "sandbox_*"` and they carry
 * `meta.sandbox = true` plus a human readable `meta.note`. Nothing in this
 * file may ever claim that a real message reached a phone.
 *
 * The WhatsApp provider upgrades to the real Twilio Business API only when the
 * tenant has stored live Twilio credentials *and* the integration is running
 * in `live` mode; in that case the reported status is derived from the actual
 * HTTP response of Twilio.
 */

const nodemailer = require("nodemailer");
const { queryOne } = require("../db/pool");
const { CONFIG } = require("../config");
const credentialCrypto = require("../utils/crypto");

/** Delivery statuses (mirrors `notification_logs.status`). */
const STATUS = {
  QUEUED: "queued",
  SENT: "sent",
  DELIVERED: "delivered",
  FAILED: "failed",
  SUPPRESSED: "suppressed",
};

/** Channels the platform knows about. */
const CHANNELS = ["in_app", "email", "sms", "whatsapp", "push"];

/**
 * Read a tenant setting, transparently decrypting credential-style values.
 * @param {number} tenantId
 * @param {string} key
 * @returns {Promise<string|null>}
 */
async function readTenantSetting(tenantId, key) {
  const row = await queryOne(
    "SELECT setting_value FROM tenant_settings WHERE tenant_id = ? AND setting_key = ? LIMIT 1",
    [tenantId, key]
  );
  if (!row || row.setting_value === null || row.setting_value === undefined) return null;

  const raw = String(row.setting_value);
  // Credential values are stored as the JSON envelope produced by utils/crypto.
  if (raw.startsWith("{") && raw.includes("\"iv\"")) {
    try {
      return credentialCrypto.decrypt(JSON.parse(raw));
    } catch (error) {
      return raw;
    }
  }
  return raw;
}

/**
 * Resolve the SMTP transport settings for a tenant.
 * Falls back to the process level configuration when the tenant has no
 * dedicated SMTP setup.
 * @param {number} tenantId
 */
async function resolveSmtpConfig(tenantId) {
  const host = await readTenantSetting(tenantId, "smtp_host");
  if (!host) {
    if (!CONFIG.SMTP_HOST) return { configured: false, reason: "SMTP_NOT_CONFIGURED" };
    return {
      configured: true,
      host: CONFIG.SMTP_HOST,
      port: Number(CONFIG.SMTP_PORT) || 587,
      user: CONFIG.SMTP_EMAIL,
      pass: CONFIG.SMTP_PASSWORD,
      from: CONFIG.SMTP_EMAIL,
      source: "platform",
    };
  }

  const port = Number(await readTenantSetting(tenantId, "smtp_port")) || 587;
  const user = await readTenantSetting(tenantId, "smtp_user");
  const pass = await readTenantSetting(tenantId, "smtp_password");
  const from = (await readTenantSetting(tenantId, "smtp_from")) || user;

  if (!user || !pass) {
    return { configured: false, reason: "SMTP_CREDENTIALS_MISSING" };
  }

  return { configured: true, host, port, user, pass, from, source: "tenant" };
}

/* -------------------------------------------------------------------------- */
/* Providers                                                                   */
/* -------------------------------------------------------------------------- */

/** In-app notifications are stored by the notification engine itself. */
const inAppProvider = {
  id: "in_app",
  label: "In-app",
  isSandbox: false,
  async send() {
    return {
      status: STATUS.SENT,
      provider: "in_app",
      providerMessageId: null,
      cost: 0,
      error: null,
      meta: { note: "Delivered to the in-app inbox." },
    };
  },
};

/** Real e-mail through the tenant's SMTP server (nodemailer). */
const emailProvider = {
  id: "email",
  label: "Email",
  isSandbox: false,
  async send({ tenantId, to, subject, body, html }) {
    const smtp = await resolveSmtpConfig(tenantId);
    if (!smtp.configured) {
      return {
        status: STATUS.SUPPRESSED,
        provider: "email",
        providerMessageId: null,
        cost: 0,
        error: smtp.reason,
        meta: { note: "No SMTP transport is configured for this tenant." },
      };
    }

    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.port === 465,
        auth: { user: smtp.user, pass: smtp.pass },
      });

      const info = await transporter.sendMail({
        from: smtp.from,
        to,
        subject: subject || "RestroPro notification",
        text: body || "",
        ...(html ? { html } : {}),
      });

      return {
        status: STATUS.SENT,
        provider: "email",
        providerMessageId: info && info.messageId ? String(info.messageId) : null,
        cost: 0,
        error: null,
        meta: { note: "Handed to the SMTP server.", smtpSource: smtp.source },
      };
    } catch (error) {
      return {
        status: STATUS.FAILED,
        provider: "email",
        providerMessageId: null,
        cost: 0,
        error: error.message,
        meta: { note: "The SMTP server rejected the message." },
      };
    }
  },
};

/**
 * SMS — SANDBOX.
 * No carrier is contacted. The message is only recorded.
 */
const smsProvider = {
  id: "sandbox_sms",
  label: "SMS (sandbox)",
  isSandbox: true,
  async send({ to }) {
    return {
      status: STATUS.QUEUED,
      provider: "sandbox_sms",
      providerMessageId: `sandbox-sms-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      cost: 0,
      error: null,
      meta: {
        sandbox: true,
        note: "SANDBOX: the SMS was NOT delivered to a phone. No SMS gateway is configured.",
        destination: to,
      },
    };
  },
};

/**
 * WhatsApp — sandbox by default, Twilio Business API when live credentials
 * are present.
 */
const whatsappProvider = {
  id: "sandbox_whatsapp",
  label: "WhatsApp (sandbox)",
  isSandbox: true,
  async send({ tenantId, to, body }) {
    const credentials = await readTwilioCredentials(tenantId);

    if (!credentials.configured || credentials.mode !== "live") {
      return {
        status: STATUS.QUEUED,
        provider: "sandbox_whatsapp",
        providerMessageId: `sandbox-wa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        cost: 0,
        error: null,
        meta: {
          sandbox: true,
          note: "SANDBOX: the WhatsApp message was NOT delivered. Configure live Twilio credentials to enable real sending.",
          destination: to,
        },
      };
    }

    try {
      const response = await postTwilioMessage(credentials, to, body);
      if (response.ok) {
        return {
          status: STATUS.SENT,
          provider: "twilio_whatsapp",
          providerMessageId: response.body && response.body.sid ? response.body.sid : null,
          cost: 0,
          error: null,
          meta: { note: "Accepted by the Twilio Business API.", destination: to },
        };
      }
      return {
        status: STATUS.FAILED,
        provider: "twilio_whatsapp",
        providerMessageId: null,
        cost: 0,
        error: `Twilio responded with HTTP ${response.status}`,
        meta: { note: "The Twilio Business API rejected the message.", destination: to },
      };
    } catch (error) {
      return {
        status: STATUS.FAILED,
        provider: "twilio_whatsapp",
        providerMessageId: null,
        cost: 0,
        error: error.message,
        meta: { note: "Could not reach the Twilio Business API.", destination: to },
      };
    }
  },
};

/** Push — SANDBOX (no APNs / FCM transport is wired up in this deployment). */
const pushProvider = {
  id: "sandbox_push",
  label: "Push (sandbox)",
  isSandbox: true,
  async send({ to }) {
    return {
      status: STATUS.QUEUED,
      provider: "sandbox_push",
      providerMessageId: `sandbox-push-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      cost: 0,
      error: null,
      meta: {
        sandbox: true,
        note: "SANDBOX: the push notification was NOT delivered to a device.",
        destination: to,
      },
    };
  },
};

/* -------------------------------------------------------------------------- */
/* Twilio helpers                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Load the tenant's Twilio credentials from `gateway_credentials`.
 * @param {number} tenantId
 */
async function readTwilioCredentials(tenantId) {
  const row = await queryOne(
    "SELECT credentials, mode, is_active FROM gateway_credentials WHERE tenant_id = ? AND gateway = ? LIMIT 1",
    [tenantId, "twilio_whatsapp"]
  );
  if (!row || Number(row.is_active) !== 1) return { configured: false, mode: "sandbox" };

  let parsed = null;
  try {
    parsed = typeof row.credentials === "string" ? JSON.parse(row.credentials) : row.credentials;
  } catch (error) {
    parsed = null;
  }
  if (!parsed || !parsed.account_sid || !parsed.auth_token) {
    return { configured: false, mode: row.mode || "sandbox" };
  }
  return {
    configured: true,
    mode: row.mode || "sandbox",
    accountSid: parsed.account_sid,
    authToken: parsed.auth_token,
    from: parsed.from || parsed.phone_number || "",
  };
}

/**
 * POST a WhatsApp message through the Twilio Business API.
 * @param {object} credentials
 * @param {string} to
 * @param {string} body
 */
async function postTwilioMessage(credentials, to, body) {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${credentials.accountSid}/Messages.json`;
  const payload = new URLSearchParams({
    From: `whatsapp:${credentials.from}`,
    To: `whatsapp:${to}`,
    Body: body || "",
  });

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${credentials.accountSid}:${credentials.authToken}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: payload.toString(),
  });

  let parsed = null;
  try {
    parsed = await response.json();
  } catch (error) {
    parsed = null;
  }

  return { ok: response.ok, status: response.status, body: parsed };
}

/* -------------------------------------------------------------------------- */
/* Dispatch                                                                    */
/* -------------------------------------------------------------------------- */

/** Provider lookup by channel. */
const PROVIDERS = {
  in_app: inAppProvider,
  email: emailProvider,
  sms: smsProvider,
  whatsapp: whatsappProvider,
  push: pushProvider,
};

/**
 * Get the provider of a channel.
 * @param {string} channel
 */
function getProvider(channel) {
  return PROVIDERS[channel] || null;
}

/**
 * Dispatch a message on a channel.
 *
 * Never throws — a failed delivery is reported through the returned result so
 * the caller can write an honest delivery log.
 *
 * @param {object} payload { tenantId, channel, to, subject, body, meta }
 * @returns {Promise<{status:string, provider:string, providerMessageId:?string, cost:number, error:?string, meta:object}>}
 */
async function dispatch({ tenantId, channel, to, subject, body, html, meta }) {
  const provider = getProvider(channel);
  if (!provider) {
    return {
      status: STATUS.FAILED,
      provider: "unknown",
      providerMessageId: null,
      cost: 0,
      error: `UNSUPPORTED_CHANNEL:${channel}`,
      meta: { ...(meta || {}) },
    };
  }

  if (!to) {
    return {
      status: STATUS.SUPPRESSED,
      provider: provider.id,
      providerMessageId: null,
      cost: 0,
      error: "NO_DESTINATION",
      meta: { ...(meta || {}) },
    };
  }

  try {
    const result = await provider.send({ tenantId, to, subject, body, html, meta });
    return {
      status: result.status,
      provider: result.provider || provider.id,
      providerMessageId: result.providerMessageId || null,
      cost: Number(result.cost || 0),
      error: result.error || null,
      meta: { ...(meta || {}), ...(result.meta || {}) },
    };
  } catch (error) {
    return {
      status: STATUS.FAILED,
      provider: provider.id,
      providerMessageId: null,
      cost: 0,
      error: error.message,
      meta: { ...(meta || {}) },
    };
  }
}

/**
 * Which channels are available for a tenant.
 * @param {number} tenantId
 */
async function getAvailableChannels(tenantId) {
  const smtp = await resolveSmtpConfig(tenantId);
  const twilio = await readTwilioCredentials(tenantId);
  return CHANNELS.map((channel) => {
    const provider = getProvider(channel);
    let available = true;
    let note = null;

    if (channel === "email") {
      available = smtp.configured;
      note = smtp.configured ? null : "No SMTP transport is configured for this tenant.";
    }
    if (channel === "whatsapp") {
      available = true;
      note =
        twilio.configured && twilio.mode === "live"
          ? null
          : "Sandbox provider — messages are recorded but never delivered.";
    }
    if (channel === "sms" || channel === "push") {
      note = "Sandbox provider — messages are recorded but never delivered.";
    }

    return {
      channel,
      provider: provider ? provider.id : null,
      label: provider ? provider.label : channel,
      isSandbox: provider ? provider.isSandbox : true,
      available,
      note,
    };
  });
}

module.exports = {
  STATUS,
  CHANNELS,
  PROVIDERS,
  getProvider,
  dispatch,
  getAvailableChannels,
  resolveSmtpConfig,
  readTenantSetting,
};

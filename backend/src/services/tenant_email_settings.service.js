/**
 * Per tenant SMTP settings.
 *
 * Every tenant may bring its own SMTP server. The password is encrypted with
 * `src/utils/crypto.js` (AES-256-GCM) before it is written and it is NEVER
 * returned by a read endpoint — the API only reports whether it is set.
 *
 * The transport falls back to the platform SMTP configuration when a tenant
 * has no settings of its own.
 */

const { query, queryOne } = require("../db/pool");
const { CONFIG } = require("../config");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");

/**
 * Domain-separation label (SEC-07). Binds SMTP-password ciphertexts to this
 * subsystem so they cannot be replayed as credentials in another domain that
 * shares CREDENTIAL_ENCRYPTION_KEY.
 */
const SMTP_PASSWORD_AAD = JSON.stringify(["credential:v1", "tenant-email-settings", "smtp-password"]);

/**
 * Decrypt a stored password envelope.
 * @param {string|null} raw
 * @returns {string|null}
 */
function decryptSecret(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return null;
    }
  }
  if (!parsed || !parsed.iv || !parsed.content || !parsed.tag) return null;
  try {
    try {
      return credentialCrypto.decrypt(parsed, SMTP_PASSWORD_AAD);
    } catch (aadError) {
      // Legacy envelopes were written without a domain AAD; keep them
      // readable until they are re-encrypted on the next settings save.
      return credentialCrypto.decrypt(parsed);
    }
  } catch (error) {
    return null;
  }
}

/**
 * The masked settings of a tenant — no secret material.
 * @param {number} tenantId
 */
async function getTenantEmailSettingsDB(tenantId) {
  const row = await queryOne(
    `SELECT id, tenant_id, host, port, use_tls, use_ssl, username, from_name, from_email,
            is_active, last_verified_at, created_at, updated_at, password_encrypted
       FROM tenant_email_settings
      WHERE tenant_id = ?
      LIMIT 1`,
    [tenantId]
  );
  if (!row) return null;

  return {
    id: row.id,
    host: row.host,
    port: Number(row.port) || 587,
    use_tls: Number(row.use_tls) === 1,
    use_ssl: Number(row.use_ssl) === 1,
    username: row.username || null,
    from_name: row.from_name || null,
    from_email: row.from_email || null,
    is_active: Number(row.is_active) === 1,
    credentials_configured: Boolean(row.password_encrypted),
    last_verified_at: row.last_verified_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * The settings WITH the decrypted password. INTERNAL ONLY — never returned to
 * a browser.
 *
 * @param {number} tenantId
 */
async function getTenantEmailSettingsWithSecretDB(tenantId) {
  const row = await queryOne(
    `SELECT id, tenant_id, host, port, use_tls, use_ssl, username, password_encrypted,
            from_name, from_email, is_active
       FROM tenant_email_settings
      WHERE tenant_id = ?
      LIMIT 1`,
    [tenantId]
  );
  if (!row) return null;
  return {
    id: row.id,
    host: row.host,
    port: Number(row.port) || 587,
    use_tls: Number(row.use_tls) === 1,
    use_ssl: Number(row.use_ssl) === 1,
    username: row.username || null,
    password: decryptSecret(row.password_encrypted),
    from_name: row.from_name || null,
    from_email: row.from_email || null,
    is_active: Number(row.is_active) === 1,
  };
}

/**
 * Store (or replace) the SMTP settings of a tenant.
 *
 * @param {number} tenantId
 * @param {object} data
 * @returns {Promise<number>} the row id
 */
async function saveTenantEmailSettingsDB(tenantId, data = {}) {
  const host = String(data.host || "").trim();
  if (!host) throw AppError.badRequest("VALIDATION_ERROR", "The SMTP host is required");

  const port = Number(data.port) || 587;
  const useSsl = data.use_ssl === true || data.use_ssl === 1;
  const useTls = data.use_tls === undefined ? !useSsl : data.use_tls === true || data.use_tls === 1;

  let encryptedPassword = null;
  if (data.password !== undefined && data.password !== null && data.password !== "") {
    if (!credentialCrypto.isConfigured()) {
      throw AppError.internal(
        "CREDENTIAL_ENCRYPTION_NOT_CONFIGURED",
        "CREDENTIAL_ENCRYPTION_KEY is not configured on the server"
      );
    }
    encryptedPassword = JSON.stringify(
      credentialCrypto.encrypt(String(data.password), SMTP_PASSWORD_AAD)
    );
  }

  const existing = await queryOne(
    `SELECT id, password_encrypted FROM tenant_email_settings WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );

  if (existing) {
    await query(
      `UPDATE tenant_email_settings
          SET host = ?, port = ?, use_tls = ?, use_ssl = ?, username = ?,
              password_encrypted = COALESCE(?, password_encrypted),
              from_name = ?, from_email = ?, is_active = ?, updated_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [
        host,
        port,
        useTls ? 1 : 0,
        useSsl ? 1 : 0,
        data.username ? String(data.username).trim() : null,
        encryptedPassword,
        data.from_name ? String(data.from_name).trim() : null,
        data.from_email ? String(data.from_email).trim() : null,
        data.is_active === false || data.is_active === 0 ? 0 : 1,
        existing.id,
        tenantId,
      ]
    );
    return existing.id;
  }

  const rows = await query(
    `INSERT INTO tenant_email_settings
       (tenant_id, host, port, use_tls, use_ssl, username, password_encrypted, from_name, from_email, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      host,
      port,
      useTls ? 1 : 0,
      useSsl ? 1 : 0,
      data.username ? String(data.username).trim() : null,
      encryptedPassword,
      data.from_name ? String(data.from_name).trim() : null,
      data.from_email ? String(data.from_email).trim() : null,
      data.is_active === false || data.is_active === 0 ? 0 : 1,
    ]
  );
  return rows.insertId;
}

/**
 * Delete the SMTP settings of a tenant (it falls back to the platform SMTP).
 * @param {number} tenantId
 */
async function deleteTenantEmailSettingsDB(tenantId) {
  await query(`DELETE FROM tenant_email_settings WHERE tenant_id = ?`, [tenantId]);
  return { deleted: true };
}

/**
 * The name of the business of a tenant.
 * @param {number} tenantId
 * @returns {Promise<string|null>}
 */
async function resolveBusinessName(tenantId) {
  const store = await queryOne(
    `SELECT store_name FROM store_details WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );
  if (store && store.store_name) return store.store_name;
  const tenant = await queryOne(`SELECT name FROM tenants WHERE id = ? LIMIT 1`, [tenantId]);
  return tenant && tenant.name ? tenant.name : null;
}

/**
 * The SMTP transport of a tenant.
 *
 * The tenant settings win; the platform SMTP is the fallback.
 *
 * @param {number} tenantId
 * @returns {Promise<{configured:boolean, source:string, host?:string, port?:number, secure?:boolean, user?:string, pass?:string, from?:string, reason?:string}>}
 */
async function resolveSmtpConfig(tenantId) {
  const settings = await getTenantEmailSettingsWithSecretDB(tenantId);

  if (settings && settings.is_active && settings.host) {
    if (!settings.username || !settings.password) {
      return { configured: false, source: "tenant", reason: "SMTP_CREDENTIALS_MISSING" };
    }
    return {
      configured: true,
      source: "tenant",
      host: settings.host,
      port: settings.port,
      secure: settings.use_ssl === true || settings.port === 465,
      user: settings.username,
      pass: settings.password,
      from: settings.from_email || settings.username,
    };
  }

  if (!CONFIG.SMTP_HOST) {
    return { configured: false, source: "platform", reason: "SMTP_NOT_CONFIGURED" };
  }

  return {
    configured: true,
    source: "platform",
    host: CONFIG.SMTP_HOST,
    port: Number(CONFIG.SMTP_PORT) || 587,
    secure: Number(CONFIG.SMTP_PORT) === 465,
    user: CONFIG.SMTP_EMAIL,
    pass: CONFIG.SMTP_PASSWORD,
    from: CONFIG.SMTP_EMAIL,
  };
}

/**
 * The "From" name of a tenant.
 *
 * tenant From name -> business name -> the platform name.
 *
 * @param {number} tenantId
 * @returns {Promise<{name:string, source:string}>}
 */
async function resolveFromName(tenantId) {
  const settings = await getTenantEmailSettingsWithSecretDB(tenantId);
  if (settings && settings.from_name) return { name: settings.from_name, source: "tenant" };

  const businessName = await resolveBusinessName(tenantId);
  if (businessName) return { name: businessName, source: "business" };

  return { name: "RestroPro", source: "platform" };
}

module.exports = {
  decryptSecret,
  getTenantEmailSettingsDB,
  getTenantEmailSettingsWithSecretDB,
  saveTenantEmailSettingsDB,
  deleteTenantEmailSettingsDB,
  resolveBusinessName,
  resolveSmtpConfig,
  resolveFromName,
};

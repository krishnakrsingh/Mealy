/**
 * Per-tenant settings.
 *
 * `tenant_settings` is a typed key/value store scoped to a tenant. The typed
 * accessors below are the only supported way to read and write it, so a value
 * always round-trips with the type it was stored with.
 *
 * The hot getters (`getCurrency`, `getTimezone`, `getBusinessDayStartHour`)
 * fall back to the tenant record and the store settings when the key has
 * never been written.
 */

const { AppError } = require("../utils/errors");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/** Supported value types. */
const SETTING_TYPES = {
  STRING: "string",
  NUMBER: "number",
  BOOLEAN: "boolean",
  JSON: "json",
};

const VALID_TYPES = new Set(Object.values(SETTING_TYPES));

/** Keys used by the platform. */
const SETTING_KEYS = {
  BUSINESS_DAY_START_HOUR: "business_day_start_hour",
  CURRENCY: "currency",
  TIMEZONE: "timezone",
  INVOICE_PREFIX: "invoice_prefix",
  ORDER_NUMBER_PREFIX: "order_number_prefix",
  SERVICE_CHARGE: "service_charge",
  TAX_INCLUSIVE: "tax_inclusive",
  GST_REGISTERED: "gst_registered",
  GSTIN: "gstin",
  FSSAI_LICENSE: "fssai_license",
  SAC_CODE: "sac_code",
  LOYALTY_ENABLED: "loyalty_enabled",
  TIPS_ENABLED: "tips_enabled",
  QUICK_ORDER_MODE: "quick_order_mode",
};

const CACHE_TTL_MS = 30 * 1000;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Infer the storage type of a value.
 * @param {*} value
 * @returns {string}
 */
function inferSettingType(value) {
  if (typeof value === "boolean") return SETTING_TYPES.BOOLEAN;
  if (typeof value === "number") return SETTING_TYPES.NUMBER;
  if (value !== null && typeof value === "object") return SETTING_TYPES.JSON;
  return SETTING_TYPES.STRING;
}

/**
 * Serialise a value for storage.
 * @param {*} value
 * @param {string} [type]
 * @returns {{type: string, stored: string|null}}
 */
function serializeSetting(value, type) {
  const resolved = type && VALID_TYPES.has(type) ? type : inferSettingType(value);
  if (value === null || value === undefined) {
    return { type: resolved, stored: null };
  }
  if (resolved === SETTING_TYPES.JSON) {
    return { type: resolved, stored: JSON.stringify(value) };
  }
  if (resolved === SETTING_TYPES.BOOLEAN) {
    return { type: resolved, stored: value ? "1" : "0" };
  }
  if (resolved === SETTING_TYPES.NUMBER) {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      throw AppError.badRequest("INVALID_SETTING_VALUE", "Setting value must be a number");
    }
    return { type: resolved, stored: String(num) };
  }
  return { type: resolved, stored: String(value) };
}

/**
 * Parse a stored value back into its typed representation.
 * @param {string|null} stored
 * @param {string} [type]
 * @returns {*}
 */
function parseSetting(stored, type) {
  if (stored === null || stored === undefined) return null;
  const resolved = type && VALID_TYPES.has(type) ? type : SETTING_TYPES.STRING;

  if (resolved === SETTING_TYPES.JSON) {
    try {
      return JSON.parse(stored);
    } catch (e) {
      return null;
    }
  }
  if (resolved === SETTING_TYPES.BOOLEAN) {
    return stored === "1" || stored === "true" || stored === "TRUE";
  }
  if (resolved === SETTING_TYPES.NUMBER) {
    const num = Number(stored);
    return Number.isFinite(num) ? num : null;
  }
  return stored;
}

/**
 * Validate a setting key.
 * @param {string} key
 */
function isValidSettingKey(key) {
  return typeof key === "string" && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(key);
}

/* -------------------------------------------------------------------------- */
/* Cache                                                                       */
/* -------------------------------------------------------------------------- */

/** @type {Map<string, {value: any, expiresAt: number}>} */
const settingsCache = new Map();
const cacheKeyOf = (tenantId, key) => `${tenantId}::${key}`;

/** Drop the cached value of one setting. */
function invalidateSettingCache(tenantId, key) {
  settingsCache.delete(cacheKeyOf(tenantId, key));
}

/** Drop every cached setting value. */
function clearSettingsCache() {
  settingsCache.clear();
}

/* -------------------------------------------------------------------------- */
/* Accessors                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Read one setting.
 * @param {number} tenantId
 * @param {string} key
 * @param {*} [defaultValue]
 */
async function getTenantSetting(tenantId, key, defaultValue = null) {
  if (!isValidSettingKey(key)) {
    throw AppError.badRequest("INVALID_SETTING_KEY", "Invalid setting key");
  }

  const cacheKey = cacheKeyOf(tenantId, key);
  const cached = settingsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value === null ? defaultValue : cached.value;
  }

  const { queryOne } = db();
  const row = await queryOne(
    `SELECT setting_value, setting_type
       FROM tenant_settings
      WHERE tenant_id = ? AND setting_key = ?
      LIMIT 1`,
    [tenantId, key]
  );

  if (!row) return defaultValue;

  const value = parseSetting(row.setting_value, row.setting_type);
  settingsCache.set(cacheKey, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value === null ? defaultValue : value;
}

/**
 * Write one setting.
 * @param {number} tenantId
 * @param {string} key
 * @param {*} value
 * @param {string} [type]
 */
async function setTenantSetting(tenantId, key, value, type) {
  if (!isValidSettingKey(key)) {
    throw AppError.badRequest("INVALID_SETTING_KEY", "Invalid setting key");
  }

  const { type: resolvedType, stored } = serializeSetting(value, type);

  const { query } = db();
  await query(
    `INSERT INTO tenant_settings (tenant_id, setting_key, setting_value, setting_type)
          VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
          setting_value = VALUES(setting_value),
          setting_type = VALUES(setting_type),
          updated_at = CURRENT_TIMESTAMP`,
    [tenantId, key, stored, resolvedType]
  );

  invalidateSettingCache(tenantId, key);
  return { key, value: parseSetting(stored, resolvedType), type: resolvedType };
}

/**
 * Remove one setting.
 * @param {number} tenantId
 * @param {string} key
 */
async function deleteTenantSetting(tenantId, key) {
  const { query } = db();
  await query(`DELETE FROM tenant_settings WHERE tenant_id = ? AND setting_key = ?`, [
    tenantId,
    key,
  ]);
  invalidateSettingCache(tenantId, key);
  return { key, deleted: true };
}

/**
 * Every setting of a tenant as a plain object.
 * @param {number} tenantId
 */
async function getTenantSettings(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT setting_key, setting_value, setting_type, updated_at
       FROM tenant_settings
      WHERE tenant_id = ?
      ORDER BY setting_key ASC`,
    [tenantId]
  );

  const out = {};
  for (const row of rows) {
    out[row.setting_key] = parseSetting(row.setting_value, row.setting_type);
  }
  return out;
}

/**
 * The hour (0-23) at which the business day starts.
 * Falls back to the tenant record, then to the default outlet, then to 0.
 * @param {number} tenantId
 */
async function getBusinessDayStartHour(tenantId) {
  const stored = await getTenantSetting(
    tenantId,
    SETTING_KEYS.BUSINESS_DAY_START_HOUR,
    null
  );
  if (stored !== null && stored !== undefined) {
    const hour = Number(stored);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) return hour;
  }

  const { queryOne } = db();
  const row = await queryOne(
    `SELECT t.business_day_start_hour AS tenant_hour, o.business_day_start_hour AS outlet_hour
       FROM tenants t
       LEFT JOIN outlets o ON o.id = t.default_outlet_id AND o.tenant_id = t.id
      WHERE t.id = ?
      LIMIT 1`,
    [tenantId]
  );

  const tenantHour = Number(row?.tenant_hour);
  if (Number.isInteger(tenantHour) && tenantHour >= 0 && tenantHour <= 23) return tenantHour;

  const outletHour = Number(row?.outlet_hour);
  if (Number.isInteger(outletHour) && outletHour >= 0 && outletHour <= 23) return outletHour;

  return 0;
}

/**
 * The currency of a tenant.
 * Falls back to the tenant record, then to the store details, then to INR.
 * @param {number} tenantId
 */
async function getCurrency(tenantId) {
  const stored = await getTenantSetting(tenantId, SETTING_KEYS.CURRENCY, null);
  if (stored) return String(stored).toUpperCase();

  const { queryOne } = db();
  const row = await queryOne(
    `SELECT t.primary_currency, s.currency AS store_currency
       FROM tenants t
       LEFT JOIN store_details s ON s.tenant_id = t.id
      WHERE t.id = ?
      LIMIT 1`,
    [tenantId]
  );

  const primary = row?.primary_currency;
  if (primary) return String(primary).toUpperCase();

  const store = row?.store_currency;
  if (store) return String(store).toUpperCase();

  return "INR";
}

/**
 * The IANA timezone of a tenant.
 * Falls back to the tenant record, then to Asia/Kolkata.
 * @param {number} tenantId
 */
async function getTimezone(tenantId) {
  const stored = await getTenantSetting(tenantId, SETTING_KEYS.TIMEZONE, null);
  if (stored) return String(stored);

  const { queryOne } = db();
  const row = await queryOne(`SELECT timezone FROM tenants WHERE id = ? LIMIT 1`, [tenantId]);
  return row?.timezone ? String(row.timezone) : "Asia/Kolkata";
}

module.exports = {
  SETTING_TYPES,
  SETTING_KEYS,
  getTenantSetting,
  setTenantSetting,
  deleteTenantSetting,
  getTenantSettings,
  getBusinessDayStartHour,
  getCurrency,
  getTimezone,
  invalidateSettingCache,
  clearSettingsCache,
  // pure helpers
  inferSettingType,
  serializeSetting,
  parseSetting,
  isValidSettingKey,
};

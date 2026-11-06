/**
 * POS profiles — the per terminal / outlet payment method allow-list.
 *
 * A profile describes what one POS terminal is allowed to do:
 *
 *   - which payment methods the cashier may offer
 *   - whether refunds are allowed at all
 *   - which print format the terminal uses
 *   - whether a sale may push the stock negative
 *
 * The effective allow-list is resolved by `getAllowedPaymentMethods()` and is
 * what the POS init payload carries, so the terminal never offers a method
 * that the profile forbids.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");

/** The print formats a terminal can use. */
const PRINT_FORMATS = Object.freeze(["standard", "compact", "detailed", "kiosk"]);

/**
 * Parse the JSON column that holds the allowed payment method ids.
 * @param {string|Array|object|null} raw
 * @returns {number[]}
 */
function parseAllowedIds(raw) {
  if (raw === null || raw === undefined || raw === "") return [];
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch (error) {
      value = raw
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    }
  }
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const n = Number(item);
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return [...new Set(out)];
}

/**
 * Resolve the effective allow-list from a profile and the payment methods.
 *
 * When the profile has no explicit list every active method is allowed.
 *
 * @param {object|null} profile
 * @param {Array} methods the tenant payment methods
 * @returns {Array} the effective methods
 */
function resolveAllowedMethods(profile, methods) {
  const list = Array.isArray(methods) ? methods : [];
  const allowedIds = parseAllowedIds(profile?.allowed_payment_method_ids);

  const allowRefunds = profile ? Number(profile.allow_refunds) === 1 : true;

  return list
    .filter((method) => Number(method.is_active) === 1)
    .filter((method) => (allowedIds.length ? allowedIds.includes(Number(method.id)) : true))
    .map((method) => ({
      id: Number(method.id),
      title: method.title,
      code: method.code,
      method_type: method.method_type,
      gateway: method.gateway || null,
      gateway_mode: method.gateway_mode || "sandbox",
      icon: method.icon || null,
      allow_partial: Number(method.allow_partial) === 1,
      is_refundable: allowRefunds && Number(method.is_refundable) === 1,
      sort_order: Number(method.sort_order ?? 100),
    }))
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

/* -------------------------------------------------------------------------- */
/* CRUD                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * List the profiles of a tenant.
 * @param {number} tenantId
 */
async function listPosProfilesDB(tenantId) {
  return query(
    `SELECT id, tenant_id, name, outlet_id, allowed_payment_method_ids, allow_refunds,
            print_format, allow_negative_stock, is_default, is_active, created_at, updated_at
       FROM pos_profiles
      WHERE tenant_id = ?
      ORDER BY is_default DESC, name ASC`,
    [tenantId]
  );
}

/**
 * Read one profile of a tenant.
 * @param {number} tenantId
 * @param {number} profileId
 */
async function getPosProfileDB(tenantId, profileId) {
  const row = await queryOne(
    `SELECT id, tenant_id, name, outlet_id, allowed_payment_method_ids, allow_refunds,
            print_format, allow_negative_stock, is_default, is_active, created_at, updated_at
       FROM pos_profiles
      WHERE id = ? AND tenant_id = ?`,
    [profileId, tenantId]
  );
  if (!row) throw AppError.notFound("POS_PROFILE_NOT_FOUND", "POS profile not found");
  return row;
}

/**
 * The default profile of a tenant (or null).
 * @param {number} tenantId
 */
async function getDefaultPosProfileDB(tenantId, outletId = null) {
  if (outletId) {
    const byOutlet = await queryOne(
      `SELECT id, tenant_id, name, outlet_id, allowed_payment_method_ids, allow_refunds,
              print_format, allow_negative_stock, is_default, is_active, created_at, updated_at
         FROM pos_profiles
        WHERE tenant_id = ? AND outlet_id = ? AND is_active = 1
        ORDER BY is_default DESC, id ASC
        LIMIT 1`,
      [tenantId, outletId]
    );
    if (byOutlet) return byOutlet;
  }
  return queryOne(
    `SELECT id, tenant_id, name, outlet_id, allowed_payment_method_ids, allow_refunds,
            print_format, allow_negative_stock, is_default, is_active, created_at, updated_at
       FROM pos_profiles
      WHERE tenant_id = ? AND is_active = 1
      ORDER BY is_default DESC, id ASC
      LIMIT 1`,
    [tenantId]
  );
}

/**
 * Create a profile.
 * @param {number} tenantId
 * @param {object} data
 */
async function createPosProfileDB(tenantId, data = {}) {
  const name = String(data.name || "").trim();
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "name is required");

  const allowed = parseAllowedIds(data.allowed_payment_method_ids);
  const printFormat = PRINT_FORMATS.includes(data.print_format) ? data.print_format : "standard";

  return withTransaction(async (conn) => {
    if (data.is_default) {
      await conn.query(
        `UPDATE pos_profiles SET is_default = 0 WHERE tenant_id = ? AND is_default = 1`,
        [tenantId]
      );
    }
    const [inserted] = await conn.query(
      `INSERT INTO pos_profiles
         (tenant_id, name, outlet_id, allowed_payment_method_ids, allow_refunds, print_format,
          allow_negative_stock, is_default, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        name,
        data.outlet_id ? Number(data.outlet_id) : null,
        JSON.stringify(allowed),
        data.allow_refunds === false || data.allow_refunds === 0 ? 0 : 1,
        printFormat,
        data.allow_negative_stock === true || data.allow_negative_stock === 1 ? 1 : 0,
        data.is_default === true || data.is_default === 1 ? 1 : 0,
        data.is_active === false || data.is_active === 0 ? 0 : 1,
        data.created_by || null,
      ]
    );
    return inserted.insertId;
  });
}

/**
 * Update a profile.
 * @param {number} tenantId
 * @param {number} profileId
 * @param {object} data
 */
async function updatePosProfileDB(tenantId, profileId, data = {}) {
  const existing = await getPosProfileDB(tenantId, profileId);

  const name = data.name !== undefined ? String(data.name).trim() : existing.name;
  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "name is required");

  const allowed =
    data.allowed_payment_method_ids !== undefined
      ? parseAllowedIds(data.allowed_payment_method_ids)
      : parseAllowedIds(existing.allowed_payment_method_ids);

  const printFormat =
    data.print_format !== undefined
      ? PRINT_FORMATS.includes(data.print_format)
        ? data.print_format
        : "standard"
      : existing.print_format;

  await withTransaction(async (conn) => {
    if (data.is_default) {
      await conn.query(
        `UPDATE pos_profiles SET is_default = 0 WHERE tenant_id = ? AND is_default = 1 AND id <> ?`,
        [tenantId, profileId]
      );
    }
    await conn.query(
      `UPDATE pos_profiles
          SET name = ?, outlet_id = ?, allowed_payment_method_ids = ?, allow_refunds = ?,
              print_format = ?, allow_negative_stock = ?, is_default = ?, is_active = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        name,
        data.outlet_id !== undefined ? (data.outlet_id ? Number(data.outlet_id) : null) : existing.outlet_id,
        JSON.stringify(allowed),
        data.allow_refunds !== undefined
          ? data.allow_refunds === false || data.allow_refunds === 0
            ? 0
            : 1
          : existing.allow_refunds,
        printFormat,
        data.allow_negative_stock !== undefined
          ? data.allow_negative_stock === true || data.allow_negative_stock === 1
            ? 1
            : 0
          : existing.allow_negative_stock,
        data.is_default !== undefined
          ? data.is_default === true || data.is_default === 1
            ? 1
            : 0
          : existing.is_default,
        data.is_active !== undefined
          ? data.is_active === false || data.is_active === 0
            ? 0
            : 1
          : existing.is_active,
        profileId,
        tenantId,
      ]
    );
  });

  return getPosProfileDB(tenantId, profileId);
}

/**
 * Delete a profile.
 * @param {number} tenantId
 * @param {number} profileId
 */
async function deletePosProfileDB(tenantId, profileId) {
  await getPosProfileDB(tenantId, profileId);
  await query(`DELETE FROM pos_profiles WHERE id = ? AND tenant_id = ?`, [profileId, tenantId]);
  return { deleted: true, id: profileId };
}

/* -------------------------------------------------------------------------- */
/* Effective resolution                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The payment methods a POS profile may use.
 *
 * @param {number|null} profileId the profile (null = the tenant default)
 * @param {number} tenantId
 * @returns {Promise<{profile:object|null, allowed_payment_methods:Array, allow_refunds:boolean, print_format:string, allow_negative_stock:boolean}>}
 */
async function getAllowedPaymentMethods(profileId, tenantId) {
  const profile = profileId
    ? await getPosProfileDB(tenantId, profileId)
    : await getDefaultPosProfileDB(tenantId);

  const methods = await query(
    `SELECT id, title, code, method_type, gateway, gateway_mode, icon, is_active, is_refundable,
            allow_partial, sort_order
       FROM payment_methods
      WHERE tenant_id = ?`,
    [tenantId]
  );

  const allowed = resolveAllowedMethods(profile, methods);

  return {
    profile: profile
      ? {
          id: profile.id,
          name: profile.name,
          outlet_id: profile.outlet_id,
          print_format: profile.print_format,
          allow_negative_stock: Number(profile.allow_negative_stock) === 1,
        }
      : null,
    allowed_payment_methods: allowed,
    allow_refunds: profile ? Number(profile.allow_refunds) === 1 : true,
    print_format: profile ? profile.print_format : "standard",
    allow_negative_stock: profile ? Number(profile.allow_negative_stock) === 1 : false,
  };
}

/**
 * Whether a sale may take stock below zero for this tenant (and outlet, when
 * one is given). The setting lives on the POS profile, so every terminal in
 * the outlet follows the same rule.
 *
 * @param {number} tenantId
 * @param {number|null} [outletId]
 * @returns {Promise<boolean>}
 */
async function getAllowNegativeStockDB(tenantId, outletId = null) {
  const profile = await getDefaultPosProfileDB(tenantId, outletId);
  return profile ? Number(profile.allow_negative_stock) === 1 : false;
}

module.exports = {
  PRINT_FORMATS,
  parseAllowedIds,
  resolveAllowedMethods,
  listPosProfilesDB,
  getPosProfileDB,
  getDefaultPosProfileDB,
  getAllowNegativeStockDB,
  createPosProfileDB,
  updatePosProfileDB,
  deletePosProfileDB,
  getAllowedPaymentMethods,
};

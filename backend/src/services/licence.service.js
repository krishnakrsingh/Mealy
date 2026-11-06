/**
 * Signed offline licences (backlog 16.11 — white-label offline edition).
 *
 * A licence is a compact, signed token:
 *
 *     RPL1.<base64url(payload JSON)>.<base64url(signature)>
 *
 * The payload carries the tenant id, the plan, the expiry, the allowed outlet
 * count and the feature list (plus a SHA-256 hash of the canonical feature
 * list). It is signed with Ed25519 (Node `crypto`, no external dependency).
 *
 * KEY MANAGEMENT
 * --------------
 * The platform signs with `LICENCE_PRIVATE_KEY` / `LICENCE_PUBLIC_KEY`
 * (base64 DER, SPKI for the public key, PKCS8 for the private key). When the
 * environment variables are absent an ephemeral key pair is generated for the
 * process — enough for development and tests; a deployment sets the variables
 * so that offline terminals can verify licences that were issued elsewhere.
 */

const crypto = require("crypto");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");

const LICENCE_PREFIX = "RPL1";
const GRACE_DAYS = 7; // the expiry window: the licence stays valid for a short grace period

/* -------------------------------------------------------------------------- */
/* Keys                                                                        */
/* -------------------------------------------------------------------------- */

let cachedKeys = null;

function importPublicPublicPem(base64) {
  return crypto.createPublicKey({
    key: Buffer.from(base64, "base64"),
    format: "der",
    type: "spki",
  });
}

function importPrivatePem(base64) {
  return crypto.createPrivateKey({
    key: Buffer.from(base64, "base64"),
    format: "der",
    type: "pkcs8",
  });
}

/**
 * The signing key pair of the platform.
 * @returns {{publicKey: crypto.KeyObject, privateKey: crypto.KeyObject, ephemeral: boolean}}
 */
function getKeyPair() {
  if (cachedKeys) return cachedKeys;

  if (process.env.LICENCE_PUBLIC_KEY && process.env.LICENCE_PRIVATE_KEY) {
    cachedKeys = {
      publicKey: importPublicPublicPem(process.env.LICENCE_PUBLIC_KEY),
      privateKey: importPrivatePem(process.env.LICENCE_PRIVATE_KEY),
      ephemeral: false,
    };
    return cachedKeys;
  }

  // Development / test fallback: an ephemeral pair. Licences issued in one
  // process verify only in the same process — that is still a full sign ->
  // verify round trip, which is what the offline edition needs in the field
  // (the deployment ships both keys).
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  cachedKeys = { publicKey, privateKey, ephemeral: true };
  return cachedKeys;
}

/** Test seam: drop the cached key pair so a test can install its own env keys. */
function resetKeyCache() {
  cachedKeys = null;
}

/* -------------------------------------------------------------------------- */
/* Payload helpers                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Canonical SHA-256 hash of the feature list (order independent).
 * @param {string[]} features
 * @returns {string} hex
 */
function featuresHash(features) {
  const canonical = [...(features || [])].map(String).sort().join("|");
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

/**
 * Base64url without padding.
 * @param {Buffer|string} value
 */
function b64url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/** @param {string} value */
function fromB64url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded + "=".repeat((4 - (padded.length % 4)) % 4), "base64");
}

/* -------------------------------------------------------------------------- */
/* Sign / verify (pure — no database)                                          */
/* -------------------------------------------------------------------------- */

/**
 * Sign a licence payload.
 *
 * @param {object} payload { tenant_id, plan, expiry, allowed_outlets, features, issued_at }
 * @param {object} [opts] { privateKey }
 * @returns {{licence: string, payload: object}} the encoded licence and the signed payload
 */
function signLicence(payload, opts = {}) {
  const tenantId = Number(payload?.tenant_id);
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw AppError.badRequest("INVALID_TENANT", "The licence must carry a tenant id");
  }
  const expiry = payload?.expiry ? new Date(payload.expiry) : null;
  if (!expiry || Number.isNaN(expiry.getTime())) {
    throw AppError.badRequest("INVALID_EXPIRY", "The licence must carry a valid expiry date");
  }

  const features = (payload?.features || []).map(String);
  const signed = {
    tenant_id: tenantId,
    plan: String(payload?.plan || "standard"),
    expiry: expiry.toISOString(),
    allowed_outlets: Math.max(0, Number(payload?.allowed_outlets) || 0),
    features,
    features_hash: featuresHash(features),
    issued_at: (payload?.issued_at ? new Date(payload.issued_at) : new Date()).toISOString(),
  };

  const body = b64url(JSON.stringify(signed));
  const key = opts.privateKey || getKeyPair().privateKey;
  const signature = crypto.sign(null, Buffer.from(body), key);
  return { licence: `${LICENCE_PREFIX}.${body}.${b64url(signature)}`, payload: signed };
}

/**
 * Verify a licence string. Pure: checks the structure, the signature, the
 * expiry window and the tenant match.
 *
 * @param {string} licenceText
 * @param {object} opts { expectedTenantId, now, publicKey, graceDays }
 * @returns {{valid: boolean, code?: string, message?: string, payload?: object}}
 */
function verifyLicence(licenceText, opts = {}) {
  const parts = String(licenceText || "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== LICENCE_PREFIX) {
    return { valid: false, code: "MALFORMED_LICENCE", message: "The licence format is not recognised" };
  }

  let payload;
  try {
    payload = JSON.parse(fromB64url(parts[1]).toString("utf8"));
  } catch {
    return { valid: false, code: "MALFORMED_LICENCE", message: "The licence payload is not readable" };
  }

  const key = opts.publicKey || getKeyPair().publicKey;
  let signatureOk = false;
  try {
    signatureOk = crypto.verify(null, Buffer.from(parts[1]), key, fromB64url(parts[2]));
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) {
    return { valid: false, code: "BAD_SIGNATURE", message: "The licence signature does not match its payload" };
  }

  if (payload.features_hash !== featuresHash(payload.features)) {
    return { valid: false, code: "BAD_SIGNATURE", message: "The licence feature hash does not match the feature list" };
  }

  if (opts.expectedTenantId !== undefined && Number(payload.tenant_id) !== Number(opts.expectedTenantId)) {
    return {
      valid: false,
      code: "WRONG_TENANT",
      message: "The licence was issued to a different tenant",
      payload,
    };
  }

  const now = opts.now ? new Date(opts.now) : new Date();
  const expiry = new Date(payload.expiry);
  const graceDays = opts.graceDays !== undefined ? opts.graceDays : GRACE_DAYS;
  const hardLimit = expiry.getTime() + graceDays * 24 * 60 * 60 * 1000;
  if (now.getTime() > hardLimit) {
    return {
      valid: false,
      code: "EXPIRED_LICENCE",
      message: "The licence has expired",
      payload,
    };
  }

  return { valid: true, payload };
}

/**
 * Feature gating against a verified payload or a stored licence state.
 * @param {object|null} state — { features: [...] } (a payload or a stored row)
 * @param {string} feature
 * @returns {boolean}
 */
function hasFeature(state, feature) {
  if (!state) return false;
  if (state.valid === false) return false;
  const features = Array.isArray(state.features)
    ? state.features
    : Array.isArray(state.payload?.features)
      ? state.payload.features
      : [];
  return features.map(String).includes(String(feature));
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                 */
/* -------------------------------------------------------------------------- */

/** Parse a JSON column that may arrive as a string (MySQL drivers differ). */
function parseJsonColumn(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/**
 * Issue (and store) a licence for a tenant. Platform administration.
 *
 * @param {object} input { tenantId, plan, expiry, allowedOutlets, features, issuedBy }
 * @returns {Promise<object>} { licence, payload, row }
 */
async function issueLicenceDB(input) {
  const { licence, payload } = signLicence({
    tenant_id: input.tenantId,
    plan: input.plan,
    expiry: input.expiry,
    allowed_outlets: input.allowedOutlets,
    features: input.features,
  });

  const signature = licence.split(".")[2];

  await query(
    `INSERT INTO tenant_licences
       (tenant_id, licence_key, signature, payload, plan, features, allowed_outlets,
        issued_at, expires_at, status, issued_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
     ON DUPLICATE KEY UPDATE
       licence_key = VALUES(licence_key),
       signature = VALUES(signature),
       payload = VALUES(payload),
       plan = VALUES(plan),
       features = VALUES(features),
       allowed_outlets = VALUES(allowed_outlets),
       issued_at = VALUES(issued_at),
       expires_at = VALUES(expires_at),
       status = 'active',
       issued_by = VALUES(issued_by)`,
    [
      payload.tenant_id,
      licence,
      signature,
      JSON.stringify(payload),
      payload.plan,
      JSON.stringify(payload.features),
      payload.allowed_outlets,
      payload.issued_at,
      payload.expiry,
      input.issuedBy || null,
    ]
  );

  return { licence, payload };
}

/**
 * The licence of a tenant (its own — the caller is the tenant).
 * @param {number} tenantId
 */
async function getLicenceDB(tenantId) {
  const row = await queryOne(
    "SELECT * FROM tenant_licences WHERE tenant_id = ? LIMIT 1",
    [tenantId]
  );
  if (!row) return null;
  return {
    ...row,
    payload: parseJsonColumn(row.payload),
    features: parseJsonColumn(row.features, []),
  };
}

/**
 * Verify a presented licence and, when it holds, store the licence state on
 * the tenant (licence_status / licence_expires_at / licence_features on
 * `tenants`, plus the licence row status).
 *
 * @param {object} input { tenantId, licenceText, now }
 * @returns {Promise<object>} the applied licence state
 */
async function verifyAndApplyDB(input) {
  const result = verifyLicence(input.licenceText, {
    expectedTenantId: input.tenantId,
    now: input.now,
  });

  if (!result.valid) {
    // Record the failed state so the tenant console can show why it is offline.
    await query(
      "UPDATE tenant_licences SET status = 'invalid' WHERE tenant_id = ?",
      [input.tenantId]
    );
    throw AppError.badRequest(result.code, result.message);
  }

  const payload = result.payload;
  await query(
    `UPDATE tenant_licences
        SET status = 'active', verified_at = NOW()
      WHERE tenant_id = ?`,
    [input.tenantId]
  );
  await query(
    "UPDATE tenants SET licence_status = 'active', licence_expires_at = ?, licence_features = ? WHERE id = ?",
    [payload.expiry, JSON.stringify(payload.features), payload.tenant_id]
  );

  return {
    status: "active",
    expires_at: payload.expiry,
    features: payload.features,
    features_hash: payload.features_hash,
    plan: payload.plan,
    allowed_outlets: payload.allowed_outlets,
    payload,
  };
}

/**
 * The stored licence state of a tenant, re-validated against the clock.
 * A stored `active` licence whose hard window has passed reports `expired`.
 *
 * @param {number} tenantId
 * @param {object} [opts] { now }
 */
async function getLicenceStateDB(tenantId, opts = {}) {
  const row = await queryOne(
    "SELECT * FROM tenant_licences WHERE tenant_id = ? LIMIT 1",
    [tenantId]
  );
  if (!row) {
    return { status: "none", features: [], expires_at: null };
  }

  const payload = parseJsonColumn(row.payload);
  const verdict = verifyLicence(row.licence_key, { now: opts.now, graceDays: opts.graceDays });
  const status = verdict.valid ? "active" : verdict.code === "EXPIRED_LICENCE" ? "expired" : "invalid";

  return {
    status,
    features: verdict.valid ? payload?.features || [] : [],
    expires_at: payload?.expiry || null,
    plan: payload?.plan || row.plan,
    allowed_outlets: payload?.allowed_outlets ?? row.allowed_outlets,
    licence_key: row.licence_key,
  };
}

/* -------------------------------------------------------------------------- */
/* White-label offline edition branding                                        */
/* -------------------------------------------------------------------------- */

const OFFLINE_BRANDING_DEFAULTS = {
  product_name: "RestroPro",
  support_contact: "support@restropro.app",
  primary_colour: "#16a34a",
  logo_url: null,
};

/** The tenant_settings keys the offline edition reads. */
const OFFLINE_SETTING_KEYS = {
  product_name: "offline_product_name",
  support_contact: "offline_support_contact",
  primary_colour: "offline_primary_colour",
};

/**
 * The white-label settings served to the offline PWA. The offline edition
 * values win; the shared brand pack supplies the fallback for the primary
 * colour and the logo.
 *
 * @param {number} tenantId
 */
async function getOfflineBrandingDB(tenantId) {
  const rows = await query(
    "SELECT setting_key, setting_value FROM tenant_settings WHERE tenant_id = ? AND setting_key IN (?, ?, ?)",
    [
      tenantId,
      OFFLINE_SETTING_KEYS.product_name,
      OFFLINE_SETTING_KEYS.support_contact,
      OFFLINE_SETTING_KEYS.primary_colour,
    ]
  );

  const settings = new Map(rows.map((row) => [row.setting_key, row.setting_value]));
  const brandRow = await queryOne(
    "SELECT logo_url, custom_primary, pack_code FROM brand_settings WHERE tenant_id = ? AND outlet_id = 0 LIMIT 1",
    [tenantId]
  );

  return {
    product_name: settings.get(OFFLINE_SETTING_KEYS.product_name) || OFFLINE_BRANDING_DEFAULTS.product_name,
    support_contact:
      settings.get(OFFLINE_SETTING_KEYS.support_contact) || OFFLINE_BRANDING_DEFAULTS.support_contact,
    primary_colour:
      settings.get(OFFLINE_SETTING_KEYS.primary_colour) ||
      brandRow?.custom_primary ||
      OFFLINE_BRANDING_DEFAULTS.primary_colour,
    logo_url: brandRow?.logo_url || null,
    pack_code: brandRow?.pack_code || "classic",
  };
}

/**
 * Update the white-label settings of a tenant.
 *
 * @param {number} tenantId
 * @param {object} data { product_name, support_contact, primary_colour }
 */
async function upsertOfflineBrandingDB(tenantId, data = {}) {
  const entries = [];
  if (data.product_name !== undefined) {
    entries.push([OFFLINE_SETTING_KEYS.product_name, String(data.product_name).slice(0, 120)]);
  }
  if (data.support_contact !== undefined) {
    entries.push([OFFLINE_SETTING_KEYS.support_contact, String(data.support_contact).slice(0, 255)]);
  }
  if (data.primary_colour !== undefined) {
    entries.push([OFFLINE_SETTING_KEYS.primary_colour, String(data.primary_colour).slice(0, 32)]);
  }

  for (const [key, value] of entries) {
    await query(
      `INSERT INTO tenant_settings (tenant_id, setting_key, setting_value)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [tenantId, key, value]
    );
  }

  return getOfflineBrandingDB(tenantId);
}

module.exports = {
  LICENCE_PREFIX,
  GRACE_DAYS,
  OFFLINE_BRANDING_DEFAULTS,
  OFFLINE_SETTING_KEYS,
  getKeyPair,
  resetKeyCache,
  featuresHash,
  signLicence,
  verifyLicence,
  hasFeature,
  issueLicenceDB,
  getLicenceDB,
  verifyAndApplyDB,
  getLicenceStateDB,
  getOfflineBrandingDB,
  upsertOfflineBrandingDB,
};

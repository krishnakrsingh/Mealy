/**
 * Google Wallet — a loyalty object + class.
 *
 * The Google Wallet API is a thin HTTPS wrapper around
 * `https://walletobjects.googleapis.com/walletobjects/v1`. The tenant's OAuth
 * access token is the credential; it is read from the tenant's stored gateway
 * credentials (decrypted with the platform's AES-256-GCM helper) or from the
 * environment for a single-tenant deployment.
 *
 * The "Add to Google Wallet" button links to
 * `https://pay.google.com/gp/v/save/<objectId>`.
 */

const https = require("https");
const { queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");

/** The base URL of the Google Wallet objects API. */
const API_BASE = "https://walletobjects.googleapis.com/walletobjects/v1";

/** The public URL that adds an object to a Google Wallet. */
const SAVE_URL_BASE = "https://pay.google.com/gp/v/save";

/** The name of the gateway credential row the Google token is stored in. */
const GATEWAY_NAME = "google_wallet";

/**
 * The "Add to Google Wallet" URL of a loyalty object.
 * @param {string} objectId
 * @returns {string}
 */
function buildSaveUrl(objectId) {
  return `${SAVE_URL_BASE}/${encodeURIComponent(String(objectId))}`;
}

/**
 * Build the loyalty class of a tenant.
 *
 * @param {object} input
 * @param {string} input.classId
 * @param {string} input.issuerName
 * @param {string} input.programName
 * @param {string} [input.logoUrl]
 * @param {string} [input.backgroundColor] hex colour, e.g. "#155B4A"
 * @returns {object}
 */
function buildLoyaltyClass(input = {}) {
  const classId = String(input.classId || "");
  return {
    id: classId,
    issuerName: String(input.issuerName || "RestroPro"),
    reviewStatus: "UNDER_REVIEW",
    provider: { issuerName: String(input.issuerName || "RestroPro") },
    programName: String(input.programName || "Loyalty"),
    programLogo: { sourceUri: { uri: input.logoUrl || undefined } },
    hexBackgroundColor: String(input.backgroundColor || "#155B4A"),
  };
}

/**
 * Build the loyalty object of a member.
 *
 * @param {object} input
 * @param {string} input.objectId
 * @param {string} input.classId
 * @param {string} input.accountName
 * @param {number} input.points
 * @param {string} [input.issuerName]
 * @param {string} [input.cardNumber]
 * @returns {object}
 */
function buildLoyaltyObject(input = {}) {
  const objectId = String(input.objectId || "");
  return {
    id: objectId,
    classId: String(input.classId || ""),
    state: "ACTIVE",
    accountName: String(input.accountName || "Loyalty member"),
    issuerName: String(input.issuerName || "RestroPro"),
    cardNumber: input.cardNumber || undefined,
    loyaltyPoints: {
      balance: Math.max(0, Math.round(Number(input.points || 0))),
      label: "Points",
    },
  };
}

/**
 * Perform one HTTPS call against the Google Wallet API.
 *
 * @param {object} options
 * @param {string} options.method
 * @param {string} options.path the path below the API base
 * @param {object} [options.body]
 * @param {string} options.accessToken
 * @param {Function} [options.requestImpl] injected transport (tests)
 * @returns {Promise<{status:number, body:object}>}
 */
function googleRequest(options = {}) {
  const {
    method = "GET",
    path: apiPath = "",
    body = null,
    accessToken,
    requestImpl = null,
  } = options;

  if (!accessToken) {
    throw AppError.unprocessable(
      "GOOGLE_WALLET_NO_TOKEN",
      "No Google Wallet OAuth token is configured for this tenant"
    );
  }

  const url = `${API_BASE}${apiPath}`;
  const payload = body ? Buffer.from(JSON.stringify(body), "utf8") : null;

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
  if (payload) headers["Content-Length"] = payload.length;

  const send = requestImpl || https.request;

  return new Promise((resolve, reject) => {
    const request = send(
      url,
      { method, headers },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch (error) {
            parsed = { raw: text };
          }
          resolve({ status: response.statusCode, body: parsed });
        });
      }
    );

    request.on("error", reject);
    if (payload) request.write(payload);
    request.end();
  });
}

/**
 * The OAuth token of a tenant.
 *
 * The credential row is encrypted with the platform's AES-256-GCM helper; the
 * decrypted value NEVER leaves the server.
 *
 * @param {number} tenantId
 * @returns {Promise<string|null>}
 */
async function getTenantAccessToken(tenantId) {
  const row = await queryOne(
    `SELECT credentials FROM gateway_credentials WHERE tenant_id = ? AND gateway = ? LIMIT 1`,
    [Number(tenantId), GATEWAY_NAME]
  );

  if (!row || !row.credentials) {
    return process.env.GOOGLE_WALLET_ACCESS_TOKEN || null;
  }

  try {
    const sealed =
      typeof row.credentials === "string" ? JSON.parse(row.credentials) : row.credentials;
    const decrypted = credentialCrypto.decrypt(sealed);
    const parsed = typeof decrypted === "string" ? JSON.parse(decrypted) : decrypted;
    return parsed.access_token || parsed.accessToken || null;
  } catch (error) {
    console.error("[wallet] the stored Google Wallet credential could not be read:", error.message);
    return process.env.GOOGLE_WALLET_ACCESS_TOKEN || null;
  }
}

/**
 * Is the Google Wallet integration usable for this tenant?
 *
 * @param {number} tenantId
 * @returns {Promise<{configured:boolean, reason?:string}>}
 */
async function isConfigured(tenantId) {
  const issuerId = process.env.GOOGLE_WALLET_ISSUER_ID;
  const applicationId = process.env.GOOGLE_WALLET_APPLICATION_ID;
  if (!issuerId || !applicationId) {
    return { configured: false, reason: "GOOGLE_WALLET_ISSUER_ID / GOOGLE_WALLET_APPLICATION_ID are not set" };
  }

  const token = await getTenantAccessToken(tenantId);
  if (!token) {
    return { configured: false, reason: "No Google Wallet OAuth token is stored for this tenant" };
  }

  return { configured: true };
}

/**
 * The identifiers of the Google Wallet objects of a member.
 *
 * @param {number} tenantId
 * @param {number} membershipId
 * @returns {{classId:string, objectId:string}}
 */
function buildObjectIds(tenantId, membershipId) {
  const issuerId = process.env.GOOGLE_WALLET_ISSUER_ID || "restropro";
  const classId = `${issuerId}.loyalty.${tenantId}`;
  const objectId = `${issuerId}.member.${membershipId}`;
  return { classId, objectId };
}

module.exports = {
  API_BASE,
  SAVE_URL_BASE,
  GATEWAY_NAME,
  buildSaveUrl,
  buildLoyaltyClass,
  buildLoyaltyObject,
  googleRequest,
  getTenantAccessToken,
  isConfigured,
  buildObjectIds,
};

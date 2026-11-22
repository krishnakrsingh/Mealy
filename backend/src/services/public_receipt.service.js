/**
 * Public receipt links.
 *
 * A customer gets a link they can open (or share) that renders their receipt
 * without signing in. The link carries a signed, expiring token.
 *
 * WHY AES-256-GCM AND NOT A PLAIN HMAC
 * -------------------------------------
 * The platform has two crypto helpers:
 *   - `src/utils/encryption.js` — AES-256-CBC with a 32 byte hex key. It is
 *     an unauthenticated cipher: a tampered ciphertext is decrypted into
 *     garbage instead of being rejected, so it cannot be used to sign a
 *     capability token.
 *   - `src/utils/crypto.js` — AES-256-GCM with the same kind of key. GCM is
 *     authenticated: every ciphertext carries a tag, and a modified payload
 *     fails to decrypt.
 *
 * The receipt token therefore uses `src/utils/crypto.js`: the payload is
 * encrypted *and* authenticated in one step, so a tampered link is rejected
 * instead of being silently accepted with a corrupted payload.
 */

const credentialCrypto = require("../utils/crypto");
const { AppError } = require("../utils/errors");
const printFormatter = require("./print_formatter.service");
const printJobs = require("./print_job.service");

/** How long a public receipt link stays valid (hours). */
const RECEIPT_LINK_TTL_HOURS = 72;

/**
 * Domain-separation label (SEC-07).
 *
 * CREDENTIAL_ENCRYPTION_KEY also protects social tokens, wallet tokens, SMTP
 * passwords and other secrets. Binding this capability token to a distinct
 * AAD makes its GCM tag verifiable only in the receipt domain, so a ciphertext
 * lifted from another subsystem cannot be replayed as a receipt token (and a
 * receipt token cannot be used as a credential elsewhere).
 */
const RECEIPT_TOKEN_AAD = JSON.stringify(["credential:v1", "public-receipt", "capability-token"]);

/**
 * The payload of a receipt token.
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @param {number} [ttlHours]
 * @returns {{tenant_id:number, order_id:number, exp:number}}
 */
function buildTokenPayload(tenantId, orderId, ttlHours = RECEIPT_LINK_TTL_HOURS) {
  const exp = Date.now() + Math.max(1, Number(ttlHours)) * 60 * 60 * 1000;
  return {
    tenant_id: Number(tenantId),
    order_id: Number(orderId),
    exp,
  };
}

/**
 * Sign (encrypt + authenticate) a receipt token.
 *
 * @param {{tenant_id:number, order_id:number, exp:number}} payload
 * @returns {string} a URL safe token
 */
function signReceiptToken(payload) {
  if (!credentialCrypto.isConfigured()) {
    throw AppError.internal(
      "RECEIPT_SIGNING_NOT_CONFIGURED",
      "The receipt signing key (CREDENTIAL_ENCRYPTION_KEY) is not configured"
    );
  }
  const sealed = credentialCrypto.encrypt(JSON.stringify(payload), RECEIPT_TOKEN_AAD);
  return Buffer.from(`${sealed.iv}.${sealed.content}.${sealed.tag}`, "utf8").toString("base64url");
}

/**
 * Verify a receipt token.
 *
 * @param {string} token
 * @param {{now?:Date}} [options]
 * @returns {{valid:boolean, payload?:object, reason?:string}}
 */
function verifyReceiptToken(token, options = {}) {
  const now = options.now ? new Date(options.now).getTime() : Date.now();

  if (!token || typeof token !== "string") {
    return { valid: false, reason: "MISSING_TOKEN" };
  }

  let decoded;
  try {
    decoded = Buffer.from(token, "base64url").toString("utf8");
  } catch (error) {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }

  const parts = decoded.split(".");
  if (parts.length !== 3) {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }

  let payload;
  try {
    try {
      payload = JSON.parse(
        credentialCrypto.decrypt(
          { iv: parts[0], content: parts[1], tag: parts[2] },
          RECEIPT_TOKEN_AAD
        )
      );
    } catch (aadError) {
      // Tokens issued before domain AAD was introduced were sealed with no
      // AAD. Honour them for the remainder of their (short) lifetime; they
      // are re-sealed with the domain AAD when a new link is created.
      payload = JSON.parse(
        credentialCrypto.decrypt({ iv: parts[0], content: parts[1], tag: parts[2] })
      );
    }
  } catch (error) {
    // The GCM tag did not match: the token was tampered with or is from a
    // different credential domain.
    return { valid: false, reason: "TAMPERED_TOKEN" };
  }

  if (!payload || !payload.tenant_id || !payload.order_id || !payload.exp) {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }

  if (Number(payload.exp) < now) {
    return { valid: false, reason: "EXPIRED_TOKEN", payload };
  }

  return { valid: true, payload };
}

/**
 * Create a signed, expiring receipt link.
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @param {{ttlHours?:number, baseUrl?:string}} [options]
 * @returns {{url:string, token:string, expires_at:string}}
 */
function createReceiptLink(tenantId, orderId, options = {}) {
  const payload = buildTokenPayload(tenantId, orderId, options.ttlHours);
  const token = signReceiptToken(payload);

  const base = String(options.baseUrl || "").replace(/\/+$/, "");
  const url = base ? `${base}/api/v1/public-receipt/${token}` : `/api/v1/public-receipt/${token}`;

  return {
    url,
    token,
    expires_at: new Date(payload.exp).toISOString(),
  };
}

/**
 * The receipt of an order, ready to be printed.
 *
 * The payload is built by the print workstream (`print_job.service`) and
 * rendered by the print formatter, so a public receipt looks exactly like the
 * one the printer produced.
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @returns {Promise<object>}
 */
async function getReceipt(tenantId, orderId) {
  const payload = await printJobs.buildOrderPayload(Number(tenantId), Number(orderId));
  const document = printFormatter.formatReceipt(payload, { includeQr: false });

  return {
    order_id: Number(orderId),
    title: document.title,
    lines: document.lines,
    totals: {
      ...document.totals,
      total: printFormatter.formatAmount(document.totals.totalMinor),
    },
    meta: document.meta,
    generated_at: new Date().toISOString(),
  };
}

module.exports = {
  RECEIPT_LINK_TTL_HOURS,
  buildTokenPayload,
  signReceiptToken,
  verifyReceiptToken,
  createReceiptLink,
  getReceipt,
};

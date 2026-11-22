/**
 * Loyalty wallet — Apple Wallet and Google Wallet.
 *
 * This service orchestrates the two wallet surfaces:
 *   - Apple: a signed `.pkpass` (see `wallet_passkit.service`) that is updated
 *     live through the PassKit web service.
 *   - Google: a loyalty object + class (see `wallet_google.service`) that is
 *     patched when the balance changes.
 *
 * HONESTY RULE
 * ------------
 * A push is only reported as delivered when it was actually sent. When the
 * PassKit material or the Google credentials are missing, the update is
 * reported as "skipped" and the reason is returned — never as "sent".
 */

const https = require("https");
const crypto = require("crypto");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");
const events = require("./events.service");
const passkit = require("./wallet_passkit.service");
const google = require("./wallet_google.service");

/** The PassKit web service that updates a pass. */
const PASSKIT_WEB_SERVICE = "https://api.passkit.apple.com/v1/passes";

/** The platforms a wallet pass can live on. */
const PLATFORMS = ["apple", "google"];

/**
 * Domain-separation label (SEC-07). Binds wallet pass authentication-token
 * ciphertexts to this subsystem so they cannot be replayed as credentials in
 * another domain sharing CREDENTIAL_ENCRYPTION_KEY.
 */
const WALLET_TOKEN_AAD = JSON.stringify(["credential:v1", "wallet", "authentication-token"]);

/**
 * Decrypt a wallet pass authentication token, migrating legacy no-AAD
 * envelopes transparently (SEC-07).
 * @param {object} envelope
 * @returns {string}
 */
function decryptWalletToken(envelope) {
  try {
    return credentialCrypto.decrypt(envelope, WALLET_TOKEN_AAD);
  } catch (aadError) {
    // Written before domain AAD was introduced — re-sealed on next pass refresh.
    return credentialCrypto.decrypt(envelope);
  }
}

/**
 * The serial number of the Apple pass of a member.
 * @param {number} tenantId
 * @param {number} membershipId
 * @returns {string}
 */
function buildAppleSerialNumber(tenantId, membershipId) {
  return passkit.buildSerialNumber(tenantId, membershipId);
}

/**
 * The pass rows of a customer account.
 * @param {number} tenantId
 * @param {number} accountId
 * @returns {Promise<Array<object>>}
 */
async function listPasses(tenantId, accountId) {
  return query(
    `SELECT id, platform, serial_number, pass_type_id, google_object_id, google_class_id,
            save_url, last_updated_tag, points_balance, created_at, updated_at
       FROM wallet_passes
      WHERE tenant_id = ? AND customer_account_id = ?
      ORDER BY id DESC`,
    [Number(tenantId), Number(accountId)]
  );
}

/**
 * The pass rows of a loyalty membership.
 * @param {number} tenantId
 * @param {number} membershipId
 * @returns {Promise<Array<object>>}
 */
async function listPassesByMembership(tenantId, membershipId) {
  return query(
    `SELECT id, platform, serial_number, pass_type_id, google_object_id, google_class_id,
            save_url, last_updated_tag, points_balance, web_service_url, authentication_token, created_at, updated_at
       FROM wallet_passes
      WHERE tenant_id = ? AND loyalty_membership_id = ?
      ORDER BY id DESC`,
    [Number(tenantId), Number(membershipId)]
  );
}

/**
 * The wallet status of a customer: what is configured and what the customer
 * already owns.
 *
 * @param {number} tenantId
 * @param {object} account the customer account row
 * @returns {Promise<object>}
 */
async function getWalletStatus(tenantId, account) {
  const apple = passkit.isConfigured();
  const googleState = await google.isConfigured(tenantId);
  const passes = await listPasses(tenantId, Number(account.id));

  const applePass = passes.find((pass) => pass.platform === "apple") || null;
  const googlePass = passes.find((pass) => pass.platform === "google") || null;

  return {
    apple: {
      configured: apple.configured,
      missing: apple.missing,
      reason: apple.configured ? null : "Apple Wallet is not configured on this server",
      serial_number: applePass ? applePass.serial_number : null,
    },
    google: {
      configured: googleState.configured,
      reason: googleState.configured ? null : googleState.reason,
      save_url: googlePass ? googlePass.save_url : null,
      object_id: googlePass ? googlePass.google_object_id : null,
    },
  };
}

/**
 * Create (or refresh) the Apple pass of a customer.
 *
 * @param {number} tenantId
 * @param {object} account the customer account row
 * @param {object} membership the loyalty membership row
 * @returns {Promise<{serial_number:string, pass_base64:string, configured:boolean}>}
 */
async function createApplePass(tenantId, account, membership) {
  // Refuse to produce a pass that is not really signed.
  passkit.assertConfigured();

  if (!credentialCrypto.isConfigured()) {
    throw AppError.internal(
      "WALLET_ENCRYPTION_NOT_CONFIGURED",
      "CREDENTIAL_ENCRYPTION_KEY is not configured on this server"
    );
  }

  const existing = await queryOne(
    `SELECT id, serial_number, authentication_token, web_service_url FROM wallet_passes
      WHERE tenant_id = ? AND customer_account_id = ? AND platform = 'apple'
      LIMIT 1`,
    [Number(tenantId), Number(account.id)]
  );

  const serialNumber = existing ? existing.serial_number : buildAppleSerialNumber(tenantId, membership.id);
  const authenticationToken = existing && existing.authentication_token
    ? decryptWalletToken(existing.authentication_token)
    : crypto.randomBytes(24).toString("base64url");

  const points = Number(membership.points_balance || 0);
  const stamps = Number(membership.stamps_balance || 0);

  const bundle = passkit.createPassBundle({
    serialNumber,
    memberName: membership.name || account.name || "Loyalty member",
    points,
    stamps,
    tierName: membership.tier_name || null,
    barcodeMessage: membership.card_token || serialNumber,
    authenticationToken,
    lastUpdated: new Date().toISOString(),
  });

  const encryptedToken = credentialCrypto.encrypt(authenticationToken, WALLET_TOKEN_AAD);
  const webServiceUrl = bundle.pass.webServiceURL || null;

  if (existing) {
    await query(
      `UPDATE wallet_passes
          SET serial_number = ?, pass_type_id = ?, authentication_token = ?, web_service_url = ?,
              points_balance = ?, last_updated_tag = ?, loyalty_membership_id = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        serialNumber,
        bundle.pass.passTypeIdentifier,
        encryptedToken,
        webServiceUrl,
        points,
        `${points}-${Date.now()}`,
        Number(membership.id),
        Number(existing.id),
        Number(tenantId),
      ]
    );
  } else {
    await query(
      `INSERT INTO wallet_passes
         (tenant_id, customer_account_id, loyalty_membership_id, platform, serial_number,
          pass_type_id, authentication_token, web_service_url, last_updated_tag, points_balance)
       VALUES (?, ?, ?, 'apple', ?, ?, ?, ?, ?, ?)`,
      [
        Number(tenantId),
        Number(account.id),
        Number(membership.id),
        serialNumber,
        bundle.pass.passTypeIdentifier,
        encryptedToken,
        webServiceUrl,
        `${points}-${Date.now()}`,
        points,
      ]
    );
  }

  events.emit("wallet.apple_pass_created", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(account.id),
    serial_number: serialNumber,
  });

  return {
    platform: "apple",
    configured: true,
    serial_number: serialNumber,
    pass_base64: bundle.buffer.toString("base64"),
    points,
  };
}

/**
 * Create (or refresh) the Google Wallet object of a customer.
 *
 * @param {number} tenantId
 * @param {object} account the customer account row
 * @param {object} membership the loyalty membership row
 * @returns {Promise<{object_id:string, save_url:string, configured:boolean}>}
 */
async function createGoogleWalletObject(tenantId, account, membership) {
  const state = await google.isConfigured(tenantId);
  if (!state.configured) {
    throw new AppError(
      501,
      "GOOGLE_WALLET_NOT_CONFIGURED",
      "Google Wallet is not configured on this server.",
      { reason: state.reason }
    );
  }

  const accessToken = await google.getTenantAccessToken(tenantId);
  const { classId, objectId } = google.buildObjectIds(tenantId, membership.id);
  const points = Number(membership.points_balance || 0);

  const issuerName = process.env.GOOGLE_WALLET_ISSUER_NAME || "RestroPro";
  const programName = process.env.GOOGLE_WALTY_PROGRAM_NAME || process.env.GOOGLE_WALLET_PROGRAM_NAME || "Loyalty";

  const classBody = google.buildLoyaltyClass({
    classId,
    issuerName,
    programName,
    logoUrl: process.env.GOOGLE_WALLET_LOGO_URL,
    backgroundColor: process.env.GOOGLE_WALLET_BACKGROUND_COLOR,
  });

  const classResponse = await google.googleRequest({
    method: "POST",
    path: `/loyaltyClass/${encodeURIComponent(classId)}`,
    body: classBody,
    accessToken,
  });
  if (classResponse.status >= 400 && classResponse.status !== 409) {
    throw AppError.unprocessable(
      "GOOGLE_WALLET_CLASS_FAILED",
      "Google Wallet refused the loyalty class",
      { status: classResponse.status }
    );
  }

  const objectBody = google.buildLoyaltyObject({
    objectId,
    classId,
    accountName: membership.name || account.name || "Loyalty member",
    points,
    issuerName,
    cardNumber: membership.card_token || undefined,
  });

  const objectResponse = await google.googleRequest({
    method: "POST",
    path: `/loyaltyObject/${encodeURIComponent(objectId)}`,
    body: objectBody,
    accessToken,
  });
  if (objectResponse.status >= 400 && objectResponse.status !== 409) {
    throw AppError.unprocessable(
      "GOOGLE_WALLET_OBJECT_FAILED",
      "Google Wallet refused the loyalty object",
      { status: objectResponse.status }
    );
  }

  const saveUrl = google.buildSaveUrl(objectId);

  await query(
    `INSERT INTO wallet_passes
       (tenant_id, customer_account_id, loyalty_membership_id, platform, serial_number,
        google_object_id, google_class_id, save_url, last_updated_tag, points_balance)
     VALUES (?, ?, ?, 'google', ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       google_object_id = VALUES(google_object_id),
       google_class_id = VALUES(google_class_id),
       save_url = VALUES(save_url),
       last_updated_tag = VALUES(last_updated_tag),
       points_balance = VALUES(points_balance)`,
    [
      Number(tenantId),
      Number(account.id),
      Number(membership.id),
      objectId,
      objectId,
      classId,
      saveUrl,
      `${points}-${Date.now()}`,
      points,
    ]
  );

  events.emit("wallet.google_object_created", {
    tenant_id: Number(tenantId),
    customer_account_id: Number(account.id),
    object_id: objectId,
  });

  return { platform: "google", configured: true, object_id: objectId, class_id: classId, save_url: saveUrl, points };
}

/**
 * Remember the device token of a wallet so a balance change can be pushed.
 *
 * @param {number} tenantId
 * @param {number} accountId
 * @param {{platform:string, device_token:string, membership_id?:number}} payload
 * @returns {Promise<object>}
 */
async function registerDeviceToken(tenantId, accountId, payload = {}) {
  const platform = String(payload.platform || "").toLowerCase();
  if (!PLATFORMS.includes(platform)) {
    throw AppError.badRequest("WALLET_PLATFORM_INVALID", "The wallet platform is not supported");
  }
  const deviceToken = String(payload.device_token || "").trim();
  if (!deviceToken) {
    throw AppError.badRequest("DEVICE_TOKEN_REQUIRED", "A device token is required");
  }

  await query(
    `INSERT INTO wallet_tokens
       (tenant_id, customer_account_id, loyalty_membership_id, platform, device_token, is_active)
     VALUES (?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE
       is_active = 1,
       customer_account_id = VALUES(customer_account_id),
       loyalty_membership_id = VALUES(loyalty_membership_id)`,
    [
      Number(tenantId),
      Number(accountId),
      payload.membership_id ?? null,
      platform,
      deviceToken,
    ]
  );

  return { registered: true, platform, device_token: deviceToken };
}

/**
 * Perform one HTTPS call against the PassKit web service.
 *
 * @param {object} options
 * @param {string} options.passTypeId
 * @param {string} options.serialNumber
 * @param {string} options.authenticationToken
 * @param {string} options.tag
 * @param {Function} [options.requestImpl] injected transport (tests)
 * @returns {Promise<{status:number}>}
 */
function callPassKitWebService(options = {}) {
  const { passTypeId, serialNumber, authenticationToken, tag, requestImpl = null } = options;

  const body = Buffer.from(
    JSON.stringify({
      passes: [{ serialNumber, tag, authenticationToken }],
    }),
    "utf8"
  );

  const url = `${PASSKIT_WEB_SERVICE}/${encodeURIComponent(passTypeId)}/${encodeURIComponent(serialNumber)}`;
  const headers = {
    Authorization: `Apple ${authenticationToken}`,
    "Content-Type": "application/json",
    "Content-Length": body.length,
  };

  const send = requestImpl || https.request;

  return new Promise((resolve, reject) => {
    const request = send(url, { method: "PUT", headers }, (response) => {
      response.on("data", () => {});
      response.on("end", () => resolve({ status: response.statusCode }));
    });
    request.on("error", reject);
    request.write(body);
    request.end();
  });
}

/**
 * Summarise the outcome of a wallet push.
 *
 * HONESTY RULE: a push counts as delivered only when it was really sent. A
 * skipped (nothing configured) or a failed attempt is never a delivery.
 *
 * @param {Array<{status?:string}>} results
 * @returns {{delivered:boolean, results:Array<object>}}
 */
function summarizePush(results = []) {
  const list = Array.isArray(results) ? results : [];
  return {
    delivered: list.some((result) => result.status === "sent"),
    results: list,
  };
}

/**
 * Push a balance change to the wallets of a member.
 *
 * The result reports, per platform, whether something was actually sent.
 *
 * @param {number} tenantId
 * @param {number} membershipId
 * @param {{points?:number, requestImpl?:Function}} [options]
 * @returns {Promise<{delivered:boolean, results:Array<object>}>}
 */
async function pushBalanceChange(tenantId, membershipId, options = {}) {
  const passes = await listPassesByMembership(tenantId, membershipId);
  const points = Number(options.points || 0);
  const results = [];

  for (const pass of passes) {
    const tag = `${points}-${Date.now()}`;

    if (pass.platform === "apple") {
      const configured = passkit.isConfigured();
      const hasWebService = Boolean(pass.web_service_url) || Boolean(process.env.APPLE_PASS_WEBSERVICE_URL);
      const authenticationToken = pass.authentication_token
        ? decryptWalletToken(pass.authentication_token)
        : null;

      if (!configured.configured) {
        results.push({
          platform: "apple",
          serial_number: pass.serial_number,
          attempted: false,
          status: "skipped",
          reason: "PASSKIT_NOT_CONFIGURED",
          missing: configured.missing,
        });
        continue;
      }

      if (!hasWebService || !authenticationToken) {
        results.push({
          platform: "apple",
          serial_number: pass.serial_number,
          attempted: false,
          status: "skipped",
          reason: "NO_PASSKIT_WEB_SERVICE",
        });
        continue;
      }

      try {
        const response = await callPassKitWebService({
          passTypeId: pass.pass_type_id,
          serialNumber: pass.serial_number,
          authenticationToken,
          tag,
          requestImpl: options.requestImpl,
        });
        const sent = response.status >= 200 && response.status < 300;
        results.push({
          platform: "apple",
          serial_number: pass.serial_number,
          attempted: true,
          status: sent ? "sent" : "failed",
          http_status: response.status,
          reason: sent ? null : "PASSKIT_WEB_SERVICE_ERROR",
        });
      } catch (error) {
        results.push({
          platform: "apple",
          serial_number: pass.serial_number,
          attempted: true,
          status: "failed",
          reason: error.message,
        });
      }

      await query(
        `UPDATE wallet_passes SET last_updated_tag = ?, points_balance = ?
          WHERE id = ? AND tenant_id = ?`,
        [tag, points, Number(pass.id), Number(tenantId)]
      );
      continue;
    }

    if (pass.platform === "google") {
      const state = await google.isConfigured(tenantId);
      if (!state.configured) {
        results.push({
          platform: "google",
          object_id: pass.google_object_id,
          attempted: false,
          status: "skipped",
          reason: state.reason,
        });
        continue;
      }

      try {
        const accessToken = await google.getTenantAccessToken(tenantId);
        const response = await google.googleRequest({
          method: "PATCH",
          path: `/loyaltyObject/${encodeURIComponent(pass.google_object_id)}`,
          body: { loyaltyPoints: { balance: points, label: "Points" } },
          accessToken,
        });
        const sent = response.status >= 200 && response.status < 300;
        results.push({
          platform: "google",
          object_id: pass.google_object_id,
          attempted: true,
          status: sent ? "sent" : "failed",
          http_status: response.status,
          reason: sent ? null : "GOOGLE_WALLET_UPDATE_FAILED",
        });
      } catch (error) {
        results.push({
          platform: "google",
          object_id: pass.google_object_id,
          attempted: true,
          status: "failed",
          reason: error.message,
        });
      }

      await query(
        `UPDATE wallet_passes SET last_updated_tag = ?, points_balance = ?
          WHERE id = ? AND tenant_id = ?`,
        [tag, points, Number(pass.id), Number(tenantId)]
      );
    }
  }

  const delivered = results.some((result) => result.status === "sent");

  events.emit("wallet.balance_pushed", {
    tenant_id: Number(tenantId),
    loyalty_membership_id: Number(membershipId),
    delivered,
    results: results.length,
  });

  return summarizePush(results);
}

/**
 * The current balance of a membership.
 * @param {number} tenantId
 * @param {number} membershipId
 * @returns {Promise<number>}
 */
async function readMembershipBalance(tenantId, membershipId) {
  const row = await queryOne(
    `SELECT points_balance FROM loyalty_memberships WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [Number(membershipId), Number(tenantId)]
  );
  return row ? Number(row.points_balance || 0) : 0;
}

/**
 * Push the balance of the membership of a phone number.
 * @param {number} tenantId
 * @param {string} phone
 * @returns {Promise<object|null>}
 */
async function pushBalanceForPhone(tenantId, phone) {
  const membership = await queryOne(
    `SELECT id, points_balance FROM loyalty_memberships WHERE tenant_id = ? AND phone = ? LIMIT 1`,
    [Number(tenantId), String(phone)]
  );
  if (!membership) return null;

  return pushBalanceChange(tenantId, Number(membership.id), {
    points: Number(membership.points_balance || 0),
  });
}

/**
 * Subscribe the wallet to the balance changes.
 *
 * The earn path (`order.paid` → the loyalty engine) and the redemption path
 * (`loyalty.redeemed`) both change the balance of a member, so both trigger a
 * wallet update.
 *
 * @returns {Function} the unsubscribe function
 */
function registerWalletSubscriber() {
  const handler = async (payload = {}) => {
    try {
      const tenantId = Number(payload.tenant_id ?? payload.tenantId ?? 0);
      if (!tenantId) return;

      const membershipId = Number(payload.membership_id ?? 0);
      if (membershipId) {
        const points = await readMembershipBalance(tenantId, membershipId);
        await pushBalanceChange(tenantId, membershipId, { points });
        return;
      }

      const phone = payload.customer_phone ?? payload.phone ?? null;
      if (!phone) return;
      await pushBalanceForPhone(tenantId, phone);
    } catch (error) {
      console.error("[wallet] the balance push failed:", error.message);
    }
  };

  const offOrder = events.on("order.paid", handler, { name: "wallet.balance_push" });
  const offRedeemed = events.on("loyalty.redeemed", handler, { name: "wallet.redeemed_push" });

  return () => {
    offOrder();
    offRedeemed();
  };
}

// The subscriber is registered as soon as the module is loaded.
registerWalletSubscriber();

module.exports = {
  PASSKIT_WEB_SERVICE,
  PLATFORMS,
  listPasses,
  listPassesByMembership,
  getWalletStatus,
  createApplePass,
  createGoogleWalletObject,
  registerDeviceToken,
  callPassKitWebService,
  pushBalanceChange,
  summarizePush,
  pushBalanceForPhone,
  readMembershipBalance,
  registerWalletSubscriber,
  buildAppleSerialNumber,
};

/**
 * Loyalty wallet — Apple Wallet and Google Wallet.
 *
 * The backend produces the pass / object; the frontend offers the
 * "Add to Apple Wallet" and "Add to Google Wallet" buttons.
 */

const { AppError } = require("../utils/errors");
const accounts = require("../services/customer_account.service");
const portal = require("../services/customer_portal.service");
const wallet = require("../services/wallet.service");

/**
 * The membership of a customer account.
 *
 * The membership is looked up through the account, so a customer can never
 * ask for the wallet of somebody else.
 *
 * @param {object} customer
 * @returns {Promise<object>}
 */
async function requireMembership(customer) {
  const service = portal.getDefaultPortalService();
  const profile = await service.getProfile({
    tenantId: customer.tenant_id,
    accountId: customer.id,
  });

  if (!profile.loyalty) {
    throw AppError.notFound(
      "LOYALTY_MEMBERSHIP_NOT_FOUND",
      "This account is not a member of the loyalty programme yet"
    );
  }

  return {
    id: profile.loyalty.membership_id,
    name: profile.account.name,
    points: profile.loyalty.points,
    stamps: profile.loyalty.stamps,
    card_token: null,
    tier_name: profile.loyalty.tier ? profile.loyalty.tier.name : null,
  };
}

/**
 * The wallet status of the signed-in customer.
 */
exports.status = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const status = await wallet.getWalletStatus(customer.tenant_id, customer);
    return res.status(200).json({ success: true, data: status });
  } catch (error) {
    if (error.status) throw error;
    console.error("[wallet] status failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Build the Apple pass of the signed-in customer.
 *
 * Without the Apple pass type material the endpoint answers with a clear
 * "not configured" error — it never returns an unsigned pass.
 */
exports.applePass = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const membership = await requireMembership(customer);
    const pass = await wallet.createApplePass(customer.tenant_id, customer, membership);
    return res.status(200).json({ success: true, data: { pass } });
  } catch (error) {
    if (error.status) throw error;
    console.error("[wallet] the Apple pass could not be built:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Build the Google Wallet object of the signed-in customer.
 */
exports.googleObject = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const membership = await requireMembership(customer);
    const object = await wallet.createGoogleWalletObject(customer.tenant_id, customer, membership);
    return res.status(200).json({ success: true, data: { wallet: object } });
  } catch (error) {
    if (error.status) throw error;
    console.error("[wallet] the Google Wallet object could not be built:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Remember the device token of a wallet.
 */
exports.deviceToken = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const result = await wallet.registerDeviceToken(customer.tenant_id, customer.id, {
      platform: req.body.platform,
      device_token: req.body.device_token,
      membership_id: req.body.membership_id,
    });
    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error("[wallet] the device token could not be stored:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Push the current balance to the wallets of the signed-in customer.
 */
exports.refresh = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const membership = await requireMembership(customer);
    const result = await wallet.pushBalanceChange(customer.tenant_id, membership.id, {
      points: membership.points,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error("[wallet] the balance could not be pushed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

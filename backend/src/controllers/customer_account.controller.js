/**
 * Customer accounts — the public registration / sign-in endpoints and the
 * customer portal.
 *
 * The customer identity is completely separate from the staff identity: the
 * portal reads are scoped by the authenticated customer account, never by an
 * id that arrives in the request.
 */

const { AppError } = require("../utils/errors");
const logger = require("../utils/logger");
const accounts = require("../services/customer_account.service");
const portal = require("../services/customer_portal.service");
const receipts = require("../services/public_receipt.service");

/**
 * The tenant of a customer request.
 * @param {object} req
 * @returns {number}
 */
function tenantOf(req) {
  return Number(req.customer.tenant_id);
}

/**
 * The customer context of a request.
 * @param {object} req
 * @returns {{tenantId:number, accountId:number}}
 */
function contextOf(req) {
  return { tenantId: tenantOf(req), accountId: Number(req.customer.id) };
}

/* -------------------------------------------------------------------------- */
/* Public endpoints                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Register a customer account.
 */
exports.register = async (req, res) => {
  try {
    const tenantId = Number(req.body.tenant_id);
    if (!tenantId) {
      throw AppError.badRequest("TENANT_REQUIRED", "The restaurant is required");
    }

    const result = await accounts.register(
      tenantId,
      {
        email: req.body.email,
        phone: req.body.phone,
        name: req.body.name,
        password: req.body.password,
        guest_session_token: req.body.guest_session_token || null,
      },
      { ipAddress: req.ip, userAgent: req.get("user-agent") }
    );

    return res.status(201).json({
      success: true,
      data: {
        account: result.account,
        verification: {
          delivered: result.verification.delivered,
          status: result.verification.status,
          reason: result.verification.reason || null,
          code: result.verification.code || null,
        },
      },
    });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] registration failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Sign a customer in.
 */
exports.login = async (req, res) => {
  try {
    const tenantId = Number(req.body.tenant_id);
    if (!tenantId) {
      throw AppError.badRequest("TENANT_REQUIRED", "The restaurant is required");
    }

    const result = await accounts.login(
      tenantId,
      { identifier: req.body.identifier || req.body.email, password: req.body.password },
      { ipAddress: req.ip, userAgent: req.get("user-agent") }
    );

    return res.status(200).json({
      success: true,
      data: {
        account: result.account,
        access_token: result.access_token,
        refresh_token: result.refresh_token,
        expires_at: result.expires_at,
      },
    });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] sign in failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Sign a customer out.
 */
exports.logout = async (req, res) => {
  try {
    const customer = req.customer;
    const sessionId = Number(req.body.session_id || customer.session_id);
    if (!sessionId) {
      throw AppError.badRequest("SESSION_REQUIRED", "The session is required");
    }
    const result = await accounts.logout(tenantOf(req), Number(customer.id), sessionId);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] sign out failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Exchange a refresh token for a fresh access token.
 */
exports.refresh = async (req, res) => {
  try {
    const tenantId = Number(req.body.tenant_id);
    const refreshToken = req.body.refresh_token;
    if (!tenantId || !refreshToken) {
      throw AppError.badRequest("REFRESH_TOKEN_REQUIRED", "The refresh token is required");
    }
    const result = await accounts.refreshSession(tenantId, refreshToken);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] refresh failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Confirm an e-mail address with the verification code.
 */
exports.verifyEmail = async (req, res) => {
  try {
    const tenantId = Number(req.body.tenant_id);
    if (!tenantId) {
      throw AppError.badRequest("TENANT_REQUIRED", "The restaurant is required");
    }
    const account = await accounts.confirmEmail(tenantId, {
      email: req.body.email,
      code: req.body.code,
    });
    return res.status(200).json({ success: true, data: { account } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] verification failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Send a new verification code.
 */
exports.resendVerification = async (req, res) => {
  try {
    const tenantId = Number(req.body.tenant_id);
    const email = req.body.email;
    if (!tenantId || !email) {
      throw AppError.badRequest("EMAIL_REQUIRED", "The restaurant and e-mail address are required");
    }

    const account = await accounts.findAccountByEmail(tenantId, email);
    if (!account) {
      // The answer is the same for an unknown address: no enumeration.
      return res.status(200).json({
        success: true,
        data: { verification: { delivered: false, status: "unknown_account" } },
      });
    }

    const delivery = await accounts.issueOneTimeCode(tenantId, account.id, "email_verification");
    return res.status(200).json({
      success: true,
      data: {
        verification: {
          delivered: delivery.delivered,
          status: delivery.status,
          reason: delivery.reason || null,
          code: delivery.code || null,
        },
      },
    });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] verification resend failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Ask for a password reset code.
 */
exports.requestPasswordReset = async (req, res) => {
  try {
    const tenantId = Number(req.body.tenant_id);
    if (!tenantId) {
      throw AppError.badRequest("TENANT_REQUIRED", "The restaurant is required");
    }
    const delivery = await accounts.requestPasswordReset(tenantId, { email: req.body.email });
    return res.status(200).json({
      success: true,
      data: {
        reset: {
          delivered: delivery.delivered,
          status: delivery.status,
          reason: delivery.reason || null,
          code: delivery.code || null,
        },
      },
    });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] password reset request failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Set a new password with a reset code.
 */
exports.resetPassword = async (req, res) => {
  try {
    const tenantId = Number(req.body.tenant_id);
    if (!tenantId) {
      throw AppError.badRequest("TENANT_REQUIRED", "The restaurant is required");
    }
    const result = await accounts.resetPassword(tenantId, {
      email: req.body.email,
      code: req.body.code,
      password: req.body.password,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] password reset failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* The signed-in customer                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The profile of the signed-in customer.
 */
exports.me = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const account = await accounts.getAccount(customer.tenant_id, customer.id);
    return res.status(200).json({ success: true, data: { account: accounts.sanitizeAccount(account) } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] profile failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update the profile of the signed-in customer.
 */
exports.updateMe = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const account = await accounts.updateAccount(customer.tenant_id, customer.id, {
      name: req.body.name,
      email: req.body.email,
      phone: req.body.phone,
    });
    return res.status(200).json({ success: true, data: { account } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] profile update failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete the account of the signed-in customer.
 */
exports.deleteMe = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const result = await accounts.deleteAccount(customer.tenant_id, customer.id);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] account deletion failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Change the password of the signed-in customer.
 */
exports.changePassword = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const result = await accounts.changePassword(customer.tenant_id, customer.id, {
      current_password: req.body.current_password,
      password: req.body.password,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] password change failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The sessions of the signed-in customer.
 */
exports.sessions = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const sessions = await accounts.listSessions(customer.tenant_id, customer.id);
    return res.status(200).json({ success: true, data: { sessions } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] session list failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Revoke one session of the signed-in customer.
 */
exports.revokeSession = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const result = await accounts.revokeSession(
      customer.tenant_id,
      Number(req.params.sessionId),
      customer.id
    );
    if (!result) {
      throw AppError.notFound("SESSION_NOT_FOUND", "Session not found");
    }
    return res.status(200).json({ success: true, data: { revoked: true } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] session revocation failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* The portal                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The portal profile: the account, the loyalty balance and tier, the gift cards.
 */
exports.profile = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const data = await service.getProfile(contextOf(req));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] portal profile failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The loyalty balance and tier of the signed-in customer.
 */
exports.loyalty = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const data = await service.getProfile(contextOf(req));
    return res.status(200).json({ success: true, data: { loyalty: data.loyalty } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] portal loyalty failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The gift cards of the signed-in customer.
 */
exports.giftCards = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const cards = await service.listGiftCards(contextOf(req));
    return res.status(200).json({ success: true, data: { gift_cards: cards } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] portal gift cards failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The order history of the signed-in customer.
 */
exports.orders = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const result = await service.listOrders(contextOf(req), {
      page: req.query.page,
      perPage: req.query.perPage,
    });
    return res.status(200).json({
      success: true,
      data: { orders: result.orders },
      pagination: result.pagination,
    });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] portal orders failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * One order of the signed-in customer.
 */
exports.order = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const order = await service.getOrder(contextOf(req), Number(req.params.orderId));
    return res.status(200).json({ success: true, data: { order } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] portal order failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * A signed, expiring receipt link for one of the customer's own orders.
 */
exports.orderReceiptLink = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();

    // The order has to belong to the signed-in customer.
    const order = await service.getOrder(contextOf(req), Number(req.params.orderId));

    const link = receipts.createReceiptLink(customer.tenant_id, order.id, {
      ttlHours: Number(req.body.ttl_hours) || undefined,
    });

    return res.status(200).json({ success: true, data: { receipt: link } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] receipt link failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The favourites of the signed-in customer.
 */
exports.favourites = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const favourites = await service.listFavourites(contextOf(req));
    return res.status(200).json({ success: true, data: { favourites } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] portal favourites failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Add a favourite.
 */
exports.addFavourite = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const result = await service.addFavourite(contextOf(req), Number(req.body.menu_item_id));
    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] favourite could not be added:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Remove a favourite.
 */
exports.removeFavourite = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const result = await service.removeFavourite(contextOf(req), Number(req.params.menuItemId));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] favourite could not be removed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The reservation history of the signed-in customer.
 */
exports.reservations = async (req, res) => {
  try {
    const customer = await accounts.authenticateCustomer(req);
    const service = portal.getDefaultPortalService();
    const reservations = await service.listReservations(contextOf(req));
    return res.status(200).json({ success: true, data: { reservations } });
  } catch (error) {
    if (error.status) throw error;
    logger.error("[customer-accounts] portal reservations failed:", { rid: req?.requestId || null, message: error.message });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

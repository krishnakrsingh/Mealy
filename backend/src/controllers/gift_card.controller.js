/**
 * Gift card controller.
 */

const giftCardService = require("../services/gift_card.service");
const { AppError } = require("../utils/errors");

/**
 * GET /api/v1/loyalty/gift-cards
 */
exports.listGiftCards = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await giftCardService.listGiftCards(tenantId, {
      search: req.query.search,
      status: req.query.status,
      page: req.query.page,
      perPage: req.query.perPage,
    });
    return res.status(200).json({
      success: true,
      data: result.cards,
      pagination: result.pagination,
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/gift-cards/:id
 */
exports.getGiftCard = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const card = await giftCardService.getGiftCard(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: card });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/gift-cards
 */
exports.issueGiftCard = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const card = await giftCardService.issueGiftCard(tenantId, {
      ...req.body,
      issued_by: req.user.username,
    });
    return res.status(201).json({ success: true, data: card });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/gift-cards/:id/activate
 */
exports.activateGiftCard = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const card = await giftCardService.activateGiftCard(
      tenantId,
      Number(req.params.id),
      { pin: req.body.pin, actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: card });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/loyalty/gift-cards/:id/pin
 */
exports.setPin = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const card = await giftCardService.setGiftCardPin(
      tenantId,
      Number(req.params.id),
      req.body.pin
    );
    return res.status(200).json({ success: true, data: card });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/gift-cards/:id/reload
 */
exports.reloadGiftCard = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const card = await giftCardService.reloadGiftCard(
      tenantId,
      Number(req.params.id),
      { ...req.body, actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: card });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/gift-cards/redeem
 */
exports.redeemGiftCard = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await giftCardService.redeemGiftCard(tenantId, {
      ...req.body,
      actor: req.user.username,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/gift-cards/:id/breakage
 */
exports.writeOffBreakage = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const card = await giftCardService.writeOffBreakage(
      tenantId,
      Number(req.params.id),
      { reason: req.body.reason, actor: req.user.username }
    );
    return res.status(200).json({ success: true, data: card });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/gift-cards/:id/transactions
 */
exports.listTransactions = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const transactions = await giftCardService.listTransactions(
      tenantId,
      Number(req.params.id),
      { limit: req.query.limit }
    );
    return res.status(200).json({ success: true, data: transactions });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

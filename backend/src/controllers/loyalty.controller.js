/**
 * Loyalty controller (programme, tiers, memberships, points).
 */

const loyaltyService = require("../services/loyalty.service");
const crmService = require("../services/crm.service");
const qrmenuService = require("../services/qrmenu.service");
const { AppError } = require("../utils/errors");

/**
 * Resolve the tenant of a guest facing request.
 * @param {import('express').Request} req
 * @returns {Promise<number>}
 */
async function resolveGuestTenant(req) {
  if (req.user?.tenant_id) return req.user.tenant_id;

  const qrcode = req.query.qrcode || req.body?.qrcode;
  const outletCode = req.query.outlet_code || req.body?.outlet_code;

  if (qrcode) {
    const context = await qrmenuService.resolveQrContext(qrcode);
    return context.tenantId;
  }

  if (outletCode) {
    const { queryOne } = require("../db/pool");
    const row = await queryOne(
      "SELECT tenant_id FROM outlets WHERE code = ? AND is_active = 1 LIMIT 1",
      [String(outletCode)]
    );
    if (!row) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
    return Number(row.tenant_id);
  }

  throw AppError.badRequest("QRCODE_REQUIRED", "A QR code or outlet code is required");
}

/**
 * GET /api/v1/loyalty/program
 */
exports.getProgram = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const program = await loyaltyService.getProgram(tenantId);
    return res.status(200).json({ success: true, data: program });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/loyalty/program
 */
exports.saveProgram = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const program = await loyaltyService.saveProgram(tenantId, req.body);
    return res.status(200).json({ success: true, data: program });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/tiers
 */
exports.listTiers = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const tiers = await loyaltyService.listTiers(tenantId);
    return res.status(200).json({ success: true, data: tiers });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/tiers
 */
exports.createTier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const tiers = await loyaltyService.createTier(tenantId, req.body);
    return res.status(201).json({ success: true, data: tiers });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/loyalty/tiers/:id
 */
exports.updateTier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const tiers = await loyaltyService.updateTier(
      tenantId,
      Number(req.params.id),
      req.body
    );
    return res.status(200).json({ success: true, data: tiers });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/loyalty/tiers/:id
 */
exports.deleteTier = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const tiers = await loyaltyService.deleteTier(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: tiers });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/members/public
 *
 * A guest joins the programme from the public page.
 */
exports.joinPublicProgram = async (req, res) => {
  try {
    const tenantId = await resolveGuestTenant(req);
    const member = await loyaltyService.joinProgram(tenantId, req.body);
    return res.status(201).json({ success: true, data: member });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/members
 */
exports.listMembers = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await loyaltyService.listMemberships(tenantId, {
      search: req.query.search,
      page: req.query.page,
      perPage: req.query.perPage,
    });
    return res.status(200).json({
      success: true,
      data: result.members,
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
 * POST /api/v1/loyalty/members
 */
exports.joinProgram = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const member = await loyaltyService.joinProgram(tenantId, req.body);
    return res.status(201).json({ success: true, data: member });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/members/lookup
 */
exports.lookupMember = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const member = await loyaltyService.findMembership(tenantId, {
      phone: req.query.phone,
      email: req.query.email,
      card_token: req.query.cardToken || req.query.card_token,
    });
    if (!member) {
      throw AppError.notFound("MEMBERSHIP_NOT_FOUND", "Member not found");
    }
    return res.status(200).json({ success: true, data: member });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/members/:id
 */
exports.getMember = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const member = await loyaltyService.getMembership(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: member });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/loyalty/members/:id
 */
exports.updateMember = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const member = await loyaltyService.updateMembership(
      tenantId,
      Number(req.params.id),
      req.body
    );
    return res.status(200).json({ success: true, data: member });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/loyalty/members/:id
 */
exports.deleteMember = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await loyaltyService.deleteMembership(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/members/:id/transactions
 */
exports.listTransactions = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const transactions = await loyaltyService.listTransactions(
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

/**
 * POST /api/v1/loyalty/members/:id/adjust
 */
exports.adjustPoints = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await loyaltyService.grantPoints(
      tenantId,
      Number(req.params.id),
      {
        points: req.body.points,
        type: req.body.type || "adjust",
        description: req.body.description,
        actor: req.user.username,
      }
    );
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/members/:id/redeem
 */
exports.redeemPoints = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await loyaltyService.redeemPoints(
      tenantId,
      Number(req.params.id),
      {
        points: req.body.points,
        order_id: req.body.order_id,
        invoice_id: req.body.invoice_id,
        actor: req.user.username,
      }
    );
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/loyalty/members/:id/birthday-bonus
 */
exports.grantBirthdayBonus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await loyaltyService.grantBirthdayBonus(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* CRM                                                                           */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/loyalty/customers
 */
exports.lookupCustomers = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    // Page load sends no search term; return an empty list, not 400.
    if (!req.query.search) return res.status(200).json({ success: true, data: [] });
    const customers = await crmService.lookupGuest(tenantId, req.query.search);
    return res.status(200).json({ success: true, data: customers });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/customers/ranking
 */
exports.getSpendRanking = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const ranking = await crmService.getSpendRanking(tenantId, {
      limit: req.query.limit,
    });
    return res.status(200).json({ success: true, data: ranking });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/customers/birthdays
 */
exports.getBirthdayReport = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const report = await crmService.getBirthdayReport(tenantId, {
      days: req.query.days,
    });
    return res.status(200).json({ success: true, data: report });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/loyalty/customers/:phone/history
 */
exports.getVisitHistory = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const visits = await crmService.getVisitHistory(tenantId, req.params.phone, {
      limit: req.query.limit,
    });
    return res.status(200).json({ success: true, data: visits });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/loyalty/customers/:phone
 */
exports.updateCustomerProfile = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const customer = await crmService.updateCustomerProfile(
      tenantId,
      req.params.phone,
      req.body
    );
    return res.status(200).json({ success: true, data: customer });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

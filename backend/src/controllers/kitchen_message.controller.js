const { AppError, asyncHandler } = require("../utils/errors");
const kitchenMessageService = require("../services/kitchen_message.service");
const kotService = require("../services/kot.service");

/**
 * GET /api/v1/kitchen-messages
 * List messages (?order_id, ?status=open|resolved, ?inbox=me, ?from=me).
 */
const listMessages = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kitchenMessageService.listMessages(tenantId, {
      orderId: req.query.order_id ? Number(req.query.order_id) : undefined,
      status: req.query.status,
      inboxFor: req.query.inbox === "me" ? req.user.username : undefined,
      fromMe: req.query.from === "me" ? req.user.username : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/kitchen-messages/badge
 * Open message count for the current user (badge on the orders screen).
 */
const badge = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kitchenMessageService.badgeForUser(tenantId, req.user.username);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/kitchen-messages
 * Send a message about an order from the kitchen.
 */
const createMessage = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kitchenMessageService.createMessage(tenantId, {
      order_id: req.body.order_id,
      batch_id: req.body.batch_id,
      message: req.body.message,
      severity: req.body.severity,
      to_username: req.body.to_username,
      is_broadcast: req.body.broadcast === true || req.body.is_broadcast === true,
      from_username: req.user.username,
    });
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/kitchen-messages/:id/resolve
 * The waiter handled the message.
 */
const resolveMessage = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await kitchenMessageService.resolveMessage(tenantId, req.params.id, req.user.username);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

module.exports = {
  listMessages: asyncHandler(listMessages),
  badge: asyncHandler(badge),
  createMessage: asyncHandler(createMessage),
  resolveMessage: asyncHandler(resolveMessage),
};

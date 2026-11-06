/**
 * Held orders / POS drafts controller (feature 1.15).
 *
 *   GET    /held-orders            active holds
 *   POST   /held-orders            park a cart
 *   GET    /held-orders/drafts     this tenant's POS drafts
 *   PUT    /held-orders/drafts     replace the draft set atomically
 *   GET    /held-orders/:id        one hold
 *   POST   /held-orders/:id/recall restore a hold
 *   DELETE /held-orders/:id        discard a hold
 */

const service = require("../services/held_order.service");
const { AppError } = require("../utils/errors");

function wrap(fn) {
  return async (req, res) => {
    try {
      return await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error(error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

exports.list = wrap(async (req, res) => {
  const rows = await service.listHeldOrdersDB(req.user.tenant_id, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.get = wrap(async (req, res) => {
  const row = await service.getHeldOrderDB(req.user.tenant_id, req.params.id);
  return res.status(200).json({ success: true, data: row });
});

exports.hold = wrap(async (req, res) => {
  const row = await service.holdOrderDB(req.user.tenant_id, req.body || {}, req.user.username);
  return res.status(201).json({ success: true, data: row });
});

exports.recall = wrap(async (req, res) => {
  const row = await service.recallHeldOrderDB(req.user.tenant_id, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: row });
});

exports.discard = wrap(async (req, res) => {
  const row = await service.discardHeldOrderDB(req.user.tenant_id, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: row });
});

exports.listDrafts = wrap(async (req, res) => {
  const rows = await service.listDraftsDB(req.user.tenant_id);
  return res.status(200).json({ success: true, data: rows });
});

exports.syncDrafts = wrap(async (req, res) => {
  const rows = await service.syncDraftsDB(
    req.user.tenant_id,
    req.body && req.body.drafts,
    req.user.username
  );
  return res.status(200).json({ success: true, data: rows });
});

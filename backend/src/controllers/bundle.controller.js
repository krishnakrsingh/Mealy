/**
 * Combo / bundle controller (feature 1.21).
 *
 *   GET    /bundles             list bundles
 *   POST   /bundles             create
 *   GET    /bundles/:id         one bundle
 *   PUT    /bundles/:id         update
 *   DELETE /bundles/:id         delete
 *   POST   /bundles/:id/price   price a cashier selection
 */

const service = require("../services/bundle.service");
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
  const rows = await service.listBundlesDB(req.user.tenant_id, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.get = wrap(async (req, res) => {
  const row = await service.getBundleDB(req.user.tenant_id, req.params.id);
  return res.status(200).json({ success: true, data: row });
});

exports.create = wrap(async (req, res) => {
  const row = await service.createBundleDB(req.user.tenant_id, req.body || {}, req.user.username);
  return res.status(201).json({ success: true, data: row });
});

exports.update = wrap(async (req, res) => {
  const row = await service.updateBundleDB(
    req.user.tenant_id,
    req.params.id,
    req.body || {},
    req.user.username
  );
  return res.status(200).json({ success: true, data: row });
});

exports.remove = wrap(async (req, res) => {
  const row = await service.deleteBundleDB(req.user.tenant_id, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: row });
});

exports.price = wrap(async (req, res) => {
  const row = await service.priceBundleDB(
    req.user.tenant_id,
    req.params.id,
    (req.body && req.body.selection) || []
  );
  return res.status(200).json({ success: true, data: row });
});

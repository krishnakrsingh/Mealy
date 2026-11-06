/**
 * Bar tabs controller (feature 1.24).
 */

const service = require("../services/bar_tab.service");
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
  const rows = await service.listBarTabsDB(req.user.tenant_id, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.get = wrap(async (req, res) => {
  const row = await service.getBarTabDB(req.user.tenant_id, req.params.id);
  return res.status(200).json({ success: true, data: row });
});

exports.create = wrap(async (req, res) => {
  const row = await service.createBarTabDB(req.user.tenant_id, req.body || {}, req.user.username);
  return res.status(201).json({ success: true, data: row });
});

exports.addItem = wrap(async (req, res) => {
  const row = await service.addBarTabItemDB(
    req.user.tenant_id,
    req.params.id,
    req.body || {},
    req.user.username
  );
  return res.status(201).json({ success: true, data: row });
});

exports.voidItem = wrap(async (req, res) => {
  const row = await service.voidBarTabItemDB(
    req.user.tenant_id,
    req.params.id,
    req.params.itemId,
    req.body || {},
    req.user.username
  );
  return res.status(200).json({ success: true, data: row });
});

exports.close = wrap(async (req, res) => {
  const row = await service.closeBarTabDB(
    req.user.tenant_id,
    req.params.id,
    req.body || {},
    req.user.username
  );
  return res.status(200).json({ success: true, data: row });
});

exports.void = wrap(async (req, res) => {
  const row = await service.voidBarTabDB(
    req.user.tenant_id,
    req.params.id,
    req.body || {},
    req.user.username
  );
  return res.status(200).json({ success: true, data: row });
});

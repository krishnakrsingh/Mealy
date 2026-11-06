/**
 * Marketing consent controller (feature 11.12).
 */

const service = require("../services/consent.service");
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

function context(req) {
  return {
    username: req.user && req.user.username,
    ip: req.ip,
    user_agent: req.headers && req.headers["user-agent"],
  };
}

exports.list = wrap(async (req, res) => {
  const rows = await service.listConsentsDB(req.user.tenant_id, req.query.phone);
  return res.status(200).json({ success: true, data: rows });
});

exports.summary = wrap(async (req, res) => {
  const data = await service.getConsentSummaryDB(req.user.tenant_id, req.query.phone);
  return res.status(200).json({ success: true, data });
});

exports.record = wrap(async (req, res) => {
  const row = await service.recordConsentDB(req.user.tenant_id, req.body || {}, context(req));
  return res.status(200).json({ success: true, data: row });
});

exports.revokeAll = wrap(async (req, res) => {
  const data = await service.revokeAllDB(req.user.tenant_id, req.params.phone, context(req));
  return res.status(200).json({ success: true, data });
});

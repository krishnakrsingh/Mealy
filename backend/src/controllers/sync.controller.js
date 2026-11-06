/**
 * Terminal sync protocol — HTTP surface.
 *
 * Every handler is a thin shell: the tenant comes from the session, never
 * from the body, and the protocol logic lives in `sync.service.js`.
 */

const { AppError } = require("../utils/errors");
const { getSyncService } = require("../services/sync.service");

/**
 * Register / refresh a terminal.
 */
exports.handshake = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getSyncService().handshake(tenantId, req.body || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[sync] handshake failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * One page of the master data a terminal needs.
 */
exports.snapshot = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getSyncService().snapshot(tenantId, req.body || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[sync] snapshot failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Reserve a number range for a terminal.
 */
exports.reserveNumbers = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getSyncService().reserveNumbers(tenantId, req.body || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[sync] reserve-numbers failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Apply the outbox of a terminal.
 */
exports.push = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getSyncService().push(tenantId, req.body || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[sync] push failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The changes a terminal has not seen yet.
 */
exports.pull = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getSyncService().pull(tenantId, req.query || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[sync] pull failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The sync status of a terminal (badge + conflict counter).
 */
exports.status = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getSyncService().status(tenantId, req.query || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[sync] status failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

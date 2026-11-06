/**
 * Branch -> cloud master sync — HTTP surface.
 */

const { AppError } = require("../utils/errors");
const { getBranchSyncService } = require("../services/branch_sync.service");

/**
 * Upload the master-data changes a branch made.
 */
exports.push = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getBranchSyncService().push(tenantId, req.body || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[branch-sync] push failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * A page of the master-data backfill of a branch.
 */
exports.pull = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getBranchSyncService().pull(tenantId, req.query || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[branch-sync] pull failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The cursor bookkeeping of a branch.
 */
exports.status = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getBranchSyncService().status(tenantId, req.query || {});
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error("[branch-sync] status failed:", error.message);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

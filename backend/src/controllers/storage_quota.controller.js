/**
 * Storage quota + usage accounting — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const storageQuota = require("../services/storage_quota.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[storage-quota]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/storage-quota/usage
 * The usage of the tenant, per table, with the file bytes.
 */
exports.getUsage = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const usage = await storageQuota.getStorageUsage(tenantId);
  const quota = await storageQuota.getQuota(tenantId);
  const usedPercent = quota.quotaBytes
    ? Number(((usage.totalBytes / quota.quotaBytes) * 100).toFixed(2))
    : 0;

  return res.status(200).json({
    success: true,
    data: { ...usage, quota, usedPercent },
  });
});

/**
 * GET /api/v1/storage-quota/quota
 * The quota of the tenant.
 */
exports.getQuota = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const quota = await storageQuota.getQuota(tenantId);
  return res.status(200).json({ success: true, data: quota });
});

/**
 * POST /api/v1/storage-quota/check
 * Whether the tenant may store more data. Called by the upload paths.
 */
exports.checkQuota = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await storageQuota.checkQuota({
    tenantId,
    additionalBytes: Number(req.body?.additionalBytes || 0),
    fileBytes: Number(req.body?.fileBytes || 0),
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/storage-quota/measure
 * Measure the usage now and store the measurement.
 */
exports.measure = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const usage = await storageQuota.measureAndStore(tenantId);
  return res.status(200).json({ success: true, data: usage });
});

/**
 * GET /api/v1/storage-quota/history
 * The recorded measurements.
 */
exports.listUsage = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await storageQuota.listUsage(tenantId, { limit: req.query.limit });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * PUT /api/v1/storage-quota/quota
 * Set the quota override of the tenant (administrators only).
 */
exports.setTenantQuota = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const quota = await storageQuota.setTenantQuota({
    tenantId,
    quotaBytes: req.body?.quotaBytes,
    maxFileBytes: req.body?.maxFileBytes,
    updatedBy: req.user.username,
  });
  return res.status(200).json({ success: true, data: quota });
});

/**
 * Tenant data lifecycle controller.
 *
 * The routes behind it:
 *   GET  /tenant-data/status        the tenant, its usage and its archive state
 *   GET  /tenant-data/export        the complete JSON bundle of the tenant
 *   GET  /tenant-data/purge/plan    the dry run of a purge
 *   POST /tenant-data/purge         the confirmed purge
 *   POST /tenant-data/archive       archive the tenant
 *   POST /tenant-data/unarchive     restore the tenant from the archive
 */

"use strict";

const { AppError } = require("../utils/errors");
const tenantData = require("../services/tenant_data.service");
const fileManager = require("../services/file_manager.service");
const audit = require("../services/audit.service");

/**
 * The status of the tenant.
 */
exports.status = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const name = await tenantData.getTenantName(tenantId);
    const usage = await fileManager.getStorageUsage(tenantId);
    const archived = await tenantData.isTenantArchived(tenantId);

    return res.status(200).json({
      success: true,
      data: {
        tenant: { id: tenantId, name },
        archived,
        storage: usage,
        tables: tenantData.listTenantTables().length,
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The tenant status could not be loaded.");
  }
};

/**
 * The complete bundle of the tenant, streamed as JSON.
 */
exports.exportBundle = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const name = await tenantData.getTenantName(tenantId);

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="tenant-${(name || tenantId).replace(/[^a-z0-9-]/gi, "-")}-export.json"`
    );

    const result = await tenantData.streamTenantBundle(tenantId, {
      onChunk: (chunk) => res.write(chunk),
    });

    res.end();

    await audit.record(
      {
        action: audit.ACTIONS.EXPORT,
        entity: "tenant",
        entity_id: tenantId,
        summary: `Exported the complete data of the tenant "${name}"`,
        meta: { tables: result.tables, rows: result.rows },
      },
      audit.contextFromRequest(req)
    );

    return undefined;
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The tenant export could not be produced.");
  }
};

/**
 * The dry run of a purge: exactly what would be deleted.
 */
exports.purgePlan = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const plan = await tenantData.planTenantPurge(tenantId);

    await audit.record(
      {
        action: audit.ACTIONS.EXPORT,
        entity: "tenant",
        entity_id: tenantId,
        summary: `Prepared the purge plan of the tenant "${plan.tenant.name}"`,
        meta: { totalRows: plan.totalRows, files: plan.files.count },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: plan });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The purge plan could not be prepared.");
  }
};

/**
 * The confirmed purge.
 */
exports.purge = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;

    const report = await tenantData.executeTenantPurge(tenantId, {
      confirmation: req.body.confirmation,
      ctx: audit.contextFromRequest(req),
    });

    return res.status(200).json({ success: true, data: report });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The tenant could not be purged.");
  }
};

/**
 * Archive the tenant.
 */
exports.archive = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tenantData.setTenantArchived(tenantId, true, {
      ctx: audit.contextFromRequest(req),
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The tenant could not be archived.");
  }
};

/**
 * Restore the tenant from the archive.
 */
exports.unarchive = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tenantData.setTenantArchived(tenantId, false, {
      ctx: audit.contextFromRequest(req),
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The tenant could not be restored.");
  }
};

module.exports = {
  archive: exports.archive,
  exportBundle: exports.exportBundle,
  purge: exports.purge,
  purgePlan: exports.purgePlan,
  status: exports.status,
  unarchive: exports.unarchive,
};

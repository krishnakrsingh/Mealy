/**
 * POS profiles (9.11) — the per terminal payment method allow-list.
 */

const { AppError } = require("../utils/errors");
const audit = require("../services/audit.service");
const service = require("../services/pos_profile.service");

/**
 * List the profiles of the tenant.
 */
exports.list = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const rows = await service.listPosProfilesDB(tenantId);
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Read one profile.
 */
exports.get = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await service.getPosProfileDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Create a profile.
 */
exports.create = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await service.createPosProfileDB(tenantId, {
      ...req.body,
      created_by: req.user?.username || null,
    });

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "pos_profile",
        entity_id: id,
        summary: `POS profile "${req.body?.name}" created`,
        after: { name: req.body?.name, outlet_id: req.body?.outlet_id },
      },
      audit.contextFromRequest(req)
    );

    const row = await service.getPosProfileDB(tenantId, id);
    return res.status(201).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update a profile.
 */
exports.update = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const row = await service.updatePosProfileDB(tenantId, id, req.body || {});

    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "pos_profile",
        entity_id: id,
        summary: `POS profile "${row.name}" updated`,
        after: { name: row.name, print_format: row.print_format, allow_refunds: row.allow_refunds },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete a profile.
 */
exports.remove = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const result = await service.deletePosProfileDB(tenantId, id);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "pos_profile",
        entity_id: id,
        summary: "POS profile deleted",
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The effective payment methods of a profile (or of the tenant default).
 */
exports.effective = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const profileId = req.query.profile_id ? Number(req.query.profile_id) : null;
    const result = await service.getAllowedPaymentMethods(profileId, tenantId);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

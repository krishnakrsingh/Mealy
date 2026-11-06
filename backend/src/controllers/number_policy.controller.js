const {
  getNumberPoliciesDB,
  getNumberPolicyDB,
  saveNumberPolicyDB,
  deleteNumberPolicyDB,
  nextNumber,
  peekNumber,
} = require("../services/number_policy.service");
const { AppError } = require("../utils/errors");

exports.getNumberPolicies = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getNumberPoliciesDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getNumberPolicy = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getNumberPolicyDB(
      tenantId,
      req.params.entity,
      req.query.outlet_id ? Number(req.query.outlet_id) : null
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.saveNumberPolicy = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveNumberPolicyDB(tenantId, req.body);
    return res.status(200).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteNumberPolicy = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteNumberPolicyDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Preview the next number without consuming the sequence.
 */
exports.previewNumber = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { entity, outlet_id = null } = req.query;
    if (!entity) throw AppError.badRequest("VALIDATION_ERROR", "entity is required");
    const number = await peekNumber(tenantId, entity, outlet_id ? Number(outlet_id) : null);
    return res.status(200).json({ success: true, data: { number } });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Consume the next number of a sequence.
 */
exports.getNextNumber = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { entity, outlet_id = null, prefix = null } = req.query;
    if (!entity) throw AppError.badRequest("VALIDATION_ERROR", "entity is required");
    const data = await nextNumber(tenantId, entity, outlet_id ? Number(outlet_id) : null, {
      prefix,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Branding controller — the colour packs of a tenant / outlet.
 */

const branding = require("../services/branding.service");
const { AppError } = require("../utils/errors");

/**
 * The catalogue of the colour packs, each with its derived palette.
 */
exports.listPacks = async (req, res) => {
  try {
    return res.status(200).json({ success: true, data: branding.listPacks() });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The effective branding of the tenant (and of one outlet when asked).
 */
exports.getBranding = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : 0;
    const data = await branding.getBrandingDB(tenantId, outletId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Choose a colour pack (and optionally a custom primary colour).
 */
exports.updateBranding = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await branding.upsertBrandingDB(tenantId, {
      outlet_id: req.body.outlet_id ? Number(req.body.outlet_id) : 0,
      pack_code: req.body.pack_code,
      custom_primary: req.body.custom_primary,
      logo_url: req.body.logo_url,
      receipt_theme: req.body.receipt_theme,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Remove the branding override of a tenant / outlet.
 */
exports.deleteBranding = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : 0;
    const data = await branding.deleteBrandingDB(tenantId, outletId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Recipe costing, menu profitability, unit conversion and inventory
 * valuation — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const recipeCostService = require("../services/recipe_cost.service");
const unitService = require("../services/unit.service");
const valuationService = require("../services/valuation.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[recipe-cost]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * Parse the `variantId` / `addonIds` query parameters.
 * @param {import('express').Request} req
 */
function parseSale(req) {
  const variantId = req.query.variantId || req.query.variant_id || null;
  const addonIds = []
    .concat(req.query.addonIds || req.query.addon_ids || [])
    .flatMap((value) => String(value).split(","))
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0);

  return { variantId: variantId ? Number(variantId) : null, addonIds };
}

/**
 * GET /api/v1/inventory/procurement/recipe-cost/:menuItemId
 */
exports.getMenuItemCost = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const cost = await recipeCostService.getMenuItemCostDB(
    tenantId,
    req.params.menuItemId,
    parseSale(req)
  );
  return res.status(200).json({ success: true, data: cost });
});

/**
 * GET /api/v1/inventory/procurement/recipe-cost — the menu profitability
 * report.
 */
exports.getMenuProfitability = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const report = await recipeCostService.getMenuProfitabilityDB(tenantId, {
    categoryId: req.query.categoryId,
    onlyLossMaking: req.query.onlyLossMaking === "true" || req.query.onlyLossMaking === "1",
    search: req.query.search,
  });
  return res.status(200).json({ success: true, data: report });
});

/**
 * GET /api/v1/inventory/procurement/units
 */
exports.listUnitConversions = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const conversions = await unitService.listUnitConversionsDB(tenantId);
  return res.status(200).json({ success: true, data: conversions });
});

/**
 * POST /api/v1/inventory/procurement/units
 */
exports.createUnitConversion = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const conversion = await unitService.createUnitConversionDB(tenantId, req.body);
  return res.status(201).json({ success: true, data: conversion });
});

/**
 * PUT /api/v1/inventory/procurement/units/:id
 */
exports.updateUnitConversion = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const conversion = await unitService.updateUnitConversionDB(tenantId, req.params.id, req.body);
  return res.status(200).json({ success: true, data: conversion });
});

/**
 * DELETE /api/v1/inventory/procurement/units/:id
 */
exports.deleteUnitConversion = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await unitService.deleteUnitConversionDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, message: "Unit conversion removed" });
});

/**
 * POST /api/v1/inventory/procurement/units/convert
 */
exports.convertQuantity = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const converted = await unitService.convertQuantity(
    tenantId,
    req.body.quantity,
    req.body.from_unit,
    req.body.to_unit,
    req.body.item_id || null
  );
  return res.status(200).json({
    success: true,
    data: {
      quantity: converted,
      from_unit: req.body.from_unit,
      to_unit: req.body.to_unit,
      item_id: req.body.item_id || null,
    },
  });
});

/**
 * POST /api/v1/inventory/procurement/units/parse — parse a recipe quantity.
 */
exports.parseQuantity = handle(async (req, res) => {
  const parsed = unitService.parseRecipeQuantity(req.body.text || req.body.quantity || "");
  return res.status(200).json({ success: true, data: parsed });
});

/**
 * GET /api/v1/inventory/procurement/valuation
 */
exports.getValuation = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const valuation = await valuationService.getInventoryValuationDB(tenantId, {
    method: req.query.method || "weighted_average",
    locationId: req.query.locationId,
  });
  return res.status(200).json({ success: true, data: valuation });
});

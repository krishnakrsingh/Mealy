/**
 * Public API boundary for the pure discount engine.
 *
 * The implementation lives in ./discount/pure (no DB access). This facade
 * defines the supported surface explicitly instead of wildcard re-exporting,
 * so newly added internals in the engine are not silently exposed as API and
 * callers keep a stable import path. Existing callers/tests are unaffected.
 */
const {
  evaluateDiscounts,
  normalizeDiscount,
  normalizeLine,
  isWithinSchedule,
  evaluateConditions,
  computeDiscount,
  allocateUnits,
  allocateOverLines,
  extractInclusiveTax,
  computeLineTax,
  resolveStackingMode,
  DISCOUNT_TYPES,
  SCOPES,
  STACKING_MODES,
  TAX_TREATMENTS,
  CONDITION_TYPES,
  REJECTION_REASONS,
} = require("./discount/pure");

module.exports = {
  evaluateDiscounts,
  normalizeDiscount,
  normalizeLine,
  isWithinSchedule,
  evaluateConditions,
  computeDiscount,
  allocateUnits,
  allocateOverLines,
  extractInclusiveTax,
  computeLineTax,
  resolveStackingMode,
  DISCOUNT_TYPES,
  SCOPES,
  STACKING_MODES,
  TAX_TREATMENTS,
  CONDITION_TYPES,
  REJECTION_REASONS,
};

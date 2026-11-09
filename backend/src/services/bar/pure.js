/**
 * Bar pure helpers/constants - extracted verbatim, no DB access.
 */
const { AppError } = require("../../utils/errors");

let _unit = null;
function unit() {
  if (!_unit) _unit = require("../unit.service");
  return _unit;
}

/* -------------------------------------------------------------------------- */
/* Lifecycle + math (pure)                                                     */
/* -------------------------------------------------------------------------- */

const BAR_COUNT_STATUSES = [
  "draft",
  "counted",
  "pending_approval",
  "approved",
  "posted",
  "cancelled",
];

const BAR_COUNT_TRANSITIONS = {
  draft: ["counted", "pending_approval", "cancelled"],
  counted: ["pending_approval", "approved", "cancelled"],
  pending_approval: ["approved", "cancelled"],
  approved: ["posted", "cancelled"],
  posted: [],
  cancelled: [],
};

/**
 * May a bar count move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionBarCount(from, to) {
  const allowed = BAR_COUNT_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a bar count transition.
 * @param {string} from
 * @param {string} to
 */
function assertBarCountTransition(from, to) {
  if (!BAR_COUNT_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_BAR_COUNT_STATUS", `Unknown bar count status "${to}"`);
  }
  if (!canTransitionBarCount(from, to)) {
    throw AppError.conflict(
      "INVALID_BAR_COUNT_TRANSITION",
      `A bar count cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * May a count be approved-and-posted from its current status? (pure)
 * Approving posts the variances, so it lands directly on `posted`.
 * @param {string} status
 * @returns {boolean}
 */
function canApproveAndPost(status) {
  return ["counted", "pending_approval", "approved"].includes(status);
}

/**
 * The variance of a blind count line (pure): `counted - system`.
 * Negative means short (missing stock), positive means over.
 *
 * @param {number} systemQuantity
 * @param {number} countedQuantity
 * @returns {number}
 */
function computeCountVariance(systemQuantity, countedQuantity) {
  const variance =
    (Math.round((Number(countedQuantity) || 0) * 10000) -
      Math.round((Number(systemQuantity) || 0) * 10000)) /
    10000;
  return Math.round(variance * 10000) / 10000;
}

/**
 * Should a count line be posted as a stock adjustment? (pure)
 *
 * A line inside the tolerance percentage of the system quantity is noise
 * (spillage rounding, glass residue) and is NOT posted.
 *
 * @param {number} variance signed variance
 * @param {number} systemQuantity
 * @param {number} [tolerancePercent] default 0 — post everything
 * @returns {{post:boolean, reason:string}}
 */
function decideCountLineAction(variance, systemQuantity, tolerancePercent = 0) {
  const v = Math.abs(Number(variance) || 0);
  if (v <= 0) return { post: false, reason: "no_variance" };
  const system = Math.abs(Number(systemQuantity) || 0);
  const tolerance =
    (Math.round((Number(tolerancePercent) || 0) * 100) / 100) * (system / 100);
  if (v <= tolerance) return { post: false, reason: "within_tolerance" };
  return { post: true, reason: variance < 0 ? "shortage" : "overage" };
}

/**
 * The stock delta a count line posts: the count REPLACES the system
 * quantity, so the adjustment is `counted - system` (pure).
 *
 * @param {number} systemQuantity
 * @param {number} countedQuantity
 * @returns {number}
 */
function countLineAdjustment(systemQuantity, countedQuantity) {
  return computeCountVariance(systemQuantity, countedQuantity);
}

/**
 * Keg economics (pure): a keg comes in full; on tap-out what is left in the
 * keg is compared with what the till says was sold — the difference is lost
 * (over-pour, free pours, breakage).
 *
 * @param {number} fullQuantity quantity when the keg was tapped in
 * @param {number} remainingQuantity what is physically left
 * @param {number} [registerSold] what the register (sales) says was sold
 * @returns {{sold_quantity:number, lost_quantity:number}}
 */
function computeKegSoldAndLost(fullQuantity, remainingQuantity, registerSold = null) {
  const full = Math.round((Number(fullQuantity) || 0) * 10000) / 10000;
  const remaining = Math.max(Math.round((Number(remainingQuantity) || 0) * 10000) / 10000, 0);
  const dispensed = Math.max(Math.round((full - remaining) * 10000) / 10000, 0);

  if (registerSold === null || registerSold === undefined || registerSold === "") {
    return { sold_quantity: dispensed, lost_quantity: 0 };
  }
  const sold = Math.max(Math.round((Number(registerSold) || 0) * 10000) / 10000, 0);
  const lost = Math.max(Math.round((dispensed - sold) * 10000) / 10000, 0);
  return { sold_quantity: sold, lost_quantity: lost };
}

/**
 * Convert a keg/bottle quantity to the stock unit of the item (pure,
 * built-in table only — falls back to the tenant conversion table in the
 * DB paths).
 *
 * @param {number} quantity
 * @param {string} fromUnit
 * @param {string} toUnit
 * @returns {number|null} null when no conversion is known
 */
function convertBarQuantity(quantity, fromUnit, toUnit) {
  return unit().convertWithBuiltinTable(quantity, fromUnit, toUnit);
}

/**
 * Build the CSV of a liquor register (pure).
 * @param {Array<object>} rows
 * @returns {string}
 */
function buildLiquorRegisterCsv(rows = []) {
  const headers = [
    "created_at",
    "item",
    "movement_type",
    "quantity_in",
    "quantity_out",
    "balance_after",
    "unit_cost",
    "reference_type",
    "reference_id",
    "note",
  ];
  const escape = (value) => {
    const s = value === null || value === undefined ? "" : String(value);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(",")];
  rows.forEach((row) => {
    lines.push(
      [
        row.created_at,
        row.item_title,
        row.movement_type,
        row.quantity_in,
        row.quantity_out,
        row.balance_after,
        row.unit_cost,
        row.reference_type,
        row.reference_id,
        row.note,
      ]
        .map(escape)
        .join(",")
    );
  });
  return lines.join("\n");
}

/**
 * The night-audit summary (pure): which counts to post, the totals.
 *
 * @param {Array<{id:number, count_number:string, status:string, lines?:Array<{variance_quantity:number, unit_cost:number, status:string}>}>} counts
 * @returns {{to_post:Array<number>, summary:object}}
 */
function buildNightAuditPlan(counts = []) {
  const toPost = [];
  let varianceValue = 0;
  let lineCount = 0;
  (counts || []).forEach((count) => {
    if (count.status !== "approved") return;
    toPost.push(Number(count.id));
    (count.lines || []).forEach((line) => {
      if (line.status && line.status !== "approved") return;
      varianceValue += (Number(line.variance_quantity) || 0) * (Number(line.unit_cost) || 0);
      lineCount += 1;
    });
  });
  return {
    to_post: toPost,
    summary: {
      counts_posted: toPost.length,
      variance_lines: lineCount,
      variance_value: Math.round(varianceValue * 100) / 100,
    },
  };
}

module.exports = { BAR_COUNT_STATUSES, BAR_COUNT_TRANSITIONS, canTransitionBarCount, assertBarCountTransition, canApproveAndPost, computeCountVariance, decideCountLineAction, countLineAdjustment, computeKegSoldAndLost, convertBarQuantity, buildLiquorRegisterCsv, buildNightAuditPlan };

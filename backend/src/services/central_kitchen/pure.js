/**
 * Pure central-kitchen helpers (no DB access).
 * Extracted from ../central_kitchen.service.js (facade) so the lifecycle /
 * validation rules stay unit-testable without MySQL. The facade keeps every
 * DB query and calls into these helpers; the facade export surface stays
 * identical.
 */
const { AppError } = require("../../utils/errors");

/* Lifecycle + validation (pure)                                               */
/* -------------------------------------------------------------------------- */

const CK_BATCH_STATUSES = [
  "draft",
  "in_production",
  "ready",
  "dispatched",
  "completed",
  "cancelled",
];

const CK_BATCH_TRANSITIONS = {
  draft: ["in_production", "ready", "cancelled"],
  in_production: ["ready", "cancelled"],
  ready: ["dispatched", "cancelled"],
  dispatched: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

const CK_TRANSFER_STATUSES = ["pending", "dispatched", "received", "cancelled"];

/**
 * May a batch move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionCkBatch(from, to) {
  const allowed = CK_BATCH_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a batch transition.
 * @param {string} from
 * @param {string} to
 */
function assertCkBatchTransition(from, to) {
  if (!CK_BATCH_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_CK_STATUS", `Unknown central kitchen status "${to}"`);
  }
  if (!canTransitionCkBatch(from, to)) {
    throw AppError.conflict(
      "INVALID_CK_TRANSITION",
      `A central kitchen batch cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Validate a central transfer transition (pure).
 * @param {string} from
 * @param {string} to
 */
function assertCkTransferTransition(from, to) {
  const allowed = { pending: ["dispatched", "cancelled"], dispatched: ["received", "cancelled"], received: [], cancelled: [] };
  if (!CK_TRANSFER_STATUSES.includes(to) || !allowed[from]?.includes(to)) {
    throw AppError.conflict(
      "INVALID_CK_TRANSFER_TRANSITION",
      `A central dispatch cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Validate dispatch destinations (pure): every destination needs an outlet,
 * positive quantities per line, and the items must exist on the batch.
 *
 * @param {Array<{outlet_id:number, items?:Array<{inventory_item_id:number, quantity:number}>}>} destinations
 * @param {Array<{inventory_item_id:number, quantity:number}>} batchItems
 */
function assertDispatchDestinations(destinations, batchItems = []) {
  if (!Array.isArray(destinations) || destinations.length === 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "A dispatch needs at least one destination");
  }
  const batchQty = new Map(
    (batchItems || []).map((item) => [Number(item.inventory_item_id), Number(item.quantity) || 0])
  );
  const requested = new Map();

  destinations.forEach((destination) => {
    const outletId = Number(destination.outlet_id);
    if (!Number.isInteger(outletId) || outletId <= 0) {
      throw AppError.badRequest("VALIDATION_ERROR", "Every destination needs an outlet_id");
    }
    (Array.isArray(destination.items) ? destination.items : []).forEach((line) => {
      const itemId = Number(line.inventory_item_id);
      const qty = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
      if (!Number.isInteger(itemId) || itemId <= 0 || qty <= 0) {
        throw AppError.badRequest(
          "VALIDATION_ERROR",
          "Every dispatch line needs a valid item and a positive quantity"
        );
      }
      if (!batchQty.has(itemId)) {
        throw AppError.badRequest(
          "VALIDATION_ERROR",
          `Item #${itemId} is not part of the central kitchen batch`
        );
      }
      requested.set(itemId, (requested.get(itemId) || 0) + qty);
    });
  });

  requested.forEach((qty, itemId) => {
    if (qty > batchQty.get(itemId)) {
      throw AppError.conflict(
        "CK_DISPATCH_EXCEEDS_BATCH",
        `Dispatching more of item #${itemId} than the batch produced`
      );
    }
  });
}

/**
 * Match a scanned line against the dispatched lines (pure).
 *
 * The scanned quantity must not exceed what was dispatched; unknown barcodes
 * are rejected.
 *
 * @param {Array<{inventory_item_id:number, barcode:string|null, quantity:number, received_quantity:number}>} dispatched
 * @param {Array<{barcode?:string|null, inventory_item_id?:number, quantity:number}>} scanned
 * @returns {{lines:Array<{inventory_item_id:number, barcode:string|null, quantity:number}>, over_receipt:Array<number>, unknown:Array<string>}}
 */
function matchReceiveScan(dispatched = [], scanned = []) {
  const byBarcode = new Map();
  const byItem = new Map();
  (dispatched || []).forEach((line) => {
    if (line.barcode) byBarcode.set(String(line.barcode).trim().toUpperCase(), line);
    byItem.set(Number(line.inventory_item_id), line);
  });

  const lines = [];
  const overReceipt = [];
  const unknown = [];

  (scanned || []).forEach((scan) => {
    const qty = Math.round((Number(scan.quantity) || 0) * 10000) / 10000;
    if (qty <= 0) return;

    let line = null;
    if (scan.barcode) {
      line = byBarcode.get(String(scan.barcode).trim().toUpperCase());
      if (!line) {
        unknown.push(scan.barcode);
        return;
      }
    } else if (scan.inventory_item_id) {
      line = byItem.get(Number(scan.inventory_item_id));
      if (!line) {
        unknown.push(String(scan.inventory_item_id));
        return;
      }
    } else {
      unknown.push(String(scan.barcode ?? scan.inventory_item_id));
      return;
    }

    const alreadyReceived = Math.round((Number(line.received_quantity) || 0) * 10000) / 10000;
    const dispatchedQty = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
    const remaining = Math.round((dispatchedQty - alreadyReceived) * 10000) / 10000;
    if (qty > remaining + 1e-9) {
      overReceipt.push(Number(line.inventory_item_id));
      return;
    }
    lines.push({
      inventory_item_id: Number(line.inventory_item_id),
      barcode: line.barcode || null,
      quantity: Math.min(qty, remaining),
    });
  });

  if (overReceipt.length) {
    throw AppError.conflict(
      "CK_OVER_RECEIPT",
      `More received than dispatched for item(s) ${[...new Set(overReceipt)].join(", ")}`
    );
  }
  if (unknown.length) {
    throw AppError.badRequest(
      "CK_UNKNOWN_BARCODE",
      `Scanned barcode(s) not on this dispatch: ${[...new Set(unknown)].join(", ")}`
    );
  }

  return { lines, over_receipt: overReceipt, unknown };
}

/* -------------------------------------------------------------------------- */

module.exports = {
  CK_BATCH_STATUSES,
  CK_BATCH_TRANSITIONS,
  CK_TRANSFER_STATUSES,
  canTransitionCkBatch,
  assertCkBatchTransition,
  assertCkTransferTransition,
  assertDispatchDestinations,
  matchReceiveScan,
};

/**
 * Bar operations: blind counts, kegs and the liquor register.
 *
 *   - a bar count is a blind count: the counter only enters what they see;
 *     the variance against the system quantity is computed on approval and
 *     posted as an audited stock adjustment;
 *   - a keg change taps a keg in (stock IN in litres) or out (sold vs lost);
 *   - the liquor register is a per-outlet movement register of every liquor
 *     transaction, exportable as CSV.
 *
 * Unit-aware: kegs are tapped in litres, bottles are counted in ml/cl —
 * the built-in unit table of `unit.service.js` is reused (pure) with the
 * tenant conversion table as the fallback.
 *
 * The pool is loaded lazily so the module stays importable without a
 * database; every decision helper is pure and unit tested.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

let _inventory = null;
function inventory() {
  if (!_inventory) _inventory = require("./inventory.service");
  return _inventory;
}

let _unit = null;
function unit() {
  if (!_unit) _unit = require("./unit.service");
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

/* -------------------------------------------------------------------------- */
/* Bar counts                                                                  */
/* -------------------------------------------------------------------------- */

/** Next bar count number inside a transaction. */
async function nextBarCountNumber(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total FROM bar_counts WHERE tenant_id = ?`,
    [tenantId]
  );
  return `BC-${new Date().getFullYear()}-${String((Number(rows[0]?.total) || 0) + 1).padStart(5, "0")}`;
}

/**
 * Create a bar count (draft) with the system quantities snapshotted.
 *
 * @param {number} tenantId
 * @param {object} payload { outlet_id, location_id, business_date, item_ids:[], created_by }
 */
exports.createBarCountDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();

  const itemIds = (Array.isArray(payload.item_ids) ? payload.item_ids : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!itemIds.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "item_ids is required");
  }

  const countId = await withTransaction(async (conn) => {
    const [items] = await conn.query(
      `SELECT id, quantity, cost_price FROM inventory_items
        WHERE tenant_id = ? AND id IN (${itemIds.map(() => "?").join(", ")})`,
      [tenantId, ...itemIds]
    );
    if (!items.length) {
      throw AppError.badRequest("VALIDATION_ERROR", "No known inventory items were supplied");
    }

    const countNumber = await nextBarCountNumber(conn, tenantId);
    const [result] = await conn.query(
      `INSERT INTO bar_counts
        (tenant_id, outlet_id, location_id, count_number, status, business_date, counted_by)
       VALUES (?, ?, ?, ?, 'draft', COALESCE(?, CURDATE()), ?)`,
      [tenantId, payload.outlet_id || null, payload.location_id || null, countNumber, payload.business_date || null, payload.created_by || null]
    );

    for (const item of items) {
      await conn.query(
        `INSERT INTO bar_count_lines
          (tenant_id, bar_count_id, inventory_item_id, system_quantity, unit_cost, status)
         VALUES (?, ?, ?, ?, ?, 'pending')`,
        [tenantId, result.insertId, item.id, Math.round((Number(item.quantity) || 0) * 10000) / 10000, Math.round((Number(item.cost_price) || 0) * 10000) / 10000]
      );
    }
    return result.insertId;
  });

  return exports.getBarCountDB(tenantId, countId);
};

/**
 * One bar count with its lines.
 * @param {number} tenantId
 * @param {number} countId
 */
exports.getBarCountDB = async (tenantId, countId) => {
  const { queryOne, query } = db();
  const count = await queryOne(
    `SELECT b.*, l.name AS location_name
       FROM bar_counts b
       LEFT JOIN locations l ON l.id = b.location_id AND l.tenant_id = b.tenant_id
      WHERE b.id = ? AND b.tenant_id = ?`,
    [countId, tenantId]
  );
  if (!count) throw AppError.notFound("BAR_COUNT_NOT_FOUND", "Bar count not found");
  count.lines = await query(
    `SELECT bcl.*, i.title AS item_title, i.unit AS item_unit
       FROM bar_count_lines bcl
       JOIN inventory_items i ON i.id = bcl.inventory_item_id AND i.tenant_id = bcl.tenant_id
      WHERE bcl.bar_count_id = ? AND bcl.tenant_id = ?
      ORDER BY bcl.id ASC`,
    [countId, tenantId]
  );
  return count;
};

/**
 * List bar counts.
 * @param {number} tenantId
 * @param {object} [filters] { status, outlet_id, from, to }
 */
exports.listBarCountsDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["b.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status && filters.status !== "all") {
    where.push("b.status = ?");
    params.push(filters.status);
  }
  if (filters.outlet_id) {
    where.push("b.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  if (filters.from) {
    where.push("b.business_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("b.business_date <= ?");
    params.push(filters.to);
  }
  return query(
    `SELECT b.*, l.name AS location_name,
            (SELECT COUNT(*) FROM bar_count_lines x WHERE x.bar_count_id = b.id AND x.tenant_id = b.tenant_id) AS line_count
       FROM bar_counts b
       LEFT JOIN locations l ON l.id = b.location_id AND l.tenant_id = b.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY b.id DESC
      LIMIT 200`,
    params
  );
};

/**
 * Submit the blind counts (record what the counter actually saw).
 *
 * @param {number} tenantId
 * @param {number} countId
 * @param {object} payload { lines:[{inventory_item_id, counted_quantity, notes?}], counted_by }
 */
exports.submitBarCountDB = async (tenantId, countId, payload = {}) => {
  const { withTransaction, queryOne } = db();

  await withTransaction(async (conn) => {
    const [counts] = await conn.query(
      `SELECT * FROM bar_counts WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [countId, tenantId]
    );
    const count = counts[0];
    if (!count) throw AppError.notFound("BAR_COUNT_NOT_FOUND", "Bar count not found");
    assertBarCountTransition(count.status, "counted");

    for (const line of Array.isArray(payload.lines) ? payload.lines : []) {
      const itemId = Number(line.inventory_item_id);
      const counted = Math.round((Number(line.counted_quantity) || 0) * 10000) / 10000;
      if (!Number.isInteger(itemId) || itemId <= 0 || counted < 0) continue;
      await conn.query(
        `UPDATE bar_count_lines
            SET counted_quantity = ?, notes = ?, status = 'counted'
          WHERE bar_count_id = ? AND inventory_item_id = ? AND tenant_id = ?`,
        [counted, line.notes || null, countId, itemId, tenantId]
      );
    }

    await conn.query(
      `UPDATE bar_counts SET status = 'counted', counted_by = ?, counted_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [payload.counted_by || null, countId, tenantId]
    );
  });

  return queryOne(`SELECT * FROM bar_counts WHERE id = ? AND tenant_id = ?`, [countId, tenantId]);
};

/**
 * Approve a bar count: computes the variance per line (variance inside the
 * tolerance stays unposted) and POSTS the stock adjustments (audited) in the
 * same transaction.
 *
 * @param {number} tenantId
 * @param {number} countId
 * @param {object} payload { approved_by, tolerance_percent }
 */
exports.approveBarCountDB = async (tenantId, countId, payload = {}) => {
  const { withTransaction, queryOne } = db();

  const tolerancePercent = Math.max(Number(payload.tolerance_percent) || 0, 0);
  let postedLines = 0;
  let varianceValue = 0;

  await withTransaction(async (conn) => {
    const [counts] = await conn.query(
      `SELECT * FROM bar_counts WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [countId, tenantId]
    );
    const count = counts[0];
    if (!count) throw AppError.notFound("BAR_COUNT_NOT_FOUND", "Bar count not found");
    if (!canApproveAndPost(count.status)) {
      throw AppError.conflict(
        "INVALID_BAR_COUNT_TRANSITION",
        `A bar count in "${count.status}" cannot be approved and posted`
      );
    }

    const [lines] = await conn.query(
      `SELECT bcl.*, i.title AS item_title
         FROM bar_count_lines bcl
         JOIN inventory_items i ON i.id = bcl.inventory_item_id AND i.tenant_id = bcl.tenant_id
        WHERE bcl.bar_count_id = ? AND bcl.tenant_id = ? FOR UPDATE`,
      [countId, tenantId]
    );

    for (const line of lines) {
      if (line.counted_quantity === null || line.counted_quantity === undefined) {
        await conn.query(
          `UPDATE bar_count_lines SET status = 'rejected' WHERE id = ? AND tenant_id = ?`,
          [line.id, tenantId]
        );
        continue;
      }

      const variance = computeCountVariance(line.system_quantity, line.counted_quantity);
      const decision = decideCountLineAction(variance, line.system_quantity, tolerancePercent);
      const varianceValueLine = Math.round(variance * (Number(line.unit_cost) || 0) * 100) / 100;

      if (!decision.post) {
        await conn.query(
          `UPDATE bar_count_lines
              SET variance_quantity = ?, variance_value = ?, status = 'approved', notes = ?
            WHERE id = ? AND tenant_id = ?`,
          [
            variance,
            varianceValueLine,
            line.notes || decision.reason,
            line.id,
            tenantId,
          ]
        );
        continue;
      }

      const delta = countLineAdjustment(line.system_quantity, line.counted_quantity);
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId: line.inventory_item_id,
        delta,
        type: delta < 0 ? "WASTAGE" : "IN",
        log: {
          note: `Bar count ${count.count_number} (${decision.reason})`,
          referenceType: "bar_count",
          referenceId: String(countId),
          unitCost: line.unit_cost,
          locationId: count.location_id,
          createdBy: payload.approved_by || null,
        },
      });

      await conn.query(
        `UPDATE bar_count_lines
            SET variance_quantity = ?, variance_value = ?, status = 'posted', notes = ?
          WHERE id = ? AND tenant_id = ?`,
        [variance, varianceValueLine, line.notes || decision.reason, line.id, tenantId]
      );

      /* the liquor register records every audited movement */
      await recordLiquorMovement(conn, tenantId, {
        outlet_id: count.outlet_id,
        location_id: count.location_id,
        inventory_item_id: line.inventory_item_id,
        movement_type: "bar_count",
        quantity_in: delta > 0 ? variance : 0,
        quantity_out: delta < 0 ? -variance : 0,
        unit_cost: line.unit_cost,
        reference_type: "bar_count",
        reference_id: String(countId),
        note: `${decision.reason} on ${count.count_number}`,
        created_by: payload.approved_by || null,
      });

      postedLines += 1;
      varianceValue += varianceValueLine;
    }

    await conn.query(
      `UPDATE bar_counts
          SET status = 'posted', approved_by = ?, approved_at = NOW(), posted_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [payload.approved_by || null, countId, tenantId]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "bar_count",
      entity_id: countId,
      summary: `Posted bar count #${countId} (${postedLines} adjustments, variance ${varianceValue})`,
    },
    { tenant_id: tenantId, username: payload.approved_by || null }
  ).catch(() => {});

  try {
    events().emit("bar.count_posted", {
      tenant_id: tenantId,
      count_id: countId,
      posted_lines: postedLines,
      variance_value: varianceValue,
    });
  } catch (e) {
    /* ignore */
  }

  return exports.getBarCountDB(tenantId, countId);
};

/* -------------------------------------------------------------------------- */
/* Kegs                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Record a keg change.
 *
 * tap_in  — a full keg is connected: stock IN of `full_quantity` (converted
 *           to the item's stock unit).
 * tap_out — the empty keg is disconnected: the dispensed quantity leaves
 *           stock, the lost quantity (dispensed - registered sold) is
 *           posted as wastage.
 *
 * @param {number} tenantId
 * @param {object} payload { outlet_id, location_id, inventory_item_id, keg_code, change_type, full_quantity, remaining_quantity, register_sold, unit, reason, created_by }
 */
exports.recordKegChangeDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();

  const itemId = Number(payload.inventory_item_id);
  const changeType = String(payload.change_type || "");
  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id is required");
  }
  if (!["tap_in", "tap_out", "return"].includes(changeType)) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      'change_type must be "tap_in", "tap_out" or "return"'
    );
  }

  return withTransaction(async (conn) => {
    const [items] = await conn.query(
      `SELECT id, title, unit, cost_price, quantity FROM inventory_items
        WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [itemId, tenantId]
    );
    const item = items[0];
    if (!item) throw AppError.notFound("INVENTORY_ITEM_NOT_FOUND", "Inventory item not found");

    const stockUnit = item.unit || "l";
    const fromUnit = payload.unit || "l";
    const fullQty = Number(payload.full_quantity) || 0;
    const remainingQty = Number(payload.remaining_quantity) || 0;

    /* convert to the stock unit (built-in table first, then the tenant table) */
    const toStock = async (qty) => {
      const builtin = convertBarQuantity(qty, fromUnit, stockUnit);
      if (builtin !== null) return builtin;
      return unit().convertQuantity(tenantId, qty, fromUnit, stockUnit, itemId);
    };

    let stockDelta = 0;
    let soldQuantity = 0;
    let lostQuantity = 0;

    if (changeType === "tap_in") {
      if (fullQty <= 0) {
        throw AppError.badRequest("VALIDATION_ERROR", "full_quantity must be greater than zero");
      }
      stockDelta = await toStock(fullQty);
    } else {
      /* tap_out / return */
      const kegEconomics = computeKegSoldAndLost(fullQty, remainingQty, payload.register_sold);
      soldQuantity = kegEconomics.sold_quantity;
      lostQuantity = kegEconomics.lost_quantity;
      stockDelta = -Math.max(soldQuantity + lostQuantity, 0);
      /* the sold quantity already left stock through the sales flow — only
         the loss is a stock adjustment. */
      stockDelta = -lostQuantity;
    }

    if (stockDelta !== 0) {
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId,
        delta: stockDelta,
        type: stockDelta > 0 ? "IN" : lostQuantity > 0 ? "WASTAGE" : "OUT",
        log: {
          note: `Keg ${changeType}${payload.keg_code ? ` (${payload.keg_code})` : ""}`,
          referenceType: "keg_change",
          referenceId: payload.keg_code || null,
          unitCost: Number(item.cost_price) || 0,
          locationId: payload.location_id || null,
          createdBy: payload.created_by || null,
        },
      });
    }

    const [result] = await conn.query(
      `INSERT INTO keg_changes
        (tenant_id, outlet_id, location_id, inventory_item_id, keg_code, change_type,
         full_quantity, remaining_quantity, sold_quantity, lost_quantity, unit,
         stock_adjusted, reason, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        payload.outlet_id || null,
        payload.location_id || null,
        itemId,
        payload.keg_code || null,
        changeType,
        Math.round(fullQty * 10000) / 10000,
        Math.round(remainingQty * 10000) / 10000,
        Math.round(soldQuantity * 10000) / 10000,
        Math.round(lostQuantity * 10000) / 10000,
        fromUnit,
        stockDelta !== 0 ? 1 : 0,
        payload.reason || null,
        payload.created_by || null,
      ]
    );

    /* the liquor register records every keg movement */
    if (stockDelta !== 0) {
      await recordLiquorMovement(conn, tenantId, {
        outlet_id: payload.outlet_id || null,
        location_id: payload.location_id || null,
        inventory_item_id: itemId,
        movement_type: "keg_change",
        quantity_in: stockDelta > 0 ? stockDelta : 0,
        quantity_out: stockDelta < 0 ? -stockDelta : 0,
        unit_cost: Number(item.cost_price) || 0,
        reference_type: "keg_change",
        reference_id: String(result.insertId),
        note: `Keg ${changeType}${payload.keg_code ? ` (${payload.keg_code})` : ""}`,
        created_by: payload.created_by || null,
      });
    }

    return {
      id: result.insertId,
      inventory_item_id: itemId,
      change_type: changeType,
      sold_quantity: soldQuantity,
      lost_quantity: lostQuantity,
      stock_delta: stockDelta,
      stock_unit: stockUnit,
    };
  });
};

/**
 * The keg board: current on-tap levels per item.
 * @param {number} tenantId
 * @param {object} [filters] { outlet_id }
 */
exports.getKegBoardDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["kc.tenant_id = ?"];
  const params = [tenantId];
  if (filters.outlet_id) {
    where.push("kc.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }

  const rows = await query(
    `SELECT kc.inventory_item_id, i.title AS item_title, i.unit AS stock_unit, i.quantity AS stock_quantity,
            SUM(CASE WHEN kc.change_type = 'tap_in' THEN kc.full_quantity ELSE 0 END) AS tapped_in,
            SUM(CASE WHEN kc.change_type <> 'tap_in' THEN kc.remaining_quantity ELSE 0 END) AS returned_remaining,
            SUM(kc.sold_quantity) AS sold_quantity,
            SUM(kc.lost_quantity) AS lost_quantity,
            MAX(kc.created_at) AS last_change_at,
            COUNT(*) AS change_count
       FROM keg_changes kc
       JOIN inventory_items i ON i.id = kc.inventory_item_id AND i.tenant_id = kc.tenant_id
      WHERE ${where.join(" AND ")}
      GROUP BY kc.inventory_item_id, i.title, i.unit, i.quantity
      ORDER BY i.title ASC`,
    params
  );

  return rows.map((row) => {
    const tappedIn = Number(row.tapped_in) || 0;
    const returned = Number(row.returned_remaining) || 0;
    const sold = Number(row.sold_quantity) || 0;
    const lost = Number(row.lost_quantity) || 0;
    const onTap = Math.max(tappedIn - sold - lost - returned, 0);
    return {
      ...row,
      on_tap_quantity: Math.round(onTap * 10000) / 10000,
      loss_percent:
        tappedIn > 0 ? Math.round((lost / tappedIn) * 10000) / 100 : 0,
    };
  });
};

/**
 * List keg changes.
 * @param {number} tenantId
 * @param {object} [filters] { outlet_id, inventory_item_id }
 */
exports.listKegChangesDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["kc.tenant_id = ?"];
  const params = [tenantId];
  if (filters.outlet_id) {
    where.push("kc.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  if (filters.inventory_item_id) {
    where.push("kc.inventory_item_id = ?");
    params.push(Number(filters.inventory_item_id));
  }
  return query(
    `SELECT kc.*, i.title AS item_title
       FROM keg_changes kc
       JOIN inventory_items i ON i.id = kc.inventory_item_id AND i.tenant_id = kc.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY kc.id DESC
      LIMIT 200`,
    params
  );
};

/* -------------------------------------------------------------------------- */
/* Liquor register                                                             */
/* -------------------------------------------------------------------------- */

/** Append one register row inside the caller's transaction. */
async function recordLiquorMovement(conn, tenantId, entry) {
  const [items] = await conn.query(
    `SELECT quantity FROM inventory_items WHERE id = ? AND tenant_id = ?`,
    [Number(entry.inventory_item_id), tenantId]
  );
  const balance = Math.round((Number(items[0]?.quantity) || 0) * 10000) / 10000;

  const [result] = await conn.query(
    `INSERT INTO liquor_register
      (tenant_id, outlet_id, location_id, inventory_item_id, movement_type,
       quantity_in, quantity_out, balance_after, unit_cost, reference_type, reference_id, note, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      entry.outlet_id || null,
      entry.location_id || null,
      Number(entry.inventory_item_id),
      entry.movement_type || "adjustment",
      Math.round((Number(entry.quantity_in) || 0) * 10000) / 10000,
      Math.round((Number(entry.quantity_out) || 0) * 10000) / 10000,
      balance,
      Math.round((Number(entry.unit_cost) || 0) * 10000) / 10000,
      entry.reference_type || null,
      entry.reference_id === undefined || entry.reference_id === null ? null : String(entry.reference_id),
      entry.note || null,
      entry.created_by || null,
    ]
  );
  return result.insertId;
}

/**
 * Record an ad-hoc liquor movement (goes through the register).
 * @param {number} tenantId
 * @param {object} payload
 */
exports.recordLiquorMovementDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();
  const itemId = Number(payload.inventory_item_id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id is required");
  }
  const id = await withTransaction(async (conn) => recordLiquorMovement(conn, tenantId, payload));
  return { id };
};

/**
 * The liquor register of a tenant (per-outlet movement register).
 *
 * @param {number} tenantId
 * @param {object} [filters] { outlet_id, location_id, inventory_item_id, movement_type, from, to, format }
 * @returns {Promise<object>} { data, summary, csv? }
 */
exports.listLiquorRegisterDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["lr.tenant_id = ?"];
  const params = [tenantId];
  if (filters.outlet_id) {
    where.push("lr.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  if (filters.location_id) {
    where.push("lr.location_id = ?");
    params.push(Number(filters.location_id));
  }
  if (filters.inventory_item_id) {
    where.push("lr.inventory_item_id = ?");
    params.push(Number(filters.inventory_item_id));
  }
  if (filters.movement_type && filters.movement_type !== "all") {
    where.push("lr.movement_type = ?");
    params.push(filters.movement_type);
  }
  if (filters.from) {
    where.push("lr.created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("lr.created_at <= ?");
    params.push(filters.to);
  }

  const rows = await query(
    `SELECT lr.*, i.title AS item_title, o.name AS outlet_name
       FROM liquor_register lr
       JOIN inventory_items i ON i.id = lr.inventory_item_id AND i.tenant_id = lr.tenant_id
       LEFT JOIN outlets o ON o.id = lr.outlet_id
      WHERE ${where.join(" AND ")}
      ORDER BY lr.created_at DESC, lr.id DESC
      LIMIT 1000`,
    params
  );

  const summary = {
    movement_count: rows.length,
    total_in: Math.round(rows.reduce((sum, row) => sum + (Number(row.quantity_in) || 0), 0) * 10000) / 10000,
    total_out: Math.round(rows.reduce((sum, row) => sum + (Number(row.quantity_out) || 0), 0) * 10000) / 10000,
  };

  const result = { data: rows, summary };
  if (filters.format === "csv") {
    result.csv = buildLiquorRegisterCsv(rows);
  }
  return result;
};

/* -------------------------------------------------------------------------- */
/* Night audit                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The night audit: post every approved bar count of the business date and
 * open the next draft count for the same location.
 *
 * @param {number} tenantId
 * @param {object} payload { outlet_id, location_id, business_date, item_ids, approved_by }
 * @returns {{posted:number[], next_count_id:number|null, summary:object}}
 */
exports.runNightAuditDB = async (tenantId, payload = {}) => {
  const { query } = db();

  const where = ["tenant_id = ?", "status = 'approved'"];
  const params = [tenantId];
  if (payload.outlet_id) {
    where.push("outlet_id = ?");
    params.push(Number(payload.outlet_id));
  }
  if (payload.location_id) {
    where.push("location_id = ?");
    params.push(Number(payload.location_id));
  }

  const approvedCounts = await query(
    `SELECT * FROM bar_counts WHERE ${where.join(" AND ")}`,
    params
  );

  const plan = buildNightAuditPlan(
    approvedCounts.map((count) => ({ id: count.id, count_number: count.count_number, status: count.status }))
  );

  const posted = [];
  for (const countId of plan.to_post) {
    /* eslint-disable-next-line no-await-in-loop */
    await exports.approveBarCountDB(tenantId, countId, {
      approved_by: payload.approved_by || null,
      tolerance_percent: 0,
    });
    posted.push(countId);
  }

  /* open the next draft count when an item list was supplied */
  let nextCountId = null;
  if (Array.isArray(payload.item_ids) && payload.item_ids.length) {
    const count = await exports.createBarCountDB(tenantId, {
      outlet_id: payload.outlet_id || null,
      location_id: payload.location_id || null,
      business_date: payload.next_business_date || null,
      item_ids: payload.item_ids,
      created_by: payload.approved_by || null,
    });
    nextCountId = count.id;
  }

  return {
    posted,
    next_count_id: nextCountId,
    summary: plan.summary,
  };
};

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers)                                                      */
/* -------------------------------------------------------------------------- */

exports.BAR_COUNT_STATUSES = BAR_COUNT_STATUSES;
exports.BAR_COUNT_TRANSITIONS = BAR_COUNT_TRANSITIONS;
exports.canTransitionBarCount = canTransitionBarCount;
exports.assertBarCountTransition = assertBarCountTransition;
exports.canApproveAndPost = canApproveAndPost;
exports.computeCountVariance = computeCountVariance;
exports.decideCountLineAction = decideCountLineAction;
exports.countLineAdjustment = countLineAdjustment;
exports.computeKegSoldAndLost = computeKegSoldAndLost;
exports.convertBarQuantity = convertBarQuantity;
exports.buildLiquorRegisterCsv = buildLiquorRegisterCsv;
exports.buildNightAuditPlan = buildNightAuditPlan;

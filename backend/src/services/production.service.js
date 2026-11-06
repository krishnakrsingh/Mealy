/**
 * Production batches (prep: inputs -> outputs -> yield) and repacks (move).
 *
 *   produce — consume ingredient stock, add finished-goods stock, record the
 *             yield and the wastage, roll the ingredient cost into the cost
 *             of the finished item.
 *   move    — transfer existing stock between items (e.g. 5 kg bulk rice
 *             repacked into 20 x 250 g packs).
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

/* -------------------------------------------------------------------------- */
/* Lifecycle + math (pure)                                                     */
/* -------------------------------------------------------------------------- */

const PRODUCTION_TYPES = ["produce", "move"];

/** Round a DECIMAL-precision value to `places` decimals (money-safe). */
function roundMoney(value, places = 2) {
  const factor = 10 ** places;
  return Math.round((Number(value) || 0) * factor) / factor;
}

const PRODUCTION_STATUSES = ["draft", "in_progress", "completed", "cancelled"];

const PRODUCTION_TRANSITIONS = {
  draft: ["in_progress", "completed", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

/**
 * May a batch move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionProductionStatus(from, to) {
  const allowed = PRODUCTION_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a batch transition.
 * @param {string} from
 * @param {string} to
 */
function assertProductionTransition(from, to) {
  if (!PRODUCTION_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_PRODUCTION_STATUS", `Unknown production status "${to}"`);
  }
  if (!canTransitionProductionStatus(from, to)) {
    throw AppError.conflict(
      "INVALID_PRODUCTION_TRANSITION",
      `A production batch cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Yield percent of a run (pure).
 *   yield% = produced / expected * 100, capped to 4 decimals.
 * A batch that over-produces reports > 100%.
 *
 * @param {number} expectedQuantity
 * @param {number} producedQuantity
 * @returns {number}
 */
function computeYieldPercent(expectedQuantity, producedQuantity) {
  const expected = Number(expectedQuantity) || 0;
  const produced = Number(producedQuantity) || 0;
  if (expected <= 0) return 0;
  return Math.round((produced / expected) * 100 * 100) / 100;
}

/**
 * Wastage of a run (pure): the positive shortfall between what was expected
 * and what was produced. Over-production is NOT wastage (yield > 100%).
 *
 * @param {number} expectedQuantity
 * @param {number} producedQuantity
 * @returns {number}
 */
function computeWastageQuantity(expectedQuantity, producedQuantity) {
  const waste = (Number(expectedQuantity) || 0) - (Number(producedQuantity) || 0);
  return waste > 0 ? Math.round(waste * 10000) / 10000 : 0;
}

/**
 * Cost roll-up (pure): the total cost of the input lines and the unit cost
 * of the output = totalInputCost / producedQuantity (0 when nothing was
 * produced).
 *
 * @param {Array<{quantity:number, unit_cost:number}>} inputLines
 * @param {number} producedQuantity
 * @returns {{total_cost:number, unit_cost:number}}
 */
function computeBatchCost(inputLines = [], producedQuantity) {
  const total = (inputLines || []).reduce(
    (sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unit_cost) || 0),
    0
  );
  const totalCost = roundMoney(total);
  const produced = Number(producedQuantity) || 0;
  const unitCost = produced > 0 ? roundMoney(totalCost / produced, 4) : 0;
  return { total_cost: totalCost, unit_cost: unitCost };
}

/**
 * Yield variance report rows (pure).
 *
 * @param {Array<{batch_number:string, expected_quantity:number, produced_quantity:number, wastage_quantity:number, ingredient_cost:number, unit_cost:number}>} batches
 * @returns {{rows:Array, summary:object}}
 */
function computeYieldVariance(batches = []) {
  const rows = (batches || []).map((batch) => {
    const expected = Number(batch.expected_quantity) || 0;
    const produced = Number(batch.produced_quantity) || 0;
    const yieldPercent = computeYieldPercent(expected, produced);
    const wastage = Number(batch.wastage_quantity) || computeWastageQuantity(expected, produced);
    const wastageCost = Math.round(
      wastage * (Number(batch.unit_cost) || 0) * 100
    ) / 100;
    return {
      batch_number: batch.batch_number,
      expected_quantity: expected,
      produced_quantity: produced,
      wastage_quantity: wastage,
      yield_percent: yieldPercent,
      ingredient_cost: Number(batch.ingredient_cost) || 0,
      wastage_cost: wastageCost,
    };
  });

  const totalExpected = rows.reduce((sum, row) => sum + row.expected_quantity, 0);
  const totalProduced = rows.reduce((sum, row) => sum + row.produced_quantity, 0);
  const totalWastage = rows.reduce((sum, row) => sum + row.wastage_quantity, 0);
  const totalCost = rows.reduce((sum, row) => sum + row.ingredient_cost, 0);
  const totalWastageCost = rows.reduce((sum, row) => sum + row.wastage_cost, 0);

  return {
    rows,
    summary: {
      batch_count: rows.length,
      total_expected_quantity: Math.round(totalExpected * 10000) / 10000,
      total_produced_quantity: Math.round(totalProduced * 10000) / 10000,
      total_wastage_quantity: Math.round(totalWastage * 10000) / 10000,
      overall_yield_percent: computeYieldPercent(totalExpected, totalProduced),
      total_ingredient_cost: Math.round(totalCost * 100) / 100,
      total_wastage_cost: Math.round(totalWastageCost * 100) / 100,
    },
  };
}

/**
 * Validate the lines of a batch (pure): every line needs a positive item id
 * and quantity; a `produce` batch needs at least one input and one output.
 *
 * @param {Array<{inventory_item_id:number, role:string, quantity:number}>} lines
 * @param {string} type "produce" | "move"
 */
function assertBatchLines(lines, type) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "A production batch needs at least one line");
  }
  const inputs = lines.filter((line) => line.role === "input");
  const outputs = lines.filter((line) => line.role === "output");
  if (!inputs.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "A production batch needs at least one input");
  }
  if (type === "produce" && !outputs.length) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "A produce batch needs at least one output item"
    );
  }
  lines.forEach((line) => {
    const itemId = Number(line.inventory_item_id);
    const quantity = Number(line.quantity) || 0;
    if (!Number.isInteger(itemId) || itemId <= 0) {
      throw AppError.badRequest("VALIDATION_ERROR", "Every line needs a valid inventory_item_id");
    }
    if (quantity <= 0) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        "Every line needs a quantity greater than zero"
      );
    }
    if (!["input", "output"].includes(line.role)) {
      throw AppError.badRequest("VALIDATION_ERROR", 'role must be "input" or "output"');
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Database                                                                    */
/* -------------------------------------------------------------------------- */

/** Next production batch number (`PB-{year}-{seq}`) inside a transaction. */
async function nextBatchNumber(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total FROM production_batches WHERE tenant_id = ?`,
    [tenantId]
  );
  const seq = (Number(rows[0]?.total) || 0) + 1;
  return `PB-${new Date().getFullYear()}-${String(seq).padStart(5, "0")}`;
}

/**
 * Create a production batch (always `draft`).
 *
 * @param {number} tenantId
 * @param {object} payload { type, location_id, outlet_id, notes, items:[{inventory_item_id, role, quantity, unit_cost?}] }
 * @param {string} [username]
 */
exports.createProductionBatchDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = db();

  const type = PRODUCTION_TYPES.includes(payload.type) ? payload.type : "produce";
  const lines = Array.isArray(payload.items) ? payload.items : [];
  assertBatchLines(lines, type);

  const batchId = await withTransaction(async (conn) => {
    const batchNumber = await nextBatchNumber(conn, tenantId);
    const [inserted] = await conn.query(
      `INSERT INTO production_batches
        (tenant_id, type, location_id, outlet_id, batch_number, status, notes, created_by)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, ?)`,
      [tenantId, type, payload.location_id || null, payload.outlet_id || null, batchNumber, payload.notes || null, username]
    );

    for (const line of lines) {
      const quantity = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
      const unitCost = Math.round((Number(line.unit_cost) || 0) * 10000) / 10000;
      await conn.query(
        `INSERT INTO production_batch_items
          (tenant_id, production_batch_id, inventory_item_id, role, quantity, unit_cost, line_cost)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [tenantId, inserted.insertId, Number(line.inventory_item_id), line.role, quantity, unitCost, Math.round(quantity * unitCost * 100) / 100]
      );
    }

    return inserted.insertId;
  });

  return exports.getProductionBatchDB(tenantId, batchId);
};

/**
 * A single production batch with its lines.
 * @param {number} tenantId
 * @param {number} batchId
 */
exports.getProductionBatchDB = async (tenantId, batchId) => {
  const { queryOne, query } = db();
  const batch = await queryOne(
    `SELECT b.*, i.title AS output_item_title, l.name AS location_name
       FROM production_batches b
       LEFT JOIN inventory_items i ON i.id = b.output_item_id AND i.tenant_id = b.tenant_id
       LEFT JOIN locations l ON l.id = b.location_id AND l.tenant_id = b.tenant_id
      WHERE b.id = ? AND b.tenant_id = ?`,
    [batchId, tenantId]
  );
  if (!batch) throw AppError.notFound("PRODUCTION_BATCH_NOT_FOUND", "Production batch not found");

  batch.items = await query(
    `SELECT pbi.*, i.title AS item_title, i.unit AS item_unit
       FROM production_batch_items pbi
       JOIN inventory_items i ON i.id = pbi.inventory_item_id AND i.tenant_id = pbi.tenant_id
      WHERE pbi.production_batch_id = ? AND pbi.tenant_id = ?
      ORDER BY pbi.role ASC, pbi.id ASC`,
    [batchId, tenantId]
  );
  return batch;
};

/**
 * List production batches (history).
 * @param {number} tenantId
 * @param {object} [filters] { status, type, location_id, from, to, page, perPage }
 */
exports.listProductionBatchesDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["b.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status && filters.status !== "all") {
    where.push("b.status = ?");
    params.push(filters.status);
  }
  if (filters.type && filters.type !== "all") {
    where.push("b.type = ?");
    params.push(filters.type);
  }
  if (filters.location_id) {
    where.push("b.location_id = ?");
    params.push(Number(filters.location_id));
  }
  if (filters.from) {
    where.push("b.created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("b.created_at <= ?");
    params.push(filters.to);
  }

  const page = Math.max(Number(filters.page) || 1, 1);
  const perPage = Math.min(Math.max(Number(filters.perPage) || 50, 1), 200);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT b.id, b.type, b.batch_number, b.status, b.location_id, b.outlet_id,
            b.output_item_id, b.expected_quantity, b.produced_quantity,
            b.wastage_quantity, b.yield_percent, b.ingredient_cost, b.unit_cost,
            b.completed_at, b.created_at,
            i.title AS output_item_title, l.name AS location_name
       FROM production_batches b
       LEFT JOIN inventory_items i ON i.id = b.output_item_id AND i.tenant_id = b.tenant_id
       LEFT JOIN locations l ON l.id = b.location_id AND l.tenant_id = b.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY b.id DESC
      LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );

  const [totals] = await query(
    `SELECT COUNT(*) AS total FROM production_batches b WHERE ${where.join(" AND ")}`,
    params
  );

  return { data: rows, pagination: { page, perPage, total: Number(totals?.total) || 0 } };
};

/**
 * Complete a production batch.
 *
 * produce: consume every input (type OUT with reference the batch), add the
 * output (type IN at the rolled-up unit cost), post the shortfall as
 * wastage, update yield + cost on the batch header and roll the unit cost
 * into the finished item's cost_price.
 *
 * move: the input item is reduced and the output item is increased by the
 * produced quantity at the input's unit cost.
 *
 * The whole run is atomic: any stock failure rolls the batch back.
 *
 * @param {number} tenantId
 * @param {number} batchId
 * @param {object} [payload] { produced_quantity, actual_quantities?: {itemId: qty}, wastage_reason_id, completed_by }
 * @param {string} [username]
 */
exports.completeProductionBatchDB = async (tenantId, batchId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = db();

  const produced = Math.round((Number(payload.produced_quantity) || 0) * 10000) / 10000;
  if (produced <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "produced_quantity must be greater than zero");
  }

  const batchId2 = await withTransaction(async (conn) => {
    const [batches] = await conn.query(
      `SELECT * FROM production_batches WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [batchId, tenantId]
    );
    const batch = batches[0];
    if (!batch) throw AppError.notFound("PRODUCTION_BATCH_NOT_FOUND", "Production batch not found");
    assertProductionTransition(batch.status, "completed");

    const [lines] = await conn.query(
      `SELECT pbi.*, i.title, i.cost_price, i.unit
         FROM production_batch_items pbi
         JOIN inventory_items i ON i.id = pbi.inventory_item_id AND i.tenant_id = pbi.tenant_id
        WHERE pbi.production_batch_id = ? AND pbi.tenant_id = ? FOR UPDATE`,
      [batchId, tenantId]
    );

    const inputs = lines.filter((line) => line.role === "input");
    const outputs = lines.filter((line) => line.role === "output");
    if (!inputs.length) {
      throw AppError.badRequest("VALIDATION_ERROR", "The batch has no input lines");
    }
    if (batch.type === "produce" && !outputs.length) {
      throw AppError.badRequest("VALIDATION_ERROR", "The batch has no output lines");
    }

    /* 1. consume every input */
    for (const input of inputs) {
      const qty = Math.round(
        (Number(payload.actual_quantities?.[input.inventory_item_id]) || Number(input.quantity) || 0) * 10000
      ) / 10000;
      if (qty <= 0) continue;
      /* eslint-disable-next-line no-await-in-loop */
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId: input.inventory_item_id,
        delta: -qty,
        type: "OUT",
        log: {
          note: `Production batch ${batch.batch_number}`,
          referenceType: "production",
          referenceId: String(batchId),
          unitCost: Number(input.unit_cost) || Number(input.cost_price) || 0,
          locationId: batch.location_id,
          createdBy: username,
        },
      });
    }

    /* 2. yield + wastage */
    const expected =
      batch.type === "produce"
        ? Number(batch.expected_quantity) || Number(outputs[0]?.quantity) || produced
        : produced;
    const wastageQty = computeWastageQuantity(expected, produced);
    const yieldPercent = computeYieldPercent(expected, produced);

    /* 3. cost roll-up from the ingredient lines */
    const { total_cost: totalCost, unit_cost: unitCost } = computeBatchCost(
      inputs.map((line) => ({
        quantity: Number(payload.actual_quantities?.[line.inventory_item_id]) || line.quantity,
        unit_cost: Number(line.unit_cost) || Number(line.cost_price) || 0,
      })),
      produced
    );

    /* 4. add the output stock */
    for (const output of outputs) {
      /* eslint-disable-next-line no-await-in-loop */
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId: output.inventory_item_id,
        delta: produced,
        type: "IN",
        log: {
          note: `Production batch ${batch.batch_number} (yield ${yieldPercent}%)`,
          referenceType: "production",
          referenceId: String(batchId),
          unitCost: batch.type === "move" ? Number(inputs[0]?.unit_cost) || 0 : unitCost,
          locationId: batch.location_id,
          createdBy: username,
        },
      });
    }

    /* 5. post the shortfall as wastage (an inventory log row of type WASTAGE) */
    if (wastageQty > 0 && outputs.length) {
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId: outputs[0].inventory_item_id,
        delta: -wastageQty,
        type: "WASTAGE",
        log: {
          note: `Production wastage on ${batch.batch_number}`,
          referenceType: "production",
          referenceId: String(batchId),
          reasonId: payload.wastage_reason_id || null,
          unitCost,
          locationId: batch.location_id,
          createdBy: username,
        },
      });
    }

    /* 6. roll the unit cost into the finished item's cost price */
    if (batch.type === "produce" && outputs.length && unitCost > 0) {
      await conn.query(
        `UPDATE inventory_items SET cost_price = ? WHERE id = ? AND tenant_id = ?`,
        [unitCost, outputs[0].inventory_item_id, tenantId]
      );
    }

    await conn.query(
      `UPDATE production_batches
          SET status = 'completed', produced_quantity = ?, wastage_quantity = ?,
              yield_percent = ?, ingredient_cost = ?, unit_cost = ?,
              output_item_id = COALESCE(output_item_id, ?),
              completed_by = ?, completed_at = NOW(),
              wastage_reason_id = COALESCE(?, wastage_reason_id)
        WHERE id = ? AND tenant_id = ?`,
      [
        produced,
        wastageQty,
        yieldPercent,
        totalCost,
        unitCost,
        outputs[0]?.inventory_item_id || null,
        username,
        payload.wastage_reason_id || null,
        batchId,
        tenantId,
      ]
    );

    try {
      events().emit("production.completed", {
        tenant_id: tenantId,
        batch_id: batchId,
        batch_number: batch.batch_number,
        produced_quantity: produced,
        wastage_quantity: wastageQty,
        yield_percent: yieldPercent,
        unit_cost: unitCost,
      });
    } catch (e) {
      /* events must never break the completion */
    }

    return batchId;
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "production_batch",
      entity_id: batchId2,
      summary: `Completed production batch (produced ${produced})`,
    },
    { tenant_id: tenantId, username }
  ).catch(() => {});

  return exports.getProductionBatchDB(tenantId, batchId2);
};

/**
 * The yield variance report.
 *
 * @param {number} tenantId
 * @param {object} [filters] { from, to, location_id }
 */
exports.getYieldVarianceReportDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["b.tenant_id = ?", "b.status = 'completed'"];
  const params = [tenantId];
  if (filters.from) {
    where.push("b.completed_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("b.completed_at <= ?");
    params.push(filters.to);
  }
  if (filters.location_id) {
    where.push("b.location_id = ?");
    params.push(Number(filters.location_id));
  }

  const batches = await query(
    `SELECT b.batch_number, b.type, b.expected_quantity, b.produced_quantity,
            b.wastage_quantity, b.yield_percent, b.ingredient_cost, b.unit_cost,
            b.completed_at, i.title AS output_item_title
       FROM production_batches b
       LEFT JOIN inventory_items i ON i.id = b.output_item_id AND i.tenant_id = b.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY b.completed_at DESC`,
    params
  );

  return computeYieldVariance(batches);
};

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers)                                                      */
/* -------------------------------------------------------------------------- */

exports.PRODUCTION_TYPES = PRODUCTION_TYPES;
exports.PRODUCTION_STATUSES = PRODUCTION_STATUSES;
exports.PRODUCTION_TRANSITIONS = PRODUCTION_TRANSITIONS;
exports.canTransitionProductionStatus = canTransitionProductionStatus;
exports.assertProductionTransition = assertProductionTransition;
exports.computeYieldPercent = computeYieldPercent;
exports.computeWastageQuantity = computeWastageQuantity;
exports.computeBatchCost = computeBatchCost;
exports.computeYieldVariance = computeYieldVariance;
exports.assertBatchLines = assertBatchLines;

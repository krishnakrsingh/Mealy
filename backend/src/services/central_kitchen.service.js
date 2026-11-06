/**
 * Central kitchen / franchise distribution.
 *
 * A central kitchen produces batches of barcoded finished items; a dispatch
 * creates one stock transfer per destination outlet; the branch scans and
 * receives by barcode (`stock_batches.barcode`).
 *
 * Dispatch: the quantity leaves the central kitchen stock atomically
 * (one transaction, all destinations or none).
 * Receive:  the quantity enters the branch stock atomically per transfer.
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

let _stockTransfer = null;
function stockTransfer() {
  if (!_stockTransfer) _stockTransfer = require("./stock_transfer.service");
  return _stockTransfer;
}

/* -------------------------------------------------------------------------- */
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
/* Batches                                                                     */
/* -------------------------------------------------------------------------- */

/** Next central kitchen batch number inside a transaction. */
async function nextCkBatchNumber(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total FROM central_kitchen_batches WHERE tenant_id = ?`,
    [tenantId]
  );
  return `CK-${new Date().getFullYear()}-${String((Number(rows[0]?.total) || 0) + 1).padStart(5, "0")}`;
}

/**
 * Create a central kitchen batch (draft) with barcoded items.
 * @param {number} tenantId
 * @param {object} payload { source_location_id, notes, items:[{inventory_item_id, quantity, barcode?}], created_by }
 */
exports.createCentralBatchDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = db();
  const lines = Array.isArray(payload.items) ? payload.items : [];
  if (!lines.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "A central kitchen batch needs at least one item");
  }
  lines.forEach((line) => {
    const itemId = Number(line.inventory_item_id);
    const qty = Number(line.quantity) || 0;
    if (!Number.isInteger(itemId) || itemId <= 0 || qty <= 0) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        "Every batch line needs a valid item and a positive quantity"
      );
    }
  });

  const id = await withTransaction(async (conn) => {
    const batchNumber = await nextCkBatchNumber(conn, tenantId);
    const [result] = await conn.query(
      `INSERT INTO central_kitchen_batches
        (tenant_id, source_location_id, batch_number, status, notes, created_by)
       VALUES (?, ?, ?, 'draft', ?, ?)`,
      [tenantId, payload.source_location_id || null, batchNumber, payload.notes || null, username || payload.created_by || null]
    );
    for (const line of lines) {
      await conn.query(
        `INSERT INTO central_batch_items
          (tenant_id, central_kitchen_batch_id, inventory_item_id, quantity, barcode, unit_cost)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          result.insertId,
          Number(line.inventory_item_id),
          Math.round((Number(line.quantity) || 0) * 10000) / 10000,
          line.barcode || null,
          Math.round((Number(line.unit_cost) || 0) * 10000) / 10000,
        ]
      );
    }
    return result.insertId;
  });

  return exports.getCentralBatchDB(tenantId, id);
};

/**
 * One central kitchen batch with items + dispatches.
 * @param {number} tenantId
 * @param {number} id
 */
exports.getCentralBatchDB = async (tenantId, id) => {
  const { queryOne, query } = db();
  const batch = await queryOne(
    `SELECT ckb.*, l.name AS source_location_name
       FROM central_kitchen_batches ckb
       LEFT JOIN locations l ON l.id = ckb.source_location_id AND l.tenant_id = ckb.tenant_id
      WHERE ckb.id = ? AND ckb.tenant_id = ?`,
    [id, tenantId]
  );
  if (!batch) throw AppError.notFound("CK_BATCH_NOT_FOUND", "Central kitchen batch not found");

  batch.items = await query(
    `SELECT cbi.*, i.title AS item_title, i.unit AS item_unit
       FROM central_batch_items cbi
       JOIN inventory_items i ON i.id = cbi.inventory_item_id AND i.tenant_id = cbi.tenant_id
      WHERE cbi.central_kitchen_batch_id = ? AND cbi.tenant_id = ?`,
    [id, tenantId]
  );
  batch.transfers = await query(
    `SELECT cbt.*, o.name AS outlet_name
       FROM central_batch_transfers cbt
       LEFT JOIN outlets o ON o.id = cbt.outlet_id
      WHERE cbt.central_kitchen_batch_id = ? AND cbt.tenant_id = ?`,
    [id, tenantId]
  );
  return batch;
};

/**
 * List central kitchen batches.
 * @param {number} tenantId
 * @param {object} [filters] { status }
 */
exports.listCentralBatchesDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["ckb.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status && filters.status !== "all") {
    where.push("ckb.status = ?");
    params.push(filters.status);
  }
  return query(
    `SELECT ckb.*, l.name AS source_location_name,
            (SELECT COUNT(*) FROM central_batch_items x WHERE x.central_kitchen_batch_id = ckb.id AND x.tenant_id = ckb.tenant_id) AS item_count
       FROM central_kitchen_batches ckb
       LEFT JOIN locations l ON l.id = ckb.source_location_id AND l.tenant_id = ckb.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY ckb.id DESC
      LIMIT 200`,
    params
  );
};

/**
 * Transition a central kitchen batch (produce it: mark ready etc.).
 * @param {number} tenantId
 * @param {number} id
 * @param {object} payload { status, produced_at?, item_barcodes?: {itemId: barcode} }
 * @param {string} [username]
 */
exports.transitionCentralBatchDB = async (tenantId, id, payload = {}, username = null) => {
  const { withTransaction } = db();

  const nextStatus = String(payload.status || "");
  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM central_kitchen_batches WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [id, tenantId]
    );
    const batch = rows[0];
    if (!batch) throw AppError.notFound("CK_BATCH_NOT_FOUND", "Central kitchen batch not found");
    assertCkBatchTransition(batch.status, nextStatus);

    await conn.query(
      `UPDATE central_kitchen_batches SET status = ?,
          produced_at = COALESCE(?, produced_at)
        WHERE id = ? AND tenant_id = ?`,
      [nextStatus, payload.produced_at || (nextStatus === "ready" ? new Date() : null), id, tenantId]
    );

    /* attach/refresh barcodes per item */
    const barcodes = payload.item_barcodes || {};
    for (const [itemId, barcode] of Object.entries(barcodes)) {
      if (!barcode) continue;
      await conn.query(
        `UPDATE central_batch_items SET barcode = ?
          WHERE central_kitchen_batch_id = ? AND inventory_item_id = ? AND tenant_id = ?`,
        [String(barcode).trim(), id, Number(itemId), tenantId]
      );
    }
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "central_kitchen_batch",
      entity_id: id,
      summary: `Central kitchen batch #${id} -> ${nextStatus}`,
    },
    { tenant_id: tenantId, username }
  ).catch(() => {});

  return exports.getCentralBatchDB(tenantId, id);
};

/* -------------------------------------------------------------------------- */
/* Dispatch + receive                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Dispatch a central kitchen batch to one or more destination outlets.
 *
 * Creates ONE stock transfer per destination outlet and removes the
 * dispatched quantity from the central kitchen stock in ONE transaction —
 * the whole dispatch succeeds or nothing changes.
 *
 * @param {number} tenantId
 * @param {number} batchId
 * @param {object} payload { destinations:[{outlet_id, destination_location_id?, items:[{inventory_item_id, quantity, barcode?}]}], created_by }
 * @param {string} [username]
 */
exports.dispatchCentralBatchDB = async (tenantId, batchId, payload = {}, username = null) => {
  const { withTransaction } = db();

  const destinations = Array.isArray(payload.destinations) ? payload.destinations : [];

  return withTransaction(async (conn) => {
    const [batches] = await conn.query(
      `SELECT * FROM central_kitchen_batches WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [batchId, tenantId]
    );
    const batch = batches[0];
    if (!batch) throw AppError.notFound("CK_BATCH_NOT_FOUND", "Central kitchen batch not found");
    if (!["ready", "in_production", "draft"].includes(batch.status)) {
      throw AppError.conflict(
        "INVALID_CK_TRANSITION",
        `A central kitchen batch in "${batch.status}" cannot be dispatched`
      );
    }

    const [items] = await conn.query(
      `SELECT cbi.*, i.title
         FROM central_batch_items cbi
         JOIN inventory_items i ON i.id = cbi.inventory_item_id AND i.tenant_id = cbi.tenant_id
        WHERE cbi.central_kitchen_batch_id = ? AND cbi.tenant_id = ? FOR UPDATE`,
      [batchId, tenantId]
    );

    assertDispatchDestinations(destinations, items);

    /* ensure every destination location exists before anything is written */
    for (const destination of destinations) {
      if (!destination.destination_location_id) continue;
      /* eslint-disable-next-line no-await-in-loop */
      const [locs] = await conn.query(
        `SELECT id FROM locations WHERE id = ? AND tenant_id = ?`,
        [Number(destination.destination_location_id), tenantId]
      );
      if (!locs.length) {
        throw AppError.badRequest("INVALID_LOCATION", `Location ${destination.destination_location_id} does not exist`);
      }
    }

    const created = [];
    let seq = 0;
    for (const destination of destinations) {
      seq += 1;
      const outletId = Number(destination.outlet_id);
      const lines = (destination.items || []).map((line) => ({
        inventory_item_id: Number(line.inventory_item_id),
        quantity: Math.round((Number(line.quantity) || 0) * 10000) / 10000,
      }));

      /* one stock transfer per destination outlet */
      const [transferResult] = await conn.query(
        `INSERT INTO stock_transfers
          (tenant_id, from_location_id, to_location_id, status, transfer_number, notes, created_by)
         VALUES (?, ?, ?, 'in_transit', ?, ?, ?)`,
        [
          tenantId,
          batch.source_location_id || null,
          destination.destination_location_id || null,
          `CKD-${batch.batch_number}-${seq}`,
          `Central kitchen dispatch ${batch.batch_number}`,
          username || payload.created_by || null,
        ]
      );

      for (const line of lines) {
        await conn.query(
          `INSERT INTO stock_transfer_items (stock_transfer_id, inventory_item_id, tenant_id, quantity)
           VALUES (?, ?, ?, ?)`,
          [transferResult.insertId, line.inventory_item_id, tenantId, line.quantity]
        );
      }

      /* the dispatch header */
      const [dispatchResult] = await conn.query(
        `INSERT INTO central_batch_transfers
          (tenant_id, central_kitchen_batch_id, outlet_id, destination_location_id,
           transfer_number, stock_transfer_id, status, dispatched_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'dispatched', NOW(), ?)`,
        [
          tenantId,
          batchId,
          outletId,
          destination.destination_location_id || null,
          `CKD-${batch.batch_number}-${seq}`,
          transferResult.insertId,
          destination.notes || null,
        ]
      );

      for (const line of lines) {
        const batchItem = items.find((item) => Number(item.inventory_item_id) === line.inventory_item_id);
        await conn.query(
          `INSERT INTO central_transfer_items
            (tenant_id, central_batch_transfer_id, inventory_item_id, quantity, barcode, batch_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            tenantId,
            dispatchResult.insertId,
            line.inventory_item_id,
            line.quantity,
            (destination.items || []).find((src) => Number(src.inventory_item_id) === line.inventory_item_id)?.barcode || batchItem?.barcode || null,
            null,
          ]
        );
      }

      created.push({
        id: dispatchResult.insertId,
        outlet_id: outletId,
        stock_transfer_id: transferResult.insertId,
        lines,
      });
    }

    /* remove the dispatched quantity from the central kitchen stock —
       atomically, after every destination row was written */
    const consumed = new Map();
    destinations.forEach((destination) => {
      (destination.items || []).forEach((line) => {
        const itemId = Number(line.inventory_item_id);
        consumed.set(itemId, (consumed.get(itemId) || 0) + (Number(line.quantity) || 0));
      });
    });

    for (const [itemId, qty] of consumed.entries()) {
      if (batch.source_location_id) {
        /* eslint-disable-next-line no-await-in-loop */
        await inventory().applyLocationStockDelta(conn, {
          tenantId,
          locationId: batch.source_location_id,
          itemId,
          delta: -qty,
        });
      }
      /* eslint-disable-next-line no-await-in-loop */
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId,
        delta: -qty,
        type: "OUT",
        log: {
          note: `Central kitchen dispatch ${batch.batch_number}`,
          referenceType: "central_dispatch",
          referenceId: String(batchId),
          locationId: batch.source_location_id,
          createdBy: username || payload.created_by || null,
        },
      });
    }

    await conn.query(
      `UPDATE central_kitchen_batches SET status = 'dispatched' WHERE id = ? AND tenant_id = ?`,
      [batchId, tenantId]
    );

    try {
      events().emit("central_kitchen.dispatched", {
        tenant_id: tenantId,
        batch_id: batchId,
        destinations: created.map((row) => row.outlet_id),
      });
    } catch (e) {
      /* ignore */
    }

    return { batch_id: batchId, dispatches: created };
  });
};

/**
 * One central dispatch with its lines.
 * @param {number} tenantId
 * @param {number} dispatchId
 */
exports.getCentralDispatchDB = async (tenantId, dispatchId) => {
  const { queryOne, query } = db();
  const dispatch = await queryOne(
    `SELECT cbt.*, ckb.batch_number, o.name AS outlet_name
       FROM central_batch_transfers cbt
       JOIN central_kitchen_batches ckb ON ckb.id = cbt.central_kitchen_batch_id AND ckb.tenant_id = cbt.tenant_id
       LEFT JOIN outlets o ON o.id = cbt.outlet_id
      WHERE cbt.id = ? AND cbt.tenant_id = ?`,
    [dispatchId, tenantId]
  );
  if (!dispatch) throw AppError.notFound("CK_DISPATCH_NOT_FOUND", "Dispatch not found");
  dispatch.items = await query(
    `SELECT cti.*, i.title AS item_title, i.unit AS item_unit
       FROM central_transfer_items cti
       JOIN inventory_items i ON i.id = cti.inventory_item_id AND i.tenant_id = cti.tenant_id
      WHERE cti.central_batch_transfer_id = ? AND cti.tenant_id = ?`,
    [dispatchId, tenantId]
  );
  return dispatch;
};

/**
 * List the dispatches of a tenant (a branch sees its own by outlet).
 * @param {number} tenantId
 * @param {object} [filters] { outlet_id, status }
 */
exports.listCentralDispatchesDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["cbt.tenant_id = ?"];
  const params = [tenantId];
  if (filters.outlet_id) {
    where.push("cbt.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  if (filters.status && filters.status !== "all") {
    where.push("cbt.status = ?");
    params.push(filters.status);
  }
  return query(
    `SELECT cbt.*, ckb.batch_number, o.name AS outlet_name,
            (SELECT COUNT(*) FROM central_transfer_items x WHERE x.central_batch_transfer_id = cbt.id AND x.tenant_id = cbt.tenant_id) AS item_count
       FROM central_batch_transfers cbt
       JOIN central_kitchen_batches ckb ON ckb.id = cbt.central_kitchen_batch_id AND ckb.tenant_id = cbt.tenant_id
       LEFT JOIN outlets o ON o.id = cbt.outlet_id
      WHERE ${where.join(" AND ")}
      ORDER BY cbt.id DESC
      LIMIT 200`,
    params
  );
};

/**
 * Receive a central dispatch at the branch by scanning barcodes.
 *
 * The received quantity enters the branch stock atomically (one transaction:
 * the dispatch rows, the branch location stock, the item quantity and the
 * stock_batches barcode rows). Over-receipt and unknown barcodes are
 * rejected without any partial write.
 *
 * @param {number} tenantId
 * @param {number} dispatchId
 * @param {object} payload { destination_location_id?, scans:[{barcode?, inventory_item_id?, quantity}], unit_cost?, received_by }
 */
exports.receiveCentralDispatchDB = async (tenantId, dispatchId, payload = {}) => {
  const { withTransaction } = db();

  const scans = Array.isArray(payload.scans) ? payload.scans : [];
  if (!scans.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "scans is required");
  }

  await withTransaction(async (conn) => {
    const [dispatches] = await conn.query(
      `SELECT * FROM central_batch_transfers WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [dispatchId, tenantId]
    );
    const dispatch = dispatches[0];
    if (!dispatch) throw AppError.notFound("CK_DISPATCH_NOT_FOUND", "Dispatch not found");
    assertCkTransferTransition(dispatch.status, "received");

    const [items] = await conn.query(
      `SELECT * FROM central_transfer_items
        WHERE central_batch_transfer_id = ? AND tenant_id = ? FOR UPDATE`,
      [dispatchId, tenantId]
    );

    const matched = matchReceiveScan(items, scans);

    const destinationLocationId =
      Number(payload.destination_location_id) || Number(dispatch.destination_location_id) || null;

    for (const line of matched.lines) {
      /* 1. the dispatch line records the receipt */
      const dispatchLine = items.find((row) => Number(row.inventory_item_id) === line.inventory_item_id);
      const newReceived =
        Math.round(((Number(dispatchLine.received_quantity) || 0) + line.quantity) * 10000) / 10000;
      await conn.query(
        `UPDATE central_transfer_items SET received_quantity = ? WHERE id = ? AND tenant_id = ?`,
        [newReceived, dispatchLine.id, tenantId]
      );

      /* 2. the branch stock moves in atomically */
      if (destinationLocationId) {
        await inventory().applyLocationStockDelta(conn, {
          tenantId,
          locationId: destinationLocationId,
          itemId: line.inventory_item_id,
          delta: line.quantity,
          unitCost: Number(payload.unit_cost) || 0,
        });
      }
      await inventory().applyStockDelta(conn, {
        tenantId,
        itemId: line.inventory_item_id,
        delta: line.quantity,
        type: "IN",
        log: {
          note: `Central dispatch ${dispatch.transfer_number} received by barcode`,
          referenceType: "central_receive",
          referenceId: String(dispatchId),
          unitCost: Number(payload.unit_cost) || 0,
          locationId: destinationLocationId,
          createdBy: payload.received_by || null,
        },
      });

      /* 3. a scannable batch row is created at the branch */
      if (line.barcode) {
        await conn.query(
          `INSERT INTO stock_batches
            (tenant_id, inventory_item_id, location_id, batch_code, barcode,
             quantity_received, quantity_remaining, unit_cost, received_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'active')`,
          [
            tenantId,
            line.inventory_item_id,
            destinationLocationId,
            dispatch.transfer_number,
            line.barcode,
            line.quantity,
            line.quantity,
            Number(payload.unit_cost) || 0,
          ]
        );
        await conn.query(
          `UPDATE central_transfer_items SET batch_id = LAST_INSERT_ID() WHERE id = ? AND tenant_id = ?`,
          [dispatchLine.id, tenantId]
        );
      }
    }

    /* 4. the dispatch completes when everything arrived */
    const [fresh] = await conn.query(
      `SELECT quantity, received_quantity FROM central_transfer_items
        WHERE central_batch_transfer_id = ? AND tenant_id = ?`,
      [dispatchId, tenantId]
    );
    const anyRemaining = fresh.some(
      (row) =>
        Math.round((Number(row.received_quantity) || 0) * 10000) <
        Math.round((Number(row.quantity) || 0) * 10000) - 1e-9
    );

    await conn.query(
      `UPDATE central_batch_transfers
          SET status = ?, received_at = NOW(), received_by = ?
        WHERE id = ? AND tenant_id = ?`,
      [anyRemaining ? "dispatched" : "received", payload.received_by || null, dispatchId, tenantId]
    );

    if (!anyRemaining) {
      /* complete the underlying stock transfer too */
      await conn.query(
        `UPDATE stock_transfers SET status = 'completed', completed_at = NOW()
          WHERE id = ? AND tenant_id = ? AND status = 'in_transit'`,
        [dispatch.stock_transfer_id, tenantId]
      );
    }

    try {
      events().emit("central_kitchen.received", {
        tenant_id: tenantId,
        dispatch_id: dispatchId,
        outlet_id: dispatch.outlet_id,
        fully_received: !anyRemaining,
      });
    } catch (e) {
      /* ignore */
    }

    return {
      received: matched.lines,
      fully_received: !anyRemaining,
    };
  });
};

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers)                                                      */
/* -------------------------------------------------------------------------- */

exports.CK_BATCH_STATUSES = CK_BATCH_STATUSES;
exports.CK_BATCH_TRANSITIONS = CK_BATCH_TRANSITIONS;
exports.CK_TRANSFER_STATUSES = CK_TRANSFER_STATUSES;
exports.canTransitionCkBatch = canTransitionCkBatch;
exports.assertCkBatchTransition = assertCkBatchTransition;
exports.assertCkTransferTransition = assertCkTransferTransition;
exports.assertDispatchDestinations = assertDispatchDestinations;
exports.matchReceiveScan = matchReceiveScan;

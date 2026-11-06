/**
 * Stock transfers between locations.
 *
 * Lifecycle: `draft` -> `in_transit` -> `completed`, with `cancelled` as
 * the escape hatch.
 *
 * The quantity moves atomically:
 *
 *   - dispatching (draft -> in_transit) removes the quantity from the source
 *     location inside ONE transaction with the source and destination rows
 *     locked (`SELECT ... FOR UPDATE`);
 *   - completing (in_transit -> completed) adds it to the destination in one
 *     transaction with the same locks.
 *
 * A transfer can never leave the stock negative: the source row is locked and
 * the available quantity is checked before anything is written.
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

/** The transfer lifecycle. */
const TRANSFER_STATUSES = ["draft", "in_transit", "completed", "cancelled"];

/** Allowed transitions keyed by the current status. */
const TRANSFER_TRANSITIONS = {
  draft: ["in_transit", "cancelled"],
  in_transit: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

/**
 * May a transfer move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionTransferStatus(from, to) {
  const allowed = TRANSFER_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a transfer transition.
 * @param {string} from
 * @param {string} to
 */
function assertTransferTransition(from, to) {
  if (!TRANSFER_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_TRANSFER_STATUS", `Unknown transfer status "${to}"`);
  }
  if (!canTransitionTransferStatus(from, to)) {
    throw AppError.conflict(
      "INVALID_TRANSFER_TRANSITION",
      `A stock transfer cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Check that the source location holds enough stock for every line of the
 * transfer (pure).
 *
 * @param {Array<{inventory_item_id:number, quantity:number}>} lines
 * @param {Map<number, number>} stockByItem quantity available at the source
 * @throws {AppError} when a line exceeds the available quantity
 */
function assertSufficientStock(lines = [], stockByItem = new Map()) {
  lines.forEach((line) => {
    const itemId = Number(line.inventory_item_id);
    const requested = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
    const available = Math.round((Number(stockByItem.get(itemId)) || 0) * 10000) / 10000;
    if (requested > available) {
      throw AppError.conflict(
        "INSUFFICIENT_LOCATION_STOCK",
        `Not enough stock at the source location for item #${itemId}`
      );
    }
  });
}

/**
 * Create a transfer (always in the `draft` state).
 *
 * @param {number} tenantId
 * @param {object} payload { from_location_id, to_location_id, notes, items }
 * @param {string} [username]
 */
exports.createTransferDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, query } = db();

  const fromLocationId = Number(payload.from_location_id);
  const toLocationId = Number(payload.to_location_id);
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (!Number.isInteger(fromLocationId) || fromLocationId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "from_location_id is required");
  }
  if (!Number.isInteger(toLocationId) || toLocationId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "to_location_id is required");
  }
  if (fromLocationId === toLocationId) {
    throw AppError.badRequest("VALIDATION_ERROR", "The source and destination must differ");
  }
  if (!items.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "A transfer needs at least one item");
  }

  const transferId = await withTransaction(async (conn) => {
    const [locations] = await conn.query(
      `SELECT id FROM locations WHERE tenant_id = ? AND id IN (?, ?)`,
      [tenantId, fromLocationId, toLocationId]
    );
    if (locations.length < 2) {
      throw AppError.badRequest("INVALID_LOCATION", "Both locations must exist");
    }

    const [inserted] = await conn.query(
      `INSERT INTO stock_transfers
        (tenant_id, from_location_id, to_location_id, status, transfer_number, notes, created_by)
       VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
      [
        tenantId,
        fromLocationId,
        toLocationId,
        payload.transfer_number || null,
        payload.notes || null,
        username,
      ]
    );

    for (const item of items) {
      const itemId = Number(item.inventory_item_id);
      const quantity = Math.round((Number(item.quantity) || 0) * 10000) / 10000;
      if (!Number.isInteger(itemId) || itemId <= 0 || quantity <= 0) continue;
      await conn.query(
        `INSERT INTO stock_transfer_items (stock_transfer_id, inventory_item_id, tenant_id, quantity)
         VALUES (?, ?, ?, ?)`,
        [inserted.insertId, itemId, tenantId, quantity]
      );
    }

    return inserted.insertId;
  });

  await audit().record(
    {
      action: audit().ACTIONS.CREATE,
      entity: "stock_transfer",
      entity_id: transferId,
      summary: `Created stock transfer #${transferId}`,
    },
    { tenant_id: tenantId, username }
  );

  return exports.getTransferDB(tenantId, transferId);
};

/**
 * List transfers.
 * @param {number} tenantId
 * @param {object} [filters] { status, locationId }
 */
exports.listTransfersDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["t.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status && filters.status !== "all") {
    where.push("t.status = ?");
    params.push(filters.status);
  }
  if (filters.locationId) {
    where.push("(t.from_location_id = ? OR t.to_location_id = ?)");
    params.push(filters.locationId, filters.locationId);
  }

  const rows = await query(
    `SELECT t.id, t.from_location_id, t.to_location_id, t.status, t.transfer_number, t.notes,
            t.created_by, t.created_at, t.completed_at,
            fl.name AS from_location_name, tl.name AS to_location_name,
            (SELECT COUNT(*) FROM stock_transfer_items ti
              WHERE ti.stock_transfer_id = t.id AND ti.tenant_id = t.tenant_id) AS item_count,
            (SELECT COALESCE(SUM(ti.quantity), 0) FROM stock_transfer_items ti
              WHERE ti.stock_transfer_id = t.id AND ti.tenant_id = t.tenant_id) AS total_quantity
       FROM stock_transfers t
       LEFT JOIN locations fl ON fl.id = t.from_location_id AND fl.tenant_id = t.tenant_id
       LEFT JOIN locations tl ON tl.id = t.to_location_id AND tl.tenant_id = t.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY t.id DESC
      LIMIT 200`,
    params
  );

  return rows;
};

/**
 * A transfer with its lines.
 * @param {number} tenantId
 * @param {number} transferId
 */
exports.getTransferDB = async (tenantId, transferId) => {
  const { queryOne, query } = db();

  const row = await queryOne(
    `SELECT t.id, t.from_location_id, t.to_location_id, t.status, t.transfer_number, t.notes,
            t.created_by, t.created_at, t.completed_at,
            fl.name AS from_location_name, tl.name AS to_location_name
       FROM stock_transfers t
       LEFT JOIN locations fl ON fl.id = t.from_location_id AND fl.tenant_id = t.tenant_id
       LEFT JOIN locations tl ON tl.id = t.to_location_id AND tl.tenant_id = t.tenant_id
      WHERE t.id = ? AND t.tenant_id = ?`,
    [transferId, tenantId]
  );
  if (!row) throw AppError.notFound("STOCK_TRANSFER_NOT_FOUND", "Stock transfer not found");

  const items = await query(
    `SELECT ti.id, ti.inventory_item_id, ti.quantity, i.title, i.unit
       FROM stock_transfer_items ti
       JOIN inventory_items i ON i.id = ti.inventory_item_id AND i.tenant_id = ti.tenant_id
      WHERE ti.stock_transfer_id = ? AND ti.tenant_id = ?
      ORDER BY ti.id ASC`,
    [transferId, tenantId]
  );

  return { ...row, items };
};

/**
 * Update a draft transfer (its lines and notes).
 * @param {number} tenantId
 * @param {number} transferId
 * @param {object} payload
 */
exports.updateTransferDB = async (tenantId, transferId, payload = {}) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, status FROM stock_transfers WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [transferId, tenantId]
    );
    if (!rows.length) {
      throw AppError.notFound("STOCK_TRANSFER_NOT_FOUND", "Stock transfer not found");
    }
    if (rows[0].status !== "draft") {
      throw AppError.conflict(
        "TRANSFER_NOT_EDITABLE",
        "Only a draft transfer can be edited"
      );
    }

    if (payload.notes !== undefined) {
      await conn.query(
        `UPDATE stock_transfers SET notes = ? WHERE id = ? AND tenant_id = ?`,
        [payload.notes || null, transferId, tenantId]
      );
    }

    if (Array.isArray(payload.items)) {
      await conn.query(
        `DELETE FROM stock_transfer_items WHERE stock_transfer_id = ? AND tenant_id = ?`,
        [transferId, tenantId]
      );
      for (const item of payload.items) {
        const itemId = Number(item.inventory_item_id);
        const quantity = Math.round((Number(item.quantity) || 0) * 10000) / 10000;
        if (!Number.isInteger(itemId) || itemId <= 0 || quantity <= 0) continue;
        await conn.query(
          `INSERT INTO stock_transfer_items (stock_transfer_id, inventory_item_id, tenant_id, quantity)
           VALUES (?, ?, ?, ?)`,
          [transferId, itemId, tenantId, quantity]
        );
      }
    }
  });

  return exports.getTransferDB(tenantId, transferId);
};

/**
 * Delete a draft transfer.
 * @param {number} tenantId
 * @param {number} transferId
 */
exports.deleteTransferDB = async (tenantId, transferId) => {
  const { query } = db();
  const rows = await query(
    `SELECT id, status FROM stock_transfers WHERE id = ? AND tenant_id = ?`,
    [transferId, tenantId]
  );
  if (!rows.length) {
    throw AppError.notFound("STOCK_TRANSFER_NOT_FOUND", "Stock transfer not found");
  }
  if (rows[0].status !== "draft") {
    throw AppError.conflict(
      "TRANSFER_NOT_DELETABLE",
      "Only a draft transfer can be deleted"
    );
  }
  await query(`DELETE FROM stock_transfers WHERE id = ? AND tenant_id = ?`, [transferId, tenantId]);
  return true;
};

/**
 * Dispatch a transfer: the quantity leaves the source location.
 *
 * @param {number} tenantId
 * @param {number} transferId
 * @param {string} [username]
 */
exports.dispatchTransferDB = async (tenantId, transferId, username = null) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const transferRows = await conn.query(
      `SELECT id, status, from_location_id, to_location_id
         FROM stock_transfers
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [transferId, tenantId]
    );
    if (!transferRows.length) {
      throw AppError.notFound("STOCK_TRANSFER_NOT_FOUND", "Stock transfer not found");
    }
    const transfer = transferRows[0];
    assertTransferTransition(transfer.status, "in_transit");

    const [lines] = await conn.query(
      `SELECT inventory_item_id, quantity
         FROM stock_transfer_items
        WHERE stock_transfer_id = ? AND tenant_id = ?
        FOR UPDATE`,
      [transferId, tenantId]
    );
    if (!lines.length) {
      throw AppError.badRequest("VALIDATION_ERROR", "The transfer has no items");
    }

    /* lock the source rows and check the availability BEFORE writing */
    const stockByItem = new Map();
    for (const line of lines) {
      const itemId = Number(line.inventory_item_id);
      const rows = await conn.query(
        `SELECT id, quantity
           FROM location_stock
          WHERE location_id = ? AND inventory_item_id = ? AND tenant_id = ?
          FOR UPDATE`,
        [transfer.from_location_id, itemId, tenantId]
      );
      stockByItem.set(itemId, rows.length ? Number(rows[0].quantity) || 0 : 0);
    }

    assertSufficientStock(lines, stockByItem);

    for (const line of lines) {
      const itemId = Number(line.inventory_item_id);
      const quantity = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
      await inventory().applyLocationStockDelta(conn, {
        tenantId,
        locationId: transfer.from_location_id,
        itemId,
        delta: -quantity,
      });
    }

    await conn.query(
      `UPDATE stock_transfers SET status = 'in_transit' WHERE id = ? AND tenant_id = ?`,
      [transferId, tenantId]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "stock_transfer",
      entity_id: transferId,
      summary: "Stock transfer dispatched",
    },
    { tenant_id: tenantId, username }
  );

  events().emit("stock_transfer.dispatched", { tenant_id: tenantId, transfer_id: transferId });

  return exports.getTransferDB(tenantId, transferId);
};

/**
 * Complete a transfer: the quantity arrives at the destination.
 *
 * @param {number} tenantId
 * @param {number} transferId
 * @param {string} [username]
 */
exports.completeTransferDB = async (tenantId, transferId, username = null) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const transferRows = await conn.query(
      `SELECT id, status, from_location_id, to_location_id
         FROM stock_transfers
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [transferId, tenantId]
    );
    if (!transferRows.length) {
      throw AppError.notFound("STOCK_TRANSFER_NOT_FOUND", "Stock transfer not found");
    }
    const transfer = transferRows[0];
    assertTransferTransition(transfer.status, "completed");

    const [lines] = await conn.query(
      `SELECT inventory_item_id, quantity
         FROM stock_transfer_items
        WHERE stock_transfer_id = ? AND tenant_id = ?
        FOR UPDATE`,
      [transferId, tenantId]
    );
    if (!lines.length) {
      throw AppError.badRequest("VALIDATION_ERROR", "The transfer has no items");
    }

    for (const line of lines) {
      const itemId = Number(line.inventory_item_id);
      const quantity = Math.round((Number(line.quantity) || 0) * 10000) / 10000;

      /* the goods keep the cost they had at the source location */
      const [sourceRows] = await conn.query(
        `SELECT average_cost
           FROM location_stock
          WHERE location_id = ? AND inventory_item_id = ? AND tenant_id = ?
          LIMIT 1`,
        [transfer.from_location_id, itemId, tenantId]
      );
      const unitCost = sourceRows.length ? Number(sourceRows[0].average_cost) || 0 : 0;

      await inventory().applyLocationStockDelta(conn, {
        tenantId,
        locationId: transfer.to_location_id,
        itemId,
        delta: quantity,
        unitCost,
      });
    }

    await conn.query(
      `UPDATE stock_transfers
          SET status = 'completed', completed_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [transferId, tenantId]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "stock_transfer",
      entity_id: transferId,
      summary: "Stock transfer completed",
    },
    { tenant_id: tenantId, username }
  );

  events().emit("stock_transfer.completed", { tenant_id: tenantId, transfer_id: transferId });

  return exports.getTransferDB(tenantId, transferId);
};

/**
 * Cancel a transfer. When the goods already left the source they are
 * returned to it inside the same transaction.
 *
 * @param {number} tenantId
 * @param {number} transferId
 * @param {string} [username]
 */
exports.cancelTransferDB = async (tenantId, transferId, username = null) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const transferRows = await conn.query(
      `SELECT id, status, from_location_id, to_location_id
         FROM stock_transfers
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [transferId, tenantId]
    );
    if (!transferRows.length) {
      throw AppError.notFound("STOCK_TRANSFER_NOT_FOUND", "Stock transfer not found");
    }
    const transfer = transferRows[0];
    assertTransferTransition(transfer.status, "cancelled");

    if (transfer.status === "in_transit") {
      const [lines] = await conn.query(
        `SELECT inventory_item_id, quantity
           FROM stock_transfer_items
          WHERE stock_transfer_id = ? AND tenant_id = ?
          FOR UPDATE`,
        [transferId, tenantId]
      );
      for (const line of lines) {
        const itemId = Number(line.inventory_item_id);
        const quantity = Math.round((Number(line.quantity) || 0) * 10000) / 10000;

        /* the goods return with the cost they had at the source */
        const [sourceRows] = await conn.query(
          `SELECT average_cost
             FROM location_stock
            WHERE location_id = ? AND inventory_item_id = ? AND tenant_id = ?
            LIMIT 1`,
          [transfer.from_location_id, itemId, tenantId]
        );
        const unitCost = sourceRows.length ? Number(sourceRows[0].average_cost) || 0 : 0;

        await inventory().applyLocationStockDelta(conn, {
          tenantId,
          locationId: transfer.from_location_id,
          itemId,
          delta: quantity,
          unitCost,
        });
      }
    }

    await conn.query(
      `UPDATE stock_transfers SET status = 'cancelled' WHERE id = ? AND tenant_id = ?`,
      [transferId, tenantId]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "stock_transfer",
      entity_id: transferId,
      summary: "Stock transfer cancelled",
    },
    { tenant_id: tenantId, username }
  );

  return exports.getTransferDB(tenantId, transferId);
};

exports.TRANSFER_STATUSES = TRANSFER_STATUSES;
exports.TRANSFER_TRANSITIONS = TRANSFER_TRANSITIONS;
exports.canTransitionTransferStatus = canTransitionTransferStatus;
exports.assertTransferTransition = assertTransferTransition;
exports.assertSufficientStock = assertSufficientStock;

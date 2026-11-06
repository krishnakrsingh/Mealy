/**
 * Stock batches and expiry.
 *
 * A batch is a lot of an item with a single expiry date and a single unit
 * cost. Batches are consumed FEFO (First Expired, First Out): the batch with
 * the earliest expiry date is used first.
 *
 * The pool is loaded lazily so the module stays importable without a database.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/** The lifecycle of a batch. */
const BATCH_STATUSES = ["active", "quarantine", "expired", "consumed", "depleted"];

/**
 * Order batches FEFO (pure).
 *
 * Batches without an expiry date are consumed last (they never expire), the
 * remaining quantity is the tie breaker and finally the id.
 *
 * @param {Array<{id:number, expires_at:string|Date|null, quantity_remaining:number, received_at?:string|Date|null}>} batches
 * @returns {Array} a new, sorted array
 */
function sortBatchesFefo(batches = []) {
  return [...batches].sort((a, b) => {
    const aExp = a.expires_at ? new Date(a.expires_at).getTime() : null;
    const bExp = b.expires_at ? new Date(b.expires_at).getTime() : null;

    if (aExp !== null && bExp !== null && aExp !== bExp) return aExp - bExp;
    if (aExp !== null && bExp === null) return -1;
    if (aExp === null && bExp !== null) return 1;

    const aReceived = a.received_at ? new Date(a.received_at).getTime() : 0;
    const bReceived = b.received_at ? new Date(b.received_at).getTime() : 0;
    if (aReceived !== bReceived) return aReceived - bReceived;

    return Number(a.id) - Number(b.id);
  });
}

/**
 * Allocate a quantity over the batches of an item, FEFO (pure).
 *
 * @param {Array} batches
 * @param {number} quantity the quantity to allocate
 * @returns {{allocations:Array<{batch_id:number, quantity:number}>, allocated:number, shortfall:number}}
 */
function allocateFefo(batches = [], quantity) {
  let remaining = Math.round((Number(quantity) || 0) * 10000) / 10000;
  const allocations = [];

  sortBatchesFefo(batches).forEach((batch) => {
    if (remaining <= 0) return;
    const available = Math.round((Number(batch.quantity_remaining) || 0) * 10000) / 10000;
    if (available <= 0) return;
    if (batch.status && batch.status !== "active") return;

    const take = Math.min(available, remaining);
    allocations.push({ batch_id: batch.id, quantity: take });
    remaining = Math.round((remaining - take) * 10000) / 10000;
  });

  return {
    allocations,
    allocated: Math.round(((Number(quantity) || 0) - remaining) * 10000) / 10000,
    shortfall: remaining,
  };
}

/**
 * List the batches of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { itemId, locationId, status, expiringInDays }
 */
exports.listBatchesDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["b.tenant_id = ?"];
  const params = [tenantId];

  if (filters.itemId) {
    where.push("b.inventory_item_id = ?");
    params.push(filters.itemId);
  }
  if (filters.locationId) {
    where.push("b.location_id = ?");
    params.push(filters.locationId);
  }
  if (filters.status && filters.status !== "all") {
    where.push("b.status = ?");
    params.push(filters.status);
  }
  if (filters.expiringInDays) {
    where.push(
      "b.expires_at IS NOT NULL AND b.expires_at <= DATE_ADD(NOW(), INTERVAL ? DAY) AND b.quantity_remaining > 0"
    );
    params.push(Number(filters.expiringInDays));
  }

  const rows = await query(
    `SELECT b.id, b.inventory_item_id, b.location_id, b.batch_code, b.barcode,
            b.quantity_received, b.quantity_remaining, b.unit_cost, b.received_at,
            b.expires_at, b.status, b.created_at,
            i.title AS item_title, i.unit AS item_unit,
            l.name AS location_name
       FROM stock_batches b
       JOIN inventory_items i ON i.id = b.inventory_item_id AND i.tenant_id = b.tenant_id
       LEFT JOIN locations l ON l.id = b.location_id AND l.tenant_id = b.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY b.expires_at IS NULL, b.expires_at ASC, b.id ASC
      LIMIT 500`,
    params
  );

  return rows;
};

/**
 * A single batch.
 * @param {number} tenantId
 * @param {number} batchId
 */
exports.getBatchDB = async (tenantId, batchId) => {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT b.id, b.inventory_item_id, b.location_id, b.batch_code, b.barcode,
            b.quantity_received, b.quantity_remaining, b.unit_cost, b.received_at,
            b.expires_at, b.status, b.created_at,
            i.title AS item_title, i.unit AS item_unit
       FROM stock_batches b
       JOIN inventory_items i ON i.id = b.inventory_item_id AND i.tenant_id = b.tenant_id
      WHERE b.id = ? AND b.tenant_id = ?`,
    [batchId, tenantId]
  );
  if (!row) throw AppError.notFound("BATCH_NOT_FOUND", "Batch not found");
  return row;
};

/**
 * Create a batch.
 * @param {number} tenantId
 * @param {object} payload
 */
exports.createBatchDB = async (tenantId, payload = {}) => {
  const { query } = db();

  const itemId = Number(payload.inventory_item_id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id is required");
  }

  const quantity = Math.round((Number(payload.quantity) || 0) * 10000) / 10000;
  if (quantity <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "quantity must be greater than zero");
  }

  const [result] = await query(
    `INSERT INTO stock_batches
      (tenant_id, inventory_item_id, location_id, batch_code, barcode, quantity_received,
       quantity_remaining, unit_cost, received_at, expires_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, NOW()), ?, ?)`,
    [
      tenantId,
      itemId,
      payload.location_id || null,
      payload.batch_code || null,
      payload.barcode || null,
      quantity,
      quantity,
      Number(payload.unit_cost) || 0,
      payload.received_at || null,
      payload.expires_at || null,
      BATCH_STATUSES.includes(payload.status) ? payload.status : "active",
    ]
  );

  return exports.getBatchDB(tenantId, result.insertId);
};

/**
 * Update a batch (expiry, location, status).
 * @param {number} tenantId
 * @param {number} batchId
 * @param {object} payload
 */
exports.updateBatchDB = async (tenantId, batchId, payload = {}) => {
  const { query } = db();

  const sets = [];
  const params = [];
  if (payload.batch_code !== undefined) {
    sets.push("batch_code = ?");
    params.push(payload.batch_code || null);
  }
  if (payload.barcode !== undefined) {
    sets.push("barcode = ?");
    params.push(payload.barcode || null);
  }
  if (payload.expires_at !== undefined) {
    sets.push("expires_at = ?");
    params.push(payload.expires_at || null);
  }
  if (payload.location_id !== undefined) {
    sets.push("location_id = ?");
    params.push(payload.location_id || null);
  }
  if (payload.status !== undefined) {
    if (!BATCH_STATUSES.includes(payload.status)) {
      throw AppError.badRequest("VALIDATION_ERROR", `Unknown batch status "${payload.status}"`);
    }
    sets.push("status = ?");
    params.push(payload.status);
  }

  if (!sets.length) return exports.getBatchDB(tenantId, batchId);

  params.push(batchId, tenantId);
  await query(
    `UPDATE stock_batches SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
    params
  );

  return exports.getBatchDB(tenantId, batchId);
};

/**
 * Move a batch to quarantine (it can no longer be consumed) or release it
 * back to `active`.
 *
 * @param {number} tenantId
 * @param {number} batchId
 * @param {string} status "quarantine" | "active" | "expired"
 */
exports.setBatchStatusDB = async (tenantId, batchId, status) => {
  if (!BATCH_STATUSES.includes(status)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown batch status "${status}"`);
  }
  return exports.updateBatchDB(tenantId, batchId, { status });
};

/**
 * The expiry report: what expires soon and what is already expired.
 *
 * @param {number} tenantId
 * @param {object} [options] { days }
 */
exports.getExpiryReportDB = async (tenantId, options = {}) => {
  const { query } = db();
  const days = Math.min(Math.max(Number(options.days) || 30, 1), 365);

  const rows = await query(
    `SELECT b.id, b.batch_code, b.inventory_item_id, b.location_id, b.quantity_remaining,
            b.unit_cost, b.expires_at, b.status,
            i.title AS item_title, i.unit AS item_unit
       FROM stock_batches b
       JOIN inventory_items i ON i.id = b.inventory_item_id AND i.tenant_id = b.tenant_id
      WHERE b.tenant_id = ? AND b.quantity_remaining > 0 AND b.expires_at IS NOT NULL
      ORDER BY b.expires_at ASC`,
    [tenantId]
  );

  const now = Date.now();
  const expiringSoon = [];
  const expired = [];

  rows.forEach((row) => {
    const expiresAt = new Date(row.expires_at).getTime();
    const daysLeft = Math.ceil((expiresAt - now) / 86400000);
    const item = {
      ...row,
      days_left: daysLeft,
      value: Math.round((Number(row.quantity_remaining) || 0) * (Number(row.unit_cost) || 0) * 100) / 100,
    };
    if (daysLeft <= 0) expired.push(item);
    else if (daysLeft <= days) expiringSoon.push(item);
  });

  return {
    days,
    expiring_soon: expiringSoon,
    expired,
    summary: {
      expiring_soon_count: expiringSoon.length,
      expiring_soon_value:
        Math.round(expiringSoon.reduce((sum, item) => sum + item.value, 0) * 100) / 100,
      expired_count: expired.length,
      expired_value:
        Math.round(expired.reduce((sum, item) => sum + item.value, 0) * 100) / 100,
    },
  };
};

/**
 * Mark every batch whose expiry date has passed as expired.
 * @param {number} tenantId
 * @returns {Promise<number>} the number of batches that were expired
 */
exports.expireBatchesDB = async (tenantId) => {
  const { query } = db();
  const rows = await query(
    `UPDATE stock_batches
        SET status = 'expired'
      WHERE tenant_id = ? AND status = 'active' AND expires_at IS NOT NULL AND expires_at <= NOW()`,
    [tenantId]
  );
  return rows?.affectedRows || 0;
};

/**
 * Consume a quantity of an item from its batches, FEFO.
 *
 * @param {number} tenantId
 * @param {object} payload { inventory_item_id, location_id, quantity }
 * @param {string} [username]
 */
exports.consumeBatchesFefoDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = db();

  const itemId = Number(payload.inventory_item_id);
  const quantity = Math.round((Number(payload.quantity) || 0) * 10000) / 10000;

  if (!Number.isInteger(itemId) || itemId <= 0 || quantity <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "A valid inventory item and quantity are required");
  }

  return withTransaction(async (conn) => {
    const [batches] = await conn.query(
      `SELECT id, batch_code, quantity_remaining, unit_cost, expires_at, received_at, status
         FROM stock_batches
        WHERE tenant_id = ? AND inventory_item_id = ?
          ${payload.location_id ? "AND location_id = ?" : ""}
        FOR UPDATE`,
      payload.location_id
        ? [tenantId, itemId, payload.location_id]
        : [tenantId, itemId]
    );

    const { allocations, allocated, shortfall } = allocateFefo(batches, quantity);

    for (const allocation of allocations) {
      const batch = batches.find((row) => Number(row.id) === Number(allocation.batch_id));
      const newRemaining = Math.round(
        ((Number(batch.quantity_remaining) || 0) - allocation.quantity) * 10000
      ) / 10000;
      const status = newRemaining <= 0 ? "depleted" : batch.status;
      await conn.query(
        `UPDATE stock_batches SET quantity_remaining = ?, status = ? WHERE id = ? AND tenant_id = ?`,
        [newRemaining, status, allocation.batch_id, tenantId]
      );
    }

    return { allocations, allocated, shortfall };
  });
};

exports.BATCH_STATUSES = BATCH_STATUSES;
exports.sortBatchesFefo = sortBatchesFefo;
exports.allocateFefo = allocateFefo;

/* -------------------------------------------------------------------------- */
/* Background job                                                               */
/* -------------------------------------------------------------------------- */

/** The name of the recurring expiry job. */
const EXPIRY_JOB_NAME = "inventory.batch-expiry";
const EXPIRY_JOB_INTERVAL_MS = 60 * 60 * 1000; // every hour

/**
 * Expire every batch whose expiry date has passed, for every tenant.
 * @returns {Promise<number>} the number of expired batches
 */
async function expireAllBatches() {
  const { query } = db();
  const tenants = await query(`SELECT id FROM tenants`);
  let expired = 0;
  for (const tenant of tenants) {
    /* eslint-disable-next-line no-await-in-loop */
    expired += await exports.expireBatchesDB(tenant.id);
  }
  return expired;
}

/**
 * Register the recurring expiry job.
 *
 * The scheduler is started lazily by the first caller so the job runs even
 * when the process bootstrap does not start it.
 */
function registerExpiryJob() {
  /* the scheduler (and therefore the pool) is required lazily so this
     module stays importable without a database. */
  let scheduler;
  try {
    /* eslint-disable-next-line global-require */
    scheduler = require("../jobs/scheduler");
  } catch (e) {
    return false;
  }

  scheduler.register(EXPIRY_JOB_NAME, {
    everyMs: EXPIRY_JOB_INTERVAL_MS,
    handler: async () => expireAllBatches(),
    runOnStart: false,
  });

  if (!global.__inventoryExpiryTimer && process.env.NODE_ENV !== "test") {
    const timer = setInterval(() => {
      scheduler.runOnce(EXPIRY_JOB_NAME);
    }, EXPIRY_JOB_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
    global.__inventoryExpiryTimer = timer;
  }

  return true;
}

exports.EXPIRY_JOB_NAME = EXPIRY_JOB_NAME;
exports.expireAllBatches = expireAllBatches;
exports.registerExpiryJob = registerExpiryJob;

/* the job is registered when the module is loaded so the batches expire even
   when the process bootstrap does not start the scheduler. */
registerExpiryJob();

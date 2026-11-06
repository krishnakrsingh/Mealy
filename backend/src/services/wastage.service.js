/**
 * Wastage.
 *
 * A wastage entry always names a reason (`wastage_reasons`). When the
 * reason requires approval the entry starts in `pending_approval` and the
 * stock is only removed once it is approved.
 *
 * Every approved entry:
 *   - removes the quantity from the item and from the location stock,
 *   - writes an `inventory_logs` row of type `WASTAGE` carrying the reason
 *     and the unit cost,
 *   - is available in the wastage analysis report.
 *
 * The pool is loaded lazily so the module stays importable without a database.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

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

/** The wastage categories the platform understands. */
const WASTAGE_CATEGORIES = [
  "spillage",
  "spoilage",
  "over_prep",
  "over_pour",
  "quality",
  "staff_meal",
  "complimentary",
  "other",
];

/**
 * Normalise a wastage reason payload.
 * @param {object} payload
 * @returns {object}
 */
function pickReasonFields(payload = {}) {
  const out = {};
  if (payload.reason !== undefined) out.reason = String(payload.reason).trim();
  if (payload.category !== undefined) {
    const category = String(payload.category);
    out.category = WASTAGE_CATEGORIES.includes(category) ? category : "other";
  }
  if (payload.requires_note !== undefined) out.requires_note = payload.requires_note ? 1 : 0;
  if (payload.requires_approval !== undefined) {
    out.requires_approval = payload.requires_approval ? 1 : 0;
  }
  if (payload.is_active !== undefined) out.is_active = payload.is_active ? 1 : 0;
  return out;
}

/**
 * The wastage entries of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { itemId, reasonId, status, from, to }
 */
exports.listWastageEntriesDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["we.tenant_id = ?"];
  const params = [tenantId];

  if (filters.itemId) {
    where.push("we.inventory_item_id = ?");
    params.push(filters.itemId);
  }
  if (filters.reasonId) {
    where.push("we.reason_id = ?");
    params.push(filters.reasonId);
  }
  if (filters.status && filters.status !== "all") {
    where.push("we.status = ?");
    params.push(filters.status);
  }
  if (filters.from) {
    where.push("we.created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("we.created_at <= ?");
    params.push(filters.to);
  }

  const rows = await query(
    `SELECT we.id, we.inventory_item_id, we.reason_id, we.location_id, we.quantity, we.unit_cost,
            we.total_cost, we.status, we.note, we.approved_by, we.approved_at,
            we.created_by, we.created_at,
            i.title AS item_title, i.unit AS item_unit,
            r.reason AS reason_text, r.category AS reason_category
       FROM wastage_entries we
       JOIN inventory_items i ON i.id = we.inventory_item_id AND i.tenant_id = we.tenant_id
       JOIN wastage_reasons r ON r.id = we.reason_id AND r.tenant_id = we.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY we.id DESC
      LIMIT 300`,
    params
  );

  return rows.map((row) => ({
    ...row,
    total_cost_minor: money.toMinor(row.total_cost),
    total_cost_formatted: money.format(money.toMinor(row.total_cost)),
  }));
};

/**
 * Record a wastage entry.
 *
 * When the reason requires approval the entry is stored as
 * `pending_approval` and no stock is touched until it is approved.
 *
 * @param {number} tenantId
 * @param {object} payload { inventory_item_id, reason_id, quantity, location_id, note }
 * @param {string} [username]
 */
exports.recordWastageDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = db();

  const itemId = Number(payload.inventory_item_id);
  const reasonId = Number(payload.reason_id);
  const quantity = Math.round((Number(payload.quantity) || 0) * 10000) / 10000;

  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id is required");
  }
  if (!Number.isInteger(reasonId) || reasonId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "A wastage reason is required");
  }
  if (quantity <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "quantity must be greater than zero");
  }

  const entryId = await withTransaction(async (conn) => {
    const reasonRows = await conn.query(
      `SELECT id, reason, category, requires_note, requires_approval, is_active
         FROM wastage_reasons
        WHERE id = ? AND tenant_id = ?`,
      [reasonId, tenantId]
    );
    const reason = reasonRows[0];
    if (!reason) throw AppError.notFound("WASTAGE_REASON_NOT_FOUND", "Wastage reason not found");
    if (!reason.is_active) {
      throw AppError.badRequest("WASTAGE_REASON_INACTIVE", "This wastage reason is not active");
    }
    if (reason.requires_note && !String(payload.note || "").trim()) {
      throw AppError.badRequest("NOTE_REQUIRED", "This wastage reason requires a note");
    }

    const itemRows = await conn.query(
      `SELECT id, title, cost_price FROM inventory_items WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [itemId, tenantId]
    );
    if (!itemRows.length) {
      throw AppError.notFound("INVENTORY_ITEM_NOT_FOUND", "Inventory item not found");
    }
    const item = itemRows[0];

    const unitCost = Math.round((Number(item.cost_price) || 0) * 10000) / 10000;
    const totalCost = Math.round(unitCost * quantity * 100) / 100;
    const needsApproval = !!reason.requires_approval;
    const status = needsApproval ? "pending_approval" : "approved";

    const [inserted] = await conn.query(
      `INSERT INTO wastage_entries
        (tenant_id, inventory_item_id, reason_id, location_id, quantity, unit_cost, total_cost,
         status, note, approved_by, approved_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        itemId,
        reasonId,
        payload.location_id || null,
        quantity,
        unitCost,
        totalCost,
        status,
        payload.note || null,
        needsApproval ? null : username,
        needsApproval ? null : new Date(),
        username,
      ]
    );

    if (!needsApproval) {
      await applyWastageToStock(conn, {
        tenantId,
        entryId: inserted.insertId,
        itemId,
        locationId: payload.location_id || null,
        quantity,
        unitCost,
        reasonId,
        note: payload.note || null,
        username,
      });
    }

    return inserted.insertId;
  });

  await audit().record(
    {
      action: audit().ACTIONS.CREATE,
      entity: "wastage_entry",
      entity_id: entryId,
      summary: `Recorded wastage of ${quantity} unit(s)`,
    },
    { tenant_id: tenantId, username }
  );

  events().emit("inventory.wastage_recorded", {
    tenant_id: tenantId,
    wastage_entry_id: entryId,
  });

  return exports.getWastageEntryDB(tenantId, entryId);
};

/**
 * Remove the quantity of an approved wastage entry from the stock.
 * @param {import('mysql2/promise').PoolConnection} conn
 */
async function applyWastageToStock(conn, params) {
  const { tenantId, entryId, itemId, locationId, quantity, unitCost, reasonId, note, username } =
    params;

  await inventory().applyStockDelta(conn, {
    tenantId,
    itemId,
    delta: -quantity,
    type: "WASTAGE",
    log: {
      note: note ? `Wastage: ${note}` : "Wastage",
      createdBy: username,
      locationId: locationId || null,
      reasonId: reasonId || null,
      referenceType: "wastage",
      referenceId: entryId,
      unitCost,
    },
  });

  if (locationId) {
    /* the item may never have been stocked at this location — the item level
       quantity is the authoritative one, the location breakdown follows when
       it exists. */
    await inventory().applyLocationStockDelta(conn, {
      tenantId,
      locationId,
      itemId,
      delta: -quantity,
      skipWhenMissing: true,
    });
  }
}

/**
 * A single wastage entry.
 * @param {number} tenantId
 * @param {number} entryId
 */
exports.getWastageEntryDB = async (tenantId, entryId) => {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT we.id, we.inventory_item_id, we.reason_id, we.location_id, we.quantity, we.unit_cost,
            we.total_cost, we.status, we.note, we.approved_by, we.approved_at,
            we.created_by, we.created_at,
            i.title AS item_title, i.unit AS item_unit,
            r.reason AS reason_text, r.category AS reason_category
       FROM wastage_entries we
       JOIN inventory_items i ON i.id = we.inventory_item_id AND i.tenant_id = we.tenant_id
       JOIN wastage_reasons r ON r.id = we.reason_id AND r.tenant_id = we.tenant_id
      WHERE we.id = ? AND we.tenant_id = ?`,
    [entryId, tenantId]
  );
  if (!row) throw AppError.notFound("WASTAGE_ENTRY_NOT_FOUND", "Wastage entry not found");
  return {
    ...row,
    total_cost_minor: money.toMinor(row.total_cost),
    total_cost_formatted: money.format(money.toMinor(row.total_cost)),
  };
};

/**
 * Approve a pending wastage entry: the stock is removed now.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {string} [username]
 */
exports.approveWastageDB = async (tenantId, entryId, username = null) => {
  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT id, inventory_item_id, reason_id, location_id, quantity, unit_cost, status
         FROM wastage_entries
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE`,
      [entryId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("WASTAGE_ENTRY_NOT_FOUND", "Wastage entry not found");
    const entry = rows[0];
    if (entry.status !== "pending_approval") {
      throw AppError.conflict(
        "WASTAGE_NOT_PENDING",
        "Only a wastage entry waiting for approval can be approved"
      );
    }

    await applyWastageToStock(conn, {
      tenantId,
      entryId,
      itemId: entry.inventory_item_id,
      locationId: entry.location_id,
      quantity: Number(entry.quantity) || 0,
      unitCost: Number(entry.unit_cost) || 0,
      reasonId: entry.reason_id,
      note: null,
      username,
    });

    await conn.query(
      `UPDATE wastage_entries
          SET status = 'approved', approved_by = ?, approved_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [username, entryId, tenantId]
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.APPROVAL,
      entity: "wastage_entry",
      entity_id: entryId,
      summary: "Approved wastage entry",
    },
    { tenant_id: tenantId, username }
  );

  return exports.getWastageEntryDB(tenantId, entryId);
};

/**
 * Reject a pending wastage entry: the stock is untouched.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {string} [username]
 */
exports.rejectWastageDB = async (tenantId, entryId, username = null) => {
  const { query } = db();
  const rows = await query(
    `SELECT id, status FROM wastage_entries WHERE id = ? AND tenant_id = ?`,
    [entryId, tenantId]
  );
  if (!rows.length) throw AppError.notFound("WASTAGE_ENTRY_NOT_FOUND", "Wastage entry not found");
  if (rows[0].status !== "pending_approval") {
    throw AppError.conflict(
      "WASTAGE_NOT_PENDING",
      "Only a wastage entry waiting for approval can be rejected"
    );
  }
  await query(
    `UPDATE wastage_entries SET status = 'rejected', approved_by = ?, approved_at = NOW() WHERE id = ? AND tenant_id = ?`,
    [username, entryId, tenantId]
  );
  return exports.getWastageEntryDB(tenantId, entryId);
};

/* -------------------------------------------------------------------------- */
/* Reasons                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The wastage reasons of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { includeInactive }
 */
exports.listWastageReasonsDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (!filters.includeInactive) where.push("is_active = 1");

  const rows = await query(
    `SELECT id, reason, category, requires_note, requires_approval, is_active
       FROM wastage_reasons
      WHERE ${where.join(" AND ")}
      ORDER BY category ASC, reason ASC`,
    params
  );

  return rows.map((row) => ({
    ...row,
    requires_note: !!row.requires_note,
    requires_approval: !!row.requires_approval,
    is_active: !!row.is_active,
  }));
};

/**
 * Create a wastage reason.
 * @param {number} tenantId
 * @param {object} payload
 */
exports.createWastageReasonDB = async (tenantId, payload = {}) => {
  const { query } = db();
  const fields = pickReasonFields(payload);

  if (!fields.reason) {
    throw AppError.badRequest("VALIDATION_ERROR", "The reason text is required");
  }

  const [result] = await query(
    `INSERT INTO wastage_reasons (tenant_id, reason, category, requires_note, requires_approval, is_active)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      fields.reason,
      fields.category || "other",
      fields.requires_note || 0,
      fields.requires_approval || 0,
      fields.is_active === undefined ? 1 : fields.is_active,
    ]
  );

  return { id: result.insertId, ...fields };
};

/**
 * Update a wastage reason.
 * @param {number} tenantId
 * @param {number} reasonId
 * @param {object} payload
 */
exports.updateWastageReasonDB = async (tenantId, reasonId, payload = {}) => {
  const { query, queryOne } = db();
  const fields = pickReasonFields(payload);

  const existing = await queryOne(
    `SELECT id FROM wastage_reasons WHERE id = ? AND tenant_id = ?`,
    [reasonId, tenantId]
  );
  if (!existing) throw AppError.notFound("WASTAGE_REASON_NOT_FOUND", "Wastage reason not found");

  const keys = Object.keys(fields);
  if (keys.length) {
    const sets = keys.map((column) => `${column} = ?`);
    await query(
      `UPDATE wastage_reasons SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...Object.values(fields), reasonId, tenantId]
    );
  }

  const updated = await queryOne(
    `SELECT id, reason, category, requires_note, requires_approval, is_active
       FROM wastage_reasons
      WHERE id = ? AND tenant_id = ?`,
    [reasonId, tenantId]
  );
  return {
    ...updated,
    requires_note: !!updated.requires_note,
    requires_approval: !!updated.requires_approval,
    is_active: !!updated.is_active,
  };
};

/**
 * Deactivate a wastage reason (soft delete — the historic entries keep it).
 * @param {number} tenantId
 * @param {number} reasonId
 */
exports.deleteWastageReasonDB = async (tenantId, reasonId) => {
  const { query } = db();
  await query(
    `UPDATE wastage_reasons SET is_active = 0 WHERE id = ? AND tenant_id = ?`,
    [reasonId, tenantId]
  );
  return true;
};

/* -------------------------------------------------------------------------- */
/* Analysis                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The wastage analysis report: the cost of the wastage grouped by reason,
 * category and item over a period.
 *
 * @param {number} tenantId
 * @param {object} [filters] { from, to, itemId }
 */
exports.getWastageAnalysisDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["we.tenant_id = ?", "we.status = 'approved'"];
  const params = [tenantId];

  if (filters.from) {
    where.push("we.created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("we.created_at <= ?");
    params.push(filters.to);
  }
  if (filters.itemId) {
    where.push("we.inventory_item_id = ?");
    params.push(filters.itemId);
  }

  const rows = await query(
    `SELECT we.id, we.inventory_item_id, we.reason_id, we.quantity, we.unit_cost, we.total_cost,
            we.created_at,
            i.title AS item_title, i.unit AS item_unit,
            r.reason AS reason_text, r.category AS reason_category
       FROM wastage_entries we
       JOIN inventory_items i ON i.id = we.inventory_item_id AND i.tenant_id = we.tenant_id
       JOIN wastage_reasons r ON r.id = we.reason_id AND r.tenant_id = we.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY we.id DESC
      LIMIT 1000`,
    params
  );

  const byReason = new Map();
  const byCategory = new Map();
  const byItem = new Map();
  let totalQuantity = 0;
  let totalCost = 0;

  rows.forEach((row) => {
    const cost = Number(row.total_cost) || 0;
    const qty = Number(row.quantity) || 0;
    totalQuantity += qty;
    totalCost += cost;

    const reasonKey = String(row.reason_id);
    if (!byReason.has(reasonKey)) {
      byReason.set(reasonKey, {
        reason_id: row.reason_id,
        reason: row.reason_text,
        quantity: 0,
        cost: 0,
        entries: 0,
      });
    }
    const reason = byReason.get(reasonKey);
    reason.quantity += qty;
    reason.cost += cost;
    reason.entries += 1;

    const categoryKey = String(row.reason_category);
    if (!byCategory.has(categoryKey)) {
      byCategory.set(categoryKey, {
        category: row.reason_category,
        quantity: 0,
        cost: 0,
        entries: 0,
      });
    }
    const category = byCategory.get(categoryKey);
    category.quantity += qty;
    category.cost += cost;
    category.entries += 1;

    const itemKey = String(row.inventory_item_id);
    if (!byItem.has(itemKey)) {
      byItem.set(itemKey, {
        inventory_item_id: row.inventory_item_id,
        item_title: row.item_title,
        unit: row.item_unit,
        quantity: 0,
        cost: 0,
        entries: 0,
      });
    }
    const item = byItem.get(itemKey);
    item.quantity += qty;
    item.cost += cost;
    item.entries += 1;
  });

  const round = (value) => Math.round(value * 100) / 100;
  const decorate = (list) =>
    list.map((entry) => ({
      ...entry,
      quantity: round(entry.quantity),
      cost: round(entry.cost),
      cost_minor: money.toMinor(round(entry.cost)),
      cost_formatted: money.format(money.toMinor(round(entry.cost))),
    }));

  const byReasonList = decorate([...byReason.values()]).sort((a, b) => b.cost - a.cost);
  const byCategoryList = decorate([...byCategory.values()]).sort((a, b) => b.cost - a.cost);
  const byItemList = decorate([...byItem.values()]).sort((a, b) => b.cost - a.cost);

  return {
    total_entries: rows.length,
    total_quantity: round(totalQuantity),
    total_cost: round(totalCost),
    total_cost_minor: money.toMinor(round(totalCost)),
    total_cost_formatted: money.format(money.toMinor(round(totalCost))),
    by_reason: byReasonList,
    by_category: byCategoryList,
    by_item: byItemList,
    top_reason: byReasonList[0] || null,
    top_item: byItemList[0] || null,
  };
};

exports.WASTAGE_CATEGORIES = WASTAGE_CATEGORIES;
exports.pickReasonFields = pickReasonFields;

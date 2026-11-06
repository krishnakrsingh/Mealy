/**
 * Floors: CRUD and ordering.
 *
 * A floor groups the tables of an outlet and carries the waiter roster.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/**
 * List the floors of a tenant.
 * @param {number} tenantId
 * @param {{outletId?:number, includeInactive?:boolean}} [filters]
 */
async function listFloors(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.outletId) {
    where.push("outlet_id = ?");
    params.push(filters.outletId);
  }
  if (!filters.includeInactive) where.push("is_active = 1");

  const floors = await query(
    `SELECT id, tenant_id, outlet_id, name, sort_order, is_active, created_at
       FROM floors
      WHERE ${where.join(" AND ")}
      ORDER BY sort_order ASC, id ASC`,
    params
  );

  if (!floors.length) return floors;

  const counts = await query(
    `SELECT floor_id,
            COUNT(*) AS table_count,
            COALESCE(SUM(seating_capacity), 0) AS seats
       FROM store_tables
      WHERE tenant_id = ? AND is_active = 1 AND floor_id IS NOT NULL
      GROUP BY floor_id`,
    [tenantId]
  );
  const countMap = new Map(counts.map((row) => [Number(row.floor_id), row]));

  return floors.map((floor) => {
    const count = countMap.get(Number(floor.id));
    return {
      ...floor,
      id: Number(floor.id),
      outlet_id: floor.outlet_id === null ? null : Number(floor.outlet_id),
      sort_order: Number(floor.sort_order || 0),
      is_active: Number(floor.is_active ?? 1),
      table_count: count ? Number(count.table_count) : 0,
      seats: count ? Number(count.seats) : 0,
    };
  });
}

/**
 * @param {number} tenantId
 * @param {number} floorId
 */
async function getFloor(tenantId, floorId) {
  const row = await queryOne(
    `SELECT id, tenant_id, outlet_id, name, sort_order, is_active, created_at
       FROM floors WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [floorId, tenantId]
  );
  if (!row) throw AppError.notFound("FLOOR_NOT_FOUND", "Floor not found");

  const count = await queryOne(
    `SELECT COUNT(*) AS table_count FROM store_tables
      WHERE tenant_id = ? AND floor_id = ? AND is_active = 1`,
    [tenantId, floorId]
  );

  return {
    ...row,
    id: Number(row.id),
    outlet_id: row.outlet_id === null ? null : Number(row.outlet_id),
    sort_order: Number(row.sort_order || 0),
    is_active: Number(row.is_active ?? 1),
    table_count: Number(count?.table_count || 0),
  };
}

/**
 * Create a floor.
 * @param {number} tenantId
 * @param {{name:string, outlet_id?:number, sort_order?:number, is_active?:boolean}} payload
 */
async function createFloor(tenantId, payload = {}) {
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("FLOOR_NAME_REQUIRED", "Floor name is required");

  const sortOrder =
    payload.sort_order === undefined || payload.sort_order === null
      ? await nextSortOrder(tenantId)
      : Number(payload.sort_order);

  const result = await query(
    `INSERT INTO floors (tenant_id, outlet_id, name, sort_order, is_active)
     VALUES (?, ?, ?, ?, ?)`,
    [
      tenantId,
      payload.outlet_id ?? null,
      name,
      sortOrder,
      payload.is_active === false ? 0 : 1,
    ]
  );

  events.emit("floor.created", { tenant_id: tenantId, floor_id: Number(result.insertId) });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "floor",
      entity_id: Number(result.insertId),
      summary: `Floor ${name} created`,
    },
    { tenant_id: tenantId }
  );

  return getFloor(tenantId, result.insertId);
}

/**
 * Update a floor.
 * @param {number} tenantId
 * @param {number} floorId
 * @param {object} payload
 */
async function updateFloor(tenantId, floorId, payload = {}) {
  await getFloor(tenantId, floorId);

  const sets = [];
  const params = [];

  if (payload.name !== undefined) {
    const name = String(payload.name || "").trim();
    if (!name) throw AppError.badRequest("FLOOR_NAME_REQUIRED", "Floor name is required");
    sets.push("name = ?");
    params.push(name);
  }
  if (payload.outlet_id !== undefined) {
    sets.push("outlet_id = ?");
    params.push(payload.outlet_id);
  }
  if (payload.sort_order !== undefined) {
    sets.push("sort_order = ?");
    params.push(Number(payload.sort_order));
  }
  if (payload.is_active !== undefined) {
    sets.push("is_active = ?");
    params.push(payload.is_active ? 1 : 0);
  }

  if (!sets.length) return getFloor(tenantId, floorId);

  await query(
    `UPDATE floors SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
    [...params, floorId, tenantId]
  );

  events.emit("floor.updated", { tenant_id: tenantId, floor_id: Number(floorId) });
  return getFloor(tenantId, floorId);
}

/**
 * Delete a floor. A floor that still holds tables is only deactivated.
 * @param {number} tenantId
 * @param {number} floorId
 */
async function deleteFloor(tenantId, floorId) {
  const floor = await getFloor(tenantId, floorId);

  const count = await queryOne(
    "SELECT COUNT(*) AS c FROM store_tables WHERE tenant_id = ? AND floor_id = ?",
    [tenantId, floorId]
  );

  if (Number(count?.c || 0) > 0) {
    await query("UPDATE floors SET is_active = 0 WHERE id = ? AND tenant_id = ?", [
      floorId,
      tenantId,
    ]);
    events.emit("floor.deactivated", { tenant_id: tenantId, floor_id: Number(floorId) });
    return { id: Number(floorId), is_active: 0, deactivated: true };
  }

  await query("DELETE FROM floors WHERE id = ? AND tenant_id = ?", [floorId, tenantId]);
  events.emit("floor.deleted", { tenant_id: tenantId, floor_id: Number(floorId) });
  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "floor",
      entity_id: Number(floorId),
      summary: `Floor ${floor.name} deleted`,
    },
    { tenant_id: tenantId }
  );
  return { id: Number(floorId), deleted: true };
}

/**
 * Reorder the floors. The array holds the floor ids in their new order.
 * @param {number} tenantId
 * @param {number[]} orderedIds
 */
async function reorderFloors(tenantId, orderedIds = []) {
  const ids = Array.from(new Set((orderedIds || []).map(Number).filter(Boolean)));
  if (!ids.length) throw AppError.badRequest("FLOOR_ORDER_REQUIRED", "A floor order is required");

  const owned = await query("SELECT id FROM floors WHERE tenant_id = ?", [tenantId]);
  const ownedIds = new Set(owned.map((row) => Number(row.id)));

  for (const id of ids) {
    if (!ownedIds.has(id)) {
      throw AppError.badRequest("FLOOR_NOT_FOUND", "Floor not found");
    }
  }

  await withTransaction(async (conn) => {
    let position = 10;
    for (const id of ids) {
      await conn.query(
        "UPDATE floors SET sort_order = ? WHERE id = ? AND tenant_id = ?",
        [position, id, tenantId]
      );
      position += 10;
    }
  });

  events.emit("floor.reordered", { tenant_id: tenantId, count: ids.length });
  return listFloors(tenantId, { includeInactive: true });
}

/**
 * The sort order of the next floor.
 * @param {number} tenantId
 */
async function nextSortOrder(tenantId) {
  const row = await queryOne(
    "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM floors WHERE tenant_id = ?",
    [tenantId]
  );
  return Number(row?.max_order || 0) + 10;
}

module.exports = {
  listFloors,
  getFloor,
  createFloor,
  updateFloor,
  deleteFloor,
  reorderFloors,
  nextSortOrder,
};

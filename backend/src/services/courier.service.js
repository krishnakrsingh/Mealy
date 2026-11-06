/**
 * Couriers: the delivery staff of a tenant.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/** The vehicle types. */
const VEHICLE_TYPES = ["bike", "scooter", "car", "bicycle", "foot", "other"];

/**
 * Normalise a courier row.
 * @param {object} row
 */
function decorateCourier(row) {
  if (!row) return row;
  return {
    ...row,
    id: Number(row.id),
    is_available: Number(row.is_available ?? 0),
    is_active: Number(row.is_active ?? 1),
  };
}

/**
 * List the couriers of a tenant.
 * @param {number} tenantId
 * @param {{includeInactive?:boolean, onlyAvailable?:boolean}} [filters]
 */
async function listCouriers(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (!filters.includeInactive) where.push("is_active = 1");
  if (filters.onlyAvailable) where.push("is_available = 1");

  const rows = await query(
    `SELECT id, username, name, phone, email, vehicle_type, vehicle_number,
            is_available, is_active, notes, created_at
       FROM couriers
      WHERE ${where.join(" AND ")}
      ORDER BY is_available DESC, name ASC`,
    params
  );

  return rows.map(decorateCourier);
}

/**
 * @param {number} tenantId
 * @param {number} courierId
 */
async function getCourier(tenantId, courierId) {
  const row = await queryOne(
    `SELECT id, username, name, phone, email, vehicle_type, vehicle_number,
            is_available, is_active, notes, created_at
       FROM couriers
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [courierId, tenantId]
  );
  if (!row) throw AppError.notFound("COURIER_NOT_FOUND", "Courier not found");
  return decorateCourier(row);
}

/**
 * Create a courier.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createCourier(tenantId, payload = {}) {
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("COURIER_NAME_REQUIRED", "A courier name is required");

  const vehicleType = String(payload.vehicle_type || "bike").toLowerCase();
  if (!VEHICLE_TYPES.includes(vehicleType)) {
    throw AppError.badRequest("INVALID_VEHICLE_TYPE", "Unknown vehicle type");
  }

  const result = await query(
    `INSERT INTO couriers
       (tenant_id, username, name, phone, email, vehicle_type, vehicle_number,
        is_available, is_active, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      payload.username ?? null,
      name,
      payload.phone ?? null,
      payload.email ?? null,
      vehicleType,
      payload.vehicle_number ?? null,
      payload.is_available === false ? 0 : 1,
      payload.is_active === false ? 0 : 1,
      payload.notes ?? null,
    ]
  );

  events.emit("courier.created", {
    tenant_id: tenantId,
    courier_id: Number(result.insertId),
  });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "courier",
      entity_id: Number(result.insertId),
      summary: `Courier ${name} added`,
    },
    { tenant_id: tenantId }
  );

  return getCourier(tenantId, result.insertId);
}

/**
 * Update a courier.
 * @param {number} tenantId
 * @param {number} courierId
 * @param {object} payload
 */
async function updateCourier(tenantId, courierId, payload = {}) {
  await getCourier(tenantId, courierId);

  const sets = [];
  const params = [];

  const push = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (payload.name !== undefined) push("name", String(payload.name).trim());
  if (payload.phone !== undefined) push("phone", payload.phone);
  if (payload.email !== undefined) push("email", payload.email);
  if (payload.vehicle_type !== undefined) {
    const vehicleType = String(payload.vehicle_type).toLowerCase();
    if (!VEHICLE_TYPES.includes(vehicleType)) {
      throw AppError.badRequest("INVALID_VEHICLE_TYPE", "Unknown vehicle type");
    }
    push("vehicle_type", vehicleType);
  }
  if (payload.vehicle_number !== undefined) push("vehicle_number", payload.vehicle_number);
  if (payload.is_available !== undefined) push("is_available", payload.is_available ? 1 : 0);
  if (payload.is_active !== undefined) push("is_active", payload.is_active ? 1 : 0);
  if (payload.notes !== undefined) push("notes", payload.notes);

  if (sets.length) {
    await query(
      `UPDATE couriers SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, courierId, tenantId]
    );
  }

  return getCourier(tenantId, courierId);
}

/**
 * Deactivate a courier.
 * @param {number} tenantId
 * @param {number} courierId
 */
async function deleteCourier(tenantId, courierId) {
  await getCourier(tenantId, courierId);

  const active = await queryOne(
    `SELECT COUNT(*) AS c FROM delivery_orders
      WHERE tenant_id = ? AND courier_id = ? AND status IN ('accepted','rider_assigned','on_the_way')`,
    [tenantId, courierId]
  );
  if (Number(active?.c || 0) > 0) {
    throw AppError.conflict(
      "COURIER_HAS_JOBS",
      "This courier still has deliveries in progress"
    );
  }

  await query(
    "UPDATE couriers SET is_active = 0, is_available = 0 WHERE id = ? AND tenant_id = ?",
    [courierId, tenantId]
  );
  events.emit("courier.deactivated", {
    tenant_id: tenantId,
    courier_id: Number(courierId),
  });
  return { id: Number(courierId), is_active: 0 };
}

/**
 * Flag a courier as available (or not).
 * @param {number} tenantId
 * @param {number} courierId
 * @param {boolean} isAvailable
 */
async function setAvailability(tenantId, courierId, isAvailable) {
  await getCourier(tenantId, courierId);
  await query(
    "UPDATE couriers SET is_available = ? WHERE id = ? AND tenant_id = ?",
    [isAvailable ? 1 : 0, courierId, tenantId]
  );
  events.emit("courier.availability_changed", {
    tenant_id: tenantId,
    courier_id: Number(courierId),
    is_available: Boolean(isAvailable),
  });
  return getCourier(tenantId, courierId);
}

/**
 * The jobs a courier may pick up: the unassigned deliveries and the ones that
 * are already assigned to that courier.
 *
 * @param {number} tenantId
 * @param {number} [courierId]
 */
async function listAvailableJobs(tenantId, courierId = null) {
  const where = ["tenant_id = ?", "status IN ('pending','accepted','rider_assigned')"];
  const params = [tenantId];

  if (courierId) {
    where.push("(courier_id IS NULL OR courier_id = ?)");
    params.push(Number(courierId));
  }

  const rows = await query(
    `SELECT id, order_id, channel, aggregator, customer_name, customer_phone,
            address_line1, address_line2, city, pincode, latitude, longitude,
            delivery_fee, status, courier_id, eta_minutes, created_at
       FROM delivery_orders
      WHERE ${where.join(" AND ")}
      ORDER BY created_at ASC
      LIMIT 100`,
    params
  );

  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    order_id: row.order_id === null ? null : Number(row.order_id),
    courier_id: row.courier_id === null ? null : Number(row.courier_id),
    delivery_fee_minor: Math.round(Number(row.delivery_fee || 0) * 100),
  }));
}

/**
 * The deliveries a courier is currently responsible for.
 * @param {number} tenantId
 * @param {number} courierId
 */
async function listCourierDeliveries(tenantId, courierId) {
  await getCourier(tenantId, courierId);
  return query(
    `SELECT id, order_id, status, customer_name, customer_phone, address_line1, city,
            pincode, latitude, longitude, eta_minutes, delivered_at, created_at
       FROM delivery_orders
      WHERE tenant_id = ? AND courier_id = ?
        AND status IN ('accepted','rider_assigned','on_the_way')
      ORDER BY created_at ASC`,
    [tenantId, courierId]
  );
}

module.exports = {
  VEHICLE_TYPES,
  decorateCourier,
  listCouriers,
  getCourier,
  createCourier,
  updateCourier,
  deleteCourier,
  setAvailability,
  listAvailableJobs,
  listCourierDeliveries,
};

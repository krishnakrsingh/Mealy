/**
 * Reservation slots: the capacity of a booking window.
 *
 * The capacity of a slot is derived from the tables that can be booked:
 *
 *     capacity  = sum(seating capacity of the reservable tables)
 *                 - seats of the tables reserved for walk-ins
 *     available = capacity - seats already booked
 *
 * The derivation is pure so it can be unit tested without MySQL.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const events = require("./events.service");

/** Statuses of a reservation that holds seats. */
const SEAT_HOLDING_STATUSES = ["pending", "confirmed", "seated"];

/**
 * Build the list of slot times between two times.
 * @param {string} startTime "HH:MM" or "HH:MM:SS"
 * @param {string} endTime
 * @param {number} intervalMinutes
 * @returns {string[]} "HH:MM:SS" strings
 */
function buildSlotTimes(startTime = "12:00", endTime = "23:00", intervalMinutes = 30) {
  const toMinutes = (value) => {
    const parts = String(value || "")
      .split(":")
      .map((p) => Number(p));
    const hours = Number.isFinite(parts[0]) ? parts[0] : 0;
    const minutes = Number.isFinite(parts[1]) ? parts[1] : 0;
    return hours * 60 + minutes;
  };

  const from = toMinutes(startTime);
  const to = toMinutes(endTime);
  const step = Math.max(5, Number(intervalMinutes) || 30);

  const times = [];
  for (let minute = from; minute <= to; minute += step) {
    const hours = Math.floor(minute / 60) % 24;
    const mins = minute % 60;
    times.push(
      `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:00`
    );
  }
  return times;
}

/**
 * Compute the capacity of a slot.
 * @param {object} input
 * @param {Array<{seating_capacity:number, reserved_for_walkins?:number}>} [input.tables]
 * @param {number} [input.reservedForWalkins] seats taken by walk-in tables
 * @param {number} [input.bookedSeats]
 * @param {number} [input.blockedCapacity] seats blocked manually
 * @returns {{capacity:number, booked:number, available:number}}
 */
function computeSlotCapacity({
  tables = [],
  reservedForWalkins = 0,
  bookedSeats = 0,
  blockedCapacity = 0,
} = {}) {
  let total = 0;
  let walkIn = 0;

  for (const table of tables) {
    const seats = Number(table.seating_capacity || 0);
    total += seats;
    if (Number(table.reserved_for_walkins || 0) === 1) walkIn += seats;
  }

  walkIn += Number(reservedForWalkins || 0);
  const reservable = Math.max(0, total - walkIn);

  const capacity = Math.max(0, reservable - Math.max(0, Number(blockedCapacity || 0)));
  const booked = Math.max(0, Number(bookedSeats || 0));

  return { capacity, booked, available: Math.max(0, capacity - booked) };
}

/**
 * Would a booking of `requestedSeats` exceed the capacity of a slot?
 * @param {{capacity:number, booked:number, available?:number, requestedSeats:number}} input
 * @returns {boolean}
 */
function isOverbooked({ capacity = 0, booked = 0, available, requestedSeats = 0 } = {}) {
  const free = available === undefined ? Math.max(0, capacity - booked) : available;
  return Number(requestedSeats || 0) > free;
}

/**
 * The first slot that can take a party.
 * @param {Array<object>} slots
 * @param {{partySize:number, fromDate?:string, fromTime?:string}} options
 * @returns {object|null}
 */
function findNextAvailableSlot(slots = [], { partySize = 2, fromDate = null, fromTime = null } = {}) {
  const party = Number(partySize || 1);

  const candidates = slots
    .filter((slot) => {
      if (slot.is_blocked) return false;
      if (Number(slot.capacity || 0) <= 0) return false;
      if (fromDate && String(slot.booking_date) < String(fromDate)) return false;
      if (
        fromTime &&
        String(slot.booking_date) === String(fromDate) &&
        String(slot.slot_time) <= String(fromTime)
      ) {
        return false;
      }
      const available = Number(slot.available ?? Math.max(0, slot.capacity - slot.booked));
      return available >= party;
    })
    .sort((a, b) => {
      const dateCompare = String(a.booking_date).localeCompare(String(b.booking_date));
      if (dateCompare !== 0) return dateCompare;
      return String(a.slot_time).localeCompare(String(b.slot_time));
    });

  return candidates.length ? candidates[0] : null;
}

/**
 * The reservable tables of an outlet (or of every outlet when omitted).
 * @param {number} tenantId
 * @param {number|null} [outletId]
 */
async function getReservableTables(tenantId, outletId = null) {
  const where = ["tenant_id = ?", "is_active = 1"];
  const params = [tenantId];
  if (outletId) {
    where.push("outlet_id = ?");
    params.push(outletId);
  }
  return query(
    `SELECT id, outlet_id, floor_id, seating_capacity, reserved_for_walkins, status
       FROM store_tables
      WHERE ${where.join(" AND ")}`,
    params
  );
}

/**
 * The seats already booked in a slot.
 * @param {number} tenantId
 * @param {number|null} outletId
 * @param {string} bookingDate "YYYY-MM-DD"
 * @param {string} slotTime "HH:MM:SS"
 */
async function getBookedSeats(tenantId, outletId, bookingDate, slotTime) {
  const placeholders = SEAT_HOLDING_STATUSES.map(() => "?").join(",");
  let outletClause = "";
  const params = [tenantId, bookingDate, slotTime, ...SEAT_HOLDING_STATUSES];
  if (outletId) {
    outletClause = " AND outlet_id = ?";
    params.push(outletId);
  }

  const row = await queryOne(
    `SELECT COALESCE(SUM(people_count), 0) AS booked
       FROM reservations
      WHERE tenant_id = ?
        AND booking_date = ?
        AND booking_time = ?
        AND status IN (${placeholders})
        ${outletClause}`,
    params
  );
  return Number(row?.booked || 0);
}

/**
 * Create (or refresh) the slots of a date.
 *
 * @param {number} tenantId
 * @param {{outlet_id?:number, booking_date:string, slot_times?:string[], start_time?:string, end_time?:string, interval_minutes?:number}} payload
 */
async function ensureSlots(tenantId, payload = {}) {
  const bookingDate = payload.booking_date;
  if (!bookingDate) throw AppError.badRequest("SLOT_DATE_REQUIRED", "A booking date is required");

  const outletId = payload.outlet_id ?? null;
  const slotTimes =
    payload.slot_times && payload.slot_times.length
      ? payload.slot_times
      : buildSlotTimes(
          payload.start_time || "12:00",
          payload.end_time || "23:00",
          payload.interval_minutes || 30
        );

  const tables = await getReservableTables(tenantId, outletId);
  const { capacity } = computeSlotCapacity({ tables });

  await withTransaction(async (conn) => {
    for (const slotTime of slotTimes) {
      await conn.query(
        `INSERT INTO reservation_slots
           (tenant_id, outlet_id, booking_date, slot_time, capacity, booked, is_blocked)
         VALUES (?, ?, ?, ?, ?, 0, 0)
         ON DUPLICATE KEY UPDATE capacity = VALUES(capacity)`,
        [tenantId, outletId, bookingDate, slotTime, capacity]
      );
    }
  });

  events.emit("reservation.slots_ensured", {
    tenant_id: tenantId,
    booking_date: bookingDate,
    slots: slotTimes.length,
  });

  return listSlots(tenantId, { outlet_id: outletId, from: bookingDate, to: bookingDate });
}

/**
 * List the slots of a period with their live availability.
 * @param {number} tenantId
 * @param {{outlet_id?:number, from?:string, to?:string}} [filters]
 */
async function listSlots(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.outlet_id) {
    where.push("outlet_id = ?");
    params.push(filters.outlet_id);
  }
  if (filters.from) {
    where.push("booking_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("booking_date <= ?");
    params.push(filters.to);
  }

  const slots = await query(
    `SELECT id, outlet_id, booking_date, slot_time, capacity, booked, is_blocked, label
       FROM reservation_slots
      WHERE ${where.join(" AND ")}
      ORDER BY booking_date ASC, slot_time ASC`,
    params
  );

  return slots.map((slot) => ({
    ...slot,
    id: Number(slot.id),
    capacity: Number(slot.capacity || 0),
    booked: Number(slot.booked || 0),
    is_blocked: Number(slot.is_blocked || 0),
    available: Math.max(0, Number(slot.capacity || 0) - Number(slot.booked || 0)),
  }));
}

/**
 * A single slot with its live availability.
 * @param {number} tenantId
 * @param {number} slotId
 */
async function getSlot(tenantId, slotId) {
  const slot = await queryOne(
    `SELECT id, outlet_id, booking_date, slot_time, capacity, booked, is_blocked, label
       FROM reservation_slots WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [slotId, tenantId]
  );
  if (!slot) throw AppError.notFound("SLOT_NOT_FOUND", "Slot not found");

  const bookedSeats = await getBookedSeats(
    tenantId,
    slot.outlet_id,
    String(slot.booking_date).slice(0, 10),
    String(slot.slot_time).slice(0, 8)
  );

  const booked = Number(slot.booked || 0);

  return {
    ...slot,
    id: Number(slot.id),
    capacity: Number(slot.capacity || 0),
    booked: Math.max(booked, bookedSeats),
    booked_from_reservations: bookedSeats,
    is_blocked: Number(slot.is_blocked || 0),
    available: Math.max(0, Number(slot.capacity || 0) - Math.max(booked, bookedSeats)),
  };
}

/**
 * Find (or create) the slot row of a booking window and lock it.
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tenantId
 * @param {{outlet_id?:number, booking_date:string, slot_time:string}} payload
 */
async function ensureSlotRow(conn, tenantId, { outlet_id = null, booking_date, slot_time }) {
  const [rows] = await conn.query(
    `SELECT id, capacity, booked, is_blocked FROM reservation_slots
      WHERE tenant_id = ? AND booking_date = ? AND slot_time = ?
        AND (outlet_id <=> ?)
      LIMIT 1
      FOR UPDATE`,
    [tenantId, booking_date, slot_time, outlet_id]
  );

  if (rows.length) return rows[0];

  const tables = await getReservableTables(tenantId, outlet_id);
  const { capacity } = computeSlotCapacity({ tables });

  const [created] = await conn.query(
    `INSERT INTO reservation_slots (tenant_id, outlet_id, booking_date, slot_time, capacity, booked, is_blocked)
     VALUES (?, ?, ?, ?, ?, 0, 0)`,
    [tenantId, outlet_id, booking_date, slot_time, capacity]
  );

  return {
    id: Number(created.insertId),
    capacity,
    booked: 0,
    is_blocked: 0,
  };
}

/**
 * Hold seats for a booking. The slot row is locked so two concurrent bookings
 * can never take the same seat.
 *
 * @param {number} tenantId
 * @param {{outlet_id?:number, booking_date:string, slot_time:string, seats:number, exclude_reservation_id?:number}} payload
 */
async function reserveBookingSeats(tenantId, payload = {}) {
  const seats = Math.max(0, Number(payload.seats || 0));
  const { booking_date, slot_time } = payload;
  if (!booking_date || !slot_time) {
    throw AppError.badRequest("SLOT_REQUIRED", "A booking date and time are required");
  }

  return withTransaction(async (conn) => {
    const slot = await ensureSlotRow(conn, tenantId, {
      outlet_id: payload.outlet_id ?? null,
      booking_date,
      slot_time,
    });

    if (Number(slot.is_blocked) === 1) {
      throw AppError.conflict("SLOT_BLOCKED", "This slot is blocked");
    }

    const exclude = payload.exclude_reservation_id ? Number(payload.exclude_reservation_id) : 0;
    const placeholders = SEAT_HOLDING_STATUSES.map(() => "?").join(",");
    const [derivedRows] = await conn.query(
      `SELECT COALESCE(SUM(people_count), 0) AS booked
         FROM reservations
        WHERE tenant_id = ?
          AND booking_date = ?
          AND booking_time = ?
          AND status IN (${placeholders})
          AND id <> ?`,
      [tenantId, booking_date, slot_time, ...SEAT_HOLDING_STATUSES, exclude]
    );

    const derived = Number(derivedRows[0]?.booked || 0);
    const booked = Math.max(Number(slot.booked || 0), derived);
    const capacity = Number(slot.capacity || 0);

    if (booked + seats > capacity) {
      throw AppError.conflict(
        "SLOT_OVERBOOKED",
        `Only ${Math.max(0, capacity - booked)} seats are left in this slot`,
        { capacity, booked, available: Math.max(0, capacity - booked), requested: seats }
      );
    }

    await conn.query(
      "UPDATE reservation_slots SET booked = ? WHERE id = ? AND tenant_id = ?",
      [booked + seats, slot.id, tenantId]
    );

    return {
      slot_id: Number(slot.id),
      capacity,
      booked: booked + seats,
      available: Math.max(0, capacity - booked - seats),
    };
  });
}

/**
 * Release the seats a booking held.
 * @param {number} tenantId
 * @param {{outlet_id?:number, booking_date:string, slot_time:string, seats:number}} payload
 */
async function releaseBookingSeats(tenantId, payload = {}) {
  const seats = Math.max(0, Number(payload.seats || 0));
  if (!seats) return { slot_id: null, booked: 0 };

  const { booking_date, slot_time } = payload;
  if (!booking_date || !slot_time) return { slot_id: null, booked: 0 };

  return withTransaction(async (conn) => {
    const slot = await ensureSlotRow(conn, tenantId, {
      outlet_id: payload.outlet_id ?? null,
      booking_date,
      slot_time,
    });

    const booked = Math.max(0, Number(slot.booked || 0) - seats);
    await conn.query(
      "UPDATE reservation_slots SET booked = ? WHERE id = ? AND tenant_id = ?",
      [booked, slot.id, tenantId]
    );

    return { slot_id: Number(slot.id), booked };
  });
}

/**
 * Hold seats in a slot. Throws when the slot cannot take them.
 *
 * @param {number} tenantId
 * @param {number} slotId
 * @param {number} seats
 */
async function reserveSlotSeats(tenantId, slotId, seats) {
  const requested = Math.max(0, Number(seats || 0));

  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT id, booking_date, slot_time, capacity, booked, is_blocked FROM reservation_slots WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [slotId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("SLOT_NOT_FOUND", "Slot not found");

    const slot = rows[0];
    if (Number(slot.is_blocked) === 1) {
      throw AppError.conflict("SLOT_BLOCKED", "This slot is blocked");
    }

    const booked = Number(slot.booked || 0);
    const capacity = Number(slot.capacity || 0);
    if (booked + requested > capacity) {
      throw AppError.conflict(
        "SLOT_OVERBOOKED",
        `Only ${Math.max(0, capacity - booked)} seats are left in this slot`,
        { capacity, booked, available: Math.max(0, capacity - booked), requested }
      );
    }

    await conn.query(
      "UPDATE reservation_slots SET booked = ? WHERE id = ? AND tenant_id = ?",
      [booked + requested, slotId, tenantId]
    );

    return { slot_id: Number(slotId), booked: booked + requested, capacity };
  });
}

/**
 * Release seats that were held in a slot.
 * @param {number} tenantId
 * @param {number} slotId
 * @param {number} seats
 */
async function releaseSlotSeats(tenantId, slotId, seats) {
  const requested = Math.max(0, Number(seats || 0));
  if (!requested) return { slot_id: Number(slotId), booked: 0 };

  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT booked FROM reservation_slots WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [slotId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("SLOT_NOT_FOUND", "Slot not found");

    const booked = Math.max(0, Number(rows[0].booked || 0) - requested);
    await conn.query(
      "UPDATE reservation_slots SET booked = ? WHERE id = ? AND tenant_id = ?",
      [booked, slotId, tenantId]
    );
    return { slot_id: Number(slotId), booked };
  });
}

/**
 * The overbooking report of a period: slots whose booked seats exceed their
 * capacity.
 * @param {number} tenantId
 * @param {{from?:string, to?:string, outlet_id?:number}} [filters]
 */
async function overbookingReport(tenantId, filters = {}) {
  const slots = await listSlots(tenantId, filters);

  const rows = [];
  for (const slot of slots) {
    const bookedSeats = await getBookedSeats(
      tenantId,
      slot.outlet_id,
      String(slot.booking_date).slice(0, 10),
      String(slot.slot_time).slice(0, 8)
    );
    const booked = Math.max(Number(slot.booked || 0), bookedSeats);
    const overbookedBy = booked - Number(slot.capacity || 0);
    rows.push({
      ...slot,
      booked,
      booked_from_reservations: bookedSeats,
      available: Math.max(0, Number(slot.capacity || 0) - booked),
      overbooked_by: Math.max(0, overbookedBy),
      is_overbooked: overbookedBy > 0,
    });
  }

  return rows.filter((row) => row.is_overbooked);
}

/**
 * The next slot that can take a party.
 * @param {number} tenantId
 * @param {{party_size:number, outlet_id?:number, from?:string, to?:string, date?:string, time?:string}} payload
 */
async function findNextAvailable(tenantId, payload = {}) {
  const from = payload.date || payload.from || null;
  const to = payload.to || from || null;
  const slots = await listSlots(tenantId, {
    outlet_id: payload.outlet_id,
    from,
    to,
  });

  const enriched = [];
  for (const slot of slots) {
    const bookedSeats = await getBookedSeats(
      tenantId,
      slot.outlet_id,
      String(slot.booking_date).slice(0, 10),
      String(slot.slot_time).slice(0, 8)
    );
    enriched.push({ ...slot, booked: Math.max(Number(slot.booked || 0), bookedSeats) });
  }

  const next = findNextAvailableSlot(enriched, {
    partySize: payload.party_size || 2,
    fromDate: from,
    fromTime: payload.time || null,
  });

  if (!next) return null;
  return {
    ...next,
    available: Math.max(0, Number(next.capacity || 0) - Number(next.booked || 0)),
  };
}

module.exports = {
  SEAT_HOLDING_STATUSES,
  buildSlotTimes,
  computeSlotCapacity,
  isOverbooked,
  findNextAvailableSlot,
  getReservableTables,
  getBookedSeats,
  ensureSlots,
  listSlots,
  getSlot,
  ensureSlotRow,
  reserveSlotSeats,
  releaseSlotSeats,
  reserveBookingSeats,
  releaseBookingSeats,
  overbookingReport,
  findNextAvailable,
};

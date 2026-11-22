/**
 * Reservations v2.
 *
 * The legacy module (`reservation.service.js`) is kept untouched and is still
 * re-exported by the v2 router. This module adds the full reservation
 * lifecycle: create / update / confirm / seat / complete / cancel / no-show,
 * guest facing lookups through a signed public token, slot capacity control,
 * deposits, reminders and the cancellation policy text.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const audit = require("./audit.service");
const events = require("./events.service");
const slots = require("./reservation_slot.service");
const tables = require("./table.service");
const notifications = require("./notification.service");
const {
  RESERVATION_STATUSES,
  RESERVATION_TRANSITIONS,
  REMINDER_WINDOWS,
  canTransitionReservation,
  normalizeTime,
  normalizeDate,
  generatePublicToken,
  generateUniqueCode,
  publicReservation,
  staffReservation,
} = require("./reservation_v2/pure");

/* Reservation constants moved to ./reservation_v2/pure.js (facade split). */

const REMINDER_JOB_INTERVAL_MS = 5 * 60 * 1000;

/** How long an unconfirmed pending hold keeps its seats, and how often it is swept. */
const HOLD_TTL_MS = 15 * 60 * 1000;
const HOLD_EXPIRY_JOB_INTERVAL_MS = 5 * 60 * 1000;

/** Statuses that still hold a seat in a slot. */
const SEAT_HOLDING_STATUSES = slots.SEAT_HOLDING_STATUSES;

/* Reservation pure helpers moved to ./reservation_v2/pure.js (facade split). */

const RESERVATION_COLUMNS = `
  r.id, r.customer_id, r.date, r.table_id, r.status, r.notes, r.people_count,
  r.unique_code, r.tenant_id, r.created_at, r.updated_at, r.outlet_id, r.guest_name,
  r.guest_email, r.booking_date, r.booking_time, r.duration_minutes, r.occasion,
  r.source, r.confirmed_at, r.seated_at, r.cancelled_at, r.no_show_at, r.owner_notes,
  r.client_notes, r.deposit_amount, r.reminder_24h_sent_at, r.reminder_2h_sent_at,
  r.public_token, r.cancellation_policy, r.prepayment_status, r.prepaid_amount,
  r.cancel_reason
`;

/**
 * @param {number} tenantId
 * @param {number} reservationId
 */
async function getReservation(tenantId, reservationId) {
  const row = await queryOne(
    `SELECT ${RESERVATION_COLUMNS}, st.table_title
       FROM reservations r
       LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
      WHERE r.id = ? AND r.tenant_id = ?
      LIMIT 1`,
    [reservationId, tenantId]
  );
  if (!row) throw AppError.notFound("RESERVATION_NOT_FOUND", "Reservation not found");
  return staffReservation(row);
}

/**
 * Create a reservation.
 *
 * @param {number} tenantId
 * @param {object} payload
 * @param {{actor?:string, source?:string}} [ctx]
 */
async function createReservation(tenantId, payload = {}, ctx = {}) {
  const bookingDate = normalizeDate(payload.booking_date || payload.date);
  const bookingTime = normalizeTime(payload.booking_time);
  const peopleCount = Number(payload.people_count || payload.peopleCount || 0);

  if (!bookingDate) {
    throw AppError.badRequest("BOOKING_DATE_REQUIRED", "A booking date is required");
  }
  if (!bookingTime) {
    throw AppError.badRequest("BOOKING_TIME_REQUIRED", "A booking time is required");
  }
  if (!Number.isInteger(peopleCount) || peopleCount < 1) {
    throw AppError.badRequest("PARTY_SIZE_INVALID", "The party size must be at least one");
  }

  const source = payload.source || ctx.source || "staff";
  const outletId = payload.outlet_id ?? null;
  const tableId = payload.table_id ? Number(payload.table_id) : null;

  if (tableId) {
    const table = await queryOne(
      "SELECT id FROM store_tables WHERE id = ? AND tenant_id = ? LIMIT 1",
      [tableId, tenantId]
    );
    if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");
  }

  const hold = await slots.reserveBookingSeats(tenantId, {
    outlet_id: outletId,
    booking_date: bookingDate,
    slot_time: bookingTime,
    seats: peopleCount,
  });

  const publicToken = generatePublicToken();
  const uniqueCode = generateUniqueCode();
  const depositMinor = money.toMinor(payload.deposit_amount || 0);

  try {
    const result = await query(
      `INSERT INTO reservations
         (customer_id, date, table_id, status, notes, people_count, unique_code, tenant_id,
          outlet_id, guest_name, guest_email, booking_date, booking_time, duration_minutes,
          occasion, source, owner_notes, client_notes, deposit_amount, public_token,
          cancellation_policy, prepayment_status, prepaid_amount)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        payload.customer_id || payload.phone || null,
        `${bookingDate} ${bookingTime}`,
        tableId,
        payload.notes ?? null,
        peopleCount,
        uniqueCode,
        tenantId,
        outletId,
        payload.guest_name ?? null,
        payload.guest_email ?? null,
        bookingDate,
        bookingTime,
        Number(payload.duration_minutes || 90),
        payload.occasion ?? null,
        source,
        payload.owner_notes ?? null,
        payload.client_notes ?? null,
        money.toMajor(depositMinor),
        publicToken,
        payload.cancellation_policy ?? null,
        payload.prepayment_status || (depositMinor > 0 ? "pending" : "none"),
        money.toMajor(money.toMinor(payload.prepaid_amount || 0)),
      ]
    );

    const reservationId = Number(result.insertId);

    events.emit("reservation.created", {
      tenant_id: tenantId,
      reservation_id: reservationId,
      booking_date: bookingDate,
      booking_time: bookingTime,
      people_count: peopleCount,
    });

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "reservation",
        entity_id: reservationId,
        summary: `Reservation for ${peopleCount} guests on ${bookingDate} ${bookingTime}`,
        meta: { source },
      },
      { tenant_id: tenantId, username: ctx.actor }
    );

    const created = await getReservation(tenantId, reservationId);
    return { ...created, public_token: publicToken, slot: hold };
  } catch (error) {
    // The seat hold must not leak when the insert fails.
    await slots
      .releaseBookingSeats(tenantId, {
        outlet_id: outletId,
        booking_date: bookingDate,
        slot_time: bookingTime,
        seats: peopleCount,
      })
      .catch(() => {});
    throw error;
  }
}

/**
 * Update a reservation.
 * @param {number} tenantId
 * @param {number} reservationId
 * @param {object} payload
 * @param {{actor?:string}} [ctx]
 */
async function updateReservation(tenantId, reservationId, payload = {}, ctx = {}) {
  const existing = await getReservation(tenantId, reservationId);

  if (["cancelled", "completed", "no_show"].includes(String(existing.status))) {
    throw AppError.conflict(
      "RESERVATION_LOCKED",
      `A ${existing.status} reservation can no longer be changed`
    );
  }

  const bookingDate =
    payload.booking_date !== undefined
      ? normalizeDate(payload.booking_date)
      : String(existing.booking_date || "").slice(0, 10);
  const bookingTime =
    payload.booking_time !== undefined
      ? normalizeTime(payload.booking_time)
      : normalizeTime(existing.booking_time);
  const peopleCount =
    payload.people_count !== undefined
      ? Number(payload.people_count)
      : Number(existing.people_count || 0);

  if (!bookingDate || !bookingTime) {
    throw AppError.badRequest("BOOKING_DATE_REQUIRED", "A booking date and time are required");
  }
  if (!Number.isInteger(peopleCount) || peopleCount < 1) {
    throw AppError.badRequest("PARTY_SIZE_INVALID", "The party size must be at least one");
  }

  const sameSlot =
    bookingDate === String(existing.booking_date || "").slice(0, 10) &&
    bookingTime === normalizeTime(existing.booking_time) &&
    peopleCount === Number(existing.people_count || 0);

  if (!sameSlot) {
    await slots.releaseBookingSeats(tenantId, {
      outlet_id: existing.outlet_id,
      booking_date: String(existing.booking_date || "").slice(0, 10),
      slot_time: normalizeTime(existing.booking_time),
      seats: Number(existing.people_count || 0),
    });

    await slots.reserveBookingSeats(tenantId, {
      outlet_id: payload.outlet_id ?? existing.outlet_id ?? null,
      booking_date: bookingDate,
      slot_time: bookingTime,
      seats: peopleCount,
      exclude_reservation_id: reservationId,
    });
  }

  const sets = [];
  const params = [];

  const push = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  push("booking_date", bookingDate);
  push("booking_time", bookingTime);
  push("date", `${bookingDate} ${bookingTime}`);
  push("people_count", peopleCount);

  if (payload.guest_name !== undefined) push("guest_name", payload.guest_name);
  if (payload.guest_email !== undefined) push("guest_email", payload.guest_email);
  if (payload.customer_id !== undefined) push("customer_id", payload.customer_id);
  if (payload.duration_minutes !== undefined)
    push("duration_minutes", Number(payload.duration_minutes));
  if (payload.occasion !== undefined) push("occasion", payload.occasion);
  if (payload.owner_notes !== undefined) push("owner_notes", payload.owner_notes);
  if (payload.client_notes !== undefined) push("client_notes", payload.client_notes);
  if (payload.notes !== undefined) push("notes", payload.notes);
  if (payload.cancellation_policy !== undefined)
    push("cancellation_policy", payload.cancellation_policy);
  if (payload.prepayment_status !== undefined)
    push("prepayment_status", payload.prepayment_status);
  if (payload.prepaid_amount !== undefined)
    push("prepaid_amount", money.toMajor(money.toMinor(payload.prepaid_amount)));
  if (payload.deposit_amount !== undefined)
    push("deposit_amount", money.toMajor(money.toMinor(payload.deposit_amount)));
  if (payload.outlet_id !== undefined) push("outlet_id", payload.outlet_id);
  if (payload.table_id !== undefined) {
    const tableId = payload.table_id ? Number(payload.table_id) : null;
    if (tableId) {
      const table = await queryOne(
        "SELECT id FROM store_tables WHERE id = ? AND tenant_id = ? LIMIT 1",
        [tableId, tenantId]
      );
      if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");
    }
    push("table_id", tableId);
  }

  await query(
    `UPDATE reservations SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
    [...params, reservationId, tenantId]
  );

  events.emit("reservation.updated", {
    tenant_id: tenantId,
    reservation_id: Number(reservationId),
  });

  return getReservation(tenantId, reservationId);
}

/**
 * Change the status of a reservation.
 * @param {number} tenantId
 * @param {number} reservationId
 * @param {string} status
 * @param {{actor?:string, reason?:string, table_id?:number}} [payload]
 */
async function changeStatus(tenantId, reservationId, status, payload = {}) {
  const target = String(status || "").toLowerCase();
  if (!RESERVATION_STATUSES.includes(target)) {
    throw AppError.badRequest("INVALID_RESERVATION_STATUS", `Unknown status: ${status}`);
  }

  const existing = await getReservation(tenantId, reservationId);
  const current = String(existing.status || "pending").toLowerCase();

  if (!canTransitionReservation(current, target)) {
    throw AppError.conflict(
      "INVALID_RESERVATION_TRANSITION",
      `A reservation cannot move from "${current}" to "${target}"`
    );
  }

  const sets = ["status = ?"];
  const params = [target];

  if (target === "confirmed") sets.push("confirmed_at = NOW()");
  if (target === "seated") sets.push("seated_at = NOW()");
  if (target === "cancelled") {
    sets.push("cancelled_at = NOW()");
    sets.push("cancel_reason = ?");
    params.push(payload.reason ?? null);
  }
  if (target === "no_show") sets.push("no_show_at = NOW()");

  if (payload.table_id !== undefined && payload.table_id !== null) {
    const tableId = Number(payload.table_id);
    const table = await queryOne(
      "SELECT id FROM store_tables WHERE id = ? AND tenant_id = ? LIMIT 1",
      [tableId, tenantId]
    );
    if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");

    // A table assignment must not clash with another live booking or with an
    // order that is already using the table.
    const clash = await queryOne(
      `SELECT id FROM reservations
         WHERE tenant_id = ? AND table_id = ? AND id <> ?
           AND status IN ('pending','confirmed','seated')
         LIMIT 1`,
      [tenantId, tableId, reservationId]
    );
    if (clash) {
      throw AppError.conflict(
        "TABLE_ALREADY_RESERVED",
        "This table is already assigned to another active reservation"
      );
    }
    const openOrders = await tables.getOpenOrders(tenantId, tableId);
    if (openOrders.length) {
      throw AppError.conflict("TABLE_OCCUPIED", "This table has an open order");
    }

    sets.push("table_id = ?");
    params.push(tableId);
  }

  await query(
    `UPDATE reservations SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
    [...params, reservationId, tenantId]
  );

  // A cancelled, no-show or completed reservation gives its seats back.
  if (
    ["cancelled", "no_show", "completed"].includes(target) &&
    SEAT_HOLDING_STATUSES.includes(current)
  ) {
    await slots.releaseBookingSeats(tenantId, {
      outlet_id: existing.outlet_id,
      booking_date: String(existing.booking_date || "").slice(0, 10),
      slot_time: normalizeTime(existing.booking_time),
      seats: Number(existing.people_count || 0),
    });
  }

  // Keep the floor-plan status of the assigned table in step with the
  // reservation lifecycle (reserved on confirm, occupied on seat, released
  // and re-derived from open orders on cancel/complete/no-show).
  const assignedTableId =
    payload.table_id !== undefined && payload.table_id !== null
      ? Number(payload.table_id)
      : existing.table_id === null || existing.table_id === undefined
        ? null
        : Number(existing.table_id);
  if (assignedTableId) {
    try {
      if (target === "confirmed") {
        await tables.setTableStatus(tenantId, assignedTableId, "reserved", { force: true });
      } else if (target === "seated") {
        await tables.setTableStatus(tenantId, assignedTableId, "occupied", { force: true });
      } else if (["cancelled", "completed", "no_show"].includes(target)) {
        await tables.deriveStatusForTable(tenantId, assignedTableId);
      }
    } catch (error) {
      console.error("[reservation] could not sync the table status:", error.message);
    }
  }

  events.emit(`reservation.${target}`, {
    tenant_id: tenantId,
    reservation_id: Number(reservationId),
    reason: payload.reason ?? null,
  });

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "reservation",
      entity_id: Number(reservationId),
      summary: `Reservation moved from ${current} to ${target}`,
      meta: { from: current, to: target },
    },
    { tenant_id: tenantId, username: payload.actor }
  );

  return getReservation(tenantId, reservationId);
}

const confirmReservation = (tenantId, id, payload = {}) =>
  changeStatus(tenantId, id, "confirmed", payload);
const seatReservation = (tenantId, id, payload = {}) =>
  changeStatus(tenantId, id, "seated", payload);
const completeReservation = (tenantId, id, payload = {}) =>
  changeStatus(tenantId, id, "completed", payload);
const cancelReservation = (tenantId, id, payload = {}) =>
  changeStatus(tenantId, id, "cancelled", payload);
const markNoShow = (tenantId, id, payload = {}) =>
  changeStatus(tenantId, id, "no_show", payload);

/**
 * List the reservations of a tenant.
 * @param {number} tenantId
 * @param {{from?:string, to?:string, status?:string, table_id?:number, floor_id?:number, page?:number, perPage?:number}} [filters]
 */
async function listReservations(tenantId, filters = {}) {
  const where = ["r.tenant_id = ?"];
  const params = [tenantId];

  if (filters.from) {
    where.push("r.booking_date >= ?");
    params.push(normalizeDate(filters.from));
  }
  if (filters.to) {
    where.push("r.booking_date <= ?");
    params.push(normalizeDate(filters.to));
  }
  if (filters.status) {
    where.push("r.status = ?");
    params.push(String(filters.status).toLowerCase());
  }
  if (filters.table_id) {
    where.push("r.table_id = ?");
    params.push(Number(filters.table_id));
  }
  if (filters.floor_id) {
    where.push("r.table_id IN (SELECT id FROM store_tables WHERE tenant_id = ? AND floor_id = ?)");
    params.push(tenantId);
    params.push(Number(filters.floor_id));
  }

  const page = Math.max(1, Number(filters.page || 1));
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage || 100)));
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT ${RESERVATION_COLUMNS}, st.table_title
       FROM reservations r
       LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY r.booking_date ASC, r.booking_time ASC, r.id ASC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const total = await queryOne(
    `SELECT COUNT(*) AS total FROM reservations r WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    reservations: rows.map(staffReservation),
    pagination: {
      page,
      perPage,
      total: Number(total?.total || 0),
      totalPages: Math.ceil(Number(total?.total || 0) / perPage),
    },
  };
}

/**
 * The calendar of a period: one entry per day with the booked seats.
 * @param {number} tenantId
 * @param {{from?:string, to?:string, outlet_id?:number}} filters
 */
async function getCalendar(tenantId, filters = {}) {
  const from = normalizeDate(filters.from) || normalizeDate(new Date());
  const to = normalizeDate(filters.to) || from;

  const where = ["r.tenant_id = ?", "r.booking_date BETWEEN ? AND ?"];
  const params = [tenantId, from, to];

  if (filters.outlet_id) {
    where.push("r.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }

  const rows = await query(
    `SELECT r.booking_date, r.booking_time, r.people_count, r.status, r.guest_name,
            r.table_id, st.table_title
       FROM reservations r
       LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY r.booking_date ASC, r.booking_time ASC`,
    params
  );

  const days = new Map();
  for (const row of rows) {
    const date = String(row.booking_date).slice(0, 10);
    if (!days.has(date)) {
      days.set(date, { date, reservations: 0, guests: 0, entries: [] });
    }
    const day = days.get(date);
    day.reservations += 1;
    day.guests += Number(row.people_count || 0);
    day.entries.push({
      id: Number(row.table_id || 0) || null,
      time: String(row.booking_time || "").slice(0, 5),
      people_count: Number(row.people_count || 0),
      status: row.status,
      guest_name: row.guest_name,
      table_id: row.table_id === null ? null : Number(row.table_id),
      table_title: row.table_title ?? null,
    });
  }

  return { from, to, days: [...days.values()] };
}

/**
 * Search the reservations of a tenant.
 * @param {number} tenantId
 * @param {string} search
 */
async function searchReservations(tenantId, search) {
  const term = String(search || "").trim();
  if (!term) throw AppError.badRequest("SEARCH_REQUIRED", "A search term is required");

  const like = `%${term}%`;
  const rows = await query(
    `SELECT ${RESERVATION_COLUMNS}, st.table_title
       FROM reservations r
       LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
      WHERE r.tenant_id = ?
        AND (r.guest_name LIKE ? OR r.guest_email LIKE ? OR r.customer_id LIKE ?
             OR r.unique_code LIKE ? OR CAST(r.id AS CHAR) = ?)
      ORDER BY r.booking_date DESC, r.id DESC
      LIMIT 50`,
    [tenantId, like, like, like, like, term]
  );

  return rows.map(staffReservation);
}

/**
 * The guest facing view of a reservation.
 * @param {number} tenantId
 * @param {string} token
 */
async function getReservationByToken(tenantId, token) {
  const row = await queryOne(
    `SELECT ${RESERVATION_COLUMNS}, st.table_title
       FROM reservations r
       LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
      WHERE r.public_token = ? AND r.tenant_id = ?
      LIMIT 1`,
    [String(token || ""), tenantId]
  );
  if (!row) throw AppError.notFound("RESERVATION_NOT_FOUND", "Reservation not found");
  return publicReservation(row);
}

/**
 * Cancel a reservation through its guest token.
 * @param {number} tenantId
 * @param {string} token
 * @param {{reason?:string}} [payload]
 */
async function cancelReservationByToken(tenantId, token, payload = {}) {
  const row = await queryOne(
    "SELECT id, status FROM reservations WHERE public_token = ? AND tenant_id = ? LIMIT 1",
    [String(token || ""), tenantId]
  );
  if (!row) throw AppError.notFound("RESERVATION_NOT_FOUND", "Reservation not found");

  const status = String(row.status || "").toLowerCase();
  if (!["pending", "confirmed", "waitlisted"].includes(status)) {
    throw AppError.conflict(
      "RESERVATION_NOT_CANCELLABLE",
      "This reservation can no longer be cancelled online"
    );
  }

  await cancelReservation(tenantId, Number(row.id), {
    reason: payload.reason || "Cancelled by the guest",
  });

  return getReservationByToken(tenantId, token);
}

/**
 * The reservations whose reminder window is due.
 *
 * @param {number} tenantId
 * @param {number} hoursBefore 24 or 2
 * @param {Date} [now]
 */
async function findDueReminders(tenantId, hoursBefore, now = new Date()) {
  const window = REMINDER_WINDOWS.find((w) => w.hours === Number(hoursBefore));
  if (!window) throw AppError.badRequest("INVALID_REMINDER_WINDOW", "Unknown reminder window");

  const from = new Date(now.getTime() + (window.hours * 60 - 30) * 60 * 1000);
  const to = new Date(now.getTime() + (window.hours * 60 + 30) * 60 * 1000);

  const rows = await query(
    `SELECT ${RESERVATION_COLUMNS}
       FROM reservations r
      WHERE r.tenant_id = ?
        AND r.status IN ('pending','confirmed')
        AND r.booking_date IS NOT NULL
        AND r.booking_time IS NOT NULL
        AND r.${window.column} IS NULL
        AND TIMESTAMP(r.booking_date, r.booking_time) BETWEEN ? AND ?
      ORDER BY r.booking_date ASC, r.booking_time ASC
      LIMIT 500`,
    [tenantId, from, to]
  );

  return rows.map(staffReservation);
}

/**
 * Claim a reminder window, deliver synchronously, then mark it sent. The event
 * bus is fire-and-forget, so the notification engine is awaited directly and
 * the claim is released when delivery is not accepted (so the sweep retries).
 *
 * @param {number} tenantId
 * @param {number} reservationId
 * @param {string} windowKey "24h" | "2h"
 */
async function sendReminder(tenantId, reservationId, windowKey) {
  const window = REMINDER_WINDOWS.find((w) => w.key === String(windowKey));
  if (!window) throw AppError.badRequest("INVALID_REMINDER_WINDOW", "Unknown reminder window");

  const reservation = await getReservation(tenantId, reservationId);

  // Atomic claim: no second sweeper can take this window while we deliver.
  const claim = await query(
    `UPDATE reservations SET ${window.column} = NOW()
      WHERE id = ? AND tenant_id = ? AND ${window.column} IS NULL`,
    [reservationId, tenantId]
  );
  if (!claim.affectedRows) {
    return { reservation_id: Number(reservationId), window: window.key, skipped: true };
  }

  const dedupeKey = `reservation.reminder:${window.key}:${reservationId}`;
  const rollback = async () => {
    await query(`UPDATE reservations SET ${window.column} = NULL WHERE id = ? AND tenant_id = ?`, [reservationId, tenantId]).catch(() => {});
    // Also drop the dedupe claim so the retry is not suppressed.
    await query("DELETE FROM notification_dedupe WHERE tenant_id = ? AND dedupe_key = ?", [tenantId, dedupeKey]).catch(() => {});
  };

  try {
    // Guest is the recipient; no email falls back to tenant admins.
    const recipients = reservation.guest_email
      ? [{ email: reservation.guest_email, username: reservation.guest_name || null }]
      : [];

    const outcome = await notifications.notifyWithDelivery(tenantId, {
      type: "reservation.reminder",
      eventKey: "reservation.reminder",
      severity: "info",
      recipients,
      entityType: "reservation",
      entityId: Number(reservationId),
      actionUrl: "/dashboard/reservation",
      channels: ["email"],
      dedupeKey,
      variables: {
        customer: reservation.guest_name || reservation.customer_id || "",
        date: reservation.booking_date || "",
        time: reservation.booking_time || "",
        people: reservation.people_count ?? "",
      },
    });

    const emailAccepted = outcome.delivered.some(
      (d) => d.channel === "email" && ["queued", "sent", "delivered"].includes(d.status)
    );
    const accepted = reservation.guest_email
      ? emailAccepted
      : emailAccepted || outcome.notificationIds.length > 0;
    if (!accepted) {
      await rollback();
      return {
        reservation_id: Number(reservationId),
        window: window.key,
        skipped: true,
        reason: "DELIVERY_NOT_CONFIRMED",
      };
    }

    return {
      reservation_id: Number(reservationId),
      window: window.key,
      sent_at: new Date().toISOString(),
    };
  } catch (error) {
    await rollback();
    throw error;
  }
}

/**
 * Run the reminder scan of every tenant that has upcoming reservations.
 * @returns {Promise<{scanned:number, sent:number}>}
 */
async function runReminderSweep() {
  const tenants = await query(
    `SELECT DISTINCT tenant_id FROM reservations
      WHERE status IN ('pending','confirmed')
        AND booking_date >= CURDATE()
        AND booking_date <= DATE_ADD(CURDATE(), INTERVAL 2 DAY)`
  );

  let sent = 0;
  for (const row of tenants) {
    const tenantId = Number(row.tenant_id);
    for (const window of REMINDER_WINDOWS) {
      const due = await findDueReminders(tenantId, window.hours);
      for (const reservation of due) {
        try {
          const result = await sendReminder(tenantId, reservation.id, window.key);
          if (result.sent_at) sent += 1;
        } catch (error) {
          console.error("[reservation.reminders] failed:", error.message);
        }
      }
    }
  }

  return { scanned: tenants.length, sent };
}

/**
 * Expire abandoned pending holds so their seats cannot be locked forever.
 *
 * `created_at` is used as the hold start, which avoids a schema change. The
 * row is cancelled with an atomic conditional update, so a concurrent confirm
 * always wins and is never undone by this sweep. Cancelling also removes the
 * row from the slot's derived seat count and the seats are explicitly given
 * back via `releaseBookingSeats`.
 *
 * @returns {Promise<{scanned:number, expired:number}>}
 */
async function runHoldExpirySweep(now = new Date()) {
  const cutoff = new Date(now.getTime() - HOLD_TTL_MS);
  const tenants = await query("SELECT id FROM tenants WHERE COALESCE(is_active, 1) = 1");

  let scanned = 0;
  let expired = 0;
  for (const tenant of tenants) {
    const tenantId = Number(tenant.id);
    const rows = await query(
      `SELECT id, outlet_id, booking_date, booking_time, people_count, table_id
         FROM reservations
        WHERE tenant_id = ? AND status = 'pending' AND created_at < ?
        LIMIT 500`,
      [tenantId, cutoff]
    );
    scanned += rows.length;

    for (const row of rows) {
      try {
        const claimed = await query(
          `UPDATE reservations
              SET status = 'cancelled', cancelled_at = NOW(),
                  cancel_reason = 'Hold expired'
            WHERE id = ? AND tenant_id = ? AND status = 'pending' AND created_at < ?`,
          [row.id, tenantId, cutoff]
        );
        if (!claimed.affectedRows) continue;

        await slots.releaseBookingSeats(tenantId, {
          outlet_id: row.outlet_id,
          booking_date: String(row.booking_date || "").slice(0, 10),
          slot_time: normalizeTime(row.booking_time),
          seats: Number(row.people_count || 0),
        });
        if (row.table_id) {
          try {
            await tables.deriveStatusForTable(tenantId, Number(row.table_id));
          } catch (error) {
            console.error("[reservation.holds] table sync failed:", error.message);
          }
        }
        events.emit("reservation.cancelled", {
          tenant_id: tenantId,
          reservation_id: Number(row.id),
          reason: "Hold expired",
        });
        expired += 1;
      } catch (error) {
        console.error("[reservation.holds] failed:", error.message);
      }
    }
  }

  return { scanned, expired };
}

/**
 * Register the pending-hold expiry job with the scheduler.
 * @param {object} [scheduler]
 */
function registerHoldExpiryJob(scheduler) {
  const jobs = scheduler || require("../jobs/scheduler");
  jobs.register("reservation.holds.expire", {
    everyMs: HOLD_EXPIRY_JOB_INTERVAL_MS,
    runOnStart: false,
    handler: async () => runHoldExpirySweep(),
  });
  return "reservation.holds.expire";
}

/**
 * Register the reminder job with the scheduler.
 *
 * The job looks for the reservations whose 24h / 2h window is due, claims the
 * window, delivers the reminder through the notification engine and marks the
 * window sent only on confirmed delivery.
 *
 * @param {object} [scheduler]
 */
function registerReminderJob(scheduler) {
  const jobs = scheduler || require("../jobs/scheduler");
  jobs.register("reservation.reminders", {
    everyMs: REMINDER_JOB_INTERVAL_MS,
    runOnStart: false,
    handler: async () => runReminderSweep(),
  });

  // The scheduler is started by the app bootstrap (owned by another
  // workstream), so the jobs also keep a timer of their own.
  if (!global.__reservationReminderTimer && process.env.NODE_ENV !== "test") {
    const timer = setInterval(() => {
      jobs.runOnce("reservation.reminders");
      jobs.runOnce("reservation.holds.expire");
    }, REMINDER_JOB_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
    global.__reservationReminderTimer = timer;
  }

  return "reservation.reminders";
}

registerReminderJob();
registerHoldExpiryJob();

module.exports = {
  RESERVATION_STATUSES,
  RESERVATION_TRANSITIONS,
  REMINDER_WINDOWS,
  canTransitionReservation,
  normalizeDate,
  normalizeTime,
  generatePublicToken,
  generateUniqueCode,
  publicReservation,
  staffReservation,
  getReservation,
  createReservation,
  updateReservation,
  changeStatus,
  confirmReservation,
  seatReservation,
  completeReservation,
  cancelReservation,
  markNoShow,
  listReservations,
  getCalendar,
  searchReservations,
  getReservationByToken,
  cancelReservationByToken,
  findDueReminders,
  sendReminder,
  runReminderSweep,
  registerReminderJob,
};

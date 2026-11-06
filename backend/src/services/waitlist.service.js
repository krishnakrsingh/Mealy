/**
 * Waitlist: a queue of guests waiting for a table.
 *
 * An entry may be created by the staff or by the guest (public waitlist). It
 * moves through `waiting` -> `notified` -> `seated` and can be converted into
 * a reservation.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");
const reservations = require("./reservation_v2.service");

/** Every status a waitlist entry may hold. */
const WAITLIST_STATUSES = ["waiting", "notified", "seated", "cancelled", "expired"];

/**
 * The position of a new entry in the queue.
 * @param {Array<{position:number}>} entries
 * @returns {number}
 */
function nextPosition(entries = []) {
  const max = entries.reduce((acc, entry) => {
    const position = Number(entry.position || 0);
    return position > acc ? position : acc;
  }, 0);
  return max + 1;
}

/**
 * A rough waiting time for a party.
 * @param {{party_size:number, available_seats?:number, minutes_per_party?:number}} input
 * @returns {number} minutes
 */
function estimateWaitMinutes({
  party_size: partySize = 2,
  available_seats: availableSeats = 0,
  minutes_per_party: minutesPerParty = 20,
} = {}) {
  const party = Math.max(1, Number(partySize || 1));
  const seats = Math.max(0, Number(availableSeats || 0));
  if (seats >= party) return 0;

  const partiesAhead = seats > 0 ? Math.ceil((party - seats) / Math.max(1, party)) : 1;
  return Math.max(5, partiesAhead * Math.max(1, Number(minutesPerParty || 20)));
}

/**
 * @param {number} tenantId
 * @param {number} entryId
 */
async function getEntry(tenantId, entryId) {
  const row = await queryOne(
    `SELECT id, tenant_id, outlet_id, guest_name, phone, email, party_size,
            quoted_wait_minutes, position, status, notes, reservation_id, notified_at,
            seated_at, source, public_token, created_at, updated_at
       FROM waitlist_entries
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [entryId, tenantId]
  );
  if (!row) throw AppError.notFound("WAITLIST_ENTRY_NOT_FOUND", "Waitlist entry not found");

  return {
    ...row,
    id: Number(row.id),
    party_size: Number(row.party_size || 0),
    position: Number(row.position || 0),
    quoted_wait_minutes:
      row.quoted_wait_minutes === null ? null : Number(row.quoted_wait_minutes),
    status: String(row.status || "waiting").toLowerCase(),
  };
}

/**
 * List the waitlist of a tenant.
 * @param {number} tenantId
 * @param {{status?:string, outlet_id?:number}} [filters]
 */
async function listWaitlist(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("status = ?");
    params.push(String(filters.status).toLowerCase());
  } else {
    where.push("status IN ('waiting','notified')");
  }
  if (filters.outlet_id) {
    where.push("outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }

  const rows = await query(
    `SELECT id, tenant_id, outlet_id, guest_name, phone, email, party_size,
            quoted_wait_minutes, position, status, notes, reservation_id, notified_at,
            seated_at, source, public_token, created_at, updated_at
       FROM waitlist_entries
      WHERE ${where.join(" AND ")}
      ORDER BY position ASC, created_at ASC`,
    params
  );

  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    party_size: Number(row.party_size || 0),
    position: Number(row.position || 0),
    quoted_wait_minutes:
      row.quoted_wait_minutes === null ? null : Number(row.quoted_wait_minutes),
    status: String(row.status || "waiting").toLowerCase(),
  }));
}

/**
 * Join the waitlist.
 * @param {number} tenantId
 * @param {{guest_name:string, phone?:string, email?:string, party_size?:number, outlet_id?:number, notes?:string, source?:string}} payload
 */
async function joinWaitlist(tenantId, payload = {}) {
  const guestName = String(payload.guest_name || payload.name || "").trim();
  if (!guestName) {
    throw AppError.badRequest("GUEST_NAME_REQUIRED", "A guest name is required");
  }

  const partySize = Number(payload.party_size || payload.partySize || 2);
  if (!Number.isInteger(partySize) || partySize < 1) {
    throw AppError.badRequest("PARTY_SIZE_INVALID", "The party size must be at least one");
  }

  const entries = await listWaitlist(tenantId, { status: "waiting" });
  const position = nextPosition(entries);

  const result = await query(
    `INSERT INTO waitlist_entries
       (tenant_id, outlet_id, guest_name, phone, email, party_size, quoted_wait_minutes,
        position, status, notes, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`,
    [
      tenantId,
      payload.outlet_id ?? null,
      guestName,
      payload.phone ?? null,
      payload.email ?? null,
      partySize,
      payload.quoted_wait_minutes ?? null,
      position,
      payload.notes ?? null,
      payload.source || "staff",
    ]
  );

  events.emit("waitlist.joined", {
    tenant_id: tenantId,
    entry_id: Number(result.insertId),
    position,
    party_size: partySize,
  });

  return getEntry(tenantId, result.insertId);
}

/**
 * Tell the guest that a table is ready.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {{actor?:string, quoted_wait_minutes?:number}} [payload]
 */
async function notifyEntry(tenantId, entryId, payload = {}) {
  const entry = await getEntry(tenantId, entryId);
  if (["seated", "cancelled", "expired"].includes(entry.status)) {
    throw AppError.conflict("WAITLIST_ENTRY_CLOSED", "This entry is already closed");
  }

  const wait = payload.quoted_wait_minutes ?? entry.quoted_wait_minutes ?? null;

  await query(
    `UPDATE waitlist_entries
        SET status = 'notified', notified_at = NOW(), quoted_wait_minutes = ?
      WHERE id = ? AND tenant_id = ?`,
    [wait, entryId, tenantId]
  );

  events.emit("waitlist.notified", {
    tenant_id: tenantId,
    entry_id: Number(entryId),
    position: entry.position,
    guest_name: entry.guest_name,
    phone: entry.phone,
  });

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "waitlist_entry",
      entity_id: Number(entryId),
      summary: `Waitlist entry notified (position ${entry.position})`,
    },
    { tenant_id: tenantId, username: payload.actor }
  );

  return getEntry(tenantId, entryId);
}

/**
 * Seat a guest of the waitlist.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {{table_id?:number, actor?:string}} [payload]
 */
async function seatEntry(tenantId, entryId, payload = {}) {
  const entry = await getEntry(tenantId, entryId);
  if (["cancelled", "expired"].includes(entry.status)) {
    throw AppError.conflict("WAITLIST_ENTRY_CLOSED", "This entry has been closed");
  }

  if (payload.table_id) {
    const table = await queryOne(
      "SELECT id FROM store_tables WHERE id = ? AND tenant_id = ? LIMIT 1",
      [Number(payload.table_id), tenantId]
    );
    if (!table) throw AppError.notFound("TABLE_NOT_FOUND", "Table not found");
  }

  await query(
    `UPDATE waitlist_entries SET status = 'seated', seated_at = NOW() WHERE id = ? AND tenant_id = ?`,
    [entryId, tenantId]
  );

  if (payload.table_id) {
    const tableService = require("./table.service");
    await tableService
      .setTableStatus(tenantId, Number(payload.table_id), "occupied", { force: true })
      .catch(() => {});
  }

  events.emit("waitlist.seated", {
    tenant_id: tenantId,
    entry_id: Number(entryId),
    table_id: payload.table_id ?? null,
  });

  return getEntry(tenantId, entryId);
}

/**
 * Remove an entry from the queue.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {{actor?:string, reason?:string}} [payload]
 */
async function cancelEntry(tenantId, entryId, payload = {}) {
  const entry = await getEntry(tenantId, entryId);
  if (entry.status === "seated") {
    throw AppError.conflict("WAITLIST_ENTRY_SEATED", "This guest has already been seated");
  }

  await query(
    `UPDATE waitlist_entries SET status = 'cancelled' WHERE id = ? AND tenant_id = ?`,
    [entryId, tenantId]
  );

  events.emit("waitlist.cancelled", {
    tenant_id: tenantId,
    entry_id: Number(entryId),
    reason: payload.reason ?? null,
  });

  return getEntry(tenantId, entryId);
}

/**
 * Turn a waitlist entry into a reservation.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {{booking_date?:string, booking_time?:string, table_id?:number, duration_minutes?:number, actor?:string}} [payload]
 */
async function convertToReservation(tenantId, entryId, payload = {}) {
  const entry = await getEntry(tenantId, entryId);
  if (entry.reservation_id) {
    throw AppError.conflict(
      "WAITLIST_ALREADY_CONVERTED",
      "This entry has already been converted into a reservation"
    );
  }

  const bookingDate =
    payload.booking_date || new Date().toISOString().slice(0, 10);
  const bookingTime = payload.booking_time || "19:00";

  const reservation = await reservations.createReservation(
    tenantId,
    {
      guest_name: entry.guest_name,
      guest_email: entry.email,
      customer_id: entry.phone,
      booking_date: bookingDate,
      booking_time: bookingTime,
      people_count: entry.party_size,
      duration_minutes: payload.duration_minutes || 90,
      table_id: payload.table_id ?? null,
      outlet_id: entry.outlet_id,
      source: "staff",
      owner_notes: `Created from the waitlist (entry #${entry.id})`,
    },
    { actor: payload.actor, source: "staff" }
  );

  await query(
    `UPDATE waitlist_entries
        SET status = 'seated', seated_at = NOW(), reservation_id = ?
      WHERE id = ? AND tenant_id = ?`,
    [reservation.id, entryId, tenantId]
  );

  events.emit("waitlist.converted", {
    tenant_id: tenantId,
    entry_id: Number(entryId),
    reservation_id: reservation.id,
  });

  return { entry: await getEntry(tenantId, entryId), reservation };
}

module.exports = {
  WAITLIST_STATUSES,
  nextPosition,
  estimateWaitMinutes,
  getEntry,
  listWaitlist,
  joinWaitlist,
  notifyEntry,
  seatEntry,
  cancelEntry,
  convertToReservation,
};

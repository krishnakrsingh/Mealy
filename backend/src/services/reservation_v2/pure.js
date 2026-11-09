/**
 * Pure reservation-v2 helpers (no DB access).
 * Extracted from ../reservation_v2.service.js (facade): the status machine,
 * date/time normalisers, token generators and the public/staff projections.
 * The facade keeps every DB query; the export surface stays identical.
 */
const crypto = require("crypto");
const money = require("../../utils/money");

const RESERVATION_STATUSES = [
  "pending",
  "confirmed",
  "seated",
  "completed",
  "cancelled",
  "no_show",
  "waitlisted",
];

/** Allowed status transitions. */
const RESERVATION_TRANSITIONS = {
  pending: ["confirmed", "waitlisted", "cancelled", "no_show", "seated"],
  waitlisted: ["confirmed", "cancelled", "pending"],
  confirmed: ["seated", "cancelled", "no_show", "completed"],
  seated: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  no_show: [],
};

/** The reminder windows the scheduler looks for. */
const REMINDER_WINDOWS = [
  { key: "24h", hours: 24, column: "reminder_24h_sent_at" },
  { key: "2h", hours: 2, column: "reminder_2h_sent_at" },
];

/** How often the reminder sweep runs. */
function canTransitionReservation(from, to) {
  if (!RESERVATION_STATUSES.includes(to)) return false;
  if (!from) return true;
  if (from === to) return true;
  const allowed = RESERVATION_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Normalise a "HH:MM" / "HH:MM:SS" time.
 * @param {*} value
 * @returns {string} "HH:MM:SS"
 */
function normalizeTime(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const parts = raw.split(":");
  const hours = Number(parts[0]);
  const minutes = Number(parts[1] || 0);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
}

/**
 * Normalise a date to "YYYY-MM-DD".
 * @param {*} value
 * @returns {string|null}
 */
function normalizeDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * A random, opaque token used by the guest facing links.
 * @returns {string}
 */
function generatePublicToken() {
  return `res_${crypto.randomBytes(18).toString("hex")}`;
}

/**
 * A random booking code.
 * @returns {string}
 */
function generateUniqueCode() {
  return crypto.randomBytes(6).toString("hex");
}

/**
 * The public projection of a reservation (no owner notes, no deposit).
 * @param {object} reservation
 */
function publicReservation(reservation) {
  if (!reservation) return null;
  return {
    id: Number(reservation.id),
    unique_code: reservation.unique_code,
    guest_name: reservation.guest_name,
    guest_email: reservation.guest_email,
    customer_id: reservation.customer_id,
    booking_date: reservation.booking_date,
    booking_time: reservation.booking_time,
    people_count: Number(reservation.people_count || 0),
    duration_minutes: Number(reservation.duration_minutes || 90),
    occasion: reservation.occasion,
    status: reservation.status,
    table_title: reservation.table_title ?? null,
    cancellation_policy: reservation.cancellation_policy ?? null,
    client_notes: reservation.client_notes ?? null,
    created_at: reservation.created_at,
  };
}

/**
 * The full projection of a reservation (staff view).
 * @param {object} reservation
 */
function staffReservation(reservation) {
  if (!reservation) return null;
  return {
    ...reservation,
    id: Number(reservation.id),
    table_id: reservation.table_id === null ? null : Number(reservation.table_id),
    outlet_id: reservation.outlet_id === null ? null : Number(reservation.outlet_id),
    people_count: Number(reservation.people_count || 0),
    duration_minutes: Number(reservation.duration_minutes || 90),
    deposit_amount_minor: money.toMinor(reservation.deposit_amount || 0),
    deposit_amount: money.format(
      money.toMinor(reservation.deposit_amount || 0),
      reservation.currency || "INR"
    ),
    prepayment_status: reservation.prepayment_status || "none",
    prepaid_amount_minor: money.toMinor(reservation.prepaid_amount || 0),
  };
}

module.exports = {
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
};

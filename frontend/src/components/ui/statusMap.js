/**
 * The single source of truth for domain statuses.
 *
 * Every badge in the application reads its colour and its label from this
 * map, so "pending" is always amber and "cancelled" is always red — no matter
 * which screen renders it.
 *
 * A domain is a group of related statuses (order, payment, table, purchase
 * order, KOT, shift …). `getStatusMeta(domain, status)` returns
 * `{ label, tone }` and never throws: an unknown status degrades to a
 * humanised label with the neutral tone.
 */

/** Badge tones mapped to the daisyUI badge classes used by the app. */
export const STATUS_TONES = {
  neutral: "badge-ghost",
  info: "badge-info",
  success: "badge-success",
  warning: "badge-warning",
  error: "badge-error",
  accent: "badge-accent",
};

const tone = (name) => STATUS_TONES[name] || STATUS_TONES.neutral;

/**
 * @typedef {{label: string, tone: keyof typeof STATUS_TONES}} StatusMeta
 */

/** @type {Record<string, Record<string, StatusMeta>>} */
export const STATUS_MAP = {
  /* ------------------------------------------------------------------ *
   * Orders
   * ------------------------------------------------------------------ */
  order: {
    pending: { label: "Pending", tone: "warning" },
    placed: { label: "Placed", tone: "info" },
    confirmed: { label: "Confirmed", tone: "info" },
    accepted: { label: "Accepted", tone: "info" },
    preparing: { label: "Preparing", tone: "info" },
    cooking: { label: "Cooking", tone: "info" },
    ready: { label: "Ready", tone: "accent" },
    served: { label: "Served", tone: "success" },
    completed: { label: "Completed", tone: "success" },
    delivered: { label: "Delivered", tone: "success" },
    billed: { label: "Billed", tone: "success" },
    cancelled: { label: "Cancelled", tone: "error" },
    void: { label: "Void", tone: "error" },
    voided: { label: "Voided", tone: "error" },
    rejected: { label: "Rejected", tone: "error" },
    returned: { label: "Returned", tone: "warning" },
    refunded: { label: "Refunded", tone: "warning" },
    partially_paid: { label: "Partially paid", tone: "warning" },
    paid: { label: "Paid", tone: "success" },
    unpaid: { label: "Unpaid", tone: "error" },
    failed: { label: "Failed", tone: "error" },
    on_hold: { label: "On hold", tone: "warning" },
  },

  /* ------------------------------------------------------------------ *
   * Payments
   * ------------------------------------------------------------------ */
  payment: {
    pending: { label: "Pending", tone: "warning" },
    initiated: { label: "Initiated", tone: "info" },
    processing: { label: "Processing", tone: "info" },
    captured: { label: "Captured", tone: "success" },
    paid: { label: "Paid", tone: "success" },
    success: { label: "Success", tone: "success" },
    completed: { label: "Completed", tone: "success" },
    partially_paid: { label: "Partially paid", tone: "warning" },
    failed: { label: "Failed", tone: "error" },
    declined: { label: "Declined", tone: "error" },
    cancelled: { label: "Cancelled", tone: "error" },
    voided: { label: "Voided", tone: "error" },
    refunded: { label: "Refunded", tone: "warning" },
    partially_refunded: { label: "Partially refunded", tone: "warning" },
    requested: { label: "Requested", tone: "warning" },
    approved: { label: "Approved", tone: "success" },
    rejected: { label: "Rejected", tone: "error" },
    processing_refund: { label: "Processing refund", tone: "info" },
    unsettled: { label: "Unsettled", tone: "warning" },
  },

  /* ------------------------------------------------------------------ *
   * Tables
   * ------------------------------------------------------------------ */
  table: {
    available: { label: "Available", tone: "success" },
    occupied: { label: "Occupied", tone: "info" },
    reserved: { label: "Reserved", tone: "accent" },
    ordering: { label: "Ordering", tone: "info" },
    preparing: { label: "Preparing", tone: "info" },
    ready: { label: "Ready", tone: "accent" },
    billing: { label: "Billing", tone: "warning" },
    cleaning: { label: "Cleaning", tone: "warning" },
    unavailable: { label: "Unavailable", tone: "error" },
    blocked: { label: "Blocked", tone: "error" },
    inactive: { label: "Inactive", tone: "neutral" },
  },

  /* ------------------------------------------------------------------ *
   * Purchase orders / procurement
   * ------------------------------------------------------------------ */
  purchaseOrder: {
    draft: { label: "Draft", tone: "neutral" },
    submitted: { label: "Submitted", tone: "info" },
    pending_approval: { label: "Pending approval", tone: "warning" },
    approved: { label: "Approved", tone: "success" },
    rejected: { label: "Rejected", tone: "error" },
    ordered: { label: "Ordered", tone: "info" },
    partially_received: { label: "Partially received", tone: "warning" },
    received: { label: "Received", tone: "success" },
    completed: { label: "Completed", tone: "success" },
    closed: { label: "Closed", tone: "neutral" },
    cancelled: { label: "Cancelled", tone: "error" },
    overdue: { label: "Overdue", tone: "error" },
  },

  /* ------------------------------------------------------------------ *
   * Kitchen tickets (KOT)
   * ------------------------------------------------------------------ */
  kot: {
    queued: { label: "Queued", tone: "neutral" },
    fired: { label: "Fired", tone: "info" },
    preparing: { label: "Preparing", tone: "info" },
    cooking: { label: "Cooking", tone: "info" },
    ready: { label: "Ready", tone: "accent" },
    served: { label: "Served", tone: "success" },
    completed: { label: "Completed", tone: "success" },
    recalled: { label: "Recalled", tone: "warning" },
    cancelled: { label: "Cancelled", tone: "error" },
    voided: { label: "Voided", tone: "error" },
    late: { label: "Late", tone: "error" },
  },

  /* ------------------------------------------------------------------ *
   * Shifts, cash sessions and the business day
   * ------------------------------------------------------------------ */
  shift: {
    open: { label: "Open", tone: "success" },
    active: { label: "Active", tone: "success" },
    closing: { label: "Closing", tone: "warning" },
    closed: { label: "Closed", tone: "neutral" },
    completed: { label: "Completed", tone: "success" },
    reconciled: { label: "Reconciled", tone: "success" },
    variance: { label: "Variance", tone: "error" },
    missing: { label: "Missing", tone: "error" },
  },

  /* ------------------------------------------------------------------ *
   * Employees, leave and payroll
   * ------------------------------------------------------------------ */
  workforce: {
    present: { label: "Present", tone: "success" },
    absent: { label: "Absent", tone: "error" },
    late: { label: "Late", tone: "warning" },
    half_day: { label: "Half day", tone: "warning" },
    on_leave: { label: "On leave", tone: "info" },
    holiday: { label: "Holiday", tone: "info" },
    working: { label: "Working", tone: "success" },
    off: { label: "Off", tone: "neutral" },
    inactive: { label: "Inactive", tone: "neutral" },
    terminated: { label: "Terminated", tone: "error" },
    probation: { label: "Probation", tone: "info" },
  },

  leave: {
    pending: { label: "Pending", tone: "warning" },
    approved: { label: "Approved", tone: "success" },
    rejected: { label: "Rejected", tone: "error" },
    cancelled: { label: "Cancelled", tone: "neutral" },
    withdrawn: { label: "Withdrawn", tone: "neutral" },
  },

  payroll: {
    draft: { label: "Draft", tone: "neutral" },
    processing: { label: "Processing", tone: "info" },
    processed: { label: "Processed", tone: "success" },
    paid: { label: "Paid", tone: "success" },
    published: { label: "Published", tone: "success" },
    cancelled: { label: "Cancelled", tone: "error" },
  },

  /* ------------------------------------------------------------------ *
   * Delivery
   * ------------------------------------------------------------------ */
  delivery: {
    assigned: { label: "Assigned", tone: "info" },
    picked_up: { label: "Picked up", tone: "info" },
    on_the_way: { label: "On the way", tone: "accent" },
    out_for_delivery: { label: "Out for delivery", tone: "accent" },
    delivered: { label: "Delivered", tone: "success" },
    cancelled: { label: "Cancelled", tone: "error" },
    failed: { label: "Failed", tone: "error" },
    returned: { label: "Returned", tone: "warning" },
  },

  /* ------------------------------------------------------------------ *
   * Loyalty and gift cards
   * ------------------------------------------------------------------ */
  loyalty: {
    active: { label: "Active", tone: "success" },
    inactive: { label: "Inactive", tone: "neutral" },
    suspended: { label: "Suspended", tone: "warning" },
    expired: { label: "Expired", tone: "error" },
    redeemed: { label: "Redeemed", tone: "info" },
    earned: { label: "Earned", tone: "success" },
  },

  /* ------------------------------------------------------------------ *
   * Generic fallbacks — used by every other domain
   * ------------------------------------------------------------------ */
  generic: {
    active: { label: "Active", tone: "success" },
    inactive: { label: "Inactive", tone: "neutral" },
    enabled: { label: "Enabled", tone: "success" },
    disabled: { label: "Disabled", tone: "neutral" },
    pending: { label: "Pending", tone: "warning" },
    approved: { label: "Approved", tone: "success" },
    rejected: { label: "Rejected", tone: "error" },
    draft: { label: "Draft", tone: "neutral" },
    open: { label: "Open", tone: "info" },
    closed: { label: "Closed", tone: "neutral" },
    archived: { label: "Archived", tone: "neutral" },
    published: { label: "Published", tone: "success" },
    scheduled: { label: "Scheduled", tone: "info" },
    paused: { label: "Paused", tone: "warning" },
    failed: { label: "Failed", tone: "error" },
    success: { label: "Success", tone: "success" },
    sent: { label: "Sent", tone: "success" },
    queued: { label: "Queued", tone: "neutral" },
  },
};

/** Normalise a raw status coming from the API. */
export function normalizeStatus(status) {
  if (status === null || status === undefined) return "";
  return String(status)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/** "partially paid" -> "Partially paid" */
export function humanizeStatus(status) {
  const normalized = normalizeStatus(status);
  if (!normalized) return "—";
  const text = normalized.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Resolve the label and the tone of a status.
 *
 * @param {string} domain One of the keys of {@link STATUS_MAP}.
 * @param {string|number|null|undefined} status
 * @returns {StatusMeta}
 */
export function getStatusMeta(domain, status) {
  const group = STATUS_MAP[domain] || STATUS_MAP.generic;
  const key = normalizeStatus(status);

  if (key && group[key]) return group[key];
  if (key && STATUS_MAP.generic[key]) return STATUS_MAP.generic[key];

  return { label: humanizeStatus(status), tone: "neutral" };
}

/**
 * The daisyUI badge class of a status.
 * @param {string} domain
 * @param {string} status
 */
export function getStatusBadgeClass(domain, status) {
  return tone(getStatusMeta(domain, status).tone);
}

/**
 * The domains this module knows about.
 */
export const STATUS_DOMAINS = Object.keys(STATUS_MAP);

export default STATUS_MAP;

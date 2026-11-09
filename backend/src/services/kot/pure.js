/**
 * Pure kitchen order ticket (KOT) helpers (no DB access).
 * Extracted from ../kot.service.js (facade) — see note there.
 * KOT status transitions, ETA computation, throttle rules and
 * number formatting. Safe to unit-test without a database.
 */

const KOT_STATUSES = ["pending", "preparing", "ready", "served", "cancelled", "recalled"];

/** Allowed status transitions. */
const KOT_TRANSITIONS = {
  pending: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["served", "cancelled", "recalled"],
  served: ["recalled"],
  cancelled: ["recalled"],
  recalled: [],
};

/** Statuses that still occupy a kitchen slot. */
const OPEN_STATUSES = ["pending", "preparing"];

/**
 * Pure: derive the send state of items routed to a station.
 *
 * - `made_on_send` stations (bar / pre-made counters) consider the item
 *   prepared the moment the KOT is fired: batch + items are created "ready",
 *   ready_at == sent_at, and the ticket NEVER sits in the preparing queue.
 * - `holds_items` stations (pass / expo) keep the order items uncompleted
 *   ("held") until the waiter collects — collection is the "served" bump.
 *
 * @param {object|number} station station row or 0/1 flag for made_on_send
 * @param {boolean} [holdsItems] holds_items flag (when passing a bare flag)
 * @returns {{kotStatus: "pending"|"ready", itemStatus: "pending"|"ready", orderItemStatus: "preparing"|"completed"|"held", readyAtEqualsSentAt: boolean, inPreparingQueue: boolean, held: boolean}}
 */
function deriveSendState(station, holdsItems) {
  const row = typeof station === "object" && station !== null ? station : {};
  const madeOnSend =
    typeof station === "object" ? Number(station.made_on_send) === 1 : Number(station) === 1;
  const holds =
    typeof station === "object" ? Number(station.holds_items) === 1 : holdsItems === true;

  if (madeOnSend) {
    return {
      kotStatus: "ready",
      itemStatus: "ready",
      orderItemStatus: holds ? "held" : "completed",
      readyAtEqualsSentAt: true,
      inPreparingQueue: false,
      held: holds,
    };
  }

  return {
    kotStatus: "pending",
    itemStatus: "pending",
    orderItemStatus: "preparing",
    readyAtEqualsSentAt: false,
    inPreparingQueue: true,
    held: holds,
  };
}

/**
 * Pure: would a batch with this status appear in the "preparing" queue?
 * Made-on-send tickets jump straight to ready, so they must never surface
 * there.
 */
function isInPreparingQueue(status, station) {
  if (status === "preparing") return true;
  return status === "pending" && !(station && Number(station.made_on_send) === 1);
}

/**
 * Pure: is a status transition allowed?
 * @param {string} from
 * @param {string} to
 */
function canTransition(from, to) {
  if (!KOT_STATUSES.includes(from) || !KOT_STATUSES.includes(to)) return false;
  if (from === to) return true;
  return (KOT_TRANSITIONS[from] || []).includes(to);
}

/**
 * Pure: apply a status change and return the timestamp columns to write.
 *
 * @param {object} batch current batch (snake_case columns)
 * @param {string} to next status
 * @param {Date|string} [now]
 * @returns {{status: string, started_at: any, ready_at: any, served_at: any, cancelled_at: any, recalled_at: any}}
 */
function applyStatusChange(batch, to, now) {
  const stamp = now || new Date();
  const current = batch || {};
  const next = {
    status: to,
    started_at: current.started_at || null,
    ready_at: current.ready_at || null,
    served_at: current.served_at || null,
    cancelled_at: current.cancelled_at || null,
    recalled_at: current.recalled_at || null,
  };

  if (to === "preparing" && !next.started_at) next.started_at = stamp;
  if (to === "ready") {
    if (!next.started_at) next.started_at = stamp;
    next.ready_at = stamp;
  }
  if (to === "served") {
    if (!next.started_at) next.started_at = stamp;
    if (!next.ready_at) next.ready_at = stamp;
    next.served_at = stamp;
  }
  if (to === "cancelled") next.cancelled_at = stamp;
  if (to === "recalled") next.recalled_at = stamp;

  return next;
}

/**
 * Pure: build the human readable KOT number.
 * @param {string} stationCode
 * @param {string|Date} businessDate
 * @param {number} sequence
 */
function formatKotNumber(stationCode, businessDate, sequence) {
  const code = String(stationCode || "KOT").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const date = businessDate instanceof Date ? businessDate : new Date(businessDate);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${code}-${y}${m}${d}-${String(sequence).padStart(3, "0")}`;
}

/**
 * Pure: elapsed seconds between two timestamps.
 */
function secondsBetween(from, to) {
  if (!from || !to) return null;
  const start = from instanceof Date ? from.getTime() : new Date(from).getTime();
  const end = to instanceof Date ? to.getTime() : new Date(to).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / 1000));
}

/**
 * Pure: wait level of a ticket against the configured thresholds.
 * @param {number|null} elapsedSeconds
 * @param {number} warnMinutes
 * @param {number} criticalMinutes
 * @returns {"normal"|"warn"|"critical"}
 */
function waitLevel(elapsedSeconds, warnMinutes = 10, criticalMinutes = 20) {
  if (elapsedSeconds === null || elapsedSeconds === undefined) return "normal";
  const minutes = elapsedSeconds / 60;
  if (minutes >= criticalMinutes) return "critical";
  if (minutes >= warnMinutes) return "warn";
  return "normal";
}

/** Default cap on open tickets per station before new fires are held. */
const DEFAULT_MAX_TICKETS_PER_STATION = 50;
/** Fallback prep estimate (seconds) when a station has no completed history. */
const DEFAULT_AVG_PREP_SECONDS = 300;

/**
 * Pure: nearest-rank percentile of an ascending-sorted list.
 * @param {number[]} sorted
 * @param {number} p 0-100
 */
function percentile(sorted, p) {
  if (!sorted || !sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[index];
}

/**
 * Pure: summarise a list of prep times (seconds) into count + avg + p50 + p95.
 */
function summarizePrepTimes(values) {
  const sorted = (values || [])
    .filter((value) => Number.isFinite(Number(value)))
    .map(Number)
    .sort((a, b) => a - b);
  if (!sorted.length) {
    return { count: 0, avg: null, p50: null, p95: null, min: null, max: null };
  }
  const avg = Math.round(sorted.reduce((sum, v) => sum + v, 0) / sorted.length);
  return {
    count: sorted.length,
    avg,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

/**
 * Pure: should a new fire be held because the station is at its cap?
 */
function shouldHoldTicket(openCount, limit) {
  const cap = Number(limit) || DEFAULT_MAX_TICKETS_PER_STATION;
  return Number(openCount || 0) >= cap;
}

/** Pure: resolve the throttle cap from options / env / default. */
function resolveThrottleLimit(options = {}) {
  const fromOption = options.maxTicketsPerStation ?? options.max_tickets_per_station;
  if (Number.isInteger(fromOption) && fromOption > 0) return fromOption;
  const env = Number(process.env.KOT_MAX_TICKETS_PER_STATION);
  if (Number.isInteger(env) && env > 0) return env;
  return DEFAULT_MAX_TICKETS_PER_STATION;
}

/**
 * Pure: promised-ready estimate = now + own prep + backlog (pending x avg).
 * @returns {{promised_ready_at: Date, eta_seconds: number, eta_minutes: number}}
 */
function computePromisedReadyAt({ now, prepSecondsTotal, pendingCount = 0, avgPrepSeconds } = {}) {
  const base = now instanceof Date ? now : new Date(now ?? Date.now());
  const own = Math.max(0, Math.round(Number(prepSecondsTotal) || 0));
  const pending = Math.max(0, Number(pendingCount) || 0);
  let avg = Number(avgPrepSeconds);
  if (!Number.isFinite(avg) || avg <= 0) avg = own > 0 ? own : DEFAULT_AVG_PREP_SECONDS;
  avg = Math.round(avg);
  const etaSeconds = own > 0 || pending > 0 ? own + pending * avg : avg;
  const at = new Date(base.getTime() + etaSeconds * 1000);
  return {
    promised_ready_at: at,
    eta_seconds: etaSeconds,
    eta_minutes: Math.max(1, Math.ceil(etaSeconds / 60)),
  };
}

/**
 * Parse the JSON addon id list stored on order_items.
 * @param {string|Array|null} value
 * @returns {Array}
 */
function parseAddonIds(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

module.exports = {
  KOT_STATUSES,
  KOT_TRANSITIONS,
  OPEN_STATUSES,
  deriveSendState,
  isInPreparingQueue,
  canTransition,
  applyStatusChange,
  formatKotNumber,
  secondsBetween,
  waitLevel,
  DEFAULT_MAX_TICKETS_PER_STATION,
  DEFAULT_AVG_PREP_SECONDS,
  percentile,
  summarizePrepTimes,
  shouldHoldTicket,
  resolveThrottleLimit,
  computePromisedReadyAt,
  parseAddonIds,
};

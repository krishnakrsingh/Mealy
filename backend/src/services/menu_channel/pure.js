/**
 * Menu channel pure helpers/constants - extracted verbatim, no DB access.
 */
const pricing = require("../pricing.service");

/** The default window of a menu that has no window at all. */
const ALWAYS = Object.freeze({ from: null, to: null });

/**
 * Parse a `TIME` column into seconds since midnight.
 * @param {*} value
 * @returns {number|null}
 */
function parseClock(value) {
  return pricing.parseClock(value);
}

/**
 * Does the window of a menu cross midnight?
 *
 * A window crosses midnight when `ends_on_next_day` is set, or when the end
 * is not after the start (22:00 → 02:00).
 *
 * @param {{available_from?:*, available_to?:*, ends_on_next_day?:*}} menu
 * @returns {boolean}
 */
function crossesMidnight(menu) {
  if (!menu) return false;
  if (Number(menu.ends_on_next_day || 0) === 1) return true;
  const from = parseClock(menu.available_from);
  const to = parseClock(menu.available_to);
  if (from === null || to === null) return false;
  return to <= from;
}

/**
 * The weekday a menu window belongs to.
 *
 * When the window runs over midnight the "after midnight" tail belongs to the
 * day the window STARTED, so the weekday of the previous day is used.
 *
 * @param {Date} at
 * @param {boolean} wrap
 * @param {boolean} inTail `at` is inside the after-midnight tail
 * @returns {number} 0 (Sunday) .. 6 (Saturday)
 */
function menuDayIndex(at, wrap, inTail) {
  const day = at.getDay();
  if (!wrap || !inTail) return day;
  return (day + 6) % 7;
}

/**
 * Is the menu served at `at`?
 *
 * @param {object} menu
 * @param {Date} [at]
 * @returns {boolean}
 */
function isMenuActiveAt(menu, at = new Date()) {
  if (!menu) return false;
  if (Number(menu.is_active === undefined ? 1 : menu.is_active) === 0) return false;

  const from = parseClock(menu.available_from);
  const to = parseClock(menu.available_to);
  const seconds = at.getHours() * 3600 + at.getMinutes() * 60 + at.getSeconds();

  let inWindow = true;
  let inTail = false;

  if (from === null && to === null) {
    inWindow = true;
  } else if (from === null) {
    inWindow = seconds <= to;
  } else if (to === null) {
    inWindow = seconds >= from;
  } else if (from === to) {
    inWindow = true;
  } else if (from < to) {
    inWindow = seconds >= from && seconds <= to;
  } else {
    // 22:00 → 02:00 : the evening part and the after-midnight tail.
    inWindow = seconds >= from || seconds <= to;
    inTail = seconds <= to;
  }

  if (!inWindow) return false;

  // The weekday of the window is the one it STARTED on, so a window that runs
  // over midnight (Friday 22:00 → Saturday 02:00) still belongs to Friday.
  const day = menuDayIndex(at, crossesMidnight(menu), inTail);
  return dayMatches(menu.available_days, day);
}

/**
 * Does the `available_days` column contain the given weekday index?
 *
 * @param {*} value
 * @param {number} dayIndex
 * @returns {boolean}
 */
function dayMatches(value, dayIndex) {
  const days = pricing.parseAvailableDays(value);
  if (!days) return true;
  return days.has(dayIndex);
}

/**
 * Keep only the menus that are served at `at`.
 *
 * @param {object[]} menus
 * @param {Date} [at]
 * @returns {object[]}
 */
function filterActiveMenus(menus, at = new Date()) {
  if (!Array.isArray(menus)) return [];
  return menus.filter((menu) => isMenuActiveAt(menu, at));
}

/**
 * @param {object} row
 * @returns {object}
 */
function mapMenu(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    tenant_id: Number(row.tenant_id),
    name: row.name,
    code: row.code || null,
    description: row.description || null,
    available_from: row.available_from || null,
    available_to: row.available_to || null,
    available_days: row.available_days || null,
    ends_on_next_day: Number(row.ends_on_next_day || 0),
    is_active: Number(row.is_active === undefined ? 1 : row.is_active),
    sort_order: Number(row.sort_order || 100),
    created_at: row.created_at || null,
  };
}

/**
 * Normalise a `TIME` value to `HH:MM:SS`.
 * @param {*} value
 * @returns {string|null}
 */
function normalizeTime(value) {
  if (value === null || value === undefined || value === "") return null;
  const parts = String(value).split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] || 0);
  const s = Number(parts[2] || 0);
  if (!Number.isInteger(h) || !Number.isInteger(m) || !Number.isInteger(s)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) return null;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/**
 * Normalise the `available_days` column to a compact CSV.
 * @param {*} value
 * @returns {string|null}
 */
function normalizeDays(value) {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) {
    const days = value
      .map((entry) => {
        if (typeof entry === "number") return entry;
        const key = String(entry).slice(0, 3).toLowerCase();
        const index = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }[key];
        return index === undefined ? null : index;
      })
      .filter((entry) => entry !== null && entry >= 0 && entry <= 6);
    return days.length ? [...new Set(days)].sort().join(",") : null;
  }
  return String(value).trim() || null;
}

/** The switches of every channel, with their defaults. */
const DEFAULT_CHANNEL_SETTINGS = Object.freeze({
  waiter_mode: 0,
  kiosk_mode: 0,
  touch_mode: 0,
  kiosk_session_ttl_minutes: 30,
  kiosk_idle_timeout_seconds: 90,
  takeaway_menu_id: null,
  takeaway_packing_charge: 0,
  kiosk_code: null,
});

/**
 * The board state of a guest (qr_orders) takeaway order — pure.
 *
 * Guest orders carry `created / completed / cancelled` in the status column
 * (preparing/ready live in the timeline / KOT batches), so the board maps
 * the status column onto the board states exactly as specified:
 * created→new, preparing→preparing, ready→ready, completed/served→collected.
 *
 * @param {string|object} statusOrOrder
 * @returns {"new"|"preparing"|"ready"|"collected"}
 */
function guestTakeawayBoardState(statusOrOrder) {
  const status = String(
    statusOrOrder && typeof statusOrOrder === "object" ? statusOrOrder.status : statusOrOrder || ""
  );
  switch (status) {
    case "preparing": return "preparing";
    case "ready": return "ready";
    case "completed":
    case "served":
    case "collected": return "collected";
    default: return "new";
  }
}

/**
 * The states of the takeaway board, in the order they are walked through.
 *
 * @type {string[]}
 */
const TAKEAWAY_STATES = Object.freeze(["new", "preparing", "ready", "collected"]);

/**
 * The board state of a takeaway order — pure, so the board and the tests agree.
 *
 * @param {{kitchen_status?:string, status?:string, payment_status?:string}} order
 * @returns {"new"|"preparing"|"ready"|"collected"}
 */
function takeawayBoardState(order = {}) {
  if (String(order.status || "") === "cancelled") return "collected";
  switch (String(order.kitchen_status || "none")) {
    case "preparing": return "preparing";
    case "ready": return "ready";
    case "collected": return "collected";
    default: return "new";
  }
}

/**
 * Can the board move an order from `from` to `to`?
 *
 * The board only moves forward: new → preparing → ready → collected. The
 * "collected" handover is only allowed once the kitchen flagged the order
 * ready.
 *
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTakeawayTransition(from, to) {
  const fromIndex = TAKEAWAY_STATES.indexOf(from);
  const toIndex = TAKEAWAY_STATES.indexOf(to);
  if (fromIndex < 0 || toIndex < 0) return false;
  if (to === "collected" && from !== "ready") return false;
  return toIndex > fromIndex;
}

/**
 * The kitchen_status an order carries for a board state.
 *
 * @param {string} state
 * @returns {string}
 */
function takeawayKitchenStatus(state) {
  switch (state) {
    case "preparing": return "preparing";
    case "ready": return "ready";
    case "collected": return "collected";
    default: return "pending";
  }
}

module.exports = { ALWAYS, parseClock, crossesMidnight, menuDayIndex, isMenuActiveAt, dayMatches, filterActiveMenus, mapMenu, normalizeTime, normalizeDays, DEFAULT_CHANNEL_SETTINGS, guestTakeawayBoardState, TAKEAWAY_STATES, takeawayBoardState, canTakeawayTransition, takeawayKitchenStatus };

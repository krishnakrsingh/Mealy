/**
 * Server-side pricing for the guest (QR) ordering flow.
 *
 * SECURITY CONTRACT
 * -----------------
 * The phone NEVER tells the server what something costs. `repriceCart()` loads
 * every price from the database (menu item / variant / addon), applies
 * availability rules, tax (inclusive or exclusive) and the service charge, and
 * returns the authoritative line + cart totals. Any price supplied by the
 * client is dropped in `normalizeRequestedItems()` before a single row is read.
 *
 * All arithmetic happens in integer minor units (paise). Conversion to
 * DECIMAL(14,2) happens at the persistence boundary via `money.toMajor()`.
 *
 * The pricing core is deliberately free of I/O so it can be unit tested
 * without a database (`node --test test/guest/`).
 */

const { query } = require("../db/pool");
const money = require("../utils/money");
const { AppError } = require("../utils/errors");

const MAX_CART_LINES = 60;
const MAX_LINE_QUANTITY = 50;
const MAX_ADDONS_PER_LINE = 20;

const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/** Guest-facing order lifecycle stages (also used as `order_events.event_type`). */
const ORDER_STAGES = ["received", "preparing", "ready", "served", "cancelled"];

/* -------------------------------------------------------------------------- */
/* Small numeric helpers                                                       */
/* -------------------------------------------------------------------------- */

/**
 * @param {*} value
 * @param {number} fallback
 * @returns {number}
 */
function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {*} value major-unit amount (number or decimal string)
 * @param {string} currency
 * @returns {number} integer minor units
 */
function toMinor(value, currency = "INR") {
  return money.toMinor(value ?? 0, currency);
}

/**
 * @param {number} minor
 * @param {string} currency
 * @returns {number} major units (DECIMAL boundary)
 */
function toMajor(minor, currency = "INR") {
  return money.toMajor(Math.round(num(minor)), currency);
}

/* -------------------------------------------------------------------------- */
/* Availability windows                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Parse a `TIME` column into seconds since midnight.
 * @param {*} value "HH:MM" / "HH:MM:SS"
 * @returns {number|null}
 */
function parseClock(value) {
  if (value === null || value === undefined || value === "") return null;
  const parts = String(value).split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] || 0);
  const s = Number(parts[2] || 0);
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
  return h * 3600 + m * 60 + s;
}

/**
 * Is `now` inside the [from, to] window?
 * A window where `from > to` wraps around midnight (e.g. 18:00 → 02:00).
 * @param {Date} now
 * @param {*} from
 * @param {*} to
 * @returns {boolean}
 */
function withinTimeWindow(now, from, to) {
  const f = parseClock(from);
  const t = parseClock(to);
  const n = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  if (f === null && t === null) return true;
  if (f === null) return n <= t; // only an upper bound
  if (t === null) return n >= f; // only a lower bound
  if (f === t) return true;
  if (f < t) return n >= f && n <= t;
  return n >= f || n <= t; // wraps midnight
}

/**
 * Parse an `available_days` column.
 * Accepts "1,2,3", "mon,tue", "1-5" or "0" (0 = Sunday).
 * @param {*} value
 * @returns {Set<number>|null} null = every day
 */
function parseAvailableDays(value) {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).toLowerCase().trim();
  if (!raw) return null;
  const days = new Set();
  for (const chunk of raw.split(/[,\s|]+/)) {
    if (!chunk) continue;
    if (/^\d+$/.test(chunk)) {
      const n = Number(chunk);
      if (n >= 0 && n <= 6) days.add(n);
      continue;
    }
    const range = chunk.match(/^(\d)-(\d)$/);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from >= 0 && to <= 6) {
        for (let i = from; i <= to; i += 1) days.add(i);
      }
      continue;
    }
    const key = chunk.slice(0, 3);
    if (DAY_INDEX[key] !== undefined) days.add(DAY_INDEX[key]);
  }
  return days.size ? days : null;
}

/**
 * @param {Date} now
 * @param {*} value `available_days` column
 * @returns {boolean}
 */
function withinAvailableDays(now, value) {
  const days = parseAvailableDays(value);
  if (!days) return true;
  return days.has(now.getDay());
}

/**
 * Availability of a single menu item (category + item level rules).
 * @param {object} item
 * @param {{now?: Date}} [opts]
 * @returns {boolean}
 */
function isItemAvailable(item, { now = new Date() } = {}) {
  if (!item) return false;
  if (num(item.is_enabled, 1) === 0) return false;
  if (num(item.is_available, 1) === 0) return false;
  if (item.archived_at) return false;

  const category = item.category_info;
  if (category) {
    if (num(category.is_enabled, 1) === 0) return false;
    if (num(category.is_guest_visible, 1) === 0) return false;
  }

  if (!withinTimeWindow(now, item.available_from, item.available_to)) return false;
  if (!withinAvailableDays(now, item.available_days)) return false;
  return true;
}

/**
 * Is a time-window menu currently served?
 * @param {object} menu
 * @param {{now?: Date}} [opts]
 * @returns {boolean}
 */
function isMenuActive(menu, { now = new Date() } = {}) {
  if (!menu) return false;
  if (num(menu.is_active, 1) === 0) return false;
  if (!withinAvailableDays(now, menu.available_days)) return false;
  return withinTimeWindow(now, menu.available_from, menu.available_to);
}

/**
 * An item that belongs to one or more menus is only orderable while at least
 * one of those menus is served. Items without a menu mapping are unrestricted.
 * @param {object[]} menus
 * @param {{now?: Date}} [opts]
 * @returns {boolean}
 */
function isItemInActiveMenu(menus, { now = new Date() } = {}) {
  if (!Array.isArray(menus) || menus.length === 0) return true;
  return menus.some((menu) => isMenuActive(menu, { now }));
}

/* -------------------------------------------------------------------------- */
/* Line / cart maths                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Compute one authoritative line total.
 *
 * - `exclusive` tax: added on top of the gross amount.
 * - `inclusive` tax: already contained in the gross amount (the guest pays the
 *   advertised price; the tax portion is extracted for reporting).
 * - anything else: no tax.
 *
 * @param {{baseMinor?:number, addonMinor?:number, quantity?:number, taxRate?:number, taxType?:string}} line
 * @returns {{quantity:number, unit_base_minor:number, unit_addon_minor:number,
 *            gross_minor:number, tax_minor:number, taxable_minor:number, line_total_minor:number}}
 */
function computeLineTotals(line = {}) {
  const quantity = Math.min(Math.max(Math.floor(num(line.quantity, 1)) || 1, 1), MAX_LINE_QUANTITY);
  const unitBase = Math.max(0, Math.round(num(line.baseMinor)));
  const unitAddon = Math.max(0, Math.round(num(line.addonMinor)));
  const gross = (unitBase + unitAddon) * quantity;
  const rate = num(line.taxRate);
  const type = String(line.taxType || "other").toLowerCase();

  let tax = 0;
  let taxable = gross;
  let total = gross;

  if (gross > 0 && rate > 0) {
    if (type === "inclusive") {
      tax = gross - Math.round((gross * 100) / (100 + rate));
      taxable = gross - tax;
      total = gross;
    } else if (type === "exclusive") {
      tax = money.percentOf(gross, rate);
      taxable = gross;
      total = gross + tax;
    }
  }

  return {
    quantity,
    unit_base_minor: unitBase,
    unit_addon_minor: unitAddon,
    gross_minor: gross,
    tax_minor: tax,
    taxable_minor: taxable,
    line_total_minor: total,
  };
}

/**
 * Aggregate line totals into cart totals.
 * The service charge is a percentage of the pre-tax subtotal.
 * @param {object[]} lines
 * @param {{serviceChargePercent?:number}} [opts]
 */
function computeCartTotals(lines = [], { serviceChargePercent = 0 } = {}) {
  const list = Array.isArray(lines) ? lines : [];
  const gross_total_minor = list.reduce((sum, l) => sum + num(l.gross_minor), 0);
  const items_total_minor = list.reduce((sum, l) => sum + num(l.taxable_minor), 0);
  const tax_total_minor = list.reduce((sum, l) => sum + num(l.tax_minor), 0);
  const service_charge_minor = money.percentOf(items_total_minor, num(serviceChargePercent));
  const payable_total_minor = items_total_minor + tax_total_minor + service_charge_minor;

  return {
    gross_total_minor,
    items_total_minor,
    tax_total_minor,
    service_charge_minor,
    service_charge_percent: num(serviceChargePercent),
    payable_total_minor,
  };
}

/* -------------------------------------------------------------------------- */
/* Request normalisation                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the client cart into a trusted shape.
 *
 * ONLY these fields are read: item id, variant id, addon ids, quantity, notes.
 * `price`, `total`, `amount` and any other money field supplied by the phone
 * is intentionally ignored — the server is the only price authority.
 *
 * @param {Array} items
 * @returns {Array<{item_id:number, variant_id:number|null, addon_ids:number[], quantity:number, notes:string|null}>}
 */
function normalizeRequestedItems(items) {
  const list = Array.isArray(items) ? items : [];
  const out = [];

  for (const raw of list.slice(0, MAX_CART_LINES)) {
    if (!raw || typeof raw !== "object") continue;

    const itemId = Number(raw.item_id ?? raw.itemId ?? raw.id);
    if (!Number.isInteger(itemId) || itemId <= 0) continue;

    const variantRaw = raw.variant_id ?? raw.variantId ?? null;
    const variantId =
      variantRaw === null || variantRaw === undefined || variantRaw === ""
        ? null
        : Number(variantRaw);
    if (variantId !== null && (!Number.isInteger(variantId) || variantId <= 0)) continue;

    const addonSource = raw.addon_ids ?? raw.addons_ids ?? raw.addons ?? [];
    const addonIds = [];
    if (Array.isArray(addonSource)) {
      for (const entry of addonSource.slice(0, MAX_ADDONS_PER_LINE)) {
        const id = Number(typeof entry === "object" && entry !== null ? entry.id : entry);
        if (Number.isInteger(id) && id > 0 && !addonIds.includes(id)) addonIds.push(id);
      }
    }

    const requestedQty = Math.floor(num(raw.quantity, 1));
    const quantity = Math.min(Math.max(requestedQty || 1, 1), MAX_LINE_QUANTITY);
    const notes = typeof raw.notes === "string" ? raw.notes.trim().slice(0, 250) || null : null;

    out.push({ item_id: itemId, variant_id: variantId, addon_ids: addonIds, quantity, notes });
  }

  return out;
}

/* -------------------------------------------------------------------------- */
/* Database loader                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Load every price-bearing row needed to reprice a cart.
 * All queries are tenant-scoped and parameterised.
 *
 * @param {number} tenantId
 * @param {Array} requested normalised cart lines
 * @param {{now?: Date}} [opts]
 * @returns {Promise<{items: Map, variants: Map, addons: Map, menusByItem: Map}>}
 */
async function loadMenuDataFromDb(tenantId, requested, { now = new Date() } = {}) {
  const unique = (values) => [...new Set(values.filter((v) => v !== null && v !== undefined))];

  const itemIds = unique(requested.map((r) => r.item_id));
  const variantIds = unique(requested.map((r) => r.variant_id));
  const addonIds = unique(requested.flatMap((r) => r.addon_ids));

  const items = new Map();
  const variants = new Map();
  const addons = new Map();
  const menusByItem = new Map();

  if (itemIds.length) {
    const rows = await query(
      `SELECT i.id, i.title, i.price, i.tax_id, i.category AS category_id,
              i.is_enabled, i.is_available, i.available_from, i.available_to,
              i.available_days, i.archived_at,
              t.rate AS tax_rate, t.type AS tax_type,
              c.is_enabled AS category_is_enabled,
              c.is_guest_visible AS category_is_guest_visible
         FROM menu_items i
         LEFT JOIN taxes t ON t.id = i.tax_id AND t.tenant_id = i.tenant_id
         LEFT JOIN categories c ON c.id = i.category AND c.tenant_id = i.tenant_id
        WHERE i.tenant_id = ? AND i.id IN (${itemIds.map(() => "?").join(",")})`,
      [tenantId, ...itemIds]
    );

    for (const row of rows) {
      items.set(Number(row.id), {
        ...row,
        id: Number(row.id),
        category_info: {
          is_enabled: row.category_is_enabled,
          is_guest_visible: row.category_is_guest_visible,
        },
      });
    }
  }

  if (variantIds.length) {
    const rows = await query(
      `SELECT id, item_id, title, price
         FROM menu_item_variants
        WHERE tenant_id = ? AND id IN (${variantIds.map(() => "?").join(",")})`,
      [tenantId, ...variantIds]
    );
    for (const row of rows) variants.set(Number(row.id), { ...row, id: Number(row.id), item_id: Number(row.item_id) });
  }

  if (addonIds.length) {
    const rows = await query(
      `SELECT id, item_id, title, price
         FROM menu_item_addons
        WHERE tenant_id = ? AND id IN (${addonIds.map(() => "?").join(",")})`,
      [tenantId, ...addonIds]
    );
    for (const row of rows) addons.set(Number(row.id), { ...row, id: Number(row.id), item_id: Number(row.item_id) });
  }

  if (itemIds.length) {
    const rows = await query(
      `SELECT m.id, m.name, m.available_from, m.available_to, m.available_days,
              m.ends_on_next_day, m.is_active, mim.menu_item_id
         FROM menus m
         JOIN menu_items_map mim
           ON mim.menu_id = m.id AND mim.tenant_id = m.tenant_id
        WHERE m.tenant_id = ?
          AND mim.menu_item_id IN (${itemIds.map(() => "?").join(",")})
          AND mim.is_active = 1`,
      [tenantId, ...itemIds]
    );
    for (const row of rows) {
      const itemId = Number(row.menu_item_id);
      const list = menusByItem.get(itemId) || [];
      list.push(row);
      menusByItem.set(itemId, list);
    }
  }

  return { items, variants, addons, menusByItem, now };
}

/* -------------------------------------------------------------------------- */
/* The repricer                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Reprice a guest cart against the database.
 *
 * @param {number} tenantId
 * @param {{items?: Array, currency?: string, serviceChargePercent?: number, now?: Date}} cart
 * @param {{loadMenuData?: Function}} [deps] injection seam used by the tests
 * @returns {Promise<{currency:string, lines:object[], totals:object, rejected:object[]}>}
 */
async function repriceCart(tenantId, cart = {}, deps = {}) {
  const currency = String(cart.currency || "INR").toUpperCase();
  const now = cart.now instanceof Date ? cart.now : new Date();
  const requested = normalizeRequestedItems(cart.items);

  if (!requested.length) {
    throw AppError.badRequest("CART_EMPTY", "Cart is empty");
  }

  const load = deps.loadMenuData || loadMenuDataFromDb;
  const menuData = await load(tenantId, requested, { now });

  const items = menuData.items instanceof Map ? menuData.items : new Map(Object.entries(menuData.items || {}));
  const variants = menuData.variants instanceof Map ? menuData.variants : new Map(Object.entries(menuData.variants || {}));
  const addons = menuData.addons instanceof Map ? menuData.addons : new Map(Object.entries(menuData.addons || {}));
  const menusByItem = menuData.menusByItem instanceof Map ? menuData.menusByItem : new Map(Object.entries(menuData.menusByItem || {}));

  const lines = [];
  const rejected = [];

  for (const request of requested) {
    const item = items.get(request.item_id);
    if (!item) {
      rejected.push({ item_id: request.item_id, reason: "ITEM_NOT_FOUND" });
      continue;
    }

    if (!isItemAvailable(item, { now })) {
      rejected.push({ item_id: request.item_id, reason: "ITEM_UNAVAILABLE" });
      continue;
    }

    const menus = menusByItem.get(request.item_id) || [];
    if (!isItemInActiveMenu(menus, { now })) {
      rejected.push({ item_id: request.item_id, reason: "MENU_NOT_SERVED" });
      continue;
    }

    let unitBaseMinor = toMinor(item.price, currency);
    let variant = null;
    if (request.variant_id !== null) {
      variant = variants.get(request.variant_id);
      if (!variant || Number(variant.item_id) !== Number(item.id)) {
        rejected.push({ item_id: request.item_id, reason: "VARIANT_NOT_FOUND" });
        continue;
      }
      unitBaseMinor = toMinor(variant.price, currency);
    }

    let addonMinor = 0;
    const addonRows = [];
    let invalidAddon = false;
    for (const addonId of request.addon_ids) {
      const addon = addons.get(addonId);
      if (!addon || Number(addon.item_id) !== Number(item.id)) {
        invalidAddon = true;
        break;
      }
      const addonPriceMinor = toMinor(addon.price, currency);
      addonMinor += addonPriceMinor;
      addonRows.push({ id: Number(addon.id), title: addon.title, price_minor: addonPriceMinor });
    }
    if (invalidAddon) {
      rejected.push({ item_id: request.item_id, reason: "ADDON_NOT_FOUND" });
      continue;
    }

    const totals = computeLineTotals({
      baseMinor: unitBaseMinor,
      addonMinor,
      quantity: request.quantity,
      taxRate: item.tax_rate,
      taxType: item.tax_type,
    });

    lines.push({
      item_id: Number(item.id),
      title: item.title,
      variant_id: variant ? Number(variant.id) : null,
      variant_title: variant ? variant.title : null,
      addon_ids: addonRows.map((a) => a.id),
      addons: addonRows,
      notes: request.notes,
      tax_rate: num(item.tax_rate),
      tax_type: String(item.tax_type || "other"),
      ...totals,
    });
  }

  if (!lines.length) {
    throw AppError.unprocessable(
      "NO_ORDERABLE_ITEMS",
      "None of the requested items are currently available"
    );
  }

  const totals = computeCartTotals(lines, {
    serviceChargePercent: num(cart.serviceChargePercent),
  });

  return { currency, lines, totals, rejected };
}

/**
 * Shape the repriced cart for the API: minor units + formatted strings.
 * @param {{currency:string, lines:object[], totals:object, rejected:object[]}} priced
 */
function toMoneyPayload(priced) {
  const { currency = "INR", lines = [], totals = {}, rejected = [] } = priced || {};

  return {
    currency,
    lines: lines.map((line) => ({
      ...line,
      unit_base_minor: line.unit_base_minor,
      unit_base_formatted: money.format(line.unit_base_minor, currency),
      unit_addon_minor: line.unit_addon_minor,
      line_total_minor: line.line_total_minor,
      line_total_formatted: money.format(line.line_total_minor, currency),
      tax_minor: line.tax_minor,
      tax_formatted: money.format(line.tax_minor, currency),
    })),
    totals: {
      ...totals,
      items_total_formatted: money.format(totals.items_total_minor, currency),
      tax_total_formatted: money.format(totals.tax_total_minor, currency),
      service_charge_formatted: money.format(totals.service_charge_minor, currency),
      payable_total_formatted: money.format(totals.payable_total_minor, currency),
    },
    rejected,
  };
}

module.exports = {
  repriceCart,
  computeLineTotals,
  computeCartTotals,
  normalizeRequestedItems,
  isItemAvailable,
  isMenuActive,
  isItemInActiveMenu,
  withinTimeWindow,
  withinAvailableDays,
  parseAvailableDays,
  parseClock,
  loadMenuDataFromDb,
  toMoneyPayload,
  toMinor,
  toMajor,
  ORDER_STAGES,
  MAX_CART_LINES,
  MAX_LINE_QUANTITY,
};

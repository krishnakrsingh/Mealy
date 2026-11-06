/**
 * Menu channels.
 *
 * A tenant can publish several menus (breakfast / lunch / dinner / takeaway …).
 * A menu has an availability window (`available_from` … `available_to`), a set
 * of weekdays (`available_days`) and the flag `ends_on_next_day` that declares
 * that the window runs over midnight (22:00 → 02:00).
 *
 * The menu ↔ dish mapping lives in `menu_items_map` and may override the price
 * of a dish for that menu only.
 *
 * The resolver (`resolveActiveMenus`) is the single source of truth for
 * "which menu is served right now" — the POS and the guest menu both use it.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const pricing = require("./pricing.service");
const events = require("./events.service");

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
 * The menus of a tenant, ordered for display.
 *
 * @param {number} tenantId
 * @param {{includeInactive?:boolean}} [opts]
 * @returns {Promise<object[]>}
 */
async function listMenusDB(tenantId, { includeInactive = true } = {}) {
  const rows = await query(
    `SELECT id, tenant_id, name, code, description, available_from, available_to,
            available_days, ends_on_next_day, is_active, sort_order, created_at
       FROM menus
      WHERE tenant_id = ?
      ORDER BY sort_order, id`,
    [tenantId]
  );

  return rows
    .filter((row) => (includeInactive ? true : Number(row.is_active) === 1))
    .map(mapMenu);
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
 * Create a menu.
 *
 * @param {number} tenantId
 * @param {object} data
 * @returns {Promise<object>}
 */
async function createMenuDB(tenantId, data = {}) {
  const name = String(data.name || "").trim();
  if (!name) {
    throw AppError.badRequest("MENU_NAME_REQUIRED", "The menu needs a name");
  }

  const result = await query(
    `INSERT INTO menus
       (tenant_id, name, code, description, available_from, available_to, available_days,
        ends_on_next_day, is_active, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      name,
      data.code ? String(data.code).trim() : null,
      data.description ? String(data.description).trim() : null,
      normalizeTime(data.available_from),
      normalizeTime(data.available_to),
      normalizeDays(data.available_days),
      data.ends_on_next_day ? 1 : 0,
      data.is_active === false ? 0 : 1,
      Number(data.sort_order) || 100,
    ]
  );

  const row = await queryOne("SELECT * FROM menus WHERE id = ? AND tenant_id = ?", [
    result.insertId,
    tenantId,
  ]);
  return mapMenu(row);
}

/**
 * Update a menu.
 *
 * @param {number} tenantId
 * @param {number} menuId
 * @param {object} data
 * @returns {Promise<object>}
 */
async function updateMenuDB(tenantId, menuId, data = {}) {
  const existing = await queryOne("SELECT * FROM menus WHERE id = ? AND tenant_id = ?", [
    menuId,
    tenantId,
  ]);
  if (!existing) {
    throw AppError.notFound("MENU_NOT_FOUND", "Menu not found");
  }

  const sets = [];
  const params = [];

  if (data.name !== undefined) {
    const name = String(data.name).trim();
    if (!name) throw AppError.badRequest("MENU_NAME_REQUIRED", "The menu needs a name");
    sets.push("name = ?");
    params.push(name);
  }
  if (data.code !== undefined) {
    sets.push("code = ?");
    params.push(data.code ? String(data.code).trim() : null);
  }
  if (data.description !== undefined) {
    sets.push("description = ?");
    params.push(data.description ? String(data.description).trim() : null);
  }
  if (data.available_from !== undefined) {
    sets.push("available_from = ?");
    params.push(normalizeTime(data.available_from));
  }
  if (data.available_to !== undefined) {
    sets.push("available_to = ?");
    params.push(normalizeTime(data.available_to));
  }
  if (data.available_days !== undefined) {
    sets.push("available_days = ?");
    params.push(normalizeDays(data.available_days));
  }
  if (data.ends_on_next_day !== undefined) {
    sets.push("ends_on_next_day = ?");
    params.push(data.ends_on_next_day ? 1 : 0);
  }
  if (data.is_active !== undefined) {
    sets.push("is_active = ?");
    params.push(data.is_active ? 1 : 0);
  }
  if (data.sort_order !== undefined) {
    sets.push("sort_order = ?");
    params.push(Number(data.sort_order) || 100);
  }

  if (sets.length) {
    params.push(menuId, tenantId);
    await query(`UPDATE menus SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, params);
  }

  const row = await queryOne("SELECT * FROM menus WHERE id = ? AND tenant_id = ?", [
    menuId,
    tenantId,
  ]);
  return mapMenu(row);
}

/**
 * Delete a menu (and, by cascade, its mapping).
 *
 * @param {number} tenantId
 * @param {number} menuId
 * @returns {Promise<{deleted:boolean}>}
 */
async function deleteMenuDB(tenantId, menuId) {
  const result = await query("DELETE FROM menus WHERE id = ? AND tenant_id = ?", [
    menuId,
    tenantId,
  ]);
  if (!result?.affectedRows) {
    throw AppError.notFound("MENU_NOT_FOUND", "Menu not found");
  }
  return { deleted: true, id: Number(menuId) };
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

/**
 * The dishes of a menu with the price override of that menu.
 *
 * @param {number} tenantId
 * @param {number} menuId
 * @returns {Promise<object[]>}
 */
async function listMenuItemsDB(tenantId, menuId) {
  const rows = await query(
    `SELECT mim.id, mim.menu_id, mim.menu_item_id, mim.sort_order, mim.is_active,
            mim.price_override, mim.is_available,
            i.title, i.description, i.price, i.image, i.tax_id, i.category AS category_id,
            i.is_enabled, i.is_available AS item_is_available, i.available_from,
            i.available_to, i.available_days,
            t.rate AS tax_rate, t.type AS tax_type, t.title AS tax_title,
            c.title AS category_title
       FROM menu_items_map mim
       JOIN menu_items i ON i.id = mim.menu_item_id AND i.tenant_id = mim.tenant_id
       LEFT JOIN taxes t ON t.id = i.tax_id AND t.tenant_id = i.tenant_id
       LEFT JOIN categories c ON c.id = i.category AND c.tenant_id = i.tenant_id
      WHERE mim.tenant_id = ? AND mim.menu_id = ?
      ORDER BY mim.sort_order, i.title`,
    [tenantId, menuId]
  );

  return rows.map((row) => ({
    id: Number(row.id),
    menu_id: Number(row.menu_id),
    menu_item_id: Number(row.menu_item_id),
    title: row.title,
    description: row.description || null,
    image: row.image || null,
    base_price: Number(row.price || 0),
    price: row.price_override === null || row.price_override === undefined
      ? Number(row.price || 0)
      : Number(row.price_override),
    price_override: row.price_override === null || row.price_override === undefined
      ? null
      : Number(row.price_override),
    has_override: row.price_override !== null && row.price_override !== undefined,
    tax_id: row.tax_id === null ? null : Number(row.tax_id),
    tax_rate: Number(row.tax_rate || 0),
    tax_type: row.tax_type || null,
    tax_title: row.tax_title || null,
    category_id: row.category_id === null ? null : Number(row.category_id),
    category_title: row.category_title || null,
    sort_order: Number(row.sort_order || 100),
    is_active: Number(row.is_active === undefined ? 1 : row.is_active),
    is_available: Number(row.is_available === undefined ? 1 : row.is_available),
    item_is_available: Number(row.item_is_available === undefined ? 1 : row.item_is_available),
    item_enabled: Number(row.is_enabled === undefined ? 1 : row.is_enabled),
    available_from: row.available_from || null,
    available_to: row.available_to || null,
    available_days: row.available_days || null,
  }));
}

/**
 * Add a dish to a menu (or update the mapping when it already exists).
 *
 * @param {number} tenantId
 * @param {number} menuId
 * @param {number} menuItemId
 * @param {object} [opts] { price_override, sort_order, is_active }
 * @returns {Promise<object>}
 */
async function addMenuItemToMenuDB(tenantId, menuId, menuItemId, opts = {}) {
  const menu = await queryOne("SELECT id FROM menus WHERE id = ? AND tenant_id = ?", [
    menuId,
    tenantId,
  ]);
  if (!menu) throw AppError.notFound("MENU_NOT_FOUND", "Menu not found");

  const item = await queryOne(
    "SELECT id FROM menu_items WHERE id = ? AND tenant_id = ?",
    [menuItemId, tenantId]
  );
  if (!item) throw AppError.notFound("MENU_ITEM_NOT_FOUND", "Menu item not found");

  const priceOverride =
    opts.price_override === null || opts.price_override === undefined
      ? null
      : Number(opts.price_override);

  await query(
    `INSERT INTO menu_items_map
       (menu_id, menu_item_id, tenant_id, sort_order, is_active, price_override, is_available)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       sort_order = VALUES(sort_order),
       is_active = VALUES(is_active),
       price_override = VALUES(price_override),
       is_available = VALUES(is_available)`,
    [
      menuId,
      menuItemId,
      tenantId,
      Number(opts.sort_order) || 100,
      opts.is_active === false ? 0 : 1,
      priceOverride,
      opts.is_available === false ? 0 : 1,
    ]
  );

  const row = await queryOne(
    "SELECT id FROM menu_items_map WHERE menu_id = ? AND menu_item_id = ? AND tenant_id = ?",
    [menuId, menuItemId, tenantId]
  );

  return {
    id: Number(row.id),
    menu_id: Number(menuId),
    menu_item_id: Number(menuItemId),
    price_override: priceOverride,
    sort_order: Number(opts.sort_order) || 100,
    is_active: opts.is_active === false ? 0 : 1,
  };
}

/**
 * Update the mapping of a dish inside a menu.
 *
 * @param {number} tenantId
 * @param {number} mappingId
 * @param {object} data
 * @returns {Promise<object>}
 */
async function updateMenuItemMappingDB(tenantId, mappingId, data = {}) {
  const existing = await queryOne(
    "SELECT * FROM menu_items_map WHERE id = ? AND tenant_id = ?",
    [mappingId, tenantId]
  );
  if (!existing) {
    throw AppError.notFound("MENU_ITEM_NOT_FOUND", "This dish is not in the menu");
  }

  const sets = [];
  const params = [];

  if (data.price_override !== undefined) {
    sets.push("price_override = ?");
    params.push(
      data.price_override === null ? null : Number(data.price_override)
    );
  }
  if (data.sort_order !== undefined) {
    sets.push("sort_order = ?");
    params.push(Number(data.sort_order) || 100);
  }
  if (data.is_active !== undefined) {
    sets.push("is_active = ?");
    params.push(data.is_active ? 1 : 0);
  }
  if (data.is_available !== undefined) {
    sets.push("is_available = ?");
    params.push(data.is_available ? 1 : 0);
  }

  if (sets.length) {
    params.push(mappingId, tenantId);
    await query(
      `UPDATE menu_items_map SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      params
    );
  }

  const row = await queryOne(
    "SELECT * FROM menu_items_map WHERE id = ? AND tenant_id = ?",
    [mappingId, tenantId]
  );
  return {
    id: Number(row.id),
    menu_id: Number(row.menu_id),
    menu_item_id: Number(row.menu_item_id),
    price_override: row.price_override === null ? null : Number(row.price_override),
    sort_order: Number(row.sort_order || 100),
    is_active: Number(row.is_active === undefined ? 1 : row.is_active),
    is_available: Number(row.is_available === undefined ? 1 : row.is_available),
  };
}

/**
 * Remove a dish from a menu.
 *
 * @param {number} tenantId
 * @param {number} menuId
 * @param {number} menuItemId
 * @returns {Promise<{deleted:boolean}>}
 */
async function removeMenuItemFromMenuDB(tenantId, menuId, menuItemId) {
  const result = await query(
    "DELETE FROM menu_items_map WHERE menu_id = ? AND menu_item_id = ? AND tenant_id = ?",
    [menuId, menuItemId, tenantId]
  );
  return { deleted: result?.affectedRows > 0 };
}

/**
 * RESOLVE THE MENUS THAT ARE SERVED RIGHT NOW.
 *
 * @param {number} tenantId
 * @param {Date|string} [at] the moment to resolve for (defaults to now)
 * @returns {Promise<{at:string, menus:object[], items:object[]}>}
 */
async function resolveActiveMenus(tenantId, at = new Date()) {
  const moment = at instanceof Date ? at : new Date(at);
  const menus = await listMenusDB(tenantId, { includeInactive: false });
  const active = filterActiveMenus(menus, moment);

  const items = [];
  for (const menu of active) {
    const menuItems = await listMenuItemsDB(tenantId, menu.id);
    for (const item of menuItems) {
      if (!item.is_active) continue;
      if (!item.is_available) continue;
      if (!item.item_enabled) continue;
      if (!item.item_is_available) continue;
      if (
        !pricing.isItemAvailable(
          {
            is_enabled: item.item_enabled,
            is_available: item.item_is_available,
            available_from: item.available_from,
            available_to: item.available_to,
            available_days: item.available_days,
          },
          { now: moment }
        )
      ) {
        continue;
      }
      items.push({ ...item, menu_id: menu.id, menu_name: menu.name });
    }
  }

  return {
    at: moment.toISOString(),
    menus: active,
    items,
  };
}

/**
 * The menu that is served right now, plus the dishes it offers.
 *
 * @param {number} tenantId
 * @param {Date} [at]
 * @returns {Promise<object|null>}
 */
async function resolveCurrentMenuDB(tenantId, at = new Date()) {
  const resolved = await resolveActiveMenus(tenantId, at);
  if (!resolved.menus.length) return null;
  const menu = resolved.menus[0];
  return { ...menu, items: resolved.items.filter((i) => i.menu_id === menu.id) };
}

/**
 * Check that a menu is served — used before an order is accepted on it.
 *
 * @param {number} tenantId
 * @param {number} menuId
 * @param {Date} [at]
 * @returns {Promise<object>}
 */
async function requireActiveMenuDB(tenantId, menuId, at = new Date()) {
  const row = await queryOne("SELECT * FROM menus WHERE id = ? AND tenant_id = ?", [
    menuId,
    tenantId,
  ]);
  if (!row) throw AppError.notFound("MENU_NOT_FOUND", "Menu not found");

  const menu = mapMenu(row);
  if (!isMenuActiveAt(menu, at)) {
    throw AppError.unprocessable("MENU_NOT_SERVED", "This menu is not served right now");
  }
  return menu;
}

/**
 * Replace the whole mapping of a menu in one transaction.
 *
 * @param {number} tenantId
 * @param {number} menuId
 * @param {Array<{menu_item_id:number, price_override?:number|null, sort_order?:number, is_active?:boolean}>} items
 * @returns {Promise<{count:number}>}
 */
async function replaceMenuItemsDB(tenantId, menuId, items = []) {
  return withTransaction(async (conn) => {
    const [menus] = await conn.query(
      "SELECT id FROM menus WHERE id = ? AND tenant_id = ? LIMIT 1",
      [menuId, tenantId]
    );
    if (!menus.length) {
      throw AppError.notFound("MENU_NOT_FOUND", "Menu not found");
    }

    await conn.query(
      "DELETE FROM menu_items_map WHERE menu_id = ? AND tenant_id = ?",
      [menuId, tenantId]
    );

    for (const entry of items) {
      const menuItemId = Number(entry.menu_item_id);
      if (!Number.isInteger(menuItemId) || menuItemId <= 0) continue;
      await conn.query(
        `INSERT INTO menu_items_map
           (menu_id, menu_item_id, tenant_id, sort_order, is_active, price_override, is_available)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          menuId,
          menuItemId,
          tenantId,
          Number(entry.sort_order) || 100,
          entry.is_active === false ? 0 : 1,
          entry.price_override === null || entry.price_override === undefined
            ? null
            : Number(entry.price_override),
          entry.is_available === false ? 0 : 1,
        ]
      );
    }

    return { count: items.length };
  });
}

/* -------------------------------------------------------------------------- */
/* Channel settings                                                             */
/* -------------------------------------------------------------------------- */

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
 * The channel configuration of a tenant (and optionally of one outlet).
 *
 * @param {number} tenantId
 * @param {number} [outletId] 0 = the tenant wide configuration
 * @returns {Promise<object>}
 */
async function getChannelSettingsDB(tenantId, outletId = 0) {
  const outlet = Number(outletId) || 0;

  let row = null;
  if (outlet) {
    row = await queryOne(
      "SELECT * FROM channel_settings WHERE tenant_id = ? AND outlet_id = ? LIMIT 1",
      [tenantId, outlet]
    );
  }
  if (!row) {
    row = await queryOne(
      "SELECT * FROM channel_settings WHERE tenant_id = ? AND outlet_id = 0 LIMIT 1",
      [tenantId]
    );
  }

  return {
    ...DEFAULT_CHANNEL_SETTINGS,
    ...(row
      ? {
          waiter_mode: Number(row.waiter_mode || 0),
          kiosk_mode: Number(row.kiosk_mode || 0),
          touch_mode: Number(row.touch_mode || 0),
          kiosk_session_ttl_minutes: Number(row.kiosk_session_ttl_minutes || 30),
          kiosk_idle_timeout_seconds: Number(row.kiosk_idle_timeout_seconds || 90),
          takeaway_menu_id:
            row.takeaway_menu_id === null ? null : Number(row.takeaway_menu_id),
          takeaway_packing_charge: Number(row.takeaway_packing_charge || 0),
          kiosk_code: row.kiosk_code || null,
        }
      : {}),
    tenant_id: Number(tenantId),
    outlet_id: outlet,
  };
}

/**
 * Resolve the public code of a kiosk screen into its tenant and outlet.
 *
 * The kiosk is a public screen: the code is what tells the API which tenant
 * the screen belongs to (the same idea as the QR code of the guest menu).
 *
 * @param {string} code
 * @returns {Promise<{tenant_id:number, outlet_id:number, settings:object}|null>}
 */
async function resolveKioskCodeDB(code) {
  const clean = String(code || "").trim();
  if (!clean) return null;

  const row = await queryOne(
    "SELECT * FROM channel_settings WHERE kiosk_code = ? AND is_active = 1 LIMIT 1",
    [clean]
  );
  if (!row) return null;

  return {
    tenant_id: Number(row.tenant_id),
    outlet_id: Number(row.outlet_id || 0),
    settings: await getChannelSettingsDB(Number(row.tenant_id), Number(row.outlet_id || 0)),
  };
}

/**
 * Create or update the channel configuration.
 *
 * @param {number} tenantId
 * @param {object} data
 * @returns {Promise<object>}
 */
async function upsertChannelSettingsDB(tenantId, data = {}) {
  const outletId = Number(data.outlet_id) || 0;
  const current = await getChannelSettingsDB(tenantId, outletId);

  const next = {
    waiter_mode: data.waiter_mode === undefined ? current.waiter_mode : data.waiter_mode ? 1 : 0,
    kiosk_mode: data.kiosk_mode === undefined ? current.kiosk_mode : data.kiosk_mode ? 1 : 0,
    touch_mode: data.touch_mode === undefined ? current.touch_mode : data.touch_mode ? 1 : 0,
    kiosk_session_ttl_minutes:
      data.kiosk_session_ttl_minutes === undefined
        ? current.kiosk_session_ttl_minutes
        : Math.max(1, Number(data.kiosk_session_ttl_minutes) || 30),
    kiosk_idle_timeout_seconds:
      data.kiosk_idle_timeout_seconds === undefined
        ? current.kiosk_idle_timeout_seconds
        : Math.max(15, Number(data.kiosk_idle_timeout_seconds) || 90),
    takeaway_menu_id:
      data.takeaway_menu_id === undefined
        ? current.takeaway_menu_id
        : data.takeaway_menu_id === null || data.takeaway_menu_id === ""
          ? null
          : Number(data.takeaway_menu_id),
    takeaway_packing_charge:
      data.takeaway_packing_charge === undefined
        ? current.takeaway_packing_charge
        : Math.max(0, Number(data.takeaway_packing_charge) || 0),
    kiosk_code:
      data.kiosk_code === undefined
        ? current.kiosk_code
        : data.kiosk_code === null || data.kiosk_code === ""
          ? null
          : String(data.kiosk_code).trim().slice(0, 64),
  };

  await query(
    `INSERT INTO channel_settings
       (tenant_id, outlet_id, waiter_mode, kiosk_mode, touch_mode,
        kiosk_session_ttl_minutes, kiosk_idle_timeout_seconds, takeaway_menu_id,
        takeaway_packing_charge, kiosk_code, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE
       waiter_mode = VALUES(waiter_mode),
       kiosk_mode = VALUES(kiosk_mode),
       touch_mode = VALUES(touch_mode),
       kiosk_session_ttl_minutes = VALUES(kiosk_session_ttl_minutes),
       kiosk_idle_timeout_seconds = VALUES(kiosk_idle_timeout_seconds),
       takeaway_menu_id = VALUES(takeaway_menu_id),
       takeaway_packing_charge = VALUES(takeaway_packing_charge),
       kiosk_code = VALUES(kiosk_code),
       is_active = 1`,
    [
      tenantId,
      outletId,
      next.waiter_mode,
      next.kiosk_mode,
      next.touch_mode,
      next.kiosk_session_ttl_minutes,
      next.kiosk_idle_timeout_seconds,
      next.takeaway_menu_id,
      next.takeaway_packing_charge,
      next.kiosk_code,
    ]
  );

  return getChannelSettingsDB(tenantId, outletId);
}

/**
 * The takeaway channel: the menu of the takeaway orders and the packing
 * charge that goes with them.
 *
 * @param {number} tenantId
 * @param {Date} [at]
 * @returns {Promise<{menu:object|null, items:object[], packing_charge:number, is_enabled:boolean}>}
 */
async function getTakeawayMenuDB(tenantId, at = new Date()) {
  const settings = await getChannelSettingsDB(tenantId);
  const active = await resolveActiveMenus(tenantId, at);

  let menu = null;
  let items = [];

  if (settings.takeaway_menu_id) {
    const row = await queryOne("SELECT * FROM menus WHERE id = ? AND tenant_id = ?", [
      settings.takeaway_menu_id,
      tenantId,
    ]);
    if (row) {
      menu = mapMenu(row);
      items = await listMenuItemsDB(tenantId, menu.id);
    }
  } else if (active.menus.length) {
    menu = active.menus[0];
    items = active.items.filter((item) => item.menu_id === menu.id);
  }

  let packingCharge = Number(settings.takeaway_packing_charge || 0);
  if (!packingCharge) {
    const store = await queryOne(
      "SELECT packing_charge FROM store_details WHERE tenant_id = ? LIMIT 1",
      [tenantId]
    );
    packingCharge = Number(store?.packing_charge || 0);
  }

  return {
    menu,
    items,
    packing_charge: packingCharge,
    is_enabled: Boolean(menu),
  };
}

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
 * The takeaway board: the takeaway orders that are on their way.
 *
 * Phase 3 union: POS `orders` takeaway rows are untouched; guest takeaway
 * orders (`qr_orders` with `delivery_type='takeaway'`) are merged into the
 * SAME response with the same field names (`token_no` carries the guest
 * order id, `table_id` is null, `order_type='takeaway'`,
 * `source='guest'`). `notes` carries the pickup/customer context since
 * `qr_orders` has no notes column. `board_state` derives from the status
 * column; `eta` reuses `deriveEtaForOrder` where KOTs exist, else null.
 *
 * @param {number} tenantId
 * @param {{limit?:number}} [opts]
 * @returns {Promise<object[]>}
 */
async function listTakeawayOrdersDB(tenantId, { limit = 100 } = {}) {
  const cap = Math.min(Number(limit) || 100, 200);
  const rows = await query(
    `SELECT o.id, o.token_no, o.table_id, o.order_type, o.source, o.status,
            o.payment_status, o.kitchen_status, o.created_at, o.notes, o.customer_type,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count,
            (SELECT COALESCE(SUM(oi.price * oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id) AS amount
       FROM orders o
      WHERE o.tenant_id = ?
        AND (o.order_type = 'takeaway' OR o.source = 'kiosk')
        AND o.status <> 'cancelled'
      ORDER BY o.created_at DESC
      LIMIT ?`,
    [tenantId, cap]
  );

  const pos = rows.map((row) => ({
    id: Number(row.id),
    token_no: row.token_no === null ? null : Number(row.token_no),
    table_id: row.table_id === null ? null : Number(row.table_id),
    order_type: row.order_type || "takeaway",
    source: row.source || "pos",
    status: row.status,
    payment_status: row.payment_status,
    kitchen_status: row.kitchen_status || "none",
    customer_type: row.customer_type || "WALKIN",
    item_count: Number(row.item_count || 0),
    amount: Number(row.amount || 0),
    notes: row.notes || null,
    created_at: row.created_at || null,
    customer_name: null,
    customer_phone: null,
    pickup_time: null,
    eta: null,
    is_ready: ["served", "ready", "collected"].includes(String(row.kitchen_status || "")),
    board_state: takeawayBoardState(row),
  }));

  // Guest takeaway orders (Phase 3). `qr_orders.order_source` stays 'qr';
  // `delivery_type='takeaway'` (set from the channel on insert) is the marker.
  let guestRows = [];
  try {
    guestRows = await query(
      `SELECT q.id, q.date, q.customer_type, q.customer_id, q.status,
              q.payment_status, q.total_amount, q.customer_name, q.pickup_time,
              (SELECT COUNT(*) FROM qr_order_items qi WHERE qi.order_id = q.id) AS item_count
         FROM qr_orders q
        WHERE q.tenant_id = ?
          AND q.delivery_type = 'takeaway'
          AND q.status <> 'cancelled'
        ORDER BY q.date DESC
        LIMIT ?`,
      [tenantId, cap]
    );
  } catch (error) {
    // A pre-041 database without the takeaway columns must not take the
    // board down: the POS rows still win.
    guestRows = [];
  }

  let guestEtaFn = null;
  try {
    const guestOrder = require("./guest_order.service");
    if (typeof guestOrder.deriveEtaForOrder === "function") {
      guestEtaFn = guestOrder.deriveEtaForOrder.bind(guestOrder);
    }
  } catch (error) {
    guestEtaFn = null;
  }

  const guest = [];
  for (const row of guestRows || []) {
    const boardState = guestTakeawayBoardState(row.status);
    const pickupLabel = row.pickup_time
      ? `Pickup ${new Date(row.pickup_time).toISOString()}`
      : null;
    const notes = [pickupLabel, row.customer_name ? `Guest: ${row.customer_name}` : null]
      .filter(Boolean)
      .join(" · ") || null;

    let eta = null;
    if (guestEtaFn) {
      try {
        eta = await guestEtaFn(tenantId, Number(row.id));
      } catch (error) {
        eta = null;
      }
    }

    guest.push({
      id: Number(row.id),
      token_no: Number(row.id),
      table_id: null,
      order_type: "takeaway",
      source: "guest",
      status: row.status,
      payment_status: row.payment_status ?? null,
      kitchen_status: boardState === "new" ? "none" : boardState,
      customer_type: row.customer_type || "WALKIN",
      item_count: Number(row.item_count || 0),
      amount: Number(row.total_amount || 0),
      notes,
      created_at: row.date || null,
      customer_name: row.customer_name ?? null,
      customer_phone: row.customer_id ?? null,
      pickup_time: row.pickup_time ?? null,
      eta,
      is_ready: boardState === "ready" || boardState === "collected",
      board_state: boardState,
    });
  }

  const merged = [...pos, ...guest].sort((a, b) => {
    const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
    if (timeB !== timeA) return timeB - timeA;
    return (b.id || 0) - (a.id || 0);
  });

  return merged.slice(0, cap);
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

/**
 * Move a takeaway order along the board (new → preparing → ready → collected).
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @param {string} state the target board state
 * @param {{actor?:string, actorRole?:string}} [meta]
 * @returns {Promise<object>} the updated order on the board
 */
async function setTakeawayOrderStateDB(tenantId, orderId, state, meta = {}) {
  const cleanState = String(state || "").trim();
  if (!TAKEAWAY_STATES.includes(cleanState)) {
    throw AppError.badRequest(
      "INVALID_TAKEAWAY_STATE",
      `Unknown takeaway state: ${cleanState}`
    );
  }

  const order = await queryOne(
    `SELECT id, token_no, kitchen_status, status, payment_status, order_type, source
       FROM orders
      WHERE tenant_id = ? AND id = ?
        AND (order_type = 'takeaway' OR source = 'kiosk')
        AND status <> 'cancelled'`,
    [tenantId, Number(orderId)]
  );
  if (!order) {
    throw AppError.notFound("TAKEAWAY_ORDER_NOT_FOUND", "Takeaway order not found");
  }

  const from = takeawayBoardState(order);
  if (from === cleanState) {
    throw AppError.conflict("TAKEAWAY_STATE_UNCHANGED", "The order is already in this state");
  }
  if (!canTakeawayTransition(from, cleanState)) {
    throw AppError.conflict(
      "INVALID_TAKEAWAY_TRANSITION",
      `A takeaway order cannot move from ${from} to ${cleanState}`
    );
  }

  const nextKitchenStatus = takeawayKitchenStatus(cleanState);

  await withTransaction(async (conn) => {
    await conn.query(
      "UPDATE orders SET kitchen_status = ? WHERE id = ? AND tenant_id = ?",
      [nextKitchenStatus, order.id, tenantId]
    );
    await conn.query(
      `INSERT INTO order_events
         (tenant_id, order_id, event_type, actor, actor_role, before_data, after_data)
       VALUES (?, ?, 'takeaway.state_changed', ?, ?, ?, ?)`,
      [
        tenantId,
        order.id,
        meta.actor || null,
        meta.actorRole || null,
        JSON.stringify({ kitchen_status: order.kitchen_status || null, board_state: from }),
        JSON.stringify({ kitchen_status: nextKitchenStatus, board_state: cleanState }),
      ]
    );
  });

  events.emit("order.takeaway_state_changed", {
    tenant_id: tenantId,
    order_id: order.id,
    from,
    to: cleanState,
    actor: meta.actor || null,
  });

  return {
    id: Number(order.id),
    token_no: order.token_no === null ? null : Number(order.token_no),
    kitchen_status: nextKitchenStatus,
    board_state: cleanState,
  };
}

module.exports = {
  ALWAYS,
  DEFAULT_CHANNEL_SETTINGS,
  parseClock,
  crossesMidnight,
  menuDayIndex,
  dayMatches,
  isMenuActiveAt,
  filterActiveMenus,
  mapMenu,
  normalizeTime,
  normalizeDays,
  listMenusDB,
  createMenuDB,
  updateMenuDB,
  deleteMenuDB,
  listMenuItemsDB,
  addMenuItemToMenuDB,
  updateMenuItemMappingDB,
  removeMenuItemFromMenuDB,
  replaceMenuItemsDB,
  resolveActiveMenus,
  resolveCurrentMenuDB,
  requireActiveMenuDB,
  getChannelSettingsDB,
  upsertChannelSettingsDB,
  resolveKioskCodeDB,
  getTakeawayMenuDB,
  listTakeawayOrdersDB,
  TAKEAWAY_STATES,
  takeawayBoardState,
  guestTakeawayBoardState,
  canTakeawayTransition,
  takeawayKitchenStatus,
  setTakeawayOrderStateDB,
};

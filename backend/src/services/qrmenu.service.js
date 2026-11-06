/**
 * QR menu domain service.
 *
 * Resolves a QR code to its tenant (+ optional table), serves the guest menu
 * with all availability rules applied, and owns the per-tenant guest menu
 * branding / configuration.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const { CONFIG } = require("../config");
const money = require("../utils/money");
const pricing = require("./pricing.service");
const menuChannel = require("./menu_channel.service");
const events = require("./events.service");

const DEFAULT_BRAND = {
  primary_color: "#16a34a",
  theme_mode: "light",
  logo_url: null,
  welcome_text: null,
  show_prices: 1,
  prices_include_tax: 1,
  show_categories: 1,
  hidden_categories: null,
  allow_call_waiter: 1,
  allow_self_checkout: 0,
  support_phone: null,
  footer_text: null,
};

/* -------------------------------------------------------------------------- */
/* Channels (B12 — backlog 8.9, delivery-specific menu)                        */
/*                                                                            */
/* A menu may serve one ordering channel only: dine-in / takeaway / delivery / */
/* aggregator. `all` (the default of the column, and of every legacy row)     */
/* serves every channel. The price of a dish inside a menu can be overridden  */
/* per channel (`menu_items_map.channel_price_overrides` JSON).               */
/* -------------------------------------------------------------------------- */

/** The ordering channels a menu can serve. */
const MENU_CHANNELS = ["all", "dine_in", "takeaway", "delivery", "aggregator"];

/**
 * Normalise a requested channel.
 * @param {*} channel
 * @returns {string} one of MENU_CHANNELS (default "all")
 */
function normalizeChannel(channel) {
  const value = String(channel || "all").toLowerCase().trim();
  return MENU_CHANNELS.includes(value) ? value : "all";
}

/**
 * Does a menu serve the requested channel?
 *
 * A menu with no channel (legacy row) or `all` serves every channel;
 * a channel-specific menu only serves exactly that channel.
 *
 * @param {object} menu
 * @param {string} channel normalised channel
 * @returns {boolean}
 */
function menuServesChannel(menu, channel) {
  const menuChannel = String(menu?.channel || "all").toLowerCase().trim() || "all";
  if (menuChannel === "all") return true;
  return menuChannel === channel;
}

/**
 * Parse the `channel_price_overrides` JSON of a mapping row.
 * @param {*} raw
 * @returns {object} { "<channel>": number }
 */
function parseChannelOverrides(raw) {
  if (raw === null || raw === undefined || raw === "") return {};
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return {};
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

  const overrides = {};
  for (const [key, value] of Object.entries(parsed)) {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) overrides[String(key).toLowerCase()] = n;
  }
  return overrides;
}

/**
 * The effective price of a dish inside a menu for a channel.
 *
 * Precedence: channel override > mapping price_override > base item price.
 *
 * @param {object} mapRow a menu_items_map row (may carry price_override +
 *                        channel_price_overrides)
 * @param {string} channel normalised channel
 * @param {*} basePrice major-unit price of the menu item itself
 * @returns {number} major units
 */
function resolveChannelPrice(mapRow, channel, basePrice) {
  const base = Number(basePrice || 0);
  if (!mapRow) return base;

  const overrides = parseChannelOverrides(mapRow.channel_price_overrides);
  if (overrides[channel] !== undefined) return overrides[channel];

  if (mapRow.price_override !== null && mapRow.price_override !== undefined) {
    return Number(mapRow.price_override);
  }
  return base;
}

/**
 * Pick the mapping row that decides the channel price: an exact channel menu
 * beats an `all` menu; ties break on the lowest menu id.
 *
 * @param {Array<object>} rows channel-eligible menu_items_map rows (joined with menus)
 * @param {string} channel normalised channel
 * @returns {object|null}
 */
function pickChannelMapping(rows, channel) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const normalise = (row) => String(row.channel || "all").toLowerCase();
  const exact = rows.filter((row) => normalise(row) === channel && channel !== "all");
  const pool = exact.length ? exact : rows.filter((row) => normalise(row) === "all");
  if (!pool.length) return null;
  return pool.reduce((best, row) => (Number(row.menu_id) < Number(best.menu_id) ? row : best), pool[0]);
}

/**
 * Channel-aware loader for `pricing.repriceCart` (the `deps.loadMenuData` seam).
 *
 * Same shape as `pricing.loadMenuDataFromDb`, but the menu rows of
 * `menusByItem` only come from menus that serve the requested channel — so a
 * dish that lives only in the delivery menu is rejected (`MENU_NOT_SERVED`)
 * for every other channel, and accepted for the delivery checkout.
 *
 * @param {number} tenantId
 * @param {Array} requested normalised cart lines
 * @param {{now?: Date, channel?: string}} [opts]
 */
async function loadChannelMenuData(tenantId, requested, { now = new Date(), channel = "all" } = {}) {
  const activeChannel = normalizeChannel(channel);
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
      `SELECT m.id, m.name, m.channel, m.available_from, m.available_to, m.available_days,
              m.ends_on_next_day, m.is_active,
              mim.menu_item_id, mim.price_override, mim.channel_price_overrides
         FROM menus m
         JOIN menu_items_map mim
           ON mim.menu_id = m.id AND mim.tenant_id = m.tenant_id
        WHERE m.tenant_id = ?
          AND mim.menu_item_id IN (${itemIds.map(() => "?").join(",")})
          AND mim.is_active = 1`,
      [tenantId, ...itemIds]
    );
    for (const row of rows) {
      if (!menuServesChannel(row, activeChannel)) continue;
      const itemId = Number(row.menu_item_id);
      const list = menusByItem.get(itemId) || [];
      list.push(row);
      menusByItem.set(itemId, list);
    }
  }

  return { items, variants, addons, menusByItem, now };
}

/**
 * Resolve a QR code into its tenant and (optionally) the table it belongs to.
 *
 * A QR code is either
 *   - the store level code (`store_details.unique_qr_code`), or
 *   - a table code (`store_tables.qr_token`).
 *
 * @param {string} qrcode
 * @param {{tableId?:string|null}} [opts] legacy AES-encrypted table id
 * @returns {Promise<{tenantId:number, table:object|null}>}
 */
async function resolveQrContext(qrcode, { tableId = null } = {}) {
  const code = String(qrcode || "").trim();
  if (!code) {
    throw AppError.notFound("QR_NOT_FOUND", "QR code not found");
  }

  // 1) Table QR token.
  const tableRow = await queryOne(
    `SELECT id, tenant_id, table_title, floor, seating_capacity, status, qr_token,
            pin_hash, pin_expires_at, activated_at, is_active
       FROM store_tables
      WHERE qr_token = ?
      LIMIT 1`,
    [code]
  );

  if (tableRow) {
    return {
      tenantId: Number(tableRow.tenant_id),
      table: {
        id: Number(tableRow.id),
        table_title: tableRow.table_title,
        floor: tableRow.floor,
        seating_capacity:
          tableRow.seating_capacity === null ? null : Number(tableRow.seating_capacity),
        status: tableRow.status,
        is_active: tableRow.is_active === null ? 1 : Number(tableRow.is_active),
        has_pin: Boolean(tableRow.pin_hash),
        pin_expires_at: tableRow.pin_expires_at,
      },
    };
  }

  // 2) Store level QR code.
  const storeRow = await queryOne(
    "SELECT tenant_id FROM store_details WHERE unique_qr_code = ? LIMIT 1",
    [code]
  );

  if (!storeRow) {
    throw AppError.notFound("QR_NOT_FOUND", "QR code not found");
  }

  const tenantId = Number(storeRow.tenant_id);
  let table = null;

  // 3) Legacy flow: the table is passed as an AES encrypted id in the query string.
  if (tableId) {
    const legacy = await queryOne(
      `SELECT id, table_title, floor, seating_capacity, status
         FROM store_tables
        WHERE tenant_id = ? AND AES_DECRYPT(UNHEX(?), ?) = HEX(id)
        LIMIT 1`,
      [tenantId, String(tableId), CONFIG.ENCRYPTION_KEY || ""]
    );
    if (legacy) {
      table = {
        id: Number(legacy.id),
        table_title: legacy.table_title,
        floor: legacy.floor,
        seating_capacity:
          legacy.seating_capacity === null ? null : Number(legacy.seating_capacity),
        status: legacy.status,
        is_active: 1,
        has_pin: false,
        pin_expires_at: null,
      };
    }
  }

  return { tenantId, table };
}

/**
 * Store configuration used by the guest flows.
 * @param {number} tenantId
 */
async function getStoreConfig(tenantId) {
  const row = await queryOne(
    `SELECT tenant_id, store_image, store_name, address, phone, email, currency,
            is_qr_menu_enabled, unique_qr_code, is_qr_order_enabled, is_feedback_enabled,
            unique_id, service_charge
       FROM store_details
      WHERE tenant_id = ?
      LIMIT 1`,
    [tenantId]
  );

  if (!row) {
    throw AppError.notFound("STORE_NOT_FOUND", "Store not found");
  }

  return {
    ...row,
    currency: String(row.currency || "INR").toUpperCase(),
    service_charge_percent: Number(row.service_charge || 0),
  };
}

/**
 * Per-tenant guest menu branding / configuration.
 * @param {number} tenantId
 */
async function getGuestMenuConfig(tenantId) {
  const row = await queryOne(
    "SELECT * FROM guest_menu_settings WHERE tenant_id = ? LIMIT 1",
    [tenantId]
  );

  let hidden = null;
  if (row?.hidden_categories) {
    try {
      const parsed = typeof row.hidden_categories === "string"
        ? JSON.parse(row.hidden_categories)
        : row.hidden_categories;
      hidden = Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : null;
    } catch (error) {
      hidden = null;
    }
  }

  return {
    ...DEFAULT_BRAND,
    ...(row || {}),
    hidden_categories: hidden,
  };
}

/**
 * Create or update the guest menu branding.
 * @param {number} tenantId
 * @param {object} settings
 */
async function upsertGuestMenuConfig(tenantId, settings = {}) {
  const allowed = [
    "primary_color",
    "theme_mode",
    "logo_url",
    "welcome_text",
    "show_prices",
    "prices_include_tax",
    "show_categories",
    "hidden_categories",
    "allow_call_waiter",
    "allow_self_checkout",
    "support_phone",
    "footer_text",
  ];

  const data = {};
  for (const key of allowed) {
    if (settings[key] === undefined) continue;
    if (key === "hidden_categories") {
      const list = Array.isArray(settings[key])
        ? settings[key].map(Number).filter(Number.isFinite)
        : null;
      data.hidden_categories = list === null ? null : JSON.stringify(list);
      continue;
    }
    data[key] = settings[key];
  }

  if (!Object.keys(data).length) {
    return getGuestMenuConfig(tenantId);
  }

  const columns = Object.keys(data);
  const placeholders = columns.map(() => "?").join(", ");
  const updates = columns
    .filter((c) => c !== "id")
    .map((c) => `${c} = VALUES(${c})`)
    .join(", ");

  await query(
    `INSERT INTO guest_menu_settings (tenant_id, ${columns.join(", ")})
     VALUES (?, ${placeholders})
     ON DUPLICATE KEY UPDATE ${updates}`,
    [tenantId, ...columns.map((c) => data[c])]
  );

  return getGuestMenuConfig(tenantId);
}

/**
 * Load the guest menu with every availability rule applied.
 *
 * `opts.channel` selects the ordering channel ("dine_in" | "takeaway" |
 * "delivery" | "aggregator" | "all"). Only the menus that serve the channel
 * are considered, and the per-channel price override of the mapping wins over
 * the plain override and the base price.
 *
 * The payload also carries the active `banners` (8.10) of the tenant.
 *
 * @param {number} tenantId
 * @param {{now?: Date, config?: object, channel?: string}} [opts]
 */
async function getGuestMenu(tenantId, { now = new Date(), config = null, channel = "all" } = {}) {
  const brand = config || (await getGuestMenuConfig(tenantId));
  const activeChannel = normalizeChannel(channel);

  const categoryRows = await query(
    `SELECT id, title, is_enabled, is_guest_visible, sort_order, image
       FROM categories
      WHERE tenant_id = ?
      ORDER BY sort_order, id`,
    [tenantId]
  );

  const hidden = new Set((brand.hidden_categories || []).map(Number));
  const categories = categoryRows
    .filter((c) => Number(c.is_enabled) === 1)
    .filter((c) => Number(c.is_guest_visible) === 1)
    .filter((c) => !hidden.has(Number(c.id)))
    .map((c) => ({
      id: Number(c.id),
      title: c.title,
      is_enabled: Number(c.is_enabled),
      is_guest_visible: Number(c.is_guest_visible),
      sort_order: Number(c.sort_order || 100),
      image: c.image || null,
    }));

  const itemRows = await query(
    `SELECT i.id, i.title, i.description, i.price, i.net_price, i.tax_id, i.image,
            i.category AS category_id, i.is_enabled, i.is_available, i.available_from,
            i.available_to, i.available_days, i.archived_at, i.sort_order, i.is_veg,
            i.calories, i.allergens, i.prep_time_minutes,
            t.title AS tax_title, t.rate AS tax_rate, t.type AS tax_type,
            c.title AS category_title
       FROM menu_items i
       LEFT JOIN taxes t ON t.id = i.tax_id AND t.tenant_id = i.tenant_id
       LEFT JOIN categories c ON c.id = i.category AND c.tenant_id = i.tenant_id
      WHERE i.tenant_id = ?
      ORDER BY i.sort_order, i.id`,
    [tenantId]
  );

  const variantRows = await query(
    "SELECT id, item_id, title, price FROM menu_item_variants WHERE tenant_id = ? ORDER BY id",
    [tenantId]
  );

  const addonRows = await query(
    "SELECT id, item_id, title, price FROM menu_item_addons WHERE tenant_id = ? ORDER BY id",
    [tenantId]
  );

  const menuRows = await query(
    `SELECT m.id, m.name, m.channel, m.available_from, m.available_to, m.available_days,
            m.ends_on_next_day, m.is_active,
            mim.menu_item_id, mim.price_override, mim.channel_price_overrides
       FROM menus m
       JOIN menu_items_map mim ON mim.menu_id = m.id AND mim.tenant_id = m.tenant_id
      WHERE m.tenant_id = ? AND mim.is_active = 1`,
    [tenantId]
  );

  const menusByItem = new Map();
  for (const row of menuRows) {
    if (!menuServesChannel(row, activeChannel)) continue;
    const itemId = Number(row.menu_item_id);
    const list = menusByItem.get(itemId) || [];
    list.push(row);
    menusByItem.set(itemId, list);
  }

  // Channel menus: only the menus that are served at `now` count, and a
  // window that crosses midnight belongs to the day it started on
  // (see menu_channel.filterActiveMenus).
  const activeMenusByItem = new Map();
  for (const [itemId, list] of menusByItem) {
    const active = menuChannel.filterActiveMenus(list, now);
    if (active.length) activeMenusByItem.set(itemId, active);
  }

  const visibleCategoryIds = new Set(categories.map((c) => c.id));

  const items = itemRows
    .map((row) => {
      const item = {
        ...row,
        id: Number(row.id),
        category_id: row.category_id === null ? null : Number(row.category_id),
        category_info: {
          is_enabled: 1,
          is_guest_visible: 1,
        },
      };
      return item;
    })
    .filter((item) => {
      if (item.category_id !== null && !visibleCategoryIds.has(item.category_id)) return false;
      return pricing.isItemAvailable(item, { now });
    })
    .filter((item) => {
      // An item that is mapped to menus is only served while at least one of
      // its menus is active; an unmapped item is unrestricted.
      const mapped = menusByItem.get(item.id) || [];
      if (mapped.length === 0) return true;
      return (activeMenusByItem.get(item.id) || []).length > 0;
    })
    .map((item) => {
      // The channel decides which mapping (and therefore which price) applies.
      const chosen = pickChannelMapping(menusByItem.get(item.id) || [], activeChannel);
      const effectivePrice = resolveChannelPrice(chosen, activeChannel, item.price);
      return {
        id: item.id,
        title: item.title,
        description: item.description,
        image: item.image,
        base_price: item.price,
        price: effectivePrice,
        price_minor: pricing.toMinor(effectivePrice),
        channel: activeChannel,
        channel_price_applied: Boolean(
          chosen && parseChannelOverrides(chosen.channel_price_overrides)[activeChannel] !== undefined
        ),
        net_price: item.net_price,
      tax_id: item.tax_id,
      tax_title: item.tax_title,
      tax_rate: item.tax_rate,
      tax_type: item.tax_type,
      category_id: item.category_id,
      category_title: item.category_title,
      is_veg: item.is_veg,
      calories: item.calories,
      allergens: item.allergens,
      prep_time_minutes: item.prep_time_minutes,
      variants: variantRows
        .filter((v) => Number(v.item_id) === item.id)
        .map((v) => ({
          id: Number(v.id),
          title: v.title,
          price: v.price,
          price_minor: pricing.toMinor(v.price),
        })),
      addons: addonRows
        .filter((a) => Number(a.item_id) === item.id)
        .map((a) => ({
          id: Number(a.id),
          title: a.title,
          price: a.price,
          price_minor: pricing.toMinor(a.price),
        })),
      };
    });

  // Banners (8.10): the active, in-window banners of the tenant — rendered as
  // a carousel at the top of the guest menu. A failure here must never break
  // the menu payload, so the read is defensive.
  let banners = [];
  try {
    banners = await require("./delivery_banner.service").listActiveBanners(tenantId, { now });
  } catch (error) {
    banners = [];
  }

  return { categories, items, brand, banners, channel: activeChannel };
}

/**
 * Resolve the legacy encrypted invoice reference used by the feedback flow.
 * Tenant scoped: the encrypted id must belong to an invoice of this tenant.
 *
 * @param {number} tenantId
 * @param {string} encryptedInvoiceId
 * @returns {Promise<{invoice_id:number, customer_id:string|null}|null>}
 */
async function resolveInvoiceRef(tenantId, encryptedInvoiceId) {
  if (!encryptedInvoiceId) return null;
  try {
    return await queryOne(
      `SELECT o.invoice_id AS invoice_id, o.customer_id AS customer_id
         FROM orders o
        WHERE o.tenant_id = ?
          AND AES_DECRYPT(UNHEX(?), ?) = HEX(o.invoice_id)
        LIMIT 1`,
      [tenantId, String(encryptedInvoiceId), CONFIG.ENCRYPTION_KEY || ""]
    );
  } catch (error) {
    console.error("[qrmenu] could not resolve the invoice reference:", error.message);
    return null;
  }
}

/**
 * Store a guest feedback record using the public token model.
 * @param {number} tenantId
 * @param {{token?:string|null, orderId?:number|null, invoiceId?:number|null,
 *          name?:string|null, phone?:string|null, email?:string|null, birthdate?:string|null,
 *          averageRating:number, food_quality:number, service:number, ambiance:number,
 *          staff_behavior:number, recommend:number, remarks?:string|null}} feedback
 */
async function saveGuestFeedback(tenantId, feedback = {}) {
  const {
    token = null,
    orderId = null,
    invoiceId = null,
    name = null,
    phone = null,
    email = null,
    birthdate = null,
    averageRating = 0,
    food_quality = 0,
    service = 0,
    ambiance = 0,
    staff_behavior = 0,
    recommend = 0,
    remarks = null,
  } = feedback;

  const publicToken = token || `fb_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

  // Idempotency: a feedback submitted twice with the same public token is
  // acknowledged instead of stored twice.
  if (token) {
    const existing = await queryOne(
      "SELECT id, token FROM feedbacks WHERE tenant_id = ? AND token = ? LIMIT 1",
      [tenantId, publicToken]
    );
    if (existing) {
      return { token: existing.token, duplicate: true };
    }
  }

  // Keep the customer directory in sync (phone is the natural key per tenant).
  if (phone) {
    await query(
      `INSERT INTO customers (phone, name, email, birth_date, tenant_id)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = COALESCE(VALUES(name), name),
         email = COALESCE(VALUES(email), email),
         birth_date = COALESCE(VALUES(birth_date), birth_date)`,
      [phone, name || "Guest", email || null, birthdate || null, tenantId]
    );
  }

  await query(
    `INSERT INTO feedbacks
       (invoice_id, phone, created_by, average_rating, food_quality_rating, service_rating,
        staff_behavior_rating, ambiance_rating, recommend_rating, remarks, tenant_id,
        order_id, source, is_public, token)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'qr', 1, ?)`,
    [
      invoiceId,
      phone || null,
      null,
      averageRating,
      food_quality,
      service,
      staff_behavior,
      ambiance,
      recommend,
      remarks || null,
      tenantId,
      orderId,
      publicToken,
    ]
  );

  /* FEA-06: guest loop — feedback now auto-joins loyalty (listener in
     loyalty.service). Emit AFTER the insert so a failed save never joins. */
  try {
    events.emit("feedback.saved", {
      tenant_id: tenantId,
      phone: phone || null,
      name: name || null,
      email: email || null,
      order_id: orderId,
      invoice_id: invoiceId,
      token: publicToken,
    });
  } catch (_) {
    /* events unavailable — feedback itself is already saved */
  }

  return { token: publicToken };
}

/**
 * Format money for a guest payload.
 * @param {number} minor
 * @param {string} currency
 */
function formatMoney(minor, currency = "INR") {
  return money.format(minor, currency);
}

module.exports = {
  DEFAULT_BRAND,
  MENU_CHANNELS,
  normalizeChannel,
  menuServesChannel,
  parseChannelOverrides,
  resolveChannelPrice,
  pickChannelMapping,
  loadChannelMenuData,
  resolveQrContext,
  resolveInvoiceRef,
  getStoreConfig,
  getGuestMenuConfig,
  upsertGuestMenuConfig,
  getGuestMenu,
  saveGuestFeedback,
  formatMoney,
};

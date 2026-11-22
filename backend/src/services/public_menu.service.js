/**
 * Public marketing menu API (backlog 6.16).
 *
 * A READ-ONLY, embeddable, no-auth menu endpoint for the tenant's marketing
 * website:
 *
 *     GET /api/v1/public-menu/:tenantRef[?lang=fr]
 *
 * - `tenantRef` is the store `unique_id` or the store QR code — the high-entropy
 *   capability token the marketing site already has. Raw numeric tenant ids are
 *   deliberately NOT accepted (they are enumerable).
 * - The payload is the grouped menu: categories with their items, prices
 *   (major + minor), images, currency and the opening hours.
 * - `?lang=` selects the content language of translatable fields; the value is
 *   echoed back and part of the cache key (`Vary: Accept-Language` is NOT used
 *   so CDNs can cache per URL — the lang lives in the query string).
 * - Per-tenant visibility flag: `public_menu_settings.is_enabled` (opt-in).
 *   A tenant that never enabled it answers 404 — the endpoint does not leak
 *   which tenant refs exist.
 * - Strictly read-only: the router only mounts GET. There is no write path.
 * - Cache friendly: `Cache-Control: public, max-age=<settings.cache_seconds>`.
 * - Rate limited by the public limiter of the route.
 *
 * EMBEDDING (for the marketing site):
 *
 *   <iframe src="https://api.example.com/api/v1/public-menu/ACME?lang=en"
 *           title="Our menu" style="width:100%;height:900px;border:0"></iframe>
 *
 *   or a JSON fetch:
 *
 *   const menu = await fetch("https://api.example.com/api/v1/public-menu/ACME")
 *     .then((r) => r.json());
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const SUPPORTED_LANGS = ["en", "hi", "ar", "fr"];
const DEFAULT_CACHE_SECONDS = 300;

/* -------------------------------------------------------------------------- */
/* Pure builders (unit tested)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the requested language.
 * @param {*} lang
 * @returns {string}
 */
function normalizeLang(lang) {
  const value = String(lang || "en").toLowerCase().trim();
  return SUPPORTED_LANGS.includes(value) ? value : "en";
}

/**
 * Group a flat item list under their categories.
 *
 * @param {Array<object>} categories visible category rows
 * @param {Array<object>} items available item rows (category_id set)
 * @returns {Array<{id:number,title:string,image:string|null,items:object[]}>}
 */
function groupMenuByCategory(categories, items) {
  const byCategory = new Map();
  for (const category of categories) {
    byCategory.set(Number(category.id), { ...category, items: [] });
  }

  for (const item of items) {
    const categoryId = item.category_id === null || item.category_id === undefined
      ? null
      : Number(item.category_id);
    const bucket = categoryId !== null ? byCategory.get(categoryId) : null;
    const target = bucket || byCategory.get(0);
    if (target) target.items.push(item);
  }

  return [...byCategory.values()].filter((group) => group.items.length > 0);
}

/**
 * The public-safe item projection.
 * @param {object} row
 * @param {string} currency
 * @returns {object}
 */
function toPublicItem(row, currency) {
  const minor = money.toMinor(row.price || 0, currency);
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description || null,
    image: row.image || null,
    category_id: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
    is_veg: row.is_veg === undefined ? null : Number(row.is_veg),
    price: money.toMajor(minor, currency),
    price_minor: minor,
    price_formatted: money.format(minor, currency),
    currency,
  };
}

/**
 * The public payload of a tenant menu.
 *
 * @param {object} input
 * @param {object} input.tenant { id, name }
 * @param {object} input.store { store_name, currency, address, phone, store_image, opening_time, closing_time }
 * @param {Array<object>} input.categories
 * @param {Array<object>} input.items
 * @param {{lang?:string, cacheSeconds?:number}} [opts]
 * @returns {object}
 */
function buildPublicMenuPayload(input = {}, opts = {}) {
  const lang = normalizeLang(opts.lang);
  const currency = String(input.store?.currency || "INR").toUpperCase();
  const categories = (input.categories || []).map((category) => ({
    id: Number(category.id),
    title: category.title,
    image: category.image || null,
    items: [],
  }));
  const items = (input.items || []).map((row) => toPublicItem(row, currency));

  return {
    tenant: {
      id: input.tenant ? Number(input.tenant.id) : null,
      name: input.store?.store_name || input.tenant?.name || null,
      logo: input.store?.store_image || null,
      address: input.store?.address || null,
      phone: input.store?.phone || null,
    },
    currency,
    lang,
    opening_hours: {
      opens: input.store?.opening_time || null,
      closes: input.store?.closing_time || null,
      note: input.store?.opening_time ? null : "Contact the restaurant for the opening hours",
    },
    categories: groupMenuByCategory(categories, items),
    totals: {
      categories: categories.length,
      items: items.length,
    },
    embed: {
      iframe: "/api/v1/public-menu/" + String(input.tenantRef || ""),
      hint: "Embed with an <iframe> or fetch this URL as JSON. Read-only.",
    },
    generated_at: new Date().toISOString(),
  };
}

/**
 * The cache headers of a public menu response.
 * @param {number} [cacheSeconds]
 * @returns {object}
 */
function publicMenuCacheHeaders(cacheSeconds = DEFAULT_CACHE_SECONDS) {
  const maxAge = Math.min(3600, Math.max(30, Number(cacheSeconds) || DEFAULT_CACHE_SECONDS));
  return {
    "Cache-Control": `public, max-age=${maxAge}`,
    "X-Public-Menu-Embed": "iframe; json",
  };
}

/* -------------------------------------------------------------------------- */
/* Database                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Resolve a tenant reference (store unique_id | store QR code only).
 *
 * Raw numeric tenant ids are deliberately rejected: ids are sequential and
 * enumerable, so resolving them would let anyone walk 1,2,3… and harvest the
 * menus, addresses and phone numbers of every opted-in tenant. Only the
 * high-entropy store unique_id / QR code (a capability token) is accepted.
 *
 * @param {string} tenantRef
 * @returns {Promise<object|null>} { id, name, unique_id }
 */
async function resolveTenantRef(tenantRef) {
  const ref = String(tenantRef || "").trim();
  if (!ref) return null;

  // Fail closed: a numeric-only value is a legacy tenant id, never a valid
  // capability token (unique_id / unique_qr_code are nanoid-generated).
  if (/^\d+$/.test(ref)) return null;

  const byUniqueId = await queryOne(
    `SELECT t.id, t.name, s.unique_id
       FROM store_details s
       JOIN tenants t ON t.id = s.tenant_id
      WHERE s.unique_id = ? OR s.unique_qr_code = ?
      LIMIT 1`,
    [ref, ref]
  );
  return byUniqueId || null;
}

/**
 * The visibility flag of a tenant (default: OFF — an opt-in feature).
 * @param {number} tenantId
 * @returns {Promise<{is_enabled:boolean, cache_seconds:number, default_lang:string}>}
 */
async function getPublicMenuSettings(tenantId) {
  const row = await queryOne(
    "SELECT is_enabled, cache_seconds, default_lang FROM public_menu_settings WHERE tenant_id = ? LIMIT 1",
    [Number(tenantId)]
  );
  return {
    is_enabled: Boolean(row && Number(row.is_enabled) === 1),
    cache_seconds: row?.cache_seconds !== undefined && row?.cache_seconds !== null
      ? Number(row.cache_seconds)
      : DEFAULT_CACHE_SECONDS,
    default_lang: normalizeLang(row?.default_lang),
  };
}

/**
 * Upsert the visibility flag (staff action, audited by the route layer).
 * @param {number} tenantId
 * @param {{is_enabled?:boolean, cache_seconds?:number, default_lang?:string}} payload
 */
async function savePublicMenuSettings(tenantId, payload = {}) {
  const current = await getPublicMenuSettings(tenantId);
  const next = {
    is_enabled: payload.is_enabled === undefined ? current.is_enabled : Boolean(payload.is_enabled),
    cache_seconds:
      payload.cache_seconds === undefined
        ? current.cache_seconds
        : Math.min(3600, Math.max(30, Number(payload.cache_seconds) || DEFAULT_CACHE_SECONDS)),
    default_lang: payload.default_lang === undefined ? current.default_lang : normalizeLang(payload.default_lang),
  };

  await query(
    `INSERT INTO public_menu_settings (tenant_id, is_enabled, cache_seconds, default_lang)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       is_enabled = VALUES(is_enabled),
       cache_seconds = VALUES(cache_seconds),
       default_lang = VALUES(default_lang)`,
    [Number(tenantId), next.is_enabled ? 1 : 0, next.cache_seconds, next.default_lang]
  );
  return next;
}

/**
 * The full public menu of a tenant.
 *
 * @param {string} tenantRef
 * @param {{lang?:string, now?:Date}} [opts]
 * @returns {Promise<{payload:object, headers:object}>}
 */
async function getPublicMenu(tenantRef, opts = {}) {
  const lang = normalizeLang(opts.lang);
  const tenant = await resolveTenantRef(tenantRef);
  if (!tenant) {
    // The same answer for "unknown tenant" and "menu disabled" — the endpoint
    // never reveals which tenant refs exist.
    throw AppError.notFound("PUBLIC_MENU_NOT_FOUND", "Menu not found");
  }

  const settings = await getPublicMenuSettings(tenant.id);
  if (!settings.is_enabled) {
    throw AppError.notFound("PUBLIC_MENU_NOT_FOUND", "Menu not found");
  }

  const store = await queryOne(
    `SELECT store_name, currency, address, phone, store_image, opening_time, closing_time
       FROM store_details WHERE tenant_id = ? LIMIT 1`,
    [Number(tenant.id)]
  );

  const categories = await query(
    `SELECT id, title, image, sort_order
       FROM categories
      WHERE tenant_id = ? AND is_enabled = 1 AND is_guest_visible = 1
      ORDER BY sort_order, id`,
    [Number(tenant.id)]
  );

  const items = await query(
    `SELECT id, title, description, price, image, category, is_veg
       FROM menu_items
      WHERE tenant_id = ? AND is_enabled = 1 AND is_available = 1 AND archived_at IS NULL
      ORDER BY sort_order, id`,
    [Number(tenant.id)]
  );

  const payload = buildPublicMenuPayload(
    {
      tenantRef,
      tenant: { id: tenant.id, name: tenant.name },
      store,
      categories: categories.map((c) => ({ ...c, category_id: c.id })),
      items,
    },
    { lang, cacheSeconds: settings.cache_seconds }
  );

  return { payload, headers: publicMenuCacheHeaders(settings.cache_seconds) };
}

module.exports = {
  SUPPORTED_LANGS,
  DEFAULT_CACHE_SECONDS,
  normalizeLang,
  groupMenuByCategory,
  toPublicItem,
  buildPublicMenuPayload,
  publicMenuCacheHeaders,
  resolveTenantRef,
  getPublicMenuSettings,
  savePublicMenuSettings,
  getPublicMenu,
};

/**
 * Delivery banners (backlog 8.10).
 *
 * Marketing banners shown by the guest (QR) menu — a carousel at the top of
 * the page. A banner has an optional date window (`starts_at` … `ends_at`),
 * a position and a sort order; only the ACTIVE ones reach the guest payload.
 *
 * The image is uploaded through B5's file manager (`file_manager.service.js`),
 * which already enforces the storage-root path safety of `utils/pathSafety.js`.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const events = require("./events.service");
const audit = require("./audit.service");

const POSITIONS = ["top", "bottom", "hero"];

/* -------------------------------------------------------------------------- */
/* Pure helpers (unit tested without MySQL)                                    */
/* -------------------------------------------------------------------------- */

/**
 * Is a banner inside its date window (and switched on)?
 * @param {object} banner
 * @param {Date} [now]
 * @returns {boolean}
 */
function isBannerActiveNow(banner, now = new Date()) {
  if (!banner) return false;
  if (Number(banner.is_active ?? 1) !== 1) return false;
  if (banner.starts_at && new Date(banner.starts_at).getTime() > now.getTime()) return false;
  if (banner.ends_at && new Date(banner.ends_at).getTime() < now.getTime()) return false;
  return Boolean(banner.image_url);
}

/**
 * The guest-safe projection: position, image, link, title — nothing internal.
 * @param {object} banner
 * @returns {object}
 */
function toGuestBanner(banner) {
  return {
    id: Number(banner.id),
    title: banner.title || null,
    image_url: banner.image_url,
    link_url: banner.link_url || null,
    position: banner.position || "top",
    sort_order: Number(banner.sort_order || 100),
  };
}

/**
 * Sort banners into display order (position, then sort_order, then id).
 * @param {Array<object>} banners
 * @returns {Array<object>}
 */
function orderForCarousel(banners = []) {
  const positionOrder = { hero: 0, top: 1, bottom: 2 };
  return [...banners].sort(
    (a, b) =>
      (positionOrder[a.position] ?? 9) - (positionOrder[b.position] ?? 9) ||
      Number(a.sort_order || 100) - Number(b.sort_order || 100) ||
      Number(a.id) - Number(b.id)
  );
}

/* -------------------------------------------------------------------------- */
/* Database                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * @param {object} row
 */
function decorateBanner(row) {
  if (!row) return row;
  return {
    ...row,
    id: Number(row.id),
    outlet_id: row.outlet_id === null || row.outlet_id === undefined ? null : Number(row.outlet_id),
    position: row.position || "top",
    sort_order: Number(row.sort_order || 100),
    is_active: Number(row.is_active ?? 1),
  };
}

/**
 * List the banners of a tenant.
 * @param {number} tenantId
 * @param {{includeInactive?:boolean, outlet_id?:number|null}} [filters]
 */
async function listBanners(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [Number(tenantId)];
  if (!filters.includeInactive) where.push("is_active = 1");

  const rows = await query(
    `SELECT id, tenant_id, outlet_id, title, image_url, link_url, position,
            sort_order, starts_at, ends_at, is_active, created_at, updated_at
       FROM delivery_banners
      WHERE ${where.join(" AND ")}
      ORDER BY sort_order, id`,
    params
  );

  const scoped = filters.outlet_id
    ? rows.filter((row) => row.outlet_id === null || Number(row.outlet_id) === Number(filters.outlet_id))
    : rows;
  return scoped.map(decorateBanner);
}

/**
 * The banners that belong in the guest payload (active + inside the window).
 * @param {number} tenantId
 * @param {{now?:Date, outlet_id?:number|null, position?:string}} [opts]
 */
async function listActiveBanners(tenantId, opts = {}) {
  const now = opts.now || new Date();
  const banners = await listBanners(tenantId, { includeInactive: false, outlet_id: opts.outlet_id ?? null });
  return orderForCarousel(
    banners
      .filter((banner) => isBannerActiveNow(banner, now))
      .filter((banner) => (opts.position ? banner.position === opts.position : true))
      .map(toGuestBanner)
  );
}

/**
 * @param {number} tenantId
 * @param {number} bannerId
 */
async function getBanner(tenantId, bannerId) {
  const row = await queryOne(
    "SELECT * FROM delivery_banners WHERE id = ? AND tenant_id = ? LIMIT 1",
    [Number(bannerId), Number(tenantId)]
  );
  if (!row) throw AppError.notFound("DELIVERY_BANNER_NOT_FOUND", "Banner not found");
  return decorateBanner(row);
}

/**
 * Create a banner.
 * @param {number} tenantId
 * @param {object} payload { image_url required }
 */
async function createBanner(tenantId, payload = {}) {
  const imageUrl = String(payload.image_url || "").trim();
  if (!imageUrl) {
    throw AppError.badRequest("BANNER_IMAGE_REQUIRED", "A banner image is required");
  }
  const position = POSITIONS.includes(payload.position) ? payload.position : "top";

  const result = await query(
    `INSERT INTO delivery_banners
       (tenant_id, outlet_id, title, image_url, link_url, position, sort_order,
        starts_at, ends_at, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      Number(tenantId),
      payload.outlet_id ?? null,
      payload.title ? String(payload.title).slice(0, 150) : null,
      imageUrl.slice(0, 2000),
      payload.link_url ? String(payload.link_url).slice(0, 2000) : null,
      position,
      Number(payload.sort_order) || 100,
      payload.starts_at ?? null,
      payload.ends_at ?? null,
      payload.is_active === false ? 0 : 1,
    ]
  );

  events.emit("delivery.banner_created", { tenant_id: Number(tenantId), banner_id: Number(result.insertId) });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "delivery_banner",
      entity_id: Number(result.insertId),
      summary: "Delivery banner created",
    },
    { tenant_id: Number(tenantId) }
  );
  return getBanner(tenantId, result.insertId);
}

/**
 * Update a banner.
 * @param {number} tenantId
 * @param {number} bannerId
 * @param {object} payload
 */
async function updateBanner(tenantId, bannerId, payload = {}) {
  await getBanner(tenantId, bannerId);

  const sets = [];
  const params = [];
  const push = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (payload.title !== undefined) push("title", payload.title ? String(payload.title).slice(0, 150) : null);
  if (payload.image_url !== undefined) {
    const imageUrl = String(payload.image_url || "").trim();
    if (!imageUrl) throw AppError.badRequest("BANNER_IMAGE_REQUIRED", "A banner image is required");
    push("image_url", imageUrl.slice(0, 2000));
  }
  if (payload.link_url !== undefined) {
    push("link_url", payload.link_url ? String(payload.link_url).slice(0, 2000) : null);
  }
  if (payload.position !== undefined) {
    if (!POSITIONS.includes(payload.position)) {
      throw AppError.badRequest("INVALID_BANNER_POSITION", "Unknown banner position");
    }
    push("position", payload.position);
  }
  if (payload.sort_order !== undefined) push("sort_order", Number(payload.sort_order) || 100);
  if (payload.outlet_id !== undefined) push("outlet_id", payload.outlet_id);
  if (payload.starts_at !== undefined) push("starts_at", payload.starts_at);
  if (payload.ends_at !== undefined) push("ends_at", payload.ends_at);
  if (payload.is_active !== undefined) push("is_active", payload.is_active ? 1 : 0);

  if (sets.length) {
    await query(
      `UPDATE delivery_banners SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, Number(bannerId), Number(tenantId)]
    );
  }

  events.emit("delivery.banner_updated", { tenant_id: Number(tenantId), banner_id: Number(bannerId) });
  return getBanner(tenantId, bannerId);
}

/**
 * Delete a banner.
 * @param {number} tenantId
 * @param {number} bannerId
 */
async function deleteBanner(tenantId, bannerId) {
  await getBanner(tenantId, bannerId);
  await query("DELETE FROM delivery_banners WHERE id = ? AND tenant_id = ?", [
    Number(bannerId),
    Number(tenantId),
  ]);
  events.emit("delivery.banner_deleted", { tenant_id: Number(tenantId), banner_id: Number(bannerId) });
  return { id: Number(bannerId), deleted: true };
}

module.exports = {
  POSITIONS,
  isBannerActiveNow,
  toGuestBanner,
  orderForCarousel,
  listBanners,
  listActiveBanners,
  getBanner,
  createBanner,
  updateBanner,
  deleteBanner,
};

/**
 * Per-user dashboard layouts (backlog 16.15 — custom workspace).
 *
 * Every signed-in user of a tenant can rearrange the dashboard: pick the
 * widgets, order them, size them and hide the ones they do not need. The
 * layout is a JSON document:
 *
 *     { widgets: [{ id, size, hidden }] }
 *
 * The widget ids are validated against the hard-coded catalogue below, so a
 * stale client can never persist a widget the product no longer has. Every
 * query is scoped by `tenant_id` AND `username`.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");

/** The widget catalogue of the dashboard, in the default order. */
const WIDGET_CATALOG = [
  { id: "sales_summary", label: "Sales summary", default_size: "lg" },
  { id: "orders_today", label: "Orders today", default_size: "md" },
  { id: "top_items", label: "Top selling items", default_size: "md" },
  { id: "live_orders", label: "Live orders", default_size: "lg" },
  { id: "payment_mix", label: "Payment mix", default_size: "md" },
  { id: "low_stock", label: "Low stock alerts", default_size: "sm" },
  { id: "staff_on_shift", label: "Staff on shift", default_size: "sm" },
  { id: "reservations_upcoming", label: "Upcoming reservations", default_size: "sm" },
  { id: "revenue_trend", label: "Revenue trend", default_size: "lg" },
  { id: "daily_target", label: "Daily target", default_size: "md" },
];

const WIDGET_IDS = new Set(WIDGET_CATALOG.map((w) => w.id));
const SIZES = new Set(["sm", "md", "lg", "xl"]);
const MAX_WIDGETS = 32;

/** The default layout: every widget visible, in the catalogue order. */
function defaultLayout() {
  return {
    widgets: WIDGET_CATALOG.map((widget) => ({
      id: widget.id,
      size: widget.default_size,
      hidden: false,
    })),
  };
}

/**
 * Validate + normalise a layout from the client.
 *
 * @param {*} layout
 * @returns {object} the canonical layout
 * @throws AppError.badRequest on any structural problem
 */
function normalizeLayout(layout) {
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) {
    throw AppError.badRequest("INVALID_LAYOUT", "The layout must be an object with a widgets list");
  }
  if (!Array.isArray(layout.widgets)) {
    throw AppError.badRequest("INVALID_LAYOUT", "The layout must contain a widgets list");
  }
  if (layout.widgets.length > MAX_WIDGETS) {
    throw AppError.badRequest("LAYOUT_TOO_LARGE", `The layout allows at most ${MAX_WIDGETS} widgets`);
  }

  const seen = new Set();
  const widgets = layout.widgets.map((entry) => {
    if (!entry || typeof entry !== "object") {
      throw AppError.badRequest("INVALID_LAYOUT", "Every widget entry must be an object");
    }
    const id = String(entry.id || "");
    if (!WIDGET_IDS.has(id)) {
      throw AppError.badRequest("UNKNOWN_WIDGET", `Unknown widget "${id}"`);
    }
    if (seen.has(id)) {
      throw AppError.badRequest("DUPLICATE_WIDGET", `The widget "${id}" appears more than once`);
    }
    seen.add(id);

    const size = entry.size === undefined ? "md" : String(entry.size);
    if (!SIZES.has(size)) {
      throw AppError.badRequest("INVALID_WIDGET_SIZE", `The size of "${id}" must be one of sm, md, lg, xl`);
    }

    return { id, size, hidden: Boolean(entry.hidden) };
  });

  return { widgets };
}

/** Merge a saved layout onto the catalogue, so a new widget is never lost. */
function reconcileWithCatalog(layout) {
  const saved = new Map(
    (layout?.widgets || []).map((widget, index) => [widget.id, { ...widget, order: index }])
  );
  const widgets = WIDGET_CATALOG.map((widget) => {
    const entry = saved.get(widget.id);
    if (entry) return { id: widget.id, size: entry.size || widget.default_size, hidden: Boolean(entry.hidden) };
    return { id: widget.id, size: widget.default_size, hidden: false };
  });
  // Restore the saved order: the saved widgets first, then the newcomers.
  widgets.sort((a, b) => {
    const orderA = saved.has(a.id) ? saved.get(a.id).order : saved.size;
    const orderB = saved.has(b.id) ? saved.get(b.id).order : saved.size;
    if (orderA !== orderB) return orderA - orderB;
    return a.id.localeCompare(b.id);
  });
  return { widgets };
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The saved layout of one user, reconciled with the catalogue. When the user
 * never saved a layout the default is returned.
 *
 * @param {number} tenantId
 * @param {string} username
 */
async function getLayoutDB(tenantId, username) {
  const row = await queryOne(
    "SELECT layout, updated_at FROM user_dashboard_layouts WHERE tenant_id = ? AND username = ? LIMIT 1",
    [tenantId, username]
  );
  if (!row) {
    return { layout: defaultLayout(), is_default: true, updated_at: null };
  }

  let parsed;
  try {
    parsed = typeof row.layout === "string" ? JSON.parse(row.layout) : row.layout;
  } catch {
    parsed = null;
  }

  return {
    layout: parsed ? reconcileWithCatalog(parsed) : defaultLayout(),
    is_default: false,
    updated_at: row.updated_at,
  };
}

/**
 * Save the layout of one user (upsert).
 *
 * @param {number} tenantId
 * @param {string} username
 * @param {object} layout
 * @returns {Promise<{layout: object, updated_at: object}>}
 */
async function saveLayoutDB(tenantId, username, layout) {
  const canonical = normalizeLayout(layout);
  const encoded = JSON.stringify(canonical);

  await query(
    `INSERT INTO user_dashboard_layouts (tenant_id, username, layout)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE layout = VALUES(layout)`,
    [tenantId, username, encoded]
  );

  const row = await queryOne(
    "SELECT updated_at FROM user_dashboard_layouts WHERE tenant_id = ? AND username = ? LIMIT 1",
    [tenantId, username]
  );

  return { layout: canonical, updated_at: row?.updated_at || null };
}

/**
 * Reset the layout of one user back to the default.
 *
 * @param {number} tenantId
 * @param {string} username
 * @returns {Promise<{layout: object, is_default: boolean}>}
 */
async function resetLayoutDB(tenantId, username) {
  const result = await query(
    "DELETE FROM user_dashboard_layouts WHERE tenant_id = ? AND username = ?",
    [tenantId, username]
  );

  return {
    layout: defaultLayout(),
    is_default: true,
    deleted: (result?.affectedRows || 0) > 0,
  };
}

module.exports = {
  WIDGET_CATALOG,
  WIDGET_IDS,
  SIZES,
  MAX_WIDGETS,
  defaultLayout,
  normalizeLayout,
  reconcileWithCatalog,
  getLayoutDB,
  saveLayoutDB,
  resetLayoutDB,
};

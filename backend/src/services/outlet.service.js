/**
 * Outlets / branches.
 *
 * An outlet is a physical location of a tenant. Every transactional table
 * (orders, order_items, invoices, store_tables, reservations) carries an
 * `outlet_id` so a multi-branch tenant can report per branch.
 *
 * A tenant always has exactly one default outlet; it is used whenever a
 * request does not name one. Tenants created before multi-branch support get
 * their default outlet seeded on demand (see `seedDefaultOutlet`).
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/** Columns that may be written when creating or updating an outlet. */
const WRITABLE_COLUMNS = [
  "name",
  "code",
  "address",
  "phone",
  "email",
  "city",
  "state",
  "country",
  "pincode",
  "gstin",
  "fssai_license",
  "sac_code",
  "currency",
  "timezone",
  "business_day_start_hour",
  "invoice_prefix",
  "token_prefix",
  "opening_time",
  "closing_time",
];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Keep only the writable outlet columns with sane types.
 * @param {object} payload
 * @returns {object}
 */
function pickOutletFields(payload = {}) {
  const out = {};
  for (const column of WRITABLE_COLUMNS) {
    if (payload[column] === undefined) continue;
    let value = payload[column];
    if (value === "") value = null;
    if (column === "business_day_start_hour") {
      const hour = Number(value);
      if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
        throw AppError.badRequest(
          "INVALID_BUSINESS_DAY_START",
          "business_day_start_hour must be an integer between 0 and 23"
        );
      }
      value = hour;
    }
    out[column] = value;
  }
  return out;
}

/**
 * Shape an outlet row for the API, adding the money helpers.
 * @param {object} row
 */
function shapeOutlet(row) {
  if (!row) return null;
  const currency = row.currency || "INR";
  const revenue = row.today_revenue !== undefined && row.today_revenue !== null
    ? money.toMinor(row.today_revenue, currency)
    : undefined;

  const shaped = { ...row };
  if (revenue !== undefined) {
    shaped.today_revenue_minor = revenue;
    shaped.today_revenue_formatted = money.format(revenue, currency);
    delete shaped.today_revenue;
  }
  shaped.today_orders = Number(shaped.today_orders || 0);
  shaped.is_active = !!shaped.is_active;
  shaped.is_default = !!shaped.is_default;
  return shaped;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the outlets of a tenant with live stats for today.
 * @param {number} tenantId
 * @param {{ includeInactive?: boolean }} [filters]
 */
async function listOutlets(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  const where = ["o.tenant_id = ?"];

  if (!filters.includeInactive) {
    where.push("o.is_active = 1");
  }

  const rows = await query(
    `SELECT o.id, o.tenant_id, o.name, o.code, o.address, o.phone, o.email, o.city, o.state,
            o.country, o.pincode, o.gstin, o.fssai_license, o.sac_code, o.currency, o.timezone,
            o.business_day_start_hour, o.invoice_prefix, o.token_prefix, o.opening_time,
            o.closing_time, o.is_default, o.is_active, o.created_at, o.updated_at,
            COUNT(DISTINCT ord.id) AS today_orders,
            COALESCE(SUM(CASE WHEN ord.payment_status = 'paid' THEN inv.total ELSE 0 END), 0) AS today_revenue
       FROM outlets o
       LEFT JOIN orders ord
         ON ord.outlet_id = o.id AND ord.tenant_id = o.tenant_id AND ord.date >= CURDATE()
       LEFT JOIN invoices inv
         ON inv.id = ord.invoice_id AND inv.tenant_id = ord.tenant_id
      WHERE ${where.join(" AND ")}
      GROUP BY o.id
      ORDER BY o.is_default DESC, o.name ASC`,
    params
  );

  return rows.map(shapeOutlet);
}

/**
 * Fetch one outlet of a tenant (with today's stats).
 * @param {number} tenantId
 * @param {number} outletId
 */
async function getOutlet(tenantId, outletId) {
  const { query } = db();
  const rows = await query(
    `SELECT o.id, o.tenant_id, o.name, o.code, o.address, o.phone, o.email, o.city, o.state,
            o.country, o.pincode, o.gstin, o.fssai_license, o.sac_code, o.currency, o.timezone,
            o.business_day_start_hour, o.invoice_prefix, o.token_prefix, o.opening_time,
            o.closing_time, o.is_default, o.is_active, o.created_at, o.updated_at,
            COUNT(DISTINCT ord.id) AS today_orders,
            COALESCE(SUM(CASE WHEN ord.payment_status = 'paid' THEN inv.total ELSE 0 END), 0) AS today_revenue
       FROM outlets o
       LEFT JOIN orders ord
         ON ord.outlet_id = o.id AND ord.tenant_id = o.tenant_id AND ord.date >= CURDATE()
       LEFT JOIN invoices inv
         ON inv.id = ord.invoice_id AND inv.tenant_id = ord.tenant_id
      WHERE o.id = ? AND o.tenant_id = ?
      GROUP BY o.id
      LIMIT 1`,
    [outletId, tenantId]
  );
  if (!rows[0]) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
  return shapeOutlet(rows[0]);
}

/**
 * The default outlet of a tenant, if any.
 * @param {number} tenantId
 */
async function getDefaultOutlet(tenantId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, name, code, currency, timezone, business_day_start_hour,
            invoice_prefix, token_prefix, is_default, is_active
       FROM outlets
      WHERE tenant_id = ? AND is_default = 1
      LIMIT 1`,
    [tenantId]
  );
  return row || null;
}

/**
 * Resolve (and validate) an outlet id for a tenant.
 * Falls back to the tenant's default outlet when no id is supplied.
 *
 * @param {number} tenantId
 * @param {number|null|undefined} outletId
 * @returns {Promise<{id: number, name: string, currency: string}|null>}
 */
async function resolveOutlet(tenantId, outletId) {
  if (outletId === null || outletId === undefined || outletId === "") {
    return getDefaultOutlet(tenantId);
  }
  const id = Number(outletId);
  if (!Number.isInteger(id) || id <= 0) {
    throw AppError.badRequest("INVALID_OUTLET_ID", "outlet_id must be a positive integer");
  }
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, name, code, currency, timezone, business_day_start_hour, is_active
       FROM outlets
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [id, tenantId]
  );
  if (!row) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
  return row;
}

/**
 * Build the WHERE fragment that scopes a query to one outlet.
 *
 * The orders / kitchen / invoice read paths use this to honour the
 * `outlet_id` request parameter:
 *
 *   const scope = outletScope(tenantId, req.query.outlet_id);
 *   await query(`SELECT * FROM orders WHERE tenant_id = ? ${scope.sql}`, [tenantId, ...scope.params]);
 *
 * @param {number} tenantId
 * @param {number|string|null|undefined} outletId
 * @returns {{sql: string, params: Array}}
 */
function outletScope(tenantId, outletId) {
  if (outletId === null || outletId === undefined || outletId === "") {
    return { sql: "", params: [] };
  }
  const id = Number(outletId);
  if (!Number.isInteger(id) || id <= 0) {
    throw AppError.badRequest("INVALID_OUTLET_ID", "outlet_id must be a positive integer");
  }
  return { sql: " AND outlet_id = ?", params: [id] };
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Create an outlet. The first outlet of a tenant becomes the default one.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createOutlet(tenantId, payload = {}) {
  const { withTransaction, queryOne } = db();
  const fields = pickOutletFields(payload);

  if (!fields.name) throw AppError.badRequest("OUTLET_NAME_REQUIRED", "Outlet name is required");

  const outletId = await withTransaction(async (conn) => {
    const [countRows] = await conn.query(
      `SELECT COUNT(*) AS total FROM outlets WHERE tenant_id = ?`,
      [tenantId]
    );
    const isFirst = Number(countRows[0]?.total || 0) === 0;

    const columns = ["tenant_id", ...Object.keys(fields), "is_default", "is_active"];
    const values = [tenantId, ...Object.values(fields), isFirst ? 1 : 0, 1];
    const placeholders = columns.map(() => "?").join(", ");

    const [result] = await conn.query(
      `INSERT INTO outlets (${columns.join(", ")}) VALUES (${placeholders})`,
      values
    );

    if (isFirst) {
      await conn.query(`UPDATE tenants SET default_outlet_id = ? WHERE id = ?`, [
        result.insertId,
        tenantId,
      ]);
    }

    return result.insertId;
  });

  return getOutlet(tenantId, outletId);
}

/**
 * Update an outlet.
 * @param {number} tenantId
 * @param {number} outletId
 * @param {object} payload
 */
async function updateOutlet(tenantId, outletId, payload = {}) {
  const { query, queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM outlets WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [outletId, tenantId]
  );
  if (!existing) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");

  const fields = pickOutletFields(payload);
  if (!Object.keys(fields).length) return getOutlet(tenantId, outletId);

  const setSql = Object.keys(fields)
    .map((column) => `${column} = ?`)
    .join(", ");
  const params = [...Object.values(fields), outletId, tenantId];

  await query(`UPDATE outlets SET ${setSql} WHERE id = ? AND tenant_id = ?`, params);
  return getOutlet(tenantId, outletId);
}

/**
 * Make an outlet the tenant default. Exactly one outlet stays default.
 * @param {number} tenantId
 * @param {number} outletId
 */
async function setDefaultOutlet(tenantId, outletId) {
  const { withTransaction, queryOne } = db();
  const existing = await queryOne(
    `SELECT id, is_active FROM outlets WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [outletId, tenantId]
  );
  if (!existing) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");
  if (!existing.is_active) {
    throw AppError.badRequest("OUTLET_INACTIVE", "An inactive outlet cannot be the default one");
  }

  await withTransaction(async (conn) => {
    await conn.query(`UPDATE outlets SET is_default = 0 WHERE tenant_id = ?`, [tenantId]);
    await conn.query(`UPDATE outlets SET is_default = 1 WHERE id = ? AND tenant_id = ?`, [
      outletId,
      tenantId,
    ]);
    await conn.query(`UPDATE tenants SET default_outlet_id = ? WHERE id = ?`, [outletId, tenantId]);
  });

  return getOutlet(tenantId, outletId);
}

/**
 * Activate or deactivate an outlet.
 * @param {number} tenantId
 * @param {number} outletId
 * @param {boolean} isActive
 */
async function setOutletActive(tenantId, outletId, isActive) {
  const { withTransaction, queryOne } = db();
  const existing = await queryOne(
    `SELECT id, is_default FROM outlets WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [outletId, tenantId]
  );
  if (!existing) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");

  const active = isActive ? 1 : 0;

  if (!active && existing.is_default) {
    // The default outlet cannot be switched off — promote another one.
    const { query } = db();
    const alternative = await query(
      `SELECT id FROM outlets WHERE tenant_id = ? AND id <> ? AND is_active = 1 ORDER BY id ASC LIMIT 1`,
      [tenantId, outletId]
    );
    if (!alternative[0]) {
      throw AppError.badRequest(
        "LAST_ACTIVE_OUTLET",
        "The last active outlet of a tenant cannot be deactivated"
      );
    }
    await withTransaction(async (conn) => {
      await conn.query(`UPDATE outlets SET is_default = 0, is_active = 0 WHERE id = ? AND tenant_id = ?`, [
        outletId,
        tenantId,
      ]);
      await conn.query(`UPDATE outlets SET is_default = 1 WHERE id = ? AND tenant_id = ?`, [
        alternative[0].id,
        tenantId,
      ]);
      await conn.query(`UPDATE tenants SET default_outlet_id = ? WHERE id = ?`, [
        alternative[0].id,
        tenantId,
      ]);
    });
  } else {
    await query(`UPDATE outlets SET is_active = ? WHERE id = ? AND tenant_id = ?`, [
      active,
      outletId,
      tenantId,
    ]);
  }

  return getOutlet(tenantId, outletId);
}

/**
 * Delete an outlet. Outlets that already carry orders are deactivated
 * instead of deleted so historical data stays intact.
 * @param {number} tenantId
 * @param {number} outletId
 */
async function deleteOutlet(tenantId, outletId) {
  const { withTransaction, queryOne } = db();
  const existing = await queryOne(
    `SELECT id, is_default FROM outlets WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [outletId, tenantId]
  );
  if (!existing) throw AppError.notFound("OUTLET_NOT_FOUND", "Outlet not found");

  const { query } = db();
  const usage = await query(
    `SELECT
       (SELECT COUNT(*) FROM orders      WHERE tenant_id = ? AND outlet_id = ?) AS orders_count,
       (SELECT COUNT(*) FROM invoices    WHERE tenant_id = ? AND outlet_id = ?) AS invoices_count,
       (SELECT COUNT(*) FROM store_tables WHERE tenant_id = ? AND outlet_id = ?) AS tables_count`,
    [tenantId, outletId, tenantId, outletId, tenantId, outletId]
  );

  const counts = usage[0] || {};
  const isUsed =
    Number(counts.orders_count || 0) > 0 ||
    Number(counts.invoices_count || 0) > 0 ||
    Number(counts.tables_count || 0) > 0;

  if (isUsed) {
    await setOutletActive(tenantId, outletId, false);
    return { id: outletId, deleted: false, deactivated: true };
  }

  if (existing.is_default) {
    throw AppError.badRequest(
      "DEFAULT_OUTLET_PROTECTED",
      "Set another outlet as the default before deleting this one"
    );
  }

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM outlets WHERE id = ? AND tenant_id = ?`, [outletId, tenantId]);
  });

  return { id: outletId, deleted: true, deactivated: false };
}

/**
 * Create the default outlet for a tenant that does not have one yet.
 * Idempotent — returns the existing default outlet when there already is one.
 *
 * @param {number} tenantId
 * @param {{ name?: string, code?: string, currency?: string, timezone?: string }} [payload]
 */
async function seedDefaultOutlet(tenantId, payload = {}) {
  const { query, queryOne } = db();
  const existing = await queryOne(
    `SELECT id FROM outlets WHERE tenant_id = ? AND is_default = 1 LIMIT 1`,
    [tenantId]
  );
  if (existing) return { created: false, outlet: await getOutlet(tenantId, existing.id) };

  const countRows = await query(`SELECT COUNT(*) AS count FROM outlets WHERE tenant_id = ?`, [
    tenantId,
  ]);
  if (Number(countRows[0]?.count || 0) > 0) {
    const first = await query(
      `SELECT id FROM outlets WHERE tenant_id = ? ORDER BY id ASC LIMIT 1`,
      [tenantId]
    );
    await query(`UPDATE outlets SET is_default = 1 WHERE id = ? AND tenant_id = ?`, [
      first[0].id,
      tenantId,
    ]);
    return { created: false, outlet: await getOutlet(tenantId, first[0].id) };
  }

  const outlet = await createOutlet(tenantId, {
    name: payload.name || "Main Outlet",
    code: payload.code || "MAIN",
    currency: payload.currency || "INR",
    timezone: payload.timezone || "Asia/Kolkata",
  });

  return { created: true, outlet };
}

module.exports = {
  WRITABLE_COLUMNS,
  listOutlets,
  getOutlet,
  getDefaultOutlet,
  resolveOutlet,
  outletScope,
  createOutlet,
  updateOutlet,
  setDefaultOutlet,
  setOutletActive,
  deleteOutlet,
  seedDefaultOutlet,
  // pure helpers
  pickOutletFields,
  shapeOutlet,
};

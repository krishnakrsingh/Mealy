/**
 * Combo / bundle pricing (feature 1.21).
 *
 * A bundle is a named set of menu items sold as one line:
 *
 *   - `pricing_mode = 'fixed'`             the bundle has its own price
 *   - `pricing_mode = 'component_discount'` the components are summed and a
 *     percentage or flat discount is applied
 *
 * Items with `is_choice = 1` belong to a choice group ("pick a drink"); the
 * cashier must pick exactly one item from each group before the bundle can be
 * added to the cart. Fixed components (`is_choice = 0`) are always included.
 *
 * All money crosses this module in integer minor units; the DECIMAL columns
 * are converted on the way in and out.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

const PRICING_MODES = ["fixed", "component_discount"];
const DISCOUNT_TYPES = ["none", "percent", "amount"];

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/** The price of one bundle component in minor units (override wins). */
function componentPriceMinor(item) {
  if (item && item.price_override_minor !== undefined && item.price_override_minor !== null) {
    return Math.max(0, Math.round(Number(item.price_override_minor) || 0));
  }
  if (item && item.price_minor !== undefined && item.price_minor !== null) {
    return Math.max(0, Math.round(Number(item.price_minor) || 0));
  }
  return Math.max(0, money.toMinor(item && item.price));
}

/**
 * Price a bundle.
 *
 * @param {object} bundle { pricing_mode, price_minor|price, discount_type, discount_value }
 * @param {Array} components [{ price_minor, quantity, price_override_minor }]
 * @returns {{ component_total_minor:number, price_minor:number, saving_minor:number }}
 */
function computeBundlePrice(bundle, components) {
  const list = Array.isArray(components) ? components : [];
  const componentTotal = list.reduce((total, item) => {
    const quantity = Math.max(0, Number(item.quantity) || 1);
    return total + componentPriceMinor(item) * quantity;
  }, 0);

  const mode = PRICING_MODES.includes(bundle && bundle.pricing_mode)
    ? bundle.pricing_mode
    : "fixed";

  let price;
  if (mode === "fixed") {
    price =
      bundle && bundle.price_minor !== undefined && bundle.price_minor !== null
        ? Math.max(0, Math.round(Number(bundle.price_minor) || 0))
        : Math.max(0, money.toMinor(bundle && bundle.price));
    /* A fixed price above the components is allowed (premium packaging), the
       saving is simply zero. */
  } else {
    const type = DISCOUNT_TYPES.includes(bundle && bundle.discount_type)
      ? bundle.discount_type
      : "none";
    let discount = 0;
    if (type === "percent") {
      discount = money.discountAmount(componentTotal, Number(bundle.discount_value) || 0);
    } else if (type === "amount") {
      const flat =
        bundle.discount_value_minor !== undefined && bundle.discount_value_minor !== null
          ? Math.round(Number(bundle.discount_value_minor) || 0)
          : money.toMinor(bundle && bundle.discount_value);
      discount = Math.min(Math.max(0, flat), componentTotal);
    }
    price = Math.max(0, componentTotal - discount);
  }

  return {
    component_total_minor: componentTotal,
    price_minor: price,
    saving_minor: Math.max(0, componentTotal - price),
  };
}

/**
 * Check a cashier's selection against the bundle definition.
 *
 * @param {Array} items      bundle items (is_choice, choice_group, quantity, id)
 * @param {Array} selection  [{ bundle_item_id, quantity }]
 * @returns {string[]} human-readable problems (empty when valid)
 */
function validateBundleSelection(items, selection) {
  const problems = [];
  const definition = Array.isArray(items) ? items : [];
  const chosen = Array.isArray(selection) ? selection : [];
  const byId = new Map(definition.map((item) => [Number(item.id), item]));

  const chosenQty = new Map();
  for (const pick of chosen) {
    const id = Number(pick.bundle_item_id ?? pick.id);
    const item = byId.get(id);
    if (!item) {
      problems.push(`Item ${id} is not part of this bundle`);
      continue;
    }
    if (item.is_choice && item.choice_group) {
      chosenQty.set(item.choice_group, (chosenQty.get(item.choice_group) || 0) + 1);
    } else {
      chosenQty.set(`fixed:${id}`, (chosenQty.get(`fixed:${id}`) || 0) + (Number(pick.quantity) || 1));
    }
  }

  for (const item of definition) {
    if (item.is_choice && item.choice_group) continue;
    const key = `fixed:${Number(item.id)}`;
    const expected = Math.max(1, Number(item.quantity) || 1);
    const actual = chosenQty.get(key) || 0;
    if (actual !== expected) {
      problems.push(`"${item.name || item.menu_item_id}" needs quantity ${expected}`);
    }
  }

  const groups = new Set(
    definition.filter((item) => item.is_choice && item.choice_group).map((item) => item.choice_group)
  );
  for (const group of groups) {
    if ((chosenQty.get(group) || 0) !== 1) {
      problems.push(`Choose exactly one item from "${group}"`);
    }
  }

  return problems;
}

/**
 * Turn a validated selection into cart lines.
 *
 * @param {object} bundle
 * @param {Array} items   bundle items resolved with their menu item name/price
 * @param {Array} selection
 * @returns {Array} cart lines
 */
function buildBundleCartLines(bundle, items, selection) {
  const problems = validateBundleSelection(items, selection);
  if (problems.length) throw AppError.badRequest("INVALID_BUNDLE_SELECTION", problems.join("; "), { problems });

  const byId = new Map((items || []).map((item) => [Number(item.id), item]));
  const lines = [];
  for (const pick of selection || []) {
    const item = byId.get(Number(pick.bundle_item_id ?? pick.id));
    if (item.is_choice && item.choice_group) {
      lines.push({
        bundle_id: bundle.id,
        bundle_name: bundle.name,
        bundle_item_id: item.id,
        menu_item_id: item.menu_item_id,
        variant_id: item.variant_id || null,
        name: item.name || `Item ${item.menu_item_id}`,
        quantity: 1,
        unit_price_minor: componentPriceMinor(item),
        price: money.toMajor(componentPriceMinor(item)),
        notes: `Combo: ${bundle.name} (${item.choice_group})`,
      });
    } else {
      lines.push({
        bundle_id: bundle.id,
        bundle_name: bundle.name,
        bundle_item_id: item.id,
        menu_item_id: item.menu_item_id,
        variant_id: item.variant_id || null,
        name: item.name || `Item ${item.menu_item_id}`,
        quantity: Math.max(1, Number(item.quantity) || 1),
        unit_price_minor: componentPriceMinor(item),
        price: money.toMajor(componentPriceMinor(item)),
        notes: `Combo: ${bundle.name}`,
      });
    }
  }

  const price = computeBundlePrice(bundle, lines);
  return {
    ...price,
    lines,
    bundle: { id: bundle.id, name: bundle.name },
  };
}

/** Validate the definition itself (pure). */
function validateBundleDefinition(bundle, items) {
  const problems = [];
  if (!bundle || !String(bundle.name || "").trim()) problems.push("A bundle needs a name");
  if (!PRICING_MODES.includes(bundle && bundle.pricing_mode)) {
    problems.push(`pricing_mode must be one of ${PRICING_MODES.join(", ")}`);
  }
  if (!DISCOUNT_TYPES.includes(bundle && bundle.discount_type)) {
    problems.push(`discount_type must be one of ${DISCOUNT_TYPES.join(", ")}`);
  }
  const list = Array.isArray(items) ? items : [];
  if (!list.length) problems.push("A bundle needs at least one item");
  const groups = new Map();
  for (const item of list) {
    if (!item.menu_item_id) problems.push("Every bundle item needs a menu_item_id");
    if (item.is_choice) {
      const group = String(item.choice_group || "").trim();
      if (!group) problems.push("A choice item needs a choice_group");
      else groups.set(group, (groups.get(group) || 0) + 1);
    }
  }
  for (const [group, count] of groups) {
    if (count < 2) problems.push(`Choice group "${group}" needs at least two alternatives`);
  }
  return problems;
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

function mapBundleRow(row, items = []) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || null,
    pricing_mode: row.pricing_mode,
    price_minor: money.toMinor(row.price),
    discount_type: row.discount_type,
    discount_value: Number(row.discount_value) || 0,
    discount_value_minor:
      row.discount_type === "amount" ? money.toMinor(row.discount_value) : Number(row.discount_value) || 0,
    image_url: row.image_url || null,
    is_active: Number(row.is_active) === 1,
    available_from: row.available_from || null,
    available_to: row.available_to || null,
    sort_order: Number(row.sort_order) || 0,
    items,
  };
}

function mapItemRow(row) {
  return {
    id: row.id,
    bundle_id: row.bundle_id,
    menu_item_id: row.menu_item_id,
    name: row.title || row.name || null,
    variant_id: row.variant_id ?? null,
    quantity: Number(row.quantity) || 1,
    is_choice: Number(row.is_choice) === 1,
    choice_group: row.choice_group || null,
    price_minor: money.toMinor(row.price),
    price_override_minor: row.price_override === null ? null : money.toMinor(row.price_override),
  };
}

exports.createBundleDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const items = Array.isArray(payload.items) ? payload.items : [];
  const problems = validateBundleDefinition(payload, items);
  if (problems.length) throw AppError.badRequest("INVALID_BUNDLE", problems.join("; "), { problems });

  const created = await withTransaction(async (conn) => {
    const [ins] = await conn.query(
      `INSERT INTO order_bundles
         (tenant_id, outlet_id, name, description, pricing_mode, price, discount_type,
          discount_value, image_url, is_active, available_from, available_to, sort_order, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        payload.outlet_id ?? null,
        String(payload.name).trim(),
        payload.description || null,
        payload.pricing_mode,
        money.toMajor(
          payload.price_minor !== undefined ? payload.price_minor : money.toMinor(payload.price)
        ),
        payload.discount_type || "none",
        payload.discount_type === "amount"
          ? money.toMajor(
              payload.discount_value_minor !== undefined
                ? payload.discount_value_minor
                : money.toMinor(payload.discount_value)
            )
          : Number(payload.discount_value) || 0,
        payload.image_url || null,
        payload.is_active === false ? 0 : 1,
        payload.available_from || null,
        payload.available_to || null,
        Number(payload.sort_order) || 0,
        username,
      ]
    );
    await insertBundleItems(conn, tenantId, ins.insertId, items);
    return ins.insertId;
  });

  return exports.getBundleDB(tenantId, created);
};

async function insertBundleItems(conn, tenantId, bundleId, items) {
  let order = 0;
  for (const item of items) {
    await conn.query(
      `INSERT INTO order_bundle_items
         (tenant_id, bundle_id, menu_item_id, variant_id, quantity, is_choice, choice_group,
          price_override, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        bundleId,
        Number(item.menu_item_id),
        item.variant_id || null,
        Math.max(1, Number(item.quantity) || 1),
        item.is_choice ? 1 : 0,
        item.choice_group || null,
        item.price_override === undefined || item.price_override === null
          ? null
          : money.toMajor(
              item.price_override_minor !== undefined
                ? item.price_override_minor
                : money.toMinor(item.price_override)
            ),
        Number(item.sort_order ?? order),
      ]
    );
    order += 1;
  }
}

exports.updateBundleDB = async (tenantId, bundleId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getBundleDB(tenantId, bundleId);
  const merged = { ...existing, ...payload };
  const items = Array.isArray(payload.items) ? payload.items : existing.items;
  const problems = validateBundleDefinition(merged, items);
  if (problems.length) throw AppError.badRequest("INVALID_BUNDLE", problems.join("; "), { problems });

  await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `UPDATE order_bundles SET
         name = ?, description = ?, pricing_mode = ?, price = ?, discount_type = ?,
         discount_value = ?, image_url = ?, is_active = ?, available_from = ?, available_to = ?,
         sort_order = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        String(merged.name).trim(),
        merged.description || null,
        merged.pricing_mode,
        money.toMajor(merged.price_minor ?? money.toMinor(merged.price)),
        merged.discount_type || "none",
        merged.discount_type === "amount"
          ? money.toMajor(merged.discount_value_minor ?? money.toMinor(merged.discount_value))
          : Number(merged.discount_value) || 0,
        merged.image_url || null,
        merged.is_active === false ? 0 : 1,
        merged.available_from || null,
        merged.available_to || null,
        Number(merged.sort_order) || 0,
        Number(bundleId),
        tenantId,
      ]
    );
    if (!result.affectedRows) throw AppError.notFound("BUNDLE_NOT_FOUND", "Bundle not found");
    if (Array.isArray(payload.items)) {
      await conn.query(`DELETE FROM order_bundle_items WHERE bundle_id = ? AND tenant_id = ?`, [
        Number(bundleId),
        tenantId,
      ]);
      await insertBundleItems(conn, tenantId, Number(bundleId), items);
    }
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "order_bundle",
        entity_id: Number(bundleId),
        summary: `Bundle "${merged.name}" updated`,
        after: { items: items.length },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }
  return exports.getBundleDB(tenantId, bundleId);
};

exports.deleteBundleDB = async (tenantId, bundleId, username = null) => {
  const { query } = pool();
  const result = await query(`DELETE FROM order_bundles WHERE id = ? AND tenant_id = ?`, [
    Number(bundleId),
    tenantId,
  ]);
  if (!result.affectedRows) throw AppError.notFound("BUNDLE_NOT_FOUND", "Bundle not found");
  try {
    await audit().record(
      {
        action: audit().ACTIONS.DELETE,
        entity: "order_bundle",
        entity_id: Number(bundleId),
        summary: "Bundle deleted",
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* ignore */
  }
  return { id: Number(bundleId), deleted: true };
};

exports.getBundleDB = async (tenantId, bundleId) => {
  const { queryOne, query } = pool();
  const row = await queryOne(`SELECT * FROM order_bundles WHERE id = ? AND tenant_id = ? LIMIT 1`, [
    Number(bundleId),
    tenantId,
  ]);
  if (!row) throw AppError.notFound("BUNDLE_NOT_FOUND", "Bundle not found");
  const items = await query(
    `SELECT bi.*, mi.title, mi.price
       FROM order_bundle_items bi
       LEFT JOIN menu_items mi ON mi.id = bi.menu_item_id AND mi.tenant_id = bi.tenant_id
      WHERE bi.bundle_id = ? AND bi.tenant_id = ?
      ORDER BY bi.sort_order, bi.id`,
    [Number(bundleId), tenantId]
  );
  return mapBundleRow(row, items.map(mapItemRow));
};

exports.listBundlesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["b.tenant_id = ?"];
  const params = [tenantId];
  if (filters.active !== undefined) {
    where.push("b.is_active = ?");
    params.push(String(filters.active) === "false" || String(filters.active) === "0" ? 0 : 1);
  }
  const rows = await query(
    `SELECT b.* FROM order_bundles b WHERE ${where.join(" AND ")}
      ORDER BY b.sort_order, b.name LIMIT 200`,
    params
  );
  const out = [];
  for (const row of rows) {
    const items = await query(
      `SELECT bi.*, mi.title, mi.price
         FROM order_bundle_items bi
         LEFT JOIN menu_items mi ON mi.id = bi.menu_item_id AND mi.tenant_id = bi.tenant_id
        WHERE bi.bundle_id = ? AND bi.tenant_id = ?
        ORDER BY bi.sort_order, bi.id`,
      [row.id, tenantId]
    );
    out.push(mapBundleRow(row, items.map(mapItemRow)));
  }
  return out;
};

/**
 * Price a bundle for the POS from a cashier's selection. Reads the component
 * prices from the live menu so a stale cart cannot underpay.
 */
exports.priceBundleDB = async (tenantId, bundleId, selection) => {
  const bundle = await exports.getBundleDB(tenantId, bundleId);
  const priced = bundle.items.map((item) => ({
    ...item,
    price_minor:
      item.price_override_minor !== null ? item.price_override_minor : item.price_minor,
  }));
  return buildBundleCartLines(bundle, priced, selection || []);
};

exports.PRICING_MODES = PRICING_MODES;
exports.DISCOUNT_TYPES = DISCOUNT_TYPES;
exports.componentPriceMinor = componentPriceMinor;
exports.computeBundlePrice = computeBundlePrice;
exports.validateBundleSelection = validateBundleSelection;
exports.buildBundleCartLines = buildBundleCartLines;
exports.validateBundleDefinition = validateBundleDefinition;

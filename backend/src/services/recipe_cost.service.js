/**
 * Recipe costing and menu profitability.
 *
 * The cost of a menu item is the sum of the cost of its recipe lines:
 *
 *   line cost = recipe quantity x ingredient unit cost x (1 + wastage %)
 *
 * Variants and addons are honoured: a recipe line that belongs to a variant
 * or to an addon is only counted when that variant / addon is part of the
 * sale.
 *
 * The pool is loaded lazily so the module stays importable without a database.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _unit = null;
function unit() {
  if (!_unit) _unit = require("./unit.service");
  return _unit;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Compute the cost of a set of recipe lines (pure).
 *
 * @param {Array<{quantity:number, unit_cost:number, wastage_percent:number}>} lines
 * @returns {{total_cost:number, total_cost_minor:number, lines:Array}}
 */
function computeRecipeCost(lines = []) {
  const computed = lines.map((line) => {
    const quantity = Number(line.quantity) || 0;
    const unitCost = Number(line.unit_cost) || 0;
    const wastage = Number(line.wastage_percent) || 0;
    const effectiveQuantity = Math.round(quantity * (1 + wastage / 100) * 10000) / 10000;
    const cost = Math.round(effectiveQuantity * unitCost * 100) / 100;
    return {
      inventory_item_id: line.inventory_item_id ?? null,
      title: line.title ?? null,
      quantity,
      unit_cost: unitCost,
      wastage_percent: wastage,
      effective_quantity: effectiveQuantity,
      cost,
    };
  });

  const total = computed.reduce((sum, line) => sum + line.cost, 0);
  const rounded = Math.round(total * 100) / 100;

  return {
    total_cost: rounded,
    total_cost_minor: money.toMinor(rounded),
    total_cost_formatted: money.format(money.toMinor(rounded)),
    lines: computed,
  };
}

/**
 * Compute the margin of a menu item (pure).
 *
 * @param {number} sellingPrice the price the customer pays (tax inclusive)
 * @param {number} cost the ingredient cost
 * @returns {{selling_price:number, cost:number, margin:number, margin_percent:number,
 *            markup_percent:number, is_loss_making:boolean}}
 */
function computeMargin(sellingPrice, cost) {
  const price = Number(sellingPrice) || 0;
  const itemCost = Number(cost) || 0;
  const margin = Math.round((price - itemCost) * 100) / 100;
  const marginPercent = price ? Math.round((margin / price) * 10000) / 100 : 0;
  const markupPercent = itemCost ? Math.round(((price - itemCost) / itemCost) * 10000) / 100 : 0;

  return {
    selling_price: price,
    selling_price_minor: money.toMinor(price),
    selling_price_formatted: money.format(money.toMinor(price)),
    cost: itemCost,
    cost_minor: money.toMinor(itemCost),
    cost_formatted: money.format(money.toMinor(itemCost)),
    margin,
    margin_minor: money.toMinor(margin),
    margin_formatted: money.format(money.toMinor(margin)),
    margin_percent: marginPercent,
    markup_percent: markupPercent,
    is_loss_making: margin < 0,
  };
}

/**
 * Should a recipe line be included in the cost of a sale?
 *
 * A line with `variant_id = 0` and `addon_id = 0` is the base recipe and is
 * always included. A line that belongs to a variant is only included when
 * that variant was sold; the same holds for addons.
 *
 * @param {{variant_id:number, addon_id:number}} line
 * @param {{variantId?:number, addonIds?:number[]}} sale
 * @returns {boolean}
 */
function isRecipeLineIncluded(line, sale = {}) {
  const variantId = Number(line.variant_id) || 0;
  const addonId = Number(line.addon_id) || 0;

  if (variantId === 0 && addonId === 0) return true;

  if (variantId !== 0) {
    const selectedVariant = Number(sale.variantId) || 0;
    if (selectedVariant !== variantId) return false;
    if (addonId !== 0) {
      const addonIds = (sale.addonIds || []).map((id) => Number(id));
      return addonIds.includes(addonId);
    }
    return true;
  }

  const addonIds = (sale.addonIds || []).map((id) => Number(id));
  return addonIds.includes(addonId);
}

/* -------------------------------------------------------------------------- */
/* Database access                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The recipe lines of a menu item, with the cost of every ingredient.
 *
 * @param {number} tenantId
 * @param {number} menuItemId
 * @param {object} [sale] { variantId, addonIds }
 */
exports.getRecipeCostDB = async (tenantId, menuItemId, sale = {}) => {
  const { query } = db();

  const rows = await query(
    `SELECT mir.id, mir.menu_item_id, mir.variant_id, mir.addon_id, mir.inventory_item_id,
            mir.quantity, mir.wastage_percent, mir.notes, mir.unit AS recipe_unit,
            i.title AS ingredient_title, i.unit AS item_unit, i.cost_price,
            i.quantity AS stock_quantity,
            v.title AS variant_title, a.title AS addon_title
       FROM menu_item_recipes mir
       JOIN inventory_items i ON i.id = mir.inventory_item_id AND i.tenant_id = mir.tenant_id
       LEFT JOIN menu_item_variants v ON v.id = mir.variant_id AND v.tenant_id = mir.tenant_id
       LEFT JOIN menu_item_addons a ON a.id = mir.addon_id AND a.tenant_id = mir.tenant_id
      WHERE mir.menu_item_id = ? AND mir.tenant_id = ?
      ORDER BY mir.id ASC`,
    [menuItemId, tenantId]
  );

  const included = rows.filter((row) => isRecipeLineIncluded(row, sale));

  /* the recipe may be written in a different unit than the inventory item
     ("1 cup" of flour vs. "kg" of flour) — convert it. */
  const lines = [];
  for (const row of included) {
    const recipeUnit = row.recipe_unit || row.item_unit;
    let quantity = Number(row.quantity) || 0;
    let converted = false;

    if (recipeUnit && row.item_unit && recipeUnit !== row.item_unit) {
      try {
        quantity = await unit().convertQuantity(
          tenantId,
          quantity,
          recipeUnit,
          row.item_unit,
          row.inventory_item_id
        );
        converted = true;
      } catch (e) {
        /* no conversion is configured — fall back to the raw quantity */
        quantity = Number(row.quantity) || 0;
      }
    }

    lines.push({
      inventory_item_id: row.inventory_item_id,
      title: row.ingredient_title,
      quantity,
      unit_cost: Number(row.cost_price) || 0,
      wastage_percent: Number(row.wastage_percent) || 0,
      unit: row.item_unit,
      recipe_unit: recipeUnit,
      converted,
      stock_quantity: Number(row.stock_quantity) || 0,
      variant_title: row.variant_title,
      addon_title: row.addon_title,
    });
  }

  const cost = computeRecipeCost(lines);

  return {
    menu_item_id: Number(menuItemId),
    variant_id: sale.variantId ? Number(sale.variantId) : 0,
    addon_ids: (sale.addonIds || []).map((id) => Number(id)),
    ...cost,
    excluded_lines: rows.length - included.length,
    ingredients: lines.map((line) => ({
      recipe_id: line.inventory_item_id,
      inventory_item_id: line.inventory_item_id,
      ingredient_title: line.title,
      unit: line.unit,
      recipe_unit: line.recipe_unit,
      converted: line.converted,
      quantity: line.quantity,
      wastage_percent: line.wastage_percent,
      unit_cost: line.unit_cost,
      stock_quantity: line.stock_quantity,
      variant_title: line.variant_title,
      addon_title: line.addon_title,
    })),
  };
};

/**
 * The cost of a menu item together with its selling price and the margin.
 *
 * @param {number} tenantId
 * @param {number} menuItemId
 * @param {object} [sale] { variantId, addonIds }
 */
exports.getMenuItemCostDB = async (tenantId, menuItemId, sale = {}) => {
  const { queryOne } = db();

  const item = await queryOne(
    `SELECT mi.id, mi.title, mi.price, mi.net_price, mi.tax_id, mi.is_enabled,
            t.rate AS tax_rate, t.type AS tax_type
       FROM menu_items mi
       LEFT JOIN taxes t ON t.id = mi.tax_id AND t.tenant_id = mi.tenant_id
      WHERE mi.id = ? AND mi.tenant_id = ?`,
    [menuItemId, tenantId]
  );
  if (!item) throw AppError.notFound("MENU_ITEM_NOT_FOUND", "Menu item not found");

  const recipe = await exports.getRecipeCostDB(tenantId, menuItemId, sale);

  /* the price the customer pays */
  const sellingPrice = Number(item.price) || 0;

  /* the price without tax (the part that has to cover the ingredients) */
  const rate = Number(item.tax_rate) || 0;
  let netPrice = item.net_price !== null && item.net_price !== undefined
    ? Number(item.net_price)
    : sellingPrice;
  if (!item.net_price && rate > 0 && String(item.tax_type || "").toLowerCase() === "inclusive") {
    netPrice = Math.round((sellingPrice / (1 + rate / 100)) * 100) / 100;
  }

  const margin = computeMargin(sellingPrice, recipe.total_cost);

  return {
    menu_item_id: item.id,
    title: item.title,
    is_enabled: !!item.is_enabled,
    tax_rate: rate,
    tax_type: item.tax_type,
    ...recipe,
    selling_price: sellingPrice,
    net_price: netPrice,
    ...margin,
  };
};

/**
 * The menu profitability report: the cost, the price and the margin of every
 * menu item that has a recipe.
 *
 * @param {number} tenantId
 * @param {object} [filters] { categoryId, onlyLossMaking, search }
 */
exports.getMenuProfitabilityDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["mi.tenant_id = ?"];
  const params = [tenantId];

  if (filters.categoryId) {
    where.push("mi.category = ?");
    params.push(filters.categoryId);
  }
  if (filters.search) {
    where.push("mi.title LIKE ?");
    params.push(`%${filters.search}%`);
  }

  const items = await query(
    `SELECT mi.id, mi.title, mi.price, mi.net_price, mi.is_enabled, mi.category,
            c.title AS category_title,
            t.rate AS tax_rate, t.type AS tax_type
       FROM menu_items mi
       LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
       LEFT JOIN taxes t ON t.id = mi.tax_id AND t.tenant_id = mi.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY mi.title ASC`,
    params
  );

  const recipes = await query(
    `SELECT mir.id, mir.menu_item_id, mir.inventory_item_id, mir.quantity, mir.unit AS recipe_unit,
            mir.wastage_percent, i.cost_price, i.unit AS item_unit
       FROM menu_item_recipes mir
       JOIN inventory_items i ON i.id = mir.inventory_item_id AND i.tenant_id = mir.tenant_id
      WHERE mir.tenant_id = ?`,
    [tenantId]
  );

  /* group the recipe lines per menu item */
  const byItem = new Map();
  for (const row of recipes) {
    const key = String(row.menu_item_id);
    if (!byItem.has(key)) byItem.set(key, []);
    byItem.get(key).push(row);
  }

  const costByItem = new Map();
  for (const [key, lines] of byItem.entries()) {
    let total = 0;
    for (const line of lines) {
      let quantity = Number(line.quantity) || 0;
      if (line.recipe_unit && line.item_unit && line.recipe_unit !== line.item_unit) {
        try {
          /* eslint-disable-next-line no-await-in-loop */
          quantity = await unit().convertQuantity(
            tenantId,
            quantity,
            line.recipe_unit,
            line.item_unit,
            line.inventory_item_id
          );
        } catch (e) {
          quantity = Number(line.quantity) || 0;
        }
      }
      const wastage = Number(line.wastage_percent) || 0;
      total += quantity * (1 + wastage / 100) * (Number(line.cost_price) || 0);
    }
    costByItem.set(Number(key), {
      recipe_cost: Math.round(total * 10000) / 10000,
      line_count: lines.length,
    });
  }

  const rows = items.map((item) => {
    const recipe = costByItem.get(Number(item.id));
    const cost = Math.round((Number(recipe?.recipe_cost) || 0) * 100) / 100;
    const margin = computeMargin(item.price, cost);
    return {
      menu_item_id: item.id,
      title: item.title,
      category_id: item.category,
      category_title: item.category_title,
      is_enabled: !!item.is_enabled,
      tax_rate: Number(item.tax_rate) || 0,
      has_recipe: !!recipe,
      recipe_lines: Number(recipe?.line_count) || 0,
      selling_price: Number(item.price) || 0,
      selling_price_formatted: margin.selling_price_formatted,
      cost,
      cost_formatted: margin.cost_formatted,
      margin: margin.margin,
      margin_formatted: margin.margin_formatted,
      margin_percent: margin.margin_percent,
      is_loss_making: margin.is_loss_making,
    };
  });

  const filtered = filters.onlyLossMaking ? rows.filter((row) => row.is_loss_making) : rows;

  const withRecipe = filtered.filter((row) => row.has_recipe);
  const totalMargin = withRecipe.reduce((sum, row) => sum + row.margin, 0);
  const totalCost = withRecipe.reduce((sum, row) => sum + row.cost, 0);
  const totalSales = withRecipe.reduce((sum, row) => sum + row.selling_price, 0);

  return {
    items: filtered,
    summary: {
      total_items: filtered.length,
      items_with_recipe: withRecipe.length,
      loss_making_count: filtered.filter((row) => row.is_loss_making).length,
      total_cost: Math.round(totalCost * 100) / 100,
      total_selling_price: Math.round(totalSales * 100) / 100,
      total_margin: Math.round(totalMargin * 100) / 100,
      average_margin_percent: withRecipe.length
        ? Math.round(
            (withRecipe.reduce((sum, row) => sum + row.margin_percent, 0) / withRecipe.length) * 100
          ) / 100
        : 0,
    },
  };
};

exports.computeRecipeCost = computeRecipeCost;
exports.computeMargin = computeMargin;
exports.isRecipeLineIncluded = isRecipeLineIncluded;

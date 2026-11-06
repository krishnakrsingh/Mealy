/**
 * Margin cockpit (FEA-04) — "which dishes lost margin this month and why?"
 *
 * One screen answers the question:
 *   1. top-5 margin losers (lowest margin % dishes sold this month) with WHY:
 *      last cost-change provenance (source + delta), wastage cost of the
 *      dish's ingredients this month, and the price actually paid this month;
 *   2. pure what-if price simulation (reuse computeMargin);
 *   3. star / plowhorse / puzzle / dog matrix for the month.
 *
 * The classification rule mirrors reports.service (see classifyMenuItem there):
 * popularityIndex and marginIndex are each compared against 1. The rule is
 * copied here with this citation instead of importing reports.service, so the
 * cockpit stays importable without the whole reporting engine.
 *
 * Data comes from existing tables only:
 *   - order_items (+ orders for the month window when needed, order_items.date
 *     carries the sale date) joined to menu_items for title/price,
 *   - menu_item_recipes + inventory_items (current ingredient cost, via
 *     recipe_cost.service.getRecipeCostDB which handles wastage + unit
 *     conversion — no new cost math here),
 *   - cost_change_log (provenance), wastage_entries (wastage cost),
 *   - order_items.price (what the guest actually paid, i.e. price history).
 *
 * No new tables/columns are required; see the return notes for two optional
 * persisted-ETA columns on kot_batches (FEA-03) and the socket bridge spec.
 */

const { AppError } = require("../utils/errors");
const recipeCost = require("./recipe_cost.service");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Poperty / profitability matrix classification.
 * Copied from reports.service classifyMenuItem — keep the rule in sync.
 * @param {number} popularityIndex quantity sold relative to the average
 * @param {number} marginIndex contribution margin relative to the average
 * @returns {"star"|"plowhorse"|"puzzle"|"dog"}
 */
function classifyMenuItem(popularityIndex, marginIndex) {
  const popular = Number(popularityIndex) >= 1;
  const profitable = Number(marginIndex) >= 1;
  if (popular && profitable) return "star";
  if (!popular && profitable) return "plowhorse";
  if (popular && !profitable) return "puzzle";
  return "dog";
}

/**
 * Pure: resolve a "YYYY-MM" month into its inclusive bounds.
 * @param {string} [month] YYYY-MM (defaults to the current month)
 * @returns {{month: string, from: string, to: string}}
 */
function monthRange(month) {
  const value = month || currentMonth();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw AppError.badRequest("VALIDATION_ERROR", "month must be YYYY-MM");
  }
  const [year, mon] = value.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return {
    month: value,
    from: `${value}-01 00:00:00`,
    to: `${value}-${String(lastDay).padStart(2, "0")} 23:59:59`,
  };
}

function currentMonth() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Pure: what-if margin at a hypothetical selling price.
 * @param {number} newPrice hypothetical price the customer would pay
 * @param {number} cost current ingredient cost
 */
function simulateMarginForPrice(newPrice, cost) {
  return recipeCost.computeMargin(newPrice, cost);
}

/**
 * Pure: rank sales rows by margin % ascending (worst first). Ties break by
 * highest quantity sold, so the busiest loser surfaces first.
 */
function rankMarginLosers(items) {
  return [...(items || [])].sort((a, b) => {
    if (a.margin_percent !== b.margin_percent) return a.margin_percent - b.margin_percent;
    return (Number(b.quantity_sold) || 0) - (Number(a.quantity_sold) || 0);
  });
}

/**
 * Pure: star/plowhorse/puzzle/dog for a set of month sales rows.
 * Same indices as reports getMenuEngineeringReport: popularityIndex =
 * quantity / average quantity, marginIndex = margin% / average margin%
 * (average margin <= 0 yields index 0, i.e. "below average").
 */
function classifyMatrix(items) {
  const rows = items || [];
  if (!rows.length) return [];
  const avgQuantity =
    rows.reduce((sum, row) => sum + (Number(row.quantity_sold) || 0), 0) / rows.length;
  const avgMargin =
    rows.reduce((sum, row) => sum + (Number(row.margin_percent) || 0), 0) / rows.length;

  return rows.map((row) => {
    const popularityIndex = avgQuantity > 0 ? Number(row.quantity_sold) / avgQuantity : 0;
    const marginIndex = avgMargin > 0 ? Number(row.margin_percent) / avgMargin : 0;
    return {
      ...row,
      popularity_index: Number(popularityIndex.toFixed(2)),
      margin_index: Number(marginIndex.toFixed(2)),
      classification: classifyMenuItem(popularityIndex, marginIndex),
    };
  });
}

/**
 * What-if price change for one menu item (pure math over the current cost).
 * @param {number} tenantId
 * @param {{menuItemId: number, newPrice: number}} payload
 */
async function simulatePriceChange(tenantId, { menuItemId, newPrice } = {}) {
  const itemId = Number(menuItemId);
  if (!itemId) throw AppError.badRequest("VALIDATION_ERROR", "menuItemId is required");
  const price = Number(newPrice);
  if (!Number.isFinite(price) || price < 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "newPrice must be a non-negative number");
  }

  const cost = await recipeCost.getMenuItemCostDB(tenantId, itemId);
  const simulated = simulateMarginForPrice(price, cost.total_cost);

  return {
    menu_item_id: cost.menu_item_id,
    title: cost.title,
    current_price: cost.selling_price,
    current_cost: cost.cost,
    current_margin_percent: cost.margin_percent,
    new_price: price,
    new_margin: simulated.margin,
    new_margin_percent: simulated.margin_percent,
    new_markup_percent: simulated.markup_percent,
    is_loss_making_at_new_price: simulated.is_loss_making,
    breakeven_price: cost.cost,
  };
}

/**
 * The margin cockpit for a month.
 * @param {number} tenantId
 * @param {{month?: string}} [options]
 */
async function getMarginCockpitDB(tenantId, options = {}) {
  const { month, from, to } = monthRange(options.month);
  const { query } = db();

  // Sales per dish for the month (what was actually sold, excl. cancelled).
  const sales = await query(
    `SELECT oi.item_id AS menu_item_id,
            mi.title AS title,
            COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
            COALESCE(SUM(oi.price * oi.quantity), 0) AS revenue,
            COALESCE(MIN(oi.price), 0) AS min_paid_price,
            COALESCE(MAX(oi.price), 0) AS max_paid_price,
            COALESCE(AVG(oi.price), 0) AS avg_paid_price,
            mi.price AS current_price
       FROM order_items oi
       LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
      WHERE oi.tenant_id = ? AND oi.item_id IS NOT NULL AND oi.status <> 'cancelled'
        AND oi.date >= ? AND oi.date <= ?
      GROUP BY oi.item_id, mi.title, mi.price
      ORDER BY quantity_sold DESC`,
    [tenantId, from, to]
  );

  // Current recipe cost per sold dish (wastage + unit conversion honoured).
  const withMargins = [];
  for (const row of sales) {
    const menuItemId = Number(row.menu_item_id);
    let recipe = null;
    try {
      recipe = await recipeCost.getRecipeCostDB(tenantId, menuItemId);
    } catch (error) {
      recipe = null;
    }
    const cost = recipe ? Number(recipe.total_cost) || 0 : 0;
    const qty = Number(row.quantity_sold) || 0;
    const revenue = Number(row.revenue) || 0;
    const avgPrice = qty > 0 ? revenue / qty : Number(row.current_price) || 0;
    const margin = recipeCost.computeMargin(avgPrice, cost);

    withMargins.push({
      menu_item_id: menuItemId,
      title: row.title || `Item ${menuItemId}`,
      quantity_sold: qty,
      revenue: Math.round(revenue * 100) / 100,
      avg_paid_price: Math.round(avgPrice * 100) / 100,
      current_price: row.current_price === null ? null : Number(row.current_price),
      cost: Math.round(cost * 100) / 100,
      margin_per_unit: margin.margin,
      margin_percent: margin.margin_percent,
      margin,
      has_recipe: Boolean(recipe),
      ingredients: recipe ? recipe.ingredients : [],
      recipe_lines: recipe ? recipe.lines : [],
    });
  }

  const losers = rankMarginLosers(withMargins).slice(0, 5);
  const matrix = classifyMatrix(withMargins);

  // WHY per loser: latest cost-change provenance + wastage cost + price paid.
  const cockpit = [];
  for (const loser of losers) {
    const ingredientIds = (loser.ingredients || [])
      .map((line) => Number(line.inventory_item_id))
      .filter(Boolean);

    let lastCostChange = null;
    let wastage = [];
    if (ingredientIds.length) {
      const placeholders = ingredientIds.map(() => "?").join(",");
      const [costRows, wastageRows] = await Promise.all([
        query(
          `SELECT c.id, c.inventory_item_id, i.title AS item_title, c.source,
                  c.old_cost, c.new_cost, c.variance, c.created_at
             FROM cost_change_log c
             LEFT JOIN inventory_items i ON i.id = c.inventory_item_id AND i.tenant_id = c.tenant_id
            WHERE c.tenant_id = ? AND c.inventory_item_id IN (${placeholders})
            ORDER BY c.created_at DESC, c.id DESC
            LIMIT 1`,
          [tenantId, ...ingredientIds]
        ).catch(() => []),
        query(
          `SELECT inventory_item_id, SUM(total_cost) AS wastage_cost, SUM(quantity) AS wastage_quantity
             FROM wastage_entries
            WHERE tenant_id = ? AND inventory_item_id IN (${placeholders})
              AND created_at >= ? AND created_at <= ? AND status = 'approved'
            GROUP BY inventory_item_id`,
          [tenantId, ...ingredientIds, from, to]
        ).catch(() => []),
      ]);
      if (costRows.length) {
        const row = costRows[0];
        lastCostChange = {
          inventory_item_id: Number(row.inventory_item_id),
          item_title: row.item_title || null,
          source: row.source,
          old_cost: Number(row.old_cost) || 0,
          new_cost: Number(row.new_cost) || 0,
          variance: Number(row.variance) || 0,
          created_at: row.created_at,
        };
      }
      wastage = wastageRows.map((row) => ({
        inventory_item_id: Number(row.inventory_item_id),
        wastage_cost: Number(row.wastage_cost) || 0,
        wastage_quantity: Number(row.wastage_quantity) || 0,
      }));
    }

    cockpit.push({
      ...loser,
      why: {
        last_cost_change: lastCostChange,
        wastage_cost: wastage,
        wastage_total: wastage.reduce((sum, row) => sum + row.wastage_cost, 0),
        price_history: {
          avg_paid: loser.avg_paid_price,
          min_paid: Number(sales.find((s) => Number(s.menu_item_id) === loser.menu_item_id)?.min_paid_price) || 0,
          max_paid: Number(sales.find((s) => Number(s.menu_item_id) === loser.menu_item_id)?.max_paid_price) || 0,
          current_price: loser.current_price,
        },
        ingredients: loser.ingredients,
      },
    });
  }

  return {
    month,
    from,
    to,
    top5: cockpit,
    matrix: matrix.map((row) => ({
      menu_item_id: row.menu_item_id,
      title: row.title,
      quantity_sold: row.quantity_sold,
      margin_percent: row.margin_percent,
      popularity_index: row.popularity_index,
      margin_index: row.margin_index,
      classification: row.classification,
    })),
    counts: matrix.reduce((acc, row) => {
      acc[row.classification] = (acc[row.classification] || 0) + 1;
      return acc;
    }, {}),
  };
}

module.exports = {
  classifyMenuItem,
  monthRange,
  simulateMarginForPrice,
  rankMarginLosers,
  classifyMatrix,
  simulatePriceChange,
  getMarginCockpitDB,
};

/**
 * Read-only inventory logs, usage aggregates, and extended listing queries.
 * Extracted from ../inventory.service.js so the facade holds every write
 * (preserving the sole-writer invariant).
 */

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../../db/pool");
  return poolModule;
}

/* -------------------------------------------------------------------------- */
/* Logs & dashboard                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Build the WHERE fragment + parameters of a date filter.
 * @param {string} field
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @returns {{filter:string, params:Array}}
 */
const getFilterCondition = (field, type, from, to) => {
  const params = [];
  let filter = "";

  switch (type) {
    case "custom": {
      params.push(from, to);
      filter = `DATE(${field}) >= ? AND DATE(${field}) <= ?`;
      break;
    }
    case "today": {
      filter = `DATE(${field}) = CURDATE()`;
      break;
    }
    case "this_month": {
      filter = `YEAR(${field}) = YEAR(NOW()) AND MONTH(${field}) = MONTH(NOW())`;
      break;
    }
    case "last_month": {
      filter = `MONTH(${field}) = MONTH(DATE_ADD(NOW(), INTERVAL -1 MONTH)) AND YEAR(${field}) = YEAR(DATE_ADD(NOW(), INTERVAL -1 MONTH))`;
      break;
    }
    case "last_7days": {
      filter = `DATE(${field}) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) AND DATE(${field}) <= CURDATE()`;
      break;
    }
    case "yesterday": {
      filter = `DATE(${field}) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    case "tomorrow": {
      filter = `DATE(${field}) = DATE_ADD(CURDATE(), INTERVAL 1 DAY)`;
      break;
    }
    default: {
      filter = "1 = 1";
    }
  }

  return { params, filter };
};

exports.getFilterCondition = getFilterCondition;

/**
 * List inventory movement logs.
 * @param {string} movementType
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @param {number} tenantId
 */
exports.getInventoryLogsDB = async (movementType, type, from, to, tenantId) => {
  const { query } = db();

  const { filter, params } = getFilterCondition("l.created_at", type, from, to);
  const queryParams = [tenantId, ...params];
  const movementTypeFilter = movementType && movementType != "all" ? "AND l.type = ?" : "";

  if (movementTypeFilter) {
    queryParams.push(movementType);
  }

  const rows = await query(
    `SELECT
        l.id,
        l.inventory_item_id,
        i.title,
        i.unit,
        l.type,
        l.quantity_change AS quantity,
        l.note,
        l.created_by,
        l.created_at,
        l.location_id,
        l.reason_id,
        l.reference_type,
        l.reference_id,
        l.unit_cost,
        l.balance_after
      FROM inventory_logs l
      JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE l.tenant_id = ? AND ${filter} ${movementTypeFilter}
      ORDER BY l.created_at DESC`,
    queryParams
  );
  return rows;
};

/**
 * Cumulative stock movements per item.
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @param {number} tenantId
 */
exports.getCummulativeInventoryMovementsDB = async (type, from, to, tenantId) => {
  const { query } = db();
  const { filter, params } = getFilterCondition("l.created_at", type, from, to);

  return query(
    `SELECT
        l.inventory_item_id,
        i.title,
        i.unit,
        SUM(CASE WHEN l.type = 'IN' THEN l.quantity_change ELSE 0 END) AS total_in,
        SUM(CASE WHEN l.type = 'OUT' THEN l.quantity_change ELSE 0 END) AS total_out,
        SUM(CASE WHEN l.type = 'WASTAGE' THEN l.quantity_change ELSE 0 END) AS total_wastage,
        COUNT(*) AS movement_count
      FROM inventory_logs l
      JOIN inventory_items i ON i.id = l.inventory_item_id
      WHERE l.tenant_id = ? AND ${filter}
      GROUP BY l.inventory_item_id
      ORDER BY (total_in + total_out + total_wastage) DESC`,
    [tenantId, ...params]
  );
};

/**
 * Usage versus current stock per item.
 * @param {string} type
 * @param {string} from
 * @param {string} to
 * @param {number} tenantId
 */
exports.getInventoryUsageVsCurrentStockDB = async (type, from, to, tenantId) => {
  const { query } = db();
  const { filter, params } = getFilterCondition("l.created_at", type, from, to);

  return query(
    `SELECT
        i.id AS inventory_item_id,
        i.title,
        i.quantity AS current_stock,
        i.min_quantity_threshold,
        i.unit,
        i.status,
        SUM(CASE WHEN l.type = 'OUT' THEN l.quantity_change ELSE 0 END) AS total_usage
      FROM inventory_items i
      LEFT JOIN inventory_logs l
        ON l.inventory_item_id = i.id AND l.tenant_id = i.tenant_id AND ${filter}
      WHERE i.tenant_id = ?
      GROUP BY i.id
      ORDER BY total_usage DESC`,
    [...params, tenantId]
  );
};

/* -------------------------------------------------------------------------- */
/* Procurement extensions of the item list                                     */
/* -------------------------------------------------------------------------- */

/**
 * List inventory items with their procurement fields (cost price, supplier,
 * barcode, reorder quantity, location) — used by the procurement screens.
 *
 * @param {number} tenantId
 * @param {object} [filters] { search, status, locationId, supplierId, page, perPage }
 */
exports.listInventoryItemsExtendedDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["i.tenant_id = ?"];
  const params = [tenantId];

  if (filters.search) {
    where.push("(i.title LIKE ? OR i.barcode LIKE ?)");
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.status && filters.status !== "all") {
    where.push("i.status = ?");
    params.push(filters.status);
  }
  if (filters.locationId) {
    where.push("i.location_id = ?");
    params.push(filters.locationId);
  }
  if (filters.supplierId) {
    where.push("i.supplier_id = ?");
    params.push(filters.supplierId);
  }

  const perPage = Math.min(Math.max(Number(filters.perPage) || 50, 1), 200);
  const page = Math.max(Number(filters.page) || 1, 1);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT i.id, i.title, i.quantity, i.unit, i.min_quantity_threshold, i.status,
            i.cost_price, i.supplier_id, i.barcode, i.hsn_code, i.reorder_quantity,
            i.location_id, i.outlet_id, i.track_batches, i.is_active, i.notes,
            l.name AS location_name,
            COALESCE(ls.quantity, 0) AS location_quantity,
            COALESCE(ls.average_cost, 0) AS location_average_cost
       FROM inventory_items i
       LEFT JOIN locations l ON l.id = i.location_id AND l.tenant_id = i.tenant_id
       LEFT JOIN location_stock ls
              ON ls.inventory_item_id = i.id AND ls.tenant_id = i.tenant_id
             AND ls.location_id = COALESCE(i.location_id, 0)
      WHERE ${where.join(" AND ")}
      ORDER BY i.id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const totals = await query(
    `SELECT COUNT(*) AS total FROM inventory_items i WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    items: rows,
    pagination: {
      page,
      perPage,
      total: Number(totals[0]?.total || 0),
      totalPages: Math.ceil(Number(totals[0]?.total || 0) / perPage),
    },
  };
};

/**
 * Requisitions: branch stock requisitions (central kitchen / franchise
 * distribution) and purchase requisitions with approval.
 *
 *   stock requisition   draft -> pending -> approved -> in_production ->
 *                       ordered -> fulfilled   (rejected/cancelled as exits)
 *   purchase requisition draft -> submitted -> approved -> converted
 *                                              (rejected/cancelled as exits)
 *
 * Approval may reduce the requested quantity per line. Routing: a stock
 * requisition goes to the central kitchen when the central kitchen holds
 * the items, otherwise to a vendor purchase order.
 *
 * The pool is loaded lazily so the module stays importable without a
 * database; every decision helper is pure and unit tested.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/* -------------------------------------------------------------------------- */
/* Lifecycle + routing (pure)                                                  */
/* -------------------------------------------------------------------------- */

const STOCK_REQUISITION_STATUSES = [
  "draft",
  "pending",
  "approved",
  "rejected",
  "in_production",
  "ordered",
  "fulfilled",
  "cancelled",
];

const STOCK_REQUISITION_TRANSITIONS = {
  draft: ["pending", "cancelled"],
  pending: ["approved", "rejected", "cancelled"],
  approved: ["in_production", "ordered", "fulfilled", "cancelled"],
  rejected: [],
  in_production: ["ordered", "fulfilled", "cancelled"],
  ordered: ["fulfilled", "cancelled"],
  fulfilled: [],
  cancelled: [],
};

const PURCHASE_REQUISITION_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "converted",
  "cancelled",
];

const PURCHASE_REQUISITION_TRANSITIONS = {
  draft: ["submitted", "cancelled"],
  submitted: ["approved", "rejected", "cancelled"],
  approved: ["converted", "cancelled"],
  rejected: [],
  converted: [],
  cancelled: [],
};

/**
 * May a stock requisition move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionStockRequisition(from, to) {
  const allowed = STOCK_REQUISITION_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * May a purchase requisition move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionPurchaseRequisition(from, to) {
  const allowed = PURCHASE_REQUISITION_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a stock requisition transition.
 * @param {string} from
 * @param {string} to
 */
function assertStockRequisitionTransition(from, to) {
  if (!STOCK_REQUISITION_STATUSES.includes(to)) {
    throw AppError.badRequest(
      "INVALID_REQUISITION_STATUS",
      `Unknown requisition status "${to}"`
    );
  }
  if (!canTransitionStockRequisition(from, to)) {
    throw AppError.conflict(
      "INVALID_REQUISITION_TRANSITION",
      `A stock requisition cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Validate a purchase requisition transition.
 * @param {string} from
 * @param {string} to
 */
function assertPurchaseRequisitionTransition(from, to) {
  if (!PURCHASE_REQUISITION_STATUSES.includes(to)) {
    throw AppError.badRequest(
      "INVALID_REQUISITION_STATUS",
      `Unknown requisition status "${to}"`
    );
  }
  if (!canTransitionPurchaseRequisition(from, to)) {
    throw AppError.conflict(
      "INVALID_REQUISITION_TRANSITION",
      `A purchase requisition cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Apply an approval (possibly reduced quantities) to the requested lines
 * (pure). The approved quantity is clamped between 0 and the requested
 * quantity; when the approver gives nothing the full quantity stands.
 *
 * @param {Array<{inventory_item_id:number, quantity:number, approved_quantity?:number|null}>} lines
 * @param {object} [approvals] { [itemId]: approvedQuantity }
 * @returns {{lines:Array, fully_approved:boolean, reduced_count:number}}
 */
function applyApprovalReduction(lines = [], approvals = {}) {
  const map = approvals || {};
  let fullyApproved = true;
  let reducedCount = 0;

  const result = (lines || []).map((line) => {
    const requested = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
    const raw = map[line.inventory_item_id];
    let approved =
      raw === undefined || raw === null || raw === ""
        ? requested
        : Math.round((Number(raw) || 0) * 10000) / 10000;
    if (approved > requested) approved = requested;
    if (approved < 0) approved = 0;
    if (approved < requested) {
      fullyApproved = false;
      reducedCount += 1;
    }
    return {
      inventory_item_id: Number(line.inventory_item_id),
      quantity: requested,
      approved_quantity: approved,
    };
  });

  return { lines: result, fully_approved: fullyApproved, reduced_count: reducedCount };
}

/**
 * Route a stock requisition (pure).
 *
 * The central kitchen wins when it can cover EVERY approved line from its
 * stock; otherwise the shortfall lines go to a vendor purchase order.
 *
 * @param {Array<{inventory_item_id:number, approved_quantity:number}>} lines
 * @param {Map<number, number>} centralStock quantity available at the central kitchen
 * @returns {{route:"central_kitchen"|"vendor"|"mixed", lines_central:Array, lines_vendor:Array}}
 */
function routeRequisition(lines = [], centralStock = new Map()) {
  const linesCentral = [];
  const linesVendor = [];

  (lines || []).forEach((line) => {
    const itemId = Number(line.inventory_item_id);
    const requested = Math.round((Number(line.approved_quantity ?? line.quantity) || 0) * 10000) / 10000;
    const available = Math.round((Number(centralStock.get(itemId)) || 0) * 10000) / 10000;
    if (requested <= 0) return;
    if (available >= requested) {
      linesCentral.push({ inventory_item_id: itemId, quantity: requested });
    } else {
      if (available > 0) {
        linesCentral.push({ inventory_item_id: itemId, quantity: available });
      }
      linesVendor.push({
        inventory_item_id: itemId,
        quantity: Math.round((requested - available) * 10000) / 10000,
      });
    }
  });

  let route = "none";
  if (linesCentral.length && linesVendor.length) route = "mixed";
  else if (linesCentral.length) route = "central_kitchen";
  else if (linesVendor.length) route = "vendor";

  return { route, lines_central: linesCentral, lines_vendor: linesVendor };
}

/**
 * Validate requisition lines (pure).
 * @param {Array<{inventory_item_id:number, quantity:number}>} lines
 */
function assertRequisitionLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "A requisition needs at least one line");
  }
  lines.forEach((line) => {
    const itemId = Number(line.inventory_item_id);
    const quantity = Number(line.quantity) || 0;
    if (!Number.isInteger(itemId) || itemId <= 0 || quantity <= 0) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        "Every requisition line needs a valid item and a positive quantity"
      );
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Stock requisitions (branch -> central kitchen / vendor)                     */
/* -------------------------------------------------------------------------- */

/** Next stock requisition number inside a transaction. */
async function nextStockRequisitionNumber(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total FROM stock_requisitions WHERE tenant_id = ?`,
    [tenantId]
  );
  return `SR-${new Date().getFullYear()}-${String((Number(rows[0]?.total) || 0) + 1).padStart(5, "0")}`;
}

/**
 * Create a stock requisition (draft).
 * @param {number} tenantId
 * @param {object} payload { outlet_id, location_id, notes, items:[{inventory_item_id, quantity}], requested_by }
 */
exports.createStockRequisitionDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = db();
  const lines = Array.isArray(payload.items) ? payload.items : [];
  assertRequisitionLines(lines);

  const id = await withTransaction(async (conn) => {
    const requisitionNumber = await nextStockRequisitionNumber(conn, tenantId);
    const [result] = await conn.query(
      `INSERT INTO stock_requisitions
        (tenant_id, outlet_id, location_id, requisition_number, status, requested_by, notes)
       VALUES (?, ?, ?, ?, 'draft', ?, ?)`,
      [tenantId, payload.outlet_id || null, payload.location_id || null, requisitionNumber, username || payload.requested_by || null, payload.notes || null]
    );
    for (const line of lines) {
      await conn.query(
        `INSERT INTO requisition_items
          (tenant_id, stock_requisition_id, inventory_item_id, quantity)
         VALUES (?, ?, ?, ?)`,
        [tenantId, result.insertId, Number(line.inventory_item_id), Math.round((Number(line.quantity) || 0) * 10000) / 10000]
      );
    }
    return result.insertId;
  });

  return exports.getStockRequisitionDB(tenantId, id);
};

/**
 * One stock requisition with its lines.
 * @param {number} tenantId
 * @param {number} id
 */
exports.getStockRequisitionDB = async (tenantId, id) => {
  const { queryOne, query } = db();
  const requisition = await queryOne(
    `SELECT sr.*, o.name AS outlet_name, l.name AS location_name
       FROM stock_requisitions sr
       LEFT JOIN outlets o ON o.id = sr.outlet_id
       LEFT JOIN locations l ON l.id = sr.location_id AND l.tenant_id = sr.tenant_id
      WHERE sr.id = ? AND sr.tenant_id = ?`,
    [id, tenantId]
  );
  if (!requisition) throw AppError.notFound("REQUISITION_NOT_FOUND", "Stock requisition not found");
  requisition.items = await query(
    `SELECT ri.*, i.title AS item_title, i.unit AS item_unit
       FROM requisition_items ri
       JOIN inventory_items i ON i.id = ri.inventory_item_id AND i.tenant_id = ri.tenant_id
      WHERE ri.stock_requisition_id = ? AND ri.tenant_id = ?`,
    [id, tenantId]
  );
  return requisition;
};

/**
 * List stock requisitions.
 * @param {number} tenantId
 * @param {object} [filters] { status, outlet_id }
 */
exports.listStockRequisitionsDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["sr.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status && filters.status !== "all") {
    where.push("sr.status = ?");
    params.push(filters.status);
  }
  if (filters.outlet_id) {
    where.push("sr.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  return query(
    `SELECT sr.*, o.name AS outlet_name,
            (SELECT COUNT(*) FROM requisition_items x WHERE x.stock_requisition_id = sr.id AND x.tenant_id = sr.tenant_id) AS item_count
       FROM stock_requisitions sr
       LEFT JOIN outlets o ON o.id = sr.outlet_id
      WHERE ${where.join(" AND ")}
      ORDER BY sr.id DESC
      LIMIT 200`,
    params
  );
};

/**
 * Transition a stock requisition. `approve` (with optional per-line
 * reductions) auto-routes to the central kitchen or a vendor PO.
 *
 * @param {number} tenantId
 * @param {number} id
 * @param {object} payload { status, approvals?: {itemId: qty}, central_location_id, supplier_id, approved_by }
 * @param {string} [username]
 */
exports.transitionStockRequisitionDB = async (tenantId, id, payload = {}, username = null) => {
  const { withTransaction, query } = db();

  const nextStatus = String(payload.status || "");
  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM stock_requisitions WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [id, tenantId]
    );
    const requisition = rows[0];
    if (!requisition) throw AppError.notFound("REQUISITION_NOT_FOUND", "Stock requisition not found");
    assertStockRequisitionTransition(requisition.status, nextStatus);

    if (nextStatus === "pending") {
      await conn.query(
        `UPDATE stock_requisitions SET status = 'pending' WHERE id = ? AND tenant_id = ?`,
        [id, tenantId]
      );
    } else if (nextStatus === "rejected" || nextStatus === "cancelled") {
      await conn.query(
        `UPDATE stock_requisitions SET status = ? WHERE id = ? AND tenant_id = ?`,
        [nextStatus, id, tenantId]
      );
    } else if (nextStatus === "approved") {
      const [lines] = await conn.query(
        `SELECT inventory_item_id, quantity FROM requisition_items
          WHERE stock_requisition_id = ? AND tenant_id = ? FOR UPDATE`,
        [id, tenantId]
      );
      const approval = applyApprovalReduction(lines, payload.approvals || {});

      /* store the approved quantities */
      for (const line of approval.lines) {
        await conn.query(
          `UPDATE requisition_items SET approved_quantity = ? WHERE stock_requisition_id = ? AND inventory_item_id = ? AND tenant_id = ?`,
          [line.approved_quantity, id, line.inventory_item_id, tenantId]
        );
      }

      /* auto-routing: central kitchen first, vendor PO for the shortfall */
      let centralStock = new Map();
      if (payload.central_location_id) {
        const [stockRows] = await conn.query(
          `SELECT inventory_item_id, quantity FROM location_stock
            WHERE tenant_id = ? AND location_id = ?
              AND inventory_item_id IN (${approval.lines.map(() => "?").join(", ") || "0"})`,
          [tenantId, Number(payload.central_location_id), ...approval.lines.map((line) => line.inventory_item_id)]
        );
        centralStock = new Map(
          stockRows.map((row) => [Number(row.inventory_item_id), Number(row.quantity) || 0])
        );
      }

      const routing = routeRequisition(
        approval.lines.filter((line) => line.approved_quantity > 0),
        centralStock
      );

      const routeValue =
        routing.route === "mixed" ? "central_kitchen" : routing.route === "none" ? "vendor" : routing.route;

      await conn.query(
        `UPDATE stock_requisitions
            SET status = 'approved', approved_by = ?, approved_at = NOW(),
                route = ?, routed_to_location_id = ?,
                routed_to_supplier_id = ?
          WHERE id = ? AND tenant_id = ?`,
        [
          username || payload.approved_by || null,
          routeValue,
          routing.lines_central.length ? Number(payload.central_location_id) || null : null,
          routing.lines_vendor.length ? Number(payload.supplier_id) || null : null,
          id,
          tenantId,
        ]
      );

      try {
        events().emit("requisition.approved", {
          tenant_id: tenantId,
          requisition_id: id,
          route: routeValue,
          fully_approved: approval.fully_approved,
        });
      } catch (e) {
        /* ignore */
      }
    } else {
      /* in_production / ordered / fulfilled — bookkeeping transitions */
      await conn.query(
        `UPDATE stock_requisitions SET status = ? WHERE id = ? AND tenant_id = ?`,
        [nextStatus, id, tenantId]
      );
    }
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "stock_requisition",
      entity_id: id,
      summary: `Stock requisition #${id} -> ${nextStatus}`,
    },
    { tenant_id: tenantId, username }
  ).catch(() => {});

  return exports.getStockRequisitionDB(tenantId, id);
};

/**
 * Convert an approved stock requisition into its fulfilment vehicle:
 *   - route central_kitchen -> a central kitchen batch (returns batch id)
 *   - route vendor          -> a draft purchase order (returns PO id)
 *
 * The heavy lifting is delegated to the central kitchen / purchase services
 * so both flows stay consistent.
 *
 * @param {number} tenantId
 * @param {number} id
 * @param {object} payload { central_kitchen_batch_id?, purchase_order_id? }
 * @param {string} [username]
 */
exports.fulfilStockRequisitionDB = async (tenantId, id, payload = {}, username = null) => {
  const { query, queryOne, withTransaction } = db();

  const requisition = await queryOne(
    `SELECT * FROM stock_requisitions WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  if (!requisition) throw AppError.notFound("REQUISITION_NOT_FOUND", "Stock requisition not found");
  if (!["approved", "in_production", "ordered"].includes(requisition.status)) {
    throw AppError.conflict(
      "INVALID_REQUISITION_TRANSITION",
      "Only an approved requisition can be fulfilled"
    );
  }

  await withTransaction(async (conn) => {
    if (payload.central_kitchen_batch_id) {
      await conn.query(
        `UPDATE stock_requisitions
            SET status = 'in_production', central_kitchen_batch_id = ?
          WHERE id = ? AND tenant_id = ?`,
        [Number(payload.central_kitchen_batch_id), id, tenantId]
      );
    } else if (payload.purchase_order_id) {
      await conn.query(
        `UPDATE stock_requisitions
            SET status = 'ordered', purchase_order_id = ?
          WHERE id = ? AND tenant_id = ?`,
        [Number(payload.purchase_order_id), id, tenantId]
      );
    } else {
      await conn.query(
        `UPDATE stock_requisitions SET status = 'fulfilled' WHERE id = ? AND tenant_id = ?`,
        [id, tenantId]
      );
    }
  });

  return exports.getStockRequisitionDB(tenantId, id);
};

/* -------------------------------------------------------------------------- */
/* Purchase requisitions                                                       */
/* -------------------------------------------------------------------------- */

/** Next purchase requisition number inside a transaction. */
async function nextPurchaseRequisitionNumber(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total FROM purchase_requisitions WHERE tenant_id = ?`,
    [tenantId]
  );
  return `PR-${new Date().getFullYear()}-${String((Number(rows[0]?.total) || 0) + 1).padStart(5, "0")}`;
}

/**
 * Create a purchase requisition (draft).
 * @param {number} tenantId
 * @param {object} payload { outlet_id, location_id, notes, attachment, items:[{inventory_item_id, quantity, estimated_price?}], requested_by }
 */
exports.createPurchaseRequisitionDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = db();
  const lines = Array.isArray(payload.items) ? payload.items : [];
  assertRequisitionLines(lines);

  const id = await withTransaction(async (conn) => {
    const requisitionNumber = await nextPurchaseRequisitionNumber(conn, tenantId);
    const [result] = await conn.query(
      `INSERT INTO purchase_requisitions
        (tenant_id, outlet_id, location_id, requisition_number, status, requested_by, attachment, notes)
       VALUES (?, ?, ?, ?, 'draft', ?, ?, ?)`,
      [tenantId, payload.outlet_id || null, payload.location_id || null, requisitionNumber, username || payload.requested_by || null, payload.attachment || null, payload.notes || null]
    );
    for (const line of lines) {
      await conn.query(
        `INSERT INTO purchase_requisition_items
          (tenant_id, purchase_requisition_id, inventory_item_id, quantity, estimated_price)
         VALUES (?, ?, ?, ?, ?)`,
        [
          tenantId,
          result.insertId,
          Number(line.inventory_item_id),
          Math.round((Number(line.quantity) || 0) * 10000) / 10000,
          Math.round((Number(line.estimated_price) || 0) * 10000) / 10000,
        ]
      );
    }
    return result.insertId;
  });

  return exports.getPurchaseRequisitionDB(tenantId, id);
};

/**
 * One purchase requisition with its lines.
 * @param {number} tenantId
 * @param {number} id
 */
exports.getPurchaseRequisitionDB = async (tenantId, id) => {
  const { queryOne, query } = db();
  const requisition = await queryOne(
    `SELECT pr.*, o.name AS outlet_name, po.po_number AS converted_po_number
       FROM purchase_requisitions pr
       LEFT JOIN outlets o ON o.id = pr.outlet_id
       LEFT JOIN purchase_orders po ON po.id = pr.purchase_order_id
      WHERE pr.id = ? AND pr.tenant_id = ?`,
    [id, tenantId]
  );
  if (!requisition) throw AppError.notFound("REQUISITION_NOT_FOUND", "Purchase requisition not found");
  requisition.items = await query(
    `SELECT pri.*, i.title AS item_title, i.unit AS item_unit
       FROM purchase_requisition_items pri
       JOIN inventory_items i ON i.id = pri.inventory_item_id AND i.tenant_id = pri.tenant_id
      WHERE pri.purchase_requisition_id = ? AND pri.tenant_id = ?`,
    [id, tenantId]
  );
  return requisition;
};

/**
 * List purchase requisitions.
 * @param {number} tenantId
 * @param {object} [filters] { status, outlet_id }
 */
exports.listPurchaseRequisitionsDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["pr.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status && filters.status !== "all") {
    where.push("pr.status = ?");
    params.push(filters.status);
  }
  if (filters.outlet_id) {
    where.push("pr.outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  return query(
    `SELECT pr.*, o.name AS outlet_name,
            (SELECT COUNT(*) FROM purchase_requisition_items x WHERE x.purchase_requisition_id = pr.id AND x.tenant_id = pr.tenant_id) AS item_count
       FROM purchase_requisitions pr
       LEFT JOIN outlets o ON o.id = pr.outlet_id
      WHERE ${where.join(" AND ")}
      ORDER BY pr.id DESC
      LIMIT 200`,
    params
  );
};

/**
 * Transition a purchase requisition (request -> submit -> approve/reject ->
 * convert-to-PO).
 *
 * @param {number} tenantId
 * @param {number} id
 * @param {object} payload { status, approvals?: {itemId: qty}, purchase_order_id?, approved_by }
 * @param {string} [username]
 */
exports.transitionPurchaseRequisitionDB = async (tenantId, id, payload = {}, username = null) => {
  const { withTransaction } = db();

  const nextStatus = String(payload.status || "");
  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM purchase_requisitions WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [id, tenantId]
    );
    const requisition = rows[0];
    if (!requisition) throw AppError.notFound("REQUISITION_NOT_FOUND", "Purchase requisition not found");
    assertPurchaseRequisitionTransition(requisition.status, nextStatus);

    if (nextStatus === "approved") {
      const [lines] = await conn.query(
        `SELECT inventory_item_id, quantity FROM purchase_requisition_items
          WHERE purchase_requisition_id = ? AND tenant_id = ? FOR UPDATE`,
        [id, tenantId]
      );
      const approval = applyApprovalReduction(lines, payload.approvals || {});
      for (const line of approval.lines) {
        await conn.query(
          `UPDATE purchase_requisition_items SET approved_quantity = ? WHERE purchase_requisition_id = ? AND inventory_item_id = ? AND tenant_id = ?`,
          [line.approved_quantity, id, line.inventory_item_id, tenantId]
        );
      }
      await conn.query(
        `UPDATE purchase_requisitions
            SET status = 'approved', approved_by = ?, approved_at = NOW()
          WHERE id = ? AND tenant_id = ?`,
        [username || payload.approved_by || null, id, tenantId]
      );
    } else if (nextStatus === "converted") {
      if (requisition.status !== "approved") {
        throw AppError.conflict(
          "INVALID_REQUISITION_TRANSITION",
          "Only an approved purchase requisition can be converted"
        );
      }
      await conn.query(
        `UPDATE purchase_requisitions
            SET status = 'converted', purchase_order_id = ?
          WHERE id = ? AND tenant_id = ?`,
        [Number(payload.purchase_order_id) || null, id, tenantId]
      );
    } else {
      await conn.query(
        `UPDATE purchase_requisitions SET status = ? WHERE id = ? AND tenant_id = ?`,
        [nextStatus, id, tenantId]
      );
    }
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "purchase_requisition",
      entity_id: id,
      summary: `Purchase requisition #${id} -> ${nextStatus}`,
    },
    { tenant_id: tenantId, username }
  ).catch(() => {});

  return exports.getPurchaseRequisitionDB(tenantId, id);
};

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers)                                                      */
/* -------------------------------------------------------------------------- */

exports.STOCK_REQUISITION_STATUSES = STOCK_REQUISITION_STATUSES;
exports.STOCK_REQUISITION_TRANSITIONS = STOCK_REQUISITION_TRANSITIONS;
exports.PURCHASE_REQUISITION_STATUSES = PURCHASE_REQUISITION_STATUSES;
exports.PURCHASE_REQUISITION_TRANSITIONS = PURCHASE_REQUISITION_TRANSITIONS;
exports.canTransitionStockRequisition = canTransitionStockRequisition;
exports.canTransitionPurchaseRequisition = canTransitionPurchaseRequisition;
exports.assertStockRequisitionTransition = assertStockRequisitionTransition;
exports.assertPurchaseRequisitionTransition = assertPurchaseRequisitionTransition;
exports.applyApprovalReduction = applyApprovalReduction;
exports.routeRequisition = routeRequisition;
exports.assertRequisitionLines = assertRequisitionLines;

/**
 * Supplier quotations and the quotation comparison.
 *
 *   draft -> submitted -> received -> awarded / rejected / expired
 *
 * The comparison ranks the suppliers that quoted the same item set by total
 * price, lead time and payment terms so a buyer can award in one look.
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

/* -------------------------------------------------------------------------- */
/* Lifecycle + comparison (pure)                                               */
/* -------------------------------------------------------------------------- */

const roundMoney = (value, places = 2) => {
  const factor = 10 ** places;
  return Math.round((Number(value) || 0) * factor) / factor;
};

const QUOTATION_STATUSES = [
  "draft",
  "submitted",
  "received",
  "awarded",
  "rejected",
  "expired",
];

const QUOTATION_TRANSITIONS = {
  draft: ["submitted"],
  submitted: ["received", "rejected", "expired"],
  received: ["awarded", "rejected", "expired"],
  awarded: [],
  rejected: [],
  expired: [],
};

/**
 * May a quotation move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionQuotation(from, to) {
  const allowed = QUOTATION_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a quotation transition.
 * @param {string} from
 * @param {string} to
 */
function assertQuotationTransition(from, to) {
  if (!QUOTATION_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_QUOTATION_STATUS", `Unknown quotation status "${to}"`);
  }
  if (!canTransitionQuotation(from, to)) {
    throw AppError.conflict(
      "INVALID_QUOTATION_TRANSITION",
      `A quotation cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * Is a quotation still valid on a date? (pure)
 * @param {string|Date|null} validUntil
 * @param {Date} [now]
 * @returns {boolean}
 */
function isQuotationValid(validUntil, now = new Date()) {
  if (!validUntil) return true;
  const until = new Date(validUntil);
  if (Number.isNaN(until.getTime())) return true;
  const endOfDay = new Date(until);
  endOfDay.setHours(23, 59, 59, 999);
  return endOfDay.getTime() >= now.getTime();
}

/**
 * Score the payment terms of a quotation (pure, higher is better):
 *   advance/prepaid  0 — cash-flow unfriendly
 *   cod/on delivery  1
 *   net 7            2
 *   net 15           3
 *   net 30           4
 *   net 60/90        5 — supplier financed, best for the buyer
 *
 * @param {string|null} terms
 * @returns {number}
 */
function scorePaymentTerms(terms) {
  const t = String(terms || "").toLowerCase().trim();
  if (!t) return 2;
  if (/advance|prepaid|pre-paid|upfront/.test(t)) return 0;
  if (/cod|cash on delivery|on delivery/.test(t)) return 1;
  const net = t.match(/net\s*(\d+)/);
  if (net) {
    const days = Number(net[1]);
    if (days <= 7) return 2;
    if (days <= 15) return 3;
    if (days <= 30) return 4;
    return 5;
  }
  return 2;
}

/**
 * Compute the comparison total of a quotation against a quoted quantity set
 * (pure). Items the quotation does not carry are priced at null — the
 * quotation cannot be awarded when it misses items of the set.
 *
 * @param {Array<{inventory_item_id:number, unit_price:number}>} quotationItems
 * @param {Array<{inventory_item_id:number, quantity:number}>} referenceItems
 * @returns {{total_price:number|null, missing_items:number[], lead_time_days:number|null}}
 */
function priceQuotationAgainstSet(quotationItems = [], referenceItems = []) {
  const priceByItem = new Map(
    (quotationItems || []).map((item) => [Number(item.inventory_item_id), Number(item.unit_price) || 0])
  );
  const missing = [];
  let total = 0;
  let complete = true;

  (referenceItems || []).forEach((ref) => {
    const itemId = Number(ref.inventory_item_id);
    if (!priceByItem.has(itemId)) {
      missing.push(itemId);
      complete = false;
      return;
    }
    total += (Number(ref.quantity) || 0) * priceByItem.get(itemId);
  });

  return {
    total_price: complete ? roundMoney(total) : null,
    missing_items: missing,
  };
}

/**
 * Compare quotations for the same item set and rank them (pure).
 *
 * Ranking: price (60%), lead time (25%), payment terms (15%). A quotation
 * that misses items or has expired can never rank first.
 *
 * @param {Array<{supplier_quotation_id:number, supplier_id:number, supplier_name?:string, status:string, valid_until?:string|null, lead_time_days?:number|null, payment_terms?:string|null, items:Array<{inventory_item_id:number, unit_price:number}>}>} quotations
 * @param {Array<{inventory_item_id:number, quantity:number}>} referenceItems
 * @param {object} [options] { now }
 * @returns {{ranking:Array, best_quotation_id:number|null}}
 */
function compareQuotations(quotations = [], referenceItems = [], options = {}) {
  const now = options.now || new Date();

  const ranked = (quotations || []).map((quotation) => {
    const priced = priceQuotationAgainstSet(quotation.items || [], referenceItems);
    const valid = isQuotationValid(quotation.valid_until, now);
    const leadTime = quotation.lead_time_days === null || quotation.lead_time_days === undefined
      ? null
      : Math.max(Number(quotation.lead_time_days) || 0, 0);
    const termsScore = scorePaymentTerms(quotation.payment_terms);

    /* normalised scores (0..1, higher is better) */
    const priceScore = priced.total_price !== null && priced.total_price > 0 ? 1 / priced.total_price : 0;
    const leadScore = leadTime !== null ? 1 / (1 + leadTime) : 0.25;

    return {
      supplier_quotation_id: quotation.supplier_quotation_id ?? quotation.id,
      supplier_id: quotation.supplier_id,
      supplier_name: quotation.supplier_name || null,
      status: quotation.status,
      valid: valid,
      total_price: priced.total_price,
      missing_items: priced.missing_items,
      lead_time_days: leadTime,
      payment_terms: quotation.payment_terms || null,
      payment_terms_score: termsScore,
      _priceScore: priceScore,
      _leadScore: leadScore,
    };
  });

  const maxPrice = Math.max(...ranked.map((row) => row._priceScore), 0);
  const maxLead = Math.max(...ranked.map((row) => row._leadScore), 0);

  ranked.forEach((row) => {
    const priceComponent = maxPrice > 0 ? (row._priceScore / maxPrice) * 0.6 : 0;
    const leadComponent = maxLead > 0 ? (row._leadScore / maxLead) * 0.25 : 0;
    const termsComponent = (row.payment_terms_score / 5) * 0.15;
    let score = priceComponent + leadComponent + termsComponent;

    /* an expired quotation or one that misses items is heavily penalised */
    if (!row.valid || row.missing_items.length > 0 || row.total_price === null) {
      score = Math.min(score, 0.05);
    }
    row._score = score;
  });

  ranked.sort((a, b) => b._score - a._score || (a.total_price ?? Infinity) - (b.total_price ?? Infinity));

  const ranking = ranked.map((row, index) => ({
    rank: index + 1,
    supplier_quotation_id: row.supplier_quotation_id,
    supplier_id: row.supplier_id,
    supplier_name: row.supplier_name,
    status: row.status,
    valid: row.valid,
    total_price: row.total_price,
    missing_items: row.missing_items,
    lead_time_days: row.lead_time_days,
    payment_terms: row.payment_terms,
    payment_terms_score: row.payment_terms_score,
    score: Math.round(row._score * 10000) / 10000,
  }));

  return {
    ranking,
    best_quotation_id: ranking.length ? ranking[0].supplier_quotation_id : null,
  };
}

/* -------------------------------------------------------------------------- */
/* Database                                                                    */
/* -------------------------------------------------------------------------- */

/** Next quotation number inside a transaction. */
async function nextQuotationNumber(conn, tenantId) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS total FROM supplier_quotations WHERE tenant_id = ?`,
    [tenantId]
  );
  return `QT-${new Date().getFullYear()}-${String((Number(rows[0]?.total) || 0) + 1).padStart(5, "0")}`;
}

/**
 * Create a supplier quotation (draft).
 * @param {number} tenantId
 * @param {object} payload { supplier_id, valid_until, lead_time_days, payment_terms, notes, items:[{inventory_item_id, quantity, unit_price}] }
 */
exports.createQuotationDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();
  const supplierId = Number(payload.supplier_id);
  if (!Number.isInteger(supplierId) || supplierId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "supplier_id is required");
  }
  const lines = Array.isArray(payload.items) ? payload.items : [];
  if (!lines.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "A quotation needs at least one line");
  }

  const id = await withTransaction(async (conn) => {
    const quotationNumber = await nextQuotationNumber(conn, tenantId);
    let subTotal = 0;
    for (const line of lines) {
      subTotal += (Number(line.quantity) || 0) * (Number(line.unit_price) || 0);
    }

    const [result] = await conn.query(
      `INSERT INTO supplier_quotations
        (tenant_id, supplier_id, quotation_number, status, quotation_date, valid_until,
         lead_time_days, payment_terms, sub_total, notes)
       VALUES (?, ?, ?, 'draft', COALESCE(?, CURDATE()), ?, ?, ?, ?, ?)`,
      [
        tenantId,
        supplierId,
        quotationNumber,
        payload.quotation_date || null,
        payload.valid_until || null,
        payload.lead_time_days === undefined || payload.lead_time_days === null ? null : Number(payload.lead_time_days),
        payload.payment_terms || null,
        roundMoney(subTotal),
        payload.notes || null,
      ]
    );

    for (const line of lines) {
      const itemId = Number(line.inventory_item_id);
      const quantity = Math.round((Number(line.quantity) || 0) * 10000) / 10000;
      const unitPrice = Math.round((Number(line.unit_price) || 0) * 10000) / 10000;
      if (!Number.isInteger(itemId) || itemId <= 0 || quantity <= 0) continue;
      await conn.query(
        `INSERT INTO supplier_quotation_items
          (tenant_id, supplier_quotation_id, inventory_item_id, quantity, unit_price, line_total)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [tenantId, result.insertId, itemId, quantity, unitPrice, roundMoney(quantity * unitPrice)]
      );
    }
    return result.insertId;
  });

  return exports.getQuotationDB(tenantId, id);
};

/**
 * One quotation with its items.
 * @param {number} tenantId
 * @param {number} id
 */
exports.getQuotationDB = async (tenantId, id) => {
  const { queryOne, query } = db();
  const quotation = await queryOne(
    `SELECT q.*, s.name AS supplier_name
       FROM supplier_quotations q
       LEFT JOIN suppliers s ON s.id = q.supplier_id
      WHERE q.id = ? AND q.tenant_id = ?`,
    [id, tenantId]
  );
  if (!quotation) throw AppError.notFound("QUOTATION_NOT_FOUND", "Quotation not found");
  quotation.items = await query(
    `SELECT sqi.*, i.title AS item_title, i.unit AS item_unit
       FROM supplier_quotation_items sqi
       JOIN inventory_items i ON i.id = sqi.inventory_item_id AND i.tenant_id = sqi.tenant_id
      WHERE sqi.supplier_quotation_id = ? AND sqi.tenant_id = ?`,
    [id, tenantId]
  );
  return quotation;
};

/**
 * List quotations.
 * @param {number} tenantId
 * @param {object} [filters] { status, supplier_id }
 */
exports.listQuotationsDB = async (tenantId, filters = {}) => {
  const { query } = db();
  const where = ["q.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status && filters.status !== "all") {
    where.push("q.status = ?");
    params.push(filters.status);
  }
  if (filters.supplier_id) {
    where.push("q.supplier_id = ?");
    params.push(Number(filters.supplier_id));
  }
  return query(
    `SELECT q.*, s.name AS supplier_name,
            (SELECT COUNT(*) FROM supplier_quotation_items x WHERE x.supplier_quotation_id = q.id AND x.tenant_id = q.tenant_id) AS item_count
       FROM supplier_quotations q
       LEFT JOIN suppliers s ON s.id = q.supplier_id
      WHERE ${where.join(" AND ")}
      ORDER BY q.id DESC
      LIMIT 200`,
    params
  );
};

/**
 * Transition a quotation.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} payload { status, valid_until?, lead_time_days?, payment_terms? }
 */
exports.transitionQuotationDB = async (tenantId, id, payload = {}) => {
  const { withTransaction, query } = db();

  const nextStatus = String(payload.status || "");
  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM supplier_quotations WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [id, tenantId]
    );
    const quotation = rows[0];
    if (!quotation) throw AppError.notFound("QUOTATION_NOT_FOUND", "Quotation not found");
    assertQuotationTransition(quotation.status, nextStatus);

    const sets = ["status = ?"];
    const params = [nextStatus];
    if (payload.valid_until !== undefined) {
      sets.push("valid_until = ?");
      params.push(payload.valid_until || null);
    }
    if (payload.lead_time_days !== undefined) {
      sets.push("lead_time_days = ?");
      params.push(payload.lead_time_days === null ? null : Number(payload.lead_time_days));
    }
    if (payload.payment_terms !== undefined) {
      sets.push("payment_terms = ?");
      params.push(payload.payment_terms || null);
    }
    params.push(id, tenantId);
    await conn.query(
      `UPDATE supplier_quotations SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      params
    );
  });

  await audit().record(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "supplier_quotation",
      entity_id: id,
      summary: `Quotation #${id} -> ${nextStatus}`,
    },
    { tenant_id: tenantId }
  ).catch(() => {});

  return exports.getQuotationDB(tenantId, id);
};

/**
 * The quotation comparison for a set of quotations + the reference item set.
 *
 * @param {number} tenantId
 * @param {object} [options] { supplier_quotation_ids?: number[], reference_items?: [{inventory_item_id, quantity}] }
 */
exports.compareQuotationsDB = async (tenantId, options = {}) => {
  const { query } = db();

  const ids = (Array.isArray(options.supplier_quotation_ids) ? options.supplier_quotation_ids : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);

  const where = ["q.tenant_id = ?"];
  const params = [tenantId];
  if (ids.length) {
    where.push(`q.id IN (${ids.map(() => "?").join(", ")})`);
    params.push(...ids);
  } else {
    /* comparable quotations only */
    where.push("q.status IN ('submitted','received')");
  }

  const quotations = await query(
    `SELECT q.id, q.supplier_id, q.status, q.valid_until, q.lead_time_days, q.payment_terms,
            s.name AS supplier_name
       FROM supplier_quotations q
       LEFT JOIN suppliers s ON s.id = q.supplier_id
      WHERE ${where.join(" AND ")}`,
    params
  );

  let referenceItems = Array.isArray(options.reference_items) ? options.reference_items : null;
  if (!referenceItems || !referenceItems.length) {
    /* the reference set is the union of every quoted item at its first
       quoted quantity */
    const itemRows = await query(
      `SELECT sqi.inventory_item_id, MAX(sqi.quantity) AS quantity
         FROM supplier_quotation_items sqi
        WHERE sqi.tenant_id = ?
          AND sqi.supplier_quotation_id IN (${quotations.map(() => "?").join(", ") || "0"})
        GROUP BY sqi.inventory_item_id`,
      [tenantId, ...quotations.map((quotation) => quotation.id)]
    );
    referenceItems = itemRows.map((row) => ({
      inventory_item_id: Number(row.inventory_item_id),
      quantity: Number(row.quantity) || 0,
    }));
  }

  const itemLines = await query(
    `SELECT supplier_quotation_id, inventory_item_id, unit_price
       FROM supplier_quotation_items
      WHERE tenant_id = ?`,
    [tenantId]
  );

  const byQuotation = new Map();
  itemLines.forEach((line) => {
    const key = Number(line.supplier_quotation_id);
    if (!byQuotation.has(key)) byQuotation.set(key, []);
    byQuotation.get(key).push({
      inventory_item_id: Number(line.inventory_item_id),
      unit_price: Number(line.unit_price) || 0,
    });
  });

  const inputs = quotations.map((quotation) => ({
    supplier_quotation_id: quotation.id,
    supplier_id: quotation.supplier_id,
    supplier_name: quotation.supplier_name,
    status: quotation.status,
    valid_until: quotation.valid_until,
    lead_time_days: quotation.lead_time_days,
    payment_terms: quotation.payment_terms,
    items: byQuotation.get(Number(quotation.id)) || [],
  }));

  return compareQuotations(inputs, referenceItems);
};

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers)                                                      */
/* -------------------------------------------------------------------------- */

exports.QUOTATION_STATUSES = QUOTATION_STATUSES;
exports.QUOTATION_TRANSITIONS = QUOTATION_TRANSITIONS;
exports.canTransitionQuotation = canTransitionQuotation;
exports.assertQuotationTransition = assertQuotationTransition;
exports.isQuotationValid = isQuotationValid;
exports.scorePaymentTerms = scorePaymentTerms;
exports.priceQuotationAgainstSet = priceQuotationAgainstSet;
exports.compareQuotations = compareQuotations;

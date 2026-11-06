/**
 * Serial-number tracking.
 *
 * One row of `serial_numbers` is one physical unit of an inventory item.
 *
 * Lifecycle:
 *
 *   available -> reserved  (an order reserves specific serials)
 *   reserved  -> sold      (the sale is finalised — the serial is consumed)
 *   sold      -> returned  (a refund puts the unit back in stock)
 *   available -> defective | scrapped | lost  (written off with a reason)
 *   returned / reserved -> available (released)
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
/* Lifecycle (pure)                                                            */
/* -------------------------------------------------------------------------- */

const SERIAL_STATUSES = [
  "available",
  "reserved",
  "sold",
  "returned",
  "defective",
  "scrapped",
  "lost",
];

/** Allowed transitions keyed by the current status. */
const SERIAL_TRANSITIONS = {
  available: ["reserved", "defective", "scrapped", "lost"],
  reserved: ["sold", "available"],
  sold: ["returned", "lost"],
  returned: ["available", "defective", "scrapped", "lost"],
  defective: ["scrapped", "available"],
  scrapped: [],
  lost: [],
};

/**
 * May a serial move from `from` to `to`?
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransitionSerialStatus(from, to) {
  const allowed = SERIAL_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

/**
 * Validate a serial transition.
 * @param {string} from
 * @param {string} to
 */
function assertSerialTransition(from, to) {
  if (!SERIAL_STATUSES.includes(to)) {
    throw AppError.badRequest("INVALID_SERIAL_STATUS", `Unknown serial status "${to}"`);
  }
  if (!canTransitionSerialStatus(from, to)) {
    throw AppError.conflict(
      "INVALID_SERIAL_TRANSITION",
      `A serial cannot move from "${from}" to "${to}"`
    );
  }
}

/**
 * The serial statuses that may be reserved from stock (pure).
 * @param {string} status
 * @returns {boolean}
 */
function isReservableStatus(status) {
  return status === "available" || status === "returned";
}

/**
 * Deduplicate + normalise a list of serials (pure).
 * @param {Array<string>} serials
 * @returns {string[]} unique, trimmed, non-empty serials
 */
function normalizeSerialList(serials = []) {
  const seen = new Set();
  const result = [];
  (Array.isArray(serials) ? serials : []).forEach((serial) => {
    const value = String(serial || "").trim();
    if (!value) return;
    const key = value.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(value);
  });
  return result;
}

/**
 * Assert that every requested serial can be reserved (pure).
 *
 * A serial that is already `reserved` or `sold` (or anything but
 * available/returned) makes the whole reservation fail — the caller learns
 * which serials are the problem.
 *
 * @param {Array<{serial:string, status:string}>} rows
 * @param {Array<string>} requested
 */
function assertSerialsReservable(rows, requested) {
  const bySerial = new Map(
    (rows || []).map((row) => [String(row.serial).toUpperCase(), row])
  );
  const problems = [];
  requested.forEach((serial) => {
    const row = bySerial.get(String(serial).toUpperCase());
    if (!row) {
      problems.push({ serial, reason: "not_found" });
    } else if (!isReservableStatus(row.status)) {
      problems.push({ serial, reason: `status_${row.status}` });
    }
  });
  if (problems.length) {
    throw AppError.conflict(
      "SERIALS_NOT_AVAILABLE",
      "Some serials cannot be reserved",
      { serials: problems }
    );
  }
}

/**
 * Assert that every requested serial is currently RESERVED for this order —
 * consuming a serial that was never reserved (i.e. consuming more serials
 * than were reserved) is rejected (pure).
 *
 * @param {Array<{serial:string, status:string, order_id:number|null}>} rows
 * @param {Array<string>} requested
 * @param {number|null} orderId
 */
function assertSerialsConsumable(rows, requested, orderId = null) {
  const bySerial = new Map(
    (rows || []).map((row) => [String(row.serial).toUpperCase(), row])
  );
  const problems = [];
  requested.forEach((serial) => {
    const row = bySerial.get(String(serial).toUpperCase());
    if (!row) {
      problems.push({ serial, reason: "not_found" });
    } else if (row.status !== "reserved") {
      problems.push({ serial, reason: `status_${row.status}` });
    } else if (orderId != null && row.order_id != null && Number(row.order_id) !== Number(orderId)) {
      problems.push({ serial, reason: "reserved_by_other_order" });
    }
  });
  if (problems.length) {
    throw AppError.conflict(
      "SERIALS_NOT_RESERVED",
      "Serials can only be consumed when they are reserved by this order",
      { serials: problems }
    );
  }
}

/**
 * Split a requested serial list into those already reserved and those that
 * still need to be taken from stock (pure, used by the partial-consume path).
 *
 * @param {Array<{serial:string, status:string}>} rows
 * @param {Array<string>} requested
 * @returns {{consumable:string[], missing:string[]}}
 */
function partitionConsumableSerials(rows, requested) {
  const bySerial = new Map(
    (rows || []).map((row) => [String(row.serial).toUpperCase(), row])
  );
  const consumable = [];
  const missing = [];
  (requested || []).forEach((serial) => {
    const row = bySerial.get(String(serial).toUpperCase());
    if (row && row.status === "reserved") consumable.push(row.serial);
    else missing.push(serial);
  });
  return { consumable, missing };
}

/**
 * Generate the next serial codes for a received quantity (pure).
 * Format: `{PREFIX}-{YYMMDD}-{seq}`.
 *
 * @param {string} prefix usually the item id
 * @param {number} count how many serials are needed
 * @param {Date} [now]
 * @param {number} [startAt] the first sequence number (default 1)
 * @returns {string[]}
 */
function generateSerialCodes(prefix, count, now = new Date(), startAt = 1) {
  const stamp = [
    String(now.getFullYear()).slice(2),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");
  const result = [];
  for (let i = 0; i < count; i += 1) {
    result.push(`${prefix}-${stamp}-${String(Number(startAt) + i).padStart(5, "0")}`);
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Database                                                                    */
/* -------------------------------------------------------------------------- */

/** Write one `serial_movements` audit row inside the caller's transaction. */
async function recordMovement(conn, tenantId, serialId, fromStatus, toStatus, options = {}) {
  await conn.query(
    `INSERT INTO serial_movements
      (tenant_id, serial_number_id, from_status, to_status, reference_type, reference_id, reason, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      serialId,
      fromStatus,
      toStatus,
      options.referenceType || null,
      options.referenceId === undefined || options.referenceId === null ? null : String(options.referenceId),
      options.reason || null,
      options.createdBy || null,
    ]
  );
}

/**
 * Look up serial rows of one item (locked inside the caller's transaction).
 */
async function lockSerials(conn, tenantId, itemId, serials) {
  if (!serials.length) return [];
  const [rows] = await conn.query(
    `SELECT id, serial, status, order_id, sale_id, warranty_until
       FROM serial_numbers
      WHERE tenant_id = ? AND inventory_item_id = ? AND serial IN (${serials
        .map(() => "?")
        .join(", ")})
      FOR UPDATE`,
    [tenantId, itemId, ...serials]
  );
  return rows;
}

/**
 * Record (generate) serials at GRN time.
 *
 * @param {number} tenantId
 * @param {object} payload { inventory_item_id, serials?, quantity?, purchase_receipt_id, location_id, warranty_until, created_by }
 */
exports.recordSerialsAtReceiptDB = async (tenantId, payload = {}) => {
  const { withTransaction, query } = db();

  const itemId = Number(payload.inventory_item_id);
  if (!Number.isInteger(itemId) || itemId <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id is required");
  }
  const explicit = normalizeSerialList(payload.serials || []);
  const count = explicit.length || Math.floor(Number(payload.quantity) || 0);
  if (count <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "Provide serials or a positive quantity");
  }
  const codes = explicit.length ? explicit : generateSerialCodes(`SN${itemId}`, count);

  return withTransaction(async (conn) => {
    const created = [];
    for (const serial of codes) {
      /* eslint-disable-next-line no-await-in-loop */
      const [result] = await conn.query(
        `INSERT INTO serial_numbers
          (tenant_id, inventory_item_id, serial, status, purchase_receipt_id, location_id, warranty_until, created_by)
         VALUES (?, ?, ?, 'available', ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
        [
          tenantId,
          itemId,
          serial,
          payload.purchase_receipt_id || null,
          payload.location_id || null,
          payload.warranty_until || null,
          payload.created_by || null,
        ]
      );
      created.push({ id: result.insertId, serial });
      /* eslint-disable-next-line no-await-in-loop */
      await recordMovement(conn, tenantId, result.insertId, null, "available", {
        referenceType: "purchase_receipt",
        referenceId: payload.purchase_receipt_id,
        reason: "Received on GRN",
        createdBy: payload.created_by || null,
      });
    }

    try {
      events().emit("serial.recorded", {
        tenant_id: tenantId,
        inventory_item_id: itemId,
        count: created.length,
        purchase_receipt_id: payload.purchase_receipt_id || null,
      });
    } catch (e) {
      /* events must never break the receipt */
    }

    return { created, count: created.length };
  });
};

/**
 * Reserve specific serials for an order.
 *
 * @param {number} tenantId
 * @param {object} payload { inventory_item_id, serials, order_id, created_by }
 */
exports.reserveSerialsDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();

  const itemId = Number(payload.inventory_item_id);
  const serials = normalizeSerialList(payload.serials || []);
  if (!Number.isInteger(itemId) || itemId <= 0 || !serials.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id and serials are required");
  }

  return withTransaction(async (conn) => {
    const rows = await lockSerials(conn, tenantId, itemId, serials);
    assertSerialsReservable(rows, serials);

    for (const row of rows) {
      /* eslint-disable-next-line no-await-in-loop */
      await conn.query(
        `UPDATE serial_numbers SET status = 'reserved', order_id = ? WHERE id = ? AND tenant_id = ?`,
        [payload.order_id || null, row.id, tenantId]
      );
      /* eslint-disable-next-line no-await-in-loop */
      await recordMovement(conn, tenantId, row.id, row.status, "reserved", {
        referenceType: "order",
        referenceId: payload.order_id,
        createdBy: payload.created_by || null,
      });
    }

    try {
      events().emit("serial.reserved", {
        tenant_id: tenantId,
        inventory_item_id: itemId,
        serials: rows.map((row) => row.serial),
        order_id: payload.order_id || null,
      });
    } catch (e) {
      /* ignore */
    }

    return { reserved: rows.map((row) => row.serial), count: rows.length };
  });
};

/**
 * Consume reserved serials on a sale.
 *
 * Every requested serial MUST already be `reserved` (for this order when the
 * order is known) — consuming more serials than were reserved is rejected.
 *
 * @param {number} tenantId
 * @param {object} payload { inventory_item_id, serials, sale_id, order_id, created_by }
 */
exports.consumeSerialsDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();

  const itemId = Number(payload.inventory_item_id);
  const serials = normalizeSerialList(payload.serials || []);
  if (!Number.isInteger(itemId) || itemId <= 0 || !serials.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id and serials are required");
  }

  return withTransaction(async (conn) => {
    const rows = await lockSerials(conn, tenantId, itemId, serials);
    assertSerialsConsumable(rows, serials, payload.order_id || null);

    for (const row of rows) {
      /* eslint-disable-next-line no-await-in-loop */
      await conn.query(
        `UPDATE serial_numbers SET status = 'sold', sale_id = ? WHERE id = ? AND tenant_id = ?`,
        [payload.sale_id || null, row.id, tenantId]
      );
      /* eslint-disable-next-line no-await-in-loop */
      await recordMovement(conn, tenantId, row.id, "reserved", "sold", {
        referenceType: "sale",
        referenceId: payload.sale_id,
        createdBy: payload.created_by || null,
      });
    }

    try {
      events().emit("serial.consumed", {
        tenant_id: tenantId,
        inventory_item_id: itemId,
        serials: rows.map((row) => row.serial),
        sale_id: payload.sale_id || null,
      });
    } catch (e) {
      /* ignore */
    }

    return { consumed: rows.map((row) => row.serial), count: rows.length };
  });
};

/**
 * Release reserved serials (order cancelled) or return sold serials to stock
 * (refund).
 *
 * @param {number} tenantId
 * @param {object} payload { inventory_item_id, serials, target: 'available'|'returned', order_id, sale_id, created_by }
 */
exports.releaseSerialsDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();

  const itemId = Number(payload.inventory_item_id);
  const serials = normalizeSerialList(payload.serials || []);
  if (!Number.isInteger(itemId) || itemId <= 0 || !serials.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id and serials are required");
  }
  const toStatus = payload.target === "returned" ? "returned" : "available";

  return withTransaction(async (conn) => {
    const rows = await lockSerials(conn, tenantId, itemId, serials);

    for (const row of rows) {
      /* eslint-disable-next-line no-await-in-loop */
      assertSerialTransition(row.status, toStatus);
      /* eslint-disable-next-line no-await-in-loop */
      await conn.query(
        `UPDATE serial_numbers
            SET status = ?,
                order_id = NULL,
                sale_id = CASE WHEN ? = 'available' THEN NULL ELSE sale_id END
          WHERE id = ? AND tenant_id = ?`,
        [toStatus, toStatus, row.id, tenantId]
      );
      /* eslint-disable-next-line no-await-in-loop */
      await recordMovement(conn, tenantId, row.id, row.status, toStatus, {
        referenceType: payload.referenceType || (toStatus === "returned" ? "refund" : "order_release"),
        referenceId: toStatus === "returned" ? payload.sale_id : payload.order_id,
        createdBy: payload.created_by || null,
        reason: payload.reason || null,
      });
    }

    return { released: rows.map((row) => row.serial), status: toStatus, count: rows.length };
  });
};

/**
 * Mark a serial defective / scrapped / lost (or scrap a defective one) with a
 * reason.
 *
 * @param {number} tenantId
 * @param {object} payload { inventory_item_id, serial, status, reason, created_by }
 */
exports.markSerialStatusDB = async (tenantId, payload = {}) => {
  const { withTransaction } = db();

  const itemId = Number(payload.inventory_item_id);
  const serial = String(payload.serial || "").trim();
  const status = String(payload.status || "");
  if (!Number.isInteger(itemId) || itemId <= 0 || !serial) {
    throw AppError.badRequest("VALIDATION_ERROR", "inventory_item_id and serial are required");
  }
  if (!["defective", "scrapped", "lost", "available"].includes(status)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unsupported serial status "${status}"`);
  }

  return withTransaction(async (conn) => {
    const rows = await lockSerials(conn, tenantId, itemId, [serial]);
    if (!rows.length) {
      throw AppError.notFound("SERIAL_NOT_FOUND", "Serial not found");
    }
    const row = rows[0];
    assertSerialTransition(row.status, status);

    await conn.query(
      `UPDATE serial_numbers SET status = ? WHERE id = ? AND tenant_id = ?`,
      [status, row.id, tenantId]
    );
    await recordMovement(conn, tenantId, row.id, row.status, status, {
      referenceType: "manual",
      reason: payload.reason || null,
      createdBy: payload.created_by || null,
    });

    return { serial: row.serial, status, previous_status: row.status };
  });
};

/**
 * Serial lookup: by item, status and/or warranty expiring within N days.
 *
 * @param {number} tenantId
 * @param {object} [filters] { inventory_item_id, status, warrantyExpiringInDays, serial, page, perPage }
 */
exports.listSerialsDB = async (tenantId, filters = {}) => {
  const { query } = db();

  const where = ["s.tenant_id = ?"];
  const params = [tenantId];

  if (filters.inventory_item_id) {
    where.push("s.inventory_item_id = ?");
    params.push(Number(filters.inventory_item_id));
  }
  if (filters.status && filters.status !== "all") {
    where.push("s.status = ?");
    params.push(filters.status);
  }
  if (filters.serial) {
    where.push("s.serial LIKE ?");
    params.push(`%${filters.serial}%`);
  }
  if (filters.warranty_expiring_in_days) {
    where.push(
      "s.warranty_until IS NOT NULL AND s.warranty_until <= DATE_ADD(CURDATE(), INTERVAL ? DAY)"
    );
    params.push(Number(filters.warranty_expiring_in_days));
  }

  const page = Math.max(Number(filters.page) || 1, 1);
  const perPage = Math.min(Math.max(Number(filters.perPage) || 50, 1), 200);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT s.id, s.inventory_item_id, s.serial, s.status, s.purchase_receipt_id,
            s.sale_id, s.order_id, s.location_id, s.warranty_until, s.created_at,
            i.title AS item_title,
            l.name AS location_name
       FROM serial_numbers s
       JOIN inventory_items i ON i.id = s.inventory_item_id AND i.tenant_id = s.tenant_id
       LEFT JOIN locations l ON l.id = s.location_id AND l.tenant_id = s.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY s.id DESC
      LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );

  const [totals] = await query(
    `SELECT COUNT(*) AS total FROM serial_numbers s WHERE ${where.join(" AND ")}`,
    params
  );

  return { data: rows, pagination: { page, perPage, total: Number(totals?.total) || 0 } };
};

/**
 * Serial history report: every status change of one serial.
 *
 * @param {number} tenantId
 * @param {object} [options] { inventory_item_id, serial, serial_id }
 */
exports.getSerialHistoryDB = async (tenantId, options = {}) => {
  const { query, queryOne } = db();

  const serialId = Number(options.serial_id) || null;
  let serialRow = null;

  if (serialId) {
    serialRow = await queryOne(
      `SELECT * FROM serial_numbers WHERE id = ? AND tenant_id = ?`,
      [serialId, tenantId]
    );
  } else if (options.inventory_item_id && options.serial) {
    serialRow = await queryOne(
      `SELECT * FROM serial_numbers WHERE tenant_id = ? AND inventory_item_id = ? AND serial = ?`,
      [tenantId, Number(options.inventory_item_id), String(options.serial).trim()]
    );
  }

  if (!serialRow) {
    throw AppError.notFound("SERIAL_NOT_FOUND", "Serial not found");
  }

  const movements = await query(
    `SELECT m.id, m.from_status, m.to_status, m.reference_type, m.reference_id,
            m.reason, m.created_by, m.created_at
       FROM serial_movements m
      WHERE m.tenant_id = ? AND m.serial_number_id = ?
      ORDER BY m.created_at ASC, m.id ASC`,
    [tenantId, serialRow.id]
  );

  return { serial: serialRow, movements };
};

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers)                                                      */
/* -------------------------------------------------------------------------- */

exports.SERIAL_STATUSES = SERIAL_STATUSES;
exports.SERIAL_TRANSITIONS = SERIAL_TRANSITIONS;
exports.canTransitionSerialStatus = canTransitionSerialStatus;
exports.assertSerialTransition = assertSerialTransition;
exports.isReservableStatus = isReservableStatus;
exports.normalizeSerialList = normalizeSerialList;
exports.assertSerialsReservable = assertSerialsReservable;
exports.assertSerialsConsumable = assertSerialsConsumable;
exports.partitionConsumableSerials = partitionConsumableSerials;
exports.generateSerialCodes = generateSerialCodes;

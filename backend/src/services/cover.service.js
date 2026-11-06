/**
 * Covers — pub/bar entry charge (feature 1.20).
 *
 * A cover is a prepaid entry amount sold at the door (cash/UPI/card). The
 * guest spends it against their bill; the redeemed part is linked to the
 * payment of the invoice. A cover lapses at the end of its business day; a
 * cancelled bill refunds the redeemed part back onto the cover.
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

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/** Ambiguity-free alphabet: no 0/O, 1/I/L, no vowels to avoid rude words. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/**
 * An ambiguity-free cover code: `CV-XXXXXX` (6 chars from the safe alphabet).
 * @param {number} [length]
 * @returns {string}
 */
function generateCoverCode(length = 6) {
  const crypto = require("crypto");
  let out = "";
  while (out.length < length) {
    const byte = crypto.randomBytes(1)[0];
    out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return `CV-${out}`;
}

/** A code is unambiguous: only safe-alphabet characters after the prefix. */
function isValidCoverCode(code) {
  const match = /^CV-[2-9A-HJ-NP-Z]{4,12}$/.exec(String(code || "").toUpperCase());
  return Boolean(match);
}

/**
 * How much of a cover can be redeemed against the due amount?
 *
 * @param {object} input { remainingMinor, dueMinor }
 * @returns {{ applied_minor: number, remaining_minor: number, status: string }}
 */
function computeRedemption(input = {}) {
  const remaining = Math.max(0, Math.round(Number(input.remainingMinor) || 0));
  const due = Math.max(0, Math.round(Number(input.dueMinor) || 0));
  const applied = Math.min(remaining, due);
  const left = remaining - applied;
  return {
    applied_minor: applied,
    remaining_minor: left,
    status: left === 0 ? (applied > 0 ? "redeemed" : "redeemed") : "partially_redeemed",
  };
}

/** Pure: which active covers lapse at the end of the given business date? */
function lapsableCovers(covers, businessDate) {
  return (Array.isArray(covers) ? covers : []).filter(
    (c) =>
      ["active", "partially_redeemed"].includes(String(c.status)) &&
      String(c.business_date).slice(0, 10) < String(businessDate).slice(0, 10)
  );
}

/* ========================================================================== */
/* DB — sell / list / redeem / refund / lapse / takings                        */
/* ========================================================================== */

/**
 * Sell a cover at the door. The payment itself is taken outside (cash/UPI/
 * card at the door) and recorded on the cover as method_type.
 */
exports.sellCoverDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const {
    outlet_id = null,
    amount_minor = 0,
    guests = 1,
    guest_name = null,
    guest_phone = null,
    method_type = "cash",
    business_date = null,
  } = payload;

  const amount = Math.round(Number(amount_minor) || 0);
  if (amount <= 0) throw AppError.badRequest("VALIDATION_ERROR", "The cover amount must be positive");

  return withTransaction(async (conn) => {
    let businessDate = business_date;
    if (!businessDate) {
      const businessDay = require("./business_day.service");
      businessDate = (await businessDay.getBusinessDate(tenantId, outlet_id, new Date())).business_date;
    }

    /* a fresh, unique, ambiguity-free code (retry on the astronomically
       unlikely collision) */
    let code = generateCoverCode();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const clash = await conn.query(`SELECT id FROM covers WHERE tenant_id = ? AND code = ?`, [tenantId, code]);
      if (!clash[0].length) break;
      code = generateCoverCode();
    }

    const [ins] = await conn.query(
      `INSERT INTO covers
         (tenant_id, outlet_id, code, amount, remaining, guests, guest_name, guest_phone,
          business_date, sold_by, method_type, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      [
        tenantId, outlet_id, code, money.toMajor(amount), money.toMajor(amount),
        Math.max(1, Math.round(Number(guests) || 1)), guest_name, guest_phone,
        businessDate, username, method_type,
      ]
    );
    const [rows] = await conn.query(`SELECT * FROM covers WHERE id = ? AND tenant_id = ?`, [ins.insertId, tenantId]);
    return rows[0];
  });
};

exports.listCoversDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.business_date) {
    where.push("business_date = ?");
    params.push(filters.business_date);
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  if (filters.outlet_id !== undefined && filters.outlet_id !== null && filters.outlet_id !== "") {
    where.push("outlet_id = ?");
    params.push(Number(filters.outlet_id));
  }
  return query(
    `SELECT * FROM covers WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 500`,
    params
  );
};

exports.getCoverByCodeDB = async (tenantId, code) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT * FROM covers WHERE tenant_id = ? AND code = ? LIMIT 1`,
    [tenantId, String(code || "").toUpperCase()]
  );
  if (!row) throw AppError.notFound("COVER_NOT_FOUND", "Cover not found");
  const redemptions = await pool().query(
    `SELECT * FROM cover_redemptions WHERE cover_id = ? AND tenant_id = ? ORDER BY id ASC`,
    [row.id, tenantId]
  );
  return { ...row, redemptions: redemptions[0] || [] };
};

/**
 * Redeem a cover against a bill: the applied amount becomes (part of) the
 * payment of the invoice. The applied part is recorded through the payment
 * service so the invoice is settled exactly like any other tender.
 */
exports.redeemCoverDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const { code = null, invoice_id = null, order_id = null, amount_minor = null, due_minor = 0 } = payload;
  if (!code) throw AppError.badRequest("VALIDATION_ERROR", "The cover code is required");

  const result = await withTransaction(async (conn) => {
    const [coverRows] = await conn.query(
      `SELECT * FROM covers WHERE tenant_id = ? AND code = ? FOR UPDATE`,
      [tenantId, String(code).toUpperCase()]
    );
    const cover = coverRows[0];
    if (!cover) throw AppError.notFound("COVER_NOT_FOUND", "Cover not found");
    if (!["active", "partially_redeemed"].includes(cover.status)) {
      throw AppError.conflict("COVER_NOT_REDEEMABLE", "This cover can no longer be redeemed");
    }

    const remainingMinor = Math.round(Number(cover.remaining || 0) * 100);
    const requestedMinor =
      amount_minor !== null && amount_minor !== undefined
        ? Math.round(Number(amount_minor) || 0)
        : Math.round(Number(due_minor) || 0);
    const redemption = computeRedemption({ remainingMinor, dueMinor: requestedMinor });
    if (redemption.applied_minor <= 0) {
      throw AppError.unprocessable("NOTHING_TO_REDEEM", "The due amount is zero");
    }

    /* the payment row (linked to the invoice) */
    let paymentId = null;
    if (invoice_id) {
      const paymentService = require("./payment.service");
      const payment = await paymentService.createPaymentDB(tenantId, {
        conn,
        invoice_id,
        order_id,
        payment_method_id: null,
        amount_minor: redemption.applied_minor,
        status: "captured",
        username,
        idempotency_key: `cover_redeem:${cover.id}:${invoice_id}`,
      });
      paymentId = payment.payment?.id ?? null;
    }

    const nextRemainingMinor = remainingMinor - redemption.applied_minor;
    const nextStatus = nextRemainingMinor === 0 ? "redeemed" : "partially_redeemed";

    await conn.query(
      `INSERT INTO cover_redemptions
         (tenant_id, cover_id, invoice_id, order_id, payment_id, amount, redeemed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, cover.id, invoice_id, order_id, paymentId, redemption.applied_minor / 100, username]
    );
    await conn.query(
      `UPDATE covers SET remaining = ?, status = ? WHERE id = ? AND tenant_id = ?`,
      [nextRemainingMinor / 100, nextStatus, cover.id, tenantId]
    );

    return {
      cover: { ...cover, remaining: nextRemainingMinor / 100, status: nextStatus },
      applied_minor: redemption.applied_minor,
      remaining_minor: nextRemainingMinor,
      payment_id: paymentId,
    };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "cover",
        entity_id: result.cover.id,
        summary: `Cover ${result.cover.code} redeemed ${(result.applied_minor / 100).toFixed(2)}`,
        after: { applied_minor: result.applied_minor, remaining_minor: result.remaining_minor },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("cover.redeemed", {
    tenant_id: tenantId,
    cover_id: result.cover.id,
    invoice_id,
    applied_minor: result.applied_minor,
  });

  return result;
};

/**
 * A cancelled bill refunds the redeemed part: the redemption is reversed and
 * the amount returns to the cover balance.
 */
exports.refundRedemptionDB = async (tenantId, invoiceId, username = null) => {
  const { withTransaction } = pool();
  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT r.*, c.id AS cover_id_ref FROM cover_redemptions r
         JOIN covers c ON c.id = r.cover_id AND c.tenant_id = r.tenant_id
        WHERE r.tenant_id = ? AND r.invoice_id = ? AND r.refunded = 0 FOR UPDATE`,
      [tenantId, invoiceId]
    );
    const redemptions = rows[0] || [];
    let restored = 0;
    for (const redemption of redemptions) {
      await conn.query(
        `UPDATE cover_redemptions SET refunded = 1, refunded_at = NOW() WHERE id = ? AND tenant_id = ?`,
        [redemption.id, tenantId]
      );
      await conn.query(
        `UPDATE covers
            SET remaining = remaining + ?,
                status = IF(status = 'lapsed', status, 'partially_redeemed')
          WHERE id = ? AND tenant_id = ?`,
        [redemption.amount, redemption.cover_id, tenantId]
      );
      restored += Number(redemption.amount || 0);
    }
    return { refunded_redemptions: redemptions.length, restored_minor: Math.round(restored * 100) };
  });
};

/**
 * Lapse every cover of past business days (end-of-day job). Idempotent: only
 * active / partially-redeemed covers of EARLIER days are touched.
 */
exports.lapseCoversDB = async (tenantId = null, options = {}) => {
  const { dryRun = false } = options;
  const { query, withTransaction } = pool();
  const today = new Date().toISOString().slice(0, 10);

  const rows = tenantId
    ? await query(
        `SELECT id, code, remaining, business_date FROM covers
          WHERE tenant_id = ? AND status IN ('active','partially_redeemed') AND business_date < ?`,
        [tenantId, today]
      )
    : await query(
        `SELECT id, code, remaining, business_date FROM covers
          WHERE status IN ('active','partially_redeemed') AND business_date < ?`,
        [today]
      );

  const targets = lapsableCovers(rows, today);
  if (dryRun || !targets.length) {
    return { lapsed: 0, dry_run: !!dryRun, candidates: targets.length, forfeited_minor: 0 };
  }

  let forfeitedMinor = 0;
  await withTransaction(async (conn) => {
    for (const cover of targets) {
      const [upd] = await conn.query(
        `UPDATE covers SET status = 'lapsed', lapsed_at = NOW(), remaining = 0
          WHERE id = ? AND status IN ('active','partially_redeemed') AND business_date < ?`,
        [cover.id, today]
      );
      if (upd && upd.affectedRows > 0) {
        forfeitedMinor += Math.round(Number(cover.remaining || 0) * 100);
      }
    }
  });

  events().emit("cover.lapsed_batch", {
    tenant_id: tenantId,
    lapsed: targets.length,
    forfeited_minor: forfeitedMinor,
  });

  return { lapsed: targets.length, forfeited_minor: forfeitedMinor };
};

/**
 * The nightly takings summary: sold vs redeemed vs lapsed per business date.
 */
exports.takingsSummaryDB = async (tenantId, filters = {}) => {
  const { queryOne } = pool();
  const { business_date = null, from = null, to = null } = filters;
  const where = ["c.tenant_id = ?"];
  const params = [tenantId];
  if (business_date) {
    where.push("c.business_date = ?");
    params.push(business_date);
  } else {
    if (from) {
      where.push("c.business_date >= ?");
      params.push(from);
    }
    if (to) {
      where.push("c.business_date <= ?");
      params.push(to);
    }
  }
  const clause = where.join(" AND ");

  const sold = await queryOne(
    `SELECT COUNT(*) AS covers_sold, COALESCE(SUM(c.amount), 0) AS sold_amount,
            COALESCE(SUM(c.guests), 0) AS guests
       FROM covers c
      WHERE ${clause} AND c.status <> 'cancelled'`,
    params
  );
  const redeemed = await queryOne(
    `SELECT COUNT(*) AS redemptions, COALESCE(SUM(r.amount), 0) AS redeemed_amount
       FROM cover_redemptions r
       JOIN covers c ON c.id = r.cover_id AND c.tenant_id = r.tenant_id
      WHERE ${clause}
        AND r.refunded = 0`,
    params
  );
  const lapsed = await queryOne(
    `SELECT COUNT(*) AS lapsed_count, COALESCE(SUM(c.amount - c.remaining), 0) AS forfeited
       FROM covers c
      WHERE ${clause} AND c.status = 'lapsed'`,
    params
  );
  return {
    covers_sold: Number(sold?.covers_sold || 0),
    guests: Number(sold?.guests || 0),
    sold_amount: Number(sold?.sold_amount || 0),
    redeemed_amount: Number(redeemed?.redeemed_amount || 0),
    outstanding_amount: Math.round((Number(sold?.sold_amount || 0) - Number(redeemed?.redeemed_amount || 0)) * 100) / 100,
    lapsed_count: Number(lapsed?.lapsed_count || 0),
    forfeited_amount: Number(lapsed?.forfeited || 0),
  };
};

exports.generateCoverCode = generateCoverCode;
exports.isValidCoverCode = isValidCoverCode;
exports.computeRedemption = computeRedemption;
exports.lapsableCovers = lapsableCovers;
exports.CODE_ALPHABET = CODE_ALPHABET;

/* ========================================================================== */
/* Event subscribers + scheduler jobs                                         */
/* ========================================================================== */

/**
 * A cancelled bill refunds the redeemed part of a cover. Subscribed (not
 * imported) so the void path stays untouched.
 */
function registerEventSubscribers() {
  try {
    const eventsSvc = require("./events.service");
    eventsSvc.on("order.voided", async (payload = {}) => {
      if (!payload?.tenant_id || !payload?.order_id) return;
      try {
        const { queryOne } = pool();
        const order = await queryOne(
          `SELECT invoice_id FROM orders WHERE id = ? AND tenant_id = ?`,
          [payload.order_id, payload.tenant_id]
        );
        if (order?.invoice_id) {
          await exports.refundRedemptionDB(payload.tenant_id, order.invoice_id, "system");
        }
      } catch (error) {
        /* the void must not break because of a cover refund */
      }
    }, { name: "cover-order-voided-refund", priority: 150 });
  } catch (error) {
    /* event bus unavailable in some test contexts */
  }
}

const COVER_LAPSE_JOB = "cover-lapse";

function registerJobs() {
  try {
    const scheduler = require("../jobs/scheduler");
    if (!scheduler.describe().some((j) => j.name === COVER_LAPSE_JOB)) {
      scheduler.register(COVER_LAPSE_JOB, {
        everyMs: 30 * 60 * 1000,
        handler: async () => exports.lapseCoversDB(null, {}),
      });
    }
  } catch (error) {
    /* scheduler unavailable in some test contexts */
  }
}

registerEventSubscribers();
registerJobs();

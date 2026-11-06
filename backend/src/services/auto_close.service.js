/**
 * Auto check-close (feature 3.7).
 *
 * At cycle end every still-open check is closed with a configured payment
 * method (cash by default), optionally printed. Every auto-closed check
 * records WHO/WHAT closed it (`AUTO_CLOSE`) and is audited.
 *
 * Idempotency: the run is keyed by (tenant_id, closing_cycle_id, dry_run) — a
 * repeated run re-uses the stored run record — and the UPDATE only touches
 * checks that are still open, so a double run can neither double-close nor
 * double-charge.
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

const AUTO_CLOSE_ACTOR = "AUTO_CLOSE";

/**
 * Select the checks that the auto-close may touch. Open checks only — this is
 * what makes a second run a no-op.
 *
 * @param {Array} orders
 * @returns {{ checks: Array, totalMinor: number }}
 */
function buildAutoClosePlan(orders, options = {}) {
  const { methodType = "cash" } = options;
  const checks = (Array.isArray(orders) ? orders : [])
    .filter((o) => !["completed", "cancelled"].includes(String(o.status)))
    .filter((o) => !o.auto_closed_at)
    .filter((o) => Number(o.total_minor || 0) > 0 || Number(o.total || 0) > 0)
    .map((o) => ({
      id: Number(o.id),
      status: String(o.status),
      total_minor: Math.round(Number(o.total_minor ?? money.toMinor(o.total ?? 0))),
      auto_closed_by: AUTO_CLOSE_ACTOR,
      method_type: methodType,
    }));
  return {
    checks,
    total_minor: checks.reduce((acc, c) => acc + c.total_minor, 0),
    method_type: methodType,
  };
}

/**
 * The SQL guard of the close UPDATE: only still-open, never-auto-closed
 * checks are touched. Exposed pure so the idempotency contract is testable.
 */
function closeWhereSql() {
  return "status NOT IN ('completed','cancelled') AND auto_closed_at IS NULL";
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

/**
 * Run the auto close for one closing cycle.
 *
 * @param {number} tenantId
 * @param {number} cycleId
 * @param {object} [options] { dryRun, paymentMethodId, print, username }
 */
exports.runAutoCloseDB = async (tenantId, cycleId, options = {}) => {
  const { dryRun = false, paymentMethodId = null, print = false, username = AUTO_CLOSE_ACTOR } = options;
  const { withTransaction, queryOne, query } = pool();

  const cycle = await queryOne(
    `SELECT * FROM closing_cycles WHERE id = ? AND tenant_id = ?`,
    [cycleId, tenantId]
  );
  if (!cycle) throw AppError.notFound("CLOSING_CYCLE_NOT_FOUND", "Closing cycle not found");

  /* resolve the configured payment method */
  let method = null;
  if (paymentMethodId) {
    method = await queryOne(
      `SELECT * FROM payment_methods WHERE id = ? AND tenant_id = ?`,
      [Number(paymentMethodId), tenantId]
    );
  } else {
    const config = await require("./closing_cycle.service").getConfigDB(tenantId, cycle.outlet_id);
    if (config?.auto_close_payment_method_id) {
      method = await queryOne(
        `SELECT * FROM payment_methods WHERE id = ? AND tenant_id = ?`,
        [Number(config.auto_close_payment_method_id), tenantId]
      );
    }
  }
  const methodType = method?.method_type || "cash";

  const result = await withTransaction(async (conn) => {
    /* idempotency: one run per (tenant, cycle, dry-run) */
    const [runRows] = await conn.query(
      `INSERT INTO auto_close_runs
         (tenant_id, closing_cycle_id, dry_run, payment_method_id, payment_method_type, run_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE id = id`,
      [tenantId, cycleId, dryRun ? 1 : 0, method?.id ?? null, methodType, username]
    );
    if (runRows && runRows.affectedRows === 0) {
      const [existing] = await conn.query(
        `SELECT * FROM auto_close_runs WHERE tenant_id = ? AND closing_cycle_id = ? AND dry_run = ?`,
        [tenantId, cycleId, dryRun ? 1 : 0]
      );
      if (existing[0]) {
        return { idempotent: true, run: existing[0], checks_closed: 0, total_minor: 0 };
      }
    }
    const runId = runRows.insertId;

    /* the open checks of this outlet */
    const [orderRows] = await conn.query(
      `SELECT o.id, o.status, o.auto_closed_at, COALESCE(i.total, 0) AS total, o.invoice_id, o.outlet_id
         FROM orders o
         LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
        WHERE o.tenant_id = ? AND o.business_date = ?
          AND (o.outlet_id = ? OR (o.outlet_id IS NULL AND ? IS NULL))
          AND ${closeWhereSql()}
        ORDER BY o.id ASC`,
      [tenantId, cycle.business_date, cycle.outlet_id, cycle.outlet_id]
    );

    const plan = buildAutoClosePlan(orderRows.map((r) => ({ ...r, total: r.total })), { methodType });
    if (dryRun) {
      await conn.query(
        `UPDATE auto_close_runs SET checks_closed = 0, total_amount = 0 WHERE id = ? AND tenant_id = ?`,
        [runId, tenantId]
      );
      return { idempotent: false, dry_run: true, plan, checks_closed: 0, total_minor: plan.total_minor };
    }

    let totalMinor = 0;
    let closedCount = 0;
    for (const check of plan.checks) {
      const [upd] = await conn.query(
        `UPDATE orders
            SET status = 'completed', completed_at = NOW(), payment_status = 'paid',
                auto_closed_at = NOW(), auto_closed_by = ?, closing_cycle_id = ?
          WHERE id = ? AND tenant_id = ? AND ${closeWhereSql()}`,
        [AUTO_CLOSE_ACTOR, cycleId, check.id, tenantId]
      );
      if (!upd || upd.affectedRows === 0) continue; /* closed in a race — never double-charge */
      closedCount += 1;
      totalMinor += check.total_minor;

      /* the settlement payment for the auto-closed check */
      if (check.total_minor > 0) {
        const paymentService = require("./payment.service");
        await paymentService.createPaymentDB(tenantId, {
          conn,
          order_id: check.id,
          invoice_id: check.invoice_id ?? null,
          payment_method_id: method?.id ?? null,
          amount_minor: check.total_minor,
          status: "captured",
          username: AUTO_CLOSE_ACTOR,
          idempotency_key: `auto_close:${tenantId}:${cycleId}:${check.id}`,
        });
      }

      await conn.query(
        `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, after_data)
         VALUES (?, ?, ?, 'order.auto_closed', ?, ?)`,
        [
          tenantId,
          check.id,
          check.invoice_id ?? null,
          AUTO_CLOSE_ACTOR,
          JSON.stringify({
            closing_cycle_id: cycleId,
            method_type: methodType,
            amount_minor: check.total_minor,
            print: !!print,
          }),
        ]
      );

      events().emit("check.auto_closed", {
        tenant_id: tenantId,
        order_id: check.id,
        closing_cycle_id: cycleId,
        amount_minor: check.total_minor,
        method_type: methodType,
        print: !!print,
      });
    }

    await conn.query(
      `UPDATE auto_close_runs SET checks_closed = ?, total_amount = ?, printed = ? WHERE id = ? AND tenant_id = ?`,
      [closedCount, totalMinor / 100, print ? 1 : 0, runId, tenantId]
    );

    return { idempotent: false, run_id: runId, checks_closed: closedCount, total_minor: totalMinor, print: !!print };
  });

  if (!result.idempotent && !result.dry_run) {
    try {
      await audit().record(
        {
          action: audit().ACTIONS.UPDATE,
          entity: "auto_close_run",
          entity_id: result.run_id ?? null,
          summary: `Auto check-close closed ${result.checks_closed} checks for cycle #${cycleId}`,
          after: {
            checks_closed: result.checks_closed,
            total_minor: result.total_minor,
            method_type: methodType,
            actor: AUTO_CLOSE_ACTOR,
          },
        },
        { tenant_id: tenantId, username }
      );
    } catch (e) {
      /* audit must not break the operation */
    }
  }

  return result;
};

exports.AUTO_CLOSE_ACTOR = AUTO_CLOSE_ACTOR;
exports.buildAutoClosePlan = buildAutoClosePlan;
exports.closeWhereSql = closeWhereSql;

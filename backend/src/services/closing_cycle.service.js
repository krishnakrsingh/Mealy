/**
 * Closing cycles (feature 3.5 + 3.13).
 *
 * A closing cycle is the configurable business-day window of an outlet with a
 * state machine: open -> closing -> closed.
 *
 * While the outlet is inside its closing window (or the cycle is in the
 * `closing` state) order creation and mutation are refused with `POS_CLOSED`,
 * unless the caller carries the manager bypass.
 *
 * This module also hosts the "auto clock-out on idle" job (3.13): staff whose
 * attendance entry has been idle beyond the tenant threshold are clocked out
 * with the reason `auto_clockout`, audited and notified.
 */

const { AppError } = require("../utils/errors");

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

const CYCLE_STATES = Object.freeze(["open", "closing", "closed"]);

/** `HH:MM` or `HH:MM:SS` -> minutes since midnight, or null. */
function parseClockMinutes(value) {
  if (value === null || value === undefined || value === "") return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h > 23 || m > 59) return null;
  return h * 60 + m;
}

function parseWallClock(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value).trim());
  if (match) {
    return new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] || 0)
    );
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Is `at` inside the configured closing window [start, end)?
 * A window that crosses midnight (end <= start, or the explicit flag) matches
 * from `start` to `end` on the NEXT wall clock day.
 *
 * @param {object} config { start_time, end_time, cross_midnight, enforce_block }
 * @param {Date} [at]
 * @returns {boolean}
 */
function isInsideClosingWindow(config, at = new Date()) {
  if (!config || Number(config.enforce_block) === 0) return false;
  const start = parseClockMinutes(config.start_time);
  const end = parseClockMinutes(config.end_time);
  if (start === null || end === null || start === end) return false;
  const date = parseWallClock(at);
  if (!date) return false;
  const minutes = date.getHours() * 60 + date.getMinutes();
  const crosses = Number(config.cross_midnight) === 1 || end < start;
  if (crosses) {
    return minutes >= start || minutes < end;
  }
  return minutes >= start && minutes < end;
}

/**
 * Decide whether ordering is allowed right now.
 *
 * Pure core of the POS guard: the outlet blocks ordering while the closing
 * window is active or the cycle is in the `closing` state. The manager bypass
 * (`bypass: true`, carried by a privileged caller) always wins.
 *
 * @param {object} input { config, cycle, at, bypass }
 * @returns {{ allowed: boolean, code?: string, message?: string, meta?: object }}
 */
function evaluateOrderingAllowed(input = {}) {
  const { config = null, cycle = null, at = new Date(), bypass = false } = input;
  if (bypass) return { allowed: true, bypassed: true };
  if (!config) return { allowed: true };
  if (cycle && cycle.state === "closed") return { allowed: true };
  if (cycle && cycle.state === "closing") {
    return {
      allowed: false,
      code: "POS_CLOSED",
      message: "The outlet is closing — ordering is paused until the day is closed",
      meta: { cycle_state: "closing", business_date: cycle.business_date },
    };
  }
  if (isInsideClosingWindow(config, at)) {
    return {
      allowed: false,
      code: "POS_CLOSED",
      message: `The outlet is inside its closing window (${config.start_time} - ${config.end_time})`,
      meta: { cycle_state: cycle ? cycle.state : "open", in_window: true },
    };
  }
  return { allowed: true };
}

/** Pure transition guard for the state machine (open -> closing -> closed). */
const CYCLE_TRANSITIONS = Object.freeze({
  open: ["closing"],
  closing: ["closed"],
  closed: [],
});

function canTransition(from, to) {
  if (!CYCLE_STATES.includes(from) || !CYCLE_STATES.includes(to)) return false;
  return from !== to && CYCLE_TRANSITIONS[from].includes(to);
}

/** Pure: is a staff member idle beyond the auto clock-out threshold? */
function isIdleBeyondThreshold({ clockInAt, lastActivityAt, now, thresholdMinutes }) {
  const threshold = Math.max(0, Math.round(Number(thresholdMinutes) || 0));
  if (threshold <= 0) return false;
  const start = parseWallClock(clockInAt);
  const end = parseWallClock(now);
  if (!start || !end || end <= start) return false;
  const activity = parseWallClock(lastActivityAt) || start;
  const idleMinutes = (end.getTime() - activity.getTime()) / 60000;
  return idleMinutes >= threshold;
}

/* ========================================================================== */
/* Config                                                                     */
/* ========================================================================== */

exports.getConfigDB = async (tenantId, outletId = null) => {
  const { queryOne } = pool();
  let row = null;
  if (outletId !== null && outletId !== undefined) {
    row = await queryOne(
      `SELECT * FROM closing_cycle_config WHERE tenant_id = ? AND outlet_id = ? LIMIT 1`,
      [tenantId, outletId]
    );
  }
  if (!row) {
    row = await queryOne(
      `SELECT * FROM closing_cycle_config WHERE tenant_id = ? AND outlet_id IS NULL LIMIT 1`,
      [tenantId]
    );
  }
  return row || null;
};

exports.saveConfigDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const {
    outlet_id = null,
    start_time = "23:00:00",
    end_time = "01:00:00",
    cross_midnight = 1,
    enforce_block = 1,
    auto_close_enabled = 1,
    auto_close_payment_method_id = null,
    auto_close_print = 0,
    carry_forward_enabled = 1,
    idle_clockout_minutes = 0,
  } = payload;

  if (parseClockMinutes(start_time) === null || parseClockMinutes(end_time) === null) {
    throw AppError.badRequest("VALIDATION_ERROR", "start_time and end_time must be HH:MM");
  }

  const result = await withTransaction(async (conn) => {
    const existing = await conn.query(
      `SELECT id FROM closing_cycle_config WHERE tenant_id = ? AND (outlet_id = ? OR (outlet_id IS NULL AND ? IS NULL)) LIMIT 1 FOR UPDATE`,
      [tenantId, outlet_id, outlet_id]
    );
    const row = existing[0] && existing[0][0];
    if (row) {
      await conn.query(
        `UPDATE closing_cycle_config
            SET start_time = ?, end_time = ?, cross_midnight = ?, enforce_block = ?,
                auto_close_enabled = ?, auto_close_payment_method_id = ?, auto_close_print = ?,
                carry_forward_enabled = ?, idle_clockout_minutes = ?, updated_by = ?
          WHERE id = ? AND tenant_id = ?`,
        [
          start_time, end_time, cross_midnight ? 1 : 0, enforce_block ? 1 : 0,
          auto_close_enabled ? 1 : 0, auto_close_payment_method_id, auto_close_print ? 1 : 0,
          carry_forward_enabled ? 1 : 0, Math.max(0, Math.round(Number(idle_clockout_minutes) || 0)),
          username, row.id, tenantId,
        ]
      );
      return row.id;
    }
    const [ins] = await conn.query(
      `INSERT INTO closing_cycle_config
         (tenant_id, outlet_id, start_time, end_time, cross_midnight, enforce_block,
          auto_close_enabled, auto_close_payment_method_id, auto_close_print,
          carry_forward_enabled, idle_clockout_minutes, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId, outlet_id, start_time, end_time, cross_midnight ? 1 : 0, enforce_block ? 1 : 0,
        auto_close_enabled ? 1 : 0, auto_close_payment_method_id, auto_close_print ? 1 : 0,
        carry_forward_enabled ? 1 : 0, Math.max(0, Math.round(Number(idle_clockout_minutes) || 0)),
        username,
      ]
    );
    return ins.insertId;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "closing_cycle_config",
        entity_id: result,
        summary: "Closing cycle configuration saved",
        after: { start_time, end_time, cross_midnight: !!cross_midnight },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getConfigDB(tenantId, outlet_id);
};

/* ========================================================================== */
/* Cycle state machine                                                        */
/* ========================================================================== */

exports.getTodayCycleDB = async (tenantId, outletId = null, businessDate = null) => {
  const { queryOne } = pool();
  let date = businessDate;
  if (!date) {
    const businessDay = require("./business_day.service");
    const resolved = await businessDay.getBusinessDate(tenantId, outletId, new Date());
    date = resolved.business_date;
  }
  const rows = await queryOne(
    `SELECT * FROM closing_cycles
      WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR (outlet_id IS NULL AND ? IS NULL))
      ORDER BY id DESC LIMIT 1`,
    [tenantId, date, outletId, outletId]
  );
  return rows || null;
};

exports.startClosingDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const { outlet_id = null, username = null } = payload;

  const cycle = await withTransaction(async (conn) => {
    const businessDay = require("./business_day.service");
    const resolved = await businessDay.getBusinessDate(tenantId, outlet_id, new Date());
    const existing = await conn.query(
      `SELECT * FROM closing_cycles
        WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR (outlet_id IS NULL AND ? IS NULL))
        ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [tenantId, resolved.business_date, outlet_id, outlet_id]
    );
    const row = existing[0] && existing[0][0];
    if (row && row.state === "closed") {
      throw AppError.conflict("CYCLE_ALREADY_CLOSED", "This closing cycle is already closed");
    }
    if (row && row.state === "closing") return row;

    /* how many open checks would the close sweep? (the preview, 3.5) */
    const [openChecks] = await conn.query(
      `SELECT COUNT(*) AS n FROM orders
        WHERE tenant_id = ? AND status NOT IN ('completed','cancelled') AND (outlet_id = ? OR ? IS NULL)`,
      [tenantId, outlet_id, outlet_id]
    );
    const openCount = Number(openChecks[0]?.n || 0);

    if (row) {
      await conn.query(
        `UPDATE closing_cycles SET state = 'closing', closing_started_at = NOW(),
            closing_started_by = ?, open_checks_snapshot = ?
          WHERE id = ? AND tenant_id = ?`,
        [username, openCount, row.id, tenantId]
      );
      return { ...row, state: "closing", open_checks_snapshot: openCount };
    }

    const [ins] = await conn.query(
      `INSERT INTO closing_cycles
         (tenant_id, outlet_id, business_date, state, opened_at, closing_started_at,
          closing_started_by, open_checks_snapshot)
       VALUES (?, ?, ?, 'closing', NOW(), NOW(), ?, ?)`,
      [tenantId, outlet_id, resolved.business_date, username, openCount]
    );
    const [created] = await conn.query(`SELECT * FROM closing_cycles WHERE id = ? AND tenant_id = ?`, [ins.insertId, tenantId]);
    return created[0];
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "closing_cycle",
        entity_id: cycle.id,
        summary: `Closing started for ${cycle.business_date}: ${cycle.open_checks_snapshot} open checks`,
        after: { state: "closing", open_checks: cycle.open_checks_snapshot },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("closing_cycle.closing_started", {
    tenant_id: tenantId,
    cycle_id: cycle.id,
    business_date: cycle.business_date,
    open_checks: cycle.open_checks_snapshot,
  });

  return cycle;
};

/**
 * Preview: how many open checks will the close sweep, and their value.
 */
exports.previewOpenChecksDB = async (tenantId, outletId = null) => {
  const { queryOne, query } = pool();
  const row = await queryOne(
    `SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(i.total, 0)), 0) AS amount
       FROM orders o
       LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
      WHERE o.tenant_id = ? AND o.status NOT IN ('completed','cancelled')
        AND (o.outlet_id = ? OR ? IS NULL)`,
    [tenantId, outletId, outletId]
  );
  const checks = await query(
    `SELECT o.id, o.token_no, o.order_type, o.business_date, o.created_by, COALESCE(i.total, 0) AS total
       FROM orders o
       LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
      WHERE o.tenant_id = ? AND o.status NOT IN ('completed','cancelled')
        AND (o.outlet_id = ? OR ? IS NULL)
      ORDER BY o.id ASC LIMIT 100`,
    [tenantId, outletId, outletId]
  );
  return {
    count: Number(row?.n || 0),
    total_amount: Math.round(Number(row?.amount || 0) * 100) / 100,
    checks,
  };
};

/**
 * Complete the close: run the auto check-close and finish the state machine.
 */
exports.completeCloseDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const { outlet_id = null, username = null, dry_run = false } = payload;

  const cycle = await exports.getTodayCycleDB(tenantId, outlet_id);
  if (!cycle || cycle.state === "open") {
    throw AppError.conflict("CYCLE_NOT_CLOSING", "Start the closing cycle before completing it");
  }
  if (cycle.state === "closed") {
    throw AppError.conflict("CYCLE_ALREADY_CLOSED", "This closing cycle is already closed");
  }

  const autoClose = require("./auto_close.service");
  const run = await autoClose.runAutoCloseDB(tenantId, cycle.id, {
    dryRun: dry_run,
    username: username || "AUTO_CLOSE",
  });

  if (!dry_run) {
    await withTransaction(async (conn) => {
      await conn.query(
        `UPDATE closing_cycles SET state = 'closed', closed_at = NOW(), closed_by = ?
          WHERE id = ? AND tenant_id = ? AND state = 'closing'`,
        [username, cycle.id, tenantId]
      );
    });
    events().emit("closing_cycle.closed", {
      tenant_id: tenantId,
      cycle_id: cycle.id,
      business_date: cycle.business_date,
    });
    /* the day summary is stored by dayclose.service through the event */
  }

  return { cycle: { ...cycle, state: dry_run ? "closing" : "closed" }, auto_close: run };
};

/* ========================================================================== */
/* The POS guard                                                              */
/* ========================================================================== */

/**
 * Guard called from the order write path. Throws `POS_CLOSED` while the
 * outlet is closing unless the caller carries the manager bypass.
 *
 * @param {number} tenantId
 * @param {number|null} outletId
 * @param {object} [options] { bypass, at }
 */
exports.assertOrderingAllowedDB = async (tenantId, outletId = null, options = {}) => {
  const { bypass = false, at = new Date() } = options;
  const config = await exports.getConfigDB(tenantId, outletId);
  if (!config) return { allowed: true };
  const cycle = await exports.getTodayCycleDB(tenantId, outletId);
  const verdict = evaluateOrderingAllowed({ config, cycle, at, bypass });
  if (verdict.allowed) return verdict;
  throw AppError.forbidden(verdict.code || "POS_CLOSED", verdict.message, verdict.meta);
};

/* ========================================================================== */
/* Auto clock-out on idle (3.13)                                              */
/* ========================================================================== */

/**
 * Clock out every open attendance entry whose staff member has been idle
 * beyond the tenant threshold. Marks the entry with the reason
 * `auto_clockout`, audits the change and notifies the staff member.
 *
 * @param {number|null} tenantId null = every configured tenant (scheduler mode)
 * @param {object} [options] { thresholdMinutes, dryRun }
 */
exports.autoClockOutIdleStaffDB = async (tenantId = null, options = {}) => {
  const { thresholdMinutes = null, dryRun = false } = options;
  const { query } = pool();

  const tenants = tenantId
    ? [{ tenant_id: tenantId }]
    : (await query(
        `SELECT DISTINCT tenant_id FROM closing_cycle_config WHERE idle_clockout_minutes > 0`
      )) || [];

  const results = [];
  for (const row of tenants) {
    const tid = Number(row.tenant_id);
    let threshold = thresholdMinutes;
    if (threshold === null || threshold === undefined) {
      const config = await exports.getConfigDB(tid, null);
      threshold = Number(config?.idle_clockout_minutes || 0);
    }
    threshold = Math.max(0, Math.round(Number(threshold) || 0));
    if (threshold <= 0) continue;

    const idleEntries = await query(
      `SELECT a.id, a.tenant_id, a.employee_id, a.attendance_date, a.clock_in_at, a.outlet_id,
              e.username, e.full_name,
              (SELECT MAX(o.date) FROM orders o
                WHERE o.tenant_id = a.tenant_id AND o.created_by = e.username) AS last_order_at
         FROM attendance_entries a
         JOIN employees e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
        WHERE a.tenant_id = ? AND a.clock_out_at IS NULL AND a.clock_in_at IS NOT NULL
        ORDER BY a.id ASC
        LIMIT 500`,
      [tid]
    );

    const now = new Date();
    const toClockOut = (idleEntries || []).filter((entry) =>
      isIdleBeyondThreshold({
        clockInAt: entry.clock_in_at,
        lastActivityAt: entry.last_order_at,
        now,
        thresholdMinutes: threshold,
      })
    );

    if (!toClockOut.length) {
      results.push({ tenant_id: tid, clocked_out: 0 });
      continue;
    }
    if (dryRun) {
      results.push({ tenant_id: tid, clocked_out: 0, dry_run: true, would_clock_out: toClockOut.length });
      continue;
    }

    const attendance = require("./attendance.service");
    let clockedOut = 0;
    for (const entry of toClockOut) {
      try {
        await attendance.clockOut(
          tid,
          {
            employee_id: entry.employee_id,
            notes: "auto_clockout",
          },
          { username: "system", role: "system" }
        );
        clockedOut += 1;
        await query(
          `INSERT INTO notifications (tenant_id, recipient_username, type, severity, title, body, entity_type, entity_id)
           VALUES (?, ?, 'attendance.auto_clockout', 'warning', ?, ?, 'attendance_entry', ?)`,
          [
            tid,
            entry.username || null,
            "Clocked out automatically",
            `You were clocked out after ${threshold} minutes of inactivity.`,
            String(entry.id),
          ]
        );
        try {
          await audit().record(
            {
              action: audit().ACTIONS.UPDATE,
              entity: "attendance",
              entity_id: entry.id,
              summary: `Auto clock-out (idle ${threshold} min) for ${entry.full_name}`,
              after: { reason: "auto_clockout" },
            },
            { tenant_id: tid, username: "system" }
          );
        } catch (e) {
          /* audit must not break the job */
        }
      } catch (error) {
        /* already clocked out in a race — skip */
      }
    }

    events().emit("attendance.auto_clockout_batch", {
      tenant_id: tid,
      clocked_out: clockedOut,
      threshold_minutes: threshold,
    });
    results.push({ tenant_id: tid, clocked_out: clockedOut });
  }

  return results;
};

/* ========================================================================== */
/* Scheduler jobs                                                             */
/* ========================================================================== */

const JOBS = Object.freeze({
  CYCLE_END: "closing-cycle-end",
  AUTO_CLOCKOUT: "auto-clockout-idle",
});

/**
 * Register the recurring jobs. Called at module load so `scheduler.start()`
 * (boot) picks them up. DB errors are swallowed: jobs are best effort.
 */
function registerJobs() {
  try {
    const scheduler = require("../jobs/scheduler");
    if (!scheduler.describe().some((j) => j.name === JOBS.CYCLE_END)) {
      scheduler.register(JOBS.CYCLE_END, {
        everyMs: 5 * 60 * 1000,
        handler: async () => exports.runCycleEndSweepDB(),
      });
    }
    if (!scheduler.describe().some((j) => j.name === JOBS.AUTO_CLOCKOUT)) {
      scheduler.register(JOBS.AUTO_CLOCKOUT, {
        everyMs: 10 * 60 * 1000,
        handler: async () => exports.autoClockOutIdleStaffDB(null, {}),
      });
    }
  } catch (error) {
    /* scheduler unavailable in some test contexts */
  }
}

/**
 * The cycle-end sweep: put every outlet whose window ended into `closing`,
 * then run the auto check-close. Safe to run repeatedly.
 */
exports.runCycleEndSweepDB = async () => {
  const { query } = pool();
  const configs = (await query(
    `SELECT * FROM closing_cycle_config WHERE enforce_block = 1 OR auto_close_enabled = 1`
  )) || [];

  const results = [];
  for (const config of configs) {
    const at = new Date();
    const end = parseClockMinutes(config.end_time);
    if (end === null) continue;
    const minutes = at.getHours() * 60 + at.getMinutes();
    const crosses = Number(config.cross_midnight) === 1 || end < parseClockMinutes(config.start_time || "00:00");
    const windowEnded = crosses ? minutes >= end && minutes < end + 30 : minutes >= end && minutes < end + 30;
    if (!windowEnded) continue;

    const tenantId = Number(config.tenant_id);
    let cycle = await exports.getTodayCycleDB(tenantId, config.outlet_id);
    if (!cycle || cycle.state === "open") {
      cycle = await exports.startClosingDB(tenantId, {
        outlet_id: config.outlet_id,
        username: "AUTO_CLOSE",
      });
    }
    if (cycle.state !== "closing") continue;

    if (Number(config.auto_close_enabled) === 1) {
      const autoClose = require("./auto_close.service");
      await autoClose.runAutoCloseDB(tenantId, cycle.id, {
        dryRun: false,
        paymentMethodId: config.auto_close_payment_method_id,
        print: Number(config.auto_close_print) === 1,
        username: "AUTO_CLOSE",
      });
    }
    await exports.completeCloseDB(tenantId, { outlet_id: config.outlet_id, username: "AUTO_CLOSE" });
    results.push({ tenant_id: tenantId, cycle_id: cycle.id });
  }
  return results;
};

registerJobs();

/* -------------------------------------------------------------------------- */
/* Exports (pure helpers for tests)                                           */
/* -------------------------------------------------------------------------- */

exports.parseClockMinutes = parseClockMinutes;
exports.isInsideClosingWindow = isInsideClosingWindow;
exports.evaluateOrderingAllowed = evaluateOrderingAllowed;
exports.canTransition = canTransition;
exports.isIdleBeyondThreshold = isIdleBeyondThreshold;
exports.JOBS = JOBS;

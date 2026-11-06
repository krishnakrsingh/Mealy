/**
 * Accounting integrity audit.
 *
 * The audit runs a set of checks over the books of a tenant and reports every
 * inconsistency it finds:
 *
 *   1. `unbalanced_entry`      — a journal entry whose debits ≠ credits
 *   2. `non_postable_account`  — a posting against a group or closed account
 *   3. `closed_period_posting` — a posting in a locked or closed period
 *   4. `duplicate_reference`   — two journal entries with the same reference
 *   5. `orphaned_gl_row`       — a GL row without its journal entry
 *   6. `duplicate_gl_row`      — a journal line posted more than once
 *
 * The findings can be persisted in `accounting_audit` so they show up in the
 * accounting audit report.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The checks the audit runs. */
const AUDIT_CHECKS = [
  "unbalanced_entry",
  "non_postable_account",
  "closed_period_posting",
  "duplicate_reference",
  "orphaned_gl_row",
  "duplicate_gl_row",
];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A finding of the audit.
 *
 * @param {{check_type:string, severity?:string, entity_type?:string, entity_id?:string|number, message:string, details?:object}} input
 */
function makeFinding(input = {}) {
  return {
    check_type: String(input.check_type || "unknown"),
    severity: input.severity || "warning",
    entity_type: input.entity_type || null,
    entity_id: input.entity_id === undefined || input.entity_id === null ? null : String(input.entity_id),
    message: String(input.message || ""),
    details: input.details || null,
  };
}

/**
 * Summarise the findings per check and per severity.
 *
 * @param {Array<object>} findings
 */
function summariseFindings(findings) {
  const list = Array.isArray(findings) ? findings : [];
  const byCheck = {};
  const bySeverity = { info: 0, warning: 0, error: 0 };

  for (const finding of list) {
    byCheck[finding.check_type] = (byCheck[finding.check_type] || 0) + 1;
    bySeverity[finding.severity] = (bySeverity[finding.severity] || 0) + 1;
  }

  return {
    total: list.length,
    by_check: byCheck,
    by_severity: bySeverity,
    passed: list.length === 0,
  };
}

/**
 * Check that a set of journal lines balances.
 *
 * @param {Array<object>} lines
 * @param {number} [id]
 * @returns {object|null} a finding when the entry does not balance
 */
function checkBalanced(lines, id = null) {
  let debit = 0;
  let credit = 0;
  for (const line of Array.isArray(lines) ? lines : []) {
    debit += money.toMinor(line.debit);
    credit += money.toMinor(line.credit);
  }
  if (debit === credit) return null;
  return makeFinding({
    check_type: "unbalanced_entry",
    severity: "error",
    entity_type: "journal_entry",
    entity_id: id,
    message: `Journal entry ${id ?? "?"} does not balance: debits ${debit} vs credits ${credit} minor units`,
    details: { debit_minor: debit, credit_minor: credit, difference_minor: debit - credit },
  });
}

/* -------------------------------------------------------------------------- */
/* The audit                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Run the integrity checks of a tenant.
 *
 * @param {{query:Function}} executor
 * @param {number} tenantId
 * @param {{from?:string, to?:string}} [options]
 * @returns {Promise<{findings:Array<object>, summary:object}>}
 */
async function runAudit(executor, tenantId, options = {}) {
  const { normaliseRows } = require("./general_ledger.service");
  const run = async (sql, params) => normaliseRows(await executor.query(sql, params));

  const findings = [];

  /* 1 — unbalanced journal entries */
  const entries = await run(
    `SELECT je.id, je.entry_no, je.status, je.entry_date, je.reference, je.source_event_key,
            COALESCE(SUM(jel.debit), 0) AS debit, COALESCE(SUM(jel.credit), 0) AS credit,
            COUNT(jel.id) AS line_count
       FROM journal_entries je
       LEFT JOIN journal_entry_lines jel ON jel.journal_entry_id = je.id AND jel.tenant_id = je.tenant_id
      WHERE je.tenant_id = ?
      GROUP BY je.id, je.entry_no, je.status, je.entry_date, je.reference, je.source_event_key`,
    [tenantId]
  );

  for (const entry of entries) {
    const debit = money.toMinor(entry.debit);
    const credit = money.toMinor(entry.credit);
    if (debit !== credit) {
      findings.push(
        makeFinding({
          check_type: "unbalanced_entry",
          severity: "error",
          entity_type: "journal_entry",
          entity_id: entry.id,
          message: `Journal entry ${entry.entry_no} does not balance: debits ${debit} vs credits ${credit} minor units`,
          details: {
            debit_minor: debit,
            credit_minor: credit,
            difference_minor: debit - credit,
            status: entry.status,
          },
        })
      );
    }
    if (Number(entry.line_count) === 0 && entry.status !== "cancelled") {
      findings.push(
        makeFinding({
          check_type: "unbalanced_entry",
          severity: "warning",
          entity_type: "journal_entry",
          entity_id: entry.id,
          message: `Journal entry ${entry.entry_no} has no lines`,
          details: { status: entry.status },
        })
      );
    }
  }

  /* 2 — postings against a non-postable account */
  const nonPostable = await run(
    `SELECT DISTINCT gl.id, gl.account_id, gl.journal_entry_id, coa.code AS account_code,
            coa.name AS account_name, coa.is_group, coa.is_postable, coa.is_active
       FROM gl_entries gl
       JOIN chart_of_accounts coa ON coa.id = gl.account_id AND coa.tenant_id = gl.tenant_id
      WHERE gl.tenant_id = ? AND (coa.is_group = 1 OR coa.is_postable = 0)`,
    [tenantId]
  );

  for (const row of nonPostable) {
    findings.push(
      makeFinding({
        check_type: "non_postable_account",
        severity: "error",
        entity_type: "gl_entry",
        entity_id: row.id,
        message: `Posting to the non-postable account ${row.account_code} - ${row.account_name}`,
        details: {
          account_id: row.account_id,
          account_code: row.account_code,
          is_group: row.is_group,
          is_postable: row.is_postable,
          journal_entry_id: row.journal_entry_id,
        },
      })
    );
  }

  /* 3 — postings in a locked or closed period */
  const closedPeriods = await run(
    `SELECT gl.id, gl.journal_entry_id, gl.entry_date, gl.period, p.id AS period_id, p.name AS period_name,
            p.status AS period_status
       FROM gl_entries gl
       JOIN accounting_periods p
         ON p.tenant_id = gl.tenant_id
        AND gl.entry_date >= p.period_start AND gl.entry_date <= p.period_end
      WHERE gl.tenant_id = ? AND p.status IN ('locked','closed')`,
    [tenantId]
  );

  for (const row of closedPeriods) {
    findings.push(
      makeFinding({
        check_type: "closed_period_posting",
        severity: "error",
        entity_type: "gl_entry",
        entity_id: row.id,
        message: `Posting on ${row.entry_date} inside the ${row.period_status} period ${row.period_name}`,
        details: {
          period_id: row.period_id,
          period_name: row.period_name,
          period_status: row.period_status,
          entry_date: row.entry_date,
        },
      })
    );
  }

  /* 4 — duplicate references */
  const duplicateReferences = await run(
    `SELECT je.reference, COUNT(*) AS total, GROUP_CONCAT(je.entry_no ORDER BY je.id) AS entries
       FROM journal_entries je
      WHERE je.tenant_id = ? AND je.reference IS NOT NULL AND je.reference <> ''
        AND je.status <> 'cancelled'
      GROUP BY je.reference
      HAVING COUNT(*) > 1`,
    [tenantId]
  );

  for (const row of duplicateReferences) {
    findings.push(
      makeFinding({
        check_type: "duplicate_reference",
        severity: "warning",
        entity_type: "journal_entry",
        entity_id: row.reference,
        message: `The reference "${row.reference}" is used by ${row.total} journal entries (${row.entries})`,
        details: { reference: row.reference, count: Number(row.total), entries: row.entries },
      })
    );
  }

  /* 5 — orphaned GL rows */
  const orphaned = await run(
    `SELECT gl.id, gl.journal_entry_id, gl.journal_line_id
       FROM gl_entries gl
       LEFT JOIN journal_entries je ON je.id = gl.journal_entry_id AND je.tenant_id = gl.tenant_id
      WHERE gl.tenant_id = ? AND je.id IS NULL`,
    [tenantId]
  );

  for (const row of orphaned) {
    findings.push(
      makeFinding({
        check_type: "orphaned_gl_row",
        severity: "error",
        entity_type: "gl_entry",
        entity_id: row.id,
        message: `General ledger row ${row.id} has no journal entry`,
        details: { journal_entry_id: row.journal_entry_id, journal_line_id: row.journal_line_id },
      })
    );
  }

  /* 6 — a journal line posted twice */
  const duplicatedLines = await run(
    `SELECT gl.journal_line_id, COUNT(*) AS total
       FROM gl_entries gl
      WHERE gl.tenant_id = ?
      GROUP BY gl.journal_line_id
      HAVING COUNT(*) > 1`,
    [tenantId]
  );

  for (const row of duplicatedLines) {
    findings.push(
      makeFinding({
        check_type: "duplicate_gl_row",
        severity: "error",
        entity_type: "gl_entry",
        entity_id: row.journal_line_id,
        message: `Journal line ${row.journal_line_id} is posted ${row.total} times`,
        details: { journal_line_id: row.journal_line_id, count: Number(row.total) },
      })
    );
  }
  return { findings, summary: summariseFindings(findings) };
}

/**
 * Run the audit and persist the findings.
 *
 * @param {number} tenantId
 * @param {{from?:string, to?:string, persist?:boolean}} [options]
 */
exports.runAccountingAuditDB = async (tenantId, options = {}) => {
  const { withTransaction } = pool();
  const { query: poolQuery } = pool();

  const executor = { query: (sql, params) => poolQuery(sql, params) };
  const result = await runAudit(executor, tenantId, options);

  if (options.persist !== false && result.findings.length) {
    await withTransaction(async (conn) => {
      for (const finding of result.findings) {
        await conn.query(
          `INSERT INTO accounting_audit
             (tenant_id, check_type, severity, entity_type, entity_id, message, details, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`,
          [
            tenantId,
            finding.check_type,
            finding.severity,
            finding.entity_type,
            finding.entity_id,
            finding.message,
            finding.details ? JSON.stringify(finding.details) : null,
          ]
        );
      }
    });
  }
  return result;
};

/**
 * The persisted findings of a tenant.
 * @param {number} tenantId
 * @param {{status?:string, limit?:number}} [filters]
 */
exports.listAuditFindingsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);
  params.push(limit);

  const rows = await query(
    `SELECT * FROM accounting_audit WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
    params
  );

  return rows.map((row) => ({
    ...row,
    details: row.details && typeof row.details === "string" ? JSON.parse(row.details) : row.details,
  }));
};

/**
 * The cash settlement audit: every cash session with its variance.
 *
 * @param {{query:Function}} executor
 * @param {number} tenantId
 * @param {{from?:string, to?:string}} [options]
 */
exports.getCashSettlementAudit = async (executor, tenantId, options = {}) => {
  const { normaliseRows } = require("./general_ledger.service");
  const run = async (sql, params) => normaliseRows(await executor.query(sql, params));

  const where = ["cs.tenant_id = ?"];
  const params = [tenantId];

  if (options.from) {
    where.push("DATE(cs.opened_at) >= ?");
    params.push(options.from);
  }
  if (options.to) {
    where.push("DATE(cs.opened_at) <= ?");
    params.push(options.to);
  }

  const rows = await run(
    `SELECT cs.id, cs.username, cs.outlet_id, cs.opened_at, cs.closed_at, cs.opening_float,
            cs.expected_amount, cs.actual_amount, cs.variance_amount, cs.variance_reason,
            cs.status, cs.closed_by, o.name AS outlet_name
       FROM cash_sessions cs
       LEFT JOIN outlets o ON o.id = cs.outlet_id AND o.tenant_id = cs.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY cs.opened_at DESC`,
    params
  );

  let totalVarianceMinor = 0;
  const enriched = rows.map((row) => {
    const expected = money.toMinor(row.expected_amount);
    const actual = row.actual_amount === null ? null : money.toMinor(row.actual_amount);
    const variance = row.variance_amount === null ? null : money.toMinor(row.variance_amount);
    if (variance !== null) totalVarianceMinor += variance;
    return {
      ...row,
      expected_amount_minor: expected,
      actual_amount_minor: actual,
      variance_amount_minor: variance,
      expected_amount: money.toMajor(expected),
      actual_amount: actual === null ? null : money.toMajor(actual),
      variance_amount: variance === null ? null : money.toMajor(variance),
      approver: row.closed_by || null,
      has_variance: variance !== null && variance !== 0,
    };
  });

  return {
    rows: enriched,
    total_variance: money.toMajor(totalVarianceMinor),
    total_variance_minor: totalVarianceMinor,
    sessions: enriched.length,
  };
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.AUDIT_CHECKS = AUDIT_CHECKS;
exports.makeFinding = makeFinding;
exports.summariseFindings = summariseFindings;
exports.checkBalanced = checkBalanced;
exports.runAudit = runAudit;

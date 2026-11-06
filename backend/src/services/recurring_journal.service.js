/**
 * Recurring journal entries.
 *
 * A template describes a journal entry that is generated on a schedule
 * (daily, weekly, biweekly, monthly). The job scheduler calls
 * `generateDueTemplatesDB`; every generated entry is a DRAFT so an accountant
 * reviews it before it reaches the ledger.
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

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The supported generation schedules. */
const FREQUENCIES = ["daily", "weekly", "biweekly", "monthly"];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A date at midnight, in UTC.
 * @param {Date|string} value
 * @returns {Date}
 */
function startOfDay(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

/**
 * The first target date of the schedule that is strictly after `cursor`.
 *
 * The interval is NOT applied here — the alignment to the interval grid is a
 * separate step.
 *
 * @param {object} template
 * @param {Date} cursor
 * @returns {Date}
 */
function targetDateAfter(template = {}, cursor) {
  const frequency = String(template.frequency || "monthly");
  const interval = Math.max(1, Number(template.interval_count) || 1);
  const candidate = new Date(cursor.getTime());

  if (frequency === "daily") {
    candidate.setUTCDate(candidate.getUTCDate() + interval);
    return candidate;
  }

  if (frequency === "weekly" || frequency === "biweekly") {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
    const target = Number(template.day_of_week);
    const wanted = Number.isInteger(target) ? target : cursor.getUTCDay();
    let guard = 0;
    while (candidate.getUTCDay() !== wanted && guard < 8) {
      candidate.setUTCDate(candidate.getUTCDate() + 1);
      guard += 1;
    }
    return candidate;
  }

  const dayOfMonth = Math.min(28, Math.max(1, Number(template.day_of_month) || 1));
  candidate.setUTCDate(candidate.getUTCDate() + 1);
  let guard = 0;
  while (candidate.getUTCDate() !== dayOfMonth && guard < 31) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
    guard += 1;
  }
  return candidate;
}

/**
 * The first target date of the schedule, on or after the start date.
 * @param {object} template
 * @returns {Date|null}
 */
function rawFirstTarget(template = {}) {
  const start = startOfDay(template.start_date);
  if (!start) return null;
  const frequency = String(template.frequency || "monthly");
  if (frequency === "daily") return start;
  const from = new Date(start.getTime());
  from.setUTCDate(from.getUTCDate() - 1);
  return targetDateAfter(template, from);
}

/**
 * Align a date to the interval grid of the template.
 * @param {object} template
 * @param {Date} date
 * @returns {Date|null}
 */
function alignToGrid(template = {}, date) {
  if (!date) return null;
  const frequency = String(template.frequency || "monthly");
  const interval = Math.max(1, Number(template.interval_count) || 1);
  if (frequency === "daily") return date;

  const anchor = rawFirstTarget(template);
  if (!anchor) return date;

  const candidate = new Date(date.getTime());

  if (frequency === "weekly" || frequency === "biweekly") {
    const step = (frequency === "weekly" ? 7 : 14) * interval;
    const offset = Math.round((candidate.getTime() - anchor.getTime()) / 86400000);
    const remainder = ((offset % step) + step) % step;
    if (remainder !== 0) candidate.setUTCDate(candidate.getUTCDate() + (step - remainder));
    return candidate;
  }

  const months =
    (candidate.getUTCFullYear() - anchor.getUTCFullYear()) * 12 +
    (candidate.getUTCMonth() - anchor.getUTCMonth());
  const remainder = ((months % interval) + interval) % interval;
  if (remainder !== 0) candidate.setUTCMonth(candidate.getUTCMonth() + (interval - remainder));
  return candidate;
}

/**
 * The next date a template runs on, strictly after `from`.
 *
 * @param {object} template `{ frequency, day_of_week, day_of_month, interval_count, start_date, end_date }`
 * @param {Date|string} from
 * @returns {string|null} the next run date as `YYYY-MM-DD`, or null
 */
function nextOccurrence(template = {}, from = new Date()) {
  const frequency = String(template.frequency || "monthly");
  if (!FREQUENCIES.includes(frequency)) return null;

  const start = startOfDay(template.start_date);
  const cursor = startOfDay(from);
  if (!cursor) return null;

  const end = template.end_date ? startOfDay(template.end_date) : null;

  const candidate = alignToGrid(template, targetDateAfter(template, cursor));
  if (!candidate) return null;

  if (start && candidate < start) candidate.setTime(start.getTime());
  if (end && candidate > end) return null;

  return candidate.toISOString().slice(0, 10);
}

/**
 * The first date a template runs on (on or after its start date).
 * @param {object} template
 * @returns {string|null}
 */
function firstOccurrence(template = {}) {
  const start = startOfDay(template.start_date);
  if (!start) return null;
  if (String(template.frequency || "monthly") === "daily") {
    return start.toISOString().slice(0, 10);
  }
  const candidate = alignToGrid(template, rawFirstTarget(template));
  if (!candidate) return null;
  if (template.end_date) {
    const end = startOfDay(template.end_date);
    if (end && candidate > end) return null;
  }
  return candidate.toISOString().slice(0, 10);
}

/**
 * The journal lines of a template.
 * @param {Array<object>} lines
 */
function normaliseTemplateLines(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => ({
    account_id: Number(line.account_id),
    description: line.description || null,
    debit_minor:
      line.debit_minor !== undefined && line.debit_minor !== null
        ? Math.round(Number(line.debit_minor))
        : money.toMinor(line.debit || 0),
    credit_minor:
      line.credit_minor !== undefined && line.credit_minor !== null
        ? Math.round(Number(line.credit_minor))
        : money.toMinor(line.credit || 0),
    tax_minor:
      line.tax_minor !== undefined && line.tax_minor !== null
        ? Math.round(Number(line.tax_minor))
        : money.toMinor(line.tax_amount || 0),
    tax_code: line.tax_code || null,
  }));
}

/**
 * Validate the lines of a template: at least two lines and balanced.
 * @param {Array<object>} lines
 */
function validateTemplateLines(lines) {
  const normalised = normaliseTemplateLines(lines);
  if (normalised.length < 2) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "A recurring journal template needs at least two lines"
    );
  }
  let debit = 0;
  let credit = 0;
  for (const line of normalised) {
    if (!line.account_id || line.account_id <= 0) {
      throw AppError.badRequest("VALIDATION_ERROR", "Every template line needs an account");
    }
    if (line.debit_minor > 0 && line.credit_minor > 0) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        "A template line cannot carry both a debit and a credit"
      );
    }
    debit += line.debit_minor;
    credit += line.credit_minor;
  }
  if (debit !== credit) {
    throw AppError.badRequest(
      "JOURNAL_NOT_BALANCED",
      `The template does not balance: debits ${debit} vs credits ${credit} minor units`
    );
  }
  return normalised;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The recurring templates of a tenant.
 * @param {number} tenantId
 * @param {{is_active?:number|string}} [filters]
 */
exports.listTemplatesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["t.tenant_id = ?"];
  const params = [tenantId];

  if (filters.is_active !== undefined && filters.is_active !== null && filters.is_active !== "") {
    where.push("t.is_active = ?");
    params.push(Number(filters.is_active));
  }

  const templates = await query(
    `SELECT * FROM recurring_journal_templates WHERE ${where.join(" AND ")} ORDER BY t.id DESC`,
    params
  );

  if (!templates.length) return templates;

  const ids = templates.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const lines = await query(
    `SELECT * FROM recurring_journal_lines WHERE tenant_id = ? AND template_id IN (${placeholders.join(",")})
      ORDER BY template_id ASC, line_no ASC`,
    [tenantId, ...ids]
  );

  const byTemplate = new Map();
  for (const line of lines) {
    const bucket = byTemplate.get(line.template_id) || [];
    bucket.push(line);
    byTemplate.set(line.template_id, bucket);
  }

  return templates.map((template) => ({ ...template, lines: byTemplate.get(template.id) || [] }));
};

/**
 * A single template.
 * @param {number} tenantId
 * @param {number} templateId
 */
exports.getTemplateDB = async (tenantId, templateId) => {
  const { query, queryOne } = pool();
  const template = await queryOne(
    "SELECT * FROM recurring_journal_templates WHERE id = ? AND tenant_id = ?",
    [templateId, tenantId]
  );
  if (!template) throw AppError.notFound("TEMPLATE_NOT_FOUND", "Recurring template not found");

  const lines = await query(
    "SELECT * FROM recurring_journal_lines WHERE tenant_id = ? AND template_id = ? ORDER BY line_no ASC",
    [tenantId, templateId]
  );
  return { ...template, lines };
};

/* -------------------------------------------------------------------------- */
/* Writes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Create a recurring template.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createTemplateDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const {
    name,
    memo = null,
    reference = null,
    frequency = "monthly",
    day_of_week = null,
    day_of_month = null,
    interval_count = 1,
    start_date,
    end_date = null,
    is_active = 1,
    lines = [],
  } = payload;

  if (!name || !start_date) {
    throw AppError.badRequest("VALIDATION_ERROR", "The name and the start date are required");
  }
  if (!FREQUENCIES.includes(frequency)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown frequency "${frequency}"`);
  }

  const normalised = validateTemplateLines(lines);
  const nextRun = firstOccurrence({
    frequency,
    day_of_week,
    day_of_month,
    interval_count,
    start_date,
    end_date,
  });

  const templateId = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO recurring_journal_templates
         (tenant_id, name, memo, reference, frequency, day_of_week, day_of_month, interval_count,
          start_date, end_date, next_run_date, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        name,
        memo,
        reference,
        frequency,
        day_of_week,
        day_of_month,
        Math.max(1, Number(interval_count) || 1),
        start_date,
        end_date,
        nextRun,
        Number(is_active),
        username,
      ]
    );

    const id = insert.insertId;
    for (let index = 0; index < normalised.length; index += 1) {
      const line = normalised[index];
      await conn.query(
        `INSERT INTO recurring_journal_lines
           (tenant_id, template_id, line_no, account_id, description, debit, credit, tax_amount, tax_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          id,
          index + 1,
          line.account_id,
          line.description,
          money.toMajor(line.debit_minor),
          money.toMajor(line.credit_minor),
          money.toMajor(line.tax_minor),
          line.tax_code,
        ]
      );
    }

    return id;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "recurring_journal_template",
        entity_id: templateId,
        summary: `Recurring template ${name} created`,
        after: { frequency, next_run_date: nextRun },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getTemplateDB(tenantId, templateId);
};

/**
 * Update a recurring template.
 * @param {number} tenantId
 * @param {number} templateId
 * @param {object} payload
 * @param {string} [username]
 */
exports.updateTemplateDB = async (tenantId, templateId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getTemplateDB(tenantId, templateId);

  const frequency = payload.frequency || existing.frequency;
  const dayOfWeek = payload.day_of_week === undefined ? existing.day_of_week : payload.day_of_week;
  const dayOfMonth = payload.day_of_month === undefined ? existing.day_of_month : payload.day_of_month;
  const interval = payload.interval_count === undefined ? existing.interval_count : payload.interval_count;
  const startDate = payload.start_date || existing.start_date;

  const schedule = {
    frequency,
    day_of_week: dayOfWeek,
    day_of_month: dayOfMonth,
    interval_count: interval,
    start_date: startDate,
    end_date: payload.end_date === undefined ? existing.end_date : payload.end_date,
  };
  const nextRun = existing.last_run_date
    ? nextOccurrence(schedule, existing.last_run_date)
    : firstOccurrence(schedule);

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE recurring_journal_templates
          SET name = ?, memo = ?, reference = ?, frequency = ?, day_of_week = ?, day_of_month = ?,
              interval_count = ?, start_date = ?, end_date = ?, next_run_date = ?, is_active = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        payload.name === undefined ? existing.name : payload.name,
        payload.memo === undefined ? existing.memo : payload.memo,
        payload.reference === undefined ? existing.reference : payload.reference,
        frequency,
        dayOfWeek,
        dayOfMonth,
        Math.max(1, Number(interval) || 1),
        startDate,
        payload.end_date === undefined ? existing.end_date : payload.end_date,
        nextRun,
        payload.is_active === undefined ? existing.is_active : Number(payload.is_active),
        templateId,
        tenantId,
      ]
    );
  });
  return exports.getTemplateDB(tenantId, templateId);
};

/**
 * Delete a recurring template.
 * @param {number} tenantId
 * @param {number} templateId
 * @param {string} [username]
 */
exports.deleteTemplateDB = async (tenantId, templateId, username = null) => {
  const { withTransaction } = pool();
  await exports.getTemplateDB(tenantId, templateId);

  await withTransaction(async (conn) => {
    await conn.query("DELETE FROM recurring_journal_lines WHERE template_id = ? AND tenant_id = ?", [
      templateId,
      tenantId,
    ]);
    await conn.query("DELETE FROM recurring_journal_templates WHERE id = ? AND tenant_id = ?", [
      templateId,
      tenantId,
    ]);
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.DELETE,
        entity: "recurring_journal_template",
        entity_id: templateId,
        summary: `Recurring template ${templateId} deleted`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return { deleted: true };
};

/**
 * Generate the draft journal entries of every template that is due.
 *
 * @param {number} tenantId
 * @param {{asOf?:string}} [options]
 * @returns {Promise<Array<object>>} the generated entries
 */
exports.generateDueTemplatesDB = async (tenantId, options = {}) => {
  const { query } = pool();
  const journal = require("./journal.service");
  const asOf = options.asOf || new Date().toISOString().slice(0, 10);

  const templates = await query(
    `SELECT * FROM recurring_journal_templates
      WHERE tenant_id = ? AND is_active = 1 AND next_run_date IS NOT NULL AND next_run_date <= ?
      ORDER BY next_run_date ASC`,
    [tenantId, asOf]
  );

  const generated = [];
  for (const template of templates) {
    const lines = await query(
      "SELECT * FROM recurring_journal_lines WHERE tenant_id = ? AND template_id = ? ORDER BY line_no ASC",
      [tenantId, template.id]
    );

    const entry = await journal.createJournalEntryDB(
      tenantId,
      {
        entry_date: template.next_run_date,
        memo: template.memo || template.name,
        reference: template.reference || template.name,
        lines: lines.map((line) => ({
          account_id: line.account_id,
          description: line.description,
          debit_minor: money.toMinor(line.debit),
          credit_minor: money.toMinor(line.credit),
        })),
        source_type: "recurring_journal",
        source_id: String(template.id),
        source_event_key: `recurring:${template.id}:${template.next_run_date}`,
      },
      null
    );

    const next = nextOccurrence(
      template,
      template.next_run_date
    );

    await query(
      `UPDATE recurring_journal_templates
          SET last_run_date = ?, next_run_date = ?
        WHERE id = ? AND tenant_id = ?`,
      [template.next_run_date, next, template.id, tenantId]
    );

    generated.push(entry);
  }

  return generated;
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.FREQUENCIES = FREQUENCIES;
exports.startOfDay = startOfDay;
exports.nextOccurrence = nextOccurrence;
exports.firstOccurrence = firstOccurrence;
exports.normaliseTemplateLines = normaliseTemplateLines;
exports.validateTemplateLines = validateTemplateLines;

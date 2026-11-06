/**
 * Receipt reprint governance (feature 1.19).
 *
 * A reprint is never an in-place edit of the original job: it is a new print
 * job that points at the original (`reprint_of`), records who asked and why
 * (`reprint_reason`) and carries a bounded `copy_number`. The permission gate
 * (`orders.reprint`) lives in the route; the audit row is written here.
 *
 * A reprint is only possible when the original job really produced paper (or
 * was in the queue when it failed) and still has its payload.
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

/** How many reprints of one original are allowed before a manager must step in. */
const MAX_REPRINTS = 5;

/** KOTs are recalled through the kitchen flow, not the receipt reprint flow. */
const REPRINTABLE_TYPES = ["receipt", "bill", "invoice", "refund", "void", "delivery", "other"];

const REPRINTABLE_STATUSES = ["completed", "failed"];

/**
 * Decide whether a reprint is allowed (pure).
 *
 * @param {object} job the original print job row
 * @param {object} [options] { priorReprints, maxReprints, copies }
 * @returns {{ allowed:boolean, errors:string[], copy_number:number, copies:number }}
 */
function planReprint(job, options = {}) {
  const errors = [];
  const priorReprints = Math.max(0, Number(options.priorReprints) || 0);
  const maxReprints = Math.max(1, Number(options.maxReprints) || MAX_REPRINTS);
  const copies = Math.max(1, Math.min(5, Number(options.copies) || 1));

  if (!job) {
    errors.push("Print job not found");
  } else {
    if (!REPRINTABLE_TYPES.includes(String(job.job_type))) {
      errors.push(`A ${job.job_type} document cannot be reprinted here`);
    }
    if (!REPRINTABLE_STATUSES.includes(String(job.status))) {
      errors.push(`Only a completed or failed print can be reprinted (this one is ${job.status})`);
    }
    if (!job.payload) {
      errors.push("The original print job has no stored payload");
    }
  }
  if (priorReprints >= maxReprints) {
    errors.push(`The reprint limit of ${maxReprints} has been reached`);
  }

  return {
    allowed: errors.length === 0,
    errors,
    copy_number: priorReprints + 1,
    copies,
  };
}

exports.reprintJobDB = async (tenantId, jobId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const reason = String(payload.reason || "").trim();
  if (!reason) {
    throw AppError.badRequest("REPRINT_REASON_REQUIRED", "A reason is required for a reprint");
  }

  const created = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM print_jobs WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [Number(jobId), tenantId]
    );
    const job = rows[0];

    const [countRows] = await conn.query(
      `SELECT COUNT(*) AS n FROM print_jobs WHERE tenant_id = ? AND reprint_of = ?`,
      [tenantId, Number(jobId)]
    );
    const priorReprints = Number(countRows[0] && countRows[0].n) || 0;

    const plan = planReprint(job, {
      priorReprints,
      maxReprints: payload.max_reprints,
      copies: payload.copies,
    });
    if (!plan.allowed) {
      const code = !job
        ? "PRINT_JOB_NOT_FOUND"
        : priorReprints >= MAX_REPRINTS
          ? "REPRINT_LIMIT_REACHED"
          : "REPRINT_NOT_ALLOWED";
      if (code === "PRINT_JOB_NOT_FOUND") {
        throw AppError.notFound(code, plan.errors.join("; "));
      }
      throw AppError.conflict(code, plan.errors.join("; "), { errors: plan.errors });
    }

    const [ins] = await conn.query(
      `INSERT INTO print_jobs
         (tenant_id, outlet_id, printer_id, station_id, job_type, status, payload, payload_encoding,
          paper_size, copies, order_id, invoice_id, max_attempts, document_data, created_by, source,
          reprint_of, reprint_reason, copy_number)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'app', ?, ?, ?)`,
      [
        tenantId,
        job.outlet_id ?? null,
        job.printer_id ?? null,
        job.station_id ?? null,
        job.job_type,
        job.payload,
        job.payload_encoding || "base64",
        Number(job.paper_size) || 80,
        plan.copies,
        job.order_id ?? null,
        job.invoice_id ?? null,
        Number(job.max_attempts) || 3,
        job.document_data || null,
        username,
        Number(jobId),
        reason.slice(0, 500),
        plan.copy_number,
      ]
    );

    const [newRows] = await conn.query(`SELECT * FROM print_jobs WHERE id = ? AND tenant_id = ?`, [
      ins.insertId,
      tenantId,
    ]);
    return { job: newRows[0], plan, original: job };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.PRINT,
        entity: "print_job",
        entity_id: created.job.id,
        summary: `Reprint #${created.plan.copy_number} of job ${created.original.id}`,
        before: { reprint_of: created.original.id, job_type: created.original.job_type },
        after: { copies: created.plan.copies },
        meta: { reason, copy_number: created.plan.copy_number },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the reprint */
  }

  events().emit("print.reprinted", {
    tenant_id: tenantId,
    original_job_id: created.original.id,
    job_id: created.job.id,
    copy_number: created.plan.copy_number,
  });

  return {
    id: created.job.id,
    reprint_of: created.original.id,
    copy_number: created.plan.copy_number,
    copies: created.plan.copies,
    job_type: created.job.job_type,
    status: created.job.status,
    reason,
  };
};

exports.listReprintsDB = async (tenantId, jobId) => {
  const { query } = pool();
  return query(
    `SELECT id, job_type, status, copies, copy_number, reprint_reason, created_by, created_at,
            printed_at, last_error
       FROM print_jobs
      WHERE tenant_id = ? AND reprint_of = ?
      ORDER BY copy_number, id`,
    [tenantId, Number(jobId)]
  );
};

exports.MAX_REPRINTS = MAX_REPRINTS;
exports.REPRINTABLE_TYPES = REPRINTABLE_TYPES;
exports.REPRINTABLE_STATUSES = REPRINTABLE_STATUSES;
exports.planReprint = planReprint;

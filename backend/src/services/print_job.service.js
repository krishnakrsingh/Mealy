/**
 * Print job queue.
 *
 * A durable queue: `queued -> printing -> completed | failed`.
 * Every job keeps an attempt counter and the last error, so a failed print is
 * retried instead of lost.
 *
 * Two consumers exist:
 *   - the print agent (a LAN box) which pulls jobs over HTTP and reports back
 *   - the browser, which picks up jobs flagged for browser printing
 *
 * The DB layer is required lazily so the pure queue helpers stay unit-testable
 * without a MySQL driver present.
 */

const crypto = require("crypto");

const { AppError } = require("../utils/errors");
const events = require("./events.service");
const money = require("../utils/money");
const formatter = require("./print_formatter.service");
const escpos = require("./escpos.service");
const transport = require("./print_transport.service");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/* Pure helpers/constants — extracted to print_job/pure.js */
const { DEFAULT_MAX_ATTEMPTS, JOB_STATUSES, PRINT_MODES, JOB_COLUMNS, resolvePrintMode, chooseDocumentSet, nextJobState, hashAgentToken, generateAgentToken, safeParse, parseAddonList } = require("./print_job/pure");

/**
 * Hard ceiling on the lifetime attempts of one print job.
 * Without a cap a job could be retried forever (each retry raised
 * `max_attempts` by DEFAULT_MAX_ATTEMPTS), spamming the printer.
 */
const MAX_TOTAL_ATTEMPTS = 10;

const MAX_RETRY_REASON_LENGTH = 500;

/**
 * Create a print job.
 * @param {number} tenantId
 * @param {object} data
 */
async function createPrintJob(tenantId, data) {
  const { query } = db();
  const payload = Buffer.isBuffer(data.payload) ? data.payload.toString("base64") : data.payload || null;
  const documentData = data.document ? JSON.stringify(data.document) : data.document_data || null;

  const result = await query(
    `INSERT INTO print_jobs
       (tenant_id, outlet_id, printer_id, station_id, job_type, status, payload, payload_encoding,
        paper_size, copies, order_id, invoice_id, max_attempts, document_data, created_by, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      data.outlet_id || null,
      data.printer_id || null,
      data.station_id || null,
      data.job_type || "receipt",
      data.status || "queued",
      payload,
      data.payload_encoding || "base64",
      Number(data.paper_size) || 80,
      Number(data.copies) || 1,
      data.order_id || null,
      data.invoice_id || null,
      Number(data.max_attempts) || DEFAULT_MAX_ATTEMPTS,
      documentData,
      data.created_by || null,
      data.source || "app",
    ]
  );

  return getPrintJob(tenantId, result.insertId);
}

/**
 * Build the token context for rendering a tenant receipt template.
 *
 * Templates authored in the admin UI use flat tokens such as {{store_name}}
 * and {{store_gstin}}, while buildOrderPayload() returns a nested document.
 * Expose both shapes so either style resolves. Values stay raw here —
 * resolveTemplate() sanitises the final text before it reaches the printer.
 *
 * @param {object} payload buildOrderPayload() output
 */
function buildReceiptTemplateContext(payload = {}) {
  const store = payload.store || {};
  const order = payload.order || {};
  return {
    ...payload,
    store_name: store.name ?? null,
    store_address: store.address ?? null,
    store_phone: store.phone ?? null,
    store_gstin: store.gstin ?? null,
    order_id: order.id ?? payload.order_id ?? null,
    token_no: order.token_no ?? order.token ?? null,
    order_date: order.date ?? null,
    customer_name: order.customer_name ?? order.customer ?? null,
    table_title: order.table_title ?? order.table ?? null,
    server_name: order.created_by ?? order.cashier ?? payload.cashier ?? null,
    outlet: order.outlet ?? payload.outlet ?? {},
    subtotal_minor: payload.subtotal_minor ?? null,
    total_minor: payload.total_minor ?? null,
    total: payload.total_minor ?? null,
    currency: payload.currency ?? null,
  };
}

/**
 * Load the tenant's default receipt template (or null).
 */
async function loadDefaultReceiptTemplate(tenantId) {
  const { queryOne } = db();
  return queryOne(
    `SELECT id, document_type, template_data, template_format, is_default, is_active,
            paper_size, copies, printer_id, print_mode
       FROM print_templates
      WHERE tenant_id = ? AND document_type = 'receipt' AND is_default = 1
      LIMIT 1`,
    [tenantId]
  );
}

/**
 * Render a default template's body against a receipt payload.
 * Returns "" when there is no template or no body.
 */
function renderReceiptTemplateBody(template, payload) {
  if (!template || !template.template_data) return "";
  // Lazy require keeps the pure queue helpers loadable on their own.
  return require("./print_template.service").renderTemplateBody(
    template.template_data,
    buildReceiptTemplateContext(payload)
  );
}

/**
 * Prepend a rendered template body to any caller supplied header.
 */
function mergePrintHeader(renderedBody, header) {
  const parts = [];
  if (renderedBody) parts.push(renderedBody);
  if (header) parts.push(header);
  return parts.length ? parts.join("\n") : undefined;
}

/**
 * Queue a KOT print for a fired batch.
 *
 * @param {number} tenantId
 * @param {object} batch batch created by kot.service
 * @param {object} [options]
 */
async function queueKotPrint(tenantId, batch, options = {}) {
  const { queryOne } = db();

  const printer = await queryOne(
    `SELECT * FROM printer_configs
      WHERE tenant_id = ? AND is_active = 1
        AND ((printer_type = 'kot' AND station_id = ?) OR (printer_type = 'receipt' AND is_default = 1))
      ORDER BY (printer_type = 'kot' AND station_id = ?) DESC
      LIMIT 1`,
    [tenantId, batch.station_id, batch.station_id]
  );

  const document = formatter.formatKot(
    {
      station: { id: batch.station_id, name: batch.station_name, code: batch.station_code },
      order: { id: batch.order_id, token_no: batch.token_no },
      batch: {
        kot_number: batch.kot_number,
        priority: batch.priority,
        sent_at: batch.sent_at,
      },
      items: (batch.items || []).map((item) => ({
        title: item.title,
        variant: item.variant_title,
        quantity: item.quantity,
        notes: item.notes,
        addons: item.addons || [],
      })),
      prep_seconds_estimate: batch.prep_seconds_total,
    },
    { width: printer ? Number(printer.char_width) || 42 : 42 }
  );

  const bytes = escpos.renderDocument(document, {
    paperSize: printer ? Number(printer.paper_size) || 80 : 80,
    charWidth: printer ? Number(printer.char_width) || undefined : undefined,
    encoding: printer ? printer.encoding || "cp437" : "cp437",
    cut: printer ? printer.cut_type || "full" : "full",
    copies: 1,
  });

  const job = await createPrintJob(tenantId, {
    printer_id: printer ? printer.id : null,
    station_id: batch.station_id,
    job_type: "kot",
    payload: bytes,
    payload_encoding: "base64",
    paper_size: printer ? Number(printer.paper_size) || 80 : 80,
    copies: 1,
    order_id: batch.order_id,
    document: document,
    document_data: JSON.stringify(document),
    created_by: options.createdBy || null,
    source: "kitchen",
  });

  // Network printers are printed straight away. Browser printers are picked up
  // by the web client, agents pull the job themselves.
  if (options.printNow !== false && printer && printer.transport === "tcp") {
    try {
      await processPrintJob(tenantId, job.id, { actor: "kitchen", timeoutMs: 5000 });
    } catch (error) {
      console.error("[print] inline KOT print failed:", error.message);
    }
  }

  return getPrintJob(tenantId, job.id);
}

/**
 * Queue a receipt / bill print.
 *
 * @param {number} tenantId
 * @param {object} payload order payload for the formatter
 * @param {object} [options]
 */
async function queueReceiptPrint(tenantId, payload, options = {}) {
  const { queryOne } = db();
  const jobType = options.job_type || "receipt";

  let printer = await queryOne(
    `SELECT * FROM printer_configs
      WHERE tenant_id = ? AND is_active = 1 AND (is_default = 1 OR printer_type = ?)
      ORDER BY is_default DESC
      LIMIT 1`,
    [tenantId, jobType === "kot" ? "kot" : "receipt"]
  );

  // The default receipt template is authoritative: its printer/paper/copies
  // and rendered body override the printer configuration when present.
  const template = jobType === "receipt" ? await loadDefaultReceiptTemplate(tenantId) : null;
  if (template && template.printer_id) {
    const templatePrinter = await queryOne(
      `SELECT * FROM printer_configs WHERE id = ? AND tenant_id = ?`,
      [template.printer_id, tenantId]
    );
    if (templatePrinter) printer = templatePrinter;
  }
  const paperSize = (template && Number(template.paper_size)) || (printer ? Number(printer.paper_size) || 80 : 80);
  const copies = Math.max(1, Number(template && template.copies) || Number(options.copies) || 1);
  const body = renderReceiptTemplateBody(template, payload);

  const document = formatter.formatReceipt(payload, {
    width: printer ? Number(printer.char_width) || 42 : 42,
    header: mergePrintHeader(body, options.header),
    footer: options.footer,
    showNotes: options.showNotes,
    showCustomerDetails: options.showCustomerDetails,
    showStoreDetails: options.showStoreDetails,
  });

  const bytes = escpos.renderDocument(document, {
    paperSize,
    charWidth: printer ? Number(printer.char_width) || undefined : undefined,
    encoding: printer ? printer.encoding || "cp437" : "cp437",
    cut: printer ? printer.cut_type || "full" : "full",
    copies,
  });

  return createPrintJob(tenantId, {
    printer_id: printer ? printer.id : null,
    job_type: jobType,
    payload: bytes,
    payload_encoding: "base64",
    paper_size: paperSize,
    copies,
    order_id: options.order_id || null,
    invoice_id: options.invoice_id || null,
    document: document,
    created_by: options.createdBy || null,
    source: options.source || "app",
  });
}

/**
 * Queue the print set of a paid / closed order, honouring the tenant's print
 * mode:
 *
 *   strip  — ONE job: receipt, then KOT1, then KOTN, partial cuts between,
 *            full cut at the end.
 *   split  — the bill as a full-cut job, then one partial-cut job per KOT.
 *   single — the bill only.
 *
 * @param {number} tenantId
 * @param {number} orderId
 * @param {object} [options]
 * @param {"strip"|"split"|"single"} [options.printMode] explicit override
 * @param {boolean} [options.print=true] queue the jobs
 * @param {boolean} [options.processNow=true] run tcp jobs inline
 */
async function queueOrderPrint(tenantId, orderId, options = {}) {
  const { queryOne, query } = db();

  const payload = await buildOrderPayload(tenantId, orderId);

  let printer = await queryOne(
    `SELECT * FROM printer_configs
      WHERE tenant_id = ? AND is_active = 1 AND printer_type = 'receipt'
      ORDER BY is_default DESC, id ASC
      LIMIT 1`,
    [tenantId]
  );

  // The default receipt template is authoritative: its printer, paper size,
  // copies and (critically) its rendered body drive the printed output.
  const template = await loadDefaultReceiptTemplate(tenantId);
  if (template && template.printer_id) {
    const templatePrinter = await queryOne(
      `SELECT * FROM printer_configs WHERE id = ? AND tenant_id = ?`,
      [template.printer_id, tenantId]
    );
    if (templatePrinter) printer = templatePrinter;
  }
  const templateMode = template ? template.print_mode : null;
  const paperSize = (template && Number(template.paper_size)) || (printer ? Number(printer.paper_size) || 80 : 80);
  const copies = Math.max(1, Number(template && template.copies) || 1);
  const body = renderReceiptTemplateBody(template, payload);

  const printMode = resolvePrintMode({
    override: options.printMode,
    templateMode,
    printerMode: printer ? printer.print_mode : null,
  });

  const kotBatches = await query(
    `SELECT kb.id, kb.station_id, kb.kot_number, kb.priority, kb.sent_at, kb.item_count,
            ks.name AS station_name, ks.code AS station_code
       FROM kot_batches kb
       JOIN kitchen_stations ks ON ks.id = kb.station_id AND ks.tenant_id = kb.tenant_id
      WHERE kb.tenant_id = ? AND kb.order_id = ? AND kb.status <> 'cancelled'
      ORDER BY kb.id ASC`,
    [tenantId, orderId]
  );

  const kotDocs = [];
  for (const batch of kotBatches) {
    const items = await query(
      `SELECT title, variant_title, quantity, notes, addons
         FROM kot_batch_items
        WHERE tenant_id = ? AND batch_id = ?
        ORDER BY id ASC`,
      [tenantId, batch.id]
    );
    kotDocs.push(
      formatter.formatKot(
        {
          station: { id: batch.station_id, name: batch.station_name, code: batch.station_code },
          order: { id: orderId },
          batch: { kot_number: batch.kot_number, priority: batch.priority, sent_at: batch.sent_at },
          items: items.map((item) => ({
            title: item.title,
            variant: item.variant_title,
            quantity: item.quantity,
            notes: item.notes,
            addons: safeParse(item.addons) || [],
          })),
        },
        { width: printer ? Number(printer.char_width) || 42 : 42 }
      )
    );
  }

  const width = printer ? Number(printer.char_width) || 42 : 42;
  const receiptDoc = formatter.formatReceipt(payload, {
    width,
    header: mergePrintHeader(body, options.header),
    footer: options.footer,
    showNotes: options.showNotes,
    showCustomerDetails: options.showCustomerDetails,
    showStoreDetails: options.showStoreDetails,
  });

  const chosen = chooseDocumentSet(printMode, receiptDoc, kotDocs);
  const renderOptions = {
    paperSize,
    charWidth: printer ? Number(printer.char_width) || undefined : undefined,
    encoding: printer ? printer.encoding || "cp437" : "cp437",
    copies,
  };

  const jobs = [];
  if (chosen.strip) {
    const bytes = escpos.renderStripDocument(chosen.documents, renderOptions);
    jobs.push(
      await createPrintJob(tenantId, {
        printer_id: printer ? printer.id : null,
        order_id: orderId,
        job_type: "receipt",
        payload: bytes,
        payload_encoding: "base64",
        paper_size: renderOptions.paperSize,
        copies,
        document: receiptDoc,
        created_by: options.createdBy || null,
        source: options.source || "app",
      })
    );
  } else if (chosen.mode === "single") {
    const bytes = escpos.renderDocument(receiptDoc, { ...renderOptions, cut: printer ? printer.cut_type || "full" : "full" });
    jobs.push(
      await createPrintJob(tenantId, {
        printer_id: printer ? printer.id : null,
        order_id: orderId,
        job_type: "receipt",
        payload: bytes,
        payload_encoding: "base64",
        paper_size: renderOptions.paperSize,
        copies,
        document: receiptDoc,
        created_by: options.createdBy || null,
        source: options.source || "app",
      })
    );
  } else {
    const buffers = escpos.renderSplitDocuments(chosen.documents, renderOptions);
    for (let i = 0; i < buffers.length; i += 1) {
      const doc = chosen.documents[i];
      jobs.push(
        await createPrintJob(tenantId, {
          printer_id: printer ? printer.id : null,
          order_id: orderId,
          job_type: i === 0 ? "receipt" : "kot",
          payload: buffers[i],
          payload_encoding: "base64",
          paper_size: renderOptions.paperSize,
          copies,
          document: doc,
          created_by: options.createdBy || null,
          source: options.source || "app",
        })
      );
    }
  }

  if (options.processNow !== false && printer && printer.transport === "tcp") {
    for (const job of jobs) {
      try {
        await processPrintJob(tenantId, job.id, { actor: "app", timeoutMs: 5000 });
      } catch (error) {
        console.error("[print] inline order print failed:", error.message);
      }
    }
  }

  return { print_mode: chosen.mode, jobs };
}

/**
 * List print jobs.
 */
async function listPrintJobs(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  const clauses = ["tenant_id = ?"];

  if (filters.status) {
    const statuses = (Array.isArray(filters.status) ? filters.status : [filters.status]).filter((status) =>
      JOB_STATUSES.includes(status)
    );
    if (statuses.length) {
      clauses.push(`status IN (${statuses.map(() => "?").join(",")})`);
      params.push(...statuses);
    }
  }
  if (filters.job_type) {
    clauses.push("job_type = ?");
    params.push(filters.job_type);
  }
  if (filters.printer_id) {
    clauses.push("printer_id = ?");
    params.push(filters.printer_id);
  }
  if (filters.from) {
    clauses.push("created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    clauses.push("created_at <= ?");
    params.push(filters.to);
  }

  const limit = Math.min(Number(filters.limit) || 50, 200);
  params.push(limit);

  const rows = await query(
    `SELECT ${JOB_COLUMNS} FROM print_jobs WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ?`,
    params
  );
  return rows.map((row) => ({ ...row, attempts: Number(row.attempts) || 0 }));
}

/**
 * Fetch one print job.
 */
async function getPrintJob(tenantId, jobId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT ${JOB_COLUMNS} FROM print_jobs WHERE id = ? AND tenant_id = ?`,
    [jobId, tenantId]
  );
  if (!row) throw AppError.notFound("PRINT_JOB_NOT_FOUND", "Print job not found");
  return { ...row, attempts: Number(row.attempts) || 0 };
}

/**
 * Process a print job: claim it, hand the bytes to the transport, record the
 * outcome (including failures, so the job can be retried).
 *
 * @param {number} tenantId
 * @param {number} jobId
 * @param {object} [options]
 * @param {string} [options.actor]
 */
async function processPrintJob(tenantId, jobId, options = {}) {
  const { withTransaction } = db();

  const claimed = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT ${JOB_COLUMNS} FROM print_jobs WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [jobId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("PRINT_JOB_NOT_FOUND", "Print job not found");
    const job = rows[0];
    if (job.status === "completed") return { job, skip: true };

    await conn.query(
      `UPDATE print_jobs SET status = 'printing', claimed_by = ?, claimed_at = NOW(), attempts = attempts + 1
        WHERE id = ? AND tenant_id = ?`,
      [options.actor || "server", jobId, tenantId]
    );
    return { job: { ...job, attempts: (Number(job.attempts) || 0) + 1 }, skip: false };
  });

  if (claimed.skip) {
    return { job: claimed.job, result: { ok: true, status: "already_completed" } };
  }

  const job = claimed.job;
  const printer = job.printer_id
    ? await (async () => {
        const { queryOne } = db();
        return queryOne(`SELECT * FROM printer_configs WHERE id = ? AND tenant_id = ?`, [job.printer_id, tenantId]);
      })()
    : null;

  const buffer = job.payload ? Buffer.from(job.payload, "base64") : Buffer.alloc(0);
  const result = await transport.sendToPrinter({
    transport: printer ? printer.transport : "browser",
    buffer,
    printer,
    jobId: job.id,
    timeoutMs: options.timeoutMs,
  });

  const outcome = nextJobState(job, {
    ok: result.ok,
    error: result.ok ? null : result.error || "Print failed",
    maxAttempts: job.max_attempts,
    // The attempt was already counted when the job was claimed.
    countAttempt: false,
  });

  await applyJobOutcome(tenantId, job.id, outcome, printer);

  if (!result.ok) {
    events.emit("print.job.failed", {
      tenant_id: tenantId,
      job_id: job.id,
      job_type: job.job_type,
      attempts: outcome.attempts,
      error: outcome.last_error,
      transport: result.transport,
      status: outcome.status,
    });
  }

  return { job: { ...job, ...outcome }, result };
}

/**
 * Write the outcome of a print attempt (job + printer status).
 */
async function applyJobOutcome(tenantId, jobId, outcome, printer) {
  const { query } = db();
  // Guard the terminal `completed` state: a late/duplicate outcome must not
  // flip a finished job back to queued/failed (which would print it again).
  await query(
    `UPDATE print_jobs
        SET status = ?, attempts = ?, last_error = ?, printed_at = ?, next_retry_at = ?
      WHERE id = ? AND tenant_id = ? AND status <> 'completed'`,
    [
      outcome.status,
      outcome.attempts,
      outcome.last_error,
      outcome.printed_at,
      outcome.next_retry_at,
      jobId,
      tenantId,
    ]
  );

  if (!printer) return;
  await query(
    `UPDATE printer_configs
        SET last_status = ?, last_error = ?, last_checked_at = NOW(), last_printed_at = ?
      WHERE id = ? AND tenant_id = ?`,
    [
      outcome.status,
      outcome.last_error,
      outcome.status === "completed" ? new Date() : printer.last_printed_at || null,
      printer.id,
      tenantId,
    ]
  );
}

/**
 * Normalise the retry options (string reason or `{ reason }` object).
 * @param {string|object|undefined} options
 * @returns {{ reason: string }}
 */
function normaliseRetryOptions(options) {
  if (typeof options === "string") return { reason: options };
  if (options && typeof options === "object") return { reason: options.reason };
  return { reason: "" };
}

/**
 * Put a failed / queued job back in the queue.
 *
 * A reason is required (audit), the attempt budget is capped at
 * MAX_TOTAL_ATTEMPTS, and a completed/cancelled job cannot be flipped back
 * to queued. The row is locked with `SELECT ... FOR UPDATE` so concurrent
 * retries cannot race.
 *
 * @param {number} tenantId
 * @param {number} jobId
 * @param {*} [options] reason string or `{ reason }` object
 */
async function retryPrintJob(tenantId, jobId, options) {
  const reason = String(normaliseRetryOptions(options).reason || "").trim();
  if (!reason) {
    throw AppError.badRequest("RETRY_REASON_REQUIRED", "A reason is required to retry a print job");
  }
  if (reason.length > MAX_RETRY_REASON_LENGTH) {
    throw AppError.badRequest(
      "RETRY_REASON_TOO_LONG",
      `A reason must be at most ${MAX_RETRY_REASON_LENGTH} characters`
    );
  }

  const { withTransaction } = db();

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT ${JOB_COLUMNS} FROM print_jobs WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [jobId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("PRINT_JOB_NOT_FOUND", "Print job not found");
    const job = rows[0];

    if (job.status === "printing") {
      throw AppError.conflict("PRINT_JOB_BUSY", "The print job is already being processed");
    }
    if (job.status === "completed" || job.status === "cancelled") {
      throw AppError.conflict(
        "PRINT_JOB_NOT_RETRYABLE",
        `A ${job.status} print job cannot be retried`
      );
    }

    const attempts = Number(job.attempts) || 0;
    if (attempts >= MAX_TOTAL_ATTEMPTS) {
      throw AppError.conflict(
        "PRINT_JOB_RETRY_LIMIT",
        `The print job has reached the maximum of ${MAX_TOTAL_ATTEMPTS} attempts`
      );
    }

    const nextMaxAttempts = Math.min(attempts + DEFAULT_MAX_ATTEMPTS, MAX_TOTAL_ATTEMPTS);

    const [result] = await conn.query(
      `UPDATE print_jobs
          SET status = 'queued', last_error = NULL, next_retry_at = NULL, max_attempts = ?
        WHERE id = ? AND tenant_id = ? AND status IN ('queued', 'failed')`,
      [nextMaxAttempts, jobId, tenantId]
    );
    if (result && typeof result.affectedRows === "number" && result.affectedRows === 0) {
      throw AppError.conflict("PRINT_JOB_NOT_RETRYABLE", "The print job cannot be retried");
    }
  });

  return getPrintJob(tenantId, jobId);
}

/**
 * Cancel a print job.
 */
async function cancelPrintJob(tenantId, jobId) {
  const { query } = db();
  const result = await query(
    `UPDATE print_jobs SET status = 'cancelled' WHERE id = ? AND tenant_id = ? AND status IN ('queued','failed')`,
    [jobId, tenantId]
  );
  if (!result.affectedRows) throw AppError.notFound("PRINT_JOB_NOT_FOUND", "Print job not found");
  return getPrintJob(tenantId, jobId);
}

/**
 * Claim the next queued job for an agent (row locked, oldest first).
 * @param {number} tenantId
 * @param {object} [options]
 * @param {number} [options.agentId]
 * @param {number} [options.printerId]
 */
async function claimNextJob(tenantId, options = {}) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const params = [tenantId];
    let sql = `SELECT ${JOB_COLUMNS} FROM print_jobs WHERE tenant_id = ? AND status = 'queued'`;
    if (options.printerId) {
      sql += " AND printer_id = ?";
      params.push(options.printerId);
    }
    sql += " ORDER BY id ASC LIMIT 1 FOR UPDATE";

    const [rows] = await conn.query(sql, params);
    if (!rows.length) return null;
    const job = rows[0];

    await conn.query(
      `UPDATE print_jobs
          SET status = 'printing', agent_id = ?, claimed_by = ?, claimed_at = NOW(), attempts = attempts + 1
        WHERE id = ? AND tenant_id = ?`,
      [options.agentId || null, options.agentId ? `agent:${options.agentId}` : "agent", job.id, tenantId]
    );

    return {
      ...job,
      attempts: (Number(job.attempts) || 0) + 1,
      status: "printing",
      payload_base64: job.payload,
      payload: undefined,
    };
  });
}

/**
 * An agent reports the outcome of a job it claimed.
 *
 * The row is locked with `SELECT ... FOR UPDATE`. A job that is already
 * `completed` is terminal: a duplicate or late failure report returns it
 * unchanged instead of flipping it back to `queued`/`failed` and causing a
 * duplicate print. The UPDATE is additionally guarded with
 * `status <> 'completed'` as defence in depth.
 */
async function completePrintJob(tenantId, jobId, options = {}) {
  const { withTransaction } = db();

  const outcome = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT ${JOB_COLUMNS} FROM print_jobs WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [jobId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("PRINT_JOB_NOT_FOUND", "Print job not found");
    const job = rows[0];

    if (job.status === "completed") {
      // Idempotent no-op: never regress a finished job.
      return { job, nextOutcome: null };
    }
    if (job.status === "cancelled") {
      throw AppError.conflict("PRINT_JOB_NOT_RETRYABLE", "A cancelled print job cannot be completed");
    }

    const nextOutcome = nextJobState(job, {
      ok: options.success !== false,
      error: options.error || null,
      maxAttempts: options.maxAttempts || job.max_attempts,
      // The attempt was already counted when the job was claimed.
      countAttempt: false,
    });

    const [result] = await conn.query(
      `UPDATE print_jobs
          SET status = ?, attempts = ?, last_error = ?, printed_at = ?, next_retry_at = ?
        WHERE id = ? AND tenant_id = ? AND status <> 'completed'`,
      [
        nextOutcome.status,
        nextOutcome.attempts,
        nextOutcome.last_error,
        nextOutcome.printed_at,
        nextOutcome.next_retry_at,
        jobId,
        tenantId,
      ]
    );
    if (result && typeof result.affectedRows === "number" && result.affectedRows === 0) {
      // Lost the race to a concurrent completion: treat as already done.
      return { job, nextOutcome: null };
    }

    return { job, nextOutcome };
  });

  if (outcome.nextOutcome && outcome.nextOutcome.status === "failed") {
    events.emit("print.job.failed", {
      tenant_id: tenantId,
      job_id: outcome.job.id,
      job_type: outcome.job.job_type,
      attempts: outcome.nextOutcome.attempts,
      error: outcome.nextOutcome.last_error,
      status: outcome.nextOutcome.status,
    });
  }

  return getPrintJob(tenantId, jobId);
}

/**
 * Jobs waiting to be printed by the browser.
 *
 * The SELECT and the claiming UPDATE run inside one transaction with
 * `SELECT ... FOR UPDATE`, so two browsers polling at the same time cannot
 * claim the same job (the old SELECT-then-UPDATE without locking allowed
 * duplicate delivery). The UPDATE additionally guards on `status = 'queued'`.
 */
async function pickBrowserJobs(tenantId, options = {}) {
  const { withTransaction } = db();
  const limit = Math.min(Number(options.limit) || 5, 20);

  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT ${JOB_COLUMNS}
         FROM print_jobs
        WHERE tenant_id = ? AND status = 'queued'
          AND (printer_id IS NULL OR printer_id IN (
                SELECT id FROM printer_configs WHERE tenant_id = ? AND transport = 'browser'))
        ORDER BY id ASC
        LIMIT ? FOR UPDATE`,
      [tenantId, tenantId, limit]
    );

    if (!rows.length) return [];

    await conn.query(
      `UPDATE print_jobs
          SET browser_picked_at = NOW(), status = 'printing', claimed_by = 'browser',
              claimed_at = NOW(), attempts = attempts + 1
        WHERE tenant_id = ? AND status = 'queued' AND id IN (${rows.map(() => "?").join(",")})`,
      [tenantId, ...rows.map((row) => row.id)]
    );

    return rows.map((row) => ({
      ...row,
      payload_base64: row.payload,
      document: row.document_data ? safeParse(row.document_data) : null,
    }));
  });
}

/**
 * Mark a browser-printed job as done.
 */
async function completeBrowserJob(tenantId, jobId, options = {}) {
  return completePrintJob(tenantId, jobId, { success: options.success !== false, error: options.error });
}

const { createAgent, listAgents, disableAgent, heartbeatAgent, verifyAgentToken, resolveAgentByToken } = require("./print_job/agents");
const { buildOrderPayload } = require("./print_job/payload");

module.exports = {
  DEFAULT_MAX_ATTEMPTS,
  MAX_TOTAL_ATTEMPTS,
  MAX_RETRY_REASON_LENGTH,
  JOB_STATUSES,
  PRINT_MODES,
  nextJobState,
  hashAgentToken,
  generateAgentToken,
  resolvePrintMode,
  chooseDocumentSet,
  createPrintJob,
  buildOrderPayload,
  queueKotPrint,
  queueReceiptPrint,
  queueOrderPrint,
  listPrintJobs,
  getPrintJob,
  processPrintJob,
  retryPrintJob,
  cancelPrintJob,
  claimNextJob,
  completePrintJob,
  pickBrowserJobs,
  completeBrowserJob,
  createAgent,
  listAgents,
  disableAgent,
  heartbeatAgent,
  verifyAgentToken,
  resolveAgentByToken,
};

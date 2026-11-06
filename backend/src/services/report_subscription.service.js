/**
 * Scheduled report digests.
 *
 * A subscription says "mail this report to this address, every day / week /
 * month". The scheduler job walks the subscriptions, decides which ones are
 * due, builds the report envelope, renders it to HTML and mails it.
 *
 * The decision logic is pure so it can be unit tested without a database.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const scheduler = require("../jobs/scheduler");
const reports = require("./reports.service");
const channels = require("./notification_channel.service");
const notifications = require("./notification.service");

/** Supported frequencies. */
const FREQUENCIES = ["daily", "weekly", "monthly"];

/** The report date-range type used for each frequency. */
const REPORT_TYPE_BY_FREQUENCY = {
  daily: "yesterday",
  weekly: "last_7days",
  monthly: "last_month",
};

/** Name of the scheduler job that sends the digests. */
const JOB_NAME = "report-digests";

/**
 * Parse a `TIME` column ("07:30:00") into minutes since midnight.
 * @param {string} time
 * @returns {number}
 */
function parseTimeToMinutes(time) {
  if (!time) return 0;
  const parts = String(time).split(":");
  const hours = Number(parts[0] || 0);
  const minutes = Number(parts[1] || 0);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
  return hours * 60 + minutes;
}

/**
 * Is a subscription due right now?
 *
 * @param {object} subscription
 * @param {Date} [now]
 * @returns {boolean}
 */
function isSubscriptionDue(subscription, now = new Date()) {
  if (!subscription || Number(subscription.is_active) !== 1) return false;

  const frequency = subscription.frequency;
  const sendMinutes = parseTimeToMinutes(subscription.send_time);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  if (currentMinutes < sendMinutes) return false;

  const lastSent = subscription.last_sent_at ? new Date(subscription.last_sent_at) : null;

  if (frequency === "daily") {
    if (!lastSent) return true;
    return lastSent.getFullYear() !== now.getFullYear()
      || lastSent.getMonth() !== now.getMonth()
      || lastSent.getDate() !== now.getDate();
  }

  if (frequency === "weekly") {
    const weekday = subscription.weekday === null || subscription.weekday === undefined ? 1 : Number(subscription.weekday);
    if (now.getDay() !== weekday) return false;
    if (!lastSent) return true;
    const daysSince = Math.floor((now.getTime() - lastSent.getTime()) / 86400000);
    return daysSince >= 7;
  }

  if (frequency === "monthly") {
    const dayOfMonth =
      subscription.day_of_month === null || subscription.day_of_month === undefined
        ? 1
        : Number(subscription.day_of_month);
    if (now.getDate() !== dayOfMonth) return false;
    if (!lastSent) return true;
    return (
      lastSent.getFullYear() !== now.getFullYear() || lastSent.getMonth() !== now.getMonth()
    );
  }

  return false;
}

/**
 * The report ids a subscription covers. An empty list means "the default set".
 * @param {object} subscription
 * @returns {string[]}
 */
function resolveReportIds(subscription) {
  const raw = subscription.report_ids;
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : String(raw)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
  return list;
}

/**
 * Escape a value for HTML output.
 * @param {*} value
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render a report envelope as a HTML digest.
 *
 * @param {object} report
 * @returns {string}
 */
function renderReportHtml(report) {
  const summary = (report.summary || [])
    .map(
      (item) =>
        `<tr><td style="padding:6px 12px;color:#4a5a4a;">${escapeHtml(item.label)}</td>` +
        `<td style="padding:6px 12px;font-weight:700;text-align:right;">${escapeHtml(item.value)}</td></tr>`
    )
    .join("");

  const tables = (report.tables || [])
    .map((table) => {
      const head = (table.columns || [])
        .map((column) => `<th style="padding:6px 10px;border-bottom:1px solid #dce7db;text-align:left;">${escapeHtml(column.label)}</th>`)
        .join("");
      const body = (table.rows || [])
        .slice(0, 100)
        .map(
          (row) =>
            `<tr>${(table.columns || [])
              .map((column) => `<td style="padding:5px 10px;border-bottom:1px solid #eef3ec;">${escapeHtml(row[column.key])}</td>`)
              .join("")}</tr>`
        )
        .join("");
      return `<h3 style="margin:18px 0 6px;font-size:14px;">${escapeHtml(table.title)}</h3>
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="8">No data</td></tr>`}</tbody>
        </table>`;
    })
    .join("");

  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#243922;">
  <h2 style="margin:0 0 4px;">${escapeHtml(report.title)}</h2>
  <p style="margin:0 0 12px;color:#6b7a6b;font-size:12px;">
    ${escapeHtml(report.store?.name || "RestroPro")} — ${escapeHtml(
    report.dateRange?.type || ""
  )} — currency ${escapeHtml(report.currency || "")}
  </p>
  ${summary ? `<table style="border-collapse:collapse;font-size:13px;">${summary}</table>` : ""}
  ${tables}
  <p style="margin-top:24px;font-size:11px;color:#8a9a8a;">Generated by RestroPro scheduled reports.</p>
</div>`;
}

/**
 * Render a report envelope as plain text.
 * @param {object} report
 * @returns {string}
 */
function renderReportText(report) {
  const lines = [];
  lines.push(report.title || "Report");
  lines.push(`${report.store?.name || "RestroPro"} — ${report.dateRange?.type || ""}`);
  lines.push("");

  for (const item of report.summary || []) {
    lines.push(`${item.label}: ${item.value}`);
  }

  for (const table of report.tables || []) {
    lines.push("");
    lines.push(table.title);
    lines.push((table.columns || []).map((column) => column.label).join(" | "));
    for (const row of (table.rows || []).slice(0, 100)) {
      lines.push((table.columns || []).map((column) => row[column.key]).join(" | "));
    }
  }

  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* CRUD                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the subscriptions of a tenant.
 * @param {number} tenantId
 */
async function listSubscriptions(tenantId) {
  return query(
    `SELECT id, recipient_email, report_ids, frequency, send_time, weekday, day_of_month,
            is_active, last_sent_at, created_at
       FROM report_subscriptions
      WHERE tenant_id = ?
      ORDER BY id DESC`,
    [tenantId]
  );
}

/**
 * Get one subscription.
 * @param {number} tenantId
 * @param {number} id
 */
async function getSubscription(tenantId, id) {
  const row = await queryOne(
    `SELECT id, recipient_email, report_ids, frequency, send_time, weekday, day_of_month,
            is_active, last_sent_at, created_at
       FROM report_subscriptions
      WHERE tenant_id = ? AND id = ?`,
    [tenantId, id]
  );
  if (!row) throw AppError.notFound("SUBSCRIPTION_NOT_FOUND", "Report subscription not found");
  return row;
}

/**
 * Create a subscription.
 * @param {number} tenantId
 * @param {object} data
 */
async function createSubscription(tenantId, data) {
  const frequency = FREQUENCIES.includes(data.frequency) ? data.frequency : "daily";
  const reportIds = Array.isArray(data.report_ids)
    ? data.report_ids.join(",")
    : data.report_ids || null;

  const result = await query(
    `INSERT INTO report_subscriptions
       (tenant_id, recipient_email, report_ids, frequency, send_time, weekday, day_of_month, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      String(data.recipient_email || "").trim(),
      reportIds,
      frequency,
      data.send_time || "07:00:00",
      data.weekday === undefined || data.weekday === null ? null : Number(data.weekday),
      data.day_of_month === undefined || data.day_of_month === null ? null : Number(data.day_of_month),
      data.is_active === false || data.is_active === 0 ? 0 : 1,
    ]
  );

  return getSubscription(tenantId, result.insertId);
}

/**
 * Update a subscription.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} data
 */
async function updateSubscription(tenantId, id, data) {
  const existing = await getSubscription(tenantId, id);

  await query(
    `UPDATE report_subscriptions
        SET recipient_email = ?, report_ids = ?, frequency = ?, send_time = ?,
            weekday = ?, day_of_month = ?, is_active = ?
      WHERE tenant_id = ? AND id = ?`,
    [
      data.recipient_email !== undefined ? String(data.recipient_email).trim() : existing.recipient_email,
      data.report_ids !== undefined
        ? Array.isArray(data.report_ids)
          ? data.report_ids.join(",")
          : data.report_ids || null
        : existing.report_ids,
      data.frequency !== undefined && FREQUENCIES.includes(data.frequency) ? data.frequency : existing.frequency,
      data.send_time !== undefined ? data.send_time : existing.send_time,
      data.weekday !== undefined ? (data.weekday === null ? null : Number(data.weekday)) : existing.weekday,
      data.day_of_month !== undefined
        ? data.day_of_month === null
          ? null
          : Number(data.day_of_month)
        : existing.day_of_month,
      data.is_active === undefined ? existing.is_active : data.is_active ? 1 : 0,
      tenantId,
      id,
    ]
  );

  return getSubscription(tenantId, id);
}

/**
 * Delete a subscription.
 * @param {number} tenantId
 * @param {number} id
 */
async function deleteSubscription(tenantId, id) {
  await getSubscription(tenantId, id);
  await query("DELETE FROM report_subscriptions WHERE tenant_id = ? AND id = ?", [tenantId, id]);
  return { deleted: true, id };
}

/* -------------------------------------------------------------------------- */
/* Digest job                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The default set of reports a digest carries when the subscription does not
 * name any.
 */
const DEFAULT_DIGEST_REPORTS = ["sales-summary", "payment-summary", "daily-close"];

/**
 * Build and send the digest of one subscription.
 *
 * @param {number} tenantId
 * @param {object} subscription
 * @param {Date} [now]
 * @returns {Promise<object>} a delivery report
 */
async function sendSubscriptionDigest(tenantId, subscription, now = new Date()) {
  const reportIds = resolveReportIds(subscription);
  const wanted = reportIds.length ? reportIds : DEFAULT_DIGEST_REPORTS;
  const type = REPORT_TYPE_BY_FREQUENCY[subscription.frequency] || "yesterday";

  const sections = [];
  for (const reportId of wanted) {
    try {
      const report = await reports.getReportByIdDB(reportId, type, null, null, tenantId);
      sections.push(report);
    } catch (error) {
      console.error(`[report-digests] could not build "${reportId}":`, error.message);
    }
  }

  if (!sections.length) {
    await recordDigestRun(tenantId, subscription, type, wanted, "failed", "No report could be built");
    return { subscriptionId: subscription.id, status: "failed", sent: 0, reports: [] };
  }

  const subject = `RestroPro report digest — ${subscription.frequency} — ${now.toISOString().slice(0, 10)}`;
  const html = sections.map(renderReportHtml).join("<hr style='border:none;border-top:1px solid #dce7db;margin:24px 0;' />");
  const text = sections.map(renderReportText).join("\n\n------------------------------\n\n");

  const delivery = await channels.dispatch({
    tenantId,
    channel: "email",
    to: subscription.recipient_email,
    subject,
    body: text,
    html,
    meta: { subscriptionId: subscription.id, reportIds: wanted },
  });

  await notifications.writeLog(tenantId, {
    channel: "email",
    eventKey: "report.digest",
    recipient: subscription.recipient_email,
    destination: subscription.recipient_email,
    status: delivery.status,
    provider: delivery.provider,
    providerMessageId: delivery.providerMessageId,
    error: delivery.error,
    cost: delivery.cost,
    subscriptionId: subscription.id,
    meta: delivery.meta,
  });

  if (delivery.status === channels.STATUS.SENT || delivery.status === channels.STATUS.DELIVERED) {
    await query("UPDATE report_subscriptions SET last_sent_at = NOW() WHERE tenant_id = ? AND id = ?", [
      tenantId,
      subscription.id,
    ]);
    await recordDigestRun(tenantId, subscription, type, wanted, "success", null);
    return { subscriptionId: subscription.id, status: "sent", sent: 1, reports: wanted };
  }

  await recordDigestRun(tenantId, subscription, type, wanted, "failed", delivery.error || "DELIVERY_FAILED");
  return { subscriptionId: subscription.id, status: "failed", sent: 0, reports: wanted, error: delivery.error };
}

/**
 * Persist the outcome of a digest run.
 */
async function recordDigestRun(tenantId, subscription, type, reportIds, status, errorMessage) {
  try {
    await query(
      `INSERT INTO report_digest_runs
         (tenant_id, subscription_id, frequency, period_start, period_end, report_ids, recipient_email, status, error_message, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        subscription.id,
        subscription.frequency,
        null,
        null,
        (reportIds || []).join(","),
        subscription.recipient_email,
        status,
        errorMessage || null,
        status === "success" ? new Date() : null,
      ]
    );
  } catch (error) {
    console.error("[report-digests] could not record the run:", error.message);
  }
}

/**
 * The scheduler job handler: send every digest that is due.
 *
 * @returns {Promise<{processed:number, sent:number, failed:number}>}
 */
async function runReportDigests(options = {}) {
  const now = options.now || new Date();
  const rows = await query(
    `SELECT DISTINCT tenant_id FROM report_subscriptions WHERE is_active = 1`
  );

  const summary = { processed: 0, sent: 0, failed: 0, skipped: 0 };

  for (const { tenant_id: tenantId } of rows) {
    const subscriptions = await query(
      `SELECT id, recipient_email, report_ids, frequency, send_time, weekday, day_of_month, is_active, last_sent_at
         FROM report_subscriptions
        WHERE tenant_id = ? AND is_active = 1`,
      [tenantId]
    );

    for (const subscription of subscriptions) {
      if (!isSubscriptionDue(subscription, now)) {
        summary.skipped += 1;
        continue;
      }
      summary.processed += 1;
      try {
        const result = await sendSubscriptionDigest(tenantId, subscription, now);
        if (result.status === "sent") summary.sent += 1;
        else summary.failed += 1;
      } catch (error) {
        summary.failed += 1;
        console.error("[report-digests] digest failed:", error.message);
      }
    }
  }

  return summary;
}

let jobRegistered = false;

/**
 * Register the digest job with the scheduler.
 *
 * The scheduler itself is started lazily by the first caller so the job runs
 * even when the process bootstrap does not start it (the app bootstrap is
 * owned by another workstream). The same pattern is used by the guest session
 * expiry job.
 */
function registerDigestJob() {
  if (jobRegistered) return JOB_NAME;
  jobRegistered = true;

  scheduler.register(JOB_NAME, {
    everyMs: 15 * 60 * 1000,
    handler: async () => runReportDigests(),
    runOnStart: false,
  });

  if (!global.__reportDigestTimer && process.env.NODE_ENV !== "test") {
    const timer = setInterval(() => {
      scheduler.runOnce(JOB_NAME);
    }, 15 * 60 * 1000);
    if (typeof timer.unref === "function") timer.unref();
    global.__reportDigestTimer = timer;
  }

  return JOB_NAME;
}

// Register on load so a booted API schedules the digests without extra wiring.
registerDigestJob();

module.exports = {
  FREQUENCIES,
  REPORT_TYPE_BY_FREQUENCY,
  DEFAULT_DIGEST_REPORTS,
  JOB_NAME,
  parseTimeToMinutes,
  isSubscriptionDue,
  resolveReportIds,
  renderReportHtml,
  renderReportText,
  listSubscriptions,
  getSubscription,
  createSubscription,
  updateSubscription,
  deleteSubscription,
  sendSubscriptionDigest,
  runReportDigests,
  registerDigestJob,
};

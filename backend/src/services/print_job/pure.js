/**
 * Print job pure helpers/constants - extracted verbatim, no DB access.
 */
const crypto = require("crypto");

const DEFAULT_MAX_ATTEMPTS = 3;
const JOB_STATUSES = ["queued", "printing", "completed", "failed", "cancelled"];
const PRINT_MODES = ["strip", "split", "single"];

const JOB_COLUMNS = `
  id, tenant_id, outlet_id, printer_id, station_id, job_type, status, payload, payload_encoding,
  paper_size, copies, order_id, invoice_id, attempts, max_attempts, last_error, printed_at,
  next_retry_at, claimed_by, claimed_at, agent_id, browser_picked_at, source, document_data,
  created_by, created_at, updated_at
`;

/**
 * Pure: resolve the effective print mode.
 * Precedence: explicit override > print template print_mode > printer
 * print_mode column > tenant default ("split").
 *
 * @param {object} [resolution] { templateMode, printerMode, override }
 * @returns {"strip"|"split"|"single"}
 */
function resolvePrintMode(resolution = {}) {
  const candidates = [resolution.override, resolution.templateMode, resolution.printerMode];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === "") continue;
    const mode = String(candidate).toLowerCase();
    if (PRINT_MODES.includes(mode)) return mode;
  }
  return "split";
}

/**
 * Pure: choose the document set for a print mode.
 *
 * @param {"strip"|"split"|"single"} printMode
 * @param {object} receiptDoc structured receipt document
 * @param {Array<object>} kotDocs structured KOT documents
 * @returns {{mode: string, documents: Array<object>, strip: boolean, includeKots: boolean}}
 */
function chooseDocumentSet(printMode, receiptDoc, kotDocs = []) {
  const mode = PRINT_MODES.includes(printMode) ? printMode : "split";
  const kots = Array.isArray(kotDocs) ? kotDocs.filter(Boolean) : [];

  if (mode === "strip") {
    return { mode, documents: [receiptDoc, ...kots], strip: true, includeKots: true };
  }
  if (mode === "single") {
    return { mode, documents: [receiptDoc], strip: false, includeKots: false };
  }
  return { mode: "split", documents: [receiptDoc, ...kots], strip: false, includeKots: true };
}

/**
 * Pure: the next state of a print job after an attempt.
 *
 * @param {object} job current job row
 * @param {object} outcome
 * @param {boolean} outcome.ok did the print succeed
 * @param {string} [outcome.error] error message
 * @param {Date} [outcome.now]
 * @param {number} [outcome.maxAttempts]
 * @param {boolean} [outcome.countAttempt=true] false when the attempt was already
 *        counted when the job was claimed
 * @returns {{status: string, attempts: number, last_error: string|null, printed_at: any, next_retry_at: any}}
 */
function nextJobState(job, outcome = {}) {
  const current = job || {};
  const counted = Number(current.attempts) || 0;
  const attempts = outcome.countAttempt === false ? counted : counted + 1;
  const maxAttempts = Number(
    outcome.maxAttempts || current.max_attempts || DEFAULT_MAX_ATTEMPTS
  );
  const now = outcome.now || new Date();

  if (outcome.ok) {
    return {
      status: "completed",
      attempts,
      last_error: null,
      printed_at: now,
      next_retry_at: null,
    };
  }

  const lastError = String(outcome.error || "Unknown print error").slice(0, 1000);
  const canRetry = attempts < maxAttempts;

  return {
    status: canRetry ? "queued" : "failed",
    attempts,
    last_error: lastError,
    printed_at: null,
    next_retry_at: canRetry ? now : null,
  };
}

/**
 * Pure: hash an agent token (sha256 hex).
 * @param {string} token
 */
function hashAgentToken(token) {
  return crypto.createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

/**
 * Pure: generate an agent token + its stored hash/prefix.
 * @returns {{token: string, tokenHash: string, tokenPrefix: string}}
 */
function generateAgentToken() {
  const token = `rpa_${crypto.randomBytes(24).toString("hex")}`;
  return {
    token,
    tokenHash: hashAgentToken(token),
    tokenPrefix: token.slice(0, 12),
  };
}

function safeParse(value) {
  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
}

/**
 * Parse the JSON addon id list stored on order_items.
 */
function parseAddonList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

module.exports = { DEFAULT_MAX_ATTEMPTS, JOB_STATUSES, PRINT_MODES, JOB_COLUMNS, resolvePrintMode, chooseDocumentSet, nextJobState, hashAgentToken, generateAgentToken, safeParse, parseAddonList };

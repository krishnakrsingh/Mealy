/**
 * Pure AI-provider helpers (no DB access).
 * Extracted from ../ai_provider.service.js (facade): the task catalog, the
 * environment profile resolution and the prompt/tool-call helpers stay
 * unit-testable without MySQL. The facade keeps every DB query and the
 * export surface stays identical.
 */
const crypto = require("crypto");

/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

/** The named profiles a task can be routed to. */
const TASKS = ["reporting", "analysis", "forecast", "ocr", "vision"];

/** The default profile used when a task has no explicit mapping. */
const DEFAULT_TASK = "reporting";

/** Default request timeout in milliseconds. */
const DEFAULT_TIMEOUT_MS = 30000;

/** Default number of assistant round trips (tool loop). */
const DEFAULT_MAX_ITERATIONS = 6;

/** The error codes this module raises. */
const ERROR_CODES = {
  NOT_CONFIGURED: "AI_NOT_CONFIGURED",
  DISABLED: "AI_DISABLED",
  DAILY_LIMIT: "AI_DAILY_LIMIT",
  MONTHLY_LIMIT: "AI_MONTHLY_LIMIT",
  PROVIDER_ERROR: "AI_PROVIDER_ERROR",
  INVALID_RESPONSE: "AI_INVALID_RESPONSE",
};

/* -------------------------------------------------------------------------- */
/* Environment                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The environment configuration of the platform-wide provider.
 *
 * Read from `process.env` directly so the shared config module stays
 * untouched; every value is optional and the module degrades gracefully when
 * they are missing.
 *
 * @returns {object}
 */
function envConfig() {
  return {
    baseUrl: String(process.env.AI_PROVIDER_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
    apiKey: process.env.AI_PROVIDER_API_KEY || "",
    models: {
      reporting: process.env.AI_MODEL_REPORTING || "",
      analysis: process.env.AI_MODEL_ANALYSIS || "",
      forecast: process.env.AI_MODEL_FORECAST || "",
      ocr: process.env.AI_MODEL_OCR || "",
      vision: process.env.AI_MODEL_VISION || "",
    },
    baseUrls: {
      reporting: process.env.AI_PROFILE_REPORTING_BASE_URL || "",
      analysis: process.env.AI_PROFILE_ANALYSIS_BASE_URL || "",
      forecast: process.env.AI_PROFILE_FORECAST_BASE_URL || "",
      ocr: process.env.AI_PROFILE_OCR_BASE_URL || "",
      vision: process.env.AI_PROFILE_VISION_BASE_URL || "",
    },
    apiKeys: {
      reporting: process.env.AI_PROFILE_REPORTING_API_KEY || "",
      analysis: process.env.AI_PROFILE_ANALYSIS_API_KEY || "",
      forecast: process.env.AI_PROFILE_FORECAST_API_KEY || "",
      ocr: process.env.AI_PROFILE_OCR_API_KEY || "",
      vision: process.env.AI_PROFILE_VISION_API_KEY || "",
    },
    timeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    temperature: Number(process.env.AI_TEMPERATURE ?? 0.1),
    maxTokens: Number(process.env.AI_MAX_TOKENS) || 0,
  };
}

/** The model used when a task has neither a per-tenant nor an env model. */
const FALLBACK_MODEL = "gpt-4o-mini";

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Hash a prompt so the usage log can prove *that* a prompt was sent without
 * storing the prompt itself.
 * @param {*} payload
 * @returns {string} sha256 hex
 */
function hashPrompt(payload) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? null);
  return crypto.createHash("sha256").update(text).digest("hex");
}

/**
 * The current calendar day (`YYYY-MM-DD`).
 * @param {Date} [now]
 */
function todayKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * The current billing month (`YYYY-MM`).
 * @param {Date} [now]
 */
function monthKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Strip a markdown code fence from a model answer and parse the JSON inside.
 * @param {string} content
 * @returns {*} the parsed value, or null when the content is not JSON
 */
function parseJsonContent(content) {
  if (typeof content !== "string") return null;
  let text = content.trim();

  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) text = fence[1].trim();

  const start = text.search(/[[{]/);
  const end = Math.max(text.lastIndexOf("]"), text.lastIndexOf("}"));
  if (start === -1 || end <= start) return null;

  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    return null;
  }
}

/**
 * Normalise the tool calls of an OpenAI-compatible response.
 * @param {Array} toolCalls
 * @returns {Array<{id:string, name:string, arguments:object}>}
 */
function normaliseToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  const out = [];
  for (const call of toolCalls) {
    if (!call || !call.function) continue;
    const name = String(call.function.name || "");
    if (!name) continue;
    let args = call.function.arguments;
    if (typeof args === "string") {
      try {
        args = JSON.parse(args || "{}");
      } catch (error) {
        args = {};
      }
    }
    out.push({
      id: String(call.id || `${name}-${out.length}`),
      name,
      arguments: args && typeof args === "object" ? args : {},
    });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Tenant settings, opt-in and quota                                            */
/* -------------------------------------------------------------------------- */

/**
 * Whether the tenant has opted into the AI features.
 * @param {number} tenantId
 * @returns {Promise<boolean>}
 */

module.exports = {
  TASKS,
  DEFAULT_TASK,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_ITERATIONS,
  ERROR_CODES,
  FALLBACK_MODEL,
  envConfig,
  hashPrompt,
  todayKey,
  monthKey,
  parseJsonContent,
  normaliseToolCalls,
};

/**
 * AI provider abstraction.
 *
 * A thin, vendor-agnostic client for any OpenAI-compatible endpoint. The
 * endpoint, the model and the key come from
 *
 *   1. a per-tenant profile row (`ai_provider_profiles`), or
 *   2. the process environment (`AI_PROVIDER_BASE_URL`, `AI_PROVIDER_API_KEY`,
 *      `AI_MODEL_*`).
 *
 * Every task (reporting / analysis / forecast / ocr / vision) can be routed to
 * a different model through a named profile, so a cheap model answers the chat
 * and an expensive one only runs the nightly analysis.
 *
 * HARD RULE — never fabricate: when no key is configured every entry point
 * fails with `AI_NOT_CONFIGURED`. There is no fallback "smart" answer.
 */

const crypto = require("crypto");

const { AppError } = require("../utils/errors");
const { query, queryOne } = require("../db/pool");

/* -------------------------------------------------------------------------- */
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
async function isTenantEnabled(tenantId) {
  const row = await queryOne(
    "SELECT ai_enabled FROM tenants WHERE id = ? LIMIT 1",
    [tenantId]
  );
  return Boolean(row?.ai_enabled);
}

/**
 * Read (and lazily create) the AI settings of a tenant.
 * @param {number} tenantId
 * @returns {Promise<object>}
 */
async function getTenantSettings(tenantId) {
  const row = await queryOne(
    `SELECT tenant_id, daily_call_limit, daily_token_limit, monthly_call_limit,
            monthly_token_limit, default_profile, disabled_reason
       FROM ai_tenant_settings
      WHERE tenant_id = ?
      LIMIT 1`,
    [tenantId]
  );
  if (row) return row;

  const created = await queryOne(
    `INSERT INTO ai_tenant_settings (tenant_id)
     VALUES (?)
     ON DUPLICATE KEY UPDATE tenant_id = tenant_id`,
    [tenantId]
  );
  return (
    created || {
      tenant_id: tenantId,
      daily_call_limit: 200,
      daily_token_limit: 200000,
      monthly_call_limit: 4000,
      monthly_token_limit: 4000000,
      default_profile: null,
      disabled_reason: null,
    }
  );
}

/**
 * Write the AI settings of a tenant.
 * @param {number} tenantId
 * @param {object} settings
 * @returns {Promise<object>}
 */
async function updateTenantSettings(tenantId, settings = {}) {
  await getTenantSettings(tenantId);

  const columns = {
    daily_call_limit: settings.daily_call_limit,
    daily_token_limit: settings.daily_token_limit,
    monthly_call_limit: settings.monthly_call_limit,
    monthly_token_limit: settings.monthly_token_limit,
    default_profile: settings.default_profile,
    disabled_reason: settings.disabled_reason,
  };

  const sets = [];
  const params = [];
  for (const [key, value] of Object.entries(columns)) {
    if (value === undefined || value === null) continue;
    sets.push(`${key} = ?`);
    params.push(value);
  }

  if (sets.length) {
    await query(
      `UPDATE ai_tenant_settings SET ${sets.join(", ")} WHERE tenant_id = ?`,
      [...params, tenantId]
    );
  }

  return getTenantSettings(tenantId);
}

/**
 * The usage counters of a tenant for today and this month.
 * @param {number} tenantId
 * @returns {Promise<{daily:object, monthly:object}>}
 */
async function getUsageCounters(tenantId) {
  const daily = await queryOne(
    "SELECT calls, tokens, failed_calls FROM ai_usage_daily WHERE tenant_id = ? AND usage_date = ? LIMIT 1",
    [tenantId, todayKey()]
  );
  const monthly = await queryOne(
    "SELECT calls, tokens, failed_calls FROM ai_usage_monthly WHERE tenant_id = ? AND usage_month = ? LIMIT 1",
    [tenantId, monthKey()]
  );

  return {
    daily: {
      date: todayKey(),
      calls: Number(daily?.calls || 0),
      tokens: Number(daily?.tokens || 0),
      failedCalls: Number(daily?.failed_calls || 0),
    },
    monthly: {
      month: monthKey(),
      calls: Number(monthly?.calls || 0),
      tokens: Number(monthly?.tokens || 0),
      failedCalls: Number(monthly?.failed_calls || 0),
    },
  };
}

/**
 * The quota state of a tenant: what was used and what is left.
 * @param {number} tenantId
 * @returns {Promise<object>}
 */
async function getQuotaState(tenantId) {
  const settings = await getTenantSettings(tenantId);
  const usage = await getUsageCounters(tenantId);

  const dailyCallLimit = Number(settings.daily_call_limit || 0);
  const dailyTokenLimit = Number(settings.daily_token_limit || 0);
  const monthlyCallLimit = Number(settings.monthly_call_limit || 0);
  const monthlyTokenLimit = Number(settings.monthly_token_limit || 0);

  return {
    enabled: await isTenantEnabled(tenantId),
    settings,
    usage,
    limits: {
      dailyCalls: dailyCallLimit,
      dailyTokens: dailyTokenLimit,
      monthlyCalls: monthlyCallLimit,
      monthlyTokens: monthlyTokenLimit,
    },
    remaining: {
      dailyCalls: dailyCallLimit ? Math.max(0, dailyCallLimit - usage.daily.calls) : null,
      dailyTokens: dailyTokenLimit ? Math.max(0, dailyTokenLimit - usage.daily.tokens) : null,
      monthlyCalls: monthlyCallLimit ? Math.max(0, monthlyCallLimit - usage.monthly.calls) : null,
      monthlyTokens: monthlyTokenLimit ? Math.max(0, monthlyTokenLimit - usage.monthly.tokens) : null,
    },
    exhausted:
      (dailyCallLimit > 0 && usage.daily.calls >= dailyCallLimit) ||
      (dailyTokenLimit > 0 && usage.daily.tokens >= dailyTokenLimit) ||
      (monthlyCallLimit > 0 && usage.monthly.calls >= monthlyCallLimit) ||
      (monthlyTokenLimit > 0 && usage.monthly.tokens >= monthlyTokenLimit),
  };
}

/**
 * Refuse the call when the tenant has exhausted a quota.
 * @param {number} tenantId
 * @throws {AppError} 429 when a quota is exhausted
 */
async function assertQuota(tenantId) {
  const state = await getQuotaState(tenantId);
  if (!state.exhausted) return state;

  const { limits, usage } = state;
  if (limits.dailyCalls > 0 && usage.daily.calls >= limits.dailyCalls) {
    throw AppError.tooManyRequests(
      ERROR_CODES.DAILY_LIMIT,
      "The daily AI quota for this restaurant is used up. It resets at midnight."
    );
  }
  if (limits.dailyTokens > 0 && usage.daily.tokens >= limits.dailyTokens) {
    throw AppError.tooManyRequests(
      ERROR_CODES.DAILY_LIMIT,
      "The daily AI token quota for this restaurant is used up. It resets at midnight."
    );
  }
  if (limits.monthlyCalls > 0 && usage.monthly.calls >= limits.monthlyCalls) {
    throw AppError.tooManyRequests(
      ERROR_CODES.MONTHLY_LIMIT,
      "The monthly AI quota for this restaurant is used up."
    );
  }
  throw AppError.tooManyRequests(
    ERROR_CODES.MONTHLY_LIMIT,
    "The monthly AI token quota for this restaurant is used up."
  );
}

/**
 * Refuse the call when the tenant has not opted in.
 * @param {number} tenantId
 * @throws {AppError} 403 when the tenant did not opt in
 */
async function assertTenantEnabled(tenantId) {
  if (await isTenantEnabled(tenantId)) return true;
  throw AppError.forbidden(
    ERROR_CODES.DISABLED,
    "AI features are not enabled for this restaurant. An administrator can turn them on."
  );
}

/* -------------------------------------------------------------------------- */
/* Profiles                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The per-tenant profiles of a tenant.
 * @param {number} tenantId
 * @returns {Promise<Array<object>>}
 */
async function listProfiles(tenantId) {
  const rows = await query(
    `SELECT id, tenant_id, name, base_url, model, is_enabled, is_default, created_at, updated_at
       FROM ai_provider_profiles
      WHERE tenant_id = ?
      ORDER BY is_default DESC, name ASC`,
    [tenantId]
  );
  return rows;
}

/**
 * Resolve the profile of a task for a tenant.
 *
 * Precedence: a tenant profile row named after the task, then the tenant
 * default profile, then the environment.
 *
 * @param {number} tenantId
 * @param {string} task
 * @returns {Promise<{name:string, baseUrl:string, model:string, apiKey:string, source:string, configured:boolean}>}
 */
async function resolveProfile(tenantId, task = DEFAULT_TASK) {
  const name = TASKS.includes(task) ? task : DEFAULT_TASK;
  const env = envConfig();

  let row = null;
  try {
    row = await queryOne(
      `SELECT name, base_url, model, api_key_encrypted, extra_headers, is_enabled, is_default
         FROM ai_provider_profiles
        WHERE tenant_id = ? AND name = ? AND is_enabled = 1
        LIMIT 1`,
      [tenantId, name]
    );
    if (!row) {
      row = await queryOne(
        `SELECT name, base_url, model, api_key_encrypted, extra_headers, is_enabled, is_default
           FROM ai_provider_profiles
          WHERE tenant_id = ? AND is_default = 1 AND is_enabled = 1
          LIMIT 1`,
        [tenantId]
      );
    }
  } catch (error) {
    // A database that has not been migrated yet must not crash the AI routes.
    row = null;
  }

  if (row) {
    let apiKey = "";
    if (row.api_key_encrypted) {
      try {
        const cryptoUtil = require("../utils/crypto");
        apiKey = cryptoUtil.decrypt(JSON.parse(row.api_key_encrypted)) || "";
      } catch (error) {
        apiKey = "";
      }
    }
    return {
      name: row.name,
      baseUrl: String(row.base_url || env.baseUrl).replace(/\/+$/, ""),
      model: row.model || env.models[name] || FALLBACK_MODEL,
      apiKey,
      source: "tenant",
      configured: Boolean(apiKey),
    };
  }

  const apiKey = env.apiKeys[name] || env.apiKey || "";
  return {
    name,
    baseUrl: String(env.baseUrls[name] || env.baseUrl).replace(/\/+$/, ""),
    model: env.models[name] || FALLBACK_MODEL,
    apiKey,
    source: "environment",
    configured: Boolean(apiKey),
  };
}

/**
 * Whether the AI features can be used at all for a tenant.
 * @param {number} tenantId
 * @param {string} [task]
 * @returns {Promise<boolean>}
 */
async function isConfigured(tenantId, task = DEFAULT_TASK) {
  const profile = await resolveProfile(tenantId, task);
  return profile.configured;
}

/**
 * Fail loudly (and clearly) when the AI features are not configured.
 * @param {number} tenantId
 * @param {string} [task]
 * @throws {AppError} 503 `AI_NOT_CONFIGURED`
 */
async function assertConfigured(tenantId, task = DEFAULT_TASK) {
  const profile = await resolveProfile(tenantId, task);
  if (!profile.configured) {
    throw new AppError(
      503,
      ERROR_CODES.NOT_CONFIGURED,
      "AI is not configured for this restaurant. Ask an administrator to add a provider key."
    );
  }
  return profile;
}

/* -------------------------------------------------------------------------- */
/* Usage metering                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Record one AI call and update the daily / monthly counters.
 *
 * A failure to meter must never break the call it describes.
 *
 * @param {object} entry
 * @returns {Promise<void>}
 */
async function recordUsage(entry = {}) {
  const tenantId = entry.tenantId;
  if (!tenantId) return;

  const totalTokens = Number(entry.totalTokens || 0);
  const promptTokens = Number(entry.promptTokens || 0);
  const completionTokens = Number(entry.completionTokens || 0);
  const failed = entry.status && entry.status !== "ok" ? 1 : 0;

  try {
    await query(
      `INSERT INTO ai_usage_log
         (tenant_id, username, profile, task, model, prompt_hash, prompt_tokens,
          completion_tokens, total_tokens, duration_ms, status, error_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        entry.username || null,
        entry.profile || null,
        entry.task || null,
        entry.model || null,
        entry.promptHash || hashPrompt(entry.prompt || ""),
        promptTokens,
        completionTokens,
        totalTokens,
        Number(entry.durationMs || 0),
        entry.status || "ok",
        entry.errorCode || null,
      ]
    );
  } catch (error) {
    console.error("[ai] could not write the usage log:", error.message);
  }

  try {
    await query(
      `INSERT INTO ai_usage_daily (tenant_id, usage_date, calls, failed_calls, tokens)
       VALUES (?, ?, 1, ?, ?)
       ON DUPLICATE KEY UPDATE calls = calls + 1, failed_calls = failed_calls + ?, tokens = tokens + ?`,
      [tenantId, todayKey(), failed, totalTokens, failed, totalTokens]
    );
    await query(
      `INSERT INTO ai_usage_monthly (tenant_id, usage_month, calls, failed_calls, tokens)
       VALUES (?, ?, 1, ?, ?)
       ON DUPLICATE KEY UPDATE calls = calls + 1, failed_calls = failed_calls + ?, tokens = tokens + ?`,
      [tenantId, monthKey(), failed, totalTokens, failed, totalTokens]
    );
  } catch (error) {
    console.error("[ai] could not update the usage counters:", error.message);
  }
}

/* -------------------------------------------------------------------------- */
/* The provider call                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Call an OpenAI-compatible chat endpoint.
 *
 * @param {object} options
 * @param {number} options.tenantId
 * @param {string} [options.task] reporting | analysis | forecast | ocr | vision
 * @param {Array} options.messages
 * @param {Array} [options.tools] OpenAI-compatible tool definitions
 * @param {string} [options.toolChoice]
 * @param {number} [options.temperature]
 * @param {number} [options.maxTokens]
 * @param {string} [options.responseFormat] e.g. `{ type: "json_object" }`
 * @param {string} [options.username] the acting user (for metering)
 * @param {Function} [options.fetchImpl] injected fetch (tests)
 * @returns {Promise<{content:string, toolCalls:Array, usage:object, model:string, durationMs:number, profile:string}>}
 */
async function chat(options = {}) {
  const {
    tenantId,
    task = DEFAULT_TASK,
    messages = [],
    tools = null,
    toolChoice = null,
    responseFormat = null,
    username = null,
    fetchImpl = null,
  } = options;

  const profile = await assertConfigured(tenantId, task);
  await assertTenantEnabled(tenantId);
  await assertQuota(tenantId);

  const env = envConfig();
  const temperature =
    options.temperature === undefined ? env.temperature : Number(options.temperature);
  const maxTokens = Number(options.maxTokens || env.maxTokens || 0);

  const payload = {
    model: profile.model,
    messages,
    temperature: Number.isFinite(temperature) ? temperature : 0.1,
  };
  if (maxTokens > 0) payload.max_tokens = maxTokens;
  if (tools && tools.length) {
    payload.tools = tools;
    payload.tool_choice = toolChoice || "auto";
  }
  if (responseFormat) payload.response_format = responseFormat;

  const promptHash = hashPrompt(messages);
  const startedAt = Date.now();
  const doFetch = fetchImpl || globalThis.fetch;

  if (typeof doFetch !== "function") {
    throw AppError.internal(
      ERROR_CODES.PROVIDER_ERROR,
      "The AI provider cannot be reached: this runtime has no fetch implementation."
    );
  }

  let response;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.timeoutMs);
    try {
      response = await doFetch(`${profile.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${profile.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    await recordUsage({
      tenantId,
      username,
      task,
      profile: profile.name,
      model: profile.model,
      promptHash,
      durationMs,
      status: "error",
      errorCode: ERROR_CODES.PROVIDER_ERROR,
    });
    throw AppError.internal(
      ERROR_CODES.PROVIDER_ERROR,
      `The AI provider could not be reached: ${error.message}`
    );
  }

  const durationMs = Date.now() - startedAt;

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    await recordUsage({
      tenantId,
      username,
      task,
      profile: profile.name,
      model: profile.model,
      promptHash,
      durationMs,
      status: "error",
      errorCode: ERROR_CODES.PROVIDER_ERROR,
    });
    throw AppError.internal(
      ERROR_CODES.PROVIDER_ERROR,
      `The AI provider returned HTTP ${response.status}. ${body.slice(0, 300)}`
    );
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    await recordUsage({
      tenantId,
      username,
      task,
      profile: profile.name,
      model: profile.model,
      promptHash,
      durationMs,
      status: "error",
      errorCode: ERROR_CODES.INVALID_RESPONSE,
    });
    throw AppError.internal(
      ERROR_CODES.INVALID_RESPONSE,
      "The AI provider returned a response that is not valid JSON."
    );
  }

  const choice = (data.choices || [])[0] || {};
  const message = choice.message || {};
  const usage = data.usage || {};

  const promptTokens = Number(usage.prompt_tokens || 0);
  const completionTokens = Number(usage.completion_tokens || 0);
  const totalTokens = Number(usage.total_tokens || promptTokens + completionTokens);

  await recordUsage({
    tenantId,
    username,
    task,
    profile: profile.name,
    model: data.model || profile.model,
    promptHash,
    promptTokens,
    completionTokens,
    totalTokens,
    durationMs,
    status: "ok",
  });

  return {
    content: typeof message.content === "string" ? message.content : "",
    toolCalls: normaliseToolCalls(message.tool_calls),
    usage: { promptTokens, completionTokens, totalTokens },
    model: data.model || profile.model,
    durationMs,
    profile: profile.name,
  };
}

/**
 * Call the provider and parse the answer as JSON.
 *
 * @param {object} options see {@link chat}
 * @returns {Promise<{data:*, content:string, usage:object, model:string, durationMs:number}>}
 */
async function chatJson(options = {}) {
  const result = await chat({
    ...options,
    responseFormat: options.responseFormat || { type: "json_object" },
  });
  const data = parseJsonContent(result.content);
  if (data === null || data === undefined) {
    throw AppError.internal(
      ERROR_CODES.INVALID_RESPONSE,
      "The AI provider did not return valid JSON."
    );
  }
  return { ...result, data };
}

/* -------------------------------------------------------------------------- */
/* Health                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Check that the configured provider is reachable.
 *
 * Never throws: the result describes the state.
 *
 * @param {number} tenantId
 * @param {string} [task]
 * @param {Function} [fetchImpl] injected fetch (tests)
 * @returns {Promise<{ok:boolean, status:string, message:string, latencyMs:number|null, profile:string, model:string}>}
 */
async function healthCheck(tenantId, task = DEFAULT_TASK, fetchImpl = null) {
  const profile = await resolveProfile(tenantId, task);

  if (!profile.configured) {
    return {
      ok: false,
      status: "not_configured",
      message:
        "AI is not configured: no provider key was found. Set AI_PROVIDER_API_KEY or add a tenant provider profile.",
      latencyMs: null,
      profile: profile.name,
      model: profile.model,
    };
  }

  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== "function") {
    return {
      ok: false,
      status: "unavailable",
      message: "This runtime has no fetch implementation.",
      latencyMs: null,
      profile: profile.name,
      model: profile.model,
    };
  }

  const startedAt = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let response;
    try {
      response = await doFetch(`${profile.baseUrl}/models`, {
        method: "GET",
        headers: { Authorization: `Bearer ${profile.apiKey}` },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      return {
        ok: false,
        status: "degraded",
        message: `The AI provider answered with HTTP ${response.status}.`,
        latencyMs,
        profile: profile.name,
        model: profile.model,
      };
    }

    return {
      ok: true,
      status: "healthy",
      message: "The AI provider is reachable.",
      latencyMs,
      profile: profile.name,
      model: profile.model,
    };
  } catch (error) {
    return {
      ok: false,
      status: "unreachable",
      message: `The AI provider could not be reached: ${error.message}`,
      latencyMs: Date.now() - startedAt,
      profile: profile.name,
      model: profile.model,
    };
  }
}

module.exports = {
  TASKS,
  DEFAULT_TASK,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_ITERATIONS,
  ERROR_CODES,
  FALLBACK_MODEL,
  // pure helpers
  hashPrompt,
  todayKey,
  monthKey,
  parseJsonContent,
  normaliseToolCalls,
  envConfig,
  // tenant state
  isTenantEnabled,
  getTenantSettings,
  updateTenantSettings,
  getUsageCounters,
  getQuotaState,
  assertQuota,
  assertTenantEnabled,
  // profiles
  listProfiles,
  resolveProfile,
  isConfigured,
  assertConfigured,
  // calls
  chat,
  chatJson,
  recordUsage,
  healthCheck,
};

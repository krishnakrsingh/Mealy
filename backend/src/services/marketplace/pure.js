/**
 * Marketplace pure helpers/constants - extracted verbatim, no DB access.
 * The httpRequest fetch logic (with SSRF guard) stays in the facade.
 */

/** The providers with an outbound adapter. */
const PROVIDERS = ["zomato", "swiggy", "uber_eats", "glovo", "deliveroo"];

/** The outbound event types. */
const EVENT_TYPES = [
  "test_connection",
  "catalogue_push",
  "availability_push",
  "order_accept",
  "order_reject",
  "order_status",
];

/** The retry policy of the queue. */
const RETRY = Object.freeze({
  MAX_ATTEMPTS: 5,
  BACKOFF_MS: [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 12 * 60 * 60_000],
});

const RETRY_JOB_NAME = "marketplace.outbound.retry";
const RETRY_JOB_INTERVAL_MS = 5 * 60 * 1000;

const ADAPTER_FILES = {
  zomato: "./marketplace.zomato.service.js",
  swiggy: "./marketplace.swiggy.service.js",
  uber_eats: "./marketplace.uber_eats.service.js",
  glovo: "./marketplace.glovo.service.js",
  deliveroo: "./marketplace.deliveroo.service.js",
};

/**
 * Parse the settings JSON of an integration row.
 * @param {*} raw
 * @returns {object}
 */
function parseSettings(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch (error) {
    return {};
  }
}

/**
 * The pure retry decision: attempt number -> next state.
 * @param {number} attempts
 * @param {number} maxAttempts
 * @returns {{retry:boolean, status:"pending"|"dead", delayIndex:number}}
 */
function decideRetry(attempts, maxAttempts = RETRY.MAX_ATTEMPTS) {
  const nextAttempts = Number(attempts) + 1;
  if (nextAttempts >= Math.max(1, Number(maxAttempts))) {
    return { retry: false, status: "dead", delayIndex: -1 };
  }
  return {
    retry: true,
    status: "pending",
    delayIndex: Math.min(nextAttempts, RETRY.BACKOFF_MS.length - 1),
  };
}

/**
 * The NOT_CONFIGURED answer — an honest, structured failure.
 * @param {string} provider
 * @param {string} eventType
 * @returns {{ok:false, status:"not_configured", code:"NOT_CONFIGURED", message:string}}
 */
function notConfigured(provider, eventType) {
  return {
    ok: false,
    status: "not_configured",
    code: "NOT_CONFIGURED",
    message: `The ${provider} outbound API has no credentials â€” the ${eventType} call was not attempted`,
  };
}

module.exports = { PROVIDERS, EVENT_TYPES, RETRY, RETRY_JOB_NAME, RETRY_JOB_INTERVAL_MS, ADAPTER_FILES, parseSettings, decideRetry, notConfigured };

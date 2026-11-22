/**
 * Pure terminal-sync protocol helpers (no DB access).
 * Extracted from ../sync.service.js (facade) — see note there.
 * Constants, payload fingerprints and conflict rule evaluation.
 * This module intentionally does NOT require sync_cursor, pos, payment
 * or void services — it is import-safe without a database, which is
 * what keeps the sync -> pos/payment/void chain free of cycles.
 */
const crypto = require("crypto");

/* -------------------------------------------------------------------------- */
/* Protocol constants                                                           */
/* -------------------------------------------------------------------------- */

/** The version of the wire protocol implemented here. */
const PROTOCOL_VERSION = 1;

/** The version of the master-data shape a snapshot returns. */
const SCHEMA_VERSION = 1;

/** The lowest protocol version this server still accepts. */
const MINIMUM_PROTOCOL_VERSION = 1;

/** The lowest schema version this server still accepts. */
const MINIMUM_SCHEMA_VERSION = 1;

/** The operations a terminal may push. */
const OPERATION_TYPES = Object.freeze({
  CREATE_ORDER: "CREATE_ORDER",
  CAPTURE_PAYMENT: "CAPTURE_PAYMENT",
  SET_ORDER_STATUS: "SET_ORDER_STATUS",
  VOID_ORDER: "VOID_ORDER",
  VOID_ORDER_ITEM: "VOID_ORDER_ITEM",
  CLAIM_ORDER: "CLAIM_ORDER",
  STEAL_ORDER: "STEAL_ORDER",
  RELEASE_ORDER: "RELEASE_ORDER",
});

/** The machine readable conflict codes a terminal has to understand. */
const CONFLICT_CODES = Object.freeze({
  NOT_OWNER: "NOT_OWNER",
  OWNER_FRESH: "OWNER_FRESH",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  FINANCIAL_OPERATION_IMMUTABLE: "FINANCIAL_OPERATION_IMMUTABLE",
  OFFLINE_NON_CASH_PAYMENT: "OFFLINE_NON_CASH_PAYMENT",
  UNSUPPORTED_OPERATION: "UNSUPPORTED_OPERATION",
  ORDER_NOT_FOUND: "ORDER_NOT_FOUND",
  INVALID_OPERATION: "INVALID_OPERATION",
  SEQUENCE_GAP: "SEQUENCE_GAP",
});

/**
 * Only CASH may be captured without a live gateway round trip.
 *
 * A card / UPI / online payment needs the gateway to authorise the money
 * movement. Recording it offline would print a receipt for money that was
 * never collected, so it is refused Ã¢â‚¬â€ in the terminal AND on the server.
 */
const OFFLINE_ALLOWED_METHOD_TYPES = Object.freeze(["cash"]);

/** An owner terminal that has not spoken for this long has lost the order. */
const OWNER_HEARTBEAT_STALE_MS = 45_000;

/** The number series a terminal may reserve. */
const NUMBER_SERIES = Object.freeze(["invoice", "order_token", "receipt"]);

/** The master data a terminal hydrates. */
const SNAPSHOT_TABLES = Object.freeze([
  "categories",
  "menu_items",
  "menu_item_variants",
  "menu_item_addons",
  "taxes",
  "store_tables",
  "payment_methods",
  "tenant_settings",
]);

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A stable fingerprint of an operation payload. Two pushes of the same
 * operation must carry the same payload Ã¢â‚¬â€ otherwise the recorded financial
 * event is being rewritten behind the operator's back.
 *
 * @param {*} payload
 * @returns {string}
 */
function hashPayload(payload) {
  try {
    return crypto.createHash("sha256").update(canonicalJson(payload)).digest("hex");
  } catch (error) {
    return "";
  }
}

/**
 * JSON with the object keys sorted, so two structurally equal payloads
 * produce the same fingerprint.
 * @param {*} value
 * @returns {string}
 */
function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The method type of a payment, as the server would record it.
 *
 * @param {object} payment
 * @param {Record<string,string>} methodTypes payment_method_id -> method_type
 * @returns {string} "cash", "card", ... or "unknown"
 */
function resolvePaymentMethodType(payment, methodTypes = {}) {
  /* The DB is authoritative: a terminal claim of method_type="cash" for a
   * card/upi payment_method_id must not pass the offline cash-only rule, and
   * a payment that the DB cannot identify is not cash. The client
   * method_type is ignored for the offline verdict. */
  const id = payment?.payment_method_id;
  if (id === null || id === undefined || id === "") return "unknown";

  const mapped = methodTypes[String(id)] ?? methodTypes[Number(id)];
  return mapped ? String(mapped).toLowerCase() : "unknown";
}

/**
 * May this list of payments be captured without a live gateway?
 *
 * Only cash. Everything else needs the gateway.
 *
 * @param {object[]} payments
 * @param {Record<string,string>} [methodTypes]
 * @returns {{allowed:boolean, code?:string, message?:string, offending?:object}}
 */
function evaluateOfflinePayments(payments, methodTypes = {}) {
  const list = Array.isArray(payments) ? payments : [];

  // SECURITY: an offline-origin push with no payments cannot prove cash.
  // Previously an empty list evaluated to allowed, so a terminal could
  // bypass the cash-only rule by sending zero payments.
  if (!list.length) {
    return {
      allowed: false,
      code: CONFLICT_CODES.OFFLINE_NON_CASH_PAYMENT,
      message: "Offline sales must include at least one cash payment.",
      offending: { payment_method_id: null, method_type: "unknown" },
    };
  }

  for (const payment of list) {
    const methodType = resolvePaymentMethodType(payment, methodTypes);
    if (OFFLINE_ALLOWED_METHOD_TYPES.includes(methodType)) continue;

    return {
      allowed: false,
      code: CONFLICT_CODES.OFFLINE_NON_CASH_PAYMENT,
      message:
        `Offline payments are limited to cash. The payment method "${methodType}" ` +
        "needs a live gateway connection.",
      offending: {
        payment_method_id: payment?.payment_method_id ?? null,
        method_type: methodType,
      },
    };
  }

  return { allowed: true };
}

/**
 * May a terminal mutate an order it does not own?
 *
 * A lock whose heartbeat is still fresh belongs to a terminal that is alive:
 * the mutation is refused with `NOT_OWNER`. A lock whose heartbeat is stale
 * (or missing) belongs to a terminal that is gone Ã¢â‚¬â€ the order is taken over.
 *
 * @param {object|null} lock   {terminal_id, heartbeat_at, version}
 * @param {string} terminalId
 * @param {object} [options] {now, staleMs, force}
 * @returns {{allowed:boolean, reason:string, code?:string, message?:string, details?:object}}
 */
function evaluateOwnership(lock, terminalId, options = {}) {
  const now = Number(options.now || Date.now());
  const staleMs = Number(options.staleMs || OWNER_HEARTBEAT_STALE_MS);

  if (!lock) {
    return { allowed: true, reason: "unclaimed" };
  }

  if (String(lock.terminal_id) === String(terminalId)) {
    return { allowed: true, reason: "owner" };
  }

  const heartbeat = lock.heartbeat_at ? new Date(lock.heartbeat_at).getTime() : NaN;
  const stale = !Number.isFinite(heartbeat) || now - heartbeat > staleMs;

  if (stale) {
    return {
      allowed: true,
      reason: "stale_owner",
      details: {
        owner_terminal_id: lock.terminal_id,
        heartbeat_at: lock.heartbeat_at || null,
      },
    };
  }

  return {
    allowed: false,
    reason: "not_owner",
    code: CONFLICT_CODES.NOT_OWNER,
    message:
      `This order is owned by terminal "${lock.terminal_id}". ` +
      "Claim or steal it before changing it.",
    details: {
      owner_terminal_id: lock.terminal_id,
      heartbeat_at: lock.heartbeat_at || null,
      stale: false,
    },
  };
}

/**
 * May a terminal take over an order that is owned by a live terminal?
 *
 * `CLAIM_ORDER` is the polite handover: it only works when the owner is
 * gone. `STEAL_ORDER` is the override: it works with `force` even when the
 * owner is alive.
 *
 * @param {object|null} lock
 * @param {object} options {now, staleMs, force}
 * @returns {{allowed:boolean, code?:string, message?:string, details?:object}}
 */
function evaluateTakeover(lock, options = {}) {
  const now = Number(options.now || Date.now());
  const staleMs = Number(options.staleMs || OWNER_HEARTBEAT_STALE_MS);
  const force = options.force === true;

  if (!lock) return { allowed: true, reason: "unclaimed" };

  const heartbeat = lock.heartbeat_at ? new Date(lock.heartbeat_at).getTime() : NaN;
  const stale = !Number.isFinite(heartbeat) || now - heartbeat > staleMs;

  if (stale) return { allowed: true, reason: "stale_owner" };
  if (force) return { allowed: true, reason: "forced" };

  return {
    allowed: false,
    reason: "owner_fresh",
    code: CONFLICT_CODES.OWNER_FRESH,
    message:
      `Terminal "${lock.terminal_id}" still owns this order. ` +
      "Retry with force to take it over.",
    details: {
      owner_terminal_id: lock.terminal_id,
      heartbeat_at: lock.heartbeat_at || null,
    },
  };
}

/**
 * Is the client's view of the order still current?
 *
 * @param {number|null} expectedVersion
 * @param {number} serverVersion
 * @returns {{ok:boolean, code?:string, message?:string, details?:object}}
 */
function evaluateVersion(expectedVersion, serverVersion) {
  if (expectedVersion === null || expectedVersion === undefined) return { ok: true };
  const expected = Number(expectedVersion);
  const current = Number(serverVersion) || 0;
  if (Number.isFinite(expected) && expected === current) return { ok: true };

  return {
    ok: false,
    code: CONFLICT_CODES.VERSION_CONFLICT,
    message: `The order changed on the server (version ${current}, expected ${expected}).`,
    details: { expected_version: expected, server_version: current },
  };
}

/**
 * May this operation still change the money of the order?
 *
 * A settled financial event is immutable. Once the money of an order has
 * been captured, the order may not be voided and the invoice may not be paid
 * a second time Ã¢â‚¬â€ the correction is a refund, never a rewrite.
 *
 * A split tender is NOT a rewrite: capturing a second, partial payment on an
 * invoice that is not settled yet is allowed.
 *
 * @param {object} input
 * @param {string} input.operationType
 * @param {object} input.state  {has_captured_payments, invoice_settled}
 * @returns {{allowed:boolean, code?:string, message?:string}}
 */
function evaluateFinancialImmutability(input = {}) {
  const { operationType = "", state = {} } = input;
  const moneyRecorded = state.has_captured_payments === true;
  const settled = state.invoice_settled === true;

  if (operationType === OPERATION_TYPES.VOID_ORDER || operationType === OPERATION_TYPES.VOID_ORDER_ITEM) {
    if (!moneyRecorded && !settled) return { allowed: true };
    return {
      allowed: false,
      code: CONFLICT_CODES.FINANCIAL_OPERATION_IMMUTABLE,
      message:
        "The money of this order has already been recorded. " +
        "Use a refund instead of changing it.",
    };
  }

  if (operationType === OPERATION_TYPES.CAPTURE_PAYMENT) {
    if (!settled) return { allowed: true };
    return {
      allowed: false,
      code: CONFLICT_CODES.FINANCIAL_OPERATION_IMMUTABLE,
      message:
        "This invoice is already settled. " +
        "Use a refund instead of paying it a second time.",
    };
  }

  return { allowed: true };
}

/**
 * Flags a terminal must never assert for itself. A manager override is a
 * signed, server-issued capability — never a field in an offline outbox.
 * Strip them from every level of an incoming payload and hard-set safe values.
 */
const PRIVILEGED_PAYLOAD_KEYS = Object.freeze(["is_manager", "bypass_close"]);

/**
 * Fail-closed payload sanitizer for synced operations.
 *
 * An offline terminal is untrusted: a forged `is_manager:true` / `bypass_close:true`
 * must not survive into `createPosCheckoutDB` (discount caps, closing-cycle
 * bypass) or the void service (manager-only reasons). Remove the keys wherever
 * they appear (including a nested `checkout`) and pin them to false.
 *
 * @param {*} value
 * @returns {*}
 */
function sanitizeSyncPayload(value) {
  const strip = (node, seen) => {
    if (node === null || typeof node !== "object") return node;
    if (seen.has(node)) return node;
    seen.add(node);
    if (Array.isArray(node)) return node.map((item) => strip(item, seen));
    const out = {};
    for (const key of Object.keys(node)) {
      if (PRIVILEGED_PAYLOAD_KEYS.includes(key)) continue;
      out[key] = strip(node[key], seen);
    }
    return out;
  };

  if (value === null || typeof value !== "object") {
    return { is_manager: false, bypass_close: false };
  }
  const clean = strip(value, new WeakSet());
  if (!Array.isArray(clean)) {
    clean.is_manager = false;
    clean.bypass_close = false;
  }
  return clean;
}

/**
 * Normalise an operation coming from a terminal.
 * @param {object} raw
 * @returns {object}
 */
function normalizeOperation(raw) {
  const op = raw && typeof raw === "object" ? raw : {};
  return {
    operation_id: String(op.operation_id || op.operationId || "").trim(),
    terminal_id: String(op.terminal_id || op.terminalId || "").trim(),
    operation_type: String(op.operation_type || op.operationType || "").trim().toUpperCase(),
    aggregate_type: op.aggregate_type || op.aggregateType || null,
    aggregate_id:
      op.aggregate_id === undefined || op.aggregate_id === null
        ? null
        : String(op.aggregate_id ?? op.aggregateId ?? ""),
    expected_version:
      op.expected_version === undefined || op.expected_version === null
        ? null
        : Number(op.expected_version ?? op.expectedVersion),
    sequence:
      op.sequence === undefined || op.sequence === null ? null : Number(op.sequence),
    payload: sanitizeSyncPayload(op.payload),
    // SECURITY: offline truth is derived server-side. Sync push is an
    // offline outbox drain by definition, so the client's `offline`
    // flag is never trusted — a card/upi op sent with `offline:false`
    // previously bypassed the cash-only rule entirely.
    offline: true,
  };
}

/**
 * A conflict record.
 * @param {object} input
 * @returns {object}
 */
function buildConflict(input) {
  return {
    operation_id: input.operation_id || null,
    terminal_id: input.terminal_id || null,
    order_id: input.order_id ?? null,
    code: input.code || CONFLICT_CODES.INVALID_OPERATION,
    message: input.message || "The operation was refused.",
    details: input.details || null,
  };
}

/* -------------------------------------------------------------------------- */
/* Order / snapshot constants (shared by the service + the adapter)             */
/* -------------------------------------------------------------------------- */

/** The order states the `orders.status` column accepts. */
const ORDER_STATUSES = Object.freeze([
  "created",
  "confirmed",
  "in_preparation",
  "ready",
  "completed",
  "cancelled",
  "held",
]);

/** The payment statuses that count as "the money is in". */
const CAPTURED_PAYMENT_STATUSES = Object.freeze(["captured", "settled", "authorized"]);

/**
 * Build a `?,?,?` placeholder list for an id array.
 *
 * The ids are bound as parameters Ã¢â‚¬â€ only the markers are spliced into the
 * statement.
 *
 * @param {number[]} ids
 * @returns {string}
 */
function idPlaceholders(ids) {
  return ids.map(() => "?").join(",");
}

/**
 * The statement of every master-data table of a snapshot.
 *
 * The table name is never spliced into a statement: each table has its own
 * literal statement, so there is nothing to inject.
 */
const SNAPSHOT_STATEMENTS = Object.freeze({
  categories:
    "SELECT * FROM `categories` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
  menu_items:
    "SELECT * FROM `menu_items` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
  menu_item_variants:
    "SELECT * FROM `menu_item_variants` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
  menu_item_addons:
    "SELECT * FROM `menu_item_addons` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
  taxes:
    "SELECT * FROM `taxes` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
  store_tables:
    "SELECT * FROM `store_tables` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
  payment_methods:
    "SELECT * FROM `payment_methods` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
  tenant_settings:
    "SELECT * FROM `tenant_settings` WHERE tenant_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
});
module.exports = {
  PROTOCOL_VERSION,
  SCHEMA_VERSION,
  MINIMUM_PROTOCOL_VERSION,
  MINIMUM_SCHEMA_VERSION,
  OPERATION_TYPES,
  CONFLICT_CODES,
  OFFLINE_ALLOWED_METHOD_TYPES,
  OWNER_HEARTBEAT_STALE_MS,
  NUMBER_SERIES,
  SNAPSHOT_TABLES,
  hashPayload,
  canonicalJson,
  resolvePaymentMethodType,
  evaluateOfflinePayments,
  evaluateOwnership,
  evaluateTakeover,
  evaluateVersion,
  evaluateFinancialImmutability,
  normalizeOperation,
  sanitizeSyncPayload,
  buildConflict,
  ORDER_STATUSES,
  CAPTURED_PAYMENT_STATUSES,
  idPlaceholders,
  SNAPSHOT_STATEMENTS,
};

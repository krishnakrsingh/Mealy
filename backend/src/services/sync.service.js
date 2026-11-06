// REFACTOR NOTE: 64KB god file. Extraction plan: separate the pure
// payload shaping/validation helpers from the DB-touching sync functions
// into a sibling module, leaving re-exports here (pure-function extraction
// candidate — must have unit coverage before moving anything).
/**
 * Terminal sync protocol (RestroPro).
 *
 * A POS terminal is a first class citizen of the system, not a browser tab.
 * It keeps a local copy of the master data, commits sales locally first and
 * drains an outbox whenever the connection allows it. The server side of that
 * conversation lives here.
 *
 * The service is written against an *adapter* so the whole protocol can be
 * exercised without a database (see test/sync/sync-protocol.test.js). The
 * default adapter is MySQL; the tests inject an in-memory one.
 *
 * The five messages of the protocol
 * --------------------------------
 *   handshake        Ã¢â‚¬â€ who am I, which protocol do we speak, where was I
 *   snapshot         Ã¢â‚¬â€ the master data a terminal needs, paged
 *   reserve-numbers Ã¢â‚¬â€ hand me a number range so offline numbering cannot collide
 *   push             Ã¢â‚¬â€ my outbox
 *   pull             Ã¢â‚¬â€ what changed on the server since my cursor
 *
 * The conflict rules are enforced by the sync service itself.
 */

const crypto = require("crypto");

const { AppError } = require("../utils/errors");
const cursors = require("./sync_cursor.service");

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
  const explicit = String(payment?.method_type || "").trim().toLowerCase();
  if (explicit) return explicit;

  const id = payment?.payment_method_id;
  if (id === null || id === undefined || id === "") return "unknown";

  const mapped = methodTypes[String(id)];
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
    payload: op.payload && typeof op.payload === "object" ? op.payload : {},
    offline: op.offline === true || op.payload?.offline === true,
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
/* The service                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Build the sync service over an adapter.
 *
 * @param {object} adapter  the storage adapter (see createMysqlAdapter)
 * @param {object} [options] {now}
 */
function createSyncService(adapter, options = {}) {
  const now = options.now || (() => Date.now());

  /* ---------------------------------------------------------------------- */
  /* handshake                                                               */
  /* ---------------------------------------------------------------------- */

  /**
   * Negotiate the protocol and register / refresh the terminal.
   * @param {number} tenantId
   * @param {object} payload
   */
  async function handshake(tenantId, payload = {}) {
    const protocolVersion = Number(payload.protocol_version ?? payload.protocolVersion ?? 0);
    const schemaVersion = Number(payload.schema_version ?? payload.schemaVersion ?? 0);
    const terminalId = String(payload.terminal_id ?? payload.terminalId ?? "").trim();

    if (!terminalId) {
      throw AppError.badRequest("TERMINAL_ID_REQUIRED", "terminal_id is required");
    }

    if (
      !Number.isFinite(protocolVersion) ||
      protocolVersion < MINIMUM_PROTOCOL_VERSION ||
      protocolVersion > PROTOCOL_VERSION
    ) {
      throw new AppError(
        426,
        "SYNC_PROTOCOL_UNSUPPORTED",
        `This server speaks sync protocol ${PROTOCOL_VERSION}, the terminal asked for ${protocolVersion}.`,
        { server_protocol_version: PROTOCOL_VERSION, minimum_protocol_version: MINIMUM_PROTOCOL_VERSION }
      );
    }

    if (
      !Number.isFinite(schemaVersion) ||
      schemaVersion < MINIMUM_SCHEMA_VERSION ||
      schemaVersion > SCHEMA_VERSION
    ) {
      throw new AppError(
        426,
        "SYNC_SCHEMA_UNSUPPORTED",
        `This server speaks master-data schema ${SCHEMA_VERSION}, the terminal asked for ${schemaVersion}.`,
        { server_schema_version: SCHEMA_VERSION, minimum_schema_version: MINIMUM_SCHEMA_VERSION }
      );
    }

    const terminal = await adapter.registerTerminal(tenantId, {
      terminal_id: terminalId,
      label: payload.label ?? null,
      outlet_id: payload.outlet_id ?? null,
      protocol_version: protocolVersion,
      schema_version: schemaVersion,
      metadata: payload.metadata ?? null,
      last_cursor: Number(payload.last_cursor ?? payload.lastCursor ?? 0) || 0,
      heartbeat_at: new Date(now()),
    });

    const highWatermark = await adapter.getHighWatermark(tenantId);

    return {
      protocol_version: PROTOCOL_VERSION,
      minimum_protocol_version: MINIMUM_PROTOCOL_VERSION,
      schema_version: SCHEMA_VERSION,
      minimum_schema_version: MINIMUM_SCHEMA_VERSION,
      terminal: {
        terminal_id: terminal.terminal_id,
        label: terminal.label ?? null,
        outlet_id: terminal.outlet_id ?? null,
        status: terminal.status || "active",
        registered_at: terminal.created_at ?? null,
      },
      cursor: highWatermark,
      server_time: new Date(now()).toISOString(),
      capabilities: {
        offline_cash_only: true,
        allowed_method_types: [...OFFLINE_ALLOWED_METHOD_TYPES],
        operation_types: Object.values(OPERATION_TYPES),
        conflict_codes: Object.values(CONFLICT_CODES),
        snapshot_tables: [...SNAPSHOT_TABLES],
      },
    };
  }

  /* ---------------------------------------------------------------------- */
  /* snapshot                                                                */
  /* ---------------------------------------------------------------------- */

  /**
   * One page of the master data a terminal needs.
   * @param {number} tenantId
   * @param {object} payload {terminal_id, since, limit, resume_token, tables}
   */
  async function snapshot(tenantId, payload = {}) {
    const limit = Math.min(Math.max(Number(payload.limit) || 200, 1), 500);
    const token = cursors.decodeToken(payload.resume_token ?? payload.resumeToken ?? null);
    const since = cursors.normalizeCursor(
      payload.since ?? payload.cursor ?? 0,
      Number(token?.since) || 0
    );

    const requested = Array.isArray(payload.tables) && payload.tables.length
      ? payload.tables.filter((t) => SNAPSHOT_TABLES.includes(t))
      : Array.isArray(token?.tables) && token.tables.length
        ? token.tables.filter((t) => SNAPSHOT_TABLES.includes(t))
        : [...SNAPSHOT_TABLES];

    const tableIndex = token && token.table !== undefined ? Number(token.table) : 0;
    const afterId = token && token.after_id !== undefined ? Number(token.after_id) : 0;

    const highWatermark = await adapter.getHighWatermark(tenantId);

    let index = tableIndex;
    let after = afterId;

    while (index < requested.length) {
      const table = requested[index];
      const records = await adapter.getSnapshotRows(tenantId, table, {
        after_id: after,
        limit,
        since,
      });

      if (!records || records.length === 0) {
        index += 1;
        after = 0;
        continue;
      }

      const lastId = Number(records[records.length - 1].id) || after;
      const tableDone = records.length < limit;
      const nextIndex = tableDone ? index + 1 : index;
      const nextAfter = tableDone ? 0 : lastId;
      const finished = nextIndex >= requested.length;

      return {
        protocol_version: PROTOCOL_VERSION,
        schema_version: SCHEMA_VERSION,
        since,
        high_watermark: highWatermark,
        page: {
          table,
          records,
          next_after_id: lastId,
        },
        complete: finished,
        resume_token: finished
          ? null
          : cursors.encodeToken({
              table: nextIndex,
              after_id: nextAfter,
              since,
              tables: requested,
            }),
      };
    }

    return {
      protocol_version: PROTOCOL_VERSION,
      schema_version: SCHEMA_VERSION,
      since,
      high_watermark: highWatermark,
      page: { table: null, records: [], next_after_id: afterId },
      complete: true,
      resume_token: null,
    };
  }

  /* ---------------------------------------------------------------------- */
  /* reserve-numbers                                                         */
  /* ---------------------------------------------------------------------- */

  /**
   * Reserve a range of numbers for a terminal so offline numbering cannot
   * collide with another terminal.
   *
   * @param {number} tenantId
   * @param {object} payload {terminal_id, series, count, reservation_id, scope_id}
   */
  async function reserveNumbers(tenantId, payload = {}) {
    const terminalId = String(payload.terminal_id ?? payload.terminalId ?? "").trim();
    const series = String(payload.series ?? payload.kind ?? "invoice").trim();
    const reservationId = String(payload.reservation_id ?? payload.reservationId ?? "").trim();
    const scopeId = String(payload.scope_id ?? payload.scopeId ?? "").trim();
    const count = Math.min(Math.max(Number(payload.count) || 1, 1), 1000);

    if (!terminalId) {
      throw AppError.badRequest("TERMINAL_ID_REQUIRED", "terminal_id is required");
    }
    if (!reservationId) {
      throw AppError.badRequest("RESERVATION_ID_REQUIRED", "reservation_id is required");
    }
    if (!NUMBER_SERIES.includes(series)) {
      throw AppError.badRequest(
        "UNKNOWN_NUMBER_SERIES",
        `series must be one of ${NUMBER_SERIES.join(", ")}`
      );
    }

    const existing = await adapter.getNumberReservation(tenantId, reservationId);
    if (existing) {
      if (existing.series !== series || Number(existing.count) !== count) {
        throw AppError.conflict(
          "RESERVATION_ID_REUSED",
          "This reservation id was already used with different parameters."
        );
      }
      return {
        protocol_version: PROTOCOL_VERSION,
        reservation_id: reservationId,
        terminal_id: existing.terminal_id,
        series: existing.series,
        scope_id: existing.scope_id,
        start: Number(existing.start_no),
        end: Number(existing.end_no),
        count: Number(existing.count),
        replayed: true,
      };
    }

    const range = await adapter.nextNumberRange(tenantId, { series, scope_id: scopeId, count });

    await adapter.saveNumberReservation(tenantId, {
      reservation_id: reservationId,
      terminal_id: terminalId,
      series,
      scope_id: scopeId,
      start_no: range.start,
      end_no: range.end,
      count,
      status: "active",
    });

    return {
      protocol_version: PROTOCOL_VERSION,
      reservation_id: reservationId,
      terminal_id: terminalId,
      series,
      scope_id: scopeId,
      start: range.start,
      end: range.end,
      count,
      replayed: false,
    };
  }

  /* ---------------------------------------------------------------------- */
  /* push                                                                    */
  /* ---------------------------------------------------------------------- */

  /**
   * Apply the outbox of a terminal.
   *
   * Every operation is applied at most once: the ledger (`sync_operations`)
   * remembers the outcome of an `operation_id`, so a replay returns the
   * original answer instead of writing twice.
   *
   * @param {number} tenantId
   * @param {object} payload {terminal_id, operations}
   */
  async function push(tenantId, payload = {}) {
    const terminalId = String(payload.terminal_id ?? payload.terminalId ?? "").trim();
    const operations = Array.isArray(payload.operations) ? payload.operations : [];

    if (!terminalId) {
      throw AppError.badRequest("TERMINAL_ID_REQUIRED", "terminal_id is required");
    }
    if (!operations.length) {
      throw AppError.badRequest("NO_OPERATIONS", "operations must contain at least one item");
    }
    if (operations.length > 200) {
      throw AppError.badRequest("TOO_MANY_OPERATIONS", "operations must contain at most 200 items");
    }

    const accepted = [];
    const conflicts = [];
    const replays = [];
    let lastSequence = 0;

    for (const raw of operations) {
      const operation = normalizeOperation(raw);

      if (!operation.operation_id) {
        conflicts.push(
          buildConflict({
            code: CONFLICT_CODES.INVALID_OPERATION,
            message: "Every operation needs an operation_id.",
            terminal_id: terminalId,
          })
        );
        continue;
      }

      if (!Object.values(OPERATION_TYPES).includes(operation.operation_type)) {
        conflicts.push(
          buildConflict({
            operation_id: operation.operation_id,
            terminal_id: terminalId,
            code: CONFLICT_CODES.UNSUPPORTED_OPERATION,
            message: `Unknown operation type "${operation.operation_type}".`,
          })
        );
        continue;
      }

      if (operation.sequence !== null && Number.isFinite(operation.sequence)) {
        if (operation.sequence <= lastSequence) {
          conflicts.push(
            buildConflict({
              operation_id: operation.operation_id,
              terminal_id: terminalId,
              code: CONFLICT_CODES.SEQUENCE_GAP,
              message: "Sequences must be strictly increasing inside a push.",
            })
          );
          continue;
        }
        lastSequence = operation.sequence;
      }

      const outcome = await applyOperation(tenantId, terminalId, operation);

      if (outcome.status === "accepted") {
        if (outcome.replayed) replays.push(operation.operation_id);
        else accepted.push(operation.operation_id);
      } else {
        conflicts.push(outcome.conflict);
      }
    }

    await adapter.touchTerminal(tenantId, terminalId, { heartbeat_at: new Date(now()) });

    return {
      protocol_version: PROTOCOL_VERSION,
      accepted,
      replays,
      conflicts,
      cursor: await adapter.getHighWatermark(tenantId),
      server_time: new Date(now()).toISOString(),
    };
  }

  /**
   * Apply one operation and record the outcome in the ledger.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   */
  async function applyOperation(tenantId, terminalId, operation) {
    const payloadHash = hashPayload(operation.payload);

    const recorded = await adapter.findOperation(tenantId, operation.operation_id);
    if (recorded) {
      if (recorded.payload_hash && payloadHash && recorded.payload_hash !== payloadHash) {
        const conflict = buildConflict({
          operation_id: operation.operation_id,
          terminal_id: terminalId,
          order_id: recorded.aggregate_id ? Number(recorded.aggregate_id) : null,
          code: CONFLICT_CODES.FINANCIAL_OPERATION_IMMUTABLE,
          message:
            "This operation was already recorded with a different payload. " +
            "A recorded operation may not be rewritten.",
        });
        return { status: "conflict", conflict };
      }
      return { status: "accepted", replayed: true, result: recorded.result || null };
    }

    let outcome;
    try {
      outcome = await runOperation(tenantId, terminalId, operation);
    } catch (error) {
      const conflict = toConflict(error, operation);
      /* A real server error fails the whole batch; a refused operation only
       * fails itself Ã¢â‚¬â€ the rest of the outbox is still applied. */
      if (!conflict) throw error;

      await adapter.saveConflict(tenantId, conflict);
      await adapter.saveOperation(tenantId, {
        operation_id: operation.operation_id,
        terminal_id: terminalId,
        operation_type: operation.operation_type,
        aggregate_type: operation.aggregate_type,
        aggregate_id: operation.aggregate_id,
        expected_version: operation.expected_version,
        sequence_no: operation.sequence,
        payload_hash: payloadHash,
        payload: operation.payload,
        status: "conflict",
        result: conflict,
      });
      return { status: "conflict", conflict };
    }

    await adapter.saveOperation(tenantId, {
      operation_id: operation.operation_id,
      terminal_id: terminalId,
      operation_type: operation.operation_type,
      aggregate_type: operation.aggregate_type,
      aggregate_id: operation.aggregate_id,
      expected_version: operation.expected_version,
      sequence_no: operation.sequence,
      payload_hash: payloadHash,
      payload: operation.payload,
      status: "accepted",
      result: outcome.result,
    });

    return { status: "accepted", replayed: false, result: outcome.result };
  }

  /**
   * Raise a conflict that the caller turns into a `conflicts[]` entry.
   * @param {object} conflict
   */
  function conflictError(conflict) {
    const error = new AppError(
      409,
      conflict.code || CONFLICT_CODES.INVALID_OPERATION,
      conflict.message || "The operation was refused."
    );
    error.syncConflict = { ...conflict, code: conflict.code || CONFLICT_CODES.INVALID_OPERATION };
    return error;
  }

  /**
   * Turn a domain error into a conflict of THIS operation.
   *
   * A refused operation (a validation error, a missing menu item, a refused
   * payment) must not fail the whole batch: the terminal retries it on its
   * own and the other operations are applied. A server error (5xx) is a
   * transport problem and fails the batch.
   *
   * @param {Error} error
   * @param {object} operation
   * @returns {object|null} the conflict, or null when the error is fatal
   */
  function toConflict(error, operation) {
    if (error && error.syncConflict) {
      return buildConflict({
        operation_id: operation.operation_id,
        terminal_id: operation.terminal_id,
        order_id: error.syncConflict.order_id ?? null,
        code: error.syncConflict.code,
        message: error.syncConflict.message,
        details: error.syncConflict.details || null,
      });
    }

    const status = Number(error?.status);
    if (!Number.isFinite(status) || status >= 500) return null;

    return buildConflict({
      operation_id: operation.operation_id,
      terminal_id: operation.terminal_id,
      code: error.code || CONFLICT_CODES.INVALID_OPERATION,
      message: error.message || "The operation was refused.",
    });
  }

  /**
   * Execute one operation against the domain.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   */
  async function runOperation(tenantId, terminalId, operation) {
    switch (operation.operation_type) {
      case OPERATION_TYPES.CREATE_ORDER:
        return createOrderOperation(tenantId, terminalId, operation);
      case OPERATION_TYPES.CAPTURE_PAYMENT:
        return capturePaymentOperation(tenantId, terminalId, operation);
      case OPERATION_TYPES.SET_ORDER_STATUS:
        return setOrderStatusOperation(tenantId, terminalId, operation);
      case OPERATION_TYPES.VOID_ORDER:
        return voidOrderOperation(tenantId, terminalId, operation);
      case OPERATION_TYPES.VOID_ORDER_ITEM:
        return voidOrderItemOperation(tenantId, terminalId, operation);
      case OPERATION_TYPES.CLAIM_ORDER:
        return takeoverOperation(tenantId, terminalId, operation, "claim");
      case OPERATION_TYPES.STEAL_ORDER:
        return takeoverOperation(tenantId, terminalId, operation, "steal");
      case OPERATION_TYPES.RELEASE_ORDER:
        return takeoverOperation(tenantId, terminalId, operation, "release");
      default:
        throw conflictError({
          code: CONFLICT_CODES.UNSUPPORTED_OPERATION,
          message: `Unknown operation type "${operation.operation_type}".`,
        });
    }
  }

  /**
   * Read the state of an order (order row, invoice, captured money).
   * @param {number} tenantId
   * @param {number} orderId
   */
  async function readOrderState(tenantId, orderId) {
    const state = await adapter.getOrderState(tenantId, orderId);
    if (!state || !state.order) {
      throw conflictError({
        code: CONFLICT_CODES.ORDER_NOT_FOUND,
        order_id: orderId,
        message: `Order ${orderId} does not exist.`,
      });
    }
    return state;
  }

  /**
   * Make sure the terminal may change the order, and claim it when it is free.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {number} orderId
   * @param {object} state
   * @param {object} [options] {now}
   */
  async function requireOwnership(tenantId, terminalId, orderId, state, options = {}) {
    const lock = await adapter.getOrderLock(tenantId, orderId);
    const verdict = evaluateOwnership(lock, terminalId, { now: now(), ...options });

    if (!verdict.allowed) {
      throw conflictError({
        code: verdict.code,
        order_id: orderId,
        message: verdict.message,
        details: verdict.details,
      });
    }

    if (!lock || String(lock.terminal_id) !== String(terminalId)) {
      await adapter.setOrderLock(tenantId, {
        order_id: orderId,
        terminal_id: terminalId,
        version: Number(lock?.version || 0) + 1,
        heartbeat_at: new Date(now()),
        reason: verdict.reason,
      });
    } else {
      await adapter.setOrderLock(tenantId, {
        order_id: orderId,
        terminal_id: terminalId,
        version: Number(lock.version || 0),
        heartbeat_at: new Date(now()),
        reason: "heartbeat",
      });
    }

    return verdict;
  }

  /**
   * CREATE_ORDER Ã¢â‚¬â€ the terminal sold something.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   */
  async function createOrderOperation(tenantId, terminalId, operation) {
    const checkout = operation.payload.checkout && typeof operation.payload.checkout === "object"
      ? operation.payload.checkout
      : operation.payload;

    const clientRequestId = String(
      operation.payload.client_request_id ||
        checkout.client_request_id ||
        operation.operation_id
    ).trim();

    if (!clientRequestId) {
      throw conflictError({
        code: CONFLICT_CODES.INVALID_OPERATION,
        message: "A CREATE_ORDER needs a client_request_id.",
      });
    }

    if (operation.offline) {
      const methodTypes = await adapter.getPaymentMethodTypes(
        tenantId,
        (checkout.payments || []).map((p) => p?.payment_method_id)
      );
      const verdict = evaluateOfflinePayments(checkout.payments || [], methodTypes);
      if (!verdict.allowed) {
        throw conflictError({
          code: verdict.code,
          message: verdict.message,
          details: verdict.offending,
        });
      }
    }

    const result = await adapter.createOrder(tenantId, {
      ...checkout,
      client_request_id: clientRequestId,
      source: checkout.source || "pos",
    });

    const orderId = Number(result.orderId);
    if (orderId) {
      await adapter.setOrderLock(tenantId, {
        order_id: orderId,
        terminal_id: terminalId,
        version: 1,
        heartbeat_at: new Date(now()),
        reason: "created",
      });
      await adapter.bumpOrderVersion(tenantId, orderId, 1);
    }

    await adapter.appendEvent(tenantId, {
      entity_type: "order",
      entity_id: String(orderId),
      operation: "created",
      payload: {
        order_id: orderId,
        client_request_id: clientRequestId,
        invoice_id: result.invoiceId ?? null,
        total_minor: result.totals?.total_minor ?? null,
        idempotent: result.idempotent === true,
      },
      origin_terminal_id: terminalId,
    });

    return {
      result: {
        order_id: orderId,
        invoice_id: result.invoiceId ?? null,
        bill_number: result.billNumber ?? null,
        totals: result.totals || null,
        idempotent: result.idempotent === true,
      },
    };
  }

  /**
   * CAPTURE_PAYMENT Ã¢â‚¬â€ the terminal collected money.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   */
  async function capturePaymentOperation(tenantId, terminalId, operation) {
    const orderId = Number(operation.payload.order_id ?? operation.aggregate_id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      throw conflictError({
        code: CONFLICT_CODES.INVALID_OPERATION,
        message: "A CAPTURE_PAYMENT needs an order_id.",
      });
    }

    const state = await readOrderState(tenantId, orderId);

    await requireOwnership(tenantId, terminalId, orderId, state);

    const financial = evaluateFinancialImmutability({
      operationType: OPERATION_TYPES.CAPTURE_PAYMENT,
      state,
    });
    if (!financial.allowed) {
      throw conflictError({
        code: financial.code,
        order_id: orderId,
        message: financial.message,
      });
    }

    if (operation.offline) {
      const methodTypes = await adapter.getPaymentMethodTypes(
        tenantId,
        [operation.payload.payment_method_id]
      );
      const verdict = evaluateOfflinePayments(
        [
          {
            payment_method_id: operation.payload.payment_method_id,
            method_type: operation.payload.method_type,
          },
        ],
        methodTypes
      );
      if (!verdict.allowed) {
        throw conflictError({
          code: verdict.code,
          order_id: orderId,
          message: verdict.message,
          details: verdict.offending,
        });
      }
    }

    const result = await adapter.capturePayment(tenantId, {
      invoice_id: operation.payload.invoice_id ?? state.invoice?.id ?? null,
      order_id: orderId,
      payment_method_id: operation.payload.payment_method_id ?? null,
      method_type: operation.payload.method_type ?? null,
      amount_minor: operation.payload.amount_minor ?? 0,
      tip_minor: operation.payload.tip_minor ?? 0,
      change_minor: operation.payload.change_minor ?? 0,
      idempotency_key: operation.payload.idempotency_key || operation.operation_id,
      username: operation.payload.username ?? null,
    });

    await adapter.bumpOrderVersion(tenantId, orderId, 1);
    await adapter.appendEvent(tenantId, {
      entity_type: "payment",
      entity_id: String(result.payment?.id ?? ""),
      operation: "created",
      payload: {
        order_id: orderId,
        amount_minor: Math.round(Number(result.payment?.amount || 0) * 100),
        status: result.payment?.status ?? null,
      },
      origin_terminal_id: terminalId,
    });

    return {
      result: {
        order_id: orderId,
        payment_id: result.payment?.id ?? null,
        status: result.payment?.status ?? null,
        idempotent: result.idempotent === true,
      },
    };
  }

  /**
   * SET_ORDER_STATUS Ã¢â‚¬â€ the kitchen / the cashier moved the order along.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   */
  async function setOrderStatusOperation(tenantId, terminalId, operation) {
    const orderId = Number(operation.payload.order_id ?? operation.aggregate_id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      throw conflictError({
        code: CONFLICT_CODES.INVALID_OPERATION,
        message: "A SET_ORDER_STATUS needs an order_id.",
      });
    }

    const state = await readOrderState(tenantId, orderId);
    await requireOwnership(tenantId, terminalId, orderId, state);

    const version = evaluateVersion(
      operation.expected_version,
      Number(state.order.sync_version || 0)
    );
    if (!version.ok) {
      throw conflictError({
        code: version.code,
        order_id: orderId,
        message: version.message,
        details: version.details,
      });
    }

    const status = String(operation.payload.status || "").trim();
    if (!status) {
      throw conflictError({
        code: CONFLICT_CODES.INVALID_OPERATION,
        order_id: orderId,
        message: "A SET_ORDER_STATUS needs a status.",
      });
    }

    const updated = await adapter.setOrderStatus(tenantId, {
      order_id: orderId,
      status,
      username: operation.payload.username ?? null,
    });

    await adapter.bumpOrderVersion(tenantId, orderId, 1);
    await adapter.appendEvent(tenantId, {
      entity_type: "order",
      entity_id: String(orderId),
      operation: "updated",
      payload: { order_id: orderId, status },
      origin_terminal_id: terminalId,
    });

    return { result: { order_id: orderId, status: updated?.status ?? status } };
  }

  /**
   * VOID_ORDER Ã¢â‚¬â€ the order was cancelled.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   */
  async function voidOrderOperation(tenantId, terminalId, operation) {
    const orderId = Number(operation.payload.order_id ?? operation.aggregate_id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      throw conflictError({
        code: CONFLICT_CODES.INVALID_OPERATION,
        message: "A VOID_ORDER needs an order_id.",
      });
    }

    const state = await readOrderState(tenantId, orderId);
    await requireOwnership(tenantId, terminalId, orderId, state);

    const financial = evaluateFinancialImmutability({
      operationType: OPERATION_TYPES.VOID_ORDER,
      state,
    });
    if (!financial.allowed) {
      throw conflictError({
        code: financial.code,
        order_id: orderId,
        message: financial.message,
      });
    }

    await adapter.voidOrder(tenantId, {
      order_id: orderId,
      reason_id: operation.payload.reason_id ?? null,
      username: operation.payload.username ?? null,
    });

    await adapter.bumpOrderVersion(tenantId, orderId, 1);
    await adapter.appendEvent(tenantId, {
      entity_type: "order",
      entity_id: String(orderId),
      operation: "updated",
      payload: { order_id: orderId, status: "cancelled" },
      origin_terminal_id: terminalId,
    });

    return { result: { order_id: orderId, status: "cancelled" } };
  }

  /**
   * VOID_ORDER_ITEM Ã¢â‚¬â€ one line was sent back.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   */
  async function voidOrderItemOperation(tenantId, terminalId, operation) {
    const orderId = Number(operation.payload.order_id ?? operation.aggregate_id);
    const itemId = Number(operation.payload.order_item_id ?? operation.payload.item_id);
    if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(itemId) || itemId <= 0) {
      throw conflictError({
        code: CONFLICT_CODES.INVALID_OPERATION,
        message: "A VOID_ORDER_ITEM needs an order_id and an order_item_id.",
      });
    }

    const state = await readOrderState(tenantId, orderId);
    await requireOwnership(tenantId, terminalId, orderId, state);

    const financial = evaluateFinancialImmutability({
      operationType: OPERATION_TYPES.VOID_ORDER_ITEM,
      state,
    });
    if (!financial.allowed) {
      throw conflictError({
        code: financial.code,
        order_id: orderId,
        message: financial.message,
      });
    }

    await adapter.voidOrderItem(tenantId, {
      order_id: orderId,
      order_item_id: itemId,
      reason_id: operation.payload.reason_id ?? null,
      username: operation.payload.username ?? null,
    });

    await adapter.bumpOrderVersion(tenantId, orderId, 1);
    await adapter.appendEvent(tenantId, {
      entity_type: "order",
      entity_id: String(orderId),
      operation: "updated",
      payload: { order_id: orderId, order_item_id: itemId, voided: true },
      origin_terminal_id: terminalId,
    });

    return { result: { order_id: orderId, order_item_id: itemId, voided: true } };
  }

  /**
   * CLAIM_ORDER / STEAL_ORDER / RELEASE_ORDER Ã¢â‚¬â€ ownership transitions.
   * @param {number} tenantId
   * @param {string} terminalId
   * @param {object} operation
   * @param {"claim"|"steal"|"release"} mode
   */
  async function takeoverOperation(tenantId, terminalId, operation, mode) {
    const orderId = Number(operation.payload.order_id ?? operation.aggregate_id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      throw conflictError({
        code: CONFLICT_CODES.INVALID_OPERATION,
        message: `${mode.toUpperCase()}_ORDER needs an order_id.`,
      });
    }

    const state = await readOrderState(tenantId, orderId);
    const lock = await adapter.getOrderLock(tenantId, orderId);

    if (mode === "release") {
      if (lock && String(lock.terminal_id) !== String(terminalId)) {
        const verdict = evaluateOwnership(lock, terminalId, { now: now() });
        if (!verdict.allowed) {
          throw conflictError({
            code: verdict.code,
            order_id: orderId,
            message: verdict.message,
            details: verdict.details,
          });
        }
      }
      await adapter.deleteOrderLock(tenantId, orderId);
      await adapter.appendEvent(tenantId, {
        entity_type: "order",
        entity_id: String(orderId),
        operation: "updated",
        payload: { order_id: orderId, owner_terminal_id: null },
        origin_terminal_id: terminalId,
      });
      return { result: { order_id: orderId, owner_terminal_id: null, released: true } };
    }

    const verdict = evaluateTakeover(lock, {
      now: now(),
      force: operation.payload.force === true,
    });

    if (!verdict.allowed) {
      throw conflictError({
        code: verdict.code,
        order_id: orderId,
        message: verdict.message,
        details: verdict.details,
      });
    }

    await adapter.setOrderLock(tenantId, {
      order_id: orderId,
      terminal_id: terminalId,
      version: Number(lock?.version || 0) + 1,
      heartbeat_at: new Date(now()),
      reason: mode,
    });

    await adapter.appendEvent(tenantId, {
      entity_type: "order",
      entity_id: String(orderId),
      operation: "updated",
      payload: { order_id: orderId, owner_terminal_id: terminalId, takeover: mode },
      origin_terminal_id: terminalId,
    });

    return {
      result: {
        order_id: orderId,
        owner_terminal_id: terminalId,
        takeover: mode,
        forced: verdict.reason === "forced",
      },
    };
  }

  /* ---------------------------------------------------------------------- */
  /* pull                                                                    */
  /* ---------------------------------------------------------------------- */

  /**
   * The changes a terminal has not seen yet.
   * @param {number} tenantId
   * @param {object} payload {terminal_id, cursor, limit}
   */
  async function pull(tenantId, payload = {}) {
    const terminalId = String(payload.terminal_id ?? payload.terminalId ?? "").trim();
    if (!terminalId) {
      throw AppError.badRequest("TERMINAL_ID_REQUIRED", "terminal_id is required");
    }

    const limit = Math.min(Math.max(Number(payload.limit) || 200, 1), 500);
    const cursor = cursors.normalizeCursor(payload.cursor ?? payload.last_cursor ?? 0);

    const events = await adapter.listEvents(tenantId, cursor, limit);
    const highWatermark = await adapter.getHighWatermark(tenantId);
    const nextCursor = events.length ? Number(events[events.length - 1].cursor) : cursor;

    await adapter.setTerminalCursor(tenantId, terminalId, nextCursor);

    return {
      protocol_version: PROTOCOL_VERSION,
      events,
      cursor: nextCursor,
      high_watermark: highWatermark,
      has_more: nextCursor < highWatermark && events.length === limit,
      server_time: new Date(now()).toISOString(),
    };
  }

  /* ---------------------------------------------------------------------- */
  /* status                                                                  */
  /* ---------------------------------------------------------------------- */

  /**
   * What the terminal needs to render its sync badge.
   * @param {number} tenantId
   * @param {object} payload {terminal_id}
   */
  async function status(tenantId, payload = {}) {
    const terminalId = String(payload.terminal_id ?? payload.terminalId ?? "").trim();
    const terminal = terminalId ? await adapter.getTerminal(tenantId, terminalId) : null;
    const conflicts = await adapter.listConflicts(tenantId, { limit: 50 });

    return {
      protocol_version: PROTOCOL_VERSION,
      schema_version: SCHEMA_VERSION,
      terminal: terminal
        ? {
            terminal_id: terminal.terminal_id,
            label: terminal.label ?? null,
            status: terminal.status || "active",
            last_cursor: Number(terminal.last_cursor || 0),
            last_heartbeat_at: terminal.last_heartbeat_at || null,
          }
        : null,
      high_watermark: await adapter.getHighWatermark(tenantId),
      open_conflicts: conflicts.length,
      conflicts,
    };
  }

  return {
    handshake,
    snapshot,
    reserveNumbers,
    push,
    pull,
    status,
  };
}

/* -------------------------------------------------------------------------- */
/* The MySQL adapter                                                            */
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

/**
 * Build the MySQL backed adapter of the sync protocol.
 *
 * The database pool is loaded lazily so this module stays importable in a
 * test process that has no DATABASE_URL configured.
 *
 * @param {object} [options]
 * @param {object} [options.pool]  a pool implementation (tests)
 */
function createMysqlAdapter(options = {}) {
  let poolModule = options.pool || null;
  function pool() {
    if (!poolModule) poolModule = require("../db/pool");
    return poolModule;
  }

  let posService = null;
  function pos() {
    if (!posService) posService = require("./pos.service");
    return posService;
  }

  let paymentService = null;
  function payments() {
    if (!paymentService) paymentService = require("./payment.service");
    return paymentService;
  }

  let voidService = null;
  function voids() {
    if (!voidService) voidService = require("./void.service");
    return voidService;
  }

  return {
    /* ---------------- terminals ---------------- */

    async registerTerminal(tenantId, terminal) {
      const { query, queryOne } = pool();
      await query(
        `INSERT INTO sync_terminals
           (tenant_id, terminal_id, label, outlet_id, protocol_version, schema_version,
            status, last_cursor, last_heartbeat_at, metadata)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label),
                                 outlet_id = VALUES(outlet_id),
                                 protocol_version = VALUES(protocol_version),
                                 schema_version = VALUES(schema_version),
                                 status = 'active',
                                 last_heartbeat_at = VALUES(last_heartbeat_at),
                                 metadata = VALUES(metadata)`,
        [
          tenantId,
          terminal.terminal_id,
          terminal.label ?? null,
          terminal.outlet_id ?? null,
          Number(terminal.protocol_version || PROTOCOL_VERSION),
          Number(terminal.schema_version || SCHEMA_VERSION),
          Number(terminal.last_cursor || 0),
          terminal.heartbeat_at ?? null,
          terminal.metadata === null || terminal.metadata === undefined
            ? null
            : JSON.stringify(terminal.metadata),
        ]
      );
      const row = await queryOne(
        `SELECT * FROM sync_terminals WHERE tenant_id = ? AND terminal_id = ? LIMIT 1`,
        [tenantId, terminal.terminal_id]
      );
      return row || terminal;
    },

    async getTerminal(tenantId, terminalId) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT * FROM sync_terminals WHERE tenant_id = ? AND terminal_id = ? LIMIT 1`,
        [tenantId, terminalId]
      );
    },

    async touchTerminal(tenantId, terminalId, extra = {}) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_terminals (tenant_id, terminal_id, last_heartbeat_at, last_cursor)
         VALUES (?, ?, COALESCE(?, NOW()), COALESCE(?, 0))
         ON DUPLICATE KEY UPDATE last_heartbeat_at = COALESCE(VALUES(last_heartbeat_at), last_heartbeat_at),
                                 last_cursor = GREATEST(last_cursor, COALESCE(VALUES(last_cursor), 0))`,
        [
          tenantId,
          terminalId,
          extra.heartbeat_at ?? null,
          extra.cursor ?? null,
        ]
      );
    },

    async setTerminalCursor(tenantId, terminalId, cursor) {
      const { query } = pool();
      await query(
        `UPDATE sync_terminals
            SET last_cursor = GREATEST(last_cursor, ?), last_heartbeat_at = NOW()
          WHERE tenant_id = ? AND terminal_id = ?`,
        [Number(cursor) || 0, tenantId, terminalId]
      );
    },

    async getHighWatermark(tenantId) {
      return cursors.getHighWatermarkDB(tenantId, cursors.SEQUENCES.EVENT);
    },

    /* ---------------- the changefeed ---------------- */

    async appendEvent(tenantId, event) {
      return cursors.appendEventDB(tenantId, event);
    },

    async listEvents(tenantId, cursor, limit) {
      return cursors.listEventsDB(tenantId, cursor, limit);
    },

    /* ---------------- the operation ledger ---------------- */

    async findOperation(tenantId, operationId) {
      const { queryOne } = pool();
      const row = await queryOne(
        `SELECT * FROM sync_operations WHERE tenant_id = ? AND operation_id = ? LIMIT 1`,
        [tenantId, operationId]
      );
      if (!row) return null;
      return { ...row, result: cursors.parseJson(row.result) };
    },

    async saveOperation(tenantId, operation) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_operations
           (tenant_id, operation_id, terminal_id, operation_type, aggregate_type, aggregate_id,
            expected_version, sequence_no, payload_hash, payload, status, result)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status), result = VALUES(result)`,
        [
          tenantId,
          operation.operation_id,
          operation.terminal_id,
          operation.operation_type,
          operation.aggregate_type ?? null,
          operation.aggregate_id ?? null,
          operation.expected_version ?? null,
          operation.sequence_no ?? null,
          operation.payload_hash ?? null,
          operation.payload === undefined ? null : JSON.stringify(operation.payload),
          operation.status || "accepted",
          operation.result === undefined || operation.result === null
            ? null
            : JSON.stringify(operation.result),
        ]
      );
    },

    async saveConflict(tenantId, conflict) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_conflicts
           (tenant_id, operation_id, terminal_id, order_id, code, message, details)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE code = VALUES(code), message = VALUES(message),
                                 details = VALUES(details), resolved = 0, resolved_at = NULL`,
        [
          tenantId,
          conflict.operation_id || `unknown:${Date.now()}`,
          conflict.terminal_id || "",
          conflict.order_id ?? null,
          conflict.code,
          String(conflict.message || "").slice(0, 500),
          conflict.details ? JSON.stringify(conflict.details) : null,
        ]
      );
    },

    async listConflicts(tenantId, filters = {}) {
      const { query } = pool();
      const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
      const rows = await query(
        `SELECT id, operation_id, terminal_id, order_id, code, message, details, resolved, created_at
           FROM sync_conflicts
          WHERE tenant_id = ? AND resolved = 0
          ORDER BY id DESC
          LIMIT ?`,
        [tenantId, limit]
      );
      return rows.map((row) => ({ ...row, details: cursors.parseJson(row.details) }));
    },

    /* ---------------- the owner terminal of an order ---------------- */

    async getOrderLock(tenantId, orderId) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT * FROM sync_order_locks WHERE tenant_id = ? AND order_id = ? LIMIT 1`,
        [tenantId, orderId]
      );
    },

    async setOrderLock(tenantId, lock) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_order_locks
           (tenant_id, order_id, terminal_id, version, heartbeat_at, acquired_at)
         VALUES (?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE terminal_id = VALUES(terminal_id),
                                 version = VALUES(version),
                                 heartbeat_at = VALUES(heartbeat_at)`,
        [
          tenantId,
          lock.order_id,
          lock.terminal_id,
          Number(lock.version || 1),
          lock.heartbeat_at ?? null,
        ]
      );
      await query(
        `UPDATE orders
            SET owner_terminal_id = ?, sync_locked_at = ?
          WHERE id = ? AND tenant_id = ?`,
        [lock.terminal_id, lock.heartbeat_at ?? null, lock.order_id, tenantId]
      );
    },

    async deleteOrderLock(tenantId, orderId) {
      const { query } = pool();
      await query(`DELETE FROM sync_order_locks WHERE tenant_id = ? AND order_id = ?`, [
        tenantId,
        orderId,
      ]);
      await query(
        `UPDATE orders SET owner_terminal_id = NULL WHERE id = ? AND tenant_id = ?`,
        [orderId, tenantId]
      );
    },

    async bumpOrderVersion(tenantId, orderId, delta = 1) {
      const { query } = pool();
      await query(
        `UPDATE orders SET sync_version = COALESCE(sync_version, 0) + ? WHERE id = ? AND tenant_id = ?`,
        [Number(delta) || 1, orderId, tenantId]
      );
    },

    /* ---------------- the order state ---------------- */

    async getOrderState(tenantId, orderId) {
      const { queryOne } = pool();
      const order = await queryOne(
        `SELECT id, status, payment_status, sync_version, owner_terminal_id, invoice_id
           FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1`,
        [orderId, tenantId]
      );
      if (!order) return null;

      let invoice = null;
      if (order.invoice_id) {
        invoice = await queryOne(
          `SELECT id, total, paid_amount, status FROM invoices WHERE id = ? AND tenant_id = ? LIMIT 1`,
          [order.invoice_id, tenantId]
        );
      }

      const captured = await queryOne(
        `SELECT COUNT(*) AS payment_count, COALESCE(SUM(amount), 0) AS captured
           FROM payments
          WHERE tenant_id = ? AND order_id = ? AND status IN ('captured','settled','authorized')`,
        [tenantId, orderId]
      );

      const capturedMinor = Math.round(Number(captured?.captured || 0) * 100);
      const invoiceTotalMinor = invoice ? Math.round(Number(invoice.total || 0) * 100) : 0;

      return {
        order: {
          id: Number(order.id),
          status: order.status,
          payment_status: order.payment_status,
          sync_version: Number(order.sync_version || 0),
          owner_terminal_id: order.owner_terminal_id || null,
          invoice_id: order.invoice_id || null,
        },
        invoice: invoice
          ? {
              id: invoice.id,
              total_minor: invoiceTotalMinor,
              paid_minor: Math.round(Number(invoice.paid_amount || 0) * 100),
              status: invoice.status,
            }
          : null,
        captured_minor: capturedMinor,
        has_captured_payments: Number(captured?.payment_count || 0) > 0,
        invoice_settled:
          !!invoice && (invoice.status === "paid" || capturedMinor >= invoiceTotalMinor),
      };
    },

    async getPaymentMethodTypes(tenantId, methodIds) {
      const { query } = pool();
      const ids = [...new Set((methodIds || []).map(Number).filter((v) => Number.isInteger(v) && v > 0))];
      if (!ids.length) return {};
      const rows = await query(
        `SELECT id, method_type FROM payment_methods WHERE tenant_id = ? AND id IN (${idPlaceholders(ids)})`,
        [tenantId, ...ids]
      );
      const out = {};
      for (const row of rows) out[String(row.id)] = row.method_type;
      return out;
    },

    /* ---------------- the domain operations ---------------- */

    async createOrder(tenantId, checkout) {
      return pos().createPosCheckoutDB(tenantId, checkout);
    },

    async capturePayment(tenantId, payload) {
      return payments().createPaymentDB(tenantId, payload);
    },

    async setOrderStatus(tenantId, payload) {
      const { query, queryOne } = pool();
      const status = String(payload.status || "").trim();
      if (!ORDER_STATUSES.includes(status)) {
        throw AppError.badRequest(
          "INVALID_ORDER_STATUS",
          `status must be one of ${ORDER_STATUSES.join(", ")}`
        );
      }
      await query(
        `UPDATE orders SET status = ? WHERE id = ? AND tenant_id = ?`,
        [status, payload.order_id, tenantId]
      );
      return queryOne(`SELECT * FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1`, [
        payload.order_id,
        tenantId,
      ]);
    },

    async voidOrder(tenantId, payload) {
      return voids().voidOrderDB(tenantId, payload.order_id, {
        reason_id: payload.reason_id,
        username: payload.username,
        is_manager: payload.is_manager === true,
        note: payload.note ?? null,
      });
    },

    async voidOrderItem(tenantId, payload) {
      return voids().voidOrderItemDB(tenantId, payload.order_item_id, {
        reason_id: payload.reason_id,
        username: payload.username,
        is_manager: payload.is_manager === true,
      });
    },

    /* ---------------- the reserved number ranges ---------------- */

    async getNumberReservation(tenantId, reservationId) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT * FROM sync_number_reservations WHERE tenant_id = ? AND reservation_id = ? LIMIT 1`,
        [tenantId, reservationId]
      );
    },

    async saveNumberReservation(tenantId, reservation) {
      const { query } = pool();
      await query(
        `INSERT INTO sync_number_reservations
           (tenant_id, reservation_id, terminal_id, series, scope_id, start_no, end_no, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status)`,
        [
          tenantId,
          reservation.reservation_id,
          reservation.terminal_id,
          reservation.series,
          reservation.scope_id || "",
          reservation.start_no,
          reservation.end_no,
          reservation.status || "active",
        ]
      );
    },

    async nextNumberRange(tenantId, { series, scope_id: scopeId, count }) {
      const { query, withTransaction } = pool();
      const scope = scopeId || "";

      return withTransaction(async (conn) => {
        const [rows] = await conn.query(
          `SELECT next_value FROM sync_number_counters
            WHERE tenant_id = ? AND series = ? AND scope_id = ? FOR UPDATE`,
          [tenantId, series, scope]
        );

        const start = (Number(rows[0]?.next_value) || 0) + 1;
        const end = start + Number(count) - 1;

        if (rows.length) {
          await conn.query(
            `UPDATE sync_number_counters SET next_value = ? WHERE tenant_id = ? AND series = ? AND scope_id = ?`,
            [end, tenantId, series, scope]
          );
        } else {
          await conn.query(
            `INSERT INTO sync_number_counters (tenant_id, series, scope_id, next_value)
             VALUES (?, ?, ?, ?)`,
            [tenantId, series, scope, end]
          );
        }

        return { start, end };
      });
    },

    /* ---------------- the master data ---------------- */

    async getSnapshotRows(tenantId, table, { after_id: afterId, limit }) {
      const { query } = pool();
      const statement = SNAPSHOT_STATEMENTS[table];
      if (!statement) return [];

      const after = Number(afterId) || 0;
      const rows = await query(statement, [tenantId, after, limit]);
      return rows;
    },
  };
}

let defaultService = null;

/**
 * The shared sync service (MySQL backed).
 * @returns {{handshake:Function, snapshot:Function, reserveNumbers:Function, push:Function, pull:Function, status:Function}}
 */
function getSyncService() {
  if (!defaultService) {
    defaultService = createSyncService(createMysqlAdapter());
  }
  return defaultService;
}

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
  createSyncService,
  hashPayload,
  canonicalJson,
  resolvePaymentMethodType,
  evaluateOfflinePayments,
  evaluateOwnership,
  evaluateTakeover,
  evaluateVersion,
  evaluateFinancialImmutability,
  normalizeOperation,
  createMysqlAdapter,
  getSyncService,
  ORDER_STATUSES,
  CAPTURED_PAYMENT_STATUSES,
};

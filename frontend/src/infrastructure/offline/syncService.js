/**
 * The sync worker of the terminal.
 *
 * The worker is the only thing that talks to the server on behalf of the
 * POS. It
 *
 *   1. probes the backend and updates the connectivity state,
 *   2. drains the outbox (push) with a backoff for the transport failures,
 *   3. pulls the changes the server made (pull),
 *   4. retries the conflicts automatically a bounded number of times and
 *      then surfaces them to the operator.
 *
 * The state of the worker is published through a subscribe callback so the
 * status indicator can render it.
 */

import { posStore, META_KEYS, MASTER_KEYS, mergeMasterRecords } from "./posStore";
import {
  CONNECTIVITY_STATE,
  DEGRADED_LATENCY_MS,
  PROBE_TIMEOUT_MS,
  allowsSync,
  evaluateConnectivity,
} from "./connectivity";
import {
  conflictAutoRetryEligible,
  conflictAutoRetryExhausted,
  isAutoRetryable,
  noteConflictAutoRetry,
} from "./conflictPolicy";
import { OUTBOX_STATUS, selectReadyRows } from "./outbox";
import * as client from "./syncClient";
import { PROTOCOL_VERSION, SCHEMA_VERSION } from "./syncClient";
import { reservationIdFor, NUMBER_SERIES } from "./numberPool";

/** The phases the worker goes through. */
export const SYNC_PHASE = Object.freeze({
  IDLE: "idle",
  PROBING: "probing",
  SYNCING: "syncing",
  OFFLINE: "offline",
  CONFLICT: "conflict",
  ERROR: "error",
});

/** The maximum operations the server accepts in one push. Force-pushed rows are chunked to this size. */
export const MAX_PUSH_BATCH = 200;

/** The listeners of the worker. */
const listeners = new Set();

/** The published state of the worker. */
const state = {
  phase: SYNC_PHASE.IDLE,
  connectivity: CONNECTIVITY_STATE.ONLINE,
  connectivityReason: "not_probed",
  pendingCount: 0,
  failedCount: 0,
  conflictCount: 0,
  lastSyncedAt: null,
  lastError: null,
  lastLatencyMs: 0,
};

/** The auto-retry state of the conflicts, keyed by operation id. */
const conflictRetryState = new Map();

let running = false;
let rerun = false;
let timer = null;

/**
 * Publish the state to the listeners.
 * @param {object} patch
 */
function publish(patch) {
  Object.assign(state, patch);
  for (const listener of listeners) {
    try {
      listener({ ...state });
    } catch (error) {
      /* a broken listener must not break the worker */
    }
  }
}

/**
 * Subscribe to the state of the worker.
 * @param {(state:object) => void} listener
 * @returns {() => void} the unsubscribe function
 */
export function subscribe(listener) {
  listeners.add(listener);
  listener({ ...state });
  return () => listeners.delete(listener);
}

/**
 * The current state of the worker.
 * @returns {object}
 */
export function getState() {
  return { ...state };
}

/**
 * Probe the backend and update the connectivity state.
 * @returns {Promise<{state:string, reason:string}>}
 */
export async function refreshConnectivity() {
  publish({ phase: SYNC_PHASE.PROBING });

  const navigatorOnline =
    typeof navigator === "undefined" ? true : navigator.onLine !== false;
  const probe = await client.probe(PROBE_TIMEOUT_MS);

  const verdict = evaluateConnectivity({
    navigatorOnline,
    probe,
    degradedLatencyMs: DEGRADED_LATENCY_MS,
    current: state.connectivity,
  });

  publish({
    connectivity: verdict.state,
    connectivityReason: verdict.reason,
    lastLatencyMs: verdict.latencyMs,
    phase:
      verdict.state === CONNECTIVITY_STATE.OFFLINE ? SYNC_PHASE.OFFLINE : SYNC_PHASE.IDLE,
  });

  return verdict;
}

/**
 * Hydrate the master data (menu, settings) from the server.
 * @returns {Promise<boolean>}
 */
export async function hydrateSnapshot() {
  const terminalId = await posStore.getTerminalId();
  let resumeToken = await posStore.getMeta(META_KEYS.SNAPSHOT_TOKEN);
  const resumed = Boolean(resumeToken);
  const seenTables = new Set();
  let complete = false;
  let pages = 0;

  while (!complete && pages < 200) {
    pages += 1;

    const page = await client.snapshot({
      terminal_id: terminalId,
      protocol_version: PROTOCOL_VERSION,
      schema_version: SCHEMA_VERSION,
      limit: 200,
      resume_token: resumeToken || undefined,
    });

    const serverProtocol = page?.protocol_version;
    const serverSchema = page?.schema_version;
    if (
      (serverProtocol !== undefined && serverProtocol !== null && Number(serverProtocol) !== PROTOCOL_VERSION) ||
      (serverSchema !== undefined && serverSchema !== null && Number(serverSchema) !== SCHEMA_VERSION)
    ) {
      const unsyncedCount =
        typeof posStore.countUnsyncedOutbox === "function"
          ? await posStore.countUnsyncedOutbox()
          : (await posStore.getOutboxRows()).filter((row) =>
              ["pending", "failed", "conflict"].includes(row.status)
            ).length;
      // Never wipe orders/outbox on a version mismatch: only drop the
      // versioned master snapshot so the next hydration can refetch it.
      // Unsynced sales stay in the outbox (throw and keep data).
      if (typeof posStore.clearMasterSnapshots === "function") {
        await posStore.clearMasterSnapshots();
      }
      const error = new Error(
        unsyncedCount > 0
          ? `Sync version mismatch (server protocol ${serverProtocol} schema ${serverSchema}, terminal protocol ${PROTOCOL_VERSION} schema ${SCHEMA_VERSION}). Wipe refused: ${unsyncedCount} unsynced outbox rows preserved; master snapshot cleared, resync required.`
          : `Sync version mismatch (server protocol ${serverProtocol} schema ${serverSchema}, terminal protocol ${PROTOCOL_VERSION} schema ${SCHEMA_VERSION}). Master snapshot cleared; local orders/outbox preserved, resync required.`
      );
      error.code = "SYNC_VERSION_MISMATCH";
      error.unsyncedCount = unsyncedCount;
      throw error;
    }

    const records = page?.page?.records || [];
    if (records.length && page?.page?.table) {
      const table = page.page.table;
      if (resumed || seenTables.has(table)) {
        if (typeof posStore.appendMasterData === "function") {
          await posStore.appendMasterData(table, records);
        } else {
          const existing = await posStore.getMasterData(table);
          await posStore.cacheMasterData(table, mergeMasterRecords(existing, records));
        }
      } else {
        await posStore.cacheMasterData(table, records);
      }
      seenTables.add(table);
    }

    resumeToken = page?.resume_token || null;
    complete = page?.complete === true;
    await posStore.setMeta(META_KEYS.SNAPSHOT_TOKEN, resumeToken);
    if (serverProtocol !== undefined && serverProtocol !== null) {
      await posStore.setMeta(META_KEYS.PROTOCOL_VERSION, Number(serverProtocol));
    }
    if (serverSchema !== undefined && serverSchema !== null) {
      await posStore.setMeta(META_KEYS.SCHEMA_VERSION, Number(serverSchema));
    }
  }

  await posStore.setMeta(META_KEYS.HYDRATED, true);
  await posStore.setMeta(META_KEYS.HYDRATED_AT, new Date().toISOString());
  return complete;
}

/** Is the cached snapshot stale (never hydrated, wrong version, or expired)? */
export async function isSnapshotStale(options = {}) {
  const maxAgeMs = options.maxAgeMs ?? 24 * 60 * 60 * 1000;
  const hydrated = await posStore.getMeta(META_KEYS.HYDRATED);
  if (!hydrated) return true;
  const protocol = await posStore.getMeta(META_KEYS.PROTOCOL_VERSION);
  const schema = await posStore.getMeta(META_KEYS.SCHEMA_VERSION);
  if (protocol !== null && Number(protocol) !== PROTOCOL_VERSION) return true;
  if (schema !== null && Number(schema) !== SCHEMA_VERSION) return true;
  const hydratedAt = await posStore.getMeta(META_KEYS.HYDRATED_AT);
  if (!hydratedAt) return true;
  return Date.now() - new Date(hydratedAt).getTime() > maxAgeMs;
}

/**
 * Reserve the number ranges this terminal needs (invoice + order_token).
 * @returns {Promise<object>}
 */
export async function reserveNumbers() {
  const terminalId = await posStore.getTerminalId();
  const reservations = {};
  for (const series of NUMBER_SERIES.filter((s) => s === "invoice" || s === "order_token")) {
    const reservation = await client.reserveNumbers({
      terminal_id: terminalId,
      series,
      count: 50,
      reservation_id: reservationIdFor(terminalId, series),
    });
    await posStore.saveNumberReservation(reservation);
    reservations[series] = reservation;
  }
  return reservations;
}

/**
 * Send the outbox.
 * @param {object} [options]
 * @returns {Promise<{accepted:string[], conflicts:object[]}>}
 */
export async function pushOutbox(options = {}) {
  const terminalId = await posStore.getTerminalId();
  const rows = options.force
    ? (await posStore.getOutboxRows()).filter(
        (row) =>
          row.status === OUTBOX_STATUS.PENDING || row.status === OUTBOX_STATUS.FAILED
      )
    : await posStore.getReadyOutboxRows();

  if (!rows.length) return { accepted: [], conflicts: [] };

  // Sync-now can queue more than the server's 200-per-push limit: chunk the
  // force push into <=200 batches (order preserved) instead of failing with
  // a single TOO_MANY_OPERATIONS.
  const acceptedAll = [];
  const conflictsAll = [];

  for (let offset = 0; offset < rows.length; offset += MAX_PUSH_BATCH) {
    const chunk = rows.slice(offset, offset + MAX_PUSH_BATCH);
    const operations = chunk.map((row) => ({
      operation_id: row.operation_id,
      operation_type: row.operation_type,
      aggregate_type: row.aggregate_type,
      aggregate_id: row.aggregate_id,
      expected_version: row.expected_version ?? null,
      sequence: row.sequence,
      offline: row.offline === true,
      payload: row.payload,
    }));

    let result;
    try {
      result = await client.push({ terminal_id: terminalId, operations });
    } catch (error) {
      /* A transport failure is not a refusal: the rows stay in the outbox and
       * the backoff decides when they are sent again. Only this chunk is
       * marked failed; later chunks were never sent and stay pending. */
      await posStore.markOutboxFailed(chunk, error?.message || "network_error");
      await refreshCounts();
      throw error;
    }

    const accepted = [...(result?.accepted || []), ...(result?.replays || [])];
    if (accepted.length) await posStore.markOutboxAccepted(accepted);

    for (const conflict of result?.conflicts || []) {
      const row = chunk.find((item) => item.operation_id === conflict.operation_id);
      if (!row) continue;
      await posStore.markOutboxConflict(row, conflict);
      if (isAutoRetryable(conflict)) {
        conflictRetryState.set(
          conflict.operation_id,
          noteConflictAutoRetry(conflictRetryState.get(conflict.operation_id))
        );
      }
    }

    acceptedAll.push(...accepted);
    conflictsAll.push(...(result?.conflicts || []));
  }

  await refreshCounts();
  return { accepted: acceptedAll, conflicts: conflictsAll };
}

/**
 * Fetch the changes of the server.
 * @returns {Promise<number>} the number of events that were applied
 */
export async function pullChanges() {
  const terminalId = await posStore.getTerminalId();
  let cursor = Number(await posStore.getMeta(META_KEYS.CURSOR)) || 0;
  let applied = 0;
  let hasMore = true;

  while (hasMore) {
    const page = await client.pull({ terminal_id: terminalId, cursor, limit: 200 });
    for (const event of page?.events || []) {
      await applyEvent(event);
      applied += 1;
    }
    cursor = Number(page?.cursor) || cursor;
    hasMore = page?.has_more === true;
    await posStore.setMeta(META_KEYS.CURSOR, cursor);
  }

  await posStore.setMeta(META_KEYS.LAST_SYNC_AT, new Date().toISOString());
  return applied;
}

/**
 * Apply one event of the server on the local store.
 *
 * The events of the terminal's own sales carry the client request id, so the
 * local sale can be linked to the order the server created for it.
 *
 * @param {object} event
 */
async function applyEvent(event) {
  if (!event || !event.entity_type) return;

  const clientRequestId = event.payload?.client_request_id;
  if (!clientRequestId) return;

  const local = await posStore.updateLocalOrder(clientRequestId, {
    server_order_id: event.payload.order_id ?? null,
    server_invoice_id: event.payload.invoice_id ?? null,
  });

  if (local) {
    await posStore.setMeta(META_KEYS.LAST_SYNC_AT, new Date().toISOString());
  }
}

/**
 * Retry the conflicts that are eligible, a bounded number of times.
 * @returns {Promise<number>} the number of conflicts that were re-queued
 */
export async function autoRetryConflicts() {
  const conflicts = await posStore.getOpenConflicts();
  if (!conflicts.length) return 0;

  const now = Date.now();
  let count = 0;

  for (const conflict of conflicts) {
    const retryState = conflictRetryState.get(conflict.operation_id);
    if (conflictAutoRetryExhausted(retryState)) continue;
    if (!conflictAutoRetryEligible(retryState, now)) continue;
    if (!isAutoRetryable(conflict)) continue;

    await posStore.retryConflict(conflict.operation_id);
    conflictRetryState.set(conflict.operation_id, noteConflictAutoRetry(retryState, now));
    count += 1;
  }

  if (count) await refreshCounts();
  return count;
}

/**
 * Refresh the counters of the badge.
 */
export async function refreshCounts() {
  const summary = await posStore.getOutboxSummary();
  const conflicts = await posStore.getOpenConflicts();

  publish({
    pendingCount: summary.pending,
    failedCount: summary.failed,
    conflictCount: conflicts.length,
    phase: conflicts.length ? SYNC_PHASE.CONFLICT : state.phase,
  });
}

/**
 * One full sync cycle: push, pull, retry the conflicts.
 *
 * @param {object} [options]
 * @param {boolean} [options.force] ignore the backoff
 * @returns {Promise<object>}
 */
export async function synchronize(options = {}) {
  if (running) {
    rerun = true;
    return { skipped: true };
  }

  running = true;

  try {
    do {
      rerun = false;
      publish({ phase: SYNC_PHASE.SYNCING, lastError: null });

      const connectivity = await refreshConnectivity();
      if (!allowsSync(connectivity.state)) {
        publish({ phase: SYNC_PHASE.OFFLINE });
        return { offline: true };
      }

      try {
        await pushOutbox({ force: options.force === true });
        await pullChanges();
        const retried = await autoRetryConflicts();

        publish({
          phase: (await posStore.getOpenConflicts()).length
            ? SYNC_PHASE.CONFLICT
            : SYNC_PHASE.IDLE,
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
          retried,
        });
      } catch (error) {
        publish({
          phase:
            state.connectivity === CONNECTIVITY_STATE.OFFLINE
              ? SYNC_PHASE.OFFLINE
              : SYNC_PHASE.ERROR,
          lastError: error?.message || String(error),
        });
        throw error;
      }
    } while (rerun);

    return { ok: true };
  } finally {
    running = false;
  }
}

/**
 * The operator pressed "Sync now": ignore the backoff and go.
 * @returns {Promise<object>}
 */
export async function syncNow() {
  return synchronize({ force: true });
}

/**
 * The operator retries one conflict by hand.
 * @param {string} operationId
 */
export async function retryConflict(operationId) {
  conflictRetryState.delete(operationId);
  await posStore.retryConflict(operationId);
  await refreshCounts();
  return synchronize({ force: true });
}

/**
 * The operator discards one conflict.
 * @param {string} operationId
 */
export async function discardConflict(operationId) {
  conflictRetryState.delete(operationId);
  await posStore.discardConflict(operationId);
  await refreshCounts();
  return true;
}

/**
 * Start the worker: probe now, hydrate when the cache is stale, then keep a
 * slow heartbeat. Hydrating only from the manual "Sync now" button left a
 * fresh terminal with no menu until an operator pressed it.
 * @param {object} [options] {intervalMs, maxSnapshotAgeMs}
 */
export async function start(options = {}) {
  const intervalMs = options.intervalMs || 30_000;

  await refreshConnectivity();

  try {
    if (allowsSync(state.connectivity) && (await isSnapshotStale({ maxAgeMs: options.maxSnapshotAgeMs }))) {
      await hydrateSnapshot();
      await reserveNumbers().catch(() => null);
    }
  } catch (error) {
    publish({ lastError: error?.message || String(error) });
  }

  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    synchronize().catch(() => {
      /* the state already carries the error */
    });
  }, intervalMs);

  if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
      refreshConnectivity().then(() => synchronize({ force: true }));
    });
    window.addEventListener("offline", () => {
      publish({
        connectivity: CONNECTIVITY_STATE.OFFLINE,
        connectivityReason: "browser_offline",
        phase: SYNC_PHASE.OFFLINE,
      });
    });
  }

  return true;
}

/**
 * Stop the worker.
 */
export function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  return true;
}

export { MASTER_KEYS, META_KEYS, selectReadyRows };

/**
 * Convenience re-exports: the conflict records live in the local store, but the
 * UI reads them through the sync service. Exported here so a consumer does not
 * need to know where the data actually lives.
 */
export const getOpenConflicts = () => posStore.getOpenConflicts();
export const getOutboxSummary = () => posStore.getOutboxSummary();

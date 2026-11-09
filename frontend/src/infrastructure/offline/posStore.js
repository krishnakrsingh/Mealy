/**
 * The local-first store of the terminal.
 *
 * This is the only place the POS writes to. A sale is committed here FIRST —
 * to the local order store AND to the outbox, in one transaction — and only
 * afterwards does the sync worker try to reach the server. Online is not a
 * special path: it is the same path, only faster.
 *
 * Everything the terminal needs to keep working during an outage lives here:
 *
 *   orders    — the sales that were taken (pending or already synced)
 *   outbox    — the mutations that still have to reach the server
 *   conflicts — the mutations the server refused; the operator decides
 *   master    — the last known menu / settings, so the terminal can show them
 *   meta      — the terminal id, the pull cursor, the sync bookkeeping
 */

import { STORES, toPromise, withTransaction } from "./idb";
import {
  OUTBOX_STATUS,
  markAttemptFailed,
  markConflicted,
  nextSequence,
  selectReadyRows,
  summarise,
} from "./outbox";
import { consume, selectPool, toPoolRecord } from "./numberPool";
import { buildVoidOrderOperation, buildVoidOrderItemOperation } from "./voidOrder";

/** The meta keys the terminal uses. */
export const META_KEYS = Object.freeze({
  TERMINAL_ID: "terminal_id",
  CURSOR: "cursor",
  SNAPSHOT_TOKEN: "snapshot_token",
  LAST_SYNC_AT: "last_sync_at",
  HYDRATED: "hydrated",
  HYDRATED_AT: "hydrated_at",
  PROTOCOL_VERSION: "protocol_version",
  SCHEMA_VERSION: "schema_version",
});

/** The master-data keys the terminal caches. */
export const MASTER_KEYS = Object.freeze({
  MENU: "menu",
  CATEGORIES: "categories",
  VARIANTS: "menu_item_variants",
  ADDONS: "menu_item_addons",
  TAXES: "taxes",
  TABLES: "store_tables",
  PAYMENT_METHODS: "payment_methods",
  SETTINGS: "tenant_settings",
});

/**
 * A random identifier for this terminal.
 * @returns {string}
 */
function randomId() {
  const cryptoApi = typeof globalThis !== "undefined" ? globalThis.crypto : null;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  return `terminal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Merge one master-data page into the already cached rows.
 *
 * A snapshot table is paged (200 rows per page). Merging by id keeps every
 * page instead of overwriting the cache with only the last page.
 *
 * @param {any} existing cached value for the table (usually an array)
 * @param {any} incoming one snapshot page (usually an array)
 * @returns {any} the merged array, or `incoming` when either side is not an array
 */
export function mergeMasterRecords(existing, incoming) {
  if (!Array.isArray(existing) || !Array.isArray(incoming)) return incoming;
  if (!existing.length) return [...incoming];
  if (!incoming.length) return [...existing];

  const byId = new Map();
  const withoutId = [];
  for (const record of [...existing, ...incoming]) {
    if (record && typeof record === "object" && record.id !== undefined && record.id !== null) {
      byId.set(String(record.id), record);
    } else {
      withoutId.push(record);
    }
  }

  const merged = [...byId.values(), ...withoutId];
  if (!withoutId.length) {
    return merged.sort((a, b) => Number(a.id) - Number(b.id));
  }
  return merged;
}

/**
 * The local-first store.
 */
export const posStore = {
  /**
   * The id of this terminal. It is generated once and never changes: the
   * server uses it to hand out number ranges and to own the orders.
   * @returns {Promise<string>}
   */
  async getTerminalId() {
    const existing = await this.getMeta(META_KEYS.TERMINAL_ID);
    if (existing) return existing;

    const id = randomId();
    await this.setMeta(META_KEYS.TERMINAL_ID, id);
    return id;
  },

  /**
   * Read a meta value.
   * @param {string} key
   * @returns {Promise<any>}
   */
  async getMeta(key) {
    return withTransaction([STORES.META], "readonly", async (stores) => {
      const row = await toPromise(stores[STORES.META].get(key));
      return row ? row.value : null;
    });
  },

  /**
   * Write a meta value.
   * @param {string} key
   * @param {any} value
   */
  async setMeta(key, value) {
    return withTransaction([STORES.META], "readwrite", async (stores) => {
      await toPromise(stores[STORES.META].put({ key, value }));
      return value;
    });
  },

  /**
   * Cache the last known master data.
   * @param {string} key
   * @param {any} value
   * @param {number} [updatedAt]
   */
  async cacheMasterData(key, value, updatedAt = Date.now()) {
    return withTransaction([STORES.MASTER], "readwrite", async (stores) => {
      await toPromise(stores[STORES.MASTER].put({ key, value, updated_at: updatedAt }));
      return value;
    });
  },

  /**
   * Merge one snapshot page into the cached master data (append/merge by id).
   * @param {string} key
   * @param {any} records
   * @param {number} [updatedAt]
   */
  async appendMasterData(key, records, updatedAt = Date.now()) {
    return withTransaction([STORES.MASTER], "readwrite", async (stores) => {
      const row = await toPromise(stores[STORES.MASTER].get(key));
      const existing = row ? row.value : null;
      const merged = mergeMasterRecords(existing, records);
      await toPromise(stores[STORES.MASTER].put({ key, value: merged, updated_at: updatedAt }));
      return merged;
    });
  },

  /**
   * How many outbox rows still have to reach the server (pending / failed /
   * conflict). Accepted and discarded rows are already settled and do not
   * count.
   * @returns {Promise<number>}
   */
  async countUnsyncedOutbox() {
    const rows = await this.getOutboxRows();
    const UNSYNCED = new Set([
      OUTBOX_STATUS.PENDING,
      OUTBOX_STATUS.FAILED,
      OUTBOX_STATUS.CONFLICT,
    ]);
    return (rows || []).filter((row) => UNSYNCED.has(row.status)).length;
  },

  /**
   * Are there unsynced outbox rows that must not be wiped?
   * @returns {Promise<boolean>}
   */
  async hasUnsyncedOutbox() {
    return (await this.countUnsyncedOutbox()) > 0;
  },

  /**
   * Clear ONLY the versioned master snapshots (master store + snapshot
   * bookkeeping). Orders, outbox, conflicts and reservations are preserved.
   * @returns {Promise<boolean>}
   */
  async clearMasterSnapshots() {
    return withTransaction(
      [STORES.MASTER, STORES.META],
      "readwrite",
      async (stores) => {
        await toPromise(stores[STORES.MASTER].clear());
        await toPromise(stores[STORES.META].delete(META_KEYS.HYDRATED));
        await toPromise(stores[STORES.META].delete(META_KEYS.HYDRATED_AT));
        await toPromise(stores[STORES.META].delete(META_KEYS.SNAPSHOT_TOKEN));
        return true;
      }
    );
  },

  /**
   * Read the last known master data.
   * @param {string} key
   * @returns {Promise<any>}
   */
  async getMasterData(key) {
    return withTransaction([STORES.MASTER], "readonly", async (stores) => {
      const row = await toPromise(stores[STORES.MASTER].get(key));
      return row ? row.value : null;
    });
  },

  /**
   * Every cached master-data key.
   * @returns {Promise<object>}
   */
  async getAllMasterData() {
    return withTransaction([STORES.MASTER], "readonly", async (stores) => {
      const rows = await toPromise(stores[STORES.MASTER].getAll());
      const out = {};
      for (const row of rows || []) out[row.key] = row.value;
      return out;
    });
  },

  /**
   * Commit an offline sale.
   *
   * The local order and the outbox row are written in ONE transaction: a
   * crash between the two would lose a sale.
   *
   * @param {object} input
   * @param {string} input.localId
   * @param {string} input.clientRequestId
   * @param {object} input.checkout      the cart + payments
   * @param {number[]} input.paymentMethodIds
   * @returns {Promise<object>} the committed local order
   */
  async commitOfflineSale(input) {
    const now = Date.now();
    /* The client request id IS the identity of the sale: it is the key of
     * the local order and of the outbox row, so the two always match. */
    const clientRequestId = input.clientRequestId || input.localId || randomId();
    const localId = clientRequestId;

    const rows = await this.getOutboxRows();
    const operation = {
      operation_id: clientRequestId,
      operation_type: "CREATE_ORDER",
      aggregate_type: "order",
      aggregate_id: null,
      sequence: nextSequence(rows),
      offline: true,
      status: OUTBOX_STATUS.PENDING,
      attempts: 0,
      next_attempt_at: now,
      created_at: now,
      payload: {
        client_request_id: clientRequestId,
        checkout: input.checkout,
      },
    };

    const localOrder = {
      local_id: localId,
      client_request_id: clientRequestId,
      operation_id: clientRequestId,
      status: "pending",
      offline: true,
      checkout: input.checkout,
      total_minor: Number(input.totalMinor || 0),
      reserved_invoice_no: null,
      reserved_token_no: null,
      created_at: now,
      synced_at: null,
    };

    await withTransaction([STORES.ORDERS, STORES.OUTBOX, STORES.RESERVATIONS], "readwrite", async (stores) => {
      const pools = await toPromise(stores[STORES.RESERVATIONS].getAll());
      for (const [field, series] of [["reserved_invoice_no", "invoice"], ["reserved_token_no", "order_token"]]) {
        const pool = selectPool(pools || [], series);
        if (!pool) continue;
        const { pool: updated, number } = consume(pool);
        if (number === null) continue;
        localOrder[field] = number;
        await toPromise(stores[STORES.RESERVATIONS].put(updated));
        const idx = (pools || []).findIndex((row) => row.reservation_id === pool.reservation_id);
        if (idx >= 0) pools[idx] = updated;
      }
      if (localOrder.reserved_invoice_no !== null || localOrder.reserved_token_no !== null) {
        operation.payload = { ...operation.payload, reserved_invoice_no: localOrder.reserved_invoice_no, reserved_token_no: localOrder.reserved_token_no };
      }
      await toPromise(stores[STORES.ORDERS].put(localOrder));
      await toPromise(stores[STORES.OUTBOX].put(operation));
    });

    return localOrder;
  },

  async saveNumberReservation(reservation) {
    const pool = toPoolRecord(reservation || {});
    if (!pool) return null;
    return withTransaction([STORES.RESERVATIONS], "readwrite", async (stores) => {
      const existing = await toPromise(stores[STORES.RESERVATIONS].get(pool.reservation_id));
      if (existing && Number(existing.next || existing.start) > pool.next) return existing;
      await toPromise(stores[STORES.RESERVATIONS].put({ ...existing, ...pool, next: existing ? Math.max(Number(existing.next || pool.next), pool.next) : pool.next }));
      return pool;
    });
  },

  async listNumberReservations() {
    return withTransaction([STORES.RESERVATIONS], "readonly", async (stores) => {
      const rows = await toPromise(stores[STORES.RESERVATIONS].getAll());
      return [...(rows || [])].sort((a, b) => Number(a.cached_at || 0) - Number(b.cached_at || 0));
    });
  },

  async getNumberReservation(reservationId) {
    return withTransaction([STORES.RESERVATIONS], "readonly", async (stores) => {
      const row = await toPromise(stores[STORES.RESERVATIONS].get(reservationId));
      return row || null;
    });
  },

  async queueVoidOrder(input = {}) {
    const rows = await this.getOutboxRows();
    const operation = buildVoidOrderOperation({ ...input, rows });
    await withTransaction([STORES.OUTBOX], "readwrite", async (stores) => {
      await toPromise(stores[STORES.OUTBOX].put(operation));
    });
    return operation;
  },

  async queueVoidOrderItem(input = {}) {
    const rows = await this.getOutboxRows();
    const operation = buildVoidOrderItemOperation({ ...input, rows });
    await withTransaction([STORES.OUTBOX], "readwrite", async (stores) => {
      await toPromise(stores[STORES.OUTBOX].put(operation));
    });
    return operation;
  },

  /**
   * The server order id of a local sale.
   * @param {string} localId
   * @param {object} patch
   */
  async updateLocalOrder(localId, patch) {
    return withTransaction([STORES.ORDERS], "readwrite", async (stores) => {
      const order = await toPromise(stores[STORES.ORDERS].get(localId));
      if (!order) return null;
      const updated = { ...order, ...patch };
      await toPromise(stores[STORES.ORDERS].put(updated));
      return updated;
    });
  },

  /**
   * The sales this terminal took and that are not on the server yet.
   * @returns {Promise<object[]>}
   */
  async listOfflineSales() {
    return withTransaction([STORES.ORDERS], "readonly", async (stores) => {
      const rows = await toPromise(stores[STORES.ORDERS].getAll());
      return [...(rows || [])].sort((a, b) => Number(b.created_at) - Number(a.created_at));
    });
  },

  /**
   * Every outbox row.
   * @returns {Promise<object[]>}
   */
  async getOutboxRows() {
    return withTransaction([STORES.OUTBOX], "readonly", async (stores) => {
      const rows = await toPromise(stores[STORES.OUTBOX].getAll());
      return [...(rows || [])].sort((a, b) => Number(a.sequence || 0) - Number(b.sequence || 0));
    });
  },

  /**
   * The rows that may be sent now.
   * @param {number} [now]
   * @param {number} [limit]
   * @returns {Promise<object[]>}
   */
  async getReadyOutboxRows(now = Date.now(), limit = 50) {
    return selectReadyRows(await this.getOutboxRows(), now, limit);
  },

  /**
   * Write an outbox row back.
   * @param {object} row
   */
  async putOutboxRow(row) {
    return withTransaction([STORES.OUTBOX], "readwrite", async (stores) => {
      await toPromise(stores[STORES.OUTBOX].put(row));
      return row;
    });
  },

  /**
   * The server accepted these operations.
   * @param {string[]} operationIds
   */
  async markOutboxAccepted(operationIds) {
    const ids = new Set(operationIds || []);
    if (!ids.size) return 0;

    return withTransaction([STORES.OUTBOX, STORES.ORDERS], "readwrite", async (stores) => {
      let count = 0;
      for (const id of ids) {
        const row = await toPromise(stores[STORES.OUTBOX].get(id));
        if (!row) continue;
        await toPromise(
          stores[STORES.OUTBOX].put({ ...row, status: OUTBOX_STATUS.ACCEPTED, accepted_at: Date.now() })
        );
        const order = await toPromise(stores[STORES.ORDERS].get(id));
        if (order) {
          await toPromise(
            stores[STORES.ORDERS].put({ ...order, status: "synced", synced_at: Date.now() })
          );
        }
        count += 1;
      }
      return count;
    });
  },

  /**
   * The transport failed: the row waits for the next backoff.
   * @param {object[]} rows
   * @param {string} error
   */
  async markOutboxFailed(rows, error) {
    const now = Date.now();
    for (const row of rows || []) {
      await this.putOutboxRow(markAttemptFailed(row, { now, error }));
    }
  },

  /**
   * The server refused the operation.
   * @param {object} row
   * @param {object} conflict
   */
  async markOutboxConflict(row, conflict) {
    const updated = markConflicted(row, conflict);

    await this.putOutboxRow(updated);
    await withTransaction([STORES.CONFLICTS], "readwrite", async (stores) => {
      await toPromise(
        stores[STORES.CONFLICTS].put({
          operation_id: updated.operation_id,
          aggregate_id: updated.aggregate_id || null,
          order_id: conflict.order_id ?? null,
          code: conflict.code,
          message: conflict.message,
          details: conflict.details || null,
          attempts: 0,
          next_at: 0,
          resolved: false,
          resolution: null,
          created_at: Date.now(),
        })
      );
    });

    return updated;
  },

  /**
   * The open conflicts.
   * @returns {Promise<object[]>}
   */
  async getOpenConflicts() {
    return withTransaction([STORES.CONFLICTS], "readonly", async (stores) => {
      const rows = await toPromise(stores[STORES.CONFLICTS].getAll());
      return (rows || []).filter((row) => !row.resolved);
    });
  },

  /**
   * The operator retries a conflict: the row goes back into the outbox.
   * @param {string} operationId
   */
  async retryConflict(operationId) {
    const row = await this.getOutboxRow(operationId);
    if (!row) return null;

    const updated = {
      ...row,
      status: OUTBOX_STATUS.PENDING,
      attempts: 0,
      next_attempt_at: Date.now(),
      conflict_code: null,
      conflict_message: null,
    };
    await this.putOutboxRow(updated);

    await withTransaction([STORES.CONFLICTS], "readwrite", async (stores) => {
      const conflict = await toPromise(stores[STORES.CONFLICTS].get(operationId));
      if (conflict) {
        await toPromise(
          stores[STORES.CONFLICTS].put({ ...conflict, resolved: false, resolution: "retry", attempts: 0, next_at: 0 })
        );
      }
    });

    return updated;
  },

  /**
   * The operator discards a conflict: the local change is dropped.
   * @param {string} operationId
   */
  async discardConflict(operationId) {
    const row = await this.getOutboxRow(operationId);
    if (row) {
      await this.putOutboxRow({ ...row, status: OUTBOX_STATUS.DISCARDED, discarded_at: Date.now() });
    }

    await withTransaction([STORES.CONFLICTS], "readwrite", async (stores) => {
      const conflict = await toPromise(stores[STORES.CONFLICTS].get(operationId));
      if (conflict) {
        await toPromise(
          stores[STORES.CONFLICTS].put({ ...conflict, resolved: true, resolution: "discard" })
        );
      }
    });

    return true;
  },

  /**
   * One outbox row.
   * @param {string} operationId
   * @returns {Promise<object|null>}
   */
  async getOutboxRow(operationId) {
    return withTransaction([STORES.OUTBOX], "readonly", async (stores) => {
      const row = await toPromise(stores[STORES.OUTBOX].get(operationId));
      return row || null;
    });
  },

  /**
   * The counters of the outbox.
   * @returns {Promise<{pending:number, failed:number, conflict:number}>}
   */
  async getOutboxSummary() {
    return summarise(await this.getOutboxRows());
  },

  /**
   * Forget everything (a "reload the cache" from the settings screen).
   *
   * Refuses the wipe while unsynced outbox rows exist (pending / failed /
   * conflict): the money of a sale must never disappear because the cache
   * was cleared. Callers that must drop the versioned snapshot should use
   * `clearMasterSnapshots()` instead, which preserves orders/outbox.
   */
  async clearLocalData() {
    const UNSYNCED = new Set([
      OUTBOX_STATUS.PENDING,
      OUTBOX_STATUS.FAILED,
      OUTBOX_STATUS.CONFLICT,
    ]);
    return withTransaction(
      [STORES.ORDERS, STORES.OUTBOX, STORES.CONFLICTS, STORES.MASTER, STORES.RESERVATIONS, STORES.META],
      "readwrite",
      async (stores) => {
        const outboxRows = (await toPromise(stores[STORES.OUTBOX].getAll())) || [];
        const unsynced = outboxRows.filter((row) => UNSYNCED.has(row.status));
        if (unsynced.length) {
          const error = new Error(
            `Refusing to clear local data: ${unsynced.length} unsynced outbox rows (pending/failed/conflict) must be preserved.`
          );
          error.code = "SYNC_WIPE_REFUSED_UNSYNCHED";
          error.unsyncedCount = unsynced.length;
          error.unsyncedOperationIds = unsynced.map((row) => row.operation_id).filter(Boolean);
          throw error;
        }
        await Promise.all([
          toPromise(stores[STORES.ORDERS].clear()),
          toPromise(stores[STORES.OUTBOX].clear()),
          toPromise(stores[STORES.CONFLICTS].clear()),
          toPromise(stores[STORES.MASTER].clear()),
          toPromise(stores[STORES.RESERVATIONS].clear()),
        ]);
        await toPromise(stores[STORES.META].delete(META_KEYS.HYDRATED));
        await toPromise(stores[STORES.META].delete(META_KEYS.HYDRATED_AT));
        await toPromise(stores[STORES.META].delete(META_KEYS.SNAPSHOT_TOKEN));
        return true;
      }
    );
  },
};

export default posStore;

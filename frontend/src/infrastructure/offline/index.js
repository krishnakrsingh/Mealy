/**
 * The offline-first POS infrastructure of the terminal.
 *
 *   idb.js            the IndexedDB wrapper
 *   posStore.js       the local-first store (orders, outbox, conflicts, master)
 *   outbox.js         the retry / backoff policy
 *   offlinePayments.js the "cash only offline" rule
 *   conflictPolicy.js the bounded automatic retry of the conflicts
 *   connectivity.js   the online / offline / degraded state machine
 *   syncClient.js     the HTTP client of the protocol
 *   syncService.js    the worker that drains the outbox and pulls the changes
 *   offlineSale.js    the entry point of an offline sale
 */

export * from "./idb";
export * from "./outbox";
export * from "./offlinePayments";
export * from "./conflictPolicy";
export * from "./connectivity";
export * from "./posStore";
export * from "./syncClient";
export * from "./syncService";
export * from "./offlineSale";
export * from "./numberPool";
export * from "./voidOrder";

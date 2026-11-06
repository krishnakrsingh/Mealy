/**
 * A tiny promise wrapper around IndexedDB.
 *
 * The terminal keeps its own copy of the master data and its outbox in the
 * browser, so the POS keeps working when the network is gone. IndexedDB is
 * the only storage that survives a reload and holds enough room for a menu.
 *
 * No dependency: the browser API is enough.
 */

const DB_NAME = "restropro-terminal";
const DB_VERSION = 2;

/** The object stores of the terminal database. */
export const STORES = Object.freeze({
  ORDERS: "orders",
  OUTBOX: "outbox",
  CONFLICTS: "conflicts",
  MASTER: "master",
  META: "meta",
  RESERVATIONS: "reservations",
});

let dbPromise = null;

/**
 * Is IndexedDB usable in this environment?
 * @returns {boolean}
 */
export function isSupported() {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch (error) {
    return false;
  }
}

/**
 * Open (and upgrade) the terminal database.
 * @param {string} [name]
 * @returns {Promise<IDBDatabase>}
 */
export function openDatabase(name = DB_NAME) {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!isSupported()) {
      reject(new Error("IndexedDB is not available in this browser"));
      return;
    }

    const request = indexedDB.open(name, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORES.ORDERS)) {
        const orders = db.createObjectStore(STORES.ORDERS, { keyPath: "local_id" });
        orders.createIndex("by_status", "status", { unique: false });
        orders.createIndex("by_created", "created_at", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.OUTBOX)) {
        const outbox = db.createObjectStore(STORES.OUTBOX, { keyPath: "operation_id" });
        outbox.createIndex("by_status", "status", { unique: false });
        outbox.createIndex("by_sequence", "sequence", { unique: false });
        outbox.createIndex("by_next_attempt", "next_attempt_at", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.CONFLICTS)) {
        const conflicts = db.createObjectStore(STORES.CONFLICTS, { keyPath: "operation_id" });
        conflicts.createIndex("by_resolved", "resolved", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.MASTER)) {
        db.createObjectStore(STORES.MASTER, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORES.META)) {
        db.createObjectStore(STORES.META, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORES.RESERVATIONS)) {
        const reservations = db.createObjectStore(STORES.RESERVATIONS, { keyPath: "reservation_id" });
        reservations.createIndex("by_series", "series", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open the terminal database"));
  });

  return dbPromise;
}

/**
 * Run `fn` inside a transaction and resolve with its result.
 *
 * @param {string[]} stores
 * @param {"readonly"|"readwrite"} mode
 * @param {(stores: Record<string, IDBObjectStore>, tx: IDBTransaction) => any} fn
 * @returns {Promise<any>}
 */
export async function withTransaction(stores, mode, fn) {
  const db = await openDatabase();
  const names = Array.isArray(stores) ? stores : [stores];

  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(names, mode);
    } catch (error) {
      reject(error);
      return;
    }

    const handles = {};
    for (const name of names) handles[name] = tx.objectStore(name);

    let result;
    let failed = false;
    let pending = false;

    const settle = () => {
      if (failed) return;
      if (pending) return;
      resolve(result);
    };

    tx.oncomplete = () => settle();
    tx.onerror = () => {
      failed = true;
      reject(tx.error || new Error("The terminal database transaction failed"));
    };
    tx.onabort = () => {
      if (!failed) {
        failed = true;
        reject(tx.error || new Error("The terminal database transaction was aborted"));
      }
    };

    try {
      const maybe = fn(handles, tx);
      if (maybe && typeof maybe.then === "function") {
        pending = true;
        maybe.then(
          (value) => {
            result = value;
            pending = false;
            settle();
          },
          (error) => {
            failed = true;
            pending = false;
            try {
              tx.abort();
            } catch (abortError) {
              /* the transaction is already gone */
            }
            reject(error);
          }
        );
      } else {
        result = maybe;
      }
    } catch (error) {
      failed = true;
      try {
        tx.abort();
      } catch (abortError) {
        /* the transaction is already gone */
      }
      reject(error);
    }
  });
}

/**
 * Turn an IDBRequest into a promise.
 * @param {IDBRequest} request
 * @returns {Promise<any>}
 */
export function toPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

/**
 * Close and forget the database (used by the tests and by "reset terminal").
 */
export async function closeDatabase() {
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    db.close();
  } catch (error) {
    /* nothing to close */
  }
  dbPromise = null;
}

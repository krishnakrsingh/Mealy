/**
 * The outbox policy.
 *
 * Every mutation a terminal makes is written to an outbox before it is sent.
 * When the server is unreachable the row stays in the outbox and is retried
 * with an exponential backoff: 2 s, 4 s, 8 s ... capped at 5 minutes. After
 * `MAX_ATTEMPTS` attempts the row is flagged `failed` — it is NOT dropped:
 * the money of a sale must never disappear because the network was down.
 *
 * This module is pure: it never touches the database, so the policy can be
 * unit tested on its own.
 */

/** The first retry waits two seconds. */
export const BACKOFF_BASE_MS = 2000;

/** A retry never waits longer than five minutes. */
export const BACKOFF_MAX_MS = 5 * 60 * 1000;

/** After this many attempts a row is flagged as failed. */
export const MAX_ATTEMPTS = 8;

/** The states of an outbox row. */
export const OUTBOX_STATUS = Object.freeze({
  PENDING: "pending",
  FAILED: "failed",
  CONFLICT: "conflict",
  ACCEPTED: "accepted",
  DISCARDED: "discarded",
});

/**
 * The delay before the next attempt.
 *
 * @param {number} attempts  the number of attempts that already failed
 * @returns {number} milliseconds
 */
export function backoffDelayMs(attempts) {
  const n = Math.max(1, Math.floor(Number(attempts) || 1));
  return Math.min(BACKOFF_BASE_MS * 2 ** (n - 1), BACKOFF_MAX_MS);
}

/**
 * When may the row be attempted again?
 * @param {number} attempts
 * @param {number} [now]
 * @returns {number} epoch ms
 */
export function nextAttemptAt(attempts, now = Date.now()) {
  return now + backoffDelayMs(attempts);
}

/**
 * May the row be sent now?
 *
 * A row that is in conflict is never sent automatically — the operator has
 * to decide (retry or discard). A row that failed too often waits for a
 * "Sync now".
 *
 * @param {object} row
 * @param {number} [now]
 * @returns {boolean}
 */
export function isReady(row, now = Date.now()) {
  if (!row) return false;
  if (row.status === OUTBOX_STATUS.ACCEPTED) return false;
  if (row.status === OUTBOX_STATUS.DISCARDED) return false;
  if (row.status === OUTBOX_STATUS.CONFLICT) return false;
  return Number(row.next_attempt_at || 0) <= now;
}

/**
 * The rows that may be sent, in the order they were created.
 *
 * @param {object[]} rows
 * @param {number} [now]
 * @param {number} [limit]
 * @returns {object[]}
 */
export function selectReadyRows(rows, now = Date.now(), limit = 50) {
  return [...(rows || [])]
    .filter((row) => isReady(row, now))
    .sort((a, b) => Number(a.sequence || 0) - Number(b.sequence || 0))
    .slice(0, limit);
}

/**
 * The row after a failed transport attempt.
 *
 * @param {object} row
 * @param {object} [extra] {now, error}
 * @returns {object}
 */
export function markAttemptFailed(row, extra = {}) {
  const now = extra.now ?? Date.now();
  const attempts = Number(row?.attempts || 0) + 1;

  return {
    ...row,
    attempts,
    status: attempts >= MAX_ATTEMPTS ? OUTBOX_STATUS.FAILED : OUTBOX_STATUS.PENDING,
    next_attempt_at: nextAttemptAt(attempts, now),
    last_error: extra.error ?? row?.last_error ?? null,
    last_attempt_at: now,
  };
}

/**
 * The row after the server refused it.
 *
 * @param {object} row
 * @param {object} conflict {code, message, details}
 * @returns {object}
 */
export function markConflicted(row, conflict = {}) {
  return {
    ...row,
    status: OUTBOX_STATUS.CONFLICT,
    conflict_code: conflict.code || "CONFLICT",
    conflict_message: conflict.message || "The server refused this change.",
    conflict_details: conflict.details || null,
    conflicted_at: Date.now(),
  };
}

/**
 * The next sequence number of an outbox.
 * @param {object[]} rows
 * @returns {number}
 */
export function nextSequence(rows) {
  let max = 0;
  for (const row of rows || []) {
    const value = Number(row?.sequence || 0);
    if (value > max) max = value;
  }
  return max + 1;
}

/**
 * How many rows are still waiting for the server?
 * @param {object[]} rows
 * @returns {{pending:number, failed:number, conflict:number}}
 */
export function summarise(rows) {
  const out = { pending: 0, failed: 0, conflict: 0 };
  for (const row of rows || []) {
    if (row.status === OUTBOX_STATUS.FAILED) out.failed += 1;
    else if (row.status === OUTBOX_STATUS.CONFLICT) out.conflict += 1;
    else if (row.status === OUTBOX_STATUS.PENDING) out.pending += 1;
  }
  return out;
}

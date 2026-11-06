/**
 * The conflict policy.
 *
 * When the server refuses a mutation the terminal keeps it in its outbox as
 * a conflict and tries again with a growing cooldown. After
 * `AUTO_RETRY_MAX_ATTEMPTS` attempts the automatic retry gives up and the
 * conflict is surfaced to the operator, who decides per order: retry or
 * discard.
 *
 * The state is passed in and returned out, so the policy is pure and can be
 * unit tested without a browser.
 */

/** How many times a conflict is retried automatically. */
export const AUTO_RETRY_MAX_ATTEMPTS = 5;

/** The cooldown between two automatic retries. */
export const AUTO_RETRY_COOLDOWNS_MS = Object.freeze([
  15_000, 30_000, 60_000, 120_000, 300_000,
]);

/**
 * May the conflict be retried now?
 *
 * @param {{attempts?:number, nextAt?:number}} [state]
 * @param {number} [now]
 * @returns {boolean}
 */
export function conflictAutoRetryEligible(state, now = Date.now()) {
  const attempts = Number(state?.attempts || 0);
  if (attempts >= AUTO_RETRY_MAX_ATTEMPTS) return false;

  const nextAt = Number(state?.nextAt || 0);
  if (!nextAt) return true;

  return now >= nextAt;
}

/**
 * The state after a conflict was retried.
 *
 * @param {{attempts?:number, nextAt?:number}} [state]
 * @param {number} [now]
 * @returns {{attempts:number, nextAt:number}}
 */
export function noteConflictAutoRetry(state, now = Date.now()) {
  const attempts = Number(state?.attempts || 0) + 1;
  const cooldown =
    AUTO_RETRY_COOLDOWNS_MS[Math.min(attempts - 1, AUTO_RETRY_COOLDOWNS_MS.length - 1)] ??
    AUTO_RETRY_COOLDOWNS_MS[AUTO_RETRY_COOLDOWNS_MS.length - 1];

  return { attempts, nextAt: now + cooldown };
}

/**
 * The state after the operator retried the conflict by hand.
 *
 * @returns {{attempts:number, nextAt:number}}
 */
export function clearConflictAutoRetry() {
  return { attempts: 0, nextAt: 0 };
}

/**
 * Has the automatic retry given up?
 * @param {{attempts?:number}} [state]
 * @returns {boolean}
 */
export function conflictAutoRetryExhausted(state) {
  return Number(state?.attempts || 0) >= AUTO_RETRY_MAX_ATTEMPTS;
}

/**
 * The conflict codes the terminal reacts to automatically. Every other code
 * is surfaced to the operator straight away.
 */
export const AUTO_RETRYABLE_CODES = Object.freeze([
  "NOT_OWNER",
  "OWNER_FRESH",
  "VERSION_CONFLICT",
]);

/**
 * May this conflict be retried automatically?
 *
 * @param {{code?:string}} conflict
 * @returns {boolean}
 */
export function isAutoRetryable(conflict) {
  return AUTO_RETRYABLE_CODES.includes(String(conflict?.code || ""));
}

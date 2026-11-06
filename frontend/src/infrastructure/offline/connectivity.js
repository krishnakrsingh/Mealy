/**
 * The connectivity state machine.
 *
 * A terminal is in one of three states:
 *
 *   online    — the backend answered quickly;
 *   degraded  — the backend answered, but slowly (or the browser says it is
 *               connected while the probe failed once);
 *   offline   — the backend cannot be reached at all.
 *
 * The state is derived, never set by hand: `evaluateConnectivity()` takes the
 * browser hint and the result of the last probe and returns the new state.
 * Pure, so it can be unit tested.
 */

/** The three states of the terminal. */
export const CONNECTIVITY_STATE = Object.freeze({
  ONLINE: "online",
  DEGRADED: "degraded",
  OFFLINE: "offline",
});

/** A probe that takes longer than this is "degraded". */
export const DEGRADED_LATENCY_MS = 2000;

/** A probe that takes longer than this has failed. */
export const PROBE_TIMEOUT_MS = 5000;

/**
 * The new state, given what the browser and the last probe say.
 *
 * @param {object} input
 * @param {boolean} [input.navigatorOnline] `navigator.onLine`
 * @param {object|null} [input.probe] {ok, latencyMs, error}
 * @param {number} [input.degradedLatencyMs]
 * @param {string} [input.current] the state before the probe
 * @returns {{state:string, reason:string, latencyMs:number}}
 */
export function evaluateConnectivity(input = {}) {
  const {
    navigatorOnline = true,
    probe = null,
    degradedLatencyMs = DEGRADED_LATENCY_MS,
    current = CONNECTIVITY_STATE.ONLINE,
  } = input;

  const latencyMs = Number(probe?.latencyMs || 0);

  /* The browser says there is no network — that is the strongest signal. */
  if (navigatorOnline === false) {
    return { state: CONNECTIVITY_STATE.OFFLINE, reason: "browser_offline", latencyMs };
  }

  if (!probe) {
    /* No probe yet: the browser hint is all we have. */
    return {
      state: current === CONNECTIVITY_STATE.OFFLINE ? CONNECTIVITY_STATE.OFFLINE : CONNECTIVITY_STATE.DEGRADED,
      reason: "not_probed",
      latencyMs,
    };
  }

  if (probe.ok === false) {
    return {
      state: CONNECTIVITY_STATE.OFFLINE,
      reason: probe.error || "probe_failed",
      latencyMs,
    };
  }

  if (latencyMs >= degradedLatencyMs) {
    return { state: CONNECTIVITY_STATE.DEGRADED, reason: "slow", latencyMs };
  }

  return { state: CONNECTIVITY_STATE.ONLINE, reason: "ok", latencyMs };
}

/**
 * May the terminal take a payment offline in this state?
 *
 * Only a fully offline terminal queues a sale; a degraded connection is
 * still good enough to talk to the gateway, so it must not be used to
 * capture money without one.
 *
 * @param {string} state
 * @returns {boolean}
 */
export function allowsOfflineSale(state) {
  return state === CONNECTIVITY_STATE.OFFLINE;
}

/**
 * May the terminal try to sync in this state?
 *
 * A degraded connection still tries — it is only slower.
 *
 * @param {string} state
 * @returns {boolean}
 */
export function allowsSync(state) {
  return state === CONNECTIVITY_STATE.ONLINE || state === CONNECTIVITY_STATE.DEGRADED;
}

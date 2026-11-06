/**
 * The HTTP client of the terminal sync protocol.
 *
 * The five messages of the protocol: handshake, snapshot, reserve-numbers,
 * push and pull. The shapes are documented in the backend
 * (see test/sync/sync-protocol.test.js in the backend).
 */

import apiClient from "../../helpers/ApiClient";

/** The version of the protocol this client speaks. */
export const PROTOCOL_VERSION = 1;

/** The version of the master-data shape this client understands. */
export const SCHEMA_VERSION = 1;

const BASE = "/sync";

/**
 * Unwrap the `{success, data}` envelope of the API.
 * @param {object} response
 * @returns {any}
 */
function unwrap(response) {
  const body = response?.data;
  if (body && typeof body === "object" && "success" in body) {
    if (!body.success) {
      const error = new Error(body.message || "The sync request failed");
      error.code = body.code || "SYNC_ERROR";
      error.status = response?.status;
      throw error;
    }
    return body.data;
  }
  return body;
}

/**
 * Negotiate the protocol version and register this terminal.
 * @param {object} payload
 */
export async function handshake(payload) {
  const response = await apiClient.post(`${BASE}/handshake`, payload);
  return unwrap(response);
}

/**
 * One page of the master data.
 * @param {object} payload
 */
export async function snapshot(payload) {
  const response = await apiClient.post(`${BASE}/snapshot`, payload);
  return unwrap(response);
}

/**
 * Reserve a number range for this terminal.
 * @param {object} payload
 */
export async function reserveNumbers(payload) {
  const response = await apiClient.post(`${BASE}/reserve-numbers`, payload);
  return unwrap(response);
}

/**
 * Send the outbox to the server.
 * @param {object} payload
 */
export async function push(payload) {
  const response = await apiClient.post(`${BASE}/push`, payload);
  return unwrap(response);
}

/**
 * Fetch the changes this terminal has not seen yet.
 * @param {object} params
 */
export async function pull(params) {
  const response = await apiClient.get(`${BASE}/pull`, { params });
  return unwrap(response);
}

/**
 * The sync status of this terminal.
 * @param {object} params
 */
export async function status(params) {
  const response = await apiClient.get(`${BASE}/status`, { params });
  return unwrap(response);
}

/**
 * Probe the backend: is it there, and how fast does it answer?
 *
 * @param {number} [timeoutMs]
 * @returns {Promise<{ok:boolean, latencyMs:number, error?:string}>}
 */
export async function probe(timeoutMs = 5000) {
  const started = Date.now();
  try {
    await apiClient.get(`${BASE}/status`, { timeout: timeoutMs, params: { probe: 1 } });
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: error?.code || error?.message || "probe_failed",
    };
  }
}

export default {
  PROTOCOL_VERSION,
  SCHEMA_VERSION,
  handshake,
  snapshot,
  reserveNumbers,
  push,
  pull,
  status,
  probe,
};

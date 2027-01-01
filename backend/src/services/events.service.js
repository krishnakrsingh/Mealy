/**
 * In-process event bus (with optional Redis bridge for multi-instance).
 *
 * Modules publish domain events (order.paid, kot.created, stock.low ...) and other
 * modules subscribe. This decouples kitchen / printing / notifications / accounting /
 * loyalty from the order write path without creating a message broker.
 *
 * Contract:
 *   Event name: "<domain>.<action>"  e.g. "order.paid", "inventory.low_stock"
 *   Payload:     plain JSON-serialisable object
 *
 * Handlers are isolated: a throwing handler is logged and never breaks the publisher.
 *
 * MULTI-INSTANCE (REDIS_URL, optional):
 * When `REDIS_URL` is set, the bus also bridges through Redis pub/sub so an event
 * emitted on one instance reaches handlers on the other. The `on`/`emit`/`describe`
 * contract does not change. Local dispatch stays the single point (`runHandlers`);
 * Redis delivery is re-emitted locally and never re-published (loop-safe via
 * per-instance origin id). When `REDIS_URL` is unset, or the `redis` package is
 * missing/unreachable, the bus is purely in-memory (single-process): a warning is
 * logged once and no Redis code throws. See `backend/.env.example` for the
 * compose snippet.
 *
 * SINGLE CROSS-INSTANCE DELIVERY LAYER (P033-01):
 * The same `REDIS_URL` also wires the Socket.IO Redis adapter. A domain event
 * whose handler calls `io.to(tenant).emit(...)` is therefore already broadcast
 * to every instance by the adapter. If the domain bridge also re-dispatched it
 * on every instance, each handler would call `io.to` again and every socket
 * would receive the event N times. To prevent that, an event that has local
 * consumers on the publishing instance is flagged `suppress_remote`: remote
 * instances skip their local re-dispatch, so the origin's adapter broadcast is
 * the one and only cross-instance delivery. Events with *no* local consumers
 * are still bridged normally, so cross-instance delivery is preserved where no
 * local handler already provides it. The tenant_id stays in the payload, so
 * tenant isolation is unchanged.
 */

const { EventEmitter } = require("events");
const { randomUUID } = require("crypto");

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

const logger = console;

/** Registered handler metadata, for diagnostics and tests. */
const registry = new Map();
/** Events that already have their single dispatch listener on the emitter. */
const listeningEvents = new Set();

/* --- Redis bridge state (lazy, optional, never throws) ------------------- */

const instanceId = randomUUID();
let transport = null; // { publish(channel, msg), subscribe(channel), setMessageHandler(fn), close(), mode }
let transportMode = "memory"; // "memory" | "redis" | "memory-fallback" | "fake-redis" (tests)
let initAttempted = false;
let initPromise = null;
let warnedNoRedis = false;
let redisUnavailable = false; // set after a failed init; skip queueing while true
let retryTimer = null;
let retryDelayMs = 1000; // reconnect backoff; doubles on each failure, capped below
let warnedQueueCap = false;
const subscribedChannels = new Set();
const pendingPublishes = []; // [{ channel, message }] emitted before transport ready
const MAX_PENDING_PUBLISHES = 1000; // bound the pre-connect buffer so a slow/failed connect cannot OOM
const MAX_RECONNECT_DELAY_MS = 60000;

function redisUrl() {
  return (process.env.REDIS_URL || "").trim();
}

function channelFor(event) {
  return `events:${event}`;
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label || "operation"} timed out after ${ms}ms`)), ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * Dispatch a payload that arrived over Redis into the local emitter.
 * Messages published by this instance are ignored (already dispatched in `emit`).
 * @param {string} channel
 * @param {string} messageString JSON envelope { v, origin, event, payload, suppress_remote }
 */
function handleIncomingMessage(channel, messageString) {
  let envelope;
  try {
    envelope = JSON.parse(messageString);
  } catch {
    logger.warn?.(`[events] ignoring malformed Redis message on "${channel}"`);
    return;
  }
  if (!envelope || typeof envelope !== "object" || !envelope.event) return;
  // The publishing instance already ran its local handlers for this event;
  // those handlers broadcast to every instance via the Socket.IO Redis adapter.
  // Re-dispatching here would run them again and multiply each socket delivery
  // by the number of instances. This is the single-delivery-layer choice for
  // locally-consumed events (see the P033-01 note at the top of this file).
  if (envelope.suppress_remote) return;
  if (envelope.origin === instanceId) return; // self: already dispatched locally
  try {
    emitter.emit(envelope.event, envelope.payload ?? {});
  } catch (error) {
    logger.error?.(`[events] redis dispatch failed for "${envelope.event}":`, error.message);
  }
}

/**
 * Lazily create the Redis pub/sub transport. Never throws: on any failure the
 * bus stays in-memory and `ensureTransport()` resolves to null.
 * @returns {Promise<object|null>}
 */
function ensureTransport() {
  if (transport) return Promise.resolve(transport);
  if (initAttempted || redisUnavailable) return Promise.resolve(null);
  const url = redisUrl();
  if (!url) {
    if (!warnedNoRedis) {
      warnedNoRedis = true;
      logger.warn?.("[events] REDIS_URL not set; using in-memory event bus (single-process).");
    }
    transportMode = "memory";
    return Promise.resolve(null);
  }
  initAttempted = true;
  initPromise = (async () => {
    let pub;
    let sub;
    try {
      const { createClient } = require("redis");
      pub = createClient({ url });
      sub = pub.duplicate ? pub.duplicate() : createClient({ url });
      pub.on("error", (error) => logger.warn?.(`[events] redis pub error: ${error.message}`));
      sub.on("error", (error) => logger.warn?.(`[events] redis sub error: ${error.message}`));
      await withTimeout(Promise.all([pub.connect(), sub.connect()]), 5000, "redis connect");
      const realTransport = {
        mode: "redis",
        async publish(channel, message) {
          await pub.publish(channel, message);
        },
        async subscribe(channel) {
          await sub.subscribe(channel);
        },
        setMessageHandler(handler) {
          sub.on("message", (channel, message) => handler(channel, message));
        },
        async close() {
          try {
            await pub.quit();
          } catch (err) {
            logger.warn?.(`[events] redis pub.quit failed: ${err?.message || err}`);
          }
          try {
            await sub.quit();
          } catch (err) {
            logger.warn?.(`[events] redis sub.quit failed: ${err?.message || err}`);
          }
        },
      };
      transport = realTransport;
      transportMode = "redis";
      logger.log?.("[events] Redis pub/sub bridge enabled (multi-instance events).");
      realTransport.setMessageHandler(handleIncomingMessage);
      for (const channel of subscribedChannels) {
        try {
          await realTransport.subscribe(channel);
        } catch (error) {
          logger.warn?.(`[events] redis subscribe failed for "${channel}": ${error.message}`);
        }
      }
      // Flush events emitted before the bridge was ready.
      while (pendingPublishes.length) {
        const pending = pendingPublishes.shift();
        try {
          await realTransport.publish(pending.channel, pending.message);
        } catch (error) {
          logger.warn?.(`[events] redis publish failed for "${pending.channel}": ${error.message}`);
        }
      }
      return realTransport;
    } catch (error) {
      logger.warn?.(`[events] Redis bridge unavailable (${error.message}); falling back to in-memory bus.`);
      transportMode = "memory-fallback";
      transport = null;
      redisUnavailable = true;
      try {
        await pub?.quit?.();
      } catch (err) {
        logger.warn?.(`[events] redis cleanup pub.quit failed: ${err?.message || err}`);
      }
      try {
        await sub?.quit?.();
      } catch (err) {
        logger.warn?.(`[events] redis cleanup sub.quit failed: ${err?.message || err}`);
      }
      // Events queued for delivery cannot be sent while Redis is down; drop
      // them instead of holding them forever (unbounded growth / OOM).
      pendingPublishes.length = 0;
      scheduleReconnect();
      return null;
    }
  })();
  return initPromise;
}

/**
 * Re-arm the Redis bridge after a bounded cooldown (exponential backoff) so a
 * single failed init does not leave the bus degraded to in-memory forever. On
 * success `ensureTransport()` re-subscribes channels and flushes nothing (the
 * failed init already cleared the queue). The timer is unref'd so it never
 * keeps the process alive.
 */
function scheduleReconnect() {
  if (retryTimer || !redisUrl()) return;
  const delay = retryDelayMs;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    // Clear the failure latches so ensureTransport() makes a fresh attempt.
    initAttempted = false;
    initPromise = null;
    redisUnavailable = false;
    retryDelayMs = Math.min(retryDelayMs * 2, MAX_RECONNECT_DELAY_MS);
    void ensureTransport().then((t) => {
      if (t) retryDelayMs = 1000; // connected: reset backoff for future outages
    });
  }, delay);
  if (typeof retryTimer.unref === "function") retryTimer.unref();
}

function publishEvent(event, payload, opts = {}) {
  const channel = channelFor(event);
  // `suppress_remote` tells other instances NOT to re-dispatch this event to
  // their local handlers: the publishing instance's handlers already deliver
  // it cross-instance through the Socket.IO Redis adapter. Events with no local
  // consumer leave the flag false and are bridged as before.
  const envelope = JSON.stringify({
    v: 1,
    origin: instanceId,
    event,
    payload,
    suppress_remote: opts.suppressRemote === true,
  });
  if (transport) {
    try {
      const result = transport.publish(channel, envelope);
      if (result && typeof result.catch === "function") {
        result.catch((error) =>
          logger.warn?.(`[events] redis publish failed for "${channel}": ${error.message}`)
        );
      }
    } catch (error) {
      logger.warn?.(`[events] redis publish failed for "${channel}": ${error.message}`);
    }
    return;
  }
  if (!redisUrl()) return; // memory-only: nothing to publish
  if (redisUnavailable) return; // Redis known down: do not buffer (would grow unbounded)
  if (pendingPublishes.length >= MAX_PENDING_PUBLISHES) {
    // Bounded buffer: drop the oldest so a slow (not failed) connect cannot OOM.
    pendingPublishes.shift();
    if (!warnedQueueCap) {
      warnedQueueCap = true;
      logger.warn?.(`[events] pending publish buffer full (${MAX_PENDING_PUBLISHES}); dropping oldest cross-instance event.`);
    }
  }
  pendingPublishes.push({ channel, message: envelope });
  void ensureTransport();
}

function subscribeChannel(event) {
  const channel = channelFor(event);
  if (subscribedChannels.has(channel)) {
    // Still ensure the transport exists in case Redis is configured.
    void ensureTransport();
    return;
  }
  subscribedChannels.add(channel);
  if (transport) {
    try {
      const result = transport.subscribe(channel);
      if (result && typeof result.catch === "function") {
        result.catch((error) =>
          logger.warn?.(`[events] redis subscribe failed for "${channel}": ${error.message}`)
        );
      }
    } catch (error) {
      logger.warn?.(`[events] redis subscribe failed for "${channel}": ${error.message}`);
    }
    return;
  }
  if (!redisUrl()) return;
  void ensureTransport().then(async (t) => {
    if (!t) return;
    try {
      await t.subscribe(channel);
    } catch (error) {
      logger.warn?.(`[events] redis subscribe failed for "${channel}": ${error.message}`);
    }
  });
}

/**
 * Subscribe to an event.
 * Redis seam: a future multi-instance bridge would register this handler here
 * AND publish/subscribe the same `event` name on Redis, so `emit` stays the
 * single publish point and `runHandlers` the single local dispatch point.
 * @param {string} event
 * @param {Function} handler
 * @param {object} [opts]
 * @param {string} [opts.name] handler name for diagnostics
 * @param {number} [opts.priority] lower runs first
 * @returns {Function} unsubscribe function
 */
function on(event, handler, opts = {}) {
  const name = opts.name || handler.name || "anonymous";
  const entry = { event, handler, name, priority: opts.priority ?? 100 };
  const list = registry.get(event) || [];
  list.push(entry);
  list.sort((a, b) => a.priority - b.priority);
  registry.set(event, list);
  /* One emitter listener per event: `runHandlers` already iterates every
   * handler, so a listener per handler would dispatch each handler N times.
   * (The original code did this; fixing it keeps the API identical while
   * making each handler fire exactly once per emit.) */
  if (!listeningEvents.has(event)) {
    listeningEvents.add(event);
    emitter.on(event, (payload) => runHandlers(event, payload));
  }
  subscribeChannel(event);

  return function unsubscribe() {
    const current = registry.get(event) || [];
    const idx = current.findIndex((e) => e.handler === handler);
    if (idx !== -1) current.splice(idx, 1);
  };
}

/**
 * Subscribe for a single invocation.
 */
function once(event, handler, opts = {}) {
  const off = on(event, handler, { ...opts, priority: opts.priority ?? 50 });
  return off;
}

async function runHandlers(event, payload) {
  const list = registry.get(event) || [];
  for (const entry of list) {
    try {
      await entry.handler(payload, { event });
    } catch (error) {
      logger.error?.(`[events] handler "${entry.name}" failed for "${event}":`, error.message);
    }
  }
}

/**
 * Publish an event. Handlers run asynchronously; failures never reject the publisher.
 * When the Redis bridge is active this also PUBLISHes to Redis. Locally-consumed
 * events (those with at least one registered handler here) are flagged so other
 * instances do not re-dispatch them: their handler already reached every socket
 * via the Socket.IO adapter, so a second dispatch would broadcast N times.
 * @param {string} event
 * @param {object} payload
 */
function emit(event, payload = {}) {
  // Capture local consumption BEFORE dispatching so the flag reflects whether
  // this instance's handlers already provide cross-instance delivery.
  const locallyConsumed = (registry.get(event) || []).length > 0;
  try {
    emitter.emit(event, payload);
  } catch (error) {
    logger.error?.(`[events] emit failed for "${event}":`, error.message);
  }
  try {
    publishEvent(event, payload, { suppressRemote: locallyConsumed });
  } catch (error) {
    logger.warn?.(`[events] publish failed for "${event}": ${error.message}`);
  }
}

/**
 * List registered events and their handlers (diagnostics).
 */
function describe() {
  const out = {};
  for (const [event, list] of registry.entries()) {
    out[event] = list.map((e) => e.name);
  }
  return out;
}

/** Remove every handler. Used by tests. */
function reset() {
  registry.clear();
  emitter.removeAllListeners();
  listeningEvents.clear();
  subscribedChannels.clear();
  pendingPublishes.length = 0;
  redisUnavailable = false;
  warnedQueueCap = false;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

/* --- Test hooks (not part of the public contract; used by test/ops) ------- */

/** Inject a transport double (e.g. in-memory pub/sub) without real Redis. */
function _setTransportForTests(transportDouble) {
  transport = transportDouble;
  transportMode = transportDouble?.mode || "fake-redis";
  initAttempted = true;
  initPromise = Promise.resolve(transportDouble);
  if (transportDouble && typeof transportDouble.setMessageHandler === "function") {
    transportDouble.setMessageHandler(handleIncomingMessage);
  }
  // Subscribe to everything registered so far.
  for (const channel of subscribedChannels) {
    try {
      const result = transportDouble?.subscribe(channel);
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch (err) {
      logger.warn?.(`[events] test transport subscribe failed for "${channel}": ${err?.message || err}`);
    }
  }
}

/** Clear the injected/real transport (falls back to in-memory until next use). */
function _clearTransportForTests() {
  transport = null;
  transportMode = "memory";
  initAttempted = false;
  initPromise = null;
  redisUnavailable = false;
  warnedQueueCap = false;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  subscribedChannels.clear();
  pendingPublishes.length = 0;
}

/** Current transport mode for diagnostics/tests. */
function _getTransportMode() {
  return transport ? transportMode : redisUrl() ? transportMode : "memory";
}

/** This instance's origin id, for dedup tests. */
function _getInstanceId() {
  return instanceId;
}

module.exports = {
  on,
  once,
  emit,
  describe,
  reset,
  _setTransportForTests,
  _clearTransportForTests,
  _getTransportMode,
  _getInstanceId,
};

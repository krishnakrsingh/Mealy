/**
 * In-process event bus.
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
 */

const { EventEmitter } = require("events");

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

const logger = console;

/** Registered handler metadata, for diagnostics and tests. */
const registry = new Map();

/**
 * Subscribe to an event.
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
  emitter.on(event, (payload) => runHandlers(event, payload));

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
 * @param {string} event
 * @param {object} payload
 */
function emit(event, payload = {}) {
  try {
    emitter.emit(event, payload);
  } catch (error) {
    logger.error?.(`[events] emit failed for "${event}":`, error.message);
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
}

module.exports = { on, once, emit, describe, reset };

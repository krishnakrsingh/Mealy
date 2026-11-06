/**
 * Express 4 does not catch rejected promises from route handlers.
 *
 * Every feature module in this codebase uses `async (req, res) => { ... }`
 * handlers that `throw new AppError(...)`. Without this wrapper, a single
 * rejected handler takes down the whole process instead of reaching the error
 * handler — a 400 validation failure would crash the API.
 *
 * This module walks the Express router stack after every route has been mounted
 * and wraps each handler so that:
 *   - a synchronous throw is forwarded to `next(err)`
 *   - a returned promise rejection is forwarded to `next(err)`
 *
 * Error-handling middleware (4-argument functions) is left untouched.
 */

const ASYNC_SAFE = Symbol.for("restropro.asyncSafe");

/**
 * Wrap a single handler function.
 * @param {Function} fn
 * @returns {Function}
 */
function wrapHandler(fn) {
  if (typeof fn !== "function") return fn;
  if (fn[ASYNC_SAFE]) return fn;
  // 4-arg functions are Express error handlers — leave them alone.
  if (fn.length >= 4) return fn;

  const wrapped = function asyncSafeHandler(req, res, next) {
    try {
      const result = fn(req, res, next);
      if (result && typeof result.then === "function") {
        result.catch((error) => next(error));
      }
    } catch (error) {
      next(error);
    }
  };

  wrapped[ASYNC_SAFE] = true;
  // Preserve arity so Express still recognises 4-arg error handlers.
  Object.defineProperty(wrapped, "length", { value: fn.length, configurable: true });
  return wrapped;
}

/**
 * Recursively wrap the handlers of a router stack.
 * @param {Array} stack
 */
function wrapStack(stack) {
  if (!Array.isArray(stack)) return;

  for (const layer of stack) {
    if (!layer) continue;

    // A mounted Router: recurse into its own stack.
    if (layer.handle && Array.isArray(layer.handle.stack)) {
      wrapStack(layer.handle.stack);
    }

    // A route with its own handler chain.
    if (layer.route && Array.isArray(layer.route.stack)) {
      for (const routeLayer of layer.route.stack) {
        if (routeLayer && routeLayer.handle) {
          routeLayer.handle = wrapHandler(routeLayer.handle);
        }
      }
      continue;
    }

    if (layer.handle) {
      layer.handle = wrapHandler(layer.handle);
    }
  }
}

/**
 * Wrap every handler in an app's router stack. Call AFTER all routes are mounted.
 * @param {import('express').Application} app
 * @returns {number} how many handlers were wrapped
 */
function makeAsyncSafe(app) {
  const stack = app?._router?.stack;
  if (!Array.isArray(stack)) return 0;
  const before = countHandlers(stack);
  wrapStack(stack);
  return countHandlers(stack) - before;
}

function countHandlers(stack) {
  let count = 0;
  for (const layer of stack || []) {
    if (!layer) continue;
    if (layer.handle && Array.isArray(layer.handle.stack)) {
      count += countHandlers(layer.handle.stack);
    } else if (layer.route && Array.isArray(layer.route.stack)) {
      count += layer.route.stack.length;
    } else if (typeof layer.handle === "function") {
      count += 1;
    }
  }
  return count;
}

module.exports = { makeAsyncSafe, wrapHandler };

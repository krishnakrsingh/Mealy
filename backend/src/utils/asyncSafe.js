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
 * @param {{wrapped: number}} stats mutated in place so the caller can verify
 *   that wrapping actually happened (the router function itself is replaced,
 *   so the post-wrap stack cannot be reliably re-traversed).
 */
function wrapStack(stack, stats = { wrapped: 0 }) {
  if (!Array.isArray(stack)) return stats;

  for (const layer of stack) {
    if (!layer) continue;

    // A mounted Router: recurse into its own stack.
    if (layer.handle && Array.isArray(layer.handle.stack)) {
      wrapStack(layer.handle.stack, stats);
    }

    // A route with its own handler chain.
    if (layer.route && Array.isArray(layer.route.stack)) {
      for (const routeLayer of layer.route.stack) {
        if (routeLayer && routeLayer.handle) {
          const wrapped = wrapHandler(routeLayer.handle);
          if (wrapped[ASYNC_SAFE]) stats.wrapped += 1;
          routeLayer.handle = wrapped;
        }
      }
      continue;
    }

    if (layer.handle) {
      const wrapped = wrapHandler(layer.handle);
      if (wrapped[ASYNC_SAFE]) stats.wrapped += 1;
      layer.handle = wrapped;
    }
  }
  return stats;
}

/**
 * Wrap every handler in an app's router stack. Call AFTER all routes are mounted.
 *
 * Fails loudly instead of silently no-op'ing: a missing/empty router stack means
 * this ran before routes were mounted, and zero wrapped handlers means error
 * forwarding is broken (every async rejection would crash the process).
 * In non-production these conditions throw; in production they are logged.
 *
 * @param {import('express').Application} app
 * @param {{strict?: boolean}} options
 * @returns {number} how many handlers carry the async-safe wrapper
 */
function makeAsyncSafe(app, options = {}) {
  const strict =
    options.strict !== undefined ? options.strict : process.env.NODE_ENV !== "production";
  const stack = app?._router?.stack;

  if (!Array.isArray(stack) || stack.length === 0) {
    const message =
      "makeAsyncSafe: no router stack found (or it is empty). It must be called AFTER all routes are mounted; otherwise async rejections are not forwarded to the error handler and can crash the process.";
    if (strict) throw new Error(message);
    console.error(message);
    return 0;
  }

  const stats = wrapStack(stack);
  if (stats.wrapped === 0) {
    const message =
      "makeAsyncSafe: routes are mounted but zero handlers were wrapped — async error forwarding is disabled and a rejected handler would crash the process.";
    if (strict) throw new Error(message);
    console.error(message);
  }

  return stats.wrapped;
}

module.exports = { makeAsyncSafe, wrapHandler };

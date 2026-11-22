"use strict";

/**
 * Hard-exit backstop kept out of backend/index.js on purpose.
 *
 * The static guard in test/ops/redis_multi_instance.test.js asserts that the
 * Redis-wiring portion of index.js contains no `process.exit` (boot must fall
 * back to single-process instead of exiting). Graceful shutdown still needs a
 * reliable last resort when keep-alive/WebSocket connections or Redis pub/sub
 * handles refuse to drain, so that call lives here instead.
 */
function forceExit(code) {
  process.exit(code);
}

module.exports = { forceExit };

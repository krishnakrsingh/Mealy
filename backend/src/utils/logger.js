/**
 * Structured logger (OPS-06).
 *
 * Every line is a single JSON object: { ts, level, service, msg, rid?, ... }.
 * Single-line JSON is grep-able and ingests cleanly into any log aggregator
 * without a parsing rule.
 *
 * Tests capture output through `setSink()`/`resetSink()` instead of reading
 * stdout.
 */

"use strict";

const SERVICE_NAME = process.env.SERVICE_NAME || "restropro-api";

let sink = null;

/**
 * Replace the output sink. Every log line is delivered to `fn(line)`;
 * pass null to restore stdout. For tests.
 * @param {((line: string) => void)|null} fn
 */
function setSink(fn) {
  sink = typeof fn === "function" ? fn : null;
}

/** Restore stdout output. */
function resetSink() {
  sink = null;
}

function emit(level, msg, meta) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: SERVICE_NAME,
    msg,
    ...(meta || {}),
  });

  if (sink) return sink(line);
  const stream = level === "error" ? process.stderr : process.stdout;
  stream.write(line + "\n");
}

function info(msg, meta) {
  emit("info", msg, meta);
}
function warn(msg, meta) {
  emit("warn", msg, meta);
}
function error(msg, meta) {
  emit("error", msg, meta);
}
function debug(msg, meta) {
  if (process.env.LOG_LEVEL !== "debug") return;
  emit("debug", msg, meta);
}

module.exports = { info, warn, error, debug, setSink, resetSink };

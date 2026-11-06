/**
 * Shared helpers of the AI test suite.
 */

"use strict";

const path = require("path");

// The pool is created when `src/config/mysql.db.js` is required, so a valid
// DATABASE_URL has to be in the environment before anything under `src/` loads.
// No connection is ever opened — the stub replaces the pool.
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { createDbStub, installStub, uninstallStub } = require("../integration/_db-stub");

/**
 * A fake `fetch` that answers with a canned OpenAI-compatible payload.
 *
 * @param {object} options
 * @param {string} options.content the assistant message
 * @param {Array} [options.toolCalls]
 * @param {object} [options.usage]
 * @param {number} [options.status]
 * @returns {Function}
 */
function fakeFetch(options = {}) {
  const calls = [];

  const impl = async (url, init) => {
    calls.push({ url, init, body: init && init.body ? JSON.parse(init.body) : null });

    const status = options.status || 200;
    const payload = {
      model: options.model || "test-model",
      choices: [
        {
          message: {
            role: "assistant",
            content: options.content === undefined ? "" : options.content,
            ...(options.toolCalls ? { tool_calls: options.toolCalls } : {}),
          },
        },
      ],
      usage: options.usage || { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
    };

    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  };

  impl.calls = calls;
  return impl;
}

/**
 * A fake language model for the import pipeline.
 *
 * The pipeline calls it with `{ task, system, user, image }` and expects a
 * JSON answer.
 *
 * @param {object} options
 * @param {object|string} options.answer the JSON the model returns
 * @returns {Function}
 */
function fakeLlm(options = {}) {
  const calls = [];

  const impl = async (request) => {
    calls.push(request);
    if (options.throw) throw options.throw;
    if (typeof options.answer === "function") return { content: options.answer(request) };
    return { content: JSON.stringify(options.answer) };
  };

  impl.calls = calls;
  return impl;
}

/**
 * Install a stub pool and run a callback.
 *
 * @param {object} [options] { rules }
 * @param {Function} fn
 */
async function withStub(options, fn) {
  const stub = createDbStub(options || {});
  installStub(stub);
  try {
    return await fn(stub);
  } finally {
    uninstallStub();
  }
}

/**
 * Remove the AI environment variables so a developer's `.env` cannot make a
 * "not configured" test pass or fail by accident.
 */
function clearAiEnv() {
  delete process.env.AI_PROVIDER_API_KEY;
  delete process.env.AI_PROVIDER_BASE_URL;
  for (const key of ["REPORTING", "ANALYSIS", "FORECAST", "OCR", "VISION"]) {
    delete process.env[`AI_MODEL_${key}`];
    delete process.env[`AI_PROFILE_${key}_API_KEY`];
    delete process.env[`AI_PROFILE_${key}_BASE_URL`];
  }
}

module.exports = {
  createDbStub,
  installStub,
  uninstallStub,
  fakeFetch,
  fakeLlm,
  withStub,
  clearAiEnv,
  BACKEND_ROOT: path.resolve(__dirname, "..", ".."),
};

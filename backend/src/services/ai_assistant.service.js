/**
 * AI assistant.
 *
 * The assistant answers business questions by calling the read-only tool
 * registry (`ai_tools.service.js`). It never computes a figure itself.
 *
 * THE NO-FABRICATION GUARANTEE
 * ----------------------------
 * After the model produced its answer, every number in that answer is checked
 * against the numbers that actually came out of a tool result. A figure that
 * cannot be traced is a violation:
 *
 *   1. the assistant is asked again with the offending figures named,
 *   2. if the second answer still contains an untraceable figure, the figure
 *      is replaced by a placeholder and the answer is flagged as unverified.
 *
 * The answer is therefore never allowed to state a number the business data
 * does not support.
 */

const { AppError } = require("../utils/errors");
const { query, queryOne } = require("../db/pool");
const provider = require("./ai_provider.service");
const tools = require("./ai_tools.service");

/** How many times the assistant may ask the model to redo an answer. */
const MAX_REASKS = 1;

/** The placeholder used for a figure that could not be traced. */
const UNVERIFIED_PLACEHOLDER = "[figure not verified against the data]";

/* -------------------------------------------------------------------------- */
/* Figure extraction                                                           */
/* -------------------------------------------------------------------------- */

/** A number inside a text: 12, 1,234.56, -3, 40 (percentages included). */
const FIGURE_PATTERN = /[-+]?\d[\d,]*(?:\.\d+)?/g;

/**
 * Extract every figure of a text.
 *
 * @param {string} text
 * @returns {Array<{value:number, raw:string, index:number}>}
 */
function extractFigures(text) {
  if (typeof text !== "string" || !text) return [];
  const out = [];
  const pattern = new RegExp(FIGURE_PATTERN.source, "g");
  let match = pattern.exec(text);
  while (match !== null) {
    const raw = match[0];
    const cleaned = raw.replace(/,/g, "");
    const value = Number(cleaned);
    if (Number.isFinite(value)) {
      out.push({ value, raw, index: match.index });
    }
    match = pattern.exec(text);
  }
  return out;
}

/**
 * The numeric variants of a value that a model may reasonably write.
 *
 * A model that rounds `1234.56` to `1,235` is not fabricating, so the
 * rounded variants of every allowed value are allowed too.
 *
 * @param {number} value
 * @returns {Array<number>}
 */
function variantsOf(value) {
  const out = new Set();
  const push = (n) => {
    if (Number.isFinite(n)) out.add(n);
  };
  push(value);
  push(Math.round(value * 100) / 100);
  push(Math.round(value * 10) / 10);
  push(Math.round(value));
  return [...out];
}

/**
 * Every number that the tool results contain.
 *
 * @param {Array<object>} toolResults the `{ tool, data }` pairs
 * @returns {Set<number>}
 */
function collectAllowedFigures(toolResults = []) {
  const allowed = new Set();
  const add = (value) => {
    for (const variant of variantsOf(Number(value))) allowed.add(variant);
  };

  for (const result of toolResults) {
    if (!result) continue;
    const payload = result.data === undefined ? result : result.data;
    if (payload === null || payload === undefined) continue;

    let text;
    try {
      text = typeof payload === "string" ? payload : JSON.stringify(payload);
    } catch (error) {
      text = "";
    }
    for (const figure of extractFigures(text)) add(figure.value);
  }

  return allowed;
}

/**
 * Check that every figure of an answer can be traced to a tool result.
 *
 * @param {string} answer
 * @param {Array<object>} toolResults
 * @param {object} [options]
 * @param {Array<number>} [options.allowedNumbers] extra numbers that are legitimate
 * @param {string} [options.placeholder]
 * @returns {{ok:boolean, violations:Array<object>, sanitizedAnswer:string, allowedCount:number}}
 */
function validateAnswerFigures(answer, toolResults = [], options = {}) {
  const placeholder = options.placeholder || UNVERIFIED_PLACEHOLDER;
  const allowed = collectAllowedFigures(toolResults);

  for (const extra of options.allowedNumbers || []) {
    for (const variant of variantsOf(Number(extra))) allowed.add(variant);
  }

  const text = typeof answer === "string" ? answer : "";
  const figures = extractFigures(text);
  const violations = [];
  const seen = new Set();

  for (const figure of figures) {
    if (allowed.has(figure.value)) continue;
    if (seen.has(figure.value)) continue;
    seen.add(figure.value);
    violations.push({
      value: figure.value,
      raw: figure.raw,
      index: figure.index,
      reason: "The figure does not appear in any tool result.",
    });
  }

  let sanitizedAnswer = text;
  if (violations.length) {
    // Replace from the back so the earlier indexes stay valid.
    const ordered = [...violations].sort((a, b) => b.index - a.index);
    for (const violation of ordered) {
      const start = violation.index;
      const end = start + violation.raw.length;
      sanitizedAnswer = `${sanitizedAnswer.slice(0, start)}${placeholder}${sanitizedAnswer.slice(end)}`;
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    sanitizedAnswer,
    allowedCount: allowed.size,
  };
}

/* -------------------------------------------------------------------------- */
/* Prompts                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The system prompt of the assistant.
 * @param {object} [options]
 * @returns {string}
 */
function buildSystemPrompt(options = {}) {
  const lines = [
    "You are the RestroPro business assistant for a restaurant POS.",
    "You answer questions about the business data by calling the provided tools.",
    "",
    "ABSOLUTE RULES",
    "1. Never state a number that did not come out of a tool result.",
    "2. Never guess, estimate, extrapolate or round a figure into existence.",
    "3. If a tool returns nothing, say that there is no data — do not invent a number.",
    "4. Cite the tool you used for every figure, e.g. (source: sales_totals).",
    "5. Keep the answer short, factual and in the language of the question.",
  ];

  if (options.currency) lines.push(`6. The currency of this restaurant is ${options.currency}.`);
  if (options.today) lines.push(`7. Today is ${options.today}.`);
  if (options.compact) {
    lines.push("Keep the answer under 120 words. Use short sentences.");
  }

  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* Conversations                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Create a conversation.
 * @param {number} tenantId
 * @param {string} username
 * @param {string} [title]
 * @returns {Promise<object>}
 */
async function createConversation(tenantId, username, title = null) {
  const row = await queryOne(
    `INSERT INTO ai_conversations (tenant_id, username, title)
     VALUES (?, ?, ?)`,
    [tenantId, username, title ? String(title).slice(0, 200) : null]
  );
  return {
    id: row?.id || null,
    tenant_id: tenantId,
    username,
    title,
    created_at: row?.created_at || null,
  };
}

/**
 * The conversations of a user.
 * @param {number} tenantId
 * @param {string} username
 * @param {object} [filters] { limit }
 * @returns {Promise<Array<object>>}
 */
async function listConversations(tenantId, username, filters = {}) {
  const limit = Math.min(Math.max(Number(filters.limit) || 20, 1), 100);
  const rows = await query(
    `SELECT id, tenant_id, username, title, message_count, created_at, updated_at
       FROM ai_conversations
      WHERE tenant_id = ? AND username = ?
      ORDER BY updated_at DESC
      LIMIT ?`,
    [tenantId, username, limit]
  );
  return rows;
}

/**
 * The messages of a conversation.
 * @param {number} tenantId
 * @param {number} conversationId
 * @returns {Promise<Array<object>>}
 */
async function listMessages(tenantId, conversationId) {
  const rows = await query(
    `SELECT id, conversation_id, role, content, tool_calls, tool_results, citations,
            is_verified, total_tokens, created_at
       FROM ai_messages
      WHERE tenant_id = ? AND conversation_id = ?
      ORDER BY id ASC`,
    [tenantId, conversationId]
  );

  return rows.map((row) => ({
    ...row,
    tool_calls: parseJsonColumn(row.tool_calls),
    tool_results: parseJsonColumn(row.tool_results),
    citations: parseJsonColumn(row.citations),
  }));
}

/**
 * Parse a JSON column that may already be an object.
 * @param {*} value
 */
function parseJsonColumn(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
}

/**
 * Persist one message of a conversation.
 * @param {object} entry
 */
async function saveMessage(entry) {
  const { tenantId, conversationId, role, content, toolCalls, toolResults, citations, verified, tokens } =
    entry;

  await query(
    `INSERT INTO ai_messages
       (conversation_id, tenant_id, role, content, tool_calls, tool_results, citations, is_verified, total_tokens)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      conversationId,
      tenantId,
      role,
      content === null || content === undefined ? null : String(content),
      toolCalls ? JSON.stringify(toolCalls) : null,
      toolResults ? JSON.stringify(toolResults) : null,
      citations ? JSON.stringify(citations) : null,
      verified === false ? 0 : 1,
      Number(tokens || 0),
    ]
  );

  await query(
    `UPDATE ai_conversations
        SET message_count = message_count + 1, updated_at = CURRENT_TIMESTAMP
      WHERE tenant_id = ? AND id = ?`,
    [tenantId, conversationId]
  );
}

/**
 * Delete a conversation of a user.
 * @param {number} tenantId
 * @param {string} username
 * @param {number} conversationId
 * @returns {Promise<boolean>}
 */
async function deleteConversation(tenantId, username, conversationId) {
  const result = await query(
    "DELETE FROM ai_conversations WHERE tenant_id = ? AND username = ? AND id = ?",
    [tenantId, username, conversationId]
  );
  return Number(result?.affectedRows || 0) > 0;
}

/* -------------------------------------------------------------------------- */
/* The assistant                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Ask the assistant a question.
 *
 * @param {object} options
 * @param {number} options.tenantId
 * @param {string} options.username
 * @param {string} options.question
 * @param {number} [options.conversationId] continue an existing conversation
 * @param {object} [options.db] injectable database handle (tests)
 * @param {Function} [options.fetchImpl] injected fetch (tests)
 * @returns {Promise<object>}
 */
async function runAssistant(options = {}) {
  const { tenantId, username, question, conversationId = null } = options;
  const text = String(question || "").trim();
  if (!text) throw AppError.badRequest("AI_EMPTY_QUESTION", "Please ask a question.");

  // Fails with a clear "not configured" error when no key is available.
  const profile = await provider.assertConfigured(tenantId, "reporting");
  await provider.assertTenantEnabled(tenantId);
  await provider.assertQuota(tenantId);

  let conversation = null;
  if (conversationId) {
    conversation = await queryOne(
      "SELECT id, title FROM ai_conversations WHERE tenant_id = ? AND username = ? AND id = ? LIMIT 1",
      [tenantId, username, conversationId]
    );
    if (!conversation) {
      throw AppError.notFound("AI_CONVERSATION_NOT_FOUND", "Conversation not found");
    }
  } else {
    conversation = await createConversation(tenantId, username, text.slice(0, 80));
  }

  const history = await listMessages(tenantId, conversation.id);
  const messages = [
    { role: "system", content: buildSystemPrompt({ currency: options.currency }) },
    ...history
      .filter((message) => message.role === "user" || message.role === "assistant")
      .slice(-10)
      .map((message) => ({ role: message.role, content: message.content || "" })),
    { role: "user", content: text },
  ];

  const toolDefinitions = tools.toToolDefinitions();
  const ctx = {
    tenantId,
    username,
    db: options.db || { query, queryOne },
  };

  const toolResults = [];
  const citations = [];
  let totalTokens = 0;
  let iterations = 0;
  let answer = "";

  const maxIterations = Number(process.env.AI_MAX_ITERATIONS) || provider.DEFAULT_MAX_ITERATIONS;

  while (iterations < maxIterations) {
    iterations += 1;

    const response = await provider.chat({
      tenantId,
      task: "reporting",
      username,
      messages,
      tools: toolDefinitions,
      fetchImpl: options.fetchImpl,
    });

    totalTokens += response.usage.totalTokens;
    answer = response.content || "";

    if (!response.toolCalls.length) break;

    const assistantTurn = {
      role: "assistant",
      content: answer || null,
      tool_calls: response.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      })),
    };
    messages.push(assistantTurn);

    for (const call of response.toolCalls) {
      const result = await tools.runTool(call.name, ctx, call.arguments);
      toolResults.push({ tool: call.name, args: call.arguments, ok: result.ok, data: result.data });
      citations.push({
        tool: call.name,
        arguments: call.arguments,
        ok: result.ok,
      });
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.name,
        content: JSON.stringify(result.ok ? result.data : { error: result.error }),
      });
    }
  }

  // --- the no-fabrication check ---------------------------------------------
  const questionFigures = extractFigures(text).map((figure) => figure.value);
  const allowedNumbers = [...questionFigures, toolResults.length];

  let validation = validateAnswerFigures(answer, toolResults, { allowedNumbers });

  for (let reask = 0; !validation.ok && reask < MAX_REASKS; reask += 1) {
    const offenders = validation.violations.map((violation) => violation.raw).join(", ");
    messages.push({
      role: "user",
      content:
        `Your previous answer used figures that no tool returned (${offenders}). ` +
        "Rewrite the answer using only the numbers the tools returned. " +
        "If a number is unknown, say that it is unknown instead of guessing.",
    });

    const retry = await provider.chat({
      tenantId,
      task: "reporting",
      username,
      messages,
      tools: toolDefinitions,
      fetchImpl: options.fetchImpl,
    });
    totalTokens += retry.usage.totalTokens;

    const retryValidation = validateAnswerFigures(retry.content || "", toolResults, {
      allowedNumbers,
    });

    if (retryValidation.ok) {
      answer = retry.content || "";
      validation = retryValidation;
      break;
    }

    answer = retryValidation.sanitizedAnswer;
    validation = retryValidation;
  }

  if (!validation.ok) {
    answer = validation.sanitizedAnswer;
  }

  await saveMessage({
    tenantId,
    conversationId: conversation.id,
    role: "user",
    content: text,
  });
  await saveMessage({
    tenantId,
    conversationId: conversation.id,
    role: "assistant",
    content: answer,
    toolCalls: citations,
    toolResults: toolResults.map((result) => ({ tool: result.tool, ok: result.ok })),
    citations,
    verified: validation.ok,
    tokens: totalTokens,
  });

  return {
    conversationId: conversation.id,
    answer,
    verified: validation.ok,
    violations: validation.violations,
    toolsUsed: citations,
    toolResults: toolResults.map((result) => ({ tool: result.tool, args: result.args, ok: result.ok })),
    model: profile.model,
    profile: profile.name,
    totalTokens,
    iterations,
  };
}

module.exports = {
  MAX_REASKS,
  UNVERIFIED_PLACEHOLDER,
  FIGURE_PATTERN,
  // pure helpers
  extractFigures,
  variantsOf,
  collectAllowedFigures,
  validateAnswerFigures,
  buildSystemPrompt,
  // conversations
  createConversation,
  listConversations,
  listMessages,
  saveMessage,
  deleteConversation,
  // the assistant
  runAssistant,
};

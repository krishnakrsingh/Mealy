"use strict";

/**
 * Read-only AI tool registry (facade).
 *
 * Every tool is a PURE function of `(ctx, args)`: it takes validated arguments
 * and returns structured data. The assistant is not allowed to answer with a
 * number that did not come out of one of these tools, so the registry is the
 * single source of truth for every figure the assistant can quote.
 *
 * Tool groups live in ./ai_tools/:
 *   - pure.js              shared helpers & date-window builders
 *   - sales_menu_orders.js sales, menu, and order tools
 *   - ops_tools.js         customer, inventory, and workforce tools
 *   - finance_shift_res.js accounting, shift, and reservation tools
 */

const {
  DATE_TYPES,
  dateFragments,
  normaliseArgs,
} = require("./ai_tools/pure");
const salesMenuOrderTools = require("./ai_tools/sales_menu_orders");
const opsTools = require("./ai_tools/ops_tools");
const financeShiftResTools = require("./ai_tools/finance_shift_res");

const TOOLS = [
  ...salesMenuOrderTools,
  ...opsTools,
  ...financeShiftResTools,
];

/** The tools indexed by name. */
const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]));

/**
 * The tool definitions in the OpenAI-compatible format.
 * @param {Array<string>} [names] restrict the list
 * @returns {Array<object>}
 */
function toToolDefinitions(names = null) {
  const list = names && names.length ? names.map((name) => TOOL_MAP.get(name)).filter(Boolean) : TOOLS;
  return list.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

/**
 * Run one tool by name.
 *
 * @param {string} name
 * @param {object} ctx
 * @param {object} args
 * @returns {Promise<{ok:boolean, tool:string, data:*, error:?string}>}
 */
async function runTool(name, ctx, args = {}) {
  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return { ok: false, tool: name, data: null, error: `Unknown tool "${name}"` };
  }
  try {
    const data = await tool.handler(ctx, args || {});
    return { ok: true, tool: name, data };
  } catch (error) {
    return { ok: false, tool: name, data: null, error: error.message };
  }
}

/**
 * The catalogue of the tools — used by the tools endpoint and by the tests.
 * @returns {Array<{name:string, description:string, parameters:object}>}
 */
function listTools() {
  return TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}

module.exports = {
  TOOLS,
  TOOL_MAP,
  DATE_TYPES,
  dateFragments,
  normaliseArgs,
  toToolDefinitions,
  runTool,
  listTools,
};

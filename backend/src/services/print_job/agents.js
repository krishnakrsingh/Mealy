/**
 * Print agent credentials, heartbeat, and token verification.
 * Extracted from ../print_job.service.js.
 */

const { AppError } = require("../../utils/errors");
const { hashAgentToken, generateAgentToken } = require("./pure");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../../db/pool");
  return poolModule;
}

/**
 * Create a print agent credential. The raw token is returned once.
 */
async function createAgent(tenantId, data) {
  const { query } = db();
  const secret = generateAgentToken();
  const result = await query(
    `INSERT INTO print_agents (tenant_id, name, token_hash, token_prefix, status)
     VALUES (?, ?, ?, ?, 'active')`,
    [tenantId, String(data.name || "print-agent").trim(), secret.tokenHash, secret.tokenPrefix]
  );
  const row = await query(
    `SELECT id, tenant_id, name, token_prefix, status, last_heartbeat_at, last_ip, created_at
       FROM print_agents WHERE id = ? AND tenant_id = ?`,
    [result.insertId, tenantId]
  );
  return { agent: row[0], token: secret.token };
}

/**
 * List the print agents of a tenant.
 */
async function listAgents(tenantId) {
  const { query } = db();
  return query(
    `SELECT id, tenant_id, name, token_prefix, status, last_heartbeat_at, last_ip, created_at
       FROM print_agents WHERE tenant_id = ? ORDER BY id ASC`,
    [tenantId]
  );
}

/**
 * Disable an agent.
 */
async function disableAgent(tenantId, agentId) {
  const { query } = db();
  const result = await query(
    `UPDATE print_agents SET status = 'disabled' WHERE id = ? AND tenant_id = ?`,
    [agentId, tenantId]
  );
  if (!result.affectedRows) throw AppError.notFound("PRINT_AGENT_NOT_FOUND", "Print agent not found");
  return { id: Number(agentId), status: "disabled" };
}

/**
 * Agent heartbeat.
 */
async function heartbeatAgent(tenantId, agentId, ip) {
  const { query } = db();
  const result = await query(
    `UPDATE print_agents SET last_heartbeat_at = NOW(), last_ip = ? WHERE id = ? AND tenant_id = ?`,
    [ip || null, agentId, tenantId]
  );
  if (!result.affectedRows) throw AppError.notFound("PRINT_AGENT_NOT_FOUND", "Print agent not found");
  const [row] = await query(
    `SELECT id, tenant_id, name, token_prefix, status, last_heartbeat_at, last_ip
       FROM print_agents WHERE id = ? AND tenant_id = ?`,
    [agentId, tenantId]
  );
  return row;
}

/**
 * Resolve an agent from a raw token.
 * @param {number} tenantId
 * @param {string} token
 */
async function verifyAgentToken(tenantId, token) {
  if (!token) throw AppError.unauthorized("PRINT_AGENT_TOKEN_MISSING", "Print agent token is required");
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, name, status FROM print_agents WHERE tenant_id = ? AND token_hash = ?`,
    [tenantId, hashAgentToken(token)]
  );
  if (!row || row.status !== "active") {
    throw AppError.unauthorized("PRINT_AGENT_INVALID", "Invalid print agent token");
  }
  return row;
}

/**
 * Resolve an agent from a raw token, without knowing the tenant first.
 * The token hash is globally unique, so this is safe.
 * @param {string} token
 */
async function resolveAgentByToken(token) {
  if (!token) throw AppError.unauthorized("PRINT_AGENT_TOKEN_MISSING", "Print agent token is required");
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, name, status FROM print_agents WHERE token_hash = ?`,
    [hashAgentToken(token)]
  );
  if (!row || row.status !== "active") {
    throw AppError.unauthorized("PRINT_AGENT_INVALID", "Invalid print agent token");
  }
  return row;
}


module.exports = {
  createAgent,
  listAgents,
  disableAgent,
  heartbeatAgent,
  verifyAgentToken,
  resolveAgentByToken,
};

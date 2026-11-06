/**
 * Agency / sales-agent portal.
 *
 * An agent is a platform user who owns a set of tenants. The agent dashboard
 * shows how many tenants the agent brought in, how many are active, the MRR
 * they generate and how many churned. The super-admin can assign and reassign
 * tenants.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/** The statuses of an agent. */
const AGENT_STATUSES = ["active", "inactive"];

/**
 * The monthly value of a price.
 *
 * A yearly price contributes a twelfth of its value to the MRR.
 *
 * @param {number} amount the amount of the price
 * @param {string} frequency "monthly" | "yearly"
 * @returns {number}
 */
function toMonthlyAmount(amount, frequency) {
  const value = Number(amount || 0);
  if (!Number.isFinite(value)) return 0;
  if (String(frequency || "monthly").toLowerCase() === "yearly") {
    return Math.round(value / 12);
  }
  return Math.round(value);
}

/**
 * Create an agent.
 * @param {object} params { name, email, phone, commissionPercent, notes, createdBy }
 */
async function createAgent(params = {}) {
  const { name, email, phone = null, commissionPercent = 0, notes = null, createdBy = null } = params;
  if (!name || !String(name).trim()) {
    throw AppError.badRequest("MISSING_NAME", "A name is required");
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
    throw AppError.badRequest("INVALID_EMAIL", "A valid e-mail is required");
  }
  const commission = Number(commissionPercent || 0);
  if (!Number.isFinite(commission) || commission < 0 || commission > 100) {
    throw AppError.badRequest("INVALID_COMMISSION", "The commission must be between 0 and 100");
  }

  const existing = await queryOne("SELECT id FROM agents WHERE email = ? LIMIT 1", [email]);
  if (existing) throw AppError.conflict("AGENT_EXISTS", "An agent with this e-mail already exists");

  const result = await query(
    `INSERT INTO agents (name, email, phone, status, commission_percent, notes, created_by)
     VALUES (?, ?, ?, 'active', ?, ?, ?)`,
    [String(name).trim(), email, phone, commission, notes, createdBy]
  );

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "agent",
      entity_id: result.insertId,
      summary: `Agent created: ${name}`,
    },
    { username: createdBy }
  );

  return getAgent(result.insertId);
}

/**
 * One agent with its tenants.
 * @param {number} agentId
 */
async function getAgent(agentId) {
  const agent = await queryOne(
    `SELECT id, name, email, phone, status, commission_percent, notes, created_by, created_at, updated_at
       FROM agents WHERE id = ? LIMIT 1`,
    [agentId]
  );
  if (!agent) throw AppError.notFound("AGENT_NOT_FOUND", "The agent was not found");

  const tenants = await query(
    `SELECT at.tenant_id, at.assigned_at, at.assigned_by, at.unassigned_at,
            t.name, t.is_active, t.primary_currency, t.created_at
       FROM agent_tenants at
       JOIN tenants t ON t.id = at.tenant_id
      WHERE at.agent_id = ?
      ORDER BY t.name ASC`,
    [agentId]
  );

  return { ...agent, tenants };
}

/**
 * Every agent (with the number of tenants).
 * @param {object} [filters]
 */
async function listAgents(filters = {}) {
  const where = [];
  const params = [];
  if (filters.status) {
    where.push("a.status = ?");
    params.push(filters.status);
  }
  if (filters.search) {
    where.push("(a.name LIKE ? OR a.email LIKE ?)");
    params.push(`%${filters.search}%`);
    params.push(`%${filters.search}%`);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT a.id, a.name, a.email, a.phone, a.status, a.commission_percent, a.notes, a.created_at,
            (SELECT COUNT(*) FROM agent_tenants at WHERE at.agent_id = a.id AND at.unassigned_at IS NULL) AS tenant_count
       FROM agents a ${clause}
      ORDER BY a.id DESC LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  const total = await queryOne(`SELECT COUNT(*) AS total FROM agents a ${clause}`, params);

  return { rows, total: total ? Number(total.total || 0) : 0, limit, offset };
}

/**
 * Update an agent.
 * @param {object} params { agentId, name, email, phone, status, commissionPercent, notes, actor }
 */
async function updateAgent(params = {}) {
  const {
    agentId,
    name,
    email,
    phone = null,
    status,
    commissionPercent,
    notes = null,
    actor = null,
  } = params;

  const agent = await queryOne("SELECT id, name, email FROM agents WHERE id = ? LIMIT 1", [agentId]);
  if (!agent) throw AppError.notFound("AGENT_NOT_FOUND", "The agent was not found");
  if (status !== undefined && !AGENT_STATUSES.includes(status)) {
    throw AppError.badRequest("INVALID_STATUS", `The status must be one of ${AGENT_STATUSES.join(", ")}`);
  }
  if (email && email !== agent.email) {
    const existing = await queryOne("SELECT id FROM agents WHERE email = ? AND id != ? LIMIT 1", [email, agentId]);
    if (existing) throw AppError.conflict("AGENT_EXISTS", "An agent with this e-mail already exists");
  }

  await query(
    `UPDATE agents
        SET name = ?, email = ?, phone = ?, status = ?, commission_percent = ?, notes = ?
      WHERE id = ?`,
    [
      name === undefined ? agent.name : name,
      email === undefined ? agent.email : email,
      phone,
      status === undefined ? "active" : status,
      commissionPercent === undefined ? 0 : Number(commissionPercent),
      notes,
      agentId,
    ]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "agent",
      entity_id: agentId,
      summary: `Agent ${agentId} updated`,
    },
    { username: actor }
  );

  return getAgent(agentId);
}

/**
 * Assign tenants to an agent. A tenant can only belong to ONE agent, so the
 * previous assignment is closed.
 *
 * @param {object} params { agentId, tenantIds, actor }
 */
async function assignTenants(params = {}) {
  const { agentId, tenantIds, actor = null } = params;
  if (!agentId) throw AppError.badRequest("MISSING_AGENT", "An agent is required");
  if (!Array.isArray(tenantIds) || tenantIds.length === 0) {
    throw AppError.badRequest("MISSING_TENANTS", "At least one tenant is required");
  }

  const agent = await queryOne("SELECT id, name FROM agents WHERE id = ? LIMIT 1", [agentId]);
  if (!agent) throw AppError.notFound("AGENT_NOT_FOUND", "The agent was not found");

  const assigned = await withTransaction(async (conn) => {
    const result = [];
    for (const tenantId of tenantIds) {
      // Close the previous assignment of that tenant, if any.
      await conn.query(
        `UPDATE agent_tenants SET unassigned_at = NOW()
          WHERE tenant_id = ? AND unassigned_at IS NULL`,
        [tenantId]
      );
      await conn.query(
        `INSERT INTO agent_tenants (agent_id, tenant_id, assigned_by) VALUES (?, ?, ?)`,
        [agentId, tenantId, actor]
      );
      await conn.query("UPDATE tenants SET agent_id = ? WHERE id = ?", [agentId, tenantId]);
      result.push(Number(tenantId));
    }
    return result;
  });

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "agent",
      entity_id: agentId,
      summary: `Tenants assigned to agent ${agentId}: ${assigned.join(", ")}`,
      after: { tenantIds: assigned },
    },
    { username: actor }
  );

  events.emit("platform.agent_assigned", { agentId, tenantIds: assigned });
  return getAgent(agentId);
}

/**
 * Remove a tenant from an agent.
 * @param {object} params { agentId, tenantId, actor }
 */
async function unassignTenant(params = {}) {
  const { agentId, tenantId, actor = null } = params;
  await query(
    `UPDATE agent_tenants SET unassigned_at = NOW() WHERE agent_id = ? AND tenant_id = ? AND unassigned_at IS NULL`,
    [agentId, tenantId]
  );
  await query("UPDATE tenants SET agent_id = NULL WHERE id = ? AND agent_id = ?", [tenantId, agentId]);

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "agent",
      entity_id: agentId,
      summary: `Tenant ${tenantId} removed from agent ${agentId}`,
    },
    { username: actor }
  );

  return getAgent(agentId);
}

/**
 * The dashboard of an agent: tenant count, activation, MRR and churn.
 *
 * @param {number} agentId
 * @param {object} [options] { now }
 */
async function getAgentDashboard(agentId, options = {}) {
  const agent = await queryOne(
    `SELECT id, name, email, status, commission_percent FROM agents WHERE id = ? LIMIT 1`,
    [agentId]
  );
  if (!agent) throw AppError.notFound("AGENT_NOT_FOUND", "The agent was not found");

  const tenants = await query(
    `SELECT at.tenant_id, at.assigned_at, at.unassigned_at,
            t.name, t.is_active, t.subscription_end, t.created_at,
            t.payment_gateway_price_id
       FROM agent_tenants at
       JOIN tenants t ON t.id = at.tenant_id
      WHERE at.agent_id = ? AND at.unassigned_at IS NULL`,
    [agentId]
  );

  const prices = tenants.length
    ? await query(
        `SELECT id, plan_id, country, currency, frequency, amount, is_active
           FROM plan_prices
          WHERE payment_gateway_price_id IS NOT NULL`,
        []
      )
    : [];
  const priceByGatewayId = new Map();
  for (const price of prices) {
    priceByGatewayId.set(String(price.payment_gateway_price_id), price);
  }

  let totalMrr = 0;
  let activeMrr = 0;
  const byCurrency = {};
  let activeTenants = 0;
  let churnedTenants = 0;

  for (const tenant of tenants) {
    const isActive = Boolean(tenant.is_active);
    if (isActive) activeTenants += 1;
    else churnedTenants += 1;

    const price = tenant.payment_gateway_price_id
      ? priceByGatewayId.get(String(tenant.payment_gateway_price_id))
      : null;
    if (!price) continue;

    const monthly = toMonthlyAmount(price.amount, price.frequency);
    totalMrr += monthly;
    if (isActive) activeMrr += monthly;

    const currency = price.currency || tenant.primary_currency || "INR";
    byCurrency[currency] = (byCurrency[currency] || 0) + (isActive ? monthly : 0);
  }

  const commission = Number(agent.commission_percent || 0);
  const earnedCommission = Math.round((activeMrr * commission) / 100);

  return {
    agent: {
      id: Number(agent.id),
      name: agent.name,
      email: agent.email,
      status: agent.status,
      commissionPercent: commission,
    },
    tenantCount: tenants.length,
    activeTenants,
    churnedTenants,
    activationRate: tenants.length ? Number(((activeTenants / tenants.length) * 100).toFixed(2)) : 0,
    churnRate: tenants.length ? Number(((churnedTenants / tenants.length) * 100).toFixed(2)) : 0,
    mrr: activeMrr,
    totalMrr,
    mrrByCurrency: byCurrency,
    arr: activeMrr * 12,
    commissionEarned: earnedCommission,
    generatedAt: new Date(options.now || Date.now()).toISOString(),
  };
}

/**
 * Find the agent of a tenant (if any).
 * @param {number} tenantId
 */
async function getAgentForTenant(tenantId) {
  const row = await queryOne(
    `SELECT a.id, a.name, a.email, at.assigned_at
       FROM agent_tenants at
       JOIN agents a ON a.id = at.agent_id
      WHERE at.tenant_id = ? AND at.unassigned_at IS NULL
      LIMIT 1`,
    [tenantId]
  );
  return row || null;
}

module.exports = {
  AGENT_STATUSES,
  toMonthlyAmount,
  createAgent,
  getAgent,
  listAgents,
  updateAgent,
  assignTenants,
  unassignTenant,
  getAgentDashboard,
  getAgentForTenant,
};

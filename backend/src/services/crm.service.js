/**
 * Customer CRM.
 *
 * The visit statistics (visit count, total spend, last visit) are maintained
 * by the `order.paid` subscriber, so every sales channel feeds the CRM. The
 * hook is idempotent: one invoice can only ever be counted once.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const audit = require("./audit.service");
const events = require("./events.service");

/**
 * Normalise the payload of an `order.paid` event for the CRM.
 * @param {object} payload
 * @returns {{tenantId:number, phone:string|null, orderId:number|null, invoiceId:number|null, amountMinor:number|null, source:string|null}}
 */
function normalizeVisitPayload(payload = {}) {
  const tenantId = Number(payload.tenant_id ?? payload.tenantId ?? 0);
  const phone =
    payload.customer_phone ?? payload.phone ?? payload.customer_id ?? null;
  const orderId = payload.order_id ?? payload.orderId ?? null;
  const invoiceId = payload.invoice_id ?? payload.invoiceId ?? null;

  let amountMinor =
    payload.amount_minor ?? payload.total_minor ?? payload.paid_amount_minor ?? null;
  if (amountMinor === null || amountMinor === undefined) {
    const major = payload.amount ?? payload.total ?? payload.paid_amount ?? null;
    amountMinor = major === null || major === undefined ? null : money.toMinor(major);
  }

  return {
    tenantId,
    phone: phone ? String(phone) : null,
    orderId: orderId ? Number(orderId) : null,
    invoiceId: invoiceId ? Number(invoiceId) : null,
    amountMinor:
      amountMinor === null || amountMinor === undefined ? null : Number(amountMinor),
    source: payload.source ?? payload.channel ?? null,
  };
}

/**
 * Build the CRM engine over a store.
 *
 * Store contract:
 *   findCustomer(tenantId, phone)     -> customer|null
 *   upsertCustomer(tenantId, data)    -> customer
 *   hasVisit(tenantId, invoiceId)     -> boolean
 *   insertVisit(entry)                -> { id }
 *   refreshStats(tenantId, phone)     -> void
 *
 * @param {{store:object}} options
 */
function createCrmEngine({ store }) {
  if (!store) throw new Error("createCrmEngine requires a store");

  /**
   * Record a visit of a paid order.
   * @param {object} payload the `order.paid` payload
   */
  async function recordVisit(payload = {}) {
    const visit = normalizeVisitPayload(payload);
    if (!visit.tenantId) return { skipped: "NO_TENANT" };
    if (!visit.phone) return { skipped: "NO_CUSTOMER" };

    if (visit.invoiceId && (await store.hasVisit(visit.tenantId, visit.invoiceId))) {
      return { skipped: "ALREADY_RECORDED" };
    }

    const customer = await store.upsertCustomer(visit.tenantId, {
      phone: visit.phone,
      name: payload.customer_name ?? payload.name ?? null,
      email: payload.customer_email ?? payload.email ?? null,
    });

    try {
      await store.insertVisit({
        tenantId: visit.tenantId,
        phone: visit.phone,
        orderId: visit.orderId,
        invoiceId: visit.invoiceId,
        amount: money.toMajor(visit.amountMinor || 0),
        source: visit.source,
      });
    } catch (error) {
      if (error && (error.code === "ER_DUP_ENTRY" || error.errno === 1062)) {
        return { skipped: "ALREADY_RECORDED" };
      }
      throw error;
    }

    await store.refreshStats(visit.tenantId, visit.phone);

    events.emit("crm.visit_recorded", {
      tenant_id: visit.tenantId,
      phone: visit.phone,
      order_id: visit.orderId,
      amount_minor: visit.amountMinor,
    });

    return {
      recorded: true,
      customer_id: customer?.id ?? null,
      phone: visit.phone,
      amount_minor: visit.amountMinor,
    };
  }

  return { recordVisit };
}

/* -------------------------------------------------------------------------- */
/* Default store (MySQL)                                                       */
/* -------------------------------------------------------------------------- */

function createDbStore() {
  return {
    async findCustomer(tenantId, phone) {
      return queryOne(
        `SELECT phone, name, email, birth_date, gender, is_member, referral_source,
                marketing_opt_in, total_visits, total_spend, last_visit_at, created_at
           FROM customers
          WHERE tenant_id = ? AND phone = ?
          LIMIT 1`,
        [tenantId, phone]
      );
    },
    async upsertCustomer(tenantId, data) {
      await query(
        `INSERT INTO customers (phone, name, email, tenant_id)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           name = COALESCE(VALUES(name), name),
           email = COALESCE(VALUES(email), email)`,
        [data.phone, data.name || data.phone, data.email ?? null, tenantId]
      );
      return this.findCustomer(tenantId, data.phone);
    },
    async hasVisit(tenantId, invoiceId) {
      if (!invoiceId) return false;
      const row = await queryOne(
        `SELECT id FROM customer_visits WHERE tenant_id = ? AND invoice_id = ? LIMIT 1`,
        [tenantId, invoiceId]
      );
      return Boolean(row);
    },
    async insertVisit(entry) {
      const result = await query(
        `INSERT INTO customer_visits
           (tenant_id, phone, order_id, invoice_id, amount, source, visited_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [
          entry.tenantId,
          entry.phone,
          entry.orderId ?? null,
          entry.invoiceId ?? null,
          entry.amount || 0,
          entry.source ?? null,
        ]
      );
      return { id: Number(result.insertId) };
    },
    async refreshStats(tenantId, phone) {
      await query(
        `UPDATE customers c
            SET c.total_visits = (
                  SELECT COUNT(*) FROM customer_visits v
                   WHERE v.tenant_id = c.tenant_id AND v.phone = c.phone
                ),
                c.total_spend = (
                  SELECT COALESCE(SUM(v.amount), 0) FROM customer_visits v
                   WHERE v.tenant_id = c.tenant_id AND v.phone = c.phone
                ),
                c.last_visit_at = (
                  SELECT MAX(v.visited_at) FROM customer_visits v
                   WHERE v.tenant_id = c.tenant_id AND v.phone = c.phone
                )
          WHERE c.tenant_id = ? AND c.phone = ?`,
        [tenantId, phone]
      );
    },
  };
}

let defaultEngine = null;

/**
 * The engine backed by MySQL.
 * @returns {ReturnType<typeof createCrmEngine>}
 */
function getDefaultEngine() {
  if (!defaultEngine) defaultEngine = createCrmEngine({ store: createDbStore() });
  return defaultEngine;
}

/* -------------------------------------------------------------------------- */
/* Queries                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Look a guest up.
 * @param {number} tenantId
 * @param {string} search
 */
async function lookupGuest(tenantId, search) {
  const term = String(search || "").trim();
  if (!term) throw AppError.badRequest("SEARCH_REQUIRED", "A search term is required");

  const like = `%${term}%`;
  const rows = await query(
    `SELECT phone, name, email, birth_date, gender, is_member, referral_source,
            marketing_opt_in, total_visits, total_spend, last_visit_at, created_at
       FROM customers
      WHERE tenant_id = ? AND (phone LIKE ? OR name LIKE ? OR email LIKE ?)
      ORDER BY total_spend DESC, name ASC
      LIMIT 25`,
    [tenantId, like, like, like]
  );

  return rows.map(decorateCustomer);
}

/**
 * @param {number} tenantId
 * @param {string} phone
 */
async function getCustomer(tenantId, phone) {
  const customer = await queryOne(
    `SELECT phone, name, email, birth_date, gender, is_member, referral_source,
            marketing_opt_in, total_visits, total_spend, last_visit_at, created_at
       FROM customers
      WHERE tenant_id = ? AND phone = ?
      LIMIT 1`,
    [tenantId, String(phone || "").trim()]
  );
  if (!customer) throw AppError.notFound("CUSTOMER_NOT_FOUND", "Customer not found");
  return decorateCustomer(customer);
}

/**
 * Normalise a customer row.
 * @param {object} row
 */
function decorateCustomer(row) {
  if (!row) return row;
  const spendMinor = money.toMinor(row.total_spend || 0);
  return {
    ...row,
    total_visits: Number(row.total_visits || 0),
    total_spend_minor: spendMinor,
    total_spend: money.format(spendMinor),
    marketing_opt_in: Number(row.marketing_opt_in ?? 0),
    is_member: Number(row.is_member ?? 0),
  };
}

/**
 * The visit history of a customer.
 * @param {number} tenantId
 * @param {string} phone
 * @param {{limit?:number}} [filters]
 */
async function getVisitHistory(tenantId, phone, filters = {}) {
  await getCustomer(tenantId, phone);
  const limit = Math.min(500, Math.max(1, Number(filters.limit || 100)));

  const visits = await query(
    `SELECT id, order_id, invoice_id, amount, source, visited_at, created_at
       FROM customer_visits
      WHERE tenant_id = ? AND phone = ?
      ORDER BY visited_at DESC, id DESC
      LIMIT ${limit}`,
    [tenantId, String(phone || "").trim()]
  );

  return visits.map((visit) => ({
    ...visit,
    id: Number(visit.id),
    amount_minor: money.toMinor(visit.amount || 0),
  }));
}

/**
 * The customers that spent the most.
 * @param {number} tenantId
 * @param {{limit?:number}} [filters]
 */
async function getSpendRanking(tenantId, filters = {}) {
  const limit = Math.min(200, Math.max(1, Number(filters.limit || 20)));

  const rows = await query(
    `SELECT phone, name, email, total_visits, total_spend, last_visit_at, referral_source
       FROM customers
      WHERE tenant_id = ? AND total_spend > 0
      ORDER BY total_spend DESC, total_visits DESC
      LIMIT ${limit}`,
    [tenantId]
  );

  return rows.map(decorateCustomer);
}

/**
 * The customers whose birthday falls in the next days.
 * @param {number} tenantId
 * @param {{month?:number, days?:number}} [filters]
 */
async function getBirthdayReport(tenantId, filters = {}) {
  const days = Math.min(90, Math.max(1, Number(filters.days || 7)));

  const rows = await query(
    `SELECT phone, name, email, birth_date, total_visits, total_spend, last_visit_at
       FROM customers
      WHERE tenant_id = ?
        AND birth_date IS NOT NULL
        AND (
          (MONTH(birth_date) > MONTH(CURDATE()) AND DAYOFYEAR(birth_date) <= DAYOFYEAR(CURDATE()) + ?)
          OR (MONTH(birth_date) < MONTH(CURDATE()) AND DAYOFYEAR(birth_date) + 365 <= DAYOFYEAR(CURDATE()) + ?)
          OR MONTH(birth_date) = MONTH(CURDATE())
        )
      ORDER BY MONTH(birth_date), DAY(birth_date)
      LIMIT 500`,
    [tenantId, days, days]
  );

  return rows.map(decorateCustomer);
}

/**
 * Update the CRM profile of a customer.
 * @param {number} tenantId
 * @param {string} phone
 * @param {object} payload
 */
async function updateCustomerProfile(tenantId, phone, payload = {}) {
  await getCustomer(tenantId, phone);

  const sets = [];
  const params = [];

  const push = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (payload.name !== undefined) push("name", payload.name);
  if (payload.email !== undefined) push("email", payload.email);
  if (payload.birth_date !== undefined) push("birth_date", payload.birth_date);
  if (payload.referral_source !== undefined) push("referral_source", payload.referral_source);
  if (payload.marketing_opt_in !== undefined) {
    push("marketing_opt_in", payload.marketing_opt_in ? 1 : 0);
  }
  if (payload.is_member !== undefined) push("is_member", payload.is_member ? 1 : 0);

  if (sets.length) {
    await query(
      `UPDATE customers SET ${sets.join(", ")} WHERE phone = ? AND tenant_id = ?`,
      [...params, String(phone).trim(), tenantId]
    );
    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "customer",
        entity_id: String(phone).trim(),
        summary: "Customer profile updated",
        meta: payload,
      },
      { tenant_id: tenantId }
    );
  }

  return getCustomer(tenantId, phone);
}

/**
 * Subscribe the CRM engine to `order.paid`.
 * @param {{engine?:object}} [options]
 * @returns {Function} the unsubscribe function
 */
function registerCrmSubscriber(options = {}) {
  const engine = options.engine || getDefaultEngine();
  return events.on(
    "order.paid",
    async (payload) => {
      try {
        await engine.recordVisit(payload);
      } catch (error) {
        console.error("[crm] order.paid subscriber failed:", error.message);
      }
    },
    { name: "crm.visit" }
  );
}

// Register the subscriber as soon as the module is loaded.
registerCrmSubscriber();

module.exports = {
  normalizeVisitPayload,
  createCrmEngine,
  createDbStore,
  getDefaultEngine,
  lookupGuest,
  getCustomer,
  decorateCustomer,
  getVisitHistory,
  getSpendRanking,
  getBirthdayReport,
  updateCustomerProfile,
  registerCrmSubscriber,
};

/**
 * Automatic draft-journal posting engine.
 *
 * The engine subscribes to the domain events of the platform and turns them
 * into DRAFT journal entries. It NEVER posts automatically — an accountant
 * reviews the draft and posts it.
 *
 * Two configurations drive it:
 *   - `posting_rules`     — which event, which accounts, which amount basis,
 *                           which tax treatment,
 *   - `account_mapping`   — the logical account key (e.g. `cash_in_hand`) to
 *                           the chart-of-accounts id.
 *
 * Idempotency: every draft carries the key `<event>:<entity>:<rule>` in
 * `journal_entries.source_event_key`, which is UNIQUE per tenant. A repeated
 * event therefore never creates a second journal entry.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _journal = null;
function journal() {
  if (!_journal) _journal = require("./journal.service");
  return _journal;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The domain events the engine subscribes to. */
const POSTING_EVENTS = [
  "order.paid",
  "payment.captured",
  "refund.completed",
  "purchase.receipt.created",
  "inventory.adjusted",
  "payroll.posted",
  "expense.recorded",
];

/** The amount bases a rule can use. */
const AMOUNT_BASES = ["gross", "net", "tax", "tip", "total"];

/** The tax treatments a rule can use. */
const TAX_TREATMENTS = ["none", "on_gross", "on_net", "inclusive", "exclusive"];

/**
 * The payload keys that carry the entity of an event, per event.
 * The first key that is present wins.
 */
const EVENT_ENTITY_KEYS = {
  "order.paid": ["order_id", "invoice_id"],
  "payment.captured": ["payment_id", "order_id", "invoice_id"],
  "refund.completed": ["refund_id", "payment_id"],
  "purchase.receipt.created": ["receipt_id", "purchase_receipt_id", "grn_id"],
  "inventory.adjusted": ["inventory_log_id", "inventory_item_id", "item_id"],
  "payroll.posted": ["payroll_run_id", "run_id"],
  "expense.recorded": ["expense_id"],
};

/** The payload keys that carry the amount, per amount basis. */
const AMOUNT_KEYS = {
  gross: ["gross_minor", "gross_amount_minor", "gross_amount", "total_minor", "amount_minor", "total", "amount"],
  net: ["net_minor", "net_amount_minor", "sub_total_minor", "sub_total", "net_sales_minor", "net_sales"],
  tax: ["tax_minor", "tax_amount_minor", "tax_total_minor", "tax_amount", "tax_total"],
  tip: ["tip_minor", "tip_amount_minor", "tip_amount"],
  total: ["total_minor", "amount_minor", "total_amount_minor", "value_minor", "total", "amount"],
};

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Read an amount out of a payload and normalise it to minor units.
 *
 * A key that ends with `_minor` already carries minor units; every other key
 * is a major-unit amount and is converted with `money.toMinor`.
 *
 * @param {object} payload
 * @param {string[]} keys
 * @returns {number}
 */
function readAmount(payload, keys) {
  const source = payload || {};
  for (const key of keys || []) {
    const value = source[key];
    if (value === undefined || value === null || value === "") continue;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) continue;
    if (key.endsWith("_minor")) return Math.round(numeric);
    return money.toMinor(numeric);
  }
  return 0;
}

/**
 * The amount of a payload for an amount basis.
 * @param {object} payload
 * @param {string} basis
 * @returns {number} minor units
 */
function resolveAmount(payload, basis) {
  const keys = AMOUNT_KEYS[basis] || AMOUNT_KEYS.total;
  return readAmount(payload, keys);
}

/**
 * The entity id of an event payload.
 * @param {string} event
 * @param {object} payload
 * @returns {string|null}
 */
function resolveEntityId(event, payload) {
  const source = payload || {};
  const keys = EVENT_ENTITY_KEYS[event] || ["id"];
  for (const key of keys) {
    const value = source[key];
    if (value === undefined || value === null || value === "") continue;
    return String(value);
  }
  return null;
}

/**
 * The idempotency key of a draft journal entry.
 *
 * @param {string} event
 * @param {object} payload
 * @param {number|string} [ruleId]
 * @returns {string|null}
 */
function buildEventKey(event, payload, ruleId = null) {
  const entityId = resolveEntityId(event, payload);
  if (!entityId) return null;
  const suffix = ruleId === null || ruleId === undefined ? "" : `:${ruleId}`;
  return `${event}:${entityId}${suffix}`;
}

/**
 * Resolve the chart-of-accounts id of a logical account key.
 *
 * @param {string} key
 * @param {Object<string, number>} mapping
 * @returns {number|null}
 */
function resolveAccountId(key, mapping) {
  if (!key) return null;
  const source = mapping || {};
  const value = source[String(key)];
  if (value === undefined || value === null) return null;
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * Build the draft journal of a domain event.
 *
 * The result is always balanced to the paisa.
 *
 * @param {object} rule the posting rule
 * @param {object} payload the event payload
 * @param {Object<string, number>} mapping logical key -> account id
 * @returns {{lines:Array<object>, memo:string, source_event_key:string|null, debit_minor:number, credit_minor:number}|null}
 */
function buildDraftJournalForEvent(rule, payload, mapping = {}) {
  if (!rule) return null;

  const baseMinor = resolveAmount(payload, rule.amount_basis);
  if (!baseMinor || baseMinor <= 0) return null;

  const debitAccountId =
    Number(payload.debit_account_id) ||
    Number(payload.account_id) ||
    resolveAccountId(rule.debit_account_key, mapping);
  const creditAccountId =
    Number(payload.credit_account_id) || resolveAccountId(rule.credit_account_key, mapping);

  if (!debitAccountId || !creditAccountId) return null;

  const taxAccountId =
    Number(payload.tax_account_id) || resolveAccountId(rule.tax_account_key, mapping);
  const rate = Number(rule.tax_percent) || 0;
  const treatment = TAX_TREATMENTS.includes(rule.tax_treatment) ? rule.tax_treatment : "none";

  let taxMinor = 0;
  let netMinor = baseMinor;

  if (treatment !== "none" && taxAccountId && rate > 0) {
    if (treatment === "inclusive") {
      taxMinor = baseMinor - Math.round(baseMinor / (1 + rate / 100));
      netMinor = baseMinor - taxMinor;
    } else {
      taxMinor = money.percentOf(baseMinor, rate);
    }
  }

  const lines = [
    {
      account_id: debitAccountId,
      description: rule.memo || rule.name || "Posting rule debit",
      debit_minor: netMinor + taxMinor,
      credit_minor: 0,
    },
    {
      account_id: creditAccountId,
      description: rule.memo || rule.name || "Posting rule credit",
      debit_minor: 0,
      credit_minor: netMinor,
    },
  ];

  if (taxMinor > 0 && taxAccountId) {
    lines.push({
      account_id: taxAccountId,
      description: `${rule.memo || rule.name || "Posting rule"} tax`,
      debit_minor: 0,
      credit_minor: taxMinor,
    });
  }

  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    debit += line.debit_minor;
    credit += line.credit_minor;
  }

  if (debit !== credit) return null;

  return {
    lines,
    memo: rule.memo || `${rule.event_name} — ${rule.name}`,
    source_event_key: buildEventKey(rule.event_name, payload, rule.id),
    debit_minor: debit,
    credit_minor: credit,
  };
}

/* -------------------------------------------------------------------------- */
/* Configuration                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The posting rules of a tenant.
 * @param {number} tenantId
 * @param {{event_name?:string, is_active?:number|string}} [filters]
 */
exports.listPostingRulesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.event_name) {
    where.push("event_name = ?");
    params.push(filters.event_name);
  }
  if (filters.is_active !== undefined && filters.is_active !== null && filters.is_active !== "") {
    where.push("is_active = ?");
    params.push(Number(filters.is_active));
  }

  return query(
    `SELECT * FROM posting_rules WHERE ${where.join(" AND ")} ORDER BY event_name ASC, id ASC`,
    params
  );
};

/**
 * Save (create or update) a posting rule.
 * @param {number} tenantId
 * @param {object} payload
 */
exports.savePostingRuleDB = async (tenantId, payload = {}) => {
  const { query, queryOne, withTransaction } = pool();
  const {
    id,
    event_name,
    name,
    debit_account_key = null,
    credit_account_key = null,
    tax_account_key = null,
    amount_basis = "total",
    tax_treatment = "none",
    tax_percent = 0,
    outlet_id = null,
    is_active = 1,
  } = payload;

  if (!event_name || !name) {
    throw AppError.badRequest("VALIDATION_ERROR", "The event name and the rule name are required");
  }
  if (!AMOUNT_BASES.includes(amount_basis)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown amount basis "${amount_basis}"`);
  }
  if (!TAX_TREATMENTS.includes(tax_treatment)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown tax treatment "${tax_treatment}"`);
  }

  const ruleId = await withTransaction(async (conn) => {
    if (id) {
      const [rows] = await conn.query(
        "SELECT id FROM posting_rules WHERE id = ? AND tenant_id = ?",
        [Number(id), tenantId]
      );
      if (!rows.length) throw AppError.notFound("POSTING_RULE_NOT_FOUND", "Posting rule not found");
      await conn.query(
        `UPDATE posting_rules
            SET event_name = ?, name = ?, debit_account_key = ?, credit_account_key = ?,
                tax_account_key = ?, amount_basis = ?, tax_treatment = ?, tax_percent = ?,
                outlet_id = ?, is_active = ?
          WHERE id = ? AND tenant_id = ?`,
        [
          event_name,
          name,
          debit_account_key,
          credit_account_key,
          tax_account_key,
          amount_basis,
          tax_treatment,
          Number(tax_percent) || 0,
          outlet_id,
          Number(is_active),
          Number(id),
          tenantId,
        ]
      );
      return Number(id);
    }

    const [insert] = await conn.query(
      `INSERT INTO posting_rules
         (tenant_id, event_name, name, debit_account_key, credit_account_key, tax_account_key,
          amount_basis, tax_treatment, tax_percent, outlet_id, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        event_name,
        name,
        debit_account_key,
        credit_account_key,
        tax_account_key,
        amount_basis,
        tax_treatment,
        Number(tax_percent) || 0,
        outlet_id,
        Number(is_active),
      ]
    );
    return insert.insertId;
  });

  const row = await queryOne("SELECT * FROM posting_rules WHERE id = ? AND tenant_id = ?", [
    ruleId,
    tenantId,
  ]);
  return row;
};

/**
 * Delete a posting rule.
 * @param {number} tenantId
 * @param {number} ruleId
 */
exports.deletePostingRuleDB = async (tenantId, ruleId) => {
  const { query, withTransaction } = pool();
  const rows = await query("SELECT id FROM posting_rules WHERE id = ? AND tenant_id = ?", [
    ruleId,
    tenantId,
  ]);
  if (!rows.length) throw AppError.notFound("POSTING_RULE_NOT_FOUND", "Posting rule not found");

  await withTransaction(async (conn) => {
    await conn.query("DELETE FROM posting_rules WHERE id = ? AND tenant_id = ?", [ruleId, tenantId]);
  });

  return { deleted: true };
};

/**
 * The account mapping of a tenant: logical key -> chart-of-accounts id.
 * @param {number} tenantId
 */
exports.getAccountMappingDB = async (tenantId) => {
  const { query } = pool();
  const rows = await query(
    "SELECT * FROM account_mapping WHERE tenant_id = ? AND is_active = 1 ORDER BY logical_key ASC",
    [tenantId]
  );

  const mapping = {};
  for (const row of rows) {
    mapping[String(row.logical_key)] = Number(row.account_id);
  }
  return mapping;
};

/**
 * The account mapping rows of a tenant.
 * @param {number} tenantId
 */
exports.listAccountMappingsDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT am.*, coa.code AS account_code, coa.name AS account_name
       FROM account_mapping am
       LEFT JOIN chart_of_accounts coa ON coa.id = am.account_id AND coa.tenant_id = am.tenant_id
      WHERE am.tenant_id = ?
      ORDER BY am.logical_key ASC`,
    [tenantId]
  );
};

/**
 * Save an account mapping.
 * @param {number} tenantId
 * @param {object} payload
 */
exports.saveAccountMappingDB = async (tenantId, payload = {}) => {
  const { query, queryOne, withTransaction } = pool();
  const { logical_key, account_id, description = null, is_active = 1 } = payload;

  if (!logical_key || !account_id) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "The logical key and the ledger account are required"
    );
  }

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
      [Number(account_id), tenantId]
    );
    if (!rows.length) throw AppError.badRequest("ACCOUNT_NOT_FOUND", "The ledger account does not exist");
    require("./chart_of_accounts.service").assertPostableAccount(rows[0], "ledger account");

    await conn.query(
      `INSERT INTO account_mapping (tenant_id, logical_key, account_id, description, is_active)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         account_id = VALUES(account_id),
         description = VALUES(description),
         is_active = VALUES(is_active)`,
      [tenantId, String(logical_key), Number(account_id), description, Number(is_active)]
    );
  });

  const row = await queryOne(
    "SELECT * FROM account_mapping WHERE tenant_id = ? AND logical_key = ?",
    [tenantId, String(logical_key)]
  );
  return row;
};

/**
 * Delete an account mapping.
 * @param {number} tenantId
 * @param {number} mappingId
 */
exports.deleteAccountMappingDB = async (tenantId, mappingId) => {
  const { query, withTransaction } = pool();
  const rows = await query("SELECT id FROM account_mapping WHERE id = ? AND tenant_id = ?", [
    mappingId,
    tenantId,
  ]);
  if (!rows.length) throw AppError.notFound("ACCOUNT_MAPPING_NOT_FOUND", "Account mapping not found");

  await withTransaction(async (conn) => {
    await conn.query("DELETE FROM account_mapping WHERE id = ? AND tenant_id = ?", [
      mappingId,
      tenantId,
    ]);
  });

  return { deleted: true };
};

/* -------------------------------------------------------------------------- */
/* The engine                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Handle a domain event: create the draft journal entries of every matching
 * posting rule.
 *
 * The function is idempotent: an event that was already handled does not
 * create a second journal entry.
 *
 * @param {string} event
 * @param {object} payload
 * @returns {Promise<Array<object>>} the created entries
 */
exports.handleDomainEvent = async (event, payload = {}) => {
  const tenantId = payload.tenant_id;
  if (!tenantId) return [];

  const rules = await exports.listPostingRulesDB(tenantId, { event_name: event, is_active: 1 });
  if (!rules.length) return [];

  const mapping = await exports.getAccountMappingDB(tenantId);
  const created = [];

  for (const rule of rules) {
    const draft = buildDraftJournalForEvent(rule, payload, mapping);
    if (!draft || !draft.lines.length) continue;
    if (!draft.source_event_key) continue;

    const existing = await journal().findJournalEntryBySourceKeyDB(tenantId, draft.source_event_key);
    if (existing) continue;

    try {
      const entry = await journal().createJournalEntryDB(
        tenantId,
        {
          entry_date: payload.entry_date || payload.date || new Date().toISOString().slice(0, 10),
          memo: draft.memo,
          reference: payload.reference || payload.invoice_id || null,
          lines: draft.lines,
          source_type: event,
          source_id: resolveEntityId(event, payload),
          source_event_key: draft.source_event_key,
          outlet_id: payload.outlet_id || null,
        },
        null
      );
      created.push(entry);
    } catch (error) {
      /* a concurrent duplicate is not an error — the entry already exists */
      if (error && error.code === "DUPLICATE") continue;
      throw error;
    }
  }

  return created;
};

/** The subscriptions of the engine, so they can be removed on shutdown. */
let unsubscribeFns = [];

/**
 * Subscribe the engine to the domain events.
 * @returns {number} the number of subscriptions
 */
exports.registerPostingEngine = () => {
  if (unsubscribeFns.length) return unsubscribeFns.length;

  for (const event of POSTING_EVENTS) {
    unsubscribeFns.push(
      events().on(
        event,
        async (payload) => {
          try {
            await exports.handleDomainEvent(event, payload);
          } catch (error) {
            console.error(`[posting-engine] "${event}" failed:`, error.message);
          }
        },
        { name: "posting-engine" }
      )
    );
  }

  return unsubscribeFns.length;
};

/**
 * Remove the subscriptions of the engine.
 */
exports.unregisterPostingEngine = () => {
  for (const off of unsubscribeFns) {
    if (typeof off === "function") off();
  }
  unsubscribeFns = [];
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.POSTING_EVENTS = POSTING_EVENTS;
exports.AMOUNT_BASES = AMOUNT_BASES;
exports.TAX_TREATMENTS = TAX_TREATMENTS;
exports.EVENT_ENTITY_KEYS = EVENT_ENTITY_KEYS;
exports.AMOUNT_KEYS = AMOUNT_KEYS;
exports.readAmount = readAmount;
exports.resolveAmount = resolveAmount;
exports.resolveEntityId = resolveEntityId;
exports.buildEventKey = buildEventKey;
exports.resolveAccountId = resolveAccountId;
exports.buildDraftJournalForEvent = buildDraftJournalForEvent;

/**
 * Reviewed allow-list for raw SQL interpolations.
 *
 * Every entry is a value spliced into SQL that is not provably a placeholder
 * list or a compile-time constant. It is shared by
 * `test/security/sql-injection.test.js` (the gate) and
 * `scripts/scan-sql-interpolation.js --check` so the two can never disagree.
 *
 * When a new entry is added: bind the value with `?`, or justify here.
 *
 * TENANT-05: a generic builder join such as `where.join(" AND ")` or
 * `sets.join(", ")` is only safe when the fragments it joins are themselves
 * tenant-scoped and their values are bound (never spliced from request data).
 * The interpolation scanner checks expression *shape* only, so blessing such a
 * builder used to bless it forever — even if the builder omitted its tenant
 * predicate (TENANT-02) or put `tenant_id` in a SET clause (TENANT-08).
 *
 * To stop that, EVERY generic builder entry (a `.join()` over a clause array,
 * or a whole assembled clause spliced directly) is re-verified at load time
 * against the source: a tenant-owned statement built by one of them must carry
 * a provable tenant predicate. The proof parses the builder's *complete*
 * definition — it never relies on a fixed line window — and is derived
 * dynamically from this allow-list, so a newly added generic builder is
 * covered automatically. Both consumers of this module
 * (`test/security/sql-injection.test.js` and
 * `scripts/scan-sql-interpolation.js`) require it, so a regression fails closed
 * in both. This mirrors the tenant-scoping gate in `./_tenant_scan.js`; the
 * deeper "bound value comes from the session" check belongs in the scanner.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { findSqlStatements } = require("./_scanner");
const {
  mentionsTenantTable,
  hasTenantPredicate,
  BUILDER_NAMES,
  ALLOWED_GLOBAL_STATEMENTS,
} = require("./_tenant_scan");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");

const ALLOWED_SQL_INTERPOLATIONS = {
  "src/controllers/outlet.controller.js": [
    "placeholders", // placeholders — ids.map(() => "?").join(",") over the ids to check; values are bound
  ],
  "src/db/pool.js": [
    "sql", // placeholders — lockRows() appends " FOR UPDATE" to a caller-supplied literal statement.
  ],
  "src/services/journal.service.js": [
    "placeholders", // placeholders - ids.map(() => "?").join(",") over journal entry ids; values are bound
  ],
  "src/services/aggregator.service.js": [
    "sets.join(\", \")", // set-clause
    "where.join(\" AND \")", // where-clause
    "limit", // pagination
  ],
  "src/services/auto_close.service.js": [
    "closeWhereSql()", // literal — a constant status filter, no token ever reaches it.
  ],
  "src/services/commission.service.js": [
    "placeholders", // placeholders — ids.map(() => "?").join(",") over coerced integers.
  ],
  "src/services/attendance.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/audit.service.js": [
    "where.join(\" AND \")", // where-clause
    "limit", // pagination
    "offset", // pagination
  ],
  "src/services/audit_query.service.js": [
    "whereSql", // where-clause
    "buildAuditOrder(filters.sort, filters.order)", // order-by
    "perPage", // pagination
    "offset", // pagination
  ],
  "src/services/batch.service.js": [
    "where.join(\" AND \")", // where-clause
    "sets.join(\", \")", // set-clause
    "payload.location_id ? \"AND location_id = ?\" : \"\"", // literal
  ],
  "src/services/business_day.service.js": [
    "filter", // literal
  ],
  "src/services/campaign.service.js": [
    "where.join(\" AND \")", // where-clause
    "where", // literal — "campaigns.tenant_id = ?" + optional "AND campaigns.id = ?" fragments (FEA-06)
    "perPage", // pagination
    "offset", // pagination
    "placeholders", // placeholders
  ],
  "src/services/cashsession.service.js": [
    "where.join(\" AND \")", // where-clause
    "filter", // literal
  ],
  "src/services/coupon.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/courier.service.js": [
    "where.join(\" AND \")", // where-clause
    "sets.join(\", \")", // set-clause
  ],
  "src/services/cover.service.js": [
    "clause", // where-clause — static fragments with ? placeholders only
  ],
  "src/services/crm.service.js": [
    "limit", // pagination
    "sets.join(\", \")", // set-clause
  ],
  "src/services/customer.service.js": [
    "column", // order-by — whitelisted customer sort column
    "filterQuery", // literal
    "sortedBy", // order-by
  ],
  "src/services/dayclose.service.js": [
    "outletFilter", // literal
  ],
  "src/services/delivery.service.js": [
    "where.join(\" AND \")", // where-clause
    "sets.join(\", \")", // set-clause
    "perPage", // pagination
    "offset", // pagination
  ],
  "src/services/department.service.js": [
    "where.join(\" AND \")", // where-clause
    "columns.join(\", \")", // set-clause
    "setSql", // set-clause
  ],
  "src/services/discount.service.js": [
    "placeholders", // placeholders
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/employee.service.js": [
    "where.join(\" AND \")", // where-clause
    "columns.join(\", \")", // set-clause
    "placeholders", // placeholders
    "setSql", // set-clause
  ],
  "src/services/featureflag.service.js": [
    "where.length ? `WHERE ${where.join(\" AND \")}` : \"\"", // where-clause
    "where", // where-clause
    "limit", // pagination
    "offset", // pagination
  ],
  "src/services/feedback.service.js": [
    "filter", // literal
  ],
  "src/services/floor.service.js": [
    "where.join(\" AND \")", // where-clause
    "sets.join(\", \")", // set-clause
  ],
  "src/services/gift_card.service.js": [
    "where.join(\" AND \")", // where-clause
    "perPage", // pagination
    "offset", // pagination
    "limit", // pagination
  ],
  "src/services/guest_session.service.js": [
    "sets.join(\", \")", // set-clause
  ],
  "src/services/holiday.service.js": [
    "where.join(\" AND \")", // where-clause
    "columns.join(\", \")", // set-clause
    "setSql", // set-clause
  ],
  "src/services/integration.service.js": [
    "safeLimit", // pagination
  ],
  "src/services/inventory.service.js": [
    "sets.join(\", \")", // set-clause
    "placeholders", // placeholders
  ],
  "src/services/inventory/queries.js": [
    "filter", // literal
    "movementTypeFilter", // literal
    "where.join(\" AND \")", // where-clause
    "perPage", // pagination
    "offset", // pagination
  ],
  "src/services/invoice.service.js": [
    "filter", // literal
    "orderPlaceholders", // placeholders
    "itemPlaceholders", // placeholders
    "addonPlaceholders", // placeholders
    "where.join(\" AND \")", // where-clause
    "limit", // pagination
    "offset", // pagination
  ],
  "src/services/kitchen.service.js": [
    "orderPlaceholders", // placeholders
    "addonPlaceholders", // placeholders
  ],
  "src/services/kot/analytics.js": [
    "ticketClauses.join(\" AND \")", // where-clause — moved verbatim from kot.service.js
  ],
  "src/services/kot.service.js": [
    "placeholders", // placeholders
    "addonPlaceholders", // placeholders
    "pairPlaceholders", // placeholders (KOT fire idempotency)
    "batchPlaceholders", // placeholders (KOT fire idempotency)
    "clauses.join(\" AND \")", // where-clause
    "ticketClauses.join(\" AND \")", // where-clause — literal fragments + ? params (FEA-03 percentiles)
    "fields.join(\", \")", // set-clause
    "columns.join(\", \")", // set-clause
  ],
  "src/services/leave.service.js": [
    "where.join(\" AND \")", // where-clause
    "setSql", // set-clause
  ],
  "src/services/location.service.js": [
    "where.join(\" AND \")", // where-clause
    "columns.join(\", \")", // set-clause
    "placeholders", // placeholders
    "sets.join(\", \")", // set-clause
  ],
  "src/services/loyalty.service.js": [
    "sets.join(\", \")", // set-clause
    "where.join(\" AND \")", // where-clause
    "perPage", // pagination
    "offset", // pagination
    "limit", // pagination
  ],
  "src/services/marketplace.service.js": [
    // B12 (8.6) — the event log and the retry queue paginate with `take`,
    // computed as Math.floor(Math.min(200, Math.max(1, Number(filters.limit || 50)))):
    // a clamped, floored integer — never raw user input.
    "take", // pagination
  ],
  "src/services/notification.service.js": [
    "placeholders", // placeholders
    "where.join(\" AND \")", // where-clause
    "perPage", // pagination
    "offset", // pagination
  ],
  "src/services/ops.service.js": [
    "limit", // pagination
    "where.join(\" AND \")", // where-clause
    "clause", // where-clause
    "offset", // pagination
    "scope", // literal — `tenantId ? " AND tenant_id = ?" : ""`, value bound separately
  ],
  "src/services/agency.service.js": [
    "where.join(\" AND \")", // where-clause
    "clause", // where-clause
    "limit", // pagination
    "offset", // pagination
  ],
  "src/services/announcement.service.js": [
    "where.join(\" AND \")", // where-clause
    "clause", // where-clause
    "limit", // pagination
    "offset", // pagination
  ],
  "src/services/client_error.service.js": [
    "where.join(\" AND \")", // where-clause
    "clause", // where-clause
    "limit", // pagination
    "offset", // pagination
    "tenantId ? \"AND tenant_id = ?\" : \"\"", // literal
  ],
  "src/services/idle_timeout.service.js": [
    "where.join(\" AND \")", // where-clause
    "username ? \"AND username = ?\" : \"\"", // literal
  ],
  "src/services/security_anomaly.service.js": [
    "where", // where-clause
    "where.join(\" AND \")", // where-clause
    "clause", // where-clause
    "limit", // pagination
    "offset", // pagination
    "tenantId ? \"AND tenant_id = ?\" : \"\"", // literal
    "resolved ? \"NOW()\" : \"NULL\"", // literal
  ],
  "src/services/setup_wizard.service.js": [
    "status === \"completed\" ? \"NOW()\" : \"NULL\"", // literal
    "status === \"completed\" ? \"NOW()\" : \"completed_at\"", // literal
  ],
  "src/services/storage_quota.service.js": [
    "table", // the table name comes from the hard-coded BILLABLE_TABLES list
    "limit", // pagination
  ],
  "src/services/support.service.js": [
    "where.join(\" AND \")", // where-clause
    "clause", // where-clause
    "limit", // pagination
    "offset", // pagination
  ],
  "src/services/support_access.service.js": [
    "limit", // pagination
  ],
  "src/services/orders.service.js": [
    "placeholders", // placeholders
  ],
  "src/services/outlet.service.js": [
    "where.join(\" AND \")", // where-clause
    "columns.join(\", \")", // set-clause
    "placeholders", // placeholders
    "setSql", // set-clause
  ],
  "src/services/pay_profile.service.js": [
    "where.join(\" AND \")", // where-clause
    "columns.join(\", \")", // set-clause
    "setSql", // set-clause
    "placeholders", // placeholders — getEffectiveProfiles(): ids.map(() => "?").join(", ") over employee ids coerced with Number() and filtered to positive integers; values are bound via [tenantId, ...ids]
  ],
  "src/services/payment.service.js": [
    "filter", // literal
    "legacyPaymentTypeId ? \", payment_type_id = ?\" : \"\"", // literal
    "where.join(\" AND \")", // where-clause
    "limit", // pagination
    "offset", // pagination
    "sets.join(\", \")", // set-clause
  ],
  "src/services/payroll.service.js": [
    "where.join(\" AND \")", // where-clause
    // Batched draft-slip INSERT (processPayroll): the SQL structure is built
    // entirely from fixed internal literals; every row value is a bound param.
    "columns", // set-clause — const literal concatenation of the fixed payroll_slips column-name list; no request data reaches the SQL text
    "rowSql.join(\", \")", // placeholders — batch.map(() => "(?, ..., 'draft')") repeats a fixed placeholder tuple; the batch length only controls repetition, and the values are bound via params
    "updateClause", // set-clause — const literal `col = VALUES(col)` fragments, hard-coded at build time; no request data reaches the SQL text
  ],
  "src/services/permission.service.js": [
    "where.length ? `WHERE ${where.join(\" AND \")}` : \"\"", // where-clause
    "clause.sql", // placeholders — inClause() builds `?,?,?`
  ],
  "src/services/pos.service.js": [
    "placeholders", // placeholders
    "vp", // placeholders
    "tp", // placeholders
    "dp", // placeholders
    "itemPlaceholders", // placeholders — ids.map(() => "?").join(",") over coerced integers.
    "variantPlaceholders", // placeholders — variant ids.map(() => "?").join(",") over coerced integers.
  ],
  "src/services/print_job.service.js": [
    "clauses.join(\" AND \")", // where-clause
  ],
  "src/services/print_job/payload.js": [
    "placeholders", // placeholders
  ],
  "src/services/print_template.service.js": [
    "fields.join(\", \")", // set-clause
  ],
  "src/services/printer.service.js": [
    "fields.join(\", \")", // set-clause
  ],
  "src/services/purchase.service.js": [
    "where.join(\" AND \")", // where-clause
    "whereSql", // where-clause
    "perPage", // pagination
    "offset", // pagination
    "placeholders", // placeholders
    "sets.join(\", \")", // set-clause
  ],
  "src/services/qrmenu.service.js": [
    "columns.join(\", \")", // set-clause — column names come from a hard-coded allow-list
    "placeholders", // placeholders
    "updates", // set-clause — `col = VALUES(col)` over the same allow-list
  ],
  "src/services/recipe_cost.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/refund.service.js": [
    "where.join(\" AND \")", // where-clause
    "limit", // pagination
    "offset", // pagination
  ],
  "src/services/reorder.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/reports.service.js": [
    "filter", // literal — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal — hard-coded report catalogue entry
    "groupBy", // literal — hard-coded report catalogue entry
    "orderBy", // literal — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/community.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/sales.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/payments.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/items.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/customers.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/operations.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/inventory.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/gst.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/hr.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/accounting.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reports/forecast.js": [
    "filter", // literal (ARC-03 moved verbatim from reports.service.js) — getFilterCondition() returns a constant SQL fragment
    "getFilterCondition(\"created_at\", type, from, to).filter", // literal
    "groupSelect", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "groupBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderBy", // literal (ARC-03 moved verbatim from reports.service.js) — hard-coded report catalogue entry
    "orderFilter.filter", // literal
    "keywordFilter", // placeholders — `LOWER(...) LIKE ?` fragments
    "customerFilter.filter", // literal
    "stationFilter.filter", // literal
    "where", // literal
    "invoiceFilter.filter", // literal
    "paymentFilter.filter", // literal
    "revenueFilter.filter", // literal
    "soldFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "usageFilter.filter", // literal (ARC-03 moved verbatim from reports.service.js) — kitchen reconciliation: const fragment from getFilterCondition()
    "getFilterCondition(\"i.created_at\", type, from, to).filter", // literal
  ],
  "src/services/reservation.service.js": [
    "filter", // literal
  ],
  "src/services/reservation_slot.service.js": [
    "where.join(\" AND \")", // where-clause
    "placeholders", // placeholders
    "outletClause", // literal
  ],
  "src/services/reservation_v2.service.js": [
    "sets.join(\", \")", // set-clause
    "where.join(\" AND \")", // where-clause
    "perPage", // pagination
    "offset", // pagination
    "window.column", // literal — REMINDER_WINDOWS constant
  ],
  "src/services/role.service.js": [
    "updates.join(\", \")", // set-clause
  ],
  "src/services/schedule.service.js": [
    "setSql", // set-clause
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/gst.service.js": [
    "where", // where-clause — literal date filter fragments with ? placeholders, values bound via dateParams
  ],
  "src/services/shift.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/split.service.js": [
    "placeholders", // placeholders
  ],
  "src/services/staff_invite.service.js": [
    "where", // where-clause
    "perPage", // pagination
    "offset", // pagination
  ],
  "src/services/station.service.js": [
    "fields.join(\", \")", // set-clause
    "placeholders", // placeholders
  ],
  "src/services/stock_transfer.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/superadmin.service.js": [
    "limit", // pagination
    "offset", // pagination
    "filter", // literal
  ],
  "src/services/table.service.js": [
    "where.join(\" AND \")", // where-clause
    "clause.sql", // set-clause — setClause() validates identifiers
    "placeholders", // placeholders
  ],
  "src/services/tip.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/tip_distribution.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/two_factor.service.js": [
    // where-clause — `getRecord()` assigns only a fixed internal fragment:
    // `tenantClause = ""` or `" AND tenant_id = ?"`. No request data reaches the
    // SQL text; the tenantId itself is bound with a `?` via `params.push(tenantId)`
    // (the TENANT-02 tenant-scoping fix). Safe to splice as a literal fragment.
    "tenantClause",
  ],
  "src/services/unit.service.js": [
    "itemId ? \"AND (item_id = ? OR item_id IS NULL)\" : \"AND item_id IS NULL\"", // literal
    "sets.join(\", \")", // set-clause
  ],
  "src/services/valuation.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/vendor.service.js": [
    "column", // order-by — whitelisted supplier sort column
    "direction", // order-by — "ASC" | "DESC"
    "columns.join(\", \")", // set-clause
    "placeholders", // placeholders
    "where.join(\" AND \")", // where-clause
    "whereSql", // where-clause
    "sortedBy", // order-by
    "limit", // pagination
    "offset", // pagination
    "sets.join(\", \")", // set-clause
  ],
  "src/services/void.service.js": [
    "filter", // literal
  ],
  "src/services/waitlist.service.js": [
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/wastage.service.js": [
    "where.join(\" AND \")", // where-clause
    "sets.join(\", \")", // set-clause
  ],
  "src/services/aggregator_payout.service.js": [
    "take", // pagination — Math.floor(Math.min(200, Math.max(1, Number(...)))) clamped int (FEA-05)
    "where.join(\" AND \")", // where-clause
  ],
  "src/services/franchise.service.js": [
    "take", // pagination — clamped int LIMIT (FEA-08)
    "dateCond", // literal — optional "AND ord.created_at >= ? / <= ?" fragments with bound params (FEA-08)
    "placeholders", // placeholders — assertOutletsBelongToTenant(): outletIds.map(() => "?").join(",") emits only ? markers; the ids are bound as params next to tenant_id
  ],
  "src/services/margin_cockpit.service.js": [
    "placeholders", // placeholders — ids.map(() => "?") over coerced Numbers (FEA-04)
  ],
  "src/services/reports/shared.js": [
    "filter", // literal — getFilterCondition() constant fragment (ARC-03 moved verbatim)
  ],
};

/* ------------------------------------------------------------------------- *
 * Parse-based tenant-predicate proof
 * ------------------------------------------------------------------------- *
 * The shared `builderHasTenantId()` in `./_tenant_scan` proves a builder by
 * reading a fixed window (140 lines above / 40 below the statement) and a
 * 12-line "definition block". That is a text heuristic, not a proof: a builder
 * defined further away — or one whose definition spans more than 12 lines — is
 * invisible, while an unrelated `tenant_id` that happens to sit inside the
 * window (a comment, another function, a params object) can create a *false*
 * proof. Either way a generic builder entry could silently bless a query that
 * reads another tenant's rows.
 *
 * The helpers below replace the window with a structural parse. They locate
 * the function containing the SQL statement, extract the *complete* definition
 * of the builder using balanced delimiters (strings/templates and comments
 * handled), and only accept a tenant predicate that is actually in that code.
 * Delegated builders and filter factories are followed recursively. No fixed
 * line counts are involved, and anything that cannot be proven fails closed.
 */

/**
 * `tenant_id` used as a real SQL token, not merely mentioned (`tenant_id: id`
 * in a params object). Either a comparison predicate (`tenant_id = ?`) or a
 * column in an INSERT list (`["tenant_id", ...]` / `tenant_id, name`).
 */
const TENANT_PREDICATE_RE =
  /\btenant_id\b\s*(?:=|<=>|!=|<>|LIKE|IN\b|BETWEEN|IS\b|,|\)|`|'|"|$)/i;

const BUILDER_JOIN_RE =
  /^([A-Za-z_$][\w$]*)\s*\.\s*join\s*\(\s*(["'])(.*?)\2\s*\)$/;

/**
 * Is this allow-listed expression a *generic* SQL builder — a `.join()` over a
 * clause array, or a whole assembled clause spliced directly? Only these can
 * hide a missing tenant predicate; literal fragments, placeholder lists and
 * pagination values cannot. Derived dynamically from the allow-list so every
 * such entry is cross-checked — a hand-maintained list went stale after four.
 *
 * @returns {string|null} the builder base name, or null if not a generic builder
 */
function genericBuilderBase(expr) {
  const e = String(expr).trim();
  const join = e.match(BUILDER_JOIN_RE);
  if (join) return BUILDER_NAMES.has(join[1]) ? join[1] : null;
  if (/^[A-Za-z_$][\w$]*$/.test(e)) return BUILDER_NAMES.has(e) ? e : null;
  const nested = e.match(/([A-Za-z_$][\w$]*)\s*\.\s*join\s*\(/);
  if (nested && BUILDER_NAMES.has(nested[1])) return nested[1];
  return null;
}

/** Mark offsets that are comments or string/template contents (not code). */
function nonCodeMask(source) {
  const mask = new Uint8Array(source.length);
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === "/" && n === "/") {
      let end = source.indexOf("\n", i);
      if (end === -1) end = source.length;
      mask.fill(1, i, end);
      i = end;
      continue;
    }
    if (c === "/" && n === "*") {
      let end = source.indexOf("*/", i + 2);
      end = end === -1 ? source.length : end + 2;
      mask.fill(1, i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length) {
        if (source[j] === "\\") { j += 2; continue; }
        if (source[j] === c) { j += 1; break; }
        j += 1;
      }
      mask.fill(1, i, j);
      i = j;
      continue;
    }
    i += 1;
  }
  return mask;
}

/** Blank out JS comments but keep string/template contents (predicates live there). */
function stripJsComments(text) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < text.length) {
        out += text[i + 1];
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "/" && n === "/") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
      out += "\n";
      continue;
    }
    if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
    i += 1;
  }
  return out;
}

/**
 * Drop SQL comments that sit *inside* a JS string/template literal, e.g.
 * `where.push("-- tenant_id = ?")`. Real predicates (`"tenant_id = ?"`) stay
 * intact; a tenant mention that is only commented-out SQL is never proof.
 */
function stripSqlCommentsInStrings(text) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (quote) {
      if (c === "\\" && i + 1 < text.length) {
        out += text.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (c === quote) {
        quote = null;
        out += c;
        i += 1;
        continue;
      }
      if (c === "-" && n === "-") {
        // SQL line comment: drop to newline or the end of the literal.
        let j = i + 2;
        while (j < text.length && text[j] !== "\n" && text[j] !== quote) j += 1;
        i = j;
        continue;
      }
      if (c === "/" && n === "*") {
        const end = text.indexOf("*/", i + 2);
        i = end === -1 ? text.length : end + 2;
        continue;
      }
      out += c;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
    i += 1;
  }
  return out;
}

/** Remove JS comments and SQL comments embedded in literals before proving tenancy. */
function cleanForPredicate(text) {
  return stripSqlCommentsInStrings(stripJsComments(text));
}

/** Index just after the delimiter balancing the one at `open` (`{`, `(` or `[`). */
function balancedEnd(source, open) {
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const close = pairs[source[open]];
  if (!close) return open + 1;
  let depth = 0;
  let i = open;
  let quote = null;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (quote) {
      if (c === "\\") { i += 2; continue; }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "/" && n === "/") {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
      continue;
    }
    if (c === "/" && n === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; i += 1; continue; }
    if (c === source[open]) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return source.length;
}

/** Index just after the `;` terminating the statement that starts at `from`. */
function statementEnd(source, from) {
  let depth = 0;
  let i = from;
  let quote = null;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (quote) {
      if (c === "\\") { i += 2; continue; }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "/" && n === "/") {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
      continue;
    }
    if (c === "/" && n === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; i += 1; continue; }
    if (c === "(" || c === "[" || c === "{") { depth += 1; i += 1; continue; }
    if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return i; // enclosing block ends before a `;`
      depth -= 1;
      i += 1;
      continue;
    }
    if (c === ";" && depth === 0) return i + 1;
    i += 1;
  }
  return source.length;
}

/** Does the `{` at `open` start a function body (not an `if`/`for`/object)? */
function isFunctionBrace(source, open) {
  let end = open - 1;
  while (end >= 0 && /\s/.test(source[end])) end -= 1;
  const prefix = source
    .slice(Math.max(0, end - 240), end + 1)
    .replace(/[\r\n]+/g, " ");
  if (/function(?:\s+[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*$/.test(prefix)) return true;
  if (/=>\s*$/.test(prefix)) return true;
  const method = prefix.match(/([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*$/);
  if (method && !/^(?:if|for|while|switch|catch|with|function)$/.test(method[1])) {
    return true;
  }
  return false;
}

/** Matching `{` for the `}` at `close`, scanning backwards over code only. */
function matchingOpenBrace(source, mask, close) {
  let depth = 0;
  for (let i = close; i >= 0; i -= 1) {
    if (mask[i]) continue;
    if (source[i] === "}") depth += 1;
    else if (source[i] === "{") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * The outermost function body containing `offset`, or null. Scanning backwards
 * keeps this O(offset) per statement: a `}` jumps to its matching `{`, and the
 * first function brace found is the enclosing one.
 */
function enclosingFunction(source, offset, mask) {
  let i = offset;
  while (i > 0) {
    i -= 1;
    if (mask[i]) continue;
    if (source[i] === "}") {
      const open = matchingOpenBrace(source, mask, i);
      if (open < 0) return null;
      i = open;
      continue;
    }
    if (source[i] === "{" && isFunctionBrace(source, i)) {
      const end = balancedEnd(source, i);
      if (end > offset) return { start: i, end };
    }
  }
  return null;
}

/** Character offset of a 1-based line in a `\n`-split source. */
function lineOffset(lines, line) {
  let off = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i += 1) {
    off += lines[i].length + 1;
  }
  return off;
}

/** Does a function/factory named `name`, defined anywhere in `source`, carry a tenant predicate? */
function factoryHasTenantPredicate(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `(?:\\bfunction\\s+${escaped}\\s*\\(|\\b(?:const|let|var)\\s+${escaped}\\s*=)`,
    "g"
  );
  let m;
  while ((m = re.exec(source)) !== null) {
    let i = m.index + m[0].length;
    if (source.startsWith("function", m.index)) {
      // Skip the whole parameter list (default params may contain `{}`).
      const openParen = source.indexOf("(", m.index);
      i = balancedEnd(source, openParen);
    } else {
      // Arrow assignment `name = (...) => { ... }`: jump past `=>` if it is on
      // the same statement, otherwise this is a plain value assignment.
      const semi = source.indexOf(";", i);
      const arrow = source.indexOf("=>", i);
      if (arrow !== -1 && (semi === -1 || arrow < semi)) i = arrow + 2;
    }
    while (i < source.length && /\s/.test(source[i])) i += 1;
    if (source[i] !== "{") {
      re.lastIndex = Math.max(re.lastIndex, i);
      continue;
    }
    const end = balancedEnd(source, i);
    if (TENANT_PREDICATE_RE.test(cleanForPredicate(source.slice(i, end)))) return true;
    re.lastIndex = Math.max(re.lastIndex, end);
  }
  return false;
}

/**
 * Prove that `name` assembles a tenant-scoped fragment by parsing its complete
 * definition inside the enclosing function, following delegated builders and
 * filter factories. No fixed line window: anything unproven fails closed.
 */
function builderIsTenantScoped(source, offset, name, depth = 0, seen = new Set(), mask = null) {
  if (depth > 3 || seen.has(name)) return false;
  seen.add(name);
  if (!mask) mask = nonCodeMask(source);

  const fn = enclosingFunction(source, offset, mask);
  const scope = fn ? source.slice(fn.start, fn.end) : source;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=`, "g"),
    new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`, "g"),
    new RegExp(`\\b${escaped}\\s*\\.push\\s*\\(`, "g"),
    new RegExp(`\\b${escaped}\\s*\\+=`, "g"),
    // `const { where, params } = buildWhere(...)` — follow the factory below.
    new RegExp(`\\b(?:const|let|var)\\s*\\{[^}]*\\b${escaped}\\b[^}]*\\}\\s*=`, "g"),
    new RegExp(`\\b${escaped}\\s*=`, "g"),
  ];
  const delegated = new Set();
  let hasProof = false;

  patterns.forEach((re, idx) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(scope)) !== null) {
      let end;
      if (idx === 1) {
        // `function name(...) { ... }` — brace-match the whole body.
        const open = scope.indexOf("{", m.index + m[0].length - 1);
        end = open === -1 ? statementEnd(scope, m.index) : balancedEnd(scope, open);
      } else {
        end = statementEnd(scope, m.index);
      }
      // Start at the line boundary so a leading `//` is part of the snippet
      // and gets stripped (a commented-out predicate is never proof).
      const lineStart = scope.lastIndexOf("\n", m.index - 1) + 1;
      const snippet = cleanForPredicate(scope.slice(lineStart, end));
      if (TENANT_PREDICATE_RE.test(snippet)) hasProof = true;

      const factory = snippet.match(/=\s*([A-Za-z_$][\w$]*)\s*\(/);
      if (factory && !BUILDER_NAMES.has(factory[1])) delegated.add(factory[1]);
      for (const id of (snippet.match(/[A-Za-z_$][\w$]*/g) || [])) {
        if (BUILDER_NAMES.has(id) && id !== name) delegated.add(id);
      }
      re.lastIndex = Math.max(re.lastIndex, end);
    }
  });

  // `hasProof` is assigned across the callback above.
  if (hasProof) return true;

  for (const ref of delegated) {
    // A filter factory may be defined in another function of this file.
    if (!BUILDER_NAMES.has(ref) && factoryHasTenantPredicate(source, ref)) return true;
    if (builderIsTenantScoped(source, offset, ref, depth + 1, seen, mask)) return true;
  }
  return false;
}

/** A statement is provably tenant-scoped by its SQL text or by a builder it uses. */
function statementIsTenantScoped(stmt, source, offset, mask) {
  if (hasTenantPredicate(stmt.sql)) return true;
  for (const ex of stmt.expressions) {
    for (const id of (ex.expr.match(/[A-Za-z_$][\w$]*/g) || [])) {
      if (
        BUILDER_NAMES.has(id) &&
        builderIsTenantScoped(source, offset, id, 0, new Set(), mask)
      ) {
        return true;
      }
    }
  }
  return false;
}

let genericEntryCount = 0;

/**
 * Statements whose generic builder is deliberately global (platform-wide
 * reporting). Mirrors `ALLOWED_GLOBAL_STATEMENTS` in `./_tenant_scan`: these
 * factories are imported from another module, so no tenant predicate can be
 * proven locally. Keep this list minimal and always record the reason.
 */
const GENERIC_BUILDER_GLOBAL_EXCEPTIONS = {
  "src/services/superadmin.service.js:793":
    "getSuperAdminOrdersProcessedDB — platform-wide orders count for the superadmin dashboard (isSuperAdmin route); getFilterCondition() is imported from ./superadmin/pure and intentionally has no tenant predicate.",
};

/**
 * Fail closed: cross-check EVERY generic builder allow-list entry against the
 * source. A tenant-owned statement using one must carry a provable tenant
 * predicate (in its SQL text or in the builder's complete definition).
 * Runs at require-time so both the gate test and the CLI scanner refuse to
 * start while such an entry would be a false pass. Statements the tenant-
 * scoping gate already documents as deliberately global are inherited, not
 * re-adjudicated here.
 */
function assertTenantScopedAllowlist() {
  const offenders = [];
  const byFile = new Map();

  for (const [file, exprs] of Object.entries(ALLOWED_SQL_INTERPOLATIONS)) {
    if (!Array.isArray(exprs)) continue;
    const generic = exprs.filter((expr) => genericBuilderBase(expr) !== null);
    if (!generic.length) continue;
    genericEntryCount += generic.length;
    if (!byFile.has(file)) byFile.set(file, new Set());
    for (const expr of generic) byFile.get(file).add(expr);
  }

  for (const [file, genericSet] of byFile) {
    const absolute = path.join(BACKEND_ROOT, file);
    if (!fs.existsSync(absolute)) continue;

    const source = fs.readFileSync(absolute, "utf8");
    const lines = source.split("\n");
    const mask = nonCodeMask(source);

    for (const stmt of findSqlStatements(absolute)) {
      const used = stmt.expressions.find((e) => genericSet.has(e.expr));
      if (!used) continue;
      if (!mentionsTenantTable(stmt.sql)) continue;
      if (statementIsTenantScoped(stmt, source, lineOffset(lines, stmt.line), mask)) continue;
      const key = `${file}:${stmt.line}`;
      if (ALLOWED_GLOBAL_STATEMENTS[key] || GENERIC_BUILDER_GLOBAL_EXCEPTIONS[key]) continue;

      offenders.push(
        `${file}:${stmt.line} — generic builder ${JSON.stringify(used.expr)} on a ` +
          `tenant table without a provable tenant predicate (${stmt.sql.slice(0, 90)})`
      );
    }
  }

  if (offenders.length) {
    throw new Error(
      "SQL-interpolation allow-list: a generic builder is blessed on a " +
        "tenant-owned statement without a provable tenant predicate (TENANT-05):\n" +
        offenders.join("\n") +
        "\nAdd a tenant_id predicate (bound with ?) to the builder or statement " +
        "before allow-listing it."
    );
  }
}

assertTenantScopedAllowlist();

module.exports = ALLOWED_SQL_INTERPOLATIONS;

// Verification hooks. Non-enumerable so the interpolation scanner never sees
// them as a file entry.
Object.defineProperty(module.exports, "__proof", {
  value: {
    genericBuilderBase,
    builderIsTenantScoped,
    stats: () => ({ genericEntryCount }),
  },
  enumerable: false,
});

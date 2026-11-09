/**
 * Reviewed allow-list for raw SQL interpolations.
 *
 * Every entry is a value spliced into SQL that is not provably a placeholder
 * list or a compile-time constant. It is shared by
 * `test/security/sql-injection.test.js` (the gate) and
 * `scripts/scan-sql-interpolation.js --check` so the two can never disagree.
 *
 * When a new entry is added: bind the value with `?`, or justify here.
 */

"use strict";

module.exports = {
  "src/db/pool.js": [
    "sql", // placeholders — lockRows() appends " FOR UPDATE" to a caller-supplied literal statement.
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
    "filter", // literal
    "movementTypeFilter", // literal
    "where.join(\" AND \")", // where-clause
    "perPage", // pagination
    "offset", // pagination
    "placeholders", // placeholders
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
  ],
  "src/services/margin_cockpit.service.js": [
    "placeholders", // placeholders — ids.map(() => "?") over coerced Numbers (FEA-04)
  ],
  "src/services/reports/shared.js": [
    "filter", // literal — getFilterCondition() constant fragment (ARC-03 moved verbatim)
  ],
};

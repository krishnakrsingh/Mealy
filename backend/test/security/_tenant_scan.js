/**
 * Shared tenant-scoping analysis.
 *
 * Used by both `test/security/tenant-scoping.test.js` (the gate) and
 * `scripts/scan-tenant-scoping.js` (the developer-facing report). Keeping one
 * implementation means the script can never disagree with the test again.
 *
 * The set of tenant-owned tables is derived from `migrations/*.sql` (a table
 * with a `tenant_id` column), so a new tenant table is covered automatically.
 *
 * A statement is only accepted when it can be *proven* tenant-scoped:
 *   (a) the SQL text contains a `tenant_id` predicate, or
 *   (b) it interpolates a WHERE/column builder whose own definition contains a
 *       `tenant_id` predicate, or
 *   (c) it is listed in ALLOWED_GLOBAL_STATEMENTS with a written reason.
 */

"use strict";

const fs = require("fs");

const { SRC_DIR, walkFiles, rel, findSqlStatements } = require("./_scanner");
const { loadTenantTables } = require("./_schema");

const TENANT_TABLES = loadTenantTables();

/**
 * Statements that are deliberately not tenant scoped.
 *
 * Keyed by `file:line` so a moved statement has to be re-reviewed. Every entry
 * must explain why the absence of a tenant predicate is safe.
 */
const ALLOWED_GLOBAL_STATEMENTS = {
  "src/services/auth.service.js:160":
    "checkEmailExistsDB — self-service sign-up deliberately keeps usernames globally unique so a reset link cannot be ambiguous. Login itself resolves the tenant from (tenant_id, username).",
  "src/services/guest_session.service.js:286":
    "System sweep: expires every expired guest session on the platform. It only narrows state and never reads tenant data.",
  "src/services/held_order.service.js:396":
    "Scheduler sweep: expires stale holds for every tenant when called without a tenantId. It only narrows state.",
  "src/services/kiosk.service.js:271":
    "Scheduler sweep: expires idle kiosk sessions for every tenant. It only narrows state.",
  "src/services/orders.service.js:322":
    "checkInvoiceIdDB — dead code (no route calls it). The encrypted invoice id is the capability token.",
  "src/services/staff_invite.service.js:389":
    "Role slug lookup by role id. The id comes from the tenant-scoped invite; roles themselves are tenant owned.",
  "src/services/superadmin.service.js:80":
    "Superadmin console: platform-wide order counter (route requires isSuperAdmin).",
  "src/services/superadmin.service.js:667":
    "Superadmin console: platform-wide customer counter (route requires isSuperAdmin).",
  "src/services/closing_cycle.service.js:594":
    "Scheduler: reads the close configuration of every tenant so the end-of-day job knows which tenants to process.",
  "src/services/cover.service.js:321":
    "End-of-day cover lapse: with no tenantId it selects past-day covers for every tenant. Read-only and state-narrowing.",
  "src/services/cover.service.js:335":
    "End-of-day cover lapse: the row was selected by the same sweep; the update only lapses active past-day covers.",
  "src/services/marketplace.service.js:304":
    "Marketplace outbox worker: drains pending events for every tenant in small batches.",
  "src/services/marketplace.service.js:314":
    "Outbox worker: the queue row id is globally unique and was just selected by the pending-queue sweep; tenant_id only becomes known from the row.",
  "src/services/menu_channel.service.js:568":
    "Public kiosk screen: the kiosk code is the capability token and must resolve the tenant, so the lookup is intentionally tenant-agnostic.",
  "src/services/import_engine.service.js:690":
    "Scheduler sweep: picks pending import jobs across tenants (cron-only, GET_LOCK-guarded). It only schedules; job processing re-scopes by job tenant_id.",
  "src/services/import_engine.service.js:715":
    "Scheduler sweep companion: detail row for the job just picked by the pending-queue sweep; tenant_id is taken from the job row itself.",
  "src/services/import_engine.service.js:725":
    "Scheduler sweep companion: marks the picked job running; id is globally unique from the sweep selection.",
  "src/services/import_engine.service.js:761":
    "Scheduler sweep companion: marks the picked job succeeded; id is globally unique from the sweep selection.",
  "src/services/import_engine.service.js:779":
    "Scheduler sweep companion: marks the picked job failed; id is globally unique from the sweep selection.",
  "src/services/support_access.service.js:279":
    "Scheduler: expires support grants past their expiry for every tenant. It only narrows state.",
  "src/services/agency.service.js:121":
    "Platform agency console (route requires isSuperAdmin). `agents` is platform-level; the subquery counts that agent's tenant assignments.",
  "src/services/auth.service.js:437":
    "forgotPasswordDB legacy fallback — only reached when the caller could not resolve a tenant (single-tenant username) or before migration 2026_11_07_001 adds the tenant_id column. The reset resolves the tenant through the users JOIN.",
  "src/services/auth.service.js:462":
    "deleteForgotPasswordTokenDB — the reset token hash is the capability token and is globally unique; the tenant was already resolved from the token row before deletion.",
  "src/services/idle_timeout.service.js:231":
    "The refresh-token hash is the capability token; the row was already resolved from that token. Idle bookkeeping only touches that session.",
  "src/services/security_anomaly.service.js:275":
    "Platform security-alert console (route requires isSuperAdmin); alerts are platform-wide.",
  "src/services/two_factor.service.js:359":
    "principal_id is the globally unique surrogate user id (users.user_id), so it cannot address another tenant's principal.",
  "src/services/two_factor.service.js:383":
    "principal_id is the globally unique surrogate user id (users.user_id), so it cannot address another tenant's principal.",
  "src/services/two_factor.service.js:495":
    "principal_id is the globally unique surrogate user id (users.user_id), so it cannot address another tenant's principal.",
  "src/services/two_factor.service.js:506":
    "principal_id is the globally unique surrogate user id (users.user_id), so it cannot address another tenant's principal.",
  "src/services/client_error.service.js:80":
    "The fingerprint is hashed from (tenant_id, message, stack), so it is tenant-unique by construction; the scanner cannot see that through the hash.",
  "src/services/setup_wizard.service.js:518":
    "Onboarding import: usernames are deliberately globally unique (same rule as self-service sign-up), so the duplicate check must span tenants.",
  "src/services/setup_wizard.service.js:533":
    "Onboarding import: the staff member was just created in this tenant (tenantId in scope) and usernames are deliberately globally unique; the hashed reset token is the capability token and the reset resolves the tenant through the users JOIN.",
};

/** Variables that can hold an assembled WHERE / SET clause. */
const BUILDER_NAMES = new Set([
  "where", "whereSql", "filter", "filters", "clause", "clauses", "ticketClauses", "scope",
  "outletFilter", "movementTypeFilter", "orderFilter", "customerFilter",
  "invoiceFilter", "paymentFilter", "stationFilter", "revenueFilter",
  "keywordFilter", "filterQuery", "columns", "sets", "setSql", "fields",
  "updates",
]);

/** The statement block that defines `name` (assignment, function or push). */
function definitionBlock(lines, index) {
  const out = [];
  for (let i = index; i < Math.min(lines.length, index + 12); i += 1) {
    out.push(lines[i]);
    if (lines[i].trim().endsWith(";")) break;
  }
  return out.join("\n");
}

/**
 * Does the definition of `name` (near `aroundLine`) contain a tenant_id
 * predicate? Follows delegated builders and filter factories.
 */
function builderHasTenantId(lines, name, aroundLine, depth = 0) {
  if (depth > 3) return false;

  const from = Math.max(0, aroundLine - 140);
  const to = Math.min(lines.length, aroundLine + 40);

  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const assignRe = new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\b\\s*=`);
  const functionRe = new RegExp(`\\bfunction\\s+${escaped}\\s*\\(`);
  const destructuredRe = new RegExp(`\\b${escaped}\\b\\s*[:,}]`);
  const pushRe = new RegExp(`\\b${escaped}\\s*\\.push\\s*\\(`);

  const delegated = new Set();

  for (let i = from; i < to; i += 1) {
    const line = lines[i];
    const isDefinition =
      assignRe.test(line) || functionRe.test(line) || pushRe.test(line);
    const isDestructured = destructuredRe.test(line);
    if (!isDefinition && !isDestructured) continue;

    const block = definitionBlock(lines, i);
    if (/tenant_id/i.test(block)) return true;

    const factory = block.match(/=\s*([A-Za-z_$][\w$]*)\s*\(/);
    if (factory && !BUILDER_NAMES.has(factory[1])) delegated.add(factory[1]);

    const ids = block.match(/[A-Za-z_$][\w$]*/g) || [];
    for (const id of ids) {
      if (BUILDER_NAMES.has(id) && id !== name) delegated.add(id);
    }
  }

  for (const ref of delegated) {
    if (builderHasTenantId(lines, ref, aroundLine, depth + 1)) return true;
  }
  return false;
}

/** Does the statement mention a tenant-owned table? */
function mentionsTenantTable(sql) {
  return TENANT_TABLES.some((table) =>
    new RegExp(`\\b(?:FROM|JOIN|UPDATE|INTO)\\s+\`?${table}\`?\\b`, "i").test(sql)
  );
}

/**
 * Scan every source file and return the statements that touch a tenant-owned
 * table without a provable tenant predicate.
 *
 * @returns {Array<{key:string, line:number, sql:string, reason:string}>}
 */
function scanTenantScoping() {
  const violations = [];

  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    const source = fs.readFileSync(file, "utf8");
    const lines = source.split(/\r?\n/);

    for (const stmt of findSqlStatements(file)) {
      if (!mentionsTenantTable(stmt.sql)) continue;
      if (/tenant_id/i.test(stmt.sql)) continue;

      const statementKey = `${key}:${stmt.line}`;
      if (ALLOWED_GLOBAL_STATEMENTS[statementKey]) continue;

      let scoped = false;
      for (const ex of stmt.expressions) {
        const ids = ex.expr.match(/[A-Za-z_$][\w$]*/g) || [];
        for (const id of ids) {
          if (!BUILDER_NAMES.has(id)) continue;
          if (builderHasTenantId(lines, id, stmt.line)) scoped = true;
        }
      }
      if (scoped) continue;

      violations.push({
        key: statementKey,
        line: stmt.line,
        sql: stmt.sql,
        reason: "no tenant_id predicate",
      });
    }
  }

  return violations;
}

/** Every `file:line` that starts a SQL statement, for the stale-allowlist check. */
function knownStatementKeys() {
  const keys = new Set();
  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    for (const stmt of findSqlStatements(file)) keys.add(`${key}:${stmt.line}`);
  }
  return keys;
}

module.exports = {
  TENANT_TABLES,
  ALLOWED_GLOBAL_STATEMENTS,
  BUILDER_NAMES,
  scanTenantScoping,
  knownStatementKeys,
  mentionsTenantTable,
  builderHasTenantId,
};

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
 *   (a) the SQL text contains a `tenant_id` FILTER (a WHERE/ON/HAVING predicate,
 *       or an INSERT column list) — mere presence of the token in a SELECT
 *       list, SET clause, comment or alias is NOT proof, or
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
  /* ------------------------------------------------------------------ */
  /* Tenant-agnostic lookups whose key IS a capability / public code.    */
  /* ------------------------------------------------------------------ */
  "src/services/auth.service.js:167":
    "checkEmailExistsDB — self-service sign-up deliberately keeps usernames globally unique so a reset link cannot be ambiguous. Login itself resolves the tenant from (tenant_id, username).",
  "src/services/auth.service.js:425":
    "verifyRefreshTokenDB — the SHA-256 refresh-token hash is a globally unique capability; the row it resolves carries the tenant_id, which is returned to the caller.",
  "src/services/auth.service.js:824":
    "getTenantIdFromCustomerEmail resolves a tenant from a globally unique username; a tenant-agnostic lookup is required to discover the tenant in the first place, and the returned tenant_id scopes the rest of the flow.",
  "src/services/auth.service.js:904":
    "findRefreshTombstoneDB — the token hash is the globally unique capability and the row yields the tenant for reuse detection. No tenant data is read until the tenant is known.",
  "src/controllers/auth/password.js:204":
    "Single-use reset guard: the reset token hash is the capability resolved by checkForgotPasswordTokenDB, and this conditional DELETE consumes that exact token. It cannot address another tenant's token.",
  "src/controllers/delivery.controller.js:77":
    "Guest tenant resolution: the outlet code is a public capability that must resolve the tenant before a tenant-scoped request can be made. The SELECT returns only tenant_id for that code.",
  "src/controllers/loyalty.controller.js:29":
    "Guest tenant resolution: the outlet code is a public capability that must resolve the tenant before a tenant-scoped request can be made. The SELECT returns only tenant_id for that code.",
  "src/controllers/reservation_v2.controller.js:32":
    "Guest tenant resolution: the outlet code is a public capability that must resolve the tenant before a tenant-scoped request can be made. The SELECT returns only tenant_id for that code.",
  "src/controllers/waitlist.controller.js:28":
    "Guest tenant resolution: the outlet code is a public capability that must resolve the tenant before a tenant-scoped request can be made. The SELECT returns only tenant_id for that code.",
  "src/services/aggregator.service.js:288":
    "resolveOutlet — a public outlet code is the capability that identifies the tenant for an aggregator webhook; the lookup intentionally returns the tenant_id and nothing else.",
  "src/services/guest_order.service.js:340":
    "Guest-order access: session_token in the WHERE clause is the capability and the row is keyed by a global surrogate id plus that token; verifyGuestOrderAccess compares the token again before returning tenant_id.",
  "src/services/idle_timeout.service.js:216":
    "getSession — the refresh-token hash is the capability token; the row is resolved by that token and yields the tenant_id used only for idle bookkeeping on that session.",
  "src/services/print_job.service.js:976":
    "resolveAgentByToken — the token hash is globally unique and is the print agent's credential; the lookup must be tenant-agnostic to log the agent in and returns its tenant_id.",
  "src/services/qrmenu.service.js:250":
    "Public QR menu: the table qr_token is the capability that identifies the tenant and table; the lookup is intentionally tenant-agnostic and returns tenant_id.",
  "src/services/qrmenu.service.js:277":
    "Public QR menu: the store's unique_qr_code is the capability that identifies the tenant; the lookup returns only tenant_id.",
  "src/services/settings.service.js:87":
    "getTenantIdFromQRCode — the store's unique QR code is a public capability used to resolve the tenant; the lookup returns only tenant_id.",
  "src/services/menu_channel.service.js:568":
    "Public kiosk screen: the kiosk code is the capability token and must resolve the tenant, so the lookup is intentionally tenant-agnostic.",
  "src/services/staff_invite.service.js:188":
    "getInviteByToken — the invitation token IS the credential, so the lookup is deliberately tenant-agnostic; the row's tenant_id scopes the account the invitee creates.",
  "src/services/staff_invite.service.js:334":
    "acceptInvite locks the invitation row by its globally unique token FOR UPDATE; the tenant comes from that row and all following writes are bound to invite.tenant_id.",
  "src/services/orders.service.js:322":
    "checkInvoiceIdDB — dead code (no route calls it). The encrypted invoice id is the capability token.",
  "src/services/client_error.service.js:80":
    "The fingerprint is hashed from (tenant_id, message, stack), so it is tenant-unique by construction; the scanner cannot see that through the hash.",
  "src/services/client_error.service.js:282":
    "Bug-report detail is retrieved by the globally unique report id; reports are triaged from the platform-wide console and the id is not a tenant-scoped identifier.",
  "src/services/client_error.service.js:330":
    "setBugReportStatus resolves the report by its globally unique id, then the UPDATE is scoped with tenant_id <=> report.tenant_id read from that row.",

  /* ------------------------------------------------------------------ */
  /* Platform-wide / superadmin reporting (routes require isSuperAdmin). */
  /* ------------------------------------------------------------------ */
  "src/services/superadmin.service.js:80":
    "Superadmin console: platform-wide order counter (route requires isSuperAdmin).",
  "src/services/superadmin.service.js:156":
    "Superadmin subscriptions console (route requires isSuperAdmin): the latest subscription history per tenant is platform-wide reporting data.",
  "src/services/superadmin.service.js:668":
    "Superadmin console: platform-wide customer counter (route requires isSuperAdmin).",
  "src/services/agency.service.js:121":
    "Platform agency console (route requires isSuperAdmin). `agents` is platform-level; the subquery counts that agent's tenant assignments.",
  "src/services/security_anomaly.service.js:294":
    "Platform security-alert console (route requires isSuperAdmin); alerts are platform-wide and addressed by their global id.",
  "src/services/announcement.service.js:200":
    "Superadmin announcement detail (route requires isSuperAdmin): the explicit target list of a platform-wide announcement spans tenants by design.",
  "src/db/migrations/sync_canonical_rbac.js:44":
    "Migration-time RBAC reconciliation across every tenant is deliberately platform-wide; each admin username is re-scoped to its own tenant by the following tenant_id = ? lookups and inserts.",

  /* ------------------------------------------------------------------ */
  /* Scheduler sweeps: select work across tenants, then re-scope writes. */
  /* ------------------------------------------------------------------ */
  "src/services/guest_session.service.js:286":
    "System sweep: expires every expired guest session on the platform. It only narrows state and never reads tenant data.",
  "src/services/held_order.service.js:396":
    "Scheduler sweep: expires stale holds for every tenant when called without a tenantId. It only narrows state.",
  "src/services/kiosk.service.js:271":
    "Scheduler sweep: expires idle kiosk sessions for every tenant. It only narrows state.",
  "src/services/closing_cycle.service.js:454":
    "Scheduler: reads only the tenant ids configured for idle clock-out so the job knows which tenants to process; no tenant data is read here.",
  "src/services/closing_cycle.service.js:594":
    "Scheduler: reads the close configuration of every tenant so the end-of-day job knows which tenants to process.",
  "src/services/cover.service.js:321":
    "End-of-day cover lapse: with no tenantId it selects past-day covers for every tenant. Read-only and state-narrowing.",
  "src/services/cover.service.js:335":
    "End-of-day cover lapse: the row was selected by the same sweep; the update only lapses active past-day covers.",
  "src/services/marketplace.service.js:339":
    "Marketplace outbox worker: drains pending events for every tenant in small batches (LIMIT 25). It reads only queue state; the tenant_id becomes known from each selected row.",
  "src/services/marketplace.service.js:357":
    "Outbox worker atomic claim (P033-08): the queue row id is globally unique and was just selected by the pending-queue sweep; the conditional UPDATE skips rows another worker already claimed. tenant_id only becomes known from the row, and claimSeconds is a clamped number bound with ?.",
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
  "src/services/reservation_v2.service.js:744":
    "Scheduler: collects the distinct tenant ids with upcoming reservations so the reminder job knows which tenants to process; it reads only tenant_id.",
  /* The hold-expiry sweep is NOT allow-listed: it now iterates active tenants and
     scopes its SELECT with `tenant_id = ?`, so the scanner proves it on its own. */
  "src/services/social_publish.service.js:625":
    "Scheduler: selects due scheduled posts across tenants in small batches; every post is re-scoped with id = ? AND tenant_id = ? before it is published.",
  "src/services/trial_enforcement.service.js:279":
    "Scheduler: finds tenants whose scheduled deletion is due; the SELECT reads only id/tenant_id (and the P066-01 is_active = 0 guard) and the loop re-scopes every write by the row's id/tenant_id.",
  "src/services/trial_enforcement.service.js:298":
    "Scheduler sweep companion (P053-04): marks the just-selected lock row 'deleted' with a tombstone instead of hard-deleting it. The id is globally unique and came from the due-lock sweep above; this only narrows state and reads no tenant data. The following archive write uses that row's tenant_id.",
  "src/services/support_access.service.js:296":
    "Scheduler: expires support grants past their expiry for every tenant. It only narrows state.",

  /* ------------------------------------------------------------------ */
  /* Row resolved by a globally unique id, then tenant-checked or written */
  /* with the tenant taken from the already-resolved row.                 */
  /* ------------------------------------------------------------------ */
  "src/services/support.service.js:160":
    "Conversation row re-read by the auto-increment id just returned from the INSERT in the same transaction; the tenant was stamped by that INSERT.",
  "src/services/support.service.js:204":
    "Conversation is resolved by its global id, then ownership is verified in application code (CONVERSATION_WRONG_TENANT) before any message is posted.",
  "src/services/support.service.js:250":
    "Message row re-read by the auto-increment id just returned from the INSERT in the same transaction; the tenant came from the already-verified conversation.",
  "src/services/support.service.js:277":
    "Conversation resolved by global id, then checked against the caller's tenant (CONVERSATION_WRONG_TENANT) before its status is changed.",
  "src/services/support.service.js:320":
    "Conversation resolved by global id, then checked against the caller's tenant (CONVERSATION_WRONG_TENANT) before messages are marked as read.",
  "src/services/support_access.service.js:98":
    "Grant row re-read by the auto-increment id just returned from the INSERT in the same transaction; the tenant was stamped by that INSERT.",
  "src/services/prep_stage.service.js:154":
    "Stage row re-read by its auto-increment id immediately after INSERT ... (tenant_id, ...) in the same transaction; the id was just generated for this tenant.",
  "src/services/prep_stage.service.js:193":
    "Stage row re-read after an UPDATE ... WHERE id = ? AND tenant_id = ? on the same id; the preceding statements in this transaction already proved the tenant.",
  "src/services/idle_timeout.service.js:231":
    "The refresh-token hash is the capability token; the row was already resolved from that token. Idle bookkeeping only touches that session.",

  /* ------------------------------------------------------------------ */
  /* Auth fallback / two-factor: principal- or token-keyed state.         */
  /* ------------------------------------------------------------------ */
  "src/services/auth.service.js:495":
    "forgotPasswordDB legacy fallback — only reached when the caller could not resolve a tenant (single-tenant username) or before migration 2026_11_07_001 adds the tenant_id column. The reset re-resolves the tenant through the users JOIN.",
  "src/services/auth.service.js:520":
    "deleteForgotPasswordTokenDB — the reset token hash is the capability token and is globally unique; the tenant was already resolved from that token row before deletion.",
  "src/services/two_factor.service.js:274":
    "getRecord is keyed by principal_type + principal_id and appends 'AND tenant_id = ?' via tenantClause whenever the caller knows the tenant. Legacy account principals and tests intentionally omit it; enroll(), disable() and verifySecondFactor() resolve the tenant first and fail closed via sameTenant().",
  "src/services/two_factor.service.js:413":
    "2FA confirmation updates the single row addressed by the table's (principal_type, principal_id) unique key; getRecord() above already resolved that same principal (and tenant when known) and checked status = 'pending'.",
  /* disable() is NOT allow-listed: its UPDATE now carries `AND tenant_id <=> ?`
     and the recovery-code DELETE is guarded by an EXISTS subquery with the
     same tenant predicate, so the scanner proves both scoped on its own. */
  "src/services/two_factor.service.js:580":
    "2FA verification bookkeeping: last_used_at is set on the very row getRecord() just resolved (with tenant scoping when the tenant is known) for the accepted TOTP code, addressed by the principal unique key.",
  "src/services/two_factor.service.js:591":
    "2FA verification bookkeeping: last_used_at is set on the same principal row whose recovery code was just consumed and checked, addressed by the principal unique key.",

  /* ------------------------------------------------------------------ */
  /* Onboarding imports.                                                  */
  /* ------------------------------------------------------------------ */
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

/** Remove SQL line/block comments so a `tenant_id` in a comment is not proof. */
function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ");
}

/** The SQL statement kind, used to decide where a tenant filter may live. */
function statementKind(sql) {
  const s = sql.trim().toUpperCase();
  if (/^(INSERT|REPLACE)\s+INTO\b/.test(s)) return "INSERT";
  if (/^UPDATE\b/.test(s)) return "UPDATE";
  if (/^DELETE\b/.test(s)) return "DELETE";
  return "SELECT";
}

/**
 * Is `tenant_id` used as an actual filter rather than merely mentioned?
 *
 * This replaces the old `/tenant_id/i.test(sql)` shortcut, which let any
 * SELECT-list column, INSERT/SET assignment, comment or JOIN alias named
 * `tenant_id` turn an otherwise cross-tenant statement into a "verified" one.
 * A filter must live in a WHERE / ON / HAVING clause. INSERTs are the one legal
 * exception: a `tenant_id` in the column list stamps the row with its tenant
 * and is the scoping mechanism itself.
 */
function hasTenantPredicate(sql) {
  const clean = stripSqlComments(sql);
  const kind = statementKind(clean);

  if (kind === "INSERT") {
    const columns = clean.match(/^\s*(?:INSERT|REPLACE)\s+INTO\s+[`\w.]+\s*\(([^)]*)\)/i);
    return !!columns && /\btenant_id\b/i.test(columns[1]);
  }

  const clauseRe = /\b(WHERE|ON|HAVING)\b/gi;
  let match;
  while ((match = clauseRe.exec(clean)) !== null) {
    const rest = clean.slice(match.index + match[0].length);
    const end = rest.search(
      /\b(GROUP\s+BY|ORDER\s+BY|LIMIT|UNION|RETURNING|SET|VALUES|WHERE|ON|HAVING)\b/i
    );
    const clause = end === -1 ? rest : rest.slice(0, end);
    if (/\btenant_id\b/i.test(clause)) return true;
  }
  return false;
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
      if (hasTenantPredicate(stmt.sql)) continue;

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
  hasTenantPredicate,
  builderHasTenantId,
};

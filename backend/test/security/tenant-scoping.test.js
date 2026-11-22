/**
 * Tenant-isolation regression test.
 *
 * The application layer is the only isolation boundary — there is no
 * database-level row-level security. Every statement that touches a
 * tenant-owned table must therefore be provably scoped to one tenant.
 *
 * The analysis lives in `./_tenant_scan.js` so that
 * `scripts/scan-tenant-scoping.js` enforces exactly the same rule set. The set
 * of tenant-owned tables is derived from `migrations/*.sql` (any table with a
 * `tenant_id` column), so a new tenant table is covered the moment its
 * migration lands.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { SRC_DIR, walkFiles, rel, findSqlStatements } = require("./_scanner");
const { loadTenantTables } = require("./_schema");
const {
  TENANT_TABLES,
  ALLOWED_GLOBAL_STATEMENTS,
  scanTenantScoping,
  knownStatementKeys,
} = require("./_tenant_scan");

test("every tenant-owned query is scoped to a tenant", () => {
  const violations = scanTenantScoping().map((v) => `${v.key} — ${v.sql.slice(0, 160)}`);

  assert.deepEqual(
    violations,
    [],
    `Tenant-owned query without a provable tenant_id filter:\n${violations.join("\n")}\n\n` +
      "Add `tenant_id = ?` to the statement (and bind it), or record the statement " +
      "in ALLOWED_GLOBAL_STATEMENTS (test/security/_tenant_scan.js) with a justification."
  );
});

test("no UPDATE or DELETE on a tenant table is missing the tenant filter", () => {
  const violations = scanTenantScoping()
    .filter((v) => /\b(UPDATE|DELETE\s+FROM)\b/i.test(v.sql))
    .map((v) => `${v.key} — ${v.sql.slice(0, 160)}`);

  assert.deepEqual(
    violations,
    [],
    `Tenant-owned write without a provable tenant_id filter:\n${violations.join("\n")}`
  );
});

test("the allow-list has no stale entries", () => {
  const known = knownStatementKeys();
  const stale = Object.keys(ALLOWED_GLOBAL_STATEMENTS).filter((key) => !known.has(key));

  assert.deepEqual(
    stale,
    [],
    `Stale entries in ALLOWED_GLOBAL_STATEMENTS (the statement moved or was removed):\n${stale.join("\n")}`
  );
});

/**
 * Expected SHA-256 fingerprints (first 16 hex chars) of the SQL that was
 * reviewed for each entry in ALLOWED_GLOBAL_STATEMENTS, keyed by the same
 * `file:line`. The fingerprint is taken over the normalised SQL text produced
 * by the shared scanner (whitespace collapsed), so cosmetic reformatting does
 * not change it, but any edit to the query does.
 *
 * The stale-entry test above only proves a statement still *exists* at a given
 * `file:line`; it cannot notice an allow-listed query being edited in place to
 * broaden its scope while keeping the same key and the same prose
 * justification. This map closes that gap. Any legitimate change to an
 * allow-listed statement must be re-reviewed and its fingerprint updated here.
 */
const EXPECTED_SQL_FINGERPRINTS = {
  "src/services/guest_session.service.js:286": "637edd824914987e",
  "src/services/held_order.service.js:396": "1ef2dd0612f4bfd9",
  "src/services/kiosk.service.js:271": "d16d3fd8450db622",
  "src/services/orders.service.js:322": "efa0d73082ea2fc1",
  "src/services/superadmin.service.js:80": "c18c29dd08a1ca85",
  "src/services/superadmin.service.js:668": "440db964869dadb8",
  "src/services/closing_cycle.service.js:594": "eaf5728da6febc7a",
  "src/services/cover.service.js:321": "d133f9701a5f137f",
  "src/services/cover.service.js:335": "26965f8303e089e6",
  // P033-08: the outbox sweep gained an explicit LIMIT 25 and the claim UPDATE
  // became a conditional atomic claim with a bound INTERVAL ? SECOND.
  "src/services/marketplace.service.js:339": "71b4ea37ad781071",
  "src/services/marketplace.service.js:357": "8a763d2e0d1e7bdc",
  "src/services/menu_channel.service.js:568": "98a2b6ce91983286",
  "src/services/import_engine.service.js:690": "c546f944969a8da1",
  "src/services/import_engine.service.js:715": "c9478c916b3b1616",
  "src/services/import_engine.service.js:725": "402b13464949173e",
  "src/services/import_engine.service.js:761": "8749aec87ba31906",
  "src/services/import_engine.service.js:779": "b07a12ed9cf6e774",
  "src/services/agency.service.js:121": "6239391e18fd8483",
  "src/services/idle_timeout.service.js:231": "ef615d36d1daaf78",
  "src/services/security_anomaly.service.js:294": "57b5df8f7bb4f9b3",
  "src/services/client_error.service.js:80": "1b151dd27034f4ad",
  "src/services/setup_wizard.service.js:518": "726d068214cd61f4",
  "src/services/setup_wizard.service.js:533": "e3b99d99926fec11",

  /* Statements re-reviewed after the parallel security fixes. */
  "src/services/auth.service.js:167": "d726a4839e0a5509",
  "src/services/auth.service.js:425": "f46d4a9048ce843f",
  "src/services/auth.service.js:495": "acf0a8d8f80a72d7",
  "src/services/auth.service.js:520": "c5f4f2c78e81c517",
  "src/services/auth.service.js:824": "c938d8963633c628",
  "src/services/auth.service.js:904": "ea27ca99877186a0",
  "src/controllers/auth/password.js:204": "1ea20f9bb9d7ea4a",
  "src/controllers/delivery.controller.js:77": "a6cf2518df33039b",
  "src/controllers/loyalty.controller.js:29": "a6cf2518df33039b",
  "src/controllers/reservation_v2.controller.js:32": "a6cf2518df33039b",
  "src/controllers/waitlist.controller.js:28": "a6cf2518df33039b",
  "src/db/migrations/sync_canonical_rbac.js:44": "6bb31a4a822c02b2",
  "src/services/aggregator.service.js:288": "d85cb80dc68b8dbe",
  "src/services/announcement.service.js:200": "0802235d9709e18a",
  "src/services/client_error.service.js:282": "7cef4860fb69f2b1",
  "src/services/client_error.service.js:330": "b37c28cef2bbb325",
  "src/services/closing_cycle.service.js:454": "585ef6828684a605",
  "src/services/guest_order.service.js:340": "e6f7dae737d1cfe1",
  "src/services/idle_timeout.service.js:216": "2be011e30a942535",
  "src/services/prep_stage.service.js:154": "c1d86a2b87bb5bbf",
  "src/services/prep_stage.service.js:193": "c1d86a2b87bb5bbf",
  "src/services/print_job.service.js:976": "1b325121dcf0c44f",
  "src/services/qrmenu.service.js:250": "e7b23c06ad89bdd7",
  "src/services/qrmenu.service.js:277": "b5aab155a659cd8d",
  "src/services/reservation_v2.service.js:744": "25bcee21ea9dfaa5",
  "src/services/settings.service.js:87": "15cd976c1156352b",
  "src/services/social_publish.service.js:625": "05b2a5c49fcc3750",
  "src/services/staff_invite.service.js:188": "4ea0f8ab7a248e3f",
  "src/services/staff_invite.service.js:334": "c1c510d449492b20",
  "src/services/superadmin.service.js:156": "15895e4107f23082",
  "src/services/support.service.js:160": "e714c581c65734f8",
  "src/services/support.service.js:204": "f93ed3d2752aa964",
  "src/services/support.service.js:250": "c08effe871b39484",
  "src/services/support.service.js:277": "9eac4cf309bcf2bc",
  "src/services/support.service.js:320": "9eac4cf309bcf2bc",
  "src/services/support_access.service.js:98": "3d73f94f3d288820",
  "src/services/support_access.service.js:296": "89170a90b89fc626",
  // The due-lock sweep gained the P066-01 `t.is_active = 0` guard (re-reviewed).
  "src/services/trial_enforcement.service.js:279": "609f8e8fa6d2f485",
  // P053-04: the hard DELETE became a `status = 'deleted'` tombstone UPDATE.
  "src/services/trial_enforcement.service.js:298": "1919c9798417313e",
  "src/services/two_factor.service.js:274": "7204010a1c355a40",
  "src/services/two_factor.service.js:409": "83201b9da216473b",
  "src/services/two_factor.service.js:572": "faa179184e6f07f7",
  "src/services/two_factor.service.js:583": "faa179184e6f07f7",
};

function sqlFingerprint(sql) {
  return crypto.createHash("sha256").update(sql, "utf8").digest("hex").slice(0, 16);
}

test("allow-listed statements have not changed since they were reviewed", () => {
  const statementsByKey = new Map();
  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    for (const stmt of findSqlStatements(file)) {
      const statementKey = `${key}:${stmt.line}`;
      if (!statementsByKey.has(statementKey)) statementsByKey.set(statementKey, []);
      statementsByKey.get(statementKey).push(stmt);
    }
  }

  const changed = [];
  const unfingerprinted = [];
  for (const key of Object.keys(ALLOWED_GLOBAL_STATEMENTS)) {
    const statements = statementsByKey.get(key) || [];

    // A key with no statement at that location is already reported by the
    // "no stale entries" test above — don't duplicate that failure here.
    if (statements.length === 0) continue;

    const expected = EXPECTED_SQL_FINGERPRINTS[key];
    if (!expected) {
      unfingerprinted.push(`${key} — no recorded fingerprint (re-review and add one to EXPECTED_SQL_FINGERPRINTS)`);
      continue;
    }

    if (!statements.some((stmt) => sqlFingerprint(stmt.sql) === expected)) {
      changed.push(`${key} — SQL no longer matches the reviewed fingerprint`);
    }
  }

  assert.deepEqual(
    unfingerprinted,
    [],
    `Allow-listed statements without a recorded SQL fingerprint:\n${unfingerprinted.join("\n")}`
  );
  assert.deepEqual(
    changed,
    [],
    `Allow-listed statements edited since review (re-review required):\n${changed.join("\n")}`
  );
});

test("every allow-listed statement has a written justification", () => {
  const missing = Object.entries(ALLOWED_GLOBAL_STATEMENTS)
    .filter(([, reason]) => typeof reason !== "string" || reason.trim().length < 20)
    .map(([key]) => key);

  assert.deepEqual(missing, [], `Allow-listed statements without a justification:\n${missing.join("\n")}`);
});

test("the tenant table list is derived from the migrations", () => {
  const derived = loadTenantTables();

  assert.ok(derived.length > 250, `expected the migrations to define many tenant tables, saw ${derived.length}`);
  assert.deepEqual(
    TENANT_TABLES,
    derived,
    "TENANT_TABLES must come from migrations, not a hardcoded list"
  );

  /* The tables a cross-tenant read would leak are the ones that matter most. */
  for (const table of ["orders", "invoices", "payments", "users", "customers"]) {
    assert.ok(TENANT_TABLES.includes(table), `expected ${table} to be tenant owned`);
  }
});

test("the tenant scan actually inspects the source tree", () => {
  const files = walkFiles(SRC_DIR);
  assert.ok(files.length > 50, `expected the scanner to walk src/, saw ${files.length} files`);

  let statements = 0;
  for (const file of files) statements += findSqlStatements(file).length;
  assert.ok(statements > 500, `expected many SQL statements, saw ${statements}`);

  /* And it must actually exercise the tenant path, not just return []. */
  const withTenantTables = [];
  for (const file of files) {
    for (const stmt of findSqlStatements(file)) {
      if (TENANT_TABLES.some((t) => new RegExp(`\\b${t}\\b`, "i").test(stmt.sql))) {
        withTenantTables.push(`${rel(file)}:${stmt.line}`);
      }
    }
  }
  assert.ok(
    withTenantTables.length > 300,
    `expected the scan to see many tenant-table statements, saw ${withTenantTables.length}`
  );
});

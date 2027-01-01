#!/usr/bin/env node
/**
 * Tenant-scoping gate.
 *
 * Lists every SQL statement that touches a tenant-owned table but cannot be
 * proven to filter on `tenant_id`, and exits non-zero. This is the same
 * analysis `test/security/tenant-scoping.test.js` runs, so CI can fail on the
 * script without duplicating the rule set.
 *
 * A statement is tenant-scoped when
 *   (a) the SQL text mentions `tenant_id`, or
 *   (b) it interpolates a WHERE-builder whose definition in the same file
 *       contains a `tenant_id` predicate, or
 *   (c) it is allow-listed in `test/security/_tenant_scan.js` with a reason.
 */

"use strict";

const { scanTenantScoping, TENANT_TABLES } = require("../test/security/_tenant_scan");

const violations = scanTenantScoping();

if (violations.length) {
  console.error(
    `Tenant-owned statements without a tenant filter: ${violations.length} ` +
      `(across ${TENANT_TABLES.length} tenant tables)`
  );
  for (const v of violations) {
    console.error(`  ${v.key} — ${v.sql.slice(0, 160).replace(/\s+/g, " ")}`);
  }
  console.error(
    "\nAdd `tenant_id = ?` (and bind it), or justify the statement in " +
      "test/security/_tenant_scan.js ALLOWED_GLOBAL_STATEMENTS."
  );
  process.exit(1);
}

console.log(
  `Tenant-scoping scan clean — ${TENANT_TABLES.length} tenant-owned tables, no unscoped statements.`
);

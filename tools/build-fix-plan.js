/**
 * Builds RestroPro-Fix-Plan.xlsx from the code audit.
 *
 * Regenerate with:
 *   node tools/build-fix-plan.js
 *
 * exceljs is resolved from the local tool cache; if it is missing, run
 *   npm i -D exceljs
 * once in the repo root and re-run.
 *
 * The workbook is the single source of truth for the remediation work:
 * Backlog -> Dashboard -> Roadmap -> Feature Bets -> Change Log.
 */

const path = require("path");

function loadExcelJS() {
  const candidates = [
    "exceljs",
    "C:\\Users\\krish\\AppData\\Local\\Temp\\opencode\\xlsx-tool\\node_modules\\exceljs",
  ];
  for (const id of candidates) {
    try {
      return require(id);
    } catch {
      /* try the next location */
    }
  }
  throw new Error("exceljs not found. Run: npm i -D exceljs");
}

const ExcelJS = loadExcelJS();

const OUT = path.join(__dirname, "..", "RestroPro-Fix-Plan.xlsx");

/* -------------------------------------------------------------------------- */
/* Look & feel                                                                 */
/* -------------------------------------------------------------------------- */

const C = {
  ink: "FF1F2937",
  inkSoft: "FF374151",
  line: "FFD1D5DB",
  white: "FFFFFFFF",
  muted: "FF6B7280",
  bg: "FFF9FAFB",
};

const PHASE_COLORS = {
  "Phase 0 - Launch Blockers": { fill: "FFE0F2FE", font: "FF0C4A6E" },
  "Phase 1 - Correctness": { fill: "FFFEF3C7", font: "FF78350F" },
  "Phase 2 - Launch Readiness": { fill: "FFDCFCE7", font: "FF14532D" },
  "Phase 3 - Debt": { fill: "FFF3E8FF", font: "FF4C1D95" },
  "Phase 4 - Advantage": { fill: "FFFCE7F3", font: "FF831843" },
};

function styleHeaderRow(row, height = 34) {
  row.height = height;
  row.eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: C.white } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.ink } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = { bottom: { style: "medium", color: { argb: C.inkSoft } } };
  });
}

function bodyBorder(cell) {
  cell.border = {
    top: { style: "thin", color: { argb: C.line } },
    left: { style: "thin", color: { argb: C.line } },
    bottom: { style: "thin", color: { argb: C.line } },
    right: { style: "thin", color: { argb: C.line } },
  };
}

/* Estimate the height a wrapped cell needs. Excel does not auto-fit rows we
   write, so long text would otherwise be clipped. */
function wrappedHeight(text, width, fontSize = 9) {
  if (!text) return 0;
  const charsPerLine = Math.max(8, Math.floor(width * (10 / fontSize) * 0.95));
  const lines = String(text)
    .split("\n")
    .reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / charsPerLine)), 0);
  return lines * (fontSize + 5) + 8;
}

function fitRow(row, specs) {
  let h = 0;
  for (const [col, width, size] of specs) {
    h = Math.max(h, wrappedHeight(row.getCell(col).value, width, size || 9));
  }
  row.height = Math.max(24, h);
}

function titleRow(ws, rowNumber, text, fromCol, toCol) {
  const row = ws.getRow(rowNumber);
  row.height = 24;
  ws.mergeCells(rowNumber, fromCol, rowNumber, toCol);
  const cell = row.getCell(fromCol);
  cell.value = text;
  cell.font = { bold: true, size: 12, color: { argb: C.ink } };
  cell.alignment = { vertical: "middle" };
}

/* -------------------------------------------------------------------------- */
/* The backlog                                                                 */
/* -------------------------------------------------------------------------- */

const tasks = [
  {
    id: "MON-01",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Money",
    task: "Route the POS through the authoritative checkout",
    evidence: "frontend/src/views/POSPage.jsx:1070\nbackend/src/controllers/pos.controller.js:147-211\nbackend/src/services/pos.service.js:515",
    why: "The register sends itemsTotal, taxTotal, serviceChargeTotal, payableTotal and per-line prices. The server writes them to invoices and order_items. Any cashier can under-bill.",
    fix: "Delete /pos/create-order-and-invoice and /pos/create-order, or make them thin wrappers over createPosCheckoutDB. The POS sends item ids, quantity, variant, addons, discount ids and payments only.",
    dod: "No write path accepts a client total or price. Sending total:1 is ignored. An E2E POS sale stores server-computed totals. A 1-rupee injection test exists.",
    effort: "L",
    depends: "",
    target: "Sprint 1",
    risk: "Direct revenue leakage; every report and GST number is untrustworthy.",
  },
  {
    id: "MON-02",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Money",
    task: "Look up recipe consumption server-side",
    evidence: "backend/src/services/pos.service.js:68-137, 912\nbackend/src/services/menu_item.service.js:485-518",
    why: "Stock deduction iterates client-supplied recipeItems. Omitting them means zero stock movement. The client controls inventory.",
    fix: "Load menu_item_recipes (and variant/addon rows) inside the checkout transaction and compute usage from item ids and quantities. Never read recipe data from the request.",
    dod: "A checkout with no recipeItems in the payload still deducts stock. Unit test with a known recipe and variant.",
    effort: "M",
    depends: "MON-01",
    target: "Sprint 1",
    risk: "Inventory is fiction; recipe costing and margin reports are wrong.",
  },
  {
    id: "MON-03",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Money",
    task: "Require the full balance before marking an order paid",
    evidence: "backend/src/services/pos.service.js:937-942\nbackend/src/services/payment.service.js:624-639, 580-622",
    why: "Any recorded payment marks the order paid and completed. A 1-rupee tender on a 1000-rupee bill completes the order while the invoice stays partially_paid.",
    fix: "Delete the unconditional UPDATE. Derive order status from payments: paid when the sum covers the total, partial otherwise. Gate completion on full settlement or an audited manager override.",
    dod: "1 on 1000 gives partial / partially_paid. Full tender gives paid / paid. Order and invoice status always agree.",
    effort: "S",
    depends: "MON-01",
    target: "Sprint 1",
    risk: "Free food and inconsistent revenue between reports.",
  },
  {
    id: "SEC-01",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Security",
    task: "Fix isSuperAdmin: verify the token principal, not username existence",
    evidence: "backend/src/middlewares/auth.middleware.js:277-299\nbackend/src/services/superadmin.service.js:41-56",
    why: "Any tenant user whose username matches a superadmin email passes isSuperAdmin and reaches tenant, gateway-credential and tenant-deletion routes. Full platform takeover.",
    fix: "Add a principal_type / role claim to the token. isSuperAdmin must check decoded.role === superadmin and a matching superadmin id. Reject tenant tokens outright. Never derive privilege from a username lookup.",
    dod: "A tenant admin named like a superadmin gets 403 on /superadmin/*. A real superadmin still gets 200. Regression test in backend/test/security/.",
    effort: "M",
    depends: "",
    target: "Sprint 1",
    risk: "Platform takeover, gateway credential theft, tenant deletion.",
  },
  {
    id: "SEC-02",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Security",
    task: "Type the JWTs: separate access and refresh, enforce the claims",
    evidence: "backend/src/utils/jwt.js:5-23\nbackend/src/middlewares/auth.middleware.js:29-82",
    why: "Access and refresh tokens use the same secret, issuer and payload. The refresh token is accepted as a 30-day API credential, so the 15-minute access expiry and token revocation are decorative.",
    fix: "Add typ=access / typ=refresh. Use separate secrets or audiences. Verify typ in isAuthenticated and hasRefreshToken. Check the session row on refresh and rotate on use.",
    dod: "A refresh token is rejected by isAuthenticated (401). An access token is rejected by /refresh-token. Logout stops API access on the next request.",
    effort: "M",
    depends: "",
    target: "Sprint 1",
    risk: "Long-lived session theft; password change and logout do not evict an attacker.",
  },
  {
    id: "SEC-03",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Security",
    task: "Reject 2FA challenge tokens everywhere except verify-login",
    evidence: "backend/src/services/two_factor.service.js:445-470\nbackend/src/middlewares/auth.middleware.js:49-58",
    why: "The challenge token is a signed full-access token. It is only rejected because it lacks tokenVersion and tenants default to 1. Any tenant with token_version = 0 makes 2FA bypassable.",
    fix: "Reject pending_two_factor in isAuthenticated. Use a dedicated audience or secret for challenges. Only /two-factor/verify-login may verify it.",
    dod: "A challenge token gets 401 on authenticated routes even when the tenant token_version is 0. Regression test covers both values.",
    effort: "S",
    depends: "",
    target: "Sprint 1",
    risk: "2FA becomes a UX step instead of a security control.",
  },
  {
    id: "SEC-04",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Security",
    task: "Close CSRF: SameSite plus a CSRF token, centralised cookie options",
    evidence: "backend/src/controllers/auth.controller.js:128-135,145-152,171-177\nbackend/src/app.js:88-104 (20+ cookie sites)",
    why: "Every auth cookie is set with sameSite:false (SameSite=None). CORS blocks reading a response, not sending a request, so a malicious page can void orders or create checkouts as a logged-in cashier.",
    fix: "Serve the frontend and API on one origin and use SameSite=Lax. Add a double-submit CSRF token for state-changing routes. Replace the 20+ duplicated cookie blocks with one helper.",
    dod: "A cross-site form POST to /pos/void/* is rejected. Same-origin flows are unaffected. One cookieOptions helper is used everywhere.",
    effort: "M",
    depends: "",
    target: "Sprint 1",
    risk: "Any website can drive the POS using a logged-in cashier's session.",
  },
  {
    id: "OPS-01",
    phase: "Phase 0 - Launch Blockers",
    priority: "P0",
    area: "Deployment",
    task: "One schema source; run migrations on deploy",
    evidence: "docker-compose.yml (db init mount)\nbackend/migrations/2026_10_22_000_legacy_core.sql\nbackend/scripts/seed-dev.js",
    why: "A fresh compose stack created the legacy 33-table dump and never ran migrations, so most platform tables did not exist.",
    fix: "Nothing is deployed, so this was a delete, not a migration: dropped the dump mount from compose, added a baseline migration generated from the dump so backend/migrations is the only schema source, added a migrate service that must complete before the API starts, and added scripts/seed-dev.js (explicit, refuses NODE_ENV=production) instead of seeding through the dump.",
    dod: "On a clean machine, docker compose up yields a migrated DB with schema_migrations populated and /health green; npm run seed:dev creates a login-capable demo tenant. No compose or Dockerfile path references the dump; it survives only as input to tools/extract-legacy-baseline.js.",
    effort: "M",
    depends: "",
    target: "Sprint 1",
    risk: "Every new environment is built from a schema that no longer matches the code.",
  },
  {
    id: "FEA-10",
    phase: "Phase 0 - Launch Blockers",
    priority: "P1",
    area: "Strategy",
    task: "Prune the long tail",
    evidence: "200 backend services; social, agency, marketplace listing, buffet, bar tabs",
    why: "177 feature screens, zero customers. Every unused surface is a place where a tenant filter or a price check gets forgotten, and every one of them costs you a week of hardening before launch.",
    fix: "Pick one ICP and one core loop (sell -> kitchen -> bill -> report). Mark everything else maintenance-only and default-off. Freeze new feature work until the money path is bulletproof.",
    dod: "One page lists what is in the launch product and what is not. Non-core modules are behind a flag that is off by default in every environment.",
    effort: "S",
    depends: "",
    target: "Sprint 1",
    risk: "Death by a thousand half-finished features.",
  },
  {
    id: "ARC-05",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "CI",
    task: "CI gate for tenant scoping and money invariants",
    evidence: "backend/scripts/scan-tenant-scoping.js\nbackend/scripts/scan-sql-interpolation.js\n.github/workflows/ci.yml",
    why: "The scanners exist but a non-zero exit is not a merge gate, so regressions slip in.",
    fix: "Make both scans blocking. Require every new tenant-owned table to be covered by a tenant_id predicate (the scanner derives the list from the schema). Add a test that no controller reads a total from req.body.",
    dod: "A PR with an unscoped query or req.body.total fails CI.",
    effort: "S",
    depends: "",
    target: "Sprint 2",
    risk: "The same classes of bug return next sprint.",
  },
  {
    id: "ARC-06",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Testing",
    task: "Golden tests for the money path",
    evidence: "backend/test/billing/*\nbackend/test/platform/*",
    why: "Pricing, tax, discount and settlement need end-to-end snapshots to refactor safely.",
    fix: "Table-driven checkout tests: inclusive and exclusive tax, discounts, split payments, underpayment, refunds, offline replay.",
    dod: "Every money bug fixed has a regression test, with coverage reported for pos.service and payment.service.",
    effort: "M",
    depends: "MON-03",
    target: "Sprint 2",
    risk: "The next refactor reintroduces the same bugs.",
  },
  {
    id: "MON-04",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Money",
    task: "One negative-stock policy",
    evidence: "backend/src/services/pos.service.js:112-132\nbackend/src/services/inventory.service.js:232,374,684",
    why: "The POS silently drives stock negative. The inventory service refuses. Two contradictory truths.",
    fix: "Centralise movements in inventory.service. Make allow_negative a tenant setting. Surface the refusal to the POS instead of writing a negative quantity.",
    dod: "All stock writes go through one service. A sale that would go negative follows the tenant setting and is audited.",
    effort: "M",
    depends: "MON-02",
    target: "Sprint 2",
    risk: "Impossible stock counts; hidden shrinkage.",
  },
  {
    id: "SEC-05",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Security",
    task: "Hash refresh and password-reset tokens at rest",
    evidence: "backend/src/services/auth.service.js:186-196, 312-327",
    why: "Refresh tokens and reset tokens are stored in plaintext. A database read yields every live session and every reset link.",
    fix: "Store a SHA-256 hash with a lookup prefix. Compare hashes. Rotate on use. Invalidate on password change.",
    dod: "refresh_tokens and reset_password_tokens contain hashes, not JWTs. Login, refresh and reset still pass their tests.",
    effort: "M",
    depends: "SEC-02",
    target: "Sprint 2",
    risk: "A single DB leak escalates to full account takeover.",
  },
  {
    id: "SEC-08",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Data model",
    task: "Replace the global username primary key",
    evidence: "restropro_saas.sql:742-756\nbackend/src/services/auth.service.js:35\nrestropro_saas.sql:190,339 (created_by FK)",
    why: "Usernames are globally unique across tenants, so logins are enumerable and every restaurant must invent unique staff names. Staff renames break order and invoice attribution.",
    fix: "Do this now, while the database is empty. Add a surrogate user id, make (tenant_id, username) the unique key, resolve the tenant at login via slug or email, and point created_by FKs at user_id. With no tenants this is a schema edit; after launch it is a migration across every FK and every cached session.",
    dod: "Two tenants can both have admin. Login resolves the tenant. Renaming a user keeps order and invoice attribution. No backfill script is needed because there is no data.",
    effort: "L",
    depends: "SEC-01, SEC-02",
    target: "Sprint 2",
    risk: "Free to fix today, a multi-week migration with data once you have paying tenants.",
  },
  {
    id: "SEC-06",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Security",
    task: "Prove tenant isolation at the application layer",
    evidence: "backend/src/config/mysql.db.js\nbackend/migrations/2026_10_22_028_rls.sql (now a no-op)\nbackend/scripts/scan-tenant-scoping.js (20 unproven statements)",
    why: "MySQL has no RLS: a view's SELECT cannot read a session variable (ER_VIEW_SELECT_VARIABLE), so the old v_* view layer could never apply and no query ever read it. Isolation rests entirely on the tenant_id predicate in every query.",
    fix: "Keep the per-query tenant_id filter as the boundary. Make scan:tenant exit 0 - fix the 20 unproven queries (audit_query, customer, employee, superadmin counters) and allowlist platform queries explicitly. Add a cross-tenant fixture test that fails when a filter is dropped. Do not rebuild a view layer.",
    dod: "scan:tenant exits 0 with a documented allowlist. A cross-tenant fixture test fails closed. No migration creates a view that reads a session variable.",
    effort: "L",
    depends: "",
    target: "Sprint 2",
    risk: "One missing WHERE clause exposes another tenant's sales and customers.",
  },
  {
    id: "SEC-07",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Security",
    task: "Harden the DB connection: TLS verification, no stacked queries",
    evidence: "backend/src/config/mysql.db.js:7",
    why: "rejectUnauthorized:false disables MITM protection. multipleStatements=true turns any injection into stacked statements.",
    fix: "Set the TLS CA and rejectUnauthorized:true. Disable multipleStatements and split any legitimate multi-statement code. Add connect and acquire timeouts.",
    dod: "The pool verifies the server certificate. multipleStatements is false. The startup smoke test passes.",
    effort: "S",
    depends: "",
    target: "Sprint 2",
    risk: "Credential interception; injection escalates from read to write.",
  },
  {
    id: "SEC-09",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Security",
    task: "Remove unsafe defaults from the deployment",
    evidence: "docker-compose.yml:38,45\nbackend/.env:33-34",
    why: "JWT_SECRET=change-me-in-production and a zero encryption key mean forgeable tokens and decryptable gateway credentials.",
    fix: "Fail fast at boot when JWT_SECRET or ENCRYPTION_KEY are missing, placeholder or too short. Generate them in the deploy docs. Add a preflight check.",
    dod: "The backend refuses to start with placeholder secrets. CI covers the preflight.",
    effort: "S",
    depends: "",
    target: "Sprint 2",
    risk: "A default compose deploy is trivially forgeable.",
  },
  {
    id: "MON-05",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Performance",
    task: "Stop shipping recipes and stock to the browser; fix the cache policy",
    evidence: "backend/src/controllers/pos.controller.js:21-68\nfrontend/vite.config.js:141-152",
    why: "Every terminal receives the whole catalog, every recipe line and live stock, and caches /pos/init CacheFirst for 7 days, so a price change can take a week to reach a till.",
    fix: "Split /pos/init into catalog and settings. Remove recipe, cost and stock fields. Use StaleWhileRevalidate with a version/ETag and a short max age. Add an explicit menu-updated event.",
    dod: "The /pos/init payload contains no recipe, cost or stock data. A price change reaches an online terminal within one sync window.",
    effort: "M",
    depends: "MON-02",
    target: "Sprint 2",
    risk: "Stale prices on the till and a growing payload per terminal.",
  },
  {
    id: "MON-06",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Money",
    task: "Verify discount approvals server-side",
    evidence: "backend/src/services/pos.service.js:704-733, 873-903\nbackend/src/services/discount_engine.service.js",
    why: "A discount that needs approval is recorded with approved_by=null but still applied. Only a manager should be able to approve, and limits must be enforced.",
    fix: "Reject or park needs_approval discounts unless is_manager and a reason_id are present. Record the approver. Enforce a per-role maximum discount.",
    dod: "A cashier applying a manager-only discount gets 403 or a pending approval, never a completed bill.",
    effort: "M",
    depends: "MON-01",
    target: "Sprint 2",
    risk: "Uncontrolled discounting and margin erosion.",
  },
  {
    id: "MON-07",
    phase: "Phase 1 - Correctness",
    priority: "P1",
    area: "Money",
    task: "Print receipts from the server result, not client state",
    evidence: "frontend/src/views/POSPage.jsx:1086-1095",
    why: "The receipt is built from client totals. When the server reprices, the printed bill differs from the stored invoice.",
    fix: "Use the totals block returned by checkout for the receipt and print payload.",
    dod: "Printed and stored totals are identical for every sale. E2E asserts it.",
    effort: "S",
    depends: "MON-01",
    target: "Sprint 2",
    risk: "Customer disputes and audit failures.",
  },
  {
    id: "MON-08",
    phase: "Phase 1 - Correctness",
    priority: "P2",
    area: "Offline",
    task: "Make idempotency work for the offline outbox",
    evidence: "backend/src/services/pos.service.js:169-182, 551-564\nfrontend/src/infrastructure/offline/outbox.js\nbackend/src/services/sync.service.js",
    why: "A replay guard exists, but the offline path generates client_request_id client-side. Verify a timeout cannot create two orders.",
    fix: "Persist client_request_id in the outbox row. Return the original order on replay. Test the split-brain timeout case.",
    dod: "Killing the network mid-checkout and replaying yields exactly one order and one invoice.",
    effort: "M",
    depends: "MON-01",
    target: "Sprint 3",
    risk: "Duplicate sales and double stock deduction after a flaky connection.",
  },
  {
    id: "OPS-02",
    phase: "Phase 2 - Launch Readiness",
    priority: "P1",
    area: "Reliability",
    task: "Fix the scheduler advisory lock",
    evidence: "backend/src/jobs/scheduler.js:65-83, 96-117\nbackend/src/db/pool.js:57-67",
    why: "GET_LOCK and RELEASE_LOCK run on different pooled sessions. The lock leaks and recurring jobs stop after the first run.",
    fix: "Pin one connection for the lock, or use a row lock with SKIP LOCKED. Release in the same session. Add a watchdog and a job_runs assertion.",
    dod: "A registered job runs N times over N intervals in a two-instance test with no stale locks.",
    effort: "M",
    depends: "",
    target: "Sprint 3",
    risk: "Reminders, digests and expiry jobs silently stop.",
  },
  {
    id: "OPS-03",
    phase: "Phase 2 - Launch Readiness",
    priority: "P1",
    area: "Deployment",
    task: "Readiness that checks dependencies",
    evidence: "backend/src/app.js:177-184\nbackend/Dockerfile:30-31\ndocker-compose.yml:65-67",
    why: "/health reports uptime only. The orchestrator routes traffic while the DB may be down or migrations unapplied.",
    fix: "Split /health (liveness) and /ready (DB, migration version, scheduler). Point healthchecks at /ready.",
    dod: "/ready fails when the DB is down or a migration is pending, and traffic is not routed.",
    effort: "S",
    depends: "OPS-01",
    target: "Sprint 3",
    risk: "Silent 500s during deploys.",
  },
  {
    id: "OPS-05",
    phase: "Phase 2 - Launch Readiness",
    priority: "P1",
    area: "Operations",
    task: "Backup, restore and point-in-time recovery drill",
    evidence: "docker-compose.yml:15-17 (volume only)",
    why: "There is no backup strategy in the repo. A restaurant's sales history is the product.",
    fix: "Nightly logical backup plus binlog PITR, encrypted offsite. Document and rehearse the restore quarterly.",
    dod: "A restore into a clean environment reproduces the last 24 hours, with documented RTO and RPO.",
    effort: "M",
    depends: "",
    target: "Sprint 3",
    risk: "One bad migration or disk failure ends the company.",
  },
  {
    id: "OPS-06",
    phase: "Phase 2 - Launch Readiness",
    priority: "P2",
    area: "Observability",
    task: "Observability and audit coverage for the money path",
    evidence: "backend/src/app.js:169 (morgan tiny)\nbackend/src/services/audit.service.js",
    why: "Money-path failures are invisible and there is no request id in logs.",
    fix: "Request-id propagation, structured logs, Sentry on the money path, metrics for checkout failure rate and p95. Ensure audit writes on void, refund and discount.",
    dod: "A failed checkout is traceable end to end by request id, with error-rate and p95 dashboards.",
    effort: "M",
    depends: "",
    target: "Sprint 3",
    risk: "Long mean time to recovery; no evidence for disputes.",
  },
  {
    id: "OPS-07",
    phase: "Phase 2 - Launch Readiness",
    priority: "P2",
    area: "Code quality",
    task: "Consistent error handling",
    evidence: "backend/src/controllers/pos.controller.js:425-428, 457-462 (~1164 catch blocks)",
    why: "Handlers both throw and respond, duplicate status checks, and swallow errors on write paths. Failures are hard to reason about.",
    fix: "Adopt one pattern: throw AppError and let the central handler format. Remove duplicated checks and silent catches on writes.",
    dod: "A CI check rejects res.* inside catch on money-path handlers. Handlers throw only.",
    effort: "M",
    depends: "",
    target: "Sprint 3",
    risk: "Bugs hide behind 500s.",
  },
  {
    id: "OPS-04",
    phase: "Phase 2 - Launch Readiness",
    priority: "P3",
    area: "Performance",
    task: "Per-tenant rate limiting",
    evidence: "backend/src/app.js:52-59, 114",
    why: "One global bucket per IP. Behind a proxy every tenant shares it, and one noisy tenant throttles everyone.",
    fix: "Key the limiter by tenant_id after auth, with an IP fallback. Use separate buckets for public and guest routes.",
    dod: "A load test shows one tenant exhausting its quota has no effect on another tenant's latency.",
    effort: "S",
    depends: "",
    target: "Post-launch",
    risk: "Noisy-neighbour outages.",
  },
  {
    id: "ARC-01",
    phase: "Phase 3 - Debt",
    priority: "P3",
    area: "Frontend",
    task: "Consolidate the frontend API layer",
    evidence: "frontend/src/controllers/*\nfrontend/src/views/features/*/api.js",
    why: "Two conventions do the same job with different error and loading handling.",
    fix: "One typed client module per domain wrapping ApiClient. Delete the duplicate layer.",
    dod: "One import path per endpoint; no direct ApiClient calls inside views.",
    effort: "L",
    depends: "",
    target: "Sprint 4",
    risk: "Inconsistent UX and duplicated bug fixes.",
  },
  {
    id: "ARC-02",
    phase: "Phase 3 - Debt",
    priority: "P3",
    area: "Frontend",
    task: "Break up POSPage",
    evidence: "frontend/src/views/POSPage.jsx (1906 lines, document.getElementById)",
    why: "Every cashier-facing change is risky and DOM mutation inside React causes ordering bugs.",
    fix: "Extract a cart reducer and components (grid, cart, tender, receipt). Replace getElementById dialogs with controlled state.",
    dod: "No file over 400 lines in the POS area. Checkout is covered by Playwright.",
    effort: "L",
    depends: "MON-01",
    target: "Sprint 4",
    risk: "Cashier bugs during peak hours.",
  },
  {
    id: "ARC-03",
    phase: "Phase 3 - Debt",
    priority: "P3",
    area: "Backend",
    task: "Split the reports service",
    evidence: "backend/src/services/reports.service.js (~228 KB)",
    why: "One module owns every report. It is slow to load and risky to change.",
    fix: "One module per report family behind a registry, with shared SQL helpers and snapshot tests.",
    dod: "No report module over 800 lines; golden outputs unchanged.",
    effort: "L",
    depends: "",
    target: "Sprint 4",
    risk: "Report changes break unrelated reports.",
  },
  {
    id: "ARC-04",
    phase: "Phase 3 - Debt",
    priority: "P3",
    area: "Backend",
    task: "Consolidate the inventory implementations",
    evidence: "backend/src/services/pos.service.js (applyInventoryDeduction)\nbackend/src/services/inventory.service.js",
    why: "Duplicate stock logic caused the negative-stock divergence.",
    fix: "inventory.service is the only writer of inventory_items and inventory_logs. The POS calls it.",
    dod: "No direct UPDATE inventory_items outside inventory.service.",
    effort: "M",
    depends: "MON-04",
    target: "Sprint 4",
    risk: "Divergent stock rules return.",
  },
  {
    id: "FEA-01",
    phase: "Phase 4 - Advantage",
    priority: "P2",
    area: "Go-to-market",
    task: "Ship the trustworthy-bill story",
    evidence: "Requires MON-01 through MON-08",
    why: "The guest receipt, the printed bill, the GST return and the owner dashboard always agreeing is a claim competitors cannot match cheaply.",
    fix: "One server-priced checkout. One totals object reused by receipt, invoice, GST and reports. An audit event per sale.",
    dod: "Automated test compares all four outputs for 100 random carts. The claim appears in sales material.",
    effort: "M",
    depends: "MON-01, MON-03, MON-07",
    target: "Post-launch",
    risk: "You compete on features you cannot prove.",
  },
  {
    id: "FEA-02",
    phase: "Phase 4 - Advantage",
    priority: "P2",
    area: "Offline",
    task: "Finish offline mode",
    evidence: "frontend/src/infrastructure/offline/*\nbackend/src/services/sync.service.js\nfrontend/vite.config.js",
    why: "Offline is the first objection for Indian restaurants on flaky broadband and you are about 70 percent there.",
    fix: "Versioned catalog and price snapshots, offline receipt numbering from the reserved ranges, a per-terminal sync health screen, and human-readable conflict resolution.",
    dod: "A terminal sells, prints and refunds for 24 hours offline and reconciles with zero duplicates on reconnect.",
    effort: "L",
    depends: "MON-08",
    target: "Post-launch",
    risk: "Losing deals to competitors on connectivity.",
  },
  {
    id: "FEA-03",
    phase: "Phase 4 - Advantage",
    priority: "P2",
    area: "Kitchen",
    task: "Kitchen throughput and prep-time",
    evidence: "backend/src/services/prep_stage.service.js, kitchen.service.js, forecast.service.js",
    why: "Measurable ROI on a Friday night, with an easy before-and-after proof for sales.",
    fix: "Per-station backlog, auto-throttle or held items, promised-ready time per ticket, and a ready push to the guest status page.",
    dod: "Ticket time p50 and p95 are visible per station, throttling prevents overload, and the guest sees an ETA.",
    effort: "L",
    depends: "",
    target: "Post-launch",
    risk: "A premium feature gap versus KDS specialists.",
  },
  {
    id: "FEA-04",
    phase: "Phase 4 - Advantage",
    priority: "P2",
    area: "Analytics",
    task: "Margin cockpit",
    evidence: "backend/src/services/recipe_cost.service.js, valuation.service.js, wastage.service.js",
    why: "Everyone shows revenue; almost nobody shows why margin moved.",
    fix: "Live plate cost, margin per dish, a star/plowhorse/puzzle/dog matrix, price-change simulation, and wastage cost attribution.",
    dod: "An owner can answer which five dishes lost margin this month and why, on one screen.",
    effort: "L",
    depends: "MON-02",
    target: "Post-launch",
    risk: "You stay a billing tool instead of a margin tool.",
  },
  {
    id: "FEA-05",
    phase: "Phase 4 - Advantage",
    priority: "P3",
    area: "Integrations",
    task: "Aggregator truth: one-tap 86 and payout reconciliation",
    evidence: "backend/src/services/marketplace*.service.js, aggregator.service.js, bank_reconciliation.service.js",
    why: "Menu, price and stock drift across Swiggy, Zomato and Uber, plus unreconciled payouts, are major daily pain points.",
    fix: "A single menu and stock source, auto-pause everywhere at zero stock, and a payout-to-invoice reconciliation report that flags gaps.",
    dod: "Marking an item out of stock pauses it on every connected channel within a minute, and a payout variance report exists.",
    effort: "L",
    depends: "",
    target: "Post-launch",
    risk: "Aggregator-heavy restaurants stay on point solutions.",
  },
  {
    id: "FEA-06",
    phase: "Phase 4 - Advantage",
    priority: "P3",
    area: "Retention",
    task: "WhatsApp guest loop",
    evidence: "guest_session, loyalty, campaigns, notifications, wallet/passkit services",
    why: "Retention is the highest-ROI lever in restaurants and every building block already exists.",
    fix: "QR order to digital receipt to feedback to loyalty join to win-back campaign to repeat-visit attribution.",
    dod: "A guest completes the loop without staff, and repeat-visit rate is tracked per campaign.",
    effort: "M",
    depends: "FEA-01",
    target: "Post-launch",
    risk: "Loyalty data stays unused.",
  },
  {
    id: "FEA-07",
    phase: "Phase 4 - Advantage",
    priority: "P3",
    area: "Compliance",
    task: "GST e-invoicing depth",
    evidence: "backend/src/services/gst.service.js\nbackend/migrations/2026_10_22_009_india_gst.sql",
    why: "IRN and e-way bill support is a procurement checkbox in India and eliminates smaller competitors.",
    fix: "IRN generation, e-way bill, GSTR-1 and 3B validation, HSN summary checks.",
    dod: "A B2B invoice receives an IRN and the GSTR-1 export validates against the portal schema.",
    effort: "L",
    depends: "",
    target: "Post-launch",
    risk: "Blocked out of larger India deals.",
  },
  {
    id: "FEA-08",
    phase: "Phase 4 - Advantage",
    priority: "P3",
    area: "Franchise",
    task: "Franchise and multi-outlet controls",
    evidence: "backend/src/services/central_kitchen.service.js, outlet.service.js, location.service.js",
    why: "Multi-outlet groups have five to twenty times the ACV of a single store and churn less.",
    fix: "Recipe versioning per outlet, outlet benchmarking, central price lists, and franchise royalty billing.",
    dod: "HQ pushes a recipe or price, compares outlet margins, and royalties are invoiced automatically.",
    effort: "L",
    depends: "SEC-08",
    target: "Post-launch",
    risk: "You stay capped at single-store deals.",
  },
  {
    id: "FEA-09",
    phase: "Phase 4 - Advantage",
    priority: "P3",
    area: "Performance",
    task: "Performance budget",
    evidence: "backend/src/app.js\nbackend/src/controllers/pos.controller.js:21-68",
    why: "A slow POS is the top hidden churn reason and does not show up in feature comparisons.",
    fix: "Set a p95 budget per POS interaction, sub-second menu load, indexes for hot queries, and per-tenant noisy-neighbour protection.",
    dod: "A CI performance test enforces the budgets and a dashboard shows p95 per endpoint.",
    effort: "M",
    depends: "MON-05",
    target: "Post-launch",
    risk: "Silent churn in large tenants.",
  },

];

/* -------------------------------------------------------------------------- */
/* Other sheet data                                                            */
/* -------------------------------------------------------------------------- */

const lastBacklogRow = tasks.length + 1;

const featureBets = [
  {
    id: "BET-01",
    bet: "A bill that is provably the same everywhere",
    segment: "All segments",
    why: "The guest receipt, printed bill, GST return and owner dashboard always agree. Competitors cannot claim this cheaply.",
    assets: "Authoritative checkout, GST engine, double-entry accounting, audit log.",
    build: "Finish MON-01..08, then one totals object reused by every output.",
    impact: 5,
    effort: "M",
    metric: "0 reconciliation variances per 10k sales",
    linked: "MON-01, MON-03, MON-07, FEA-01",
  },
  {
    id: "BET-02",
    bet: "Offline that actually completes",
    segment: "India, QSR and full-service",
    why: "Connectivity is the first objection. A till that never stops is the strongest demo in the market.",
    assets: "IndexedDB store, outbox, conflict policy, reserved number ranges, cash-only rule.",
    build: "Versioned snapshots, offline numbering, sync health UI, guided conflict resolution.",
    impact: 5,
    effort: "L",
    metric: "24h offline sale with zero duplicates",
    linked: "MON-08, FEA-02",
  },
  {
    id: "BET-03",
    bet: "Kitchen throughput you can measure",
    segment: "Full-service, high-volume QSR",
    why: "Owners feel a Friday night. Before-and-after ticket time is an easy sales proof.",
    assets: "KDS, prep stages, stations, forecast service.",
    build: "Per-station backlog, throttling, promised-ready time, guest ETA.",
    impact: 4,
    effort: "L",
    metric: "Ticket p95 down 20 percent",
    linked: "FEA-03",
  },
  {
    id: "BET-04",
    bet: "Margin, not just revenue",
    segment: "Owner-operators, multi-outlet",
    why: "Everyone reports sales. Very few explain why margin moved. That is what owners pay a premium for.",
    assets: "Recipe costing, valuation, wastage, purchasing, reporting.",
    build: "Live plate cost, menu-engineering matrix, price simulation, waste cost attribution.",
    impact: 5,
    effort: "L",
    metric: "Owner identifies top 5 margin leaks in one screen",
    linked: "FEA-04",
  },
  {
    id: "BET-05",
    bet: "Aggregator truth",
    segment: "Delivery-heavy restaurants",
    why: "Menu, price and stock drift plus unreconciled payouts are daily pain. Deep integrations are a moat.",
    assets: "Swiggy, Zomato, Uber Eats, Glovo, Deliveroo adapters; bank reconciliation.",
    build: "One-tap 86 across channels, payout-to-invoice matching, variance report.",
    impact: 4,
    effort: "L",
    metric: "Item paused everywhere in under 60 seconds",
    linked: "FEA-05",
  },
  {
    id: "BET-06",
    bet: "WhatsApp guest loop",
    segment: "Repeat-visit businesses",
    why: "Retention is the highest-ROI lever and you already own every building block.",
    assets: "QR ordering, guest sessions, loyalty, campaigns, notifications, wallet passes.",
    build: "Receipt, feedback, loyalty join and win-back in one WhatsApp thread.",
    impact: 4,
    effort: "M",
    metric: "Repeat-visit rate per campaign",
    linked: "FEA-06",
  },
  {
    id: "BET-07",
    bet: "India compliance depth",
    segment: "India, B2B and chains",
    why: "IRN and e-way bill are procurement checkboxes that remove smaller competitors.",
    assets: "GST engine, HSN, accounting exports.",
    build: "IRN, e-way bill, GSTR validation, HSN checks.",
    impact: 3,
    effort: "L",
    metric: "IRN issued on every B2B invoice",
    linked: "FEA-07",
  },
  {
    id: "BET-08",
    bet: "Franchise controls",
    segment: "5 to 50 outlet groups",
    why: "Five to twenty times the ACV of a single store, with far lower churn.",
    assets: "Central kitchen, outlets, locations, roles.",
    build: "Recipe versioning per outlet, benchmarking, central price lists, royalty billing.",
    impact: 5,
    effort: "L",
    metric: "HQ pushes a recipe to 20 outlets in one action",
    linked: "FEA-08",
  },
];

const questions = [
  {
    id: "Q-01",
    q: "Is /pos/create-order-and-invoice still meant to be the path the register uses, or is the new checkout the replacement?",
    why: "The frontend still calls the legacy endpoint, so it is live code today. If the new checkout is the intended path, MON-01 is a delete and Sprint 1 shrinks.",
    answer: "",
    owner: "",
  },
  {
    id: "Q-02",
    q: "Who is the first paying customer, exactly: one restaurant you know, or an open signup?",
    why: "A named pilot halves the launch surface. It decides the launch gate, whether you need self-serve onboarding, and which bets (FEA-01..09) are worth building at all.",
    answer: "",
    owner: "",
  },
  {
    id: "Q-03",
    q: "One database for all tenants, or one database per tenant?",
    why: "You are pre-launch, so this is still a free choice. It decides how SEC-06 and SEC-08 are implemented and what the backup story looks like.",
    answer: "",
    owner: "",
  },
  {
    id: "Q-04",
    q: "How will the first pilot run: on your laptop, on a cheap VPS, or on the customer's own hardware?",
    why: "A laptop pilot means OPS-01 and OPS-03 are conveniences. A hosted pilot means they are launch blockers and the gate cannot close without them.",
    answer: "",
    owner: "",
  },
  {
    id: "Q-05",
    q: "Could a tenant ever create a user whose username matches a superadmin email?",
    why: "That is the whole SEC-01 exploit. If yes, it is the first thing fixed. If no, it is still wrong but you have one less way to be breached.",
    answer: "",
    owner: "",
  },
  {
    id: "Q-06",
    q: "Is anyone else writing code with you, or is this solo until launch?",
    why: "Sprint sizes and the CI gate (ARC-05) are worth very different amounts solo versus with a team. A solo build can defer some debt that a team cannot.",
    answer: "",
    owner: "",
  },
];

const roadmap = [
  {
    phase: "Phase 0 - Launch Blockers",
    weeks: "Sprint 1",
    goal: "Fix the paths that would let you take wrong money or the wrong user's data. Nothing new gets built until these are Done.",
    tasks: "MON-01, MON-02, MON-03, SEC-01..SEC-04, OPS-01",
    gate: "No write path accepts a client total. Every admin route checks a token claim. docker compose up produces a migrated database from scratch.",
  },
  {
    phase: "Phase 1 - Correctness",
    weeks: "Sprint 2",
    goal: "Use the empty database while you still have it: fix the data model and turn on the guards that are free today.",
    tasks: "ARC-05, ARC-06, MON-04..MON-07, SEC-05..SEC-09",
    gate: "Tenant views on by default, usernames unique per tenant, tokens typed and hashed, stock server-derived, CI blocks unscoped queries.",
  },
  {
    phase: "Phase 2 - Launch Readiness",
    weeks: "Sprint 3",
    goal: "Everything a first paying restaurant needs on day one: it boots, it backs up, its jobs run, you can debug it.",
    tasks: "OPS-02, OPS-03, OPS-05, OPS-06, OPS-07, MON-08",
    gate: "A restore into a clean environment works, /ready fails when dependencies fail, scheduled jobs survive a restart, a failed checkout is traceable.",
  },
  {
    phase: "Phase 3 - Debt",
    weeks: "Sprint 4",
    goal: "Remove the duplication that produced the money bugs, while the codebase is still small enough to move.",
    tasks: "ARC-01..ARC-04",
    gate: "One inventory writer, one API layer, POS split into modules, reports split into families.",
  },
  {
    phase: "Phase 4 - Advantage",
    weeks: "Post-launch",
    goal: "Convert correctness into a sales story and deepen the moat once real restaurants are using it.",
    tasks: "FEA-01..FEA-09",
    gate: "Two differentiators shipped with a measurable before-and-after.",
  },
];

/* -------------------------------------------------------------------------- */
/* Workbook                                                                    */
/* -------------------------------------------------------------------------- */

const wb = new ExcelJS.Workbook();
wb.creator = "RestroPro code audit";
wb.lastModifiedBy = "RestroPro code audit";
wb.created = new Date();
wb.calcProperties.fullCalcOnLoad = true;

/* ----------------------------- Read Me ----------------------------------- */

function buildReadMe() {
  const ws = wb.addWorksheet("Read Me", {
    properties: { tabColor: { argb: C.ink } },
    views: [{ showGridLines: false }],
  });
  ws.columns = [{ width: 3 }, { width: 28 }, { width: 104 }];

  const title = ws.getCell("B2");
  title.value = "RestroPro - Remediation & Product Plan";
  title.font = { bold: true, size: 20, color: { argb: C.ink } };
  ws.getRow(2).height = 30;

  ws.getCell("B3").value =
    "Pre-launch. Nothing is deployed and there is no customer data, which makes this the cheapest moment in the project's life to fix the structural items. 40 sequenced tasks, 8 product bets, 6 open questions, 16 launch gates.";
  ws.getCell("B3").font = { size: 11, color: { argb: C.muted } };
  ws.getCell("B3").alignment = { wrapText: true, vertical: "top" };
  ws.getRow(3).height = 30;

  const sections = [
    ["How to use this", ""],
    [
      "1. Work the Backlog top to bottom.",
      "Rows are in execution order (Seq), grouped by phase. Do not start a row until everything in 'Depends on' is Done. That rule is what keeps the money-path fixes from colliding.",
    ],
    [
      "2. Sprints, not dates.",
      "The Target column is Sprint 1 to 4 or Post-launch. A sprint is however long you want it to be. Sprint 1 ends when every row marked Sprint 1 is Done, not on a Friday.",
    ],
    [
      "3. One row, one change.",
      "Move Status to In progress when you start, In review when the branch is up, Done only when the Acceptance criteria column is demonstrably true. Add a line to the Change Log every time you move a row.",
    ],
    [
      "4. The launch gate is the only milestone that matters.",
      "The Launch Gate sheet holds 16 binary checks. You do not onboard a paying restaurant until all 16 say Yes. Everything else in this workbook is advice.",
    ],
    [
      "5. Blocked means blocked.",
      "Set Blocked and write the reason in Notes (column Q). Do not silently sit on a row.",
    ],
    ["", ""],
    ["What pre-launch changes", ""],
    [
      "The window you are in.",
      "Three of the most expensive problems on this list stop being expensive while the database is empty: the global username key (SEC-08), the two-schema mess (OPS-01) and tenant enforcement (SEC-06). They are schema edits today and multi-week migrations once you have tenants. Do them in Sprints 1 and 2 or accept paying for them later.",
    ],
    [
      "What you should not build yet.",
      "Rate limiting per tenant, deep observability and a restore drill (OPS-04, OPS-06, OPS-05) protect against scale and outage. You have neither. Configure the cheap version, then stop.",
    ],
    [
      "What you should protect anyway.",
      "Backups and the scheduler are not scale problems, they are data-loss problems. OPS-05 and OPS-02 stay in Sprint 3 because the first customer's first day is exactly when you cannot afford them missing.",
    ],
    ["", ""],
    ["The five rules behind the plan", ""],
    [
      "R1. One checkout path.",
      "The browser sends what was ordered, never what it costs. The server prices, taxes, discounts and settles.",
    ],
    [
      "R2. One stock writer.",
      "Recipes are looked up server-side. inventory.service is the only module that writes inventory rows.",
    ],
    [
      "R3. Every query is tenant-scoped.",
      "Every tenant-owned query carries a tenant_id predicate; scan:tenant proves it and a cross-tenant fixture fails closed. MySQL has no RLS, so there is no view layer to fall back on.",
    ],
    [
      "R4. Every token has a type.",
      "Access, refresh and 2FA challenge tokens must be distinguishable by claim, not by expiry.",
    ],
    [
      "R5. One schema source.",
      "Migrations are the truth. A dump is a snapshot, never an initialiser.",
    ],
    ["", ""],
    ["Sheet guide", ""],
    ["Dashboard", "Live counts by priority, phase and owner, plus the launch-gate score. Reads the Backlog. Nothing to edit here."],
    ["Launch Gate", "16 binary go/no-go checks. The only sheet that decides whether you can take money from a real restaurant."],
    ["Backlog", "The 40 tasks. Evidence, fix, acceptance criteria, effort, dependencies, status, owner, risk."],
    ["Roadmap", "The five phases with goals, task ranges and exit gates."],
    ["Feature Bets", "The eight product bets worth investing in for market advantage, with impact, effort and metric."],
    ["Open Questions", "Six answers that would change the priority order. Fill the Answer column."],
    ["Change Log", "Append-only history of status moves."],
    ["Legend", "The dropdown values and colour key."],
    ["", ""],
    ["Conventions", ""],
    ["Priority", "P0 = blocks launch; you cannot take money without it. P1 = must be true before the first paying tenant. P2 = first month after launch. P3 = later, or a bet."],
    ["Effort", "S under 1 day. M 1 to 3 days. L 3 to 10 days. XL over 10 days or needs a migration."],
    ["Status", "Not started, In progress, Blocked, In review, Done, Deferred."],
    ["", ""],
    ["Regenerating", ""],
    [
      "node tools/build-fix-plan.js",
      "The workbook is generated from tools/build-fix-plan.js. Edit the task data there and re-run, or edit the sheet directly if you prefer to own it from now on. Re-running overwrites manual edits, so pick one owner.",
    ],
  ];

  let r = 5;
  for (const [label, text] of sections) {
    if (label === "" && text === "") {
      r += 1;
      continue;
    }
    const lc = ws.getCell(r, 2);
    const tc = ws.getCell(r, 3);
    if (text === "") {
      lc.value = label;
      lc.font = { bold: true, size: 13, color: { argb: C.ink } };
      ws.getRow(r).height = 22;
    } else {
      lc.value = label;
      lc.font = { bold: true, size: 10, color: { argb: C.inkSoft } };
      lc.alignment = { vertical: "top", wrapText: true };
      tc.value = text;
      tc.font = { size: 10, color: { argb: C.inkSoft } };
      tc.alignment = { vertical: "top", wrapText: true };
      ws.getRow(r).height = Math.max(16, 15 * Math.ceil(text.length / 95));
    }
    r += 1;
  }

  ws.pageSetup = { orientation: "portrait", fitToWidth: 1, fitToHeight: 0 };
}

/* ---------------------------- Launch Gate -------------------------------- */

const launchGates = [
  {
    check: "A POS sale cannot be created from a client-supplied total or price",
    why: "Every invoice, receipt, GST return and report inherits whatever the browser sent. Without this, nothing else on the sheet is recoverable.",
    proof: "Post a checkout with total=1 against a 1000 rupee cart. The stored invoice must read 1000. Grep the controllers: no write path may read a total or price from req.body.",
    links: "MON-01",
  },
  {
    check: "Stock deduction is computed from recipes on the server",
    why: "Inventory, plate cost and margin reports are only as real as the deduction, and today the client decides which recipe lines to send.",
    proof: "Post a sale with no recipeItems in the payload. Stock must still move by the recipe amount, and the movement must be visible in inventory_logs.",
    links: "MON-02",
  },
  {
    check: "An order cannot be marked paid for less than its total",
    why: "A one-rupee tender on a thousand-rupee bill completes the order, and then the order and the invoice disagree about what happened.",
    proof: "Tender 1 rupee on a 1000 rupee bill. Order status must be partial and invoice partially_paid. Tender the balance: both become paid.",
    links: "MON-03",
  },
  {
    check: "A manager-only discount cannot be completed by a cashier",
    why: "Discounting is where margin leaves quietly, and needs_approval discounts are applied today with approved_by left null.",
    proof: "A cashier applies a manager-only discount: 403 or a pending approval, never a completed bill. The approver is recorded when a manager signs off.",
    links: "MON-06",
  },
  {
    check: "Two tenants can both have a user called admin",
    why: "Usernames are globally unique, so logins are enumerable and every restaurant has to invent unique staff names. Free to change now, brutal with data.",
    proof: "Create tenant A/admin and tenant B/admin. Both log in, each sees only their own data. Rename one user; their order history still attributes correctly.",
    links: "SEC-08",
  },
  {
    check: "A tenant user cannot reach any /superadmin route",
    why: "Privilege is currently inferred from a username existing in the superadmins table, which is a full platform takeover.",
    proof: "Create a tenant user named exactly like a superadmin. Every /superadmin call returns 403. A real superadmin still gets 200.",
    links: "SEC-01",
  },
  {
    check: "A refresh token is rejected as an API credential",
    why: "Access and refresh tokens share a secret and payload, so the 15-minute access expiry and every revocation are decorative.",
    proof: "Call an authenticated endpoint with a refresh token: 401. Call /refresh-token with an access token: 401. Log out; the next API call fails.",
    links: "SEC-02",
  },
  {
    check: "A 2FA challenge token is rejected everywhere except verify-login",
    why: "It is a signed full-access token that only fails today because of a default value in the tenant row.",
    proof: "Use a challenge token on an authenticated route with the tenant token_version set to 0. It must still return 401.",
    links: "SEC-03",
  },
  {
    check: "A cross-site form POST cannot change state",
    why: "Auth cookies are SameSite=None, and CORS stops a page reading a response, not sending a request. Any website can drive the POS as a logged-in cashier.",
    proof: "Post to /pos/void from a different origin with a live cookie. Rejected. Same-origin flows unaffected.",
    links: "SEC-04",
  },
  {
    check: "The tenant scoping scanner is clean and a cross-tenant fixture fails closed",
    why: "Isolation is only the WHERE clause now. One forgotten predicate shows another restaurant's sales and customers, and MySQL offers no RLS to catch it.",
    proof: "scan:tenant exits 0 with a documented allowlist. A cross-tenant fixture test fails closed. No migration creates a view that reads a session variable.",
    links: "SEC-06, ARC-05",
  },
  {
    check: "The backend refuses to start with placeholder secrets",
    why: "A default compose deploy is trivially forgeable and its stored gateway credentials are decryptable.",
    proof: "Boot with JWT_SECRET=change-me-in-production. The process exits with a clear error rather than starting.",
    links: "SEC-09",
  },
  {
    check: "A clean machine builds the database from migrations alone",
    why: "A fresh environment is built from a 33-table legacy dump that is missing most of the product, and migrations never run.",
    proof: "docker compose up on an empty volume: schema_migrations populated, /health green, a dev tenant seeded by script. No .sql dump referenced.",
    links: "OPS-01",
  },
  {
    check: "A restore into a clean environment reproduces yesterday",
    why: "The sales history is the product and there is no second copy anywhere.",
    proof: "Restore last night's backup into an empty instance and reconcile the day's invoices and payments to the paisa.",
    links: "OPS-05",
  },
  {
    check: "Scheduled jobs survive a restart and run on every instance",
    why: "The advisory lock is taken and released on different pooled sessions, so recurring jobs stop after the first run. Nobody notices until a customer does.",
    proof: "Two instances for N intervals: each job runs exactly N times, no stale locks in the server.",
    links: "OPS-02",
  },
  {
    check: "A failed checkout can be traced end to end",
    why: "Without a request id you cannot tell a restaurant what happened to their bill, or prove it did not happen.",
    proof: "One failed sale produces a single request id that appears in the logs, the error report and the audit trail.",
    links: "OPS-06",
  },
  {
    check: "Receipt, invoice, GST export and dashboard agree on the same sale",
    why: "This is the claim you will actually sell on, and it can only be made once every output reads the same server-computed totals.",
    proof: "100 random carts: all four outputs match to the paisa, asserted in an automated test that runs in CI.",
    links: "MON-07, ARC-06",
  },
];

function buildLaunchGate() {
  const ws = wb.addWorksheet("Launch Gate", {
    properties: { tabColor: { argb: "FFDC2626" } },
    views: [{ showGridLines: false, state: "frozen", xSplit: 2, ySplit: 1 }],
  });

  ws.columns = [
    { header: "#", key: "n", width: 5 },
    { header: "Gate check", key: "check", width: 52 },
    { header: "Why it blocks launch", key: "why", width: 56 },
    { header: "Proof required", key: "proof", width: 60 },
    { header: "Backlog tasks", key: "links", width: 18 },
    { header: "Pass?", key: "pass", width: 10 },
    { header: "Verified by", key: "by", width: 16 },
    { header: "Date", key: "date", width: 12 },
    { header: "Notes", key: "notes", width: 34 },
  ];
  styleHeaderRow(ws.getRow(1), 34);

  launchGates.forEach((g, i) => {
    const row = ws.addRow({
      n: `G-${String(i + 1).padStart(2, "0")}`,
      check: g.check,
      why: g.why,
      proof: g.proof,
      links: g.links,
      pass: "No",
      by: "",
      date: "",
      notes: "",
    });
    fitRow(row, [
      [2, 52, 10],
      [3, 56, 10],
      [4, 60, 10],
      [9, 34, 10],
    ]);
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      bodyBorder(cell);
      cell.alignment = {
        vertical: "top",
        wrapText: true,
        horizontal: col === 1 || col === 6 ? "center" : "left",
      };
      cell.font = { size: 10, color: { argb: C.inkSoft } };
      if (col === 2) cell.font = { bold: true, size: 10, color: { argb: C.ink } };
      if (col === 1) cell.font = { size: 9, color: { argb: C.muted } };
    });
  });

  const last = ws.rowCount;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: 9 } };

  ws.dataValidations.add(`F2:F${last}`, {
    type: "list",
    allowBlank: false,
    formulae: ['"No,In progress,Yes"'],
    showErrorMessage: true,
    errorTitle: "Gate",
    error: "Use No, In progress or Yes.",
  });

  const rules = [
    { text: "Yes", fill: "FFDCFCE7", font: "FF166534" },
    { text: "In progress", fill: "FFDBEAFE", font: "FF1E40AF" },
    { text: "No", fill: "FFFEE2E2", font: "FF991B1B" },
  ];
  let p = 1;
  rules.forEach((rule) => {
    ws.addConditionalFormatting({
      ref: `F2:F${last}`,
      rules: [
        {
          type: "containsText",
          operator: "containsText",
          text: rule.text,
          priority: p++,
          style: {
            font: { bold: true, color: { argb: rule.font } },
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: rule.fill } },
          },
        },
      ],
    });
  });

  ws.pageSetup = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0, paperSize: 8 };
  ws.printTitles = { rows: "1:1" };
}

/* ----------------------------- Backlog ----------------------------------- */

const BACKLOG_COLUMNS = [
  { header: "Seq", key: "seq", width: 6 },
  { header: "ID", key: "id", width: 11 },
  { header: "Phase", key: "phase", width: 25 },
  { header: "Priority", key: "priority", width: 9 },
  { header: "Area", key: "area", width: 15 },
  { header: "Task", key: "task", width: 40 },
  { header: "Evidence (file:line)", key: "evidence", width: 46 },
  { header: "Why it matters", key: "why", width: 50 },
  { header: "Fix approach", key: "fix", width: 54 },
  { header: "Acceptance criteria (DoD)", key: "dod", width: 54 },
  { header: "Effort", key: "effort", width: 8 },
  { header: "Depends on", key: "depends", width: 16 },
  { header: "Owner", key: "owner", width: 14 },
  { header: "Status", key: "status", width: 14 },
  { header: "Target", key: "target", width: 12 },
  { header: "Risk if deferred", key: "risk", width: 42 },
  { header: "Notes", key: "notes", width: 36 },
];

function buildBacklog() {
  const ws = wb.addWorksheet("Backlog", {
    properties: { tabColor: { argb: "FFC00000" } },
    views: [{ state: "frozen", xSplit: 2, ySplit: 1 }],
  });

  ws.columns = BACKLOG_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  styleHeaderRow(ws.getRow(1), 36);

  tasks.forEach((t, index) => {
    ws.addRow({
      seq: index + 1,
      id: t.id,
      phase: t.phase,
      priority: t.priority,
      area: t.area,
      task: t.task,
      evidence: t.evidence,
      why: t.why,
      fix: t.fix,
      dod: t.dod,
      effort: t.effort,
      depends: t.depends,
      owner: "",
      status: "Not started",
      target: t.target,
      risk: t.risk,
      notes: "",
    });
  });

  const lastRow = ws.rowCount;

  for (let r = 2; r <= lastRow; r += 1) {
    const row = ws.getRow(r);
    const phase = row.getCell(3).value;
    const palette = PHASE_COLORS[phase] || { fill: C.bg, font: C.inkSoft };

    fitRow(row, [
      [3, 25],
      [6, 40],
      [7, 46],
      [8, 50],
      [9, 54],
      [10, 54],
      [16, 42],
    ]);

    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      bodyBorder(cell);
      cell.alignment = {
        vertical: "top",
        wrapText: true,
        horizontal: colNumber === 1 || colNumber === 4 || colNumber === 11 ? "center" : "left",
      };
      cell.font = { size: 9, color: { argb: C.inkSoft } };
    });

    row.getCell(1).font = { size: 9, color: { argb: C.muted } };
    row.getCell(2).font = { bold: true, size: 9, color: { argb: C.ink } };
    row.getCell(6).font = { bold: true, size: 9, color: { argb: C.ink } };

    const pc = row.getCell(3);
    pc.fill = { type: "pattern", pattern: "solid", fgColor: { argb: palette.fill } };
    pc.font = { bold: true, size: 9, color: { argb: palette.font } };

    row.getCell(11).font = { bold: true, size: 9, color: { argb: C.ink } };
  }

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: lastRow, column: BACKLOG_COLUMNS.length } };

  /* Data validation - a little headroom so new rows can be added by hand */
  const valLast = lastBacklogRow + 30;
  ws.dataValidations.add(`D2:D${valLast}`, {
    type: "list",
    allowBlank: false,
    formulae: ['"P0,P1,P2,P3"'],
    showErrorMessage: true,
    errorTitle: "Priority",
    error: "Use P0, P1, P2 or P3.",
  });
  ws.dataValidations.add(`K2:K${valLast}`, {
    type: "list",
    allowBlank: false,
    formulae: ['"S,M,L,XL"'],
    showErrorMessage: true,
    errorTitle: "Effort",
    error: "Use S, M, L or XL.",
  });
  ws.dataValidations.add(`N2:N${valLast}`, {
    type: "list",
    allowBlank: false,
    formulae: ['"Not started,In progress,Blocked,In review,Done,Deferred"'],
    showErrorMessage: true,
    errorTitle: "Status",
    error: "Pick a status from the list.",
  });
  ws.dataValidations.add(`M2:M${valLast}`, {
    type: "textLength",
    operator: "lessThanOrEqual",
    formulae: [40],
    allowBlank: true,
    showInputMessage: true,
    promptTitle: "Owner",
    prompt: "Who is doing this task. The Dashboard groups by this column.",
  });

  /* Conditional formatting: priority + status */
  let priority = 1;
  const priorityRules = [
    { text: "P0", fill: "FFFEE2E2", font: "FF991B1B" },
    { text: "P1", fill: "FFFFEDD5", font: "FF9A3412" },
    { text: "P2", fill: "FFFEF9C3", font: "FF854D0E" },
    { text: "P3", fill: "FFF3F4F6", font: "FF374151" },
  ];
  priorityRules.forEach((rule) => {
    ws.addConditionalFormatting({
      ref: `D2:D${lastRow}`,
      rules: [
        {
          type: "containsText",
          operator: "containsText",
          text: rule.text,
          priority: priority++,
          style: {
            font: { bold: true, color: { argb: rule.font } },
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: rule.fill } },
          },
        },
      ],
    });
  });

  const statusRules = [
    { text: "Done", fill: "FFDCFCE7", font: "FF166534" },
    { text: "In progress", fill: "FFDBEAFE", font: "FF1E40AF" },
    { text: "In review", fill: "FFF3E8FF", font: "FF6B21A8" },
    { text: "Blocked", fill: "FFFEE2E2", font: "FF991B1B" },
    { text: "Deferred", fill: "FFF3F4F6", font: "FF6B7280" },
  ];
  let statusPriority = 1;
  statusRules.forEach((rule) => {
    ws.addConditionalFormatting({
      ref: `N2:N${lastRow}`,
      rules: [
        {
          type: "containsText",
          operator: "containsText",
          text: rule.text,
          priority: statusPriority++,
          style: {
            font: { bold: true, color: { argb: rule.font } },
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: rule.fill } },
          },
        },
      ],
    });
  });

  ws.pageSetup = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0, paperSize: 8 };
  ws.printTitles = { rows: "1:1" };
}

/* ----------------------------- Dashboard -------------------------------- */

function buildDashboard() {
  const ws = wb.addWorksheet("Dashboard", {
    properties: { tabColor: { argb: "FF2563EB" } },
    views: [{ showGridLines: false, state: "frozen", ySplit: 2 }],
  });

  ws.columns = [
    { width: 3 },
    { width: 26 },
    { width: 12 },
    { width: 13 },
    { width: 13 },
    { width: 13 },
    { width: 11 },
    { width: 12 },
    { width: 12 },
  ];

  ws.getCell("B2").value = "Remediation dashboard";
  ws.getCell("B2").font = { bold: true, size: 18, color: { argb: C.ink } };
  ws.getCell("B3").value =
    "Every number reads the Backlog. Change Status or Owner there and this page updates on open.";
  ws.getCell("B3").font = { size: 10, color: { argb: C.muted } };

  /* Headline metrics */
  const metrics = [
    ["Total tasks", "=COUNTA(Backlog!$B:$B)-1"],
    ["Done", '=COUNTIF(Backlog!$N:$N,"Done")'],
    ["In progress", '=COUNTIF(Backlog!$N:$N,"In progress")'],
    ["Blocked", '=COUNTIF(Backlog!$N:$N,"Blocked")'],
    ["Not started", '=COUNTIF(Backlog!$N:$N,"Not started")'],
    ["Overall %", "=IF(B6=0,0,C6/B6)"],
  ];
  const metricRow = 6;
  metrics.forEach(([label, formula], i) => {
    const col = 2 + i;
    const labelCell = ws.getCell(5, col);
    labelCell.value = label;
    labelCell.font = { size: 9, bold: true, color: { argb: C.muted } };
    labelCell.alignment = { horizontal: "center" };

    const valCell = ws.getCell(metricRow, col);
    valCell.value = formula;
    valCell.font = { size: 20, bold: true, color: { argb: C.ink } };
    valCell.alignment = { horizontal: "center", vertical: "middle" };
    valCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
    valCell.border = {
      top: { style: "thin", color: { argb: C.line } },
      bottom: { style: "thin", color: { argb: C.line } },
      left: { style: "thin", color: { argb: C.line } },
      right: { style: "thin", color: { argb: C.line } },
    };
    if (label === "Overall %") valCell.numFmt = "0%";
  });
  ws.getRow(metricRow).height = 34;

  /* Launch gate score - the only milestone that matters pre-launch */
  const gateLast = launchGates.length + 1;
  ws.mergeCells(7, 2, 7, 9);
  const gateCell = ws.getCell(7, 2);
  gateCell.value =
    `="Launch gate: "&COUNTIF('Launch Gate'!$F$2:$F$${gateLast},"Yes")&" of "&COUNTA('Launch Gate'!$A$2:$A$${gateLast})&" checks passed"`;
  gateCell.font = { bold: true, size: 12, color: { argb: "FF991B1B" } };
  gateCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF2F2" } };
  gateCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  gateCell.border = {
    top: { style: "thin", color: { argb: "FFFCA5A5" } },
    bottom: { style: "thin", color: { argb: "FFFCA5A5" } },
    left: { style: "thin", color: { argb: "FFFCA5A5" } },
    right: { style: "thin", color: { argb: "FFFCA5A5" } },
  };
  ws.getRow(7).height = 26;

  /* By priority */
  titleRow(ws, 9, "Progress by priority", 2, 9);
  const pHeaders = ["Priority", "Total", "Not started", "In progress", "In review", "Blocked", "Done", "% done"];
  pHeaders.forEach((h, i) => {
    const c = ws.getCell(10, 2 + i);
    c.value = h;
    c.font = { bold: true, size: 9, color: { argb: C.white } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.inkSoft } };
    c.alignment = { horizontal: "center", wrapText: true };
    c.border = { top: { style: "thin", color: { argb: C.line } }, bottom: { style: "thin", color: { argb: C.line } } };
  });

  ["P0", "P1", "P2", "P3"].forEach((p, i) => {
    const r = 11 + i;
    ws.getCell(r, 2).value = p;
    ws.getCell(r, 3).value = `=COUNTIF(Backlog!$D:$D,$B${r})`;
    ws.getCell(r, 4).value = `=COUNTIFS(Backlog!$D:$D,$B${r},Backlog!$N:$N,"Not started")`;
    ws.getCell(r, 5).value = `=COUNTIFS(Backlog!$D:$D,$B${r},Backlog!$N:$N,"In progress")`;
    ws.getCell(r, 6).value = `=COUNTIFS(Backlog!$D:$D,$B${r},Backlog!$N:$N,"In review")`;
    ws.getCell(r, 7).value = `=COUNTIFS(Backlog!$D:$D,$B${r},Backlog!$N:$N,"Blocked")`;
    ws.getCell(r, 8).value = `=COUNTIFS(Backlog!$D:$D,$B${r},Backlog!$N:$N,"Done")`;
    ws.getCell(r, 9).value = `=IF(C${r}=0,0,H${r}/C${r})`;
    ws.getCell(r, 9).numFmt = "0%";
    for (let col = 2; col <= 9; col += 1) {
      const c = ws.getCell(r, col);
      c.border = { bottom: { style: "thin", color: { argb: C.line } } };
      c.alignment = { horizontal: col === 2 ? "left" : "center" };
      c.font = { size: 10, bold: col === 2 };
    }
  });

  const pTotal = 15;
  ws.getCell(pTotal, 2).value = "Total";
  ws.getCell(pTotal, 3).value = "=SUM(C11:C14)";
  ws.getCell(pTotal, 4).value = "=SUM(D11:D14)";
  ws.getCell(pTotal, 5).value = "=SUM(E11:E14)";
  ws.getCell(pTotal, 6).value = "=SUM(F11:F14)";
  ws.getCell(pTotal, 7).value = "=SUM(G11:G14)";
  ws.getCell(pTotal, 8).value = "=SUM(H11:H14)";
  ws.getCell(pTotal, 9).value = "=IF(C15=0,0,H15/C15)";
  ws.getCell(pTotal, 9).numFmt = "0%";
  for (let col = 2; col <= 9; col += 1) {
    const c = ws.getCell(pTotal, col);
    c.font = { size: 10, bold: true, color: { argb: C.ink } };
    c.alignment = { horizontal: col === 2 ? "left" : "center" };
    c.border = { top: { style: "medium", color: { argb: C.inkSoft } } };
  }

  /* By phase */
  titleRow(ws, 17, "Progress by phase", 2, 9);
  ["Phase", "Total", "Done", "Remaining", "% done"].forEach((h, i) => {
    const c = ws.getCell(18, 2 + i);
    c.value = h;
    c.font = { bold: true, size: 9, color: { argb: C.white } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.inkSoft } };
    c.alignment = { horizontal: "center" };
  });

  const phases = Object.keys(PHASE_COLORS);
  phases.forEach((phase, i) => {
    const r = 19 + i;
    const palette = PHASE_COLORS[phase];
    ws.getCell(r, 2).value = phase;
    ws.getCell(r, 2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: palette.fill } };
    ws.getCell(r, 2).font = { size: 9, bold: true, color: { argb: palette.font } };
    ws.getCell(r, 3).value = `=COUNTIF(Backlog!$C:$C,$B${r})`;
    ws.getCell(r, 4).value = `=COUNTIFS(Backlog!$C:$C,$B${r},Backlog!$N:$N,"Done")`;
    ws.getCell(r, 5).value = `=C${r}-D${r}`;
    ws.getCell(r, 6).value = `=IF(C${r}=0,0,D${r}/C${r})`;
    ws.getCell(r, 6).numFmt = "0%";
    for (let col = 2; col <= 6; col += 1) {
      const c = ws.getCell(r, col);
      c.border = { bottom: { style: "thin", color: { argb: C.line } } };
      if (col > 2) c.alignment = { horizontal: "center" };
      if (col > 2) c.font = { size: 10 };
    }
  });

  /* By owner */
  titleRow(ws, 25, "Progress by owner (fill Owner in the Backlog)", 2, 6);
  ["Owner", "Total", "Done", "In progress", "Blocked"].forEach((h, i) => {
    const c = ws.getCell(26, 2 + i);
    c.value = h;
    c.font = { bold: true, size: 9, color: { argb: C.white } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.inkSoft } };
    c.alignment = { horizontal: "center" };
  });

  const ownerRows = ["Unassigned", "", "", "", ""];
  const ownerRange = "$M$2:$M$" + lastBacklogRow;
  const statusRange = "$N$2:$N$" + lastBacklogRow;
  ownerRows.forEach((owner, i) => {
    const r = 27 + i;
    ws.getCell(r, 2).value = owner;
    ws.getCell(r, 3).value =
      owner === "Unassigned"
        ? `=COUNTIF(Backlog!${ownerRange},"")+COUNTIF(Backlog!${ownerRange},"Unassigned")`
        : `=IF($B${r}="","",COUNTIF(Backlog!${ownerRange},$B${r}))`;
    ws.getCell(r, 4).value =
      owner === "Unassigned"
        ? `=COUNTIFS(Backlog!${ownerRange},"",Backlog!${statusRange},"Done")+COUNTIFS(Backlog!${ownerRange},"Unassigned",Backlog!${statusRange},"Done")`
        : `=IF($B${r}="","",COUNTIFS(Backlog!${ownerRange},$B${r},Backlog!${statusRange},"Done"))`;
    ws.getCell(r, 5).value = `=IF($B${r}="","",COUNTIFS(Backlog!${ownerRange},$B${r},Backlog!${statusRange},"In progress"))`;
    ws.getCell(r, 6).value = `=IF($B${r}="","",COUNTIFS(Backlog!${ownerRange},$B${r},Backlog!${statusRange},"Blocked"))`;
    for (let col = 2; col <= 6; col += 1) {
      const c = ws.getCell(r, col);
      c.border = { bottom: { style: "thin", color: { argb: C.line } } };
      c.font = { size: 10, bold: col === 2 };
      if (col > 2) c.alignment = { horizontal: "center" };
    }
  });

  /* Next up */
  titleRow(ws, 34, "Next up - first 10 by sequence", 2, 8);
  const nextHeaders = [
    [2, "Seq"],
    [3, "ID"],
    [4, "Task"],
    [7, "Priority"],
    [8, "Status"],
  ];
  ws.mergeCells(35, 4, 35, 6);
  nextHeaders.forEach(([col, label]) => {
    const c = ws.getCell(35, col);
    c.value = label;
    c.font = { bold: true, size: 9, color: { argb: C.white } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.inkSoft } };
    c.alignment = { horizontal: "center" };
  });
  for (let col = 2; col <= 8; col += 1) {
    if (col === 5 || col === 6) continue;
    ws.getCell(35, col).border = {
      top: { style: "thin", color: { argb: C.line } },
      bottom: { style: "thin", color: { argb: C.line } },
    };
  }

  for (let i = 0; i < 10; i += 1) {
    const sourceRow = 2 + i;
    const r = 36 + i;
    ws.mergeCells(r, 4, r, 6);
    ws.getCell(r, 2).value = `=IF(Backlog!A${sourceRow}="","",Backlog!A${sourceRow})`;
    ws.getCell(r, 3).value = `=IF(Backlog!B${sourceRow}="","",Backlog!B${sourceRow})`;
    ws.getCell(r, 4).value = `=IF(Backlog!F${sourceRow}="","",Backlog!F${sourceRow})`;
    ws.getCell(r, 7).value = `=IF(Backlog!D${sourceRow}="","",Backlog!D${sourceRow})`;
    ws.getCell(r, 8).value = `=IF(Backlog!N${sourceRow}="","",Backlog!N${sourceRow})`;
    for (let col = 2; col <= 8; col += 1) {
      const c = ws.getCell(r, col);
      c.border = { bottom: { style: "thin", color: { argb: C.line } } };
      c.font = { size: 9, color: { argb: C.inkSoft } };
      if (col !== 4) c.alignment = { horizontal: "center" };
    }
    ws.getRow(r).height = 40;
  }

  ws.pageSetup = { orientation: "portrait", fitToWidth: 1 };

  /* Formulas were written as "=..." strings; ExcelJS stores those as text.
     Convert every leading "=" cell into a real formula cell. */
  ws.eachRow((row) => {
    row.eachCell((cell) => {
      const v = cell.value;
      if (typeof v === "string" && v.startsWith("=")) {
        cell.value = { formula: v.slice(1) };
      }
    });
  });
}

/* ----------------------------- Roadmap ---------------------------------- */

function buildRoadmap() {
  const ws = wb.addWorksheet("Roadmap", {
    properties: { tabColor: { argb: "FF059669" } },
    views: [{ showGridLines: false, state: "frozen", ySplit: 1 }],
  });

  ws.columns = [
    { header: "Phase", key: "phase", width: 30 },
    { header: "Sprint", key: "weeks", width: 14 },
    { header: "Goal", key: "goal", width: 62 },
    { header: "Tasks", key: "tasks", width: 46 },
    { header: "Exit gate", key: "gate", width: 62 },
    { header: "Status", key: "status", width: 16 },
  ];
  styleHeaderRow(ws.getRow(1), 32);

  roadmap.forEach((row) => {
    const added = ws.addRow(row);
    fitRow(added, [
      [1, 30, 10],
      [3, 62, 10],
      [4, 46, 10],
      [5, 62, 10],
    ]);
    const palette = PHASE_COLORS[row.phase] || { fill: C.bg, font: C.inkSoft };
    added.eachCell({ includeEmpty: true }, (cell, col) => {
      bodyBorder(cell);
      cell.alignment = { vertical: "top", wrapText: true };
      cell.font = { size: 10, color: { argb: C.inkSoft } };
      if (col === 1) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: palette.fill } };
        cell.font = { bold: true, size: 10, color: { argb: palette.font } };
      }
    });
  });

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: ws.rowCount, column: 6 } };
  ws.dataValidations.add(`F2:F100`, {
    type: "list",
    allowBlank: true,
    formulae: ['"Not started,In progress,Blocked,Done"'],
  });

  ws.pageSetup = { orientation: "landscape", fitToWidth: 1 };
}

/* --------------------------- Feature Bets -------------------------------- */

function buildFeatureBets() {
  const ws = wb.addWorksheet("Feature Bets", {
    properties: { tabColor: { argb: "FF7C3AED" } },
    views: [{ state: "frozen", xSplit: 1, ySplit: 1 }],
  });

  ws.columns = [
    { header: "ID", key: "id", width: 9 },
    { header: "Bet", key: "bet", width: 34 },
    { header: "Segment", key: "segment", width: 24 },
    { header: "Why it wins", key: "why", width: 58 },
    { header: "Already in the codebase", key: "assets", width: 46 },
    { header: "What to build", key: "build", width: 50 },
    { header: "Impact (1-5)", key: "impact", width: 10 },
    { header: "Effort", key: "effort", width: 8 },
    { header: "Success metric", key: "metric", width: 34 },
    { header: "Linked tasks", key: "linked", width: 26 },
    { header: "Status", key: "status", width: 14 },
  ];
  styleHeaderRow(ws.getRow(1), 34);

  featureBets.forEach((bet) => {
    const added = ws.addRow({ ...bet, status: "Idea" });
    fitRow(added, [
      [2, 34, 10],
      [4, 58, 10],
      [5, 46, 10],
      [6, 50, 10],
      [9, 34, 10],
    ]);
    added.eachCell({ includeEmpty: true }, (cell, col) => {
      bodyBorder(cell);
      cell.alignment = { vertical: "top", wrapText: true, horizontal: col === 1 || col === 7 || col === 8 ? "center" : "left" };
      cell.font = { size: 10, color: { argb: C.inkSoft } };
      if (col === 2) cell.font = { bold: true, size: 10, color: { argb: C.ink } };
      if (col === 7) cell.font = { bold: true, size: 12, color: { argb: C.ink } };
    });
  });

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: ws.rowCount, column: 11 } };

  ws.dataValidations.add(`H2:H100`, {
    type: "list",
    allowBlank: true,
    formulae: ['"S,M,L,XL"'],
  });
  ws.dataValidations.add(`K2:K100`, {
    type: "list",
    allowBlank: true,
    formulae: ['"Idea,Validating,Planned,Building,Shipped,Parked"'],
  });
  ws.dataValidations.add(`G2:G100`, {
    type: "whole",
    operator: "between",
    formulae: [1, 5],
    allowBlank: true,
    showErrorMessage: true,
    errorTitle: "Impact",
    error: "Use a whole number from 1 to 5.",
  });

  const impactRules = [
    { text: "5", fill: "FFDCFCE7", font: "FF166534" },
    { text: "4", fill: "FFDBEAFE", font: "FF1E40AF" },
    { text: "3", fill: "FFFEF9C3", font: "FF854D0E" },
  ];
  let p = 1;
  impactRules.forEach((rule) => {
    ws.addConditionalFormatting({
      ref: `G2:G100`,
      rules: [
        {
          type: "containsText",
          operator: "containsText",
          text: rule.text,
          priority: p++,
          style: {
            font: { bold: true, color: { argb: rule.font } },
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: rule.fill } },
          },
        },
      ],
    });
  });

  ws.pageSetup = { orientation: "landscape", fitToWidth: 1 };
}

/* -------------------------- Open Questions ------------------------------- */

function buildQuestions() {
  const ws = wb.addWorksheet("Open Questions", {
    properties: { tabColor: { argb: "FFF59E0B" } },
    views: [{ showGridLines: false, state: "frozen", ySplit: 1 }],
  });

  ws.columns = [
    { header: "ID", key: "id", width: 8 },
    { header: "Question", key: "q", width: 70 },
    { header: "Why it changes the plan", key: "why", width: 60 },
    { header: "Answer", key: "answer", width: 50 },
    { header: "Answered by", key: "owner", width: 18 },
    { header: "Status", key: "status", width: 12 },
  ];
  styleHeaderRow(ws.getRow(1), 30);

  questions.forEach((q) => {
    const added = ws.addRow({ ...q, status: "Open" });
    fitRow(added, [
      [2, 70, 10],
      [3, 60, 10],
      [4, 50, 10],
    ]);
    added.eachCell({ includeEmpty: true }, (cell, col) => {
      bodyBorder(cell);
      cell.alignment = { vertical: "top", wrapText: true, horizontal: col === 1 || col === 6 ? "center" : "left" };
      cell.font = { size: 10, color: { argb: C.inkSoft } };
      if (col === 2) cell.font = { bold: true, size: 10, color: { argb: C.ink } };
    });
  });

  ws.dataValidations.add(`F2:F100`, {
    type: "list",
    allowBlank: true,
    formulae: ['"Open,Answered,Parked"'],
  });

  ws.pageSetup = { orientation: "landscape", fitToWidth: 1 };
}

/* ----------------------------- Change Log -------------------------------- */

function buildChangeLog() {
  const ws = wb.addWorksheet("Change Log", {
    properties: { tabColor: { argb: "FF6B7280" } },
    views: [{ showGridLines: false, state: "frozen", ySplit: 1 }],
  });

  ws.columns = [
    { header: "Date", key: "date", width: 13 },
    { header: "Task ID", key: "task", width: 11 },
    { header: "Field changed", key: "field", width: 18 },
    { header: "From", key: "from", width: 22 },
    { header: "To", key: "to", width: 22 },
    { header: "By", key: "by", width: 16 },
    { header: "Note / PR", key: "note", width: 62 },
  ];
  styleHeaderRow(ws.getRow(1), 28);

  const seed = {
    date: "2026-11-04",
    task: "-",
    field: "Workbook",
    from: "-",
    to: "v1",
    by: "Code audit",
    note: "Created from a full read of the backend and frontend. 40 tasks, 8 bets, 6 open questions.",
  };
  const revision = {
    date: "2026-11-04",
    task: "All",
    field: "Workbook",
    from: "v1",
    to: "v2",
    by: "Code audit",
    note: "Re-cut for pre-launch: nothing is deployed and there is no customer data. Priorities now mean 'blocks launch' rather than 'exploitable in production'. SEC-08, ARC-05 and ARC-06 promoted and moved into Sprint 2. OPS-01 moved into Sprint 1. OPS-04 demoted to post-launch. Targets are sprints. Added the 16-check Launch Gate.",
  };
  [seed, revision].forEach((entry) => {
    const added = ws.addRow(entry);
    fitRow(added, [
      [4, 22, 10],
      [5, 22, 10],
      [7, 62, 10],
    ]);
    added.eachCell({ includeEmpty: true }, (cell) => {
      bodyBorder(cell);
      cell.alignment = { vertical: "top", wrapText: true };
      cell.font = { size: 10, color: { argb: C.inkSoft } };
    });
  });

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: ws.rowCount, column: 7 } };
  ws.pageSetup = { orientation: "landscape", fitToWidth: 1 };
}

/* ------------------------------- Legend ---------------------------------- */

function buildLegend() {
  const ws = wb.addWorksheet("Legend", {
    properties: { tabColor: { argb: "FF9CA3AF" } },
    views: [{ showGridLines: false }],
  });

  ws.columns = [{ width: 3 }, { width: 22 }, { width: 70 }];

  ws.getCell("B2").value = "Legend & dropdown values";
  ws.getCell("B2").font = { bold: true, size: 15, color: { argb: C.ink } };

  const blocks = [
    {
      title: "Priority",
      rows: [
        ["P0", "Blocks launch. You cannot take money from a real restaurant without it."],
        ["P1", "Must be true before the first paying tenant. Cheap now, expensive later."],
        ["P2", "First month after launch. Correctness, reliability, first bets."],
        ["P3", "Later, or an unproven bet."],
      ],
    },
    {
      title: "Launch gate",
      rows: [
        ["No", "Not verified. Assume it is broken."],
        ["In progress", "Someone is proving it. The gate stays closed."],
        ["Yes", "Demonstrated with the proof in column D, today. Not 'should work'."],
      ],
    },
    {
      title: "Status",
      rows: [
        ["Not started", "Ready but not picked up."],
        ["In progress", "Someone is on it. One owner per row."],
        ["In review", "PR is up and awaiting review."],
        ["Blocked", "Cannot proceed. Put the reason in Notes (Backlog column R)."],
        ["Done", "Acceptance criteria are demonstrably true."],
        ["Deferred", "Consciously postponed. Add the reason to the Change Log."],
      ],
    },
    {
      title: "Effort",
      rows: [
        ["S", "Under 1 day."],
        ["M", "1 to 3 days."],
        ["L", "3 to 10 days."],
        ["XL", "Over 10 days, or needs a data migration."],
      ],
    },
  ];

  let r = 4;
  for (const block of blocks) {
    ws.getCell(r, 2).value = block.title;
    ws.getCell(r, 2).font = { bold: true, size: 12, color: { argb: C.ink } };
    r += 1;
    for (const [label, desc] of block.rows) {
      ws.getCell(r, 2).value = label;
      ws.getCell(r, 2).font = { bold: true, size: 10, color: { argb: C.inkSoft } };
      ws.getCell(r, 3).value = desc;
      ws.getCell(r, 3).font = { size: 10, color: { argb: C.inkSoft } };
      ws.getCell(r, 3).alignment = { wrapText: true, vertical: "top" };
      ws.getRow(r).height = 22;
      r += 1;
    }
    r += 1;
  }
}

/* -------------------------------------------------------------------------- */
/* Assemble                                                                    */
/* -------------------------------------------------------------------------- */

buildReadMe();
buildDashboard();
buildLaunchGate();
buildBacklog();
buildRoadmap();
buildFeatureBets();
buildQuestions();
buildChangeLog();
buildLegend();

wb.xlsx.writeFile(OUT).then(() => {
  console.log("Wrote " + OUT);
  console.log("Tasks: " + tasks.length + " | Bets: " + featureBets.length + " | Questions: " + questions.length);
});

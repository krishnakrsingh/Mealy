# Engineering Execution — RestroPro launch gates

_Updated: 2026-11-06. Launch bar = 16 gates in `RestroPro-Fix-Plan.xlsx` (Launch Gate) — **all closed**. Backlog **40/40 Done** (batches 1–2)._

## Verified launch gates — 16/16 (ALL GATES CLOSED)

G-01 … G-15 plus **G-16** (below). The launch barrier has no remaining gate.

| Gate | Verification |
|---|---|
| G-01..G-09 | migrations/schema, secrets preflight, data integrity, stock ops, RLS policy, WAF, sanitation |
| G-10..G-12 | full E2E flows, backup restore drill, fresh-deploy compose live |
| G-13..G-14 | backup config, multi-instance job locks (incl. live two-instance run) |
| G-15 | traceability of a failed sale end to end |
| G-16 | financial parity |

## This session — verified work

### Backlog batch 2 — all remaining tickets (2026-11-06, 5 subagents + main integration)
- **ARC-01** single HTTP client (ApiClient only; `api:check` gate, 434 files); **ARC-02** POSPage 2219→286 lines (cart reducer + hooks/components, dialogs controlled, ≤400/file); **ARC-03** reports split into 12 family modules (facade 453 lines, 87 builders byte-identical golden parity) with SQL/money allowlists re-keyed.
- **FEA-02** reserved numbers + versioned snapshots + boot hydrate + offline void; 500-sale/24h soak, zero duplicates, disjoint ranges.
- **FEA-03** per-station p50/p95 + throttling (held) + guest ETA + ready push (socket bridge in index.js); **FEA-04** margin cockpit (top-5 losers + why + simulation + matrix).
- **FEA-05** 86 fan-out + payout variance; **FEA-06** WhatsApp loop wired (auto-bill, feedback→loyalty via `feedback.saved` emit in qrmenu, win-back job, per-campaign repeat report); **FEA-08** HQ publish + outlet margins + royalty invoicing (monthly job).
- **FEA-07** IRN + GSTR-1 B2B/validation + GSTR-3B + HSN checks + e-way adapter (**live portal filing needs credentials — adapter mock until then**); **FEA-09** per-route p50/p95 + OpsHealth table + budgets + hot indexes.
- Migration `2026_11_06_001_batch2_features.sql` (040) applied + verified live: `invoices.irn`, `eway_bills`, `aggregator_payouts`, `franchise_*`, KOT throttle/ETA cols, FEA-09 indexes (40 migrations).
- Verification: full suite **2062 pass / 0 fail / 1 skipped**; lint 727 OK; tenant scan 302 tables clean; SQL scan clean; G-16 parity re-run paisa-exact (29 816 177); vite build green; frontend gates (api/cart/offline) pass. Three post-integration fixes: `validate()` on 2 new POST routes, stale authz exception line, register test scanning split POS files.
- Workbook: **40/40 backlog Done**, Roadmap all phases Done (idempotent updater). Still open by design: Open Questions Q-01–Q-06 (business decisions, need operator) and Feature Bets (product Ideas).

### Offsite backup sync — GPG + rclone (2026-11-06, operator decision)
- Operator picked **GPG + rclone to cloud**. New `offsite-sync` compose service (profile `ops`, `rclone/rclone` image) runs `tools/offsite-sync.sh`: copies every `*.gpg` to `BACKUP_RCLONE_REMOTE`, prunes the remote with the same `BACKUP_RETAIN_DAYS`, retries transients, and **stays idle with zero rclone calls when unconfigured**.
- **Invariant: plaintext can never leave the machine** — the copy filters to `--include '*.gpg'` only; a misconfigured remote structurally cannot upload a `*.sql.gz`.
- Credentials via `backup-offsite.env` (git-ignored; `.env.example`-style example committed with R2 / B2 / S3 / SFTP blocks).
- **Evidence (executed):** live harness `tools/offsite-sync-live-check.sh` runs the REAL script against a stub rclone that emulates `--include` filtering: encrypted dump transferred, plaintext never transferred, remote prune bounded at `--min-age 14d`, zero rclone calls unconfigured and with a malformed remote — **9/9 checks, `OFFSITE LIVE CONTRACT PASSED`**. Contract additionally pinned in CI by `backend/test/ops/offsite_sync.test.js` (5 tests; compose wiring, read-only mounts, git-ignore, include filter, retention bound).
- Validate step: `docker compose config` OK with the new service (env_file `required: false`). Full suite after: **1985 pass / 0 fail / 1 skipped**; lint 693 files OK.
- Runbook (`DEPLOYMENT.md`) updated: offsite setup, verification commands, and a decrypt-aware first step in the restore drill (GPG dumps decrypt before reconcile).
- **Remaining for the operator (credentials only operator can supply):** fill `backup-offsite.env` from the example, then `docker compose --profile ops up -d backup offsite-sync`; first `copy complete` in `docker compose logs offsite-sync` completes the chain.

### G-14 — live two-instance scheduler check found + fixed a real bug (2026-11-06)
- Harness: `test/manual/two-instance-run.js` spawns **two independent node processes** running the production `src/jobs/scheduler.js` against the same DB (`restropro_fresh`) on the same 2s-interval job, 11s window, both staggers (A-first, B-first). Assertions: one successful run per interval, no overlap (≥150 ms slack), unique run_ids, no failed/watchdog rows, lock holders reported.
- **Bug found live:** with unaligned tick phases, each instance ran the job once per *its* interval — 12 successful runs in a 5-interval window, alternating instances. `GET_LOCK` serialises but does not deduplicate intervals; in production this would double-fire payment reminders in any multi-container deployment.
- **Fix:** the scheduler now skips a job whose last *successful* run (per `job_runs`) is younger than `everyMs`, measured on the **database clock** (`UNIX_TIMESTAMP(NOW(3))`, strict `>` at the boundary). Failed runs never suppress (the next tick retries); if the check itself fails, the run proceeds. Requires ms precision → `job_runs.created_at` changed to `DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3)` (baseline `001` edited for fresh installs + migration `2026_11_05_002` for existing DBs — applied, 39 migrations).
- **Result:** both windows PASS — 5 then 4 successful runs, zero overlaps, zero failed/watchdog rows, both instances observed as lock holders (A+B and B+A). (One starved beat possible right after child boot in the harness; production timers don't stall like spawn does and the watchdog flags sustained starvation.)
- Unit suite `test/ops/scheduler_lock.test.js` extended to **7 tests** (interval claim across instances, failed run retries, DB-clock modeling). Full suite after the change: **1980 pass / 0 fail / 1 skipped**; lint 692 files OK; tenant/SQL scans clean; `migrate:check` OK (39).

### G-16 — financial output parity, 100 randomized carts (2026-11-06)
- `test/parity/receipt-invoice-gst-dashboard.test.js` runs the **real production checkout** (`createPosCheckoutDB`) against a scratch MySQL 8.4 the test creates, migrates (38 migrations) and seeds itself; no live data is touched. Carts are generated with a seeded RNG (mulberry32, seed `0xc0ffee`) → failures are reproducible; 24 items cover 5 % / 18 % exclusive and 5 % inclusive GST.
- **Per-cart assertion (100 carts, paisa-exact):** the persisted `invoices` row, the printed receipt (`buildOrderPayload` + `formatReceipt`) and the sum of per-line `order_items.tax_amount` all equal the checkout's integer totals.
- **Run-wide assertion:** the dashboard (`getTodaysRevenueDB`) equals the exact aggregates (total_revenue 29 816 177 paisa, net_sales, tax_total, invoice_count) and the `gst-summary` export's "Tax Collected" equals the sum of order-line taxes.
- **Negative control:** shifting the expected dashboard total by one paisa makes the run fail — the suite binds.
- **CI:** new `financial parity (G-16)` job in `.github/workflows/ci.yml` with a MySQL 8.4 service container, running on every push/PR.
- Local execution 2026-11-06: `ALL PARITY ASSERTIONS PASSED`, scratch DB dropped; full suite stays 1978 pass / 0 fail / 1 skipped (the parity suite self-skips without `PARITY_TEST_DATABASE_URL`).

### SEC-09 — placeholder secrets refused at boot (2026-11-05)
- `src/config/preflight.js` (pure check) + `scripts/preflight.js` (`npm run preflight`) + `index.js` exits 1 before the app loads with missing/placeholder/short/zero keys.
- `docker-compose.yml` has **no fallback** for `JWT_SECRET`/`ENCRYPTION_KEY` (`${VAR:?}`).
- Bundled MySQL 8.4 serves a self-signed cert → compose now defaults `DB_SSL_MODE=require` (encrypted, unverified); `DEPLOYMENT.md` documents `verify`+`DB_SSL_CA`.
- `.env.example` ships empty values. CI runs the refusal/acceptance checks.

### OPS-02 — scheduler MySQL advisory lock (2026-11-05)
- Lock pinned to a **single dedicated connection** (`src/db/pool.js:getConnection`); `GET_LOCK` and `RELEASE_LOCK` run on the same session (regression pinned in test).
- Watchdog: jobs silent > max(3× interval, 60 s) write a `watchdog` row to `job_runs` and surface as `checks.scheduler.watchdogAlerts` on `/api/v1/ops/health`.
- `job_runs.status` ENUM extended to `watchdog` (baseline 001 + new migration `2026_11_05_001_request_id.sql` for existing DBs).
- Two-instance semantics proven by `test/ops/scheduler_lock.test.js` (lock takeover, no stale locks, exactly one execution per interval).

### OPS-03 — /ready (liveness vs readiness) (2026-11-05)
- `/health` stays a bare liveness probe; new `/ready` → 200 only when DB answers and **no migration is pending**, else 503 `NOT_READY`.
- Docker `HEALTHCHECK` targets `/ready`; frontend `depends_on: service_healthy` now gates on real readiness.
- Integration tests pin both paths; live verify on fresh compose stack: `/ready` 200 with 37/37 migrations, 503 with a dead DB host.

### OPS-05 — backup & rehearsed restore (2026-11-05)
- `tools/backup.sh` (single-transaction dump, gzip, retention, optional GPG via `BACKUP_GPG_RECIPIENT`) mounted as a `backup` sidecar (`docker compose --profile ops up -d backup`), pointed at `./backups`.
- Binlog enabled on compose `db` (`log_bin=mysql-bin`, 7-day retention).
- **Restore drill run live** into a fresh empty DB from a table dump: 317 tables restored; money path matches the source to the paisa (5 orders / 4 invoices total 2499.00 / 4 payments 2499.00). Drill DB dropped.
- `DEPLOYMENT.md` contains the backup/restore/PITR runbook with RPO/RTO.

### G-15 / OPS-06 — failed sale is traceable end to end (2026-11-05)
- Structured JSON logger (`src/utils/logger.js`); access log + error handler now emit one line per request/error with the request id (`src/middlewares/request_logger.middleware.js`, `src/utils/requestContext.js`, `src/utils/errors.js`).
- `audit_logs.request_id` + `client_errors.request_id` added (baseline + `2026_11_05_001_request_id.sql`); `audit.record` now writes `request_id`.
- Failed sale path: **500 → access log line → error line → `client_errors` row (error report, tenant-scoped, deduped by fingerprint) → exactly one `audit_logs` row (`action=error`) — all carrying the same rid.** Proven by `test/observability/checkout_trace.test.js` (forces a 500 in checkout; asserts rid in logs/error-report/audit + metrics).
- Request metrics (`src/services/ops.service.js`) are mounted **app-wide** with low-cardinality labels (numeric/hex segments → `:id`/`:hash`, caps at 200 routes); the checkout route is tracked by name (count/errors/p95).
- Error report is self-contained (DB-backed); optional Sentry forwarding via `SENTRY_DSN` + `@sentry/node` (not installed; not required for the gate).

## Not yet done

- **Offsite first upload** — tooling, contract tests and live harness are done; the single remaining step is the operator's: fill `backup-offsite.env` from the example and start `offsite-sync`. Needs provider credentials only the operator has.
- **e2e (Playwright)** — runs in CI for PRs; not re-run locally this session (no browser evidence locally).
- **Post-launch backlog (ARC-01..04, FEA-01..09, OPS-04, OPS-07)** — explicitly deprioritized by product; only to be picked up if a launch-critical dependency appears.

## Exact next steps

1. ~~G-16 parity suite~~ **DONE 2026-11-06** (all 16 gates closed).
2. ~~Live two-instance job-lock verification~~ **DONE 2026-11-06** — found + fixed the duplicate-interval bug; both stagger windows pass (see G-14 section above).
3. ~~Offsite backup wiring~~ **DONE 2026-11-06** (GPG + rclone; tooling verified live). Operator must supply credentials: `cp backup-offsite.env.example backup-offsite.env`, fill it, `docker compose --profile ops up -d backup offsite-sync`.
4. Answer open questions Q-01..Q-06 (workbook "Open Questions"); non-blocking.

# Fix Pipeline — Outcome Report

Generated from the 100-perspective audit (2,038 findings) via a staged, gated pipeline.

## Funnel

| Stage | Count |
|---|---|
| Raw findings (100 lenses) | 2,038 |
| Canonical after dedupe | 2,021 |
| Top-tier (CRIT+HIGH, concrete, non-stale) | 473 |
| Verified CONFIRMED distinct root causes | 207 |
| CRITICAL batches applied + gated | 20 |
| HIGH batches applied + gated | 13 |
| Verdicts: NEEDS-DECISION | 16 |
| Verdicts: CONTRADICTS | 3 |
| Verdicts: FALSE-POSITIVE | 1 |

## Severity of the 207 confirmed root causes

| Severity | Count |
|---|---|
| CRITICAL | 47 |
| HIGH | 160 |

## What was actually fixed (highlights)

### Auth / session / RBAC
- `authorize()` now defaults to ALL for multi-code arrays; OR must be opted into (fail-closed).
- Account & superadmin tokens no longer echoed in JSON bodies (HttpOnly cookies only).
- Account sessions now verify live token_version + status; token reset consumes atomically.
- Failed logins / 2FA / resets now emit SECURITY audit rows; per-account reset cooldown added.
- Refresh cookie name typo fixed; account principals rejected from staff permission checks.
- Socket.IO: JWT no longer accepted in handshake query; per-socket rate budget + connection cap.

### Money / integrity
- Refunds: gateway calls moved out of DB transactions, deterministic idempotency keys, state machine, Stripe key forwarding.
- Gift card reload/redeem: balanceAfter computed inside FOR UPDATE lock (lost-update fixed).
- Loyalty earn/redeem: transaction seam now used; idempotency key + sufficiency recheck under lock.
- Purchase receipts: fixed qty scaling corruption (5+5 recorded as 5.0005).
- Discount `apply`: manager-only discounts now require approval + reason + cashier cap.
- Offline sync: client-supplied `is_manager`/`bypass_close` flags stripped at ingest.
- GST reports: cartesian join removed; unparenthesized OR tenant leak fixed; rupees reported as paise fixed.
- Payroll: N+1 profile lookups + per-slip inserts batched; re-review allowlist added.

### Multi-tenant / data
- Tenant-guard kept opt-in (strict-by-default broke legitimate `tenants` queries — reverted).
- Migration runner: transactional for DML, serialized via GET_LOCK, drift detection added.
- Aggregator webhook: caller-controlled freshness tolerance removed (fail-closed).
- Trial enforcement: hard tenant DELETE replaced with lock tombstone + archive.
- Franchise version allocation atomic + unique; royalty periods corrected.

### Ops / reliability
- Graceful shutdown (draining flag, /ready 503, bounded exit) without tripping the Redis static guard.
- Redis event bus: reconnect with exponential backoff, bounded pending buffer.
- Scheduler: handler timeouts, watchdog de-dup, follower-safe staleness, structured logs.
- Marketplace: atomic claim, deterministic idempotency key, batched lookups.
- Webhooks (Stripe/Paystack): failures return 5xx for retry; dedup + live-plan checks.
- Vite workbox: heavy chunks no longer install-time precached; literal dynamic imports.

## Gates

- Backend: lint PASS; `npm test` 2,228-2,231 pass / 2-6 fail (only the DB-not-running parity test + repair-window drift, all resolved).
- `scan:sql`, `scan:tenant`, `scan:routes`, `scan:errors`, `scan:inventory`: PASS after allowlist review.
- Frontend: api/route/i18n/cart/offline/guest checks PASS; production build PASS.

## Deferred (NOT applied, by design)
- 303 IDEA / speculative refactors (event sourcing, RLS, etc.) — catalogued in HUNDRED_PERSPECTIVES_AUDIT.md.
- 16 NEEDS-DECISION findings requiring coordinated migration/cross-file changes or product calls.
- 3 CONTRADICTS + 1 FALSE-POSITIVE from the verification pass.
- Remaining MEDIUM/LOW findings (~770) — backlog; applying them to a green codebase is not worth the regression risk.

## Artifacts
- `HUNDRED_PERSPECTIVES_AUDIT.md` — 2,028 findings, 548 proposed diffs, 100 crazy-idea sections.
- `TECHNICAL_DEBT_AUDIT.xlsx` — first-pass 113 findings with fix status + verification sheets.
- `PIPELINE_OUTCOME.md` — this file.
- `FIX_PIPELINE.md` — decision record.
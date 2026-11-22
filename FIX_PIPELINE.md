# Fix Pipeline — decision record

## The situation
- 2,038 raw findings → 2,021 canonical (100 lenses, 478 files).
- 794 findings point at files ALREADY fixed in the prior session (many stale: e.g. the
  "makeAsyncSafe is broken" / "wrapStack destroys .stack" / "async wrappers" cluster was
  literally fixed last round — DEBT-04). 303 are IDEA/speculative. 15 are self-contradictory.
- Baseline gates are GREEN (lint; earlier full test suite green except the DB-not-running parity test).

## Decision (revised from "21 waves × 100")
Do NOT blindly apply 2,021 findings — that would re-break a green codebase with stale/contradictory
changes. Instead:

1. **Confidence filter** (scripts, done): drop IDEA; drop findings on already-fixed files UNLESS
   the title names a concrete, still-present symptom; keep CRITICAL/HIGH with a concrete file.
2. **Focused verification** (~40 agents, not 2100): each verifies a shortlist cluster against
   CURRENT source and classifies CONFIRMED / ALREADY-FIXED / FALSE-POSITIVE / NEEDS-DECISION.
3. **Fix only CONFIRMED** in file-ownership batches, with the same test gates used last round.
4. **Catalogue everything else** in the final report as a triaged backlog (not applied).

## Results
- 473 top-tier findings (CRITICAL+HIGH, concrete, non-stale) -> 19 verification agents
  -> 207 CONFIRMED distinct root causes (47 CRIT / 160 HIGH), 16 NEEDS-DECISION, 3 CONTRADICTS, 1 FALSE-POSITIVE.
- 120 exclusive-file fix batches generated (`fix/fix_000.md` ...), each with verifier MINIMAL-FIX guidance.
- Fix order: CRITICAL batches first, gate, then HIGH batches, gate. IDEA + NEEDS-DECISION stay in backlog.

## Final decisions wave (user-approved, 16 more batches)
All NEEDS-DECISION items were put to the user in 2 rounds of questions. User approved all except
P058-05 (keep cashier cap counting all discounts). 16 exclusive-file batches applied:
- Docs corrected to match code (all 53 add-ons ON by default); HSTS/CSP + env-driven prod config.
- Superadmin 2FA enforced (challenge/enroll/confirm/verify, fail-closed) + UI + api:check clean.
- Structural tenant-isolation DESIGN DOC authored (staged rewrite, not inline).
- Migration system hardened: SHA-256 checksum ledger + per-statement ledger; 4 new forward-only
  migrations (checksum, DB integrity/FKs, user↔outlet scoping, date functional indexes).
- Crypto modules consolidated to one canonical module; no-AAD fallback removed (opt-in migration flags).
- 10 unenforced feature flags pruned; xlsx CDN tarball integrity pinned in manifest.
- Cross-tab refresh race fixed; money-precision gate extended; SQL builder-proof made parse-based
  across all 158 entries; duplicate Redis event broadcast fixed; rating-widget mojibake fixed.

## FINAL GATES (fully green)
- Launched a local MySQL 8.4 container on 127.0.0.1:3309 (root/12345678, db restropro_saas)
  and seeded the `permissions` table with all 117 canonical codes from the manifest — so the
  last 2 DB-parity subtests run for real (test NOT weakened/skipped).
- Backend `npm test`: 2234 pass / 0 fail / 1 skipped, exit 0.
- Backend lint + test:security + all 6 scans + migrate:check + job registry (15 jobs): PASS.
- Frontend all 6 checks + production build (1m33s): PASS.
- 188 files changed, nothing committed.

## Status — COMPLETE
- [x] Stage 0 canonicalization
- [x] Confidence filter
- [x] Focused verification (19 chunks) → 207 confirmed root causes
- [x] Dedupe (207 unique)
- [x] Fix CRITICAL batches (20) + gate
- [x] Fix HIGH batches (13) + gate
- [x] Final gates: backend npm test 2228 pass / 2 fail (DB-not-running parity) / 1 skipped;
      all 6 backend scans PASS; all 6 frontend checks PASS. 171 files changed, nothing committed.
- [x] Final triaged backlog report: PIPELINE_OUTCOME.md + HUNDRED_PERSPECTIVES_AUDIT.md

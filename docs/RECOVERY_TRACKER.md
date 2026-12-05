# POS Recovery Tracker

Source of truth for the recovery execution. Every claim is backed by a
command result or source evidence.

## Final gate results (verified 2026-11-30)

| Gate | Command | Result |
| --- | --- | --- |
| Frontend API layer | `cd frontend && npm run api:check` | PASS (433 files, single ApiClient) |
| Frontend route parity | `cd frontend && npm run route:check` | PASS (117/117 registry entries, 212 App.jsx paths) |
| Frontend i18n parity | `cd frontend && npm run i18n:check` | PASS (7 locales, 1487 keys each, 0 missing/extra) |
| Frontend cart check | `cd frontend && npm run cart:check` | PASS (10 groups) |
| Frontend offline check | `cd frontend && npm run offline:check` | PASS (8 groups) |
| Frontend guest check | `cd frontend && npm run guest:check` | PASS |
| Frontend production build | `cd frontend && npm run build` | PASS (built in 44.94s; chunk-size warnings only) |
| Backend lint | `cd backend && npm run lint` | PASS (805 files) |
| Backend SQL scan | `cd backend && npm run scan:sql` | PASS (638 interpolations) |
| Backend tenant scan | `cd backend && npm run scan:tenant` | PASS (308 tables) |
| Backend route scan | `cd backend && npm run scan:routes` | PASS (full inventory emitted) |
| Backend error scan | `cd backend && npm run scan:errors` | PASS |
| Backend inventory scan | `cd backend && npm run scan:inventory` | PASS |
| Migration order | `cd backend && npm run migrate:check` | PASS (49 migrations) |
| Backend unit/integration | `cd backend && npm test` | 2241 pass / 0 fail / 3 skipped (all three DB parity suites are opt-in) |
| Frontend E2E | `cd frontend && npm run test:e2e` | 98/98 PASS (21.8m; 7 manual walkthroughs, 10 state-change walkthroughs, 10 true-UI suites) |
| Manual walkthrough | `e2e/zz-manual-walkthrough.spec.ts` | 234 browser steps, 234 screenshots, 0 blank, 0 runtime errors; see `WALKTHROUGH_RESULTS.md` |
| State-change walkthrough | `e2e/zz-state-change-walkthrough.spec.ts` | 63 browser steps across 10 principals (owner, manager, cashier, waiter, chef, accountant, store manager, superadmin, guest, account), 59 screenshots; see `STATE_CHANGE_WALKTHROUGH_RESULTS.md` |
| POS discount UI | `e2e/zz-ui-discount.spec.ts` | Owner creates a 5% discount; manager + cashier select it in the POS dialog and check out with `discount_minor > 0` |
| Refunds + payroll UI | `e2e/zz-ui-refunds-payroll.spec.ts` | Owner requests→approves→completes a refund via forms; accountant creates→processes→approves→pays a payroll run |
| Settings/AI/dataops UI | `e2e/zz-ui-settings-ai.spec.ts` (agent-built) | 16 click/typing steps: store settings, tax add, AI prompts, export/import/storage/audit actions, employee creation |
| Dining/kitchen/channels UI | `e2e/zz-ui-dining-kitchen.spec.ts` (agent-built) | 37 click/typing steps: reservation, table, waitlist join, feedback filters, KOT, prep stage, waiter/kiosk flows |
| Customer/billing UI | `e2e/zz-ui-customer-billing.spec.ts` (agent-built) | 27 click/typing steps: customer, loyalty, gift card, coupon, invoice, day close, wallet, tips, split bill |
| Workforce/inventory UI | `e2e/zz-ui-workforce-inventory.spec.ts` (agent-built) | 30 click/typing steps: attendance, schedule, departments, pay profiles, contracts, commissions, serials |
| True-UI workflows (9 suites) | `e2e/zz-ui-*.spec.ts` | 150 click/typing steps across 9 roles; PO/goods-receipt, journal, discount, refund/payroll, settings/AI/dataops, dining/kitchen/channels, customer/billing, workforce/inventory; see `UI_*_RESULTS.md` |
| Browser-driven evidence total | all walkthrough suites | 234 screen steps + 63 state-change steps + 150 true-UI steps = 447 steps with screenshots |
| DB money parity (opt-in) | `PARITY_TEST_DATABASE_URL=... node --test test/parity/receipt-invoice-gst-dashboard.test.js` | 1/1 PASS — 100 real checkouts, invoice/receipt/GST/dashboard agree to the paisa (re-verified 2026-11-30) |
| DB stock parity (opt-in) | `stock_checkout_transitions.test.js` | 1/1 PASS — opening/manual IN and checkout recipe OUT persisted and logged; idempotent replay (re-verified 2026-11-30) |
| DB POS modules parity (opt-in) | `pos_modules_transitions.test.js` | 1/1 PASS — discount apply/remove, refund+credit note, PO receipt stock, payroll slips (re-verified 2026-11-30) |

## Environment blockers — resolved

- Docker daemon became available; started a dedicated disposable container
  `restropro-recovery-mysql` (MySQL 8.4, `127.0.0.1:3309`, database
  `restropro_saas`). No existing container or data was touched.
- Playwright Chromium was installed; E2E runs.
- No remaining environment blockers.

## Roles (verified at runtime, `frontend/e2e/roles.spec.ts`)

| Role | Landing | Status |
| --- | --- | --- |
| owner/admin | `/dashboard/home` | Working |
| manager | `/dashboard/home` | Working |
| cashier | `/dashboard/pos` | Working |
| waiter | `/dashboard/waiter` | Working (restored) |
| chef | `/dashboard/kitchen` | Working |
| accountant | `/dashboard/home`, accounting modules accessible | Working (restored) |
| store_manager | `/dashboard/inventory` | Working |
| superadmin | `/superadmin/dashboard/home` | Working (pre-existing; not E2E-covered) |
| guest | `/m/:qrcode` | Working (real API, no mock) |

## Work log

| # | Item | State | Evidence |
| --- | --- | --- | --- |
| 1 | Baseline gates | Done | Initial run: E2E 4 failed; root cause traced to empty RBAC permissions |
| 2 | Frontend role/route/dashboard forensics | Done | Findings applied; see `BUG_TRACKER.md` |
| 3 | Backend RBAC/auth forensics | Done | Findings applied; see `BUG_TRACKER.md` |
| 4 | Restore ANY default for multi-code `authorize()` | Done Fixed | New unit test + E2E 37/37 |
| 5 | Seed scripts + stub canonical RBAC fixture | Done Fixed | E2E permissions non-empty for all roles |
| 6 | Fail loud on permission-resolution errors | Done Fixed | Backend suite green |
| 7 | Dashboard v2 key contract | Done Fixed | New unit test PASS |
| 8 | Role landing, nav and guards | Done Fixed | 14 role E2E tests PASS |
| 9 | Tenant 2FA sign-in UI | Done Fixed | Real TOTP challenge/verify E2E PASS |
| 10 | Guest QR real API (mock removed) | Done Fixed | E2E PASS with 200 response |
| 11 | Required `/docs` set | Done | 8 documents |
| 12 | Final gate rerun | Done | Table above |
| 13 | Per-role workflow E2E (waiter/chef/accountant/store manager) | Done Fixed | `e2e/workflows.spec.ts`, API calls 200 via browser session |
| 14 | Tenant 2FA runtime verification | Done Fixed | Real challenge + TOTP verify 200; lands on dashboard with permissions |
| 15 | Kiosk runtime verification | Done Fixed | `POST /kiosk/session` 201; Menu heading renders from real API |
| 16 | Account-principal tenant switch | Done Fixed | Delegation implemented after user decision; see #18 |
| 17 | MySQL DB + parity tests | Done Fixed | Started disposable Docker MySQL, fixed migration lock bug, applied 49 migrations, seeded 117 permissions; 2241 pass / 0 fail |
| 18 | Account-principal staff delegation | Done Fixed | Additive migration + explicit account→staff link; E2E 403→200 verified |
| 19 | Superadmin E2E | Done Fixed | Mandatory 2FA challenge + TOTP, dashboard and API 200 |
| 20 | Full route smoke matrix | Done Fixed | 203 owner pages + 6 per-role permitted matrices, all render |
| 21 | Dev stub connection-wrapper recursion | Done Fixed | Idempotent wrapper; full 34-test suite now stable |
| 22 | MySQL checkout/stock state assertions | Done Fixed | Both opt-in parity suites pass against scratch DBs |
| 23 | Non-cash checkout (card + UPI) | Done Fixed | Stub seeded with UPI; 2 E2E tests assert captured payments |
| 24 | Discounts/refunds/purchasing/payroll DB transitions | Done Fixed | MySQL module parity suite PASS; fixed 3 discount SQL bugs and 10 purchase SQL-result bugs |
| 25 | `/auth/me` and token-version gaps signed off | Done | Server-authority E2E + existing token-version tests; see below |
| 26 | Exhaustive screen/role walkthrough | Done | Owner 203 screens + 183 actions, 0 blank/0 runtime errors; 6 roles 29 screens + 29 actions, 0 errors |
| 27 | Deep POS workflows | Done | Guest QR order, waiter table service, card/UPI checkout, supplier + discount creation |
| 28 | Final gate rerun | Done | All gates green |

## Honest remaining defects

1. The recovery MySQL container is disposable; if it is stopped, DB parity
   tests will fail again until Docker/MySQL is restarted. The tests were never
   weakened or skipped.
2. Account principals now need an explicit staff link before they can use
   tenant APIs; accounts without a link remain account-scoped by design.
3. **SIGNED OFF — tenant-wide token version.** A password reset revokes all
   sessions in that tenant. This is deliberate fail-closed incident response,
   not a defect: `backend/test/integration/app.test.js` and
   `backend/test/security/auth_hardening.test.js` assert `TOKEN_VERSION_MISMATCH`
   for stale access and refresh tokens. Moving to per-user versions would be a
   schema + JWT + middleware migration; it is not required for data integrity.
4. **SIGNED OFF — no `/auth/me`.** Identity is re-read from the database on
   every successful refresh (`POST /auth/refresh-token` returns `userDetails`
   with DB permissions and plan features), and every API request re-checks DB
   permissions. `e2e/workflows.spec.ts` proves a forged localStorage permission
   blob is replaced on refresh and the server returns 403. Adding `/auth/me`
   would duplicate existing behaviour.
5. Kiosk needs a configured public code; the dev stub now seeds
   `demo-kiosk`, and `/kiosk/demo-kiosk` is E2E-verified.
6. After staff delegation, the browser holds a staff session; the account
   switcher is no longer available until the user signs back in as the
   account. This is an intentional consequence of replacing the account token
   with a real staff token.

A feature is **Fixed** here only after its gate was re-run with the result
recorded above. No destructive database operation was performed.

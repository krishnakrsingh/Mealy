# Recovery Plan and Execution Status

Priority order follows the recovery directive. Status is evidence-backed by
`RECOVERY_TRACKER.md` and `BUG_TRACKER.md`.

## P0 — Application availability and shared infrastructure

| Item | Status | Evidence |
| --- | --- | --- |
| Frontend production build | Done | `npm run build` PASS |
| Backend lint + 5 scans + migration order | Done | All PASS |
| Authentication and session | Done | E2E signin + refresh 200 in all role tests |
| Role resolution / permissions on login | Done | Stub seeded with canonical RBAC; fail-loud on resolution errors |
| Post-login redirect | Done | All 7 roles land on their intended workspace (E2E) |
| Layout rendering | Done | Dashboard/nav rendered for all roles (E2E) |

## P1 — Role experiences

| Item | Status | Evidence |
| --- | --- | --- |
| Owner/admin dashboard | Done | E2E: `/dashboard/home`, "Today's Revenue" |
| Manager dashboard + nav | Done | E2E; gateways/accounting nav aligned |
| Cashier POS experience | Done | E2E: `/dashboard/pos`; shift nav aligned |
| Waiter tablet experience | Done | E2E: `/dashboard/waiter`; nav item added |
| Chef/KDS experience | Done | E2E: `/dashboard/kitchen` |
| Accountant accounting module | Done | Guards changed to `accounting.view/manage`; E2E landing + forbidden route |
| Store manager inventory | Done | E2E: `/dashboard/inventory` |
| Superadmin | Done | Mandatory TOTP sign-in E2E; dashboard + API 200 |
| Account principal | Done | Explicit staff delegation; E2E 403→200 |
| Guest QR | Done | Real API E2E (mock removed) |
| Direct URL / unauthorized access | Done | One forbidden direct URL asserted per role |

## P2 — Core POS workflows

| Item | Status |
| --- | --- |
| Cash, card and UPI checkout + token print | Done (E2E: captured payments) |
| POS discount/coupon application UI | Done: selector in checkout dialog, server repricing, per-role click/typing E2E |
| Orders, inventory, reports, kitchen screens | Done (E2E smoke) |
| Discounts/day-close permission correctness | Done (gates + 3 SQL defects corrected; MySQL parity PASS) |
| Money/inventory integrity | Pre-existing transaction/idempotency tests remain green |

## P3 — Supporting functionality

| Item | Status |
| --- | --- |
| Tenant 2FA sign-in flow | Done: real challenge + TOTP E2E PASS |
| `/waiter`, `/kiosk/:code` public terminals | Done: routes restored; kiosk session E2E PASS |
| Full route smoke matrix | Done: owner 203 pages + 6 role matrices PASS |
| MySQL checkout/stock state | Done: 100-cart money parity + stock transition suites PASS |
| Refunds/returns, supplier purchasing, payroll | Done: MySQL module parity PASS (credit note, PO receipt stock, paid slip) |
| i18n parity after new UI keys | PASS (7 locales) |
| Dashboard v2 widgets | Fixed key contract + regression test |

## P4 — Quality and maintainability

| Item | Status |
| --- | --- |
| Regression tests for authorization mode | Added (`backend/test/security/authorize_mode.test.js`) |
| Regression test for dashboard payload keys | Added (`backend/test/core/dashboard_v2_payload.test.js`) |
| Role E2E coverage | Added (14 tests) |
| Docs | This `/docs` set |

## Remaining blockers (require external action or a product decision)

1. DB parity tests depend on the disposable `restropro-recovery-mysql`
   container staying up; restart it with the documented command if needed.
2. Account principals need an explicit staff link (now implemented); an
   unlinked account remains account-scoped by design. After delegation the
   browser holds a staff session, so returning to account mode requires a new
   account sign-in.
3. Tenant-wide token-version bump on a single user's password reset is the
   existing security design; changing it to per-user versions is a schema +
   JWT + middleware migration, not a safe in-place repair.
4. No `GET /auth/me`; identity is rehydrated from localStorage and
   `/auth/refresh-token`. Adding it is a contract change, deferred.

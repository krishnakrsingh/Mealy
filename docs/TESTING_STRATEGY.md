# Testing Strategy and Results

## Gate suite (run after each repair group)

| Gate | Command | Result at recovery completion |
| --- | --- | --- |
| Frontend API layer | `cd frontend && npm run api:check` | PASS (433 files) |
| Frontend route parity | `cd frontend && npm run route:check` | PASS (117/117 registry, 212 App.jsx paths) |
| Frontend i18n parity | `cd frontend && npm run i18n:check` | PASS (7 locales, 1487 keys each) |
| Frontend cart/offline/guest checks | `npm run cart:check`, `offline:check`, `guest:check` | Available in `package.json`; run in CI |
| Frontend production build | `cd frontend && npm run build` | PASS |
| Backend lint | `cd backend && npm run lint` | PASS (805 files) |
| Backend SQL/tenant/routes/errors/inventory scans | `npm run scan:*` | PASS |
| Migration order | `cd backend && npm run migrate:check` | PASS (49 migrations) |
| Backend unit/integration | `cd backend && npm test` | 2241 pass / 0 fail / 3 skipped (opt-in DB suites) |
| E2E | `cd frontend && npm run test:e2e` | 98/98 PASS (21.8m) |
| True-UI workflows (9 suites) | `zz-ui-*.spec.ts` | 150 click/typing steps across 9 roles (owner, manager, cashier, waiter, chef, accountant, store manager, superadmin, guest); 150 screenshots; see `UI_*_RESULTS.md` |
| Manual walkthrough | `zz-manual-walkthrough.spec.ts` | 234 steps / 234 screenshots, 0 blank, 0 runtime errors |
| Screen sweep | `route-matrix.spec.ts` | 203 owner screens + 29 role screens: 0 blank, 0 runtime errors |
| Interaction sweep | `feature-interactions.spec.ts` | 183 owner actions + 29 role actions: 0 blank, 0 runtime errors |
| DB money parity (opt-in) | receipt-invoice-gst-dashboard.test.js with PARITY_TEST_DATABASE_URL | PASS — 100 checkouts |
| DB stock parity (opt-in) | stock_checkout_transitions.test.js with PARITY_TEST_DATABASE_URL | PASS — stock + logs + idempotency |
| DB POS modules parity (opt-in) | pos_modules_transitions.test.js | PASS — discounts, refunds, purchasing, payroll |

## Role-based verification matrix

`frontend/e2e/roles.spec.ts` (14 tests) runs the real Express app with the
in-memory DB and canonical RBAC fixture:

| Role | Landing asserted | Permissions asserted | Nav link asserted | Forbidden URL rejected |
| --- | --- | --- | --- | --- |
| owner/admin | `/dashboard/home` | yes | `/dashboard/home` | `/superadmin/dashboard/home` |
| manager | `/dashboard/home` | yes | `/dashboard/home` | accounting |
| cashier | `/dashboard/pos` | yes | `/dashboard/pos` | accounting |
| waiter | `/dashboard/waiter` | yes | `/dashboard/waiter` | `/dashboard/home` |
| chef | `/dashboard/kitchen` | yes | `/dashboard/kitchen` | `/dashboard/home` |
| accountant | `/dashboard/home` | yes | `/dashboard/home` | `/dashboard/pos` |
| store manager | `/dashboard/inventory` | yes | `/dashboard/inventory` | accounting |

Workflow coverage (`smoke.spec.ts`, `guest-offline.spec.ts`,
`workflows.spec.ts`): demo sign-in, POS cash checkout with token print,
orders/inventory/reports/kitchen screens, public QR menu via the real API,
offline POS banner, plus per-role workflows:

- waiter: `GET /waiter/bootstrap` 200 and the tablet screen renders;
- chef: `GET /kot` 200 and KDS renders;
- accountant: `GET /accounting/accounts` 200 and Chart of Accounts renders;
- store manager: `GET /inventory` 200 and stock rows render;
- tenant 2FA: password challenge shows the code form (no cached user), then a
  real TOTP verification returns 200 and lands on a populated dashboard;
- kiosk: `POST /kiosk/session` 201 and `/kiosk/demo-kiosk` renders its menu;
- account principal: `/orders` 403 with an account session, then 200 after
  explicit staff link and tenant switch mint a delegated staff session;
- superadmin: mandatory TOTP step reaches `/superadmin/dashboard/home` and its
  dashboard API returns 200;
- card and UPI checkout as cashier: captured payments with the correct
  `method_type`;
- server authority: a forged localStorage permission blob cannot unlock the
  accounting API (403) and is replaced by the DB-backed refresh;
- route matrix: `route-matrix.spec.ts` derives all paths from `App.jsx` at
  runtime — an owner pass covers 203 pages, plus permitted-route passes for
  manager, cashier, waiter, chef, accountant and store manager; all passes
  assert no uncaught `pageerror`.
- interaction matrix: `feature-interactions.spec.ts` opens every screen and
  clicks a primary non-destructive action (183/203 owner screens and all 29
  role-permitted screens), asserting no blank result and no runtime error.
- guest QR: add item → cart → checkout → place order → confirmation, with the
  real `/qrmenu/.../place-order` response asserted.
- waiter: open table check → add item → send to kitchen, asserting real API
  responses.
- settings/data entry: create a supplier and a discount through their forms.
- manual walkthrough: `zz-manual-walkthrough.spec.ts` visits every screen for
  the owner and each role's permitted screens, fills every visible field,
  clicks every safe action, captures a screenshot and writes a step record.
  Results are in `docs/WALKTHROUGH_RESULTS.md` with 234 screenshots under
  `frontend/test-results/walkthrough/`.
- state-change walkthrough: `zz-state-change-walkthrough.spec.ts` creates real
  records in the disposable stub and drives refunds (request→approve→complete),
  discount apply/remove/delete, supplier + purchase-order receive, payroll
  create→process→approve→pay, and destructive delete verification. Ten
  principals are covered (owner, manager, cashier, waiter, chef, accountant,
  store manager, superadmin, guest and account), 63 steps total, with results
  in `docs/STATE_CHANGE_WALKTHROUGH_RESULTS.md`.
- true-UI click/typing suites (9 specs): `zz-ui-workflows`,
  `zz-ui-remaining`, `zz-ui-discount`, `zz-ui-refunds-payroll`,
  `zz-ui-settings-ai`, `zz-ui-dining-kitchen`, `zz-ui-customer-billing` and
  `zz-ui-workforce-inventory` drive the actual React forms with Playwright
  `fill`/`selectOption`/`click`, one screenshot per step and a JSON step
  record per role under `frontend/test-results/ui-*/` — 150 steps / 150
  screenshots, summarised in the corresponding `docs/UI_*_RESULTS.md`.

### Honest UI limitations

- POS discount application is now a real UI control in the checkout dialog;
  owner/manager/cashier click/typing tests verify `discount_minor > 0` on the
  server response. Manual discount apply/remove on an *existing* order remains
  API-only (`zz-state-change-walkthrough.spec.ts`).
- A few read-only diagnostic `fetch` probes log server state in
  `zz-ui-remaining.spec.ts`; no business state change in the UI specs is made
  through `fetch`.

The two DB parity suites create and drop their OWN scratch databases; they are
opt-in because CI may not provide MySQL. Run them with:

```bash
cd backend
PARITY_TEST_DATABASE_URL=mysql://root:12345678@127.0.0.1:3309/restropro_saas \
  node --test test/parity/receipt-invoice-gst-dashboard.test.js
PARITY_TEST_DATABASE_URL=mysql://root:12345678@127.0.0.1:3309/restropro_saas \
  node --test test/parity/stock_checkout_transitions.test.js
PARITY_TEST_DATABASE_URL=mysql://root:12345678@127.0.0.1:3309/restropro_saas \
  node --test test/parity/pos_modules_transitions.test.js
```

### Signed-off contract gaps

- `/auth/me`: not needed — refresh rehydrates DB identity, and the backend
  re-authorizes every request. Verified by the forged-permission E2E.
- Tenant-wide token version on password reset: intentional fail-closed policy,
  covered by `test/integration/app.test.js` and
  `test/security/auth_hardening.test.js`.

## Regression tests added during recovery

- `backend/test/security/authorize_mode.test.js` — multi-code `authorize()`
  defaults to ANY; ALL only by explicit opt-in.
- `backend/test/core/dashboard_v2_payload.test.js` — v2 payload keys match the
  SPA's camelCase contract.
- `frontend/e2e/roles.spec.ts` — per-role landing, permissions, nav and
  unauthorized direct access.
- `backend/test/core/migration_lock_contract.test.js` — locks in the mysql2
  result destructuring fix so migrations cannot silently stop applying.

## Known coverage gaps

- All DB parity tests require the disposable `restropro-recovery-mysql`
  container to be running; they were not weakened or skipped. With it running,
  `permission_parity.test.js` passes in the normal `npm test` run.
- Kiosk/2FA/delegation coverage runs against the stub's seeded `demo-kiosk`,
  `2fa@demo.test` and `account@demo.test`; no API responses are mocked.

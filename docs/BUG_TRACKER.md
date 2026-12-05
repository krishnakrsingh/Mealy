# Bug Tracker — Confirmed Defects, Root Causes, Fixes, Verification

| # | Defect | Root cause | Fix | Verification |
| --- | --- | --- | --- | --- |
| 1 | Every non-owner role 403s on multi-permission endpoints | HEAD `rbac-merge` changed `authorize()` default for multi-code lists from ANY to ALL; no route call site was migrated. Route arrays are alternatives. | Restored ANY default in `backend/src/middlewares/auth.middleware.js`; explicit `{mode:"ALL"}` sites untouched. | New `authorize_mode.test.js`; backend suite 2241 pass; 14 role E2E pass |
| 2 | Valid login could yield `permissions: []` and an empty `/dashboard/profile` | `getEffectivePermissions(...).catch(() => [])` in signin/refresh/2FA swallowed DB failures | Removed the catch; failures now surface instead of minting a permissionless session | Backend suite green; E2E shows non-empty permissions for every role |
| 3 | `npm run seed:roles` crashed / created permissionless demo users | `seed-all-roles.js` imported removed `SCOPES` from `user.config.js` and never wrote `role_permissions` | Uses canonical `PLAN_FEATURES`; calls `roleService.seedDefaultRoles()` | `node -e` import check; role E2E resolves real permissions |
| 4 | `npm run seed:dev` created an admin with no role | Same removed `SCOPES` import; no `user_roles` grant | Uses `PLAN_FEATURES`, seeds roles and grants owner | `node -e` import check; lint PASS |
| 5 | Login landed on `/dashboard/profile` in stub/dev | Stub had no RBAC tables, so all users resolved zero permissions | Seeded canonical `permissions`/`roles`/`role_permissions`/`user_roles` in `scripts/stub/db.js` and answered the JOINs | E2E: all roles land correctly |
| 6 | All dashboard v2 widgets empty | Backend emitted `RevenueVsTarget`, SPA destructures `revenueVsTarget` | `buildDashboardV2Payload()` now emits camelCase | New `dashboard_v2_payload.test.js` PASS |
| 7 | Waiter landed in cashier POS; no waiter nav | `routeHelper.js` had no waiter branch; `Navbar.jsx` had no waiter item | Added waiter branch and nav item (reservations.manage gate) | E2E waiter: `/dashboard/waiter` + link |
| 8 | Accountant could not open any accounting page | Frontend guard/nav used `[settings.view, billing.view]`; backend allows `accounting.view/manage` | Aligned App.jsx + Navbar.jsx guards to accounting codes | E2E accountant landing; route check PASS |
| 9 | Manager saw "Gateways" that led to `/no-access` | Nav used `settings.view`; route requires `gateways.view/manage` | Nav scope aligned | E2E manager; route check PASS |
| 10 | Cashier saw "Shift" that led to `/no-access` | Nav used `pos.access`; route requires shift management codes | Nav scope aligned | E2E cashier; route check PASS |
| 11 | `/waiter` link and `/kiosk` were dead routes | Public terminal routes were lost in the feature-area refactor | Added `/waiter`, `/kiosk`, `/kiosk/:code` | Route check PASS (212 paths) |
| 12 | `/dashboard` bypassed `/dashboard/home` guard | Index rendered DashboardPage without `DASHBOARD_VIEW` | Index now always redirects to the guarded target | E2E home roles + forbidden URL tests |
| 13 | 2FA challenge cached as a completed login | `LoginPage` ignored `requiresTwoFactor`; partial user had no permissions | Added challenge UI and `verifyTwoFactorLogin()` controller; i18n keys added to 7 locales | Code-level; build + i18n PASS (runtime needs 2FA tenant) |
| 14 | `ProfilePage` crashed when localStorage user was missing | Unguarded destructuring | Redirect to `/login` when no user | Build PASS |
| 15 | Day-close: read required execute permission, execute required settings view | Reversed gates in `day-close.routes.js` | Execute now requires `BILLING_DAY_CLOSE_EXECUTE` | Backend suite + static scans PASS |
| 16 | Discounts: cashier could not apply, settings viewer could mutate programs | Reversed/over-broad gates in `discounts.routes.js` | Split read/apply/manage gates explicitly | Backend suite + static scans PASS |
| 17 | Guest QR E2E used a `page.route` fixture | Stub discarded `guest_sessions` inserts and lacked guest-visible menu fields | Stub now stores sessions and seeds guest-visible categories/items | Real API returns 200; guest E2E mock removed and PASS |
| 18 | E2E could not run (missing browser) | Playwright Chromium not installed locally | Installed browser binaries | Full E2E 37/37 PASS |
| 19 | Tenant 2FA sign-in was code-fixed but unverified | No 2FA-enabled test principal | Seeded `2fa@demo.test` with a canonical encrypted TOTP secret in the stub; added real challenge/TOTP E2E | `POST /two-factor/verify-login` 200; dashboard populated with permissions |
| 20 | Kiosk route was registered but never executed | No seeded kiosk/session fixtures in the stub | Seeded `demo-kiosk` channel setting and kiosk-session storage | `POST /kiosk/session` 201; Menu heading visible |
| 21 | Migrations never applied on a fresh database | `mysql2` query resolves `[rows, fields]`; `const [lock] = await query(...)` took the rows array, so `acquired` was always undefined and every run reported "locked elsewhere" | Destructure the row from the rows array for both advisory locks in `backend/src/db/migrate.js` | Applied 49 migrations to a fresh container; `permissions` table seeded with 117 codes; DB parity tests pass |
| 22 | Account principals got 403 on all tenant staff APIs | `authorize()` rejects account tokens by design; `account_tenants` had no staff-user link | Additive migration adds `account_tenants.staff_username`; explicit account→staff link by an account admin; switching tenant mints a real staff session whose permissions come from the staff user's DB roles | E2E: `/orders` 403 as account, 200 after link + switch as `manager@demo.test` |
| 23 | Store manager's attendance page was blocked | Frontend guard/nav used `[settings.view, reports.view]` while the role has `staff.attendance.*` | Aligned guard and nav to `STAFF_ATTENDANCE_VIEW/MANAGE` | Route matrix: 4/4 store-manager pages render |
| 24 | Long E2E runs crashed sign-in with 500 | Dev stub's refresh-token connection shim re-wrapped the reused pooled connection on every checkout → `RangeError: Maximum call stack size exceeded` | Added an idempotency flag to the shim | Full 34-test E2E suite passes in one run (previously 24/34) |
| 25 | Full route coverage was unverified | Only a handful of pages were exercised | Added runtime-derived route matrix (owner 203 pages + 6 role matrices); fixed booking route context and async render timing in the test | 7/7 route-matrix tests pass |
| 26 | Checkout/stock state not verified against MySQL | Existing parity suite was opt-in and no stock-transition suite existed | Ran the 100-cart parity suite; added `stock_checkout_transitions.test.js` with isolated scratch DBs | Both suites PASS against the recovery MySQL |
| 27 | Discount creation/apply broke on MySQL | INSERT had 25 columns but 24 placeholders; `loadOrderLines` selected non-existent `menu_items.category_id`; order discount total UPDATE omitted `tenant_id` | Fixed all three SQL defects in `discount.service.js` | MySQL module parity: discount apply/remove PASS; source-level regression test added |
| 28 | Purchase-order transitions and goods receipt failed | Ten mysql2 `conn.query()` results were used directly instead of destructuring `[rows, fields]`, so locked rows had `status === undefined` | Fixed all result destructuring in `purchase.service.js` | MySQL module parity: draft→pending→approved→ordered→received and stock 0→5 PASS |
| 29 | Non-cash checkout untested; UPI absent from stub | Stub seeded only Cash/Card | Seeded UPI payment type/method; added card + UPI checkout E2E | 2/2 tests PASS with `status=captured` and correct `method_type` |
| 30 | Remaining POS modules had no DB-state verification | Stub discards writes for refunds, POs, payroll and discounts | Added `pos_modules_transitions.test.js` (isolated scratch DB) and a source-level regression test | 1/1 parity PASS: refund + credit note, PO receipt, payroll slip paid |
| 31 | Guest QR order placement failed | Frontend sent `customer:{name:null,phone:null}` (422), and the stub discarded `qr_orders` writes so read-back was null | Omit empty customer fields; persist generic inserts and answer guest-order reads in the stub | 1/1 E2E PASS: add → cart → order → confirmation |
| 32 | Waiter table service failed | Stub had no served menu mapping, and stored orders with POS-specific positional fields, so checks read back as null/invalid | Seed served menu + mappings; map inserted columns by name; handle literal `created`/`pending` values | 1/1 E2E PASS: open check → add item → send to kitchen |
| 33 | Exhaustive screen/role coverage missing | Only sampled pages were verified | Added runtime-derived route + interaction matrices with page-error capture for owner and 6 roles | 203 screens/183 actions (owner) + 29/29 (roles), 0 errors |
| 34 | Stock-movements page crashed | `type.toLowerCase()` on a non-string log field | Use `String(type ?? "").toLowerCase()` in `InventoryLogsPage.jsx` | Manual walkthrough: 0 runtime errors on all 234 steps |
| 35 | Reservation page crashed on Add with no customer | `state.customer.phone` dereferenced a null customer | Optional chaining `state.customer?.phone` | Manual walkthrough (manager + waiter): 0 runtime errors |
| 36 | State-changing browser flows failed in the stub | Missing persistence for refunds/PO/payroll rows, literal-value column offsets, soft-delete and FOR UPDATE reads | Extended stub persistence and status/update/delete handling; bulk order-item storage | State-change walkthrough: 63/63 steps PASS across 10 principals |
| 37 | Journal detail page rendered no actions | `JournalEntryPage` read an `id` prop App.jsx never passes; route params are not automatic props | Added `useParams()` fallback in `JournalEntryPage.jsx` | True-UI journal create→submit→post PASS with screenshots |
| 38 | Journal list API crashed | `placeholders` was already a joined string but `.join()` was called again | Removed the extra `.join()`, added reviewed SQL allowlist entry | Backend 2241 tests + SQL scan PASS |
| 39 | POS had no way to apply a discount/coupon | Checkout dialog exposed only tender radios; backend already accepted `discount_ids` | Added discount selector to checkout dialog and pass `discount_ids` to server-side repricing | Click/typing E2E: owner creates discount; manager + cashier check out with `discount_minor > 0` |
| 40 | Payroll run detail navigation was wrong | `PayrollRunsPage` pushed `/payroll/runs/:id` while the registered route is `/dashboard/workforce/payroll/:id` | Corrected the navigate target | True-UI payroll run create→process→approve→pay PASS |
| 41 | Payroll run list always empty in the stub | Stub's `id = ?` matcher also matched `tenant_id = ?`, filtering runs by tenant id | Tightened matcher to `where id = ?` / `where pr.id = ?` | Payroll UI list renders the created run |
| 42 | Flaky support-access expiry assertion | Test compared two different `Date.now()` readings around a 1-hour clamp | Bracket the call with before/after timestamps and assert an interval (agent fix) | Target test passed 5/5 consecutive runs |
| 43 | Platform screens rendered raw i18n keys | `usePlatformTranslation()` fallback table is prefixed `platform.*` but screens call `t("storage.setQuota")` | Fall back to the prefixed key when the unprefixed lookup misses | UI dataops spec asserts `storage.setQuota` is not rendered |
| 44 | Manual discount leaked into the next order | POS success reset cleared `selectedPaymentType` but not `selectedDiscountId` | Clear `selectedDiscountId` in both checkout success resets | UI discount spec re-opens checkout and asserts the selector is empty |
| 45 | Waitlist join always returned 422 | Form had no email input but sent `email: ""`; `.optional()` does not skip empty strings | Omit empty email from the form payload and accept falsy optional email server-side | Dining/kitchen UI spec asserts the waitlist join response is 2xx |
| 46 | Tip pool distribution returned 500 after a successful write | Event payload dereferenced `result.distribution.id` from a re-read that can be empty | Emit the INSERT id directly (falling back to the re-read id) | Backend suite PASS; billing UI step records 2xx |
| 47 | Active contract "Edit" button silently expired it | Detail action labelled `common.edit` but called `activate()` which sets status to expired | Label the action `contracts.expire` for active contracts (`common.apply` otherwise) | Workforce/inventory UI spec + i18n parity gate |
| 48 | Refund approve/complete targeted the wrong row in the shared stub | Generic SELECT ignored `WHERE id = ?`, so `lockRows()` returned the first refund; status update matched `tenant_id` via `params.some()` | Added a `payment_refunds` SELECT branch honouring the id predicate and derived the WHERE id from the statement's trailing parameter (same fix for journal entries) | Interacting specs 15/15 PASS; approve now returns 200 for our own refund |

| 49 | Dead dashboard URLs rendered a silently blank page | No catch-all route under `/dashboard` | Added `<Route path="*" element={<NotFoundPage/>} />` + a `NotFoundPage` component; route-matrix excludes `*`; route-parity still 117/117 | `zz-ui-notfound-api.spec.ts`: wallet/loyalty/gift-cards/invoices + unknown URL all render "Page not found" |
| 50 | `GET /api/v1/loyalty/customers` returned 400 on page load | `lookupGuest` threw `SEARCH_REQUIRED` with no search term | Return `{ data: [] }` when no `search` query is provided | `zz-ui-notfound-api.spec.ts`: `/loyalty/customers` → 200 |
| 51 | `GET /api/v1/coupons/redemptions?coupon_id=0` returned 422 | `isInt({min:1})` rejected `coupon_id=0`; string `"0"` truthy mapped to `0` | Validation `min:0`; controller maps non-positive → `null`; `isInt` skipped for falsy | `zz-ui-notfound-api.spec.ts`: `?coupon_id=0` → 200 |
| 52 | Split-bill preview green-lit a nonexistent invoice | `previewSplit` didn't verify invoice existence; final POST then 404'd | Optional `invoice_id` on `/splits/preview`; verify invoice exists + not a credit note; SplitBillPage sends `invoice_id` | `zz-ui-notfound-api.spec.ts`: preview for missing invoice → 404 |
| 53 | Webhook exemption line drifted after adding a validation field | Adding `body("invoice_id")` shifted `POST /webhook/:gateway` by one line | Updated `authz.test.js` exemption keys `payments.routes.js:391` → `:392` | `authz.test.js` passes; backend suite green |

### Reported, deliberately not changed in this cycle

None.

## Open / not changed

- Tenant-wide token-version bump on password reset: existing design, changing
  it requires a coordinated migration.
- No `GET /auth/me`: identity still comes from localStorage + refresh.
- After staff delegation the account session token is replaced by a staff
  token; re-entering account mode requires signing in as the account again.
- DB parity tests require the disposable `restropro-recovery-mysql` container
  to be running (they are not weakened or skipped).


## UI breakage sweep (goal: fix every broken page)

Automated DOM scan across all registered routes + four parallel read-only
subagent audits (dining/kitchen, inventory/billing, workforce/customer,
pos/settings/analytics) plus repeated manual re-scans. After fixes:

- **Raw rendered i18n keys**: previously `transfers.status_undefined`,
  `locations.type_undefined`, `stock_count.status_undefined`,
  `dining.tables.status_undefined` on 4 pages ? **0 found** (guard undefined
  `status`/`type`, render `�`). `i18n:check` 7 locales clean.
- **Stray invalid attribute**: `text-restro-text` on a `<div>` (PosDialogsCheckout)
  ? moved into `className`. React warning gone.
- **Horizontal overflow `scrollWidth > innerWidth`**: previously
  `/dashboard/kitchen/print-templates`, `/dashboard/kitchen/printers` ?
  removed harmful `lg:min-w-96` + added `max-w-full`. **0 document overflow**.
- `/dashboard/analytics/notification-templates` wide table is inside
  `overflow-x-auto` (scrollable); rendered `order.paid`/`order.ready` tokens
  are legitimate event names, not broken i18n. `ops-health` event names too.
- **Console**: no uncaught `pageerror` on any page. Residual `console.error`
  noise: a `404` resource-load message and React `key` warnings on a few pages
  (logged, not fatal); React `value`-without-`onChange` read-only-field
  warning on POS + `text-restro-text` non-boolean (latter fixed).

Evidence scans saved in session; full E2E re-run after fixes.
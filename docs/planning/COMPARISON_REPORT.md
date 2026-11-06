# RestroPro — Detailed Comparison: Old Initial Version vs Current Build

_Date: 2026-11-06 · Method: per-file hashed diff + route/table/page/auth inventories by four parallel analysis passes (endpoints, schema, frontend, auth/ops). "Old" = `archive/old-initial-version/{backend,frontend}.zip` (82 + 177 files). Counts exclude `node_modules`._

## 1. Headline deltas

| Dimension | Old | Current | Δ |
|---|---|---|---|
| Backend `src/` files | 65 | 486 | **+421 files (+146k lines added)** |
| Frontend `src/` files | 138 | 460 | **+322 files (+69k lines)** |
| API endpoints (definitions) | 155 | 1,274 | **+1,119 (8.2×)** — GET 60→519, POST 68→520, PUT 6→75, PATCH 5→55, DELETE 16→102 |
| Route files / services / controllers | 17 / 17 / 17 | 113 / 206 / 90+ | +96 route files, +189 services |
| Frontend `<Route>` | 62 | 224 | +162 routes |
| Frontend view files | 60 | 251 (216 pages) | +191 |
| DB tables | 33 (dump) | **321 unique / 302 tenant-owned** | **+288 tables** |
| Migrations | 1 | 41 | tracked chain, fresh-boot proven |
| Tests | 0 files | 217 files | **2084 pass / 0 fail / 1 skip** |
| Scheduler jobs | 0 | 15 registered | recurring journals, batch expiry, win-back, royalty, trial, etc. |
| CI | none | 8 jobs (backend, parity, frontend, security, migration-order, quality, e2e, docker) | gates added |

**Deletions: 0 in `src/`** (backend + frontend). Every legacy file still exists; growth is purely additive. The old dump is archived, not migrated over.

## 2. Backend endpoints — where the +1,119 live

17 legacy prefixes are **identical paths** (155 → 166 endpoints, +11 only: `POST /pos/checkout`, `POST /pos/void/order/:id`, `POST /pos/void/order-item/:id`, KDS analytics, WhatsApp bill, QR session/quote). **96 new mount prefixes (1,108 endpoints)** are entirely new domains:

| Group | Prefixes (new endpoints) |
|---|---|
| Billing & payments | `accounting` **75**, `payments` 33, `gst` 29, `discounts` 16, `gateways` 14, `coupons` 9, `contracts` 14, `cash-sessions` 6, `shifts` 5, `day-close` 4, `closing-cycles` 7, `number-policies` 7, `commissions` 9, `deposits` 4, `held-orders` 7, `bundles` 6, `bar-tabs` 7, `pos-profiles` 6, `expenses` 6 |
| Guest & loyalty | `guest` 29, `loyalty` 32, `wallet` 5, `customer-accounts` 24, `delivery` 30, `consents` 4, `display` 3, `public-receipt` 1, `public-menu` 4 |
| Kitchen & printing | `kot` 12, `stations` 9, `prep-stages` 12, `print-jobs` 16, `printers` 9, `print-templates` 7, `kitchen-messages` 4, `labels` 7, `central-kitchen` 8, `buffet` 10, `bar` 11, `production` 5 |
| Procurement ext. | `procurement` 42, `suppliers` 15, `purchase-orders` 20, `stock-transfers` 8, `locations` 7, `requisitions` 9, `quotations` 6, `serials` 7, `cost-changes` 4 |
| Workforce | `employees` 19, `attendance` 14, `schedule` 13, `leave` 13, `payroll` 20, `staff-meals` 6 |
| Sync/ops/platform | `sync` 6, `branch-sync` 3, `ops` 6, `integrations` 8, `ai` 28, `audit` 3, `feature-flags` 6, `outlets` 14, `roles` 15, `staff-invites` 7, `account-identity` 13, `setup-wizard` 6, `two-factor` 8, `licence` 5, `storage-quota` 6, `tenant-data` 6, `support` 12, `agency` 12, `client-errors` 9, `announcements` 7, `dashboard-layout` 3 |
| Dining ops | `tables` 26, `floors` 6, `waitlist` 8, `reservations-v2` 22, `covers` 6, `waiter` 11, `kiosk` 6, `token-board` 3, `qr-sheet` 5, `menus` 15, `branding` 4 |
| Comms/data | `notifications` 16, `campaigns` 10, `report-subscriptions` 6, `email-templates` 10, `social` 10, `marketplace` 20, `imports` 10, `exports` 6, `files` 16 |

## 3. Database — 33 → 321 tables

- Old: 33-table `restropro_saas.sql` dump (orders, invoices, menu, inventory, customers, qr_orders, tenants, users…).
- New: **321 unique tables (302 tenant-owned, 19 platform)** derived from 41 migrations. Biggest areas: billing/payments/accounting/GST **56**, platform/SaaS **44**, inventory/procurement **39**, guest/QR/customer/channels **27**, workforce **22**, sync/AI/import **24**, notifications/analytics **19**, kitchen/printing **15**, loyalty/delivery **12**, dining **8** + ops/growth **22**. All 33 dump tables re-created in `000_legacy_core` (nothing dropped); +288 layered on top. 8 migrations are ALTER-only (request-id, job-runs ms, public takeaway…); 1 duplicate `split_groups` (harmless).

## 4. Frontend — 60 → 251 views, 62 → 224 routes

- All 17 `views/features/*` areas are new: accounting 20 views/18 pages, inventory 22/20, dining 17/16, workforce 17/16, billing 15/13, platform 14/10, customer 11/9, payments 8/7, analytics 7/6, channels 5, dataops 9/7, kitchen 9/8, ai 8/7, offline 3, guest 4, ui 3.
- Root diff: **+3 pages only** (`KioskPage`, `WaiterPage`, `TakeawayOrderPage`); every old view still exists. Marketing site (7 routes) exists as code but is **unmounted** in `App.jsx` (orphan — known wart).
- Route growth: +140 dashboard children, +10 guest/public routes, +10 customer portal/display, +2 settings children. Zero routes removed or re-guarded.
- Structural: POSPage **2219→286 lines** (cart reducer + hooks/components), single `ApiClient` gate, offline infrastructure (IndexedDB/outbox/reserved numbers), PWA, guest i18n namespace.

## 5. Roles & flows — model unchanged, surface 5×

**Roles/SCOPES values are byte-identical** (`admin`, `user`; 22 scopes). `authorize()` call sites went **103 → 510** across 17 → 113 route files. Guards (PrivateRoute / ScopeProtectedRoute / SuperAdminProtectedRoute) unchanged; new surface is purely additive:

| Role | Old routes | New routes |
|---|---|---|
| Public guest | 18 | 38 (+10: takeaway ×2, status/history/call-waiter/checkout, booking/reservation ×4, portal/display ×10) |
| Staff (tenant) | 31 | 173 (all 140 new feature children scope-gated; +6 unscoped: profile/devices/support/two-factor etc.) |
| Superadmin | 13 | 13 (identical) |

**New user flows that did not exist:** QR dine-in order→track→pay→WhatsApp→loyalty→win-back; public takeaway ordering with pickup slots (no table); kiosk self-order; counter takeaway board (name/phone/pickup/ETA); offline selling + reconcile; KOT with throttling + guest ETA; margin cockpit answers; aggregator 86 + payout variance; franchise publish + royalties; IRN/GSTR/e-way; AI assistant + anomaly + imports; day-close/shifts/cash sessions; multi-outlet + floor/table groups + waitlist; email/social/campaign notifications.

## 6. Auth, jobs, tests, deps

- **JWT:** old untyped access/refresh → **typed audiences** (`access`/`refresh`/`2fa`, `typ` enforced); legacy tokens rejected.
- **Middleware:** + 2FA-pending rejection, tenant existence + token-version revocation, per-tenant rate limiting, idle-timeout touch, tenant async context, refresh rotation with expiry, claim-based `isSuperAdmin` (was username lookup), plan-aware `authorize()`.
- **2FA:** absent → TOTP (`otplib`) + recovery codes + challenge tokens.
- **Scheduler:** absent → `jobs/scheduler.js` + **15 jobs** (recurring-journals, batch-expiry, win-back, royalty, trial, import workers, social publish, reservation reminders, marketplace retry, report digests, closing-cycle, clockout, cover lapse, guest expiry, AI anomaly).
- **Tests/CI:** 0 → 217 files, Node built-in runner, 8 CI jobs incl. G-16 parity (MySQL service) + security gates + Playwright e2e.
- **Deps Δ:** added `otplib`, `qrcode`, `bcryptjs`; removed native `bcrypt`, `crypto` shim, `morgan`, `paystack`, `rotating-file-stream`; nodemailer ^6→^10.

## 7. What was hardened in place (47 changed backend files)

Server-priced checkout (client totals ignored), server-side recipe stock deduction, full-balance payment enforcement, discount manager approval, per-tenant usernames, tenant-scoping scanner (302 tables), fail-fast secrets preflight, single-session advisory locks + duplicate-interval suppression, request-id traceability, per-sale audit. G-01–G-16 all proven with executed evidence.

## 8. Honest remainders

Live external proof still needs operator keys/hardware (Twilio WhatsApp, gateways, aggregator accounts, GST portal, printers/scanners); the unmounted marketing router + unrouted `ImportMapping/ImportReview` components are known warts; pickup slots are generated (3h window), not a staff-configured timetable.

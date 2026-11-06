# RestroPro — Detailed Comparison: Old Initial Version vs Current Build

_Date: 2026-11-06 · Method: per-file hashed diff + route/table/page/auth inventories. "Old" = `archive/old-initial-version/{backend,frontend}.zip` (`restropro-saas-backend-main` + `restropro-saas-frontend-main`, extracted to temp OUTSIDE repo). Counts exclude `node_modules`. Endpoint = one `router.get/post/put/patch/delete(` call on non-commented lines in `src/routes/*.js`. Table = one `CREATE TABLE` name in SQL. Test file = one `*.test.js` under `backend/test/`. Route = one `<Route` occurrence (App.jsx unless noted)._

## 1. Headline deltas (exact, counted)

| Dimension | Old | Current | Δ |
|---|---|---|---|
| Backend `src/` files | 65 | 486 | +421 files, 0 deleted |
| Frontend `src/` files | 138 | 460 | +322 files, 0 deleted |
| Backend route files (`*.routes.js`) | 17 | 113 (+ `registry.js` = 114 files in `src/routes/`) | +96 |
| Backend services (`src/services/**`) | 17 | 217 | +200 |
| Backend controllers (`src/controllers/*.js`) | 17 | 123 | +106 |
| API endpoints (definitions, comments excluded) | 153 | 1,263 | +1,110 (8.3×) |
| Frontend `<Route` in `src/App.jsx` | 63 | 226 | +163 |
| Frontend `<Route` total codebase | 63 | 240 | +177 (226 App + 7 Marketing + 7 DataOps, latter 2 unmounted) |
| Frontend `src/views/**` files | 60 | 297 | +237 |
| Frontend `*Page*` in `src/views/**` | 53 | 217 | +164 |
| Frontend `*Page*` in `src/**` | 54 | 219 | +165 |
| DB tables | 33 (`restropro_saas.sql`) | 321 unique / 302 tenant-owned (via `test/security/_schema.js` `loadTenantTables()`) | +288 tables, 19 platform, 302 tenant |
| Migrations (`backend/migrations/*.sql`) | 1 dump | 41 | tracked chain |
| Tests (`*.test.js`) | 0 | 217 | 2085 tests: 2084 pass / 0 fail / 1 skip (verified 2026-11-06) |
| Scheduler jobs (`.register(`) | 0 | 15 | listed §6 |
| CI jobs (`.github/workflows/ci.yml`) | 0 | 8 | listed §6 |

**Deletions: 0 in `src/`** (backend + frontend). Hash diff: backend 47 changed + 18 identical out of 65 legacy files; frontend 59 changed + 79 identical out of 138. Growth is purely additive. Old dump archived at `archive/legacy-schema/restropro_saas.sql`, zips at `archive/old-initial-version/`.

## 2. Backend endpoints — per-method and per-file

Per-method: Old GET 59, POST 67, PUT 6, PATCH 5, DELETE 16 (total 153). New GET 516, POST 517, PUT 75, PATCH 54, DELETE 101 (total 1,263). `auth.routes.js:17-18` holds 2 commented legacy endpoints (excluded in both counts).

### 2a. Old per-file (17 files, 153 total)

| Route file | Total | GET | POST | PUT | PATCH | DELETE |
|---|---|---|---|---|---|---|
| auth.routes.js | 13 | — | — | — | — | — |
| customer.routes.js | 8 | — | — | — | — | — |
| dashboard.routes.js | 1 | — | — | — | — | — |
| feedback.routes.js | 3 | — | — | — | — | — |
| inventory.routes.js | 7 | — | — | — | — | — |
| invoice.routes.js | 4 | — | — | — | — | — |
| kitchen.routes.js | 2 | — | — | — | — | — |
| menu_item.routes.js | 22 | — | — | — | — | — |
| orders.routes.js | 8 | — | — | — | — | — |
| plans.routes.js | 13 | — | — | — | — | — |
| pos.routes.js | 10 | — | — | — | — | — |
| qrmenu.routes.js | 3 | — | — | — | — | — |
| reports.routes.js | 2 | — | — | — | — | — |
| reservation.routes.js | 7 | — | — | — | — | — |
| settings.routes.js | 27 | — | — | — | — | — |
| superadmin.routes.js | 17 | — | — | — | — | — |
| user.routes.js | 6 | — | — | — | — | — |

Old per-method breakdown above is authoritative (GET 59 / POST 67 / PUT 6 / PATCH 5 / DELETE 16). Same 17 filenames in new tree sum to 166 (+13): `auth.routes.js` 13 (same), `customer.routes.js` 8 (same), `dashboard.routes.js` 1 (same), `feedback.routes.js` 3 (same), `inventory.routes.js` 7 (same), `invoice.routes.js` 5 (+1), `kitchen.routes.js` 5 (+3: `/kds/analytics`, `/kds/tally`), `menu_item.routes.js` 22 (same), `orders.routes.js` 8 (same), `plans.routes.js` 13 (same), `pos.routes.js` 13 (+3: `POST /pos/checkout`, `POST /pos/void/order/:id`, `POST /pos/void/order-item/:id`), `qrmenu.routes.js` 6 (+3: session/quote), `reports.routes.js` 2 (same), `reservation.routes.js` 7 (same), `settings.routes.js` 27 (same), `superadmin.routes.js` 17 (same), `user.routes.js` 6 (same).

### 2b. New per-file (113 `*.routes.js` + `registry.js` = 1,263 total)

| Route file | Total | GET | POST | PUT | PATCH | DELETE |
|---|---|---|---|---|---|---|
| account-identity.routes.js | 13 | 4 | 8 | 1 | 0 | 0 |
| accounting.routes.js | 75 | 37 | 29 | 0 | 3 | 6 |
| agency.routes.js | 12 | 5 | 5 | 1 | 0 | 1 |
| ai.routes.js | 28 | 12 | 14 | 1 | 0 | 1 |
| announcements.routes.js | 7 | 3 | 3 | 0 | 0 | 1 |
| attendance.routes.js | 14 | 5 | 8 | 0 | 1 | 0 |
| audit.routes.js | 3 | 3 | 0 | 0 | 0 | 0 |
| auth.routes.js | 13 | 2 | 11 | 0 | 0 | 0 |
| bar-tabs.routes.js | 7 | 2 | 5 | 0 | 0 | 0 |
| bar.routes.js | 11 | 5 | 6 | 0 | 0 | 0 |
| branch-sync.routes.js | 3 | 2 | 1 | 0 | 0 | 0 |
| branding.routes.js | 4 | 2 | 0 | 1 | 0 | 1 |
| buffet.routes.js | 10 | 5 | 4 | 1 | 0 | 0 |
| bundles.routes.js | 6 | 2 | 2 | 1 | 0 | 1 |
| campaigns.routes.js | 10 | 5 | 3 | 1 | 0 | 1 |
| cash-sessions.routes.js | 6 | 3 | 3 | 0 | 0 | 0 |
| central-kitchen.routes.js | 8 | 4 | 4 | 0 | 0 | 0 |
| client-errors.routes.js | 9 | 4 | 3 | 0 | 2 | 0 |
| closing-cycles.routes.js | 7 | 3 | 3 | 1 | 0 | 0 |
| commissions.routes.js | 9 | 3 | 5 | 0 | 1 | 0 |
| consents.routes.js | 4 | 2 | 0 | 1 | 0 | 1 |
| contracts.routes.js | 14 | 7 | 4 | 2 | 0 | 1 |
| cost-changes.routes.js | 4 | 3 | 1 | 0 | 0 | 0 |
| coupons.routes.js | 9 | 4 | 3 | 0 | 1 | 1 |
| covers.routes.js | 6 | 3 | 3 | 0 | 0 | 0 |
| customer-accounts.routes.js | 24 | 9 | 11 | 0 | 1 | 3 |
| customer.routes.js | 8 | 4 | 3 | 0 | 0 | 1 |
| dashboard-layout.routes.js | 3 | 1 | 0 | 1 | 0 | 1 |
| dashboard.routes.js | 1 | 1 | 0 | 0 | 0 | 0 |
| day-close.routes.js | 4 | 3 | 1 | 0 | 0 | 0 |
| delivery.routes.js | 30 | 13 | 9 | 3 | 2 | 3 |
| deposits.routes.js | 4 | 1 | 3 | 0 | 0 | 0 |
| discounts.routes.js | 16 | 5 | 4 | 0 | 3 | 4 |
| display.routes.js | 3 | 2 | 1 | 0 | 0 | 0 |
| email-templates.routes.js | 10 | 3 | 3 | 1 | 1 | 2 |
| employees.routes.js | 19 | 7 | 5 | 0 | 4 | 3 |
| expenses.routes.js | 6 | 3 | 1 | 0 | 1 | 1 |
| exports.routes.js | 6 | 6 | 0 | 0 | 0 | 0 |
| feature-flags.routes.js | 6 | 4 | 1 | 1 | 0 | 0 |
| feedback.routes.js | 3 | 3 | 0 | 0 | 0 | 0 |
| files.routes.js | 16 | 7 | 3 | 0 | 4 | 2 |
| floors.routes.js | 6 | 2 | 1 | 2 | 0 | 1 |
| gateways.routes.js | 7 | 2 | 3 | 1 | 0 | 1 |
| gst.routes.js | 29 | 11 | 12 | 0 | 4 | 2 |
| guest.routes.js | 29 | 6 | 18 | 2 | 2 | 1 |
| held-orders.routes.js | 7 | 3 | 2 | 1 | 0 | 1 |
| imports.routes.js | 10 | 5 | 5 | 0 | 0 | 0 |
| integrations.routes.js | 8 | 4 | 3 | 1 | 0 | 0 |
| inventory.routes.js | 7 | 3 | 1 | 1 | 1 | 1 |
| invoice.routes.js | 5 | 3 | 2 | 0 | 0 | 0 |
| kiosk.routes.js | 6 | 1 | 4 | 1 | 0 | 0 |
| kitchen-messages.routes.js | 4 | 2 | 2 | 0 | 0 | 0 |
| kitchen.routes.js | 5 | 4 | 1 | 0 | 0 | 0 |
| kot.routes.js | 12 | 6 | 4 | 1 | 1 | 0 |
| labels.routes.js | 7 | 2 | 3 | 1 | 0 | 1 |
| leave.routes.js | 13 | 5 | 6 | 0 | 1 | 1 |
| licence.routes.js | 5 | 2 | 2 | 1 | 0 | 0 |
| locations.routes.js | 7 | 4 | 1 | 1 | 0 | 1 |
| loyalty.routes.js | 32 | 13 | 12 | 5 | 0 | 2 |
| marketplace.routes.js | 20 | 7 | 10 | 2 | 0 | 1 |
| menu_item.routes.js | 22 | 7 | 9 | 1 | 1 | 4 |
| menus.routes.js | 15 | 7 | 2 | 1 | 3 | 2 |
| notifications.routes.js | 16 | 7 | 4 | 2 | 0 | 3 |
| number-policies.routes.js | 7 | 4 | 1 | 0 | 1 | 1 |
| ops.routes.js | 6 | 5 | 1 | 0 | 0 | 0 |
| orders.routes.js | 8 | 2 | 6 | 0 | 0 | 0 |
| outlets.routes.js | 14 | 5 | 5 | 1 | 2 | 1 |
| payments.routes.js | 33 | 12 | 17 | 1 | 1 | 2 |
| payroll.routes.js | 20 | 8 | 10 | 0 | 1 | 1 |
| plans.routes.js | 13 | 5 | 4 | 2 | 0 | 2 |
| pos-profiles.routes.js | 6 | 3 | 1 | 0 | 1 | 1 |
| pos.routes.js | 13 | 3 | 8 | 0 | 1 | 1 |
| prep-stages.routes.js | 12 | 4 | 4 | 3 | 0 | 1 |
| print-jobs.routes.js | 16 | 6 | 8 | 0 | 0 | 2 |
| print-templates.routes.js | 7 | 2 | 3 | 1 | 0 | 1 |
| printers.routes.js | 9 | 4 | 3 | 1 | 0 | 1 |
| procurement.routes.js | 42 | 16 | 19 | 5 | 0 | 2 |
| production.routes.js | 5 | 3 | 2 | 0 | 0 | 0 |
| public-menu.routes.js | 4 | 3 | 0 | 1 | 0 | 0 |
| public-receipt.routes.js | 1 | 1 | 0 | 0 | 0 | 0 |
| purchase-orders.routes.js | 20 | 5 | 11 | 2 | 0 | 2 |
| qr-sheet.routes.js | 5 | 4 | 1 | 0 | 0 | 0 |
| qrmenu.routes.js | 6 | 2 | 4 | 0 | 0 | 0 |
| quotations.routes.js | 6 | 3 | 3 | 0 | 0 | 0 |
| registry.js | 0 | 0 | 0 | 0 | 0 | 0 |
| report-subscriptions.routes.js | 6 | 2 | 2 | 1 | 0 | 1 |
| reports.routes.js | 2 | 2 | 0 | 0 | 0 | 0 |
| requisitions.routes.js | 9 | 4 | 5 | 0 | 0 | 0 |
| reservation.routes.js | 7 | 3 | 3 | 0 | 0 | 1 |
| reservations-v2.routes.js | 21 | 9 | 11 | 1 | 0 | 0 |
| roles.routes.js | 15 | 7 | 3 | 3 | 0 | 2 |
| schedule.routes.js | 13 | 3 | 4 | 0 | 3 | 3 |
| serials.routes.js | 7 | 2 | 5 | 0 | 0 | 0 |
| settings.routes.js | 27 | 8 | 14 | 0 | 1 | 4 |
| setup-wizard.routes.js | 6 | 1 | 4 | 0 | 0 | 1 |
| shifts.routes.js | 5 | 3 | 2 | 0 | 0 | 0 |
| social.routes.js | 10 | 3 | 3 | 0 | 2 | 2 |
| staff-invites.routes.js | 7 | 3 | 4 | 0 | 0 | 0 |
| staff-meals.routes.js | 6 | 3 | 3 | 0 | 0 | 0 |
| stations.routes.js | 9 | 3 | 2 | 2 | 0 | 2 |
| stock-transfers.routes.js | 8 | 2 | 4 | 1 | 0 | 1 |
| storage-quota.routes.js | 6 | 3 | 2 | 1 | 0 | 0 |
| superadmin.routes.js | 17 | 9 | 4 | 2 | 1 | 1 |
| suppliers.routes.js | 15 | 7 | 4 | 2 | 0 | 2 |
| support.routes.js | 12 | 5 | 5 | 0 | 1 | 1 |
| sync.routes.js | 6 | 2 | 4 | 0 | 0 | 0 |
| tables.routes.js | 26 | 6 | 12 | 3 | 1 | 4 |
| tenant-data.routes.js | 6 | 3 | 3 | 0 | 0 | 0 |
| token-board.routes.js | 3 | 2 | 1 | 0 | 0 | 0 |
| two-factor.routes.js | 8 | 2 | 5 | 1 | 0 | 0 |
| user.routes.js | 6 | 2 | 3 | 0 | 0 | 1 |
| waiter.routes.js | 11 | 6 | 4 | 0 | 1 | 0 |
| waitlist.routes.js | 8 | 2 | 6 | 0 | 0 | 0 |
| wallet.routes.js | 5 | 1 | 4 | 0 | 0 | 0 |

### 2c. Per-mount-prefix table (17 static in `src/app.js` + 96 in `src/routes/registry.js`)

| Mount prefix | Route file | Endpoints |
|---|---|---|
| /api/v1/auth | auth.routes.js | 13 |
| /api/v1/settings | settings.routes.js | 27 |
| /api/v1/customers | customer.routes.js | 8 |
| /api/v1/reservations (legacy) | reservation.routes.js | 7 |
| /api/v1/users | user.routes.js | 6 |
| /api/v1/menu-items | menu_item.routes.js | 22 |
| /api/v1/pos | pos.routes.js | 13 |
| /api/v1/kitchen | kitchen.routes.js | 5 |
| /api/v1/orders | orders.routes.js | 8 |
| /api/v1/invoices | invoice.routes.js | 5 |
| /api/v1/dashboard | dashboard.routes.js | 1 |
| /api/v1/reports | reports.routes.js | 2 |
| /api/v1/qrmenu | qrmenu.routes.js | 6 |
| /api/v1/feedback | feedback.routes.js | 3 |
| /api/v1/superadmin | superadmin.routes.js | 17 |
| /api/v1/inventory | inventory.routes.js | 7 |
| /api/v1/plans | plans.routes.js | 13 |
| /api/v1/outlets | outlets.routes.js | 14 |
| /api/v1/roles | roles.routes.js | 15 |
| /api/v1/feature-flags | feature-flags.routes.js | 6 |
| /api/v1/staff-invites | staff-invites.routes.js | 7 |
| /api/v1/audit | audit.routes.js | 3 |
| /api/v1/guest | guest.routes.js | 29 |
| /api/v1/discounts | discounts.routes.js | 16 |
| /api/v1/coupons | coupons.routes.js | 9 |
| /api/v1/payments | payments.routes.js | 33 |
| /api/v1/gateways | gateways.routes.js | 7 |
| /api/v1/pos-profiles | pos-profiles.routes.js | 6 |
| /api/v1/email-templates | email-templates.routes.js | 10 |
| /api/v1/social | social.routes.js | 10 |
| /api/v1/cash-sessions | cash-sessions.routes.js | 6 |
| /api/v1/shifts | shifts.routes.js | 5 |
| /api/v1/day-close | day-close.routes.js | 4 |
| /api/v1/gst | gst.routes.js | 29 |
| /api/v1/number-policies | number-policies.routes.js | 7 |
| /api/v1/closing-cycles | closing-cycles.routes.js | 7 |
| /api/v1/commissions | commissions.routes.js | 9 |
| /api/v1/contracts | contracts.routes.js | 14 |
| /api/v1/covers | covers.routes.js | 6 |
| /api/v1/deposits | deposits.routes.js | 4 |
| /api/v1/held-orders | held-orders.routes.js | 7 |
| /api/v1/bundles | bundles.routes.js | 6 |
| /api/v1/consents | consents.routes.js | 4 |
| /api/v1/bar-tabs | bar-tabs.routes.js | 7 |
| /api/v1/staff-meals | staff-meals.routes.js | 6 |
| /api/v1/stations | stations.routes.js | 9 |
| /api/v1/kot | kot.routes.js | 12 |
| /api/v1/print-jobs | print-jobs.routes.js | 16 |
| /api/v1/printers | printers.routes.js | 9 |
| /api/v1/print-templates | print-templates.routes.js | 7 |
| /api/v1/prep-stages | prep-stages.routes.js | 12 |
| /api/v1/kitchen-messages | kitchen-messages.routes.js | 4 |
| /api/v1/labels | labels.routes.js | 7 |
| /api/v1/suppliers | suppliers.routes.js | 15 |
| /api/v1/purchase-orders | purchase-orders.routes.js | 20 |
| /api/v1/stock-transfers | stock-transfers.routes.js | 8 |
| /api/v1/locations | locations.routes.js | 7 |
| /api/v1/inventory/procurement | procurement.routes.js | 42 |
| /api/v1/inventory/cost-changes | cost-changes.routes.js | 4 |
| /api/v1/serials | serials.routes.js | 7 |
| /api/v1/production | production.routes.js | 5 |
| /api/v1/buffet | buffet.routes.js | 10 |
| /api/v1/bar | bar.routes.js | 11 |
| /api/v1/requisitions | requisitions.routes.js | 9 |
| /api/v1/quotations | quotations.routes.js | 6 |
| /api/v1/central-kitchen | central-kitchen.routes.js | 8 |
| /api/v1/employees | employees.routes.js | 19 |
| /api/v1/attendance | attendance.routes.js | 14 |
| /api/v1/schedule | schedule.routes.js | 13 |
| /api/v1/leave | leave.routes.js | 13 |
| /api/v1/payroll | payroll.routes.js | 20 |
| /api/v1/floors | floors.routes.js | 6 |
| /api/v1/tables | tables.routes.js | 26 |
| /api/v1/reservations (v2 file) | reservations-v2.routes.js | 21 |
| /api/v1/waitlist | waitlist.routes.js | 8 |
| /api/v1/loyalty | loyalty.routes.js | 32 |
| /api/v1/delivery | delivery.routes.js | 30 |
| /api/v1/notifications | notifications.routes.js | 16 |
| /api/v1/campaigns | campaigns.routes.js | 10 |
| /api/v1/report-subscriptions | report-subscriptions.routes.js | 6 |
| /api/v1/ops | ops.routes.js | 6 |
| /api/v1/integrations | integrations.routes.js | 8 |
| /api/v1/accounting | accounting.routes.js | 75 |
| /api/v1/expenses | expenses.routes.js | 6 |
| /api/v1/ai | ai.routes.js | 28 |
| /api/v1/sync | sync.routes.js | 6 |
| /api/v1/branch-sync | branch-sync.routes.js | 3 |
| /api/v1/menus | menus.routes.js | 15 |
| /api/v1/kiosk | kiosk.routes.js | 6 |
| /api/v1/waiter | waiter.routes.js | 11 |
| /api/v1/branding | branding.routes.js | 4 |
| /api/v1/imports | imports.routes.js | 10 |
| /api/v1/exports | exports.routes.js | 6 |
| /api/v1/files | files.routes.js | 16 |
| /api/v1/tenant-data | tenant-data.routes.js | 6 |
| /api/v1/customer-accounts | customer-accounts.routes.js | 24 |
| /api/v1/wallet | wallet.routes.js | 5 |
| /api/v1/display | display.routes.js | 3 |
| /api/v1/public-receipt | public-receipt.routes.js | 1 |
| /api/v1/marketplace | marketplace.routes.js | 20 |
| /api/v1/qr-sheet | qr-sheet.routes.js | 5 |
| /api/v1/token-board | token-board.routes.js | 3 |
| /api/v1/public-menu | public-menu.routes.js | 4 |
| /api/v1/account-identity | account-identity.routes.js | 13 |
| /api/v1/setup-wizard | setup-wizard.routes.js | 6 |
| /api/v1/storage-quota | storage-quota.routes.js | 6 |
| /api/v1/support | support.routes.js | 12 |
| /api/v1/announcements | announcements.routes.js | 7 |
| /api/v1/agency | agency.routes.js | 12 |
| /api/v1/client-errors | client-errors.routes.js | 9 |
| /api/v1/two-factor | two-factor.routes.js | 8 |
| /api/v1/platform/licence | licence.routes.js | 5 |
| /api/v1/dashboard-layout | dashboard-layout.routes.js | 3 |

## 3. Database — 33 → 321 tables

- Old (33, `restropro_saas.sql` `CREATE TABLE`): categories, customers, exchange_rates, feedbacks, inventory_items, inventory_logs, invoice_sequences, invoices, menu_item_addons, menu_item_recipes, menu_item_variants, menu_items, order_items, orders, payment_gateways, payment_types, plan_prices, plans, print_settings, printer_configs, qr_order_items, qr_orders, refresh_tokens, reservations, reset_password_tokens, store_details, store_tables, subscription_history, superadmins, taxes, tenants, token_sequences, users.
- New (321 unique `CREATE TABLE` across 41 migrations; 302 tenant-owned via `test/security/_schema.js:loadTenantTables()`, 19 platform: `account_email_verifications`, `account_password_resets`, `account_sessions`, `accounts`, `agents`, `announcements`, `exchange_rates`, `feature_flags`, `job_runs`, `payment_gateways`, `permissions`, `plan_prices`, `plans`, `reset_password_tokens`, `role_permissions`, `roles`, `storage_quotas`, `superadmins`, `tenants`). Migrations (41): `2026_10_22_000_legacy_core.sql` … `2026_10_22_036_payment_method_bridge.sql`, `2026_11_05_000_created_by_username.sql`, `2026_11_05_001_request_id.sql`, `2026_11_05_002_job_runs_created_at_ms.sql`, `2026_11_06_001_batch2_features.sql`, `2026_11_06_002_public_takeaway.sql`. All 33 dump tables re-created in `000_legacy_core`; +288 layered on top. 8 ALTER-only migrations (request-id, job-runs ms, public takeaway, etc.); 1 duplicate `split_groups` (harmless).
- Full tenant-owned list (302, `loadTenantTables()`): account_mapping, account_tenants, accounting_audit, accounting_periods, agent_tenants, aggregator_integrations, aggregator_payouts, aggregator_webhook_events, ai_anomalies, ai_conversations, ai_import_staged, ai_messages, ai_provider_profiles, ai_tenant_settings, ai_usage_daily, ai_usage_log, ai_usage_monthly, ai_warnings, announcement_dismissals, announcement_targets, attendance_adjustments, attendance_breaks, attendance_entries, audit_logs, auto_close_runs, bank_accounts, bank_statement_imports, bank_transactions, bar_count_lines, bar_counts, bar_tab_items, bar_tabs, bill_series, branch_changes, branch_sync_cursors, brand_settings, budget_items, budgets, buffet_menu_items, buffet_menus, buffet_sessions, bug_reports, business_days, campaign_recipients, campaigns, carry_forward_balances, cash_session_balances, cash_session_movements, cash_sessions, categories, central_batch_items, central_batch_transfers, central_kitchen_batches, central_transfer_items, channel_settings, chart_of_accounts, client_errors, closing_cycle_config, closing_cycles, commission_entries, commission_payout_items, commission_payouts, commission_rates, cost_centers, cost_change_log, coupon_redemptions, coupons, couriers, cover_redemptions, covers, customer_account_sessions, customer_account_tokens, customer_accounts, customer_consents, customer_credit_transactions, customer_favourites, customer_login_attempts, customer_visits, customers, delivery_banners, delivery_orders, delivery_tracking_events, delivery_zones, departments, discount_approvals, discount_conditions, discount_reasons, discount_targets, discounts, dish_stage_routes, dish_station_routes, display_now_serving, email_templates, employee_shifts, employees, eway_bills, expenses, feedbacks, files, fiscal_years, floor_waiters, floors, franchise_agreements, franchise_publish, franchise_royalty_invoices, gateway_credentials, gateway_qr_codes, gift_card_transactions, gift_cards, gl_entries, gst_return_exports, guest_menu_settings, guest_sessions, held_orders, hsn_codes, idempotency_keys, idle_session_settings, import_jobs, integration_configs, integration_runs, inventory_items, inventory_logs, invoice_sequences, invoice_tips, invoices, journal_entries, journal_entry_lines, keg_changes, kiosk_sessions, kitchen_display_settings, kitchen_messages, kitchen_stations, kot_batch_items, kot_batches, kot_item_stages, kot_sequences, label_templates, leave_balances, leave_ledger, leave_requests, leave_types, liquor_register, location_stock, locations, loyalty_memberships, loyalty_programs, loyalty_tiers, loyalty_transactions, marketplace_item_map, marketplace_outbound_events, marketplace_outbound_queue, menu_item_addons, menu_item_modifier_groups, menu_item_recipes, menu_item_variants, menu_items, menu_items_map, menus, modifier_groups, notification_dedupe, notification_logs, notification_preferences, notification_templates, notification_usage, notifications, number_policies, number_sequences, opening_balances, order_bundle_items, order_bundles, order_deposits, order_discounts, order_events, order_items, orders, outlets, pay_profiles, payment_allocations, payment_entries, payment_entry_deductions, payment_entry_references, payment_method_discounts, payment_methods, payment_refunds, payment_types, payment_webhook_events, payments, payroll_adjustments, payroll_runs, payroll_slips, po_number_counters, pos_profiles, positions, posting_rules, prep_stage_templates, prep_stages, print_agents, print_jobs, print_settings, print_templates, printer_configs, production_batch_items, production_batches, public_holidays, public_menu_settings, purchase_order_items, purchase_orders, purchase_receipt_items, purchase_receipts, purchase_requisition_items, purchase_requisitions, qr_order_items, qr_orders, recurring_journal_lines, recurring_journal_templates, refresh_tokens, report_digest_runs, report_subscriptions, requisition_items, reservation_slots, reservations, roles, security_alerts, security_login_events, self_order_checkouts, serial_movements, serial_numbers, shift_templates, shifts, social_integrations, social_posts, split_group_allocations, split_groups, staff_contract_documents, staff_contract_templates, staff_contract_versions, staff_contracts, staff_invites, staff_meals, stock_batches, stock_count_items, stock_count_sessions, stock_requisitions, stock_transfer_items, stock_transfers, store_details, store_tables, subscription_history, supplier_invoices, supplier_items, supplier_quotation_items, supplier_quotations, suppliers, support_access_grants, support_access_log, support_attachments, support_conversations, support_messages, sync_conflicts, sync_counters, sync_cursors, sync_events, sync_number_counters, sync_number_reservations, sync_operations, sync_order_locks, sync_terminals, table_group_members, table_groups, table_pin_attempts, tax_template_lines, tax_templates, taxes, tenant_email_settings, tenant_feature_audit, tenant_feature_flags, tenant_licences, tenant_locks, tenant_settings, tenant_setup_wizard, tenant_storage_quotas, tenant_storage_usage, tip_distribution_entries, tip_distributions, token_sequences, two_factor_auth, two_factor_tenant_settings, unit_conversions, user_dashboard_layouts, user_permissions, user_roles, users, venue_clockin_secrets, void_reasons, waiter_payment_requests, waitlist_entries, wallet_passes, wallet_tokens, wastage_entries, wastage_reasons, workforce_settings, write_proposal.

## 4. Frontend — 60 → 297 views, 63 → 226 App routes (240 total)

- `src/views/**`: Old 60 files (listed in §7), New 297 (60 legacy still present + 237 new; `views/features/*` 17 areas: accounting 22, ai 12, analytics 9, billing 17, channels 7, core 7, customer 13, dataops 12, dining 19, guest 8, inventory 24, kitchen 12, offline 4, payments 10, platform 16, ui 3, workforce 19). Root additions only: `KioskPage.jsx`, `WaiterPage.jsx`, `TakeawayOrderPage.jsx` (plus `views/pos/*`, `views/marketing/*` code).
- `<Route` in `src/App.jsx`: Old 63 (62 `path="..."` + 1 index), New 226 (212 `path="..."` + 12 `path={...}` + 2 index). Extra 14 in unmounted routers: `views/marketing/MarketingRouter.jsx` 7 (unmounted — orphan), `views/features/dataops/DataOpsRoutes.jsx` 7 (unmounted — `ImportMapping`/`ImportReview` warts). `views/features/customer/index.js` exports constants only (no `<Route>`).
- Structural: `POSPage.jsx` 2219→286 lines (cart reducer + hooks/components), single `ApiClient` gate, IndexedDB/outbox/reserved-number offline infra, PWA, guest i18n. Guards unchanged (`PrivateRoute`/`ScopeProtectedRoute`/`SuperAdminProtectedRoute` byte-identical helpers).

## 5. Roles & floors — model unchanged, surface 5×

`ROLES=[admin,user]`, `SCOPES` (22 values) byte-identical. `authorize()` call sites 103→~510. Guards unchanged. New surface purely additive:

| Role/scope | Old pages/endpoints | New pages/endpoints | Δ note |
|---|---|---|---|
| Public guest (no login) | 18 routes (QR menu + cart + feedback) | ~38 routes in App (`/m/*` minus QR-only legacy, `/takeaway/:qrcode`, `/portal/*`, `/display/:outletId`, `/booking`, `/kiosk`); guest API 29 endpoints (`guest.routes.js`) | takeaway, status/history/call-waiter/checkout, portal/display |
| Staff tenant (`admin`/`user` + scopes) | 31 dashboard children | ~173 dashboard children in App.jsx (all 140+ new feature children scope-gated) + 1,263-166 new API endpoints | KOT/stations, billing, workforce, inventory, sync, etc. |
| Superadmin | 13 routes | 13 routes (identical) | untouched surface |
| Customer portal (new audience) | 0 | 8 routes (`/portal/login|register|verify|orders|profile|loyalty|gift-cards`) + `/display/:outletId` + 24 `customer-accounts` + 5 `wallet` endpoints | login/register/orders/loyalty/gift-cards/wallet |
| Kiosk/waiter/display/token-board (new terminals) | 0 | `kiosk` 6 + `waiter` 11 + `display` 3 + `token-board` 3 endpoints; `KioskPage`/`WaiterPage` routes | self-order, table-side ordering, now-serving board |

New user flows that did not exist: QR dine-in order→track→pay→WhatsApp→loyalty→win-back; public takeaway ordering with pickup slots (no table); kiosk self-order; counter takeaway board (name/phone/pickup/ETA); offline selling + reconcile; KOT with throttling + guest ETA + ready push; margin cockpit answers; aggregator 86 + payout variance; franchise publish + royalties; IRN/GSTR/e-way; AI assistant + anomaly + imports; day-close/shifts/cash sessions; multi-outlet + floor/table groups + waitlist; email/social/campaign notifications.

## 6. Auth, jobs, tests, deps, CI

- **JWT:** old untyped access/refresh → typed audiences (`access`/`refresh`/`2fa`, `typ` enforced); legacy tokens rejected. `isSuperAdmin` now claim-based (was username lookup).
- **Middleware:** +2FA-pending rejection, tenant existence + token-version revocation, per-tenant rate limiting, idle-timeout touch, tenant async context, refresh rotation with expiry.
- **2FA:** absent → TOTP (`otplib`) + recovery codes + challenge tokens (`two-factor.routes.js` 8).
- **Scheduler (15 `.register(` calls, 0 `.job(`):**
  1. `recurring-journals` — `src/controllers/accounting.controller.js:645`
  2. `ai.anomaly_scan` (`SCAN_JOB_NAME`) — `src/services/ai_anomaly.service.js:674,702`
  3. `inventory.batch-expiry` (`EXPIRY_JOB_NAME`) — `src/services/batch.service.js:372,407`
  4. `campaign.winback.daily` (`WINBACK_JOB_NAME`) — `src/services/campaign.service.js:521,711`
  5. `JOBS.CYCLE_END` — `src/services/closing_cycle.service.js:571`
  6. `JOBS.AUTO_CLOCKOUT` — `src/services/closing_cycle.service.js:577`
  7. `cover-lapse` (`COVER_LAPSE_JOB`) — `src/services/cover.service.js:446,452`
  8. `franchise.royalty.monthly` (`ROYALTY_JOB_NAME`) — `src/services/franchise.service.js:59,389`
  9. `guest.session.expire` (`EXPIRY_JOB_NAME`) — `src/services/guest_session.service.js:22,320`
  10. `import.jobs` (`IMPORT_JOB_NAME`) — `src/services/import_engine.service.js:1142,1352`
  11. `marketplace.outbound.retry` (`RETRY_JOB_NAME`) — `src/services/marketplace.service.js:58,425`
  12. `report-digests` (`JOB_NAME`) — `src/services/report_subscription.service.js:29,475`
  13. `reservation.reminders` — `src/services/reservation_v2.service.js:804`
  14. `social.publish` (`PUBLISH_JOB_NAME`) — `src/services/social_publish.service.js:37,654`
  15. `platform.trial_enforcement` (`JOB_NAME`) — `src/services/trial_enforcement.service.js:28,312`
- **Tests/CI:** 0 files → 217 `*.test.js` files. `npm test` (verified 2026-11-06): 2085 tests, 2084 pass, 0 fail, 1 skip (parity needs `PARITY_TEST_DATABASE_URL`). CI `.github/workflows/ci.yml` 8 jobs: `backend` (node 20/22, lint+test+migrate:check), `parity` (G-16 MySQL 8.4, 100 carts paisa-exact), `frontend` (build + artifact), `security` (test:security, scan:tenant/sql/errors/inventory, audits, preflight), `migration-order`, `quality` (i18n parity + POS load smoke), `e2e` (Playwright chromium, PR only), `docker` (compose config + both images).
- **Deps Δ:**
  - Backend `package.json`: added `bcryptjs`, `otplib`, `qrcode`; removed `bcrypt`, `crypto`, `morgan`, `paystack`, `rotating-file-stream`; `nodemailer` ^6→^10.
  - Frontend `package.json`: added (none); removed `tailwind-scrollbar`, `xlsx-js-style`; rest identical.

## 7. What was hardened in place (47 changed backend files)

47 hashed-different legacy backend files (18 identical): `src/app.js`, `config/mysql.db.js`, `controllers/auth|­customer|dashboard|feedback|inventory|invoice|kitchen|menu_item|orders|plans|pos|qrmenu|reports|reservation|settings|superadmin|user.controller.js`, `middlewares/auth.middleware.js`, `routes/invoice|kitchen|menu_item|pos|qrmenu|user.routes.js`, `services/auth|customer|dashboard|inventory|invoice|kitchen|menu_item|orders|plans|pos|printer|reports|reservation|settings|superadmin|user.service.js`, `utils/applyDiscount|crypto|encryption|jwt|toStripeAmount.js`. Concrete behaviour changes (file:line evidence): server-priced checkout (client totals ignored, `pos.service.js`, `money` allow-list scanner); server-side recipe stock deduction (`inventory.service.js` sole writer); full-balance payment enforcement (`pos.controller.js`); discount manager approval (`discount_approvals` + 403 gate); per-tenant usernames (`user.service.js:90`, `USERNAME_RESERVED` guard); typed JWT (`utils/jwt.js`); claim-based `isSuperAdmin`; CSRF double-submit (`app.js`, Lax cookies); fail-fast secrets preflight (`config/preflight.js`, `index.js` preflight); advisory-lock single-session + duplicate-interval suppression (`jobs/scheduler.js`); request-id traceability (log/error/audit same `rid`); per-sale audit transaction; tenant-scoping scanner (302 tables, `_schema.js`); money throw-only handlers. G-01–G-16 proven.

## 8. Honest remainders

Live external proof needs operator keys/hardware (Twilio WhatsApp, gateways, aggregator accounts, GST portal, printers/scanners); the unmounted marketing router + unrouted `ImportMapping/ImportReview` components are known warts; pickup slots are generated (3h window), not a staff-configured timetable. Old dump/zips archived, not migrated over.

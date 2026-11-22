# RestroPro — Launch Scope (FEA-10)

**One line:** the launch product is one loop — **sell → kitchen → bill → report** — for a counter/dining restaurant. Everything else is a half-finished surface, but **all 53 add-ons are ON by default** in every environment (`LAUNCH_FEATURES` unset/empty); operators opt out to the core spine with `none`/`spine`.

**ICP:** independent, single-store full-service restaurant in India that lives on the POS: dine-in tables, order to kitchen (KOT), GST invoice, daily report. No franchise play, no marketplace, no kiosk, no HR, no loyalty — yet.

**Current default:** all 53 add-ons are ON — an unset or empty `LAUNCH_FEATURES` mounts every add-on, the same as `LAUNCH_FEATURES=all`. Opt out to the core spine with `LAUNCH_FEATURES=none` (or `spine`) (see `FEATURES.md` at the repo root).

## In the launch product (always mounted)

| Area | Routes |
|---|---|
| Core POS (register, checkout, payment bridge, offline mode) | `/api/v1/pos` (mounted in `app.js`), `/api/v1/orders`, `/api/v1/invoices` |
| Kitchen (KOT, stations, printers, print jobs/templates, prep stages, labels, kitchen messages) | `/api/v1/kot`, `/api/v1/stations`, `/api/v1/printers`, `/api/v1/print-jobs`, `/api/v1/print-templates`, `/api/v1/prep-stages`, `/api/v1/kitchen-messages`, `/api/v1/labels` |
| Billing and payments | `/api/v1/payments`, `/api/v1/gateways`, `/api/v1/discounts`, `/api/v1/coupons`, `/api/v1/cash-sessions`, `/api/v1/shifts`, `/api/v1/day-close`, `/api/v1/closing-cycles`, `/api/v1/pos-profiles`, `/api/v1/number-policies`, `/api/v1/held-orders` |
| GST and tax | `/api/v1/gst` |
| Dining operations | `/api/v1/tables`, `/api/v1/menus` |
| Inventory correctness (deduction only) | `applyInventoryDeduction` — consumption is enforced inside the checkout transaction |
| Platform and administration | `/api/v1/outlets`, `/api/v1/roles`, `/api/v1/feature-flags`, `/api/v1/staff-invites`, `/api/v1/audit`, `/api/v1/account-identity`, `/api/v1/two-factor`, `/api/v1/setup-wizard`, `/api/v1/storage-quota`, `/api/v1/support`, `/api/v1/client-errors`, `/api/v1/licence`, `/api/v1/dashboard-layout`, `/api/v1/email-templates`, `/api/v1/imports`, `/api/v1/exports`, `/api/v1/files`, `/api/v1/tenant-data` |
| Offline POS | `/api/v1/sync` (terminal outbox) |
| Reporting | `/api/v1/reports`, `/api/v1/dashboard`, `/api/v1/settings`, `/api/v1/users`, `/api/v1/menu-items`, `/api/v1/customers` (mounted in `app.js`) |
| Notifications and ops | `/api/v1/notifications`, `/api/v1/ops` |

## Add-on surface — ON by default (opt out to the spine)

All add-ons below are mounted by default (`LAUNCH_FEATURES` unset/empty, or `all`). Narrow to a subset with `LAUNCH_FEATURES=<key>[,<key>...]`, or opt out entirely to the core spine with `LAUNCH_FEATURES=none` / `spine`.

| Area | Flag | Why it is not in the loop |
|---|---|---|
| Guest/QR ordering surface | `guest` | Second product (self-ordering), not a billing core |
| Kiosk and waiter modes, branding | `kiosk`, `waiter`, `branding` | Channels, not the spine |
| Loyalty, wallets, customer accounts, campaigns | `loyalty`, `wallet`, `customer-accounts`, `campaigns`, `report-subscriptions` | Post-bill marketing, not the bill |
| Social, agency, marketplace | `social`, `agency`, `marketplace` | Platform-adjacent, zero customers |
| AI assistant and anomaly scan | `ai` | Not a sell→bill path |
| Bar tabs, buffet, bar, production, central kitchen, serials, requisitions, quotations, procurement, cost changes, stock transfers, locations, purchase orders, suppliers | `bar-tabs`, `buffet`, `bar`, `production`, `central-kitchen`, `serials`, `requisitions`, `quotations`, `procurement`, `cost-changes`, `stock-transfers`, `locations`, `purchase-orders`, `suppliers` | Deep inventory/procurement; the checkout path only needs *deduction* |
| Workforce (employees, attendance, schedule, leave, payroll) | `employees`, `attendance`, `schedule`, `leave`, `payroll` | HR is a different product |
| Floors, reservations v2, waitlist, delivery | `floors`, `reservations`, `waitlist`, `delivery` | Front-of-house extras |
| Integrations catalogue | `integrations` | Payments webhooks stay mounted (HMAC-signed) |
| Accounting and expenses | `accounting`, `expenses` | Post-bill finance |
| Branch sync | `branch-sync` | Multi-branch, not single-store launch |
| Customer-facing display and public receipt/menu/qr-sheet/token-board | `display`, `public-receipt`, `public-menu`, `qr-sheet`, `token-board` | Display surfaces |
| Bundles, consents, covers, deposits, staff meals, contracts, commissions | `bundles`, `consents`, `covers`, `deposits`, `staff-meals`, `contracts`, `commissions` | Marginal; fully owned by the teams that build them |
| Announcements | `announcements` | Platform marketing |

## Why this is enforced at the router, not the menu

A forgotten menu link is a UX bug. A mounted, unreviewed router is an attack and maintenance surface that can leak a tenant's data or a forgotten price check. `src/routes/registry.js` mounts **every add-on** by default (unset/empty `LAUNCH_FEATURES`); operators narrow or opt out per environment via `LAUNCH_FEATURES`.

Tests: `test/platform/launch_scope.test.js` asserts that all add-ons mount by default (unset/empty, including whitespace-only), that `none`/`spine` narrow to the core spine, and that `LAUNCH_FEATURES=all` restores the full registry.

## The trustworthy-bill claim (FEA-01)

> "The guest receipt, the printed bill, the GST return and the owner dashboard always agree — to the paisa, on every sale."

Why you can say it: there is **one server-priced checkout** (`createPosCheckoutDB`). The browser never supplies a total or a price — recipes, discounts, GST and payments are all computed on the server, and every output reads the same integer-minor totals object. Each sale also writes one audit event (`audit_logs`, action `create`, entity `order`), on the same transaction, so a rolled-back bill never leaves a trail.

Proof, re-run in CI on every push: `backend/test/parity/receipt-invoice-gst-dashboard.test.js` runs 100 deterministic random carts through the real checkout and asserts the persisted invoice row, the printed receipt, the per-line GST sums, the GST-summary export and the dashboard revenue all match to the paisa. The suite includes a negative control (shifting an expected total by one paisa fails the run) so the claim cannot silently rot. CI job: `financial parity (G-16)` in `.github/workflows/ci.yml`.

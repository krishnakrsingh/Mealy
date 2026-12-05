# API Inventory

Backend: Express 4 app assembled in `backend/src/app.js`, routes registered
through `backend/src/routes/registry.js`. Public base is `/api/v1`.

The authoritative, generated route/middleware listing is available with:

```bash
cd backend && npm run scan:routes
```

It prints every route with its middleware chain and controller, e.g.
`GET /api/v1/orders -> isLoggedIn | isAuthenticated | isSubscriptionActive |
authorize([...]) | controller.getOrders`.

## Mounted areas

| Area | Route module (examples) | Access model |
| --- | --- | --- |
| Auth/session | `auth.routes.js`, `two-factor.routes.js` | Public signin/signup/refresh (HttpOnly cookies); 2FA challenge/verify; authenticated status/enroll/disable |
| Platform identity | `account-identity.routes.js` | Account principals, tenant list/switch, `/me`, and explicit staff delegation (`GET /staff`, `POST /link-staff`, `POST /unlink-staff`) |
| Superadmin | `superadmin.routes.js` | `isSuperAdmin` only: dashboard, tenants, plans, gateways, reports |
| Staff/RBAC | `user.routes.js`, `roles.routes.js`, `staff-invites.routes.js` | `STAFF_*`, `SETTINGS_ROLES`, `SETTINGS_VIEW` |
| Core POS | `pos.routes.js`, `orders.routes.js`, `kot.routes.js`, `tables.routes.js`, `shifts.routes.js` | `POS_ACCESS`, `ORDERS_*`, `KITCHEN_*` |
| Billing/money | `billing.routes.js`, `invoices.routes.js`, `payments.routes.js`, `discounts.routes.js`, `day-close.routes.js`, `refunds.routes.js` | `BILLING_*`, `FINANCE_*`; transaction seams + idempotency |
| Inventory | `inventory.routes.js`, `suppliers.routes.js`, `purchase-orders.routes.js`, `stock-transfers.routes.js`, `serials.routes.js` | `INVENTORY_*`; writes centralised in `inventory.service` |
| Customers/dining | `customers.routes.js`, `reservation*.routes.js`, `waitlist.routes.js`, `feedback.routes.js` | `CUSTOMERS_*`, `RESERVATIONS_*` |
| Workforce | `employees.routes.js`, `attendance.routes.js`, `schedule.routes.js`, `payroll.routes.js`, `staff-meals.routes.js` | `STAFF_*` |
| Reports/analytics | `reports.routes.js`, `dashboard.routes.js`, `report-subscriptions.routes.js`, `analytics.routes.js` | `REPORTS_*`, `DASHBOARD_VIEW` |
| Guest/kiosk | `qrmenu.routes.js`, `guest.routes.js`, `kiosk.routes.js`, `token-board.routes.js` | Public, rate-limited; server-side pricing |
| Ops/integrations | `ops.routes.js`, `sync.routes.js`, `webhooks.routes.js`, `ai.routes.js`, `export/import.routes.js`, `support.routes.js` | Ops/feature flags; webhook signature checks |

## Contracts relied on by the SPA

- `POST /auth/signin` -> `{success, user}` where `user.permissions: string[]`
  is resolved from the DB. `requiresTwoFactor` returns a challenge instead of
  a session; `POST /two-factor/verify-login` completes it.
- `POST /auth/refresh-token` -> `{success, userDetails}` with the same
  permission array. Tokens are cookie-only, never echoed in JSON.
- `GET /dashboard` -> v1 summary keys (`todayRevenue`, `ordersCount`, ...) and
  v2 camelCase keys (`revenueVsTarget`, `aovTrend`, ...).
- `GET /qrmenu/:qrcode` -> categories, menuItems, storeSettings, config and a
  guest session; exercised without a mock by `e2e/guest-offline.spec.ts`.

## Scan gates

`npm run scan:sql`, `scan:tenant`, `scan:routes`, `scan:errors`,
`scan:inventory`, `migrate:check` all pass (see `RECOVERY_TRACKER.md`).

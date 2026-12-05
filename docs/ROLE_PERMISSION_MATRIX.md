# Role / Permission / Route / Feature Matrix

Evidence: `backend/src/services/role.service.js:181-335` (system roles),
`backend/src/config/permissions.config.js` (117 codes),
`frontend/src/helpers/routeHelper.js` (landing resolution), and
`frontend/e2e/roles.spec.ts` (runtime verification against the dev stub).

Permission counts are expanded from `permissionSelectors` by
`expandPermissionSelectors()`. The owner role deliberately omits
`kitchen.stage.skip` (asserted by `backend/test/core/role-defaults.test.js`).

| Role (DB slug) | Level | Permissions | Landing (verified) | Primary workspace | Restrictions |
| --- | ---: | ---: | --- | --- | --- |
| `owner` (users.role = `admin`) | 100 | 116 | `/dashboard/home` | Dashboard, all modules | Everything except `kitchen.stage.skip` (legacy kitchen codes still satisfy the skip gate) |
| `manager` | 80 | 90 | `/dashboard/home` | Dashboard, POS, orders, kitchen, inventory, reports, customers, reservations | No `settings.roles`, `settings.audit`, `gateways.*`, `accounting.*` |
| `cashier` | 40 | 17 | `/dashboard/pos` | POS register, orders, invoices, customers | No orders void/refund, no reports, no shifts, no accounting |
| `waiter` | 30 | 14 | `/dashboard/waiter` | Waiter tablet workflow | No reports, no dashboard view, cannot take payment |
| `chef` | 30 | 12 | `/dashboard/kitchen` | Kitchen/KDS | No POS access, no reports, no dashboard view |
| `accountant` | 50 | 28 | `/dashboard/home` | Accounting module, reports, invoices | No POS access; accounting routes now allow `accounting.view`/`accounting.manage` |
| `store_manager` | 60 | 27 | `/dashboard/inventory` | Inventory, orders, POS, staff attendance | Has `dashboard.view` but no `reports.view`; no accounting |
| `superadmin` (separate principal) | — | claim-based `isSuperAdmin` | `/superadmin/dashboard/home` | Platform tenants/plans/gateways/support | Cannot use tenant APIs; 2FA required |
| `guest` (public, no staff session) | — | none | `/m/:qrcode` | QR menu, cart, order status, feedback | Public endpoints only; server-priced cart |
| `account` (platform account principal) | — | account-session scoped | `account-identity` routes; delegates to a linked staff user | Tenant switch, staff link management | Staff APIs 403 unless an explicit `account_tenants.staff_username` link is created by an account admin; after switch, the staff user's DB permissions apply |

## Enforcement layers

1. **Backend (authoritative):** `isLoggedIn -> isAuthenticated ->
   isSubscriptionActive -> authorize([...])`; permissions resolved from
   `user_roles -> roles -> role_permissions -> permissions` plus direct
   `user_permissions`. Multi-code arrays are OR unless `{mode:"ALL"}` is
   explicit (`support.routes.js`, `tenant-data.routes.js`).
2. **Frontend (UX only):** `ScopeProtectedRoute` checks the cached
   `user.permissions` array; mismatches redirect to `/no-access`.
3. **Navigation:** `Navbar.jsx` scopes were aligned with route guards for
   accounting, gateways, shifts, coupons, users, employees and gift cards.

## Verified role tests

`frontend/e2e/roles.spec.ts` signs in as all seven tenant roles and verifies:
non-empty permission array, intended landing URL, a reachable nav link for
that workspace, and rejection from a forbidden direct URL.

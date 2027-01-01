# Notes & Future Refactors

Honest snapshot of remaining engineering notes after the flagship pruning and schema squash.

## Resolved

- Pruned **186 backend files (~58.5K LOC)** and **87 frontend files** covering low-signal ERP sprawl (agency, social, campaigns, double-entry accounting, HR/payroll ERP, buffet/bar/serials/central-kitchen, customer portal, unimplemented integrations, and orphaned procurement subpages).
- Pruned **5 non-Razorpay tenant payment providers** (`mpesa`, `telebirr`, `jazzcash`, `paypal`, `stripe`); tenant payment gateway driver is cleanly **Razorpay + Cash + Sandbox**.
- Removed **11 ad-hoc `zz-*.spec.ts`** walkthrough specs (6 core Playwright suites remain).
- Squashed **49 historical SQL migrations** into a single canonical [`2026_11_29_001_initial_schema.sql`](../backend/migrations/2026_11_29_001_initial_schema.sql) (`327` tables), verified against live MySQL 8.0 and the **G-16 100-cart financial parity suite**.
- Modularized `ai_tools.service.js`, `pos.service.js` (`pos/qr_orders.js`), `sync.service.js` (`sync/mysql_adapter.js`), `kot.service.js` (`kot/analytics.js`), `Navbar.jsx`, and `ReservationPage.jsx`.
- Fixed `ALL_SCOPES_STR` crash in `backend/scripts/seed-all-roles.js` and mojibake in `backend/package.json`.

## Remaining Optional Notes

- **SaaS platform billing (`stripe` npm dep)**: `auth.controller.js`, `auth/webhook.js`, `superadmin.controller.js`, and `plans.service.js` still reference Stripe for optional platform-level SaaS subscription webhooks (no credentials required in local/demo mode). Tenant-level restaurant payments use Razorpay exclusively.
- **Database `permissions` seed**: `test/security/permission_parity.test.js` expects the `permissions` table to be seeded against a running MySQL instance (e.g., via `seedDefaultRoles`).
- **Node v25+ `SlowBuffer` polyfill**: `backend/index.js` shims `buffer.SlowBuffer` for `buffer-equal-constant-time` (`jsonwebtoken` transitive dependency).
- **`xlsx` dependency**: `frontend/package.json` pins SheetJS via `cdn.sheetjs.com` tarball; consider vendoring if strictly offline CI is needed.
- **Large frontend views left intact**: `SuperAdminPlansPage.jsx` (1,742L), `MenuItemViewPage.jsx` (1,521L), and `OrdersPage.jsx` (1,110L) are clean candidates for future component extraction.

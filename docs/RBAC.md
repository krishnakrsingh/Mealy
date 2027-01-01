# RBAC & Authorization

## Single Source of Truth

- **Backend catalogue**: `backend/src/config/permissions.config.js` (`117` canonical permissions across `16` modules).
- **Frontend mirror**: `frontend/src/config/permissions.js` (**auto-generated** — never edit by hand).
- Regenerate after adding/renaming a permission:
  ```powershell
  node backend/scripts/generate-permissions.js
  ```

## Core Security Rules

1. **No legacy role bypass**: `authorize([...])` and `requirePermission()` evaluate database-backed relational permissions exclusively. Stale JWT `role` claims cannot escalate access.
2. **Account vs. staff principal separation**: platform `"account"` principals are rejected by `requirePermission()` (`STAFF_PRINCIPAL_REQUIRED`) so an account email matching a staff username can never inherit staff permissions.
3. **Read permissions never authorize writes**: mutating routes (`POST`, `PUT`, `PATCH`, `DELETE`) must require write/manage permissions (`*_MANAGE`, `*_CREATE`, `*_UPDATE`, `*_DELETE`, `SETTINGS_STORE`, `SETTINGS_OUTLETS`, `SETTINGS_TAXES`, `SETTINGS_PAYMENT_TYPES`, `SETTINGS_PRINTING`, `SETTINGS_GENERAL`, etc.).
   - Read-only `POST` endpoints (e.g. search, summary computation, validation, read-only AI queries, banner dismiss) must carry an explicit `// RBAC-READ-ONLY-POST` comment.
   - Enforced automatically by `backend/test/security/route_write_guards.test.js`.
4. **No duplicate permissions inside `authorize([...])`**: enforced by `route_write_guards.test.js`.
5. **Plan entitlements vs. staff permissions**: `PLAN_FEATURES` (`frontend/src/config/scopes.jsx`) gates tenant subscription tiers; `PERMISSIONS` gates staff users inside a tenant.

## Default System Roles (`backend/src/services/role.service.js`)

| Role | Slug | Level | Summary |
| :--- | :--- | :---: | :--- |
| Owner | `owner` | 100 | Explicit snapshot of all reviewed catalogue permissions (no `"*"` wildcard persisted). |
| Manager | `manager` | 80 | Operations across outlets (`pos.*`, `orders.*`, `kitchen.*`, `inventory.*`, `reports.*`, `customers.*`, `reservations.*`, store/tax/outlet/printing settings). |
| Store Manager | `store_manager` | 60 | Single-outlet inventory, POS, orders, attendance, shifts, reservations, sales/inventory reports. |
| Accountant | `accountant` | 50 | `finance.*`, `accounting.*`, `reports.*`, payroll, read access to orders/inventory/customers. |
| Cashier | `cashier` | 40 | POS checkout, discounts, held orders, cash session, order viewing/updates/splits, customer creation. |
| Waiter | `waiter` | 30 | POS/table management, orders, customer creation, KOT viewing, reservations. |
| Chef / Kitchen | `chef` | 30 | `kitchen.*`, read access to orders & inventory. |

## Verification

```powershell
npm --prefix backend run test:security
node --test backend/test/security/route_write_guards.test.js
```

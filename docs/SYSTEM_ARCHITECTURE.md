# System Architecture (as implemented)

This document describes the application that is actually in the repository,
verified by reading source, manifests and by running the local gates on
2026-11-29. It is not a design proposal.

## Topology

| Layer | Location | Stack | Evidence |
| --- | --- | --- | --- |
| SPA | `frontend/` | Vite 6.4.5, React 18.2, react-router-dom 7.18, SWR 2.2, axios 1.6, Tailwind 3.4 + daisyUI 4.6, i18next 24, Socket.IO client 4.7 | `frontend/package.json` |
| API | `backend/` | Node >=18, Express 4.18, mysql2 3.6, JWT 9 / bcryptjs 3, Cookie-Parser, CORS, rate-limit, Stripe 15, Socket.IO 4.7, optional Redis 6 + `@socket.io/redis-adapter` | `backend/package.json` |
| Database | MySQL 8.4 | 49 ordered migrations; canonical RBAC sync; ledger + drift detection | `backend/migrations/`, `npm run migrate:check` |
| Deploy | Docker Compose | `frontend` nginx image, `backend`, MySQL, optional redis/ops profile; loopback binds by default | `docker-compose.yml`, `README.md` |
| Tests | `backend/test/**` (node:test, 2244 tests; 3 opt-in DB parity suites), `frontend/e2e/*.spec.ts` (Playwright, 48 tests), plus 7 frontend static checks and 6 backend scans | `backend/package.json`, `frontend/package.json` |

## Request lifecycle

```
Browser (SPA, cookie session)
  -> Vite dev proxy / nginx :8080
  -> Express /api/v1 (auth middleware -> subscription gate -> authorize(...)
     -> controller -> service -> mysql2 pool)
  -> JSON response -> SWR/ApiClient -> React view
```

- The frontend has exactly one API client module (`frontend/src/helpers/ApiClient.js`),
  verified by `npm run api:check` (433 source files scanned).
- Access/refresh tokens are carried in HttpOnly cookies; the SPA stores a
  non-secret user snapshot in `localStorage` under `restroprosaas_user`.
- `useAuth()` proactively refreshes on a 13-minute cadence and on
  window focus/visibility, with a 30 s single-flight guard; the ApiClient 401
  interceptor performs the reactive refresh.
- A failed refresh evicts local/PWA data and redirects to `/login`
  (`frontend/src/helpers/useAuth.js`, `frontend/src/utils/logoutEviction.js`).

## Feature composition

The API mounts an always-on core spine (sell / kitchen / bill / report) plus
53 add-on feature areas gated by `LAUNCH_FEATURES` in
`backend/src/config/features.js`. Unset/empty/`all` mounts every add-on.
The SPA mirrors these areas under `frontend/src/views/features/<area>/` with
matching i18n catalogues under `frontend/src/i18n/features/<area>/`.

Route parity is enforced mechanically: `npm run route:check` validates 117
`FEATURE_ROUTES` registry entries against 209 paths in `App.jsx` (92 legacy
paths are intentionally outside the registry).

## Authorization model

- Permissions are the canonical code list in
  `backend/src/config/permissions.config.js` (117 codes) and are synchronised
  into the DB `permissions` table by
  `backend/src/db/migrations/sync_canonical_rbac.js`.
- Express routes apply `isLoggedIn | isAuthenticated | isSubscriptionActive |
  authorize([...])`. `authorize()` defaults multi-code arrays to AND
  (fail-closed); OR must be opted into explicitly.
- Roles can carry permissions; individual users can have extra permissions.
  Tenant scoping is applied in services and enforced by the tenant scan.
- Superadmin is a separate principal space (`backend/src/routes/superadmin.routes.js`,
  `isSuperAdmin` middleware), not a tenant role.
- Customer-account principals are separate again (`accounts.requireCustomer`).
- POS checkout now accepts `discount_ids` from a register control; the server
  reloads the canonical discount rows and reprices the cart (`pos.service.js`).
- Platform account principals are also separate. They cannot use staff APIs
  unless an explicit `account_tenants.staff_username` link exists; switching
  to a linked tenant mints a staff session whose permissions come from that
  staff user's DB roles.

## Data integrity mechanisms

- Inventory writes are centralised: only `inventory.service` writes
  `inventory_items` (`npm run scan:inventory`).
- Money uses integer/decimal representations; a money-precision gate is part
  of the backend test suite.
- Refunds, gift cards, loyalty and offline-sync ingest use transaction seams,
  idempotency keys and row locks (see `backend/test/payments`,
  `backend/test/security`, `backend/test/sync`).
- MySQL migrations run serialized with drift/checksum checks; DML is
  transactional. No destructive migration is part of the recovery work.

## Local run modes

- `docker compose up --build` — full stack on loopback (:8080 SPA, :3000 API,
  :3306 MySQL).
- `docker compose -f docker-compose.dev.yml up --build` — stub API + Vite HMR.
- `cd backend && npm run stub` — real Express routes/services against an
  in-memory DB (`backend/scripts/stub/db.js` + shims in `dev-stub-server.js`).
  Used by the Playwright suite; no production service logic is mocked.

## Verification baseline

See `docs/RECOVERY_TRACKER.md` for the current gate results and blockers.

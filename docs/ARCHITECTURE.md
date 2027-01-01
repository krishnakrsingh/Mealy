# Architecture

## Repository Layout

```text
mealy/
├── backend/
│   ├── index.js                 # Secret preflight, HTTP + Socket.IO server, Redis adapter, SIGTERM drain
│   ├── migrations/              # 49 ordered SQL migrations (SOLE schema source of truth)
│   ├── scripts/                 # Test runner, lint, scanners, seeders, RBAC codegen, stub server
│   ├── src/
│   │   ├── app.js               # Express app, security headers, CSRF, rate limiters, core mounts
│   │   ├── config/              # brand.js, index.js, features.js, permissions.config.js, mysql.db.js
│   │   ├── controllers/         # Thin HTTP handlers translating req/res <-> services
│   │   ├── db/                  # pool.js (parameterized query + withTransaction), migrate.js
│   │   ├── jobs/                # Background scheduler (advisory locks)
│   │   ├── middlewares/         # auth, csrf, permission, request_logger, tenant_rate_limiter
│   │   ├── routes/              # Core routers + registry.js (96 feature router mounts)
│   │   ├── services/            # Business logic, SQL queries, pure submodules
│   │   └── utils/               # AppError/errorHandler, money, jwt, crypto, urlSafety, asyncSafe
│   └── test/                    # 254+ node:test files organized by domain & security
├── frontend/
│   ├── public/locales/          # 7 i18n locales (en, ar, es, fr, hi, ja, ko)
│   ├── scripts/                 # i18n, API-layer, route parity, cart, offline, guest checks
│   ├── src/
│   │   ├── components/          # Layout, Navbar.jsx, navConfig.jsx, shared ui/ + featurePrimitives.jsx
│   │   ├── config/              # brand.js, config.jsx, permissions.js (generated), featureRoutes.js
│   │   ├── contexts/            # Theme, Navbar, Socket
│   │   ├── controllers/         # Core SWR/API controllers
│   │   ├── helpers/             # ApiClient.js (single-flight refresh + CSRF), route/auth guards
│   │   ├── infrastructure/      # Offline IndexedDB + sync engine
│   │   └── views/               # Legacy views + features/<area>/ (16 feature modules)
│   └── e2e/                     # Playwright tests
└── tools/                       # Backup & offsite sync scripts
```

## Request Lifecycle (Backend)

1. `requestContext` → `requestLogger` → `metricsMiddleware` → `globalLimiter`
2. Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `CSP`, `HSTS` in prod)
3. Raw-body parser mounted *before* `express.json()` on Stripe & Paystack webhook routes
4. `csrfProtection` double-submit token check on `/api/v1` cookie-authenticated writes
5. Per-route auth (`isLoggedIn`, `isAuthenticated`, `isSubscriptionActive`) + relational RBAC (`authorize([...])` / `requirePermission()`)
6. `validate([...])` (`express-validator`) → controller → service → `db/pool.js` (`query`, `queryOne`, `withTransaction`)
7. `makeAsyncSafe(app)` forwards Express 4 async rejections to centralized `errorHandler()` (`AppError` + MySQL error translation + secret scrubbing)

## Database & Tenancy Rules

- **Sole schema source**: `backend/migrations/` (`49` ordered SQL files). Verify ordering with `npm run migrate:check`.
- **Parameterized SQL only**: never interpolate request input; checked by `npm run scan:sql`.
- **Tenant scoping**: every tenant-owned query filters on `tenant_id`; checked by `npm run scan:tenant`.
- **Money arithmetic**: minor-unit integers via `backend/src/utils/money.js`.
- **Single inventory writer**: only `inventory.service.js` writes to `inventory_items`; checked by `npm run scan:inventory`.

## Real-Time & Multi-Instance Mode

- **Socket.IO** authenticates tenant rooms with verified JWTs (`handshake.auth.token` or `Authorization` header — never query strings). Guests join only their own `guest_order:<id>` room via session token.
- **Optional Redis** (`REDIS_URL`): when set, wires `@socket.io/redis-adapter`, Redis pub/sub for `events.service.js`, and Redis-backed `tenant_rate_limiter.js`. When unset or unreachable, cleanly falls back to single-process mode.

## Feature Gate (`LAUNCH_FEATURES`)

`backend/src/config/features.js` + `backend/src/routes/registry.js` control add-on mounting:
- Unset / `all`: mounts every feature router (current default).
- `none` or `spine`: mounts only the core spine.
- Comma-separated keys (e.g. `LAUNCH_FEATURES=guest,floors,loyalty`): mounts only selected add-ons.

## Brand Single Source of Truth

- Backend: `backend/src/config/brand.js`
- Frontend: `frontend/src/config/brand.js`
- Theme CSS tokens: `--mealy-*` in `frontend/src/index.css` & `frontend/tailwind.config.js`

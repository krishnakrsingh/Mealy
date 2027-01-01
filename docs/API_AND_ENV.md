# API & Environment Reference

## Health & Readiness Endpoints

- `GET /health` — liveness probe (`{ success, service: "mealy-api", uptime_seconds, timestamp }`).
- `GET /ready` — readiness probe (`200 READY` / `503 NOT_READY`); checks database reachability, pending migrations, draining state (on `SIGTERM`/`SIGINT`), and scheduler watchdog alerts.
- `GET /` — API metadata (`service: "Mealy API"`, `version: "2.0.0"`).

## Required Environment Variables (Backend / Compose)

The server runs `backend/src/config/preflight.js` before booting and **refuses to start** if required secrets are missing or placeholders.

| Variable | Description |
| :--- | :--- |
| `DATABASE_URL` | MySQL connection string (`mysql://user:pass@host:3306/mealy`) |
| `JWT_SECRET` | Random secret (`openssl rand -hex 32`) |
| `ENCRYPTION_KEY` | 64-char hex key (32 bytes) for encrypting exposed IDs |
| `CREDENTIAL_ENCRYPTION_KEY` | Distinct 64-char hex key (32 bytes) for gateway/receipt/wallet secrets (required in prod) |
| `MYSQL_PASSWORD` / `MYSQL_ROOT_PASSWORD` | Required by `docker-compose.yml` (no fallback shipped) |

## Optional & Feature Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3000` (local) / `8080` (compose) | HTTP listen port |
| `NODE_ENV` | `development` | Enables strict CORS, HSTS, prod preflight checks |
| `TRUST_PROXY` | `false` (unset) | Explicit reverse-proxy hop count or CIDR allowlist |
| `FRONTEND_DOMAIN` | `http://localhost:5173` | Allowed CORS origin & Socket.IO origin |
| `FRONTEND_DOMAIN_COOKIE` | `localhost` | Cookie domain & JWT `issuer` |
| `LAUNCH_FEATURES` | `all` (when unset) | Add-on gate: `all`, `none`/`spine`, or comma-separated keys |
| `REDIS_URL` | empty | Enables Socket.IO adapter + event bus + shared rate limiter |
| `DB_POOL_SIZE` / `DB_POOL_QUEUE_LIMIT` | `20` / `50` | Per-instance MySQL pool bounds |
| `MEALY_ALLOW_PRIVATE_WEBHOOKS` | `false` | Allows LAN webhook targets on on-prem installs only |
| `MEALY_STORAGE_ROOT` | `backend/storage` | File manager storage directory |
| `MEALY_DB_STUB` | unset | Path to DB stub module for DB-free tests |
| `MEALY_APPLIED_MIGRATIONS` | unset | Known applied migration list for CI order checks |
| `BRAND_NAME` / `SUPPORT_EMAIL` / `BRAND_DOMAIN` | `Mealy` / `support@mealy.app` / `https://mealy.app` | Overrides in `backend/src/config/brand.js` |
| `STRIPE_*` / `PAYSTACK_*` / `RAZORPAY_*` | empty | Payment provider keys & webhook secrets |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_EMAIL` / `SMTP_PASSWORD` | empty | Outbound email |

## Frontend Variables (`VITE_*`)

| Variable | Purpose |
| :--- | :--- |
| `VITE_BACKEND` | API base URL (e.g. `http://localhost:3000/api/v1`) |
| `VITE_BACKEND_SOCKET_IO` | Socket.IO base URL |
| `VITE_BACKEND_IMAGES_BASE_URL` | Static image origin |
| `VITE_FRONTEND_DOMAIN` | Frontend public URL |
| `VITE_STRIPE_PRODUCT_SUBSCRIPTION_KEY` | Subscription product ID |
| `VITE_BRAND_NAME` / `VITE_SUPPORT_EMAIL` / `VITE_BRAND_DOMAIN` | Optional overrides for `frontend/src/config/brand.js` |

## Auth Cookies & Client Storage

- Auth indicator cookie: `mealy__authenticated`
- CSRF cookie: `mealy__csrf`
- Customer portal localStorage prefix: `mealy_` (`mealy_customer_token`, `mealy_customer_tenant`)
- Offline terminal IndexedDB: `mealy-terminal`
- Workbox PWA cache prefix: `mealy-`
- JWT audiences: `mealy:access`, `mealy:refresh`, `mealy:2fa`

# Mealy

Multi-tenant restaurant, cafe, hotel, and bar operating system (POS, kitchen/KDS, QR ordering, inventory, workforce, accounting, delivery, loyalty, AI assistant, and offline terminal sync).

**Stack:** Express 4 + MySQL 8.4 + Socket.IO (optional Redis) · React 18 + Vite 6 + Tailwind/DaisyUI + PWA · `node:test` + Playwright.

---

## Quick Start (Local)

### 1. Prerequisites
- Node.js `>= 18`
- MySQL `8.4` (or use `npm run stub` inside `backend/` for DB-free UI dev)

### 2. Environment
```powershell
cp .env.example .env
cp backend/.env.example backend/.env
```
Generate secrets (do **not** reuse values across keys):
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Set `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `JWT_SECRET`, `ENCRYPTION_KEY`, and `CREDENTIAL_ENCRYPTION_KEY`.

### 3. Install, Migrate & Seed
```powershell
npm --prefix backend ci
npm --prefix frontend ci

npm --prefix backend run migrate
npm --prefix backend run seed:dev
npm --prefix backend run seed:roles
```

### 4. Run Dev Servers
```powershell
# Terminal 1 — Backend API (port 3000 / 8080 per backend/.env)
npm --prefix backend run dev

# Or DB-free stub API:
npm --prefix backend run stub

# Terminal 2 — Frontend SPA (port 5173)
npm --prefix frontend run dev
```

### 5. Docker Compose
```powershell
docker compose up --build
# With optional Redis + ops services:
docker compose --profile ops up --build
```

---

## Key Commands

| Area | Command | Purpose |
| :--- | :--- | :--- |
| Backend | `npm --prefix backend run lint` | Syntax & static lint check across `backend/` |
| Backend | `npm --prefix backend run migrate:check` | Verify ordering of the 49 SQL migrations |
| Backend | `npm --prefix backend run scan:sql` | Verify no unsafe SQL interpolation |
| Backend | `npm --prefix backend run scan:tenant` | Verify tenant isolation across tenant-owned tables |
| Backend | `npm --prefix backend run scan:routes` | Dump full route + middleware matrix |
| Backend | `npm --prefix backend run scan:errors` | Verify money controllers throw `AppError` cleanly |
| Backend | `npm --prefix backend run scan:inventory` | Verify `inventory.service` is sole writer |
| Backend | `npm --prefix backend test` | Run full `node:test` backend suite |
| Backend | `npm --prefix backend run test:security` | Run security & RBAC guard tests |
| Frontend | `npm --prefix frontend run i18n:check` | Strict parity check across all 7 locales |
| Frontend | `npm --prefix frontend run api:check` | Verify all HTTP calls go through `ApiClient.js` |
| Frontend | `npm --prefix frontend run route:check` | Verify `registry.js` / `App.jsx` / `featureRoutes.js` parity |
| Frontend | `npm --prefix frontend run build` | Production Vite + PWA build |

---

## Documentation Index

- [Architecture](docs/ARCHITECTURE.md) — request lifecycle, DB layer, real-time, feature gates
- [Modules](docs/MODULES.md) — map of every API prefix, feature folder, and subsystem
- [RBAC](docs/RBAC.md) — 117 canonical permissions, 7 system roles, write-guard rules
- [API & Environment](docs/API_AND_ENV.md) — env vars, `MEALY_*` flags, health/readiness endpoints
- [Known Issues](docs/KNOWN_ISSUES.md) — unimplemented provider stubs and remaining refactors

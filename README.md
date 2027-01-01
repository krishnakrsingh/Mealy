<div align="center">
  <img src="frontend/public/logo.png" alt="Mealy Logo" width="88" />
  <h1>Mealy</h1>
  <p><strong>Production-Grade Multi-Tenant Restaurant Operating System</strong></p>
  <p>
    Offline-First POS · Real-Time Kitchen KDS &amp; KOT · Guest QR Ordering · Waiter &amp; Kiosk Modes<br/>
    Floor Plan &amp; Reservations · Waitlist · Loyalty · Delivery · Razorpay · Tool-Calling AI Assistant
  </p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-20%20%7C%2022-339933?logo=node.js&logoColor=white" alt="Node.js" />
    <img src="https://img.shields.io/badge/React-18%20%2B%20Vite%206-61DAFB?logo=react&logoColor=black" alt="React" />
    <img src="https://img.shields.io/badge/MySQL-8.4-4479A1?logo=mysql&logoColor=white" alt="MySQL" />
    <img src="https://img.shields.io/badge/Socket.IO-Real--Time-010101?logo=socket.io" alt="Socket.IO" />
    <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License" />
  </p>
</div>

---

## Why Mealy Stands Out (Engineering Highlights)

Instead of shipping toy CRUD, Mealy enforces real SaaS invariants automatically in CI:

| Engineering Pillar | What It Does | Verification |
| :--- | :--- | :--- |
| **G-16 Financial Parity** | Runs **100 randomized carts** through real transactional POS checkout on MySQL and asserts that **Receipt == Invoice == GST Export == Dashboard** to the exact single paisa (integer minor-unit math). | `test/parity/receipt-invoice-gst-dashboard.test.js` |
| **Static Security Gates** | AST/static scanners block unsafe SQL interpolation, unscoped queries across **189 tenant-owned tables**, bad money-controller error handling, and multiple writers to `inventory_items`. | `scan:sql`, `scan:tenant`, `scan:errors`, `scan:inventory` |
| **Multi-Tenant Relational RBAC** | **5 built-in roles** (`owner`, `manager`, `cashier`, `waiter`, `chef`) and **103 canonical permissions** across 15 modules with backend, frontend, and DB parity; automated write-guard tests reject `*_VIEW` permissions on mutating routes. | `test:security` |
| **Hardened Auth & Crypto** | Typed JWT audiences (`mealy:access`, `mealy:refresh`, `mealy:2fa`), HttpOnly refresh rotation with replay revocation, TOTP 2FA lockout, double-submit CSRF, and AES-256-GCM credentials with AAD binding. | `preflight.js` + `test:security` |
| **Offline-First POS Terminal** | IndexedDB queue (`mealy-terminal`), reserved invoice number pools, idempotent `client_request_id` replay, and explicit conflict queue. | `offline:check` + `/api/v1/sync/*` |
| **Real-Time Kitchen Pipeline** | Station-routed KOT tickets, prep stages, live Socket.IO updates, and optional Redis adapter for multi-replica horizontal scaling. | `/api/v1/kot/*` + `docker-compose.yml` |
| **Tool-Calling AI Assistant** | Modularized natural-language ops assistant querying tenant-scoped sales, menu, inventory, shift, and reservation data safely. | `backend/src/services/ai_tools/*` |
| **Single Squashed DB Schema** | 49 historical migrations canonically squashed and pruned of **120 dead ERP tables** — verified live on MySQL (**207 live tables**, zero dangling foreign keys). | `backend/migrations/2026_11_29_001_initial_schema.sql` |

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["React 18 + Vite 6 + Tailwind/DaisyUI PWA"]
    POS["POS Terminal\n(Offline IndexedDB)"]
    KDS["Kitchen KDS &\nStation Queues"]
    GUEST["Guest QR Menu,\nWaiter & Kiosk"]
    ADMIN["Owner Dashboard,\nFloors & AI"]
  end

  subgraph API["Express 4 Multi-Tenant API"]
    SEC["Auth / 2FA / CSRF /\nRBAC / Rate Limiters"]
    CORE["Core Spine:\nPOS · Orders · Invoices · GST"]
    OPS["KOT · Print Jobs · Inventory\n(Sole-Writer Invariant)"]
    EX["Dining · Loyalty · Delivery\nOffline Sync · AI Tools"]
    PAY["Payment Driver\n(Razorpay · Cash · Sandbox)"]
  end

  subgraph Infra["Infrastructure"]
    MYSQL[("MySQL 8.4\n(207 Live Tables)")]
    REDIS[("Redis 7\n(Optional Pub/Sub & Rate Limits)")]
  end

  Clients -->|"REST + Socket.IO"| SEC
  SEC --> CORE & OPS & EX & PAY
  CORE & OPS & EX & PAY --> MYSQL
  API -.->|"Optional Multi-Replica"| REDIS
```

---

## Quick Start

### Option A — Docker Compose (Recommended)
```bash
cp .env.example .env
# Generate distinct 32-byte hex values for JWT_SECRET, ENCRYPTION_KEY, CREDENTIAL_ENCRYPTION_KEY
docker compose up --build
```
Optional horizontal-scaling + encrypted nightly backup stack:
```bash
docker compose --profile ops up --build
```

### Option B — Local Development
```bash
cp .env.example .env
cp backend/.env.example backend/.env
npm --prefix backend ci
npm --prefix frontend ci

# Run the single squashed schema migration + seed demo data
npm --prefix backend run migrate
npm --prefix backend run seed:dev
npm --prefix backend run seed:roles

# Terminal 1 — API (or use `npm run stub` for DB-free UI dev)
npm --prefix backend run dev

# Terminal 2 — Frontend SPA (http://localhost:5173)
npm --prefix frontend run dev
```

Demo seed credentials (`seed:roles`, disabled in production unless `--force` is passed):
- **SuperAdmin:** `superadmin@mealy.example` / `Admin@123`
- **Owner/Admin:** `admin@demo.test` / `Admin@123`

---

## Verification & Quality Gates

```bash
# Backend static gates + security tests
npm --prefix backend run lint
npm --prefix backend run migrate:check
npm --prefix backend run scan:sql
npm --prefix backend run scan:tenant
npm --prefix backend run scan:errors
npm --prefix backend run scan:inventory
node backend/scripts/check-job-registry.js
npm --prefix backend run test:security
npm --prefix backend test

# Frontend integrity checks + production build
npm --prefix frontend run i18n:check
npm --prefix frontend run api:check
npm --prefix frontend run route:check
npm --prefix frontend run cart:check
npm --prefix frontend run offline:check
npm --prefix frontend run guest:check
npm --prefix frontend run build
```

---

## Tech Stack

- **Backend:** Node.js 20/22, Express 4, MySQL 8.4 (`mysql2`), Socket.IO 4 (optional Redis adapter), `express-validator`, `express-rate-limit`, `otplib`, `jsonwebtoken`, `bcryptjs`, Razorpay driver, `node:test`.
- **Frontend:** React 18, Vite 6, Tailwind CSS + DaisyUI, React Router 7, SWR, Axios (`ApiClient.js`), ApexCharts, `i18next` (7 languages with strict parity), Workbox PWA + IndexedDB, Playwright E2E.
- **DevOps:** Docker Compose (MySQL 8.4, migrate init-container, optional Redis + GPG backups + rclone offsite sync), GitHub Actions CI with SHA-pinned actions.

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — request lifecycle, DB layer, real-time, security model
- [Modules Map](docs/MODULES.md) — every kept API prefix and frontend feature area
- [RBAC Guide](docs/RBAC.md) — 117 canonical permissions, system roles, and write guards
- [API & Environment](docs/API_AND_ENV.md) — env vars, `MEALY_*` flags, health/readiness probes
- [OpenAPI 3.1 Spec](docs/openapi.yaml) — core REST contract
- [Known Notes](docs/KNOWN_ISSUES.md) — remaining optional refactors & environment notes
- [Security Policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)

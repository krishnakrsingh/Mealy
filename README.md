<div align="center">
  <img src="frontend/public/logo.png" alt="Mealy Logo" width="88" />
  <h1>Mealy</h1>
  <p><strong>Run your entire restaurant from one calm screen — even when the Wi-Fi drops.</strong></p>
  <p>
    Offline-First POS · Live Kitchen Display · QR Table Ordering · Waiter Tablet · Self-Service Kiosk<br/>
    Floor Plan &amp; Reservations · Waitlist · Loyalty &amp; Gift Cards · Delivery · Razorpay · Ask Mealy AI
  </p>
  <p>
    <img src="https://img.shields.io/badge/Multi--Tenant-SaaS-10B981" alt="Multi-Tenant SaaS" />
    <img src="https://img.shields.io/badge/Offline--First-POS-0EA5E9" alt="Offline-First POS" />
    <img src="https://img.shields.io/badge/Languages-7-F59E0B" alt="7 Languages" />
    <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License" />
  </p>
</div>

---

## What is Mealy?

Most restaurant software makes you stitch together five separate apps — one for billing, one for the kitchen, one for QR menus, one for reservations, and a spreadsheet for end-of-day close.

**Mealy puts the whole restaurant in one fast, calm workspace** built for cafés, bistros, and growing multi-outlet brands (1–5+ outlets). Every bill, stock count, GST tax line, and day-close summary stays in sync automatically — to the exact paisa.

### Why Restaurants Choose Mealy
- **Never miss a sale offline:** Keep ringing up orders and issuing receipts during internet drops. Everything syncs automatically the moment you're back online.
- **Snap your menu, go live faster:** Upload a photo of your paper menu (or recipe sheet) and let **Ask Mealy AI** draft your items and ingredients for review.
- **Calm during dinner rush:** No cluttered ERP menus. Cashiers see **POS**, chefs see **Live KDS**, waiters see **Tables**, and owners see **Today** and the **Daily 5** numbers.
- **Every ordering channel included:** Counter POS, tableside waiter tablet, self-service kiosk, online takeaway, and scan-to-order QR menus all feed the same kitchen screen.
- **Built for real Indian & global ops:** GST breakdowns (CGST/SGST/IGST), Razorpay + Cash + UPI payments, printable receipts, and **7 languages** (`en`, `ar`, `es`, `fr`, `hi`, `ja`, `ko`).

---

## Built for Every Person on Shift

| Role | Where They Land | What They Do |
| :--- | :--- | :--- |
| **Owner** | **Today** | Track sales vs. target, check the **Daily 5** reports, ask **Mealy AI** plain-English questions, and export the tax-ready close pack. |
| **Manager** | **Service** | Handle rush-hour flow, approve discounts/refunds, watch low-stock alerts, and close the business day. |
| **Cashier** | **POS** | Ring up orders fast, split bills, collect Cash/UPI/Razorpay, print receipts, and reconcile the cash drawer. |
| **Waiter** | **Tables / Waiter** | See open tables on the floor plan, seat waitlist & reservations, fire courses straight to the kitchen. |
| **Chef** | **Live KDS** | Work clean, station-routed kitchen tickets and bump dishes from *Preparing* to *Ready* in one tap. |
| **Guest** | **QR Menu & Booking** | Scan a table QR to browse, order, and track live prep — or book a table online with zero app download. |

---

## See It in Action

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dashboard.png" alt="Mealy Owner Dashboard" /><br/><sub><strong>Today Dashboard</strong> — Calm role-based sidebar, live Online/Offline pill &amp; daily KPIs</sub></td>
    <td width="50%"><img src="docs/screenshots/pos.png" alt="Mealy POS Terminal" /><br/><sub><strong>Offline-First POS</strong> — Fast cart, channels toolbar &amp; Cash/UPI/Razorpay checkout</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/reports.png" alt="Mealy Reports Hub" /><br/><sub><strong>Reports &amp; Owner&apos;s Daily 5</strong> — 62 curated reports across 4 clean workspace tabs</sub></td>
    <td width="50%"><img src="docs/screenshots/ai.png" alt="Ask Mealy AI Hub" /><br/><sub><strong>Ask Mealy AI</strong> — Assistant, photo-to-menu &amp; recipe scanning in one tabbed hub</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/kitchen.png" alt="Mealy Live KDS" /><br/><sub><strong>Live Kitchen KDS</strong> — Station-routed tickets, prep stages &amp; printer controls</sub></td>
    <td width="50%"><img src="docs/screenshots/login.png" alt="Mealy 1-Click Demo Login" /><br/><sub><strong>1-Click Demo Roles</strong> — Try Owner, Manager, Cashier, Waiter &amp; Chef instantly</sub></td>
  </tr>
</table>

---

## Inside the App

Everything is grouped into **6 calm daily workspaces** plus **Settings**:

- **Service** — POS, Waiter Tablet, Orders, Tables (`Floor Plan` · `Table Map` · `Floors & Areas`), Reservations, Waitlist, and Delivery (`Live Board` · `Zones` · `Couriers`).
- **Kitchen** — Live KDS and Station & Prep routing.
- **Menu & Stock** — Dishes & Recipes, Channel Menus (Dine-in / QR / Takeaway), **Scan Menu Photo ✨**, and Inventory & Low-Stock logs.
- **Guests** — Customers, Loyalty (`Program` · `Members` · `Gift Cards`), and Guest Feedback.
- **Insights** — **62 curated reports** with a pinned **Owner's Daily 5** bar, plus **Ask Mealy AI** (`Ask Mealy` · `Scan Menu Photo` · `Scan Recipe` · `AI Report` · `Proposals`).
- **Close & Tax** — Day Close, Cash Drawer, Invoices, Refunds, and one-click Finance & Tax ZIP exports.
- **Top Bar** — Instant `Cmd/Ctrl + K` search and a live **Online / Offline** sync pill.

---

## Quick Start

### Option 1 — Run with Docker (Fastest)
```bash
cp .env.example .env
# Set unique 32-byte hex secrets for JWT_SECRET, ENCRYPTION_KEY, CREDENTIAL_ENCRYPTION_KEY
docker compose up --build
```

### Option 2 — Local Development
```bash
cp .env.example .env
cp backend/.env.example backend/.env
npm --prefix backend ci
npm --prefix frontend ci

# Set up database + sample café menu & demo logins
npm --prefix backend run migrate
npm --prefix backend run seed:dev
npm --prefix backend run seed:roles

# Start API & Web App in two terminals
npm --prefix backend run dev      # (or `npm run stub` to preview the UI with no database)
npm --prefix frontend run dev     # http://localhost:5173
```

**Demo logins** *(disabled in production unless `--force` is passed)*:
- **Owner:** `admin@demo.test` / `Admin@123`
- **Manager:** `manager@demo.test` / `Admin@123`
- **Cashier:** `cashier@demo.test` / `Admin@123`
- **Waiter:** `waiter@demo.test` / `Admin@123`
- **Chef:** `chef@demo.test` / `Admin@123`
- **SuperAdmin:** `superadmin@mealy.example` / `Admin@123`

---

<details>
<summary><strong>Under the Hood — Engineering &amp; Quality Gates</strong></summary>

<br/>

Mealy pairs a simple restaurant UX with production-grade multi-tenant engineering:

- **Stack:** Node.js 20/22 · Express 4 · MySQL 8.4 (`207` live tables, single squashed schema, `0` dangling FKs) · Socket.IO 4 (optional Redis adapter) · React 18 · Vite 6 · Tailwind CSS + DaisyUI · Workbox PWA + IndexedDB.
- **Exact money math (G-16 parity):** `100/100` randomized carts verified live against MySQL — Receipt == Invoice == GST Export == Dashboard to the single paisa.
- **Security & isolation:** Typed JWT audiences, HttpOnly refresh rotation, TOTP 2FA, double-submit CSRF, AES-256-GCM credentials, and static scanners enforcing SQL parameterization, tenant scoping across `189` tenant-owned tables, and sole-writer inventory safety.
- **RBAC parity:** `5` system roles and `103` canonical permissions verified in sync across backend, frontend, and live MySQL.
- **i18n & PWA checks:** `7` locales (`1,487` keys, zero drift), offline reserve/void replay tests, and guest cart isolation checks.

```bash
# Backend checks & tests
npm --prefix backend run lint
npm --prefix backend run migrate:check
npm --prefix backend run scan:sql
npm --prefix backend run scan:tenant
npm --prefix backend run scan:errors
npm --prefix backend run scan:inventory
npm --prefix backend run test:security
npm --prefix backend test

# Frontend checks & build
npm --prefix frontend run i18n:check
npm --prefix frontend run api:check
npm --prefix frontend run route:check
npm --prefix frontend run cart:check
npm --prefix frontend run offline:check
npm --prefix frontend run guest:check
npm --prefix frontend run build
```

</details>

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md) · [Modules Map](docs/MODULES.md) · [RBAC Guide](docs/RBAC.md)
- [Environment & Setup](docs/API_AND_ENV.md) · [OpenAPI 3.1 Spec](docs/openapi.yaml) · [Known Notes](docs/KNOWN_ISSUES.md)
- [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)

# RestroPro — Old Initial Version vs Current Build

_Comparison date: 2026-11-06. Method: hashed file diff of `archive/old-initial-version/{backend,frontend}.zip` against the current tree (node `diff-compare` over `src/`), plus route/service/view inventories. Counts exclude `node_modules`._

## 1. Headline numbers

| Area | Old (initial) | Current | Delta |
|---|---|---|---|
| Backend `src/` files | 65 | 486 | **+421 files, +146,177 lines added** |
| Backend routes | 17 | 114 | +97 new route files (incl. `registry.js`) |
| Backend services | 17 | 206 | +189 new services |
| Backend controllers | 17 | 90+ | 1:1 per service |
| Frontend `src/` files | 138 | 460 | **+322 files, +68,947 lines added** |
| Frontend views | 38 | 230+ | whole `features/*` product added |
| Migrations | 1 | 41 | 1 → 41-track chain |
| Tests | 0 | 217 files | **2084 pass / 0 fail / 1 skip** (full suite) |
| Backend deps | Express POS basics (bcrypt, paystack, morgan) | + `bcryptjs`, `otplib`, `qrcode`, Stripe, schema/migration tooling | morgan removed (structured logger) |
| DB tenants tables | 33-table legacy dump (`restropro_saas.sql`) | 302 tenant-owned tables | migrations are the only schema source |

- **Removed:** nothing in `src/` (0 removed backend, 0 removed frontend — pure additive growth). The old `.env` and dump are **not** in the current tree (secrets discipline).
- **Changed (47 backend + 59 frontend):** every legacy file was hardened — server-priced checkout, recipe-side stock deduction, token typing, CSRF, tenant scoping, scheduler locks, observability (details in §5).

## 2. Backend — what was added (by area)

**Money & billing (was: basic pos/invoice/orders):**
- Authoritative checkout (`pos.service.createPosCheckoutDB`): server prices, discounts, GST (CGST/SGST/IGST, inclusive), packing charges, payments, idempotency, per-sale audit. Legacy client-total endpoints now thin wrappers that ignore money fields.
- `payment.*`, `gateway_*`, `discount_engine` (+ manager approval), `refund`, `split`, `tip`, `cashsession`, `shift`, `dayclose`, `closing_cycle`, `held_order`, `pos_profile`, `number_policy`.
- GST: engine + GSTR-1 (incl. B2B) + validation, GSTR-3B, IRN, e-way bills, HSN checks.
- Full accounting: double-entry (`general_ledger`, `accounting_audit`, `budget`, `forecast`), bank reconciliation, expenses, aged payables/receivables, trial balance, P&L, cash flow, fiscal years.

**Kitchen (was: kitchen.service only):**
- KOT lifecycle + stations + prep stages + throttling (held pool) + throughput analytics (p50/p95) + promised-ready ETA + guest ready push, print jobs/templates/labels (QR + CODE128), kitchen messages.

**Inventory & procurement (was: inventory.service only):**
- Single-writer stock (`applyStockDelta`, `updateInventoryCost`), recipes (server lookup), valuation (FIFO/WA), wastage, production, purchase orders, suppliers, quotations, requisitions, stock transfers, locations, central kitchen, cost-change provenance, serials, bar/buffet.

**Offline & sync (entirely new):**
- Terminal sync protocol (handshake versioning, snapshot, reserve-numbers, push/pull, conflict resolution), branch sync, offline sale outbox + reserved QR numbers + VOID ops, 24h zero-duplicate soak proven in tests.

**Guest/QR (was: qrmenu only):**
- Guest sessions (per-device isolation, Phase 1), guest orders (server-repriced, idempotent), holds, call-waiter, self-order checkout + gateway webhooks, feedback + loyalty auto-join, WhatsApp loop, win-back campaigns, per-campaign repeat attribution.

**Channels & integrations:**
- Takeaway board (+ union with guest takeaways), public takeaway ordering (`/takeaway/:qrcode`), kiosk, customer display, token board, display service (order pickup calling).
- Marketplace outbound (5 providers) + 86 fan-out + aggregator payout variance; aggregator inbound webhooks (idempotent, signed).
- Franchise HQ publish, outlet margin compare, royalty invoicing (monthly job).

**Platform & ops:**
- RBAC scopes, outlets, roles, feature flags, staff invites, audit trail, client errors, 2FA (otplib), setup wizard, storage quota, support access, announcements, agency, licence, dashboard layout, email templates, imports/exports, files, tenant data, AI assistant + anomaly + imports, ops health (per-route p50/p95), scheduler jobs + watchdog, structured logging + request-id traceability, per-tenant rate limiting, tenant-scoping/SQL-interpolation/error-handling/inventory-writer CI gates.

## 3. Frontend — what was added

Old: 38 views (POS, Orders, Kitchen, Inventory, Invoices, Settings, QR menu, a few SuperAdmin pages).

Now: 460 files across 16 feature areas — `accounting` (24 pages), `ai`, `analytics` (ops health), `billing` (cash session, day close, discounts, GST settings, refunds, split bill, tips), `channels` (kiosk, takeaway board, menus, branding), `core` (outlets, roles, invites, flags), `customer` (portal, loyalty, gift cards, wallet), `dataops` (exports, file manager, import jobs, tenant data), `dining` (floors, QR sheet, waitlist, reservations), `guest` (QR dining, checkout, status, history, call waiter), `inventory` (bar count, kegs, requisitions, serials, wastage…), `kitchen`, `offline` (sync status, conflict queue, offline sales), `payments` (gateways, social), `platform` (2FA, setup wizard, security alerts, support), `workforce` (attendance, commissions, contracts, leave, payroll, roster).

Structural: POSPage **2219 → 286 lines** (cart reducer + hooks/components); single `ApiClient` enforced by gate; offline infrastructure (IndexedDB, outbox, sync client, reserved numbers); PWA precache; i18n guests namespace.

## 4. Database & migrations

- **Old:** one migration file + a 33-table dump (`restropro_saas.sql`, still in repo root as a historical artefact; superseded).
- **Now:** 41 migrations from `000_legacy_core` (baseline) through feature chains (core, billing, kitchen, inventory, workforce, dining, loyalty, notifications, GST, guest, accounting, payments, sync, AI, import/export, platform, RLS, channels, deep kitchen/inventory/ops, guest delivery, licences, growth, payment bridge, request-id, job-runs ms, batch-2 features, public takeaway). Fresh `docker compose up` builds from migrations alone (G-12 proven); `migrate:check` orders them; tenant-scoping scanner covers all 302 tables.

## 5. Security & integrity changes (the invisible half)

| Area | Before | Now |
|---|---|---|
| Checkout totals | client-supplied | server-priced; client totals ignored (G-01) |
| Stock | client recipeItems | server recipe lookup (G-02) |
| Payment | 1₹ could mark paid | full-balance enforcement (G-03) |
| Discounts | applied, approver null | manager approval enforced 403 (G-04) |
| Identities | global usernames, superadmin-by-username | per-tenant usernames, typed JWT (access/refresh/2FA audiences), token versioning (G-05–G-08) |
| CSRF | SameSite=None cookies | double-submit token, Lax default (G-09) |
| Secrets | `change-me-in-production` defaults | fail-fast preflight; compose `${VAR:?}` (G-11) |
| Tenancy | single WHERE clause | 302-table scan, fixtures fail closed (G-10) |
| Jobs | lock leaked (2 sessions) | single-session advisory lock + duplicate-interval suppression + watchdog (G-14) |
| Tracing | none | one request-id across logs/error-report/audit (G-15) |
| Financial parity | unverified | 100-cart paisa-exact proof in CI (G-16) |

## 6. Role flows (who can do what — new capabilities)

- **Guest (no login):** QR dine-in (order/track/pay/feedback), public takeaway (`/takeaway/:qrcode` + pickup slots + socket status), kiosk self-order, loyalty auto-join.
- **Waiter / Cashier:** register (dine-in/delivery/**takeaway** with packing), tables, QR orders, holds, day-close, shifts.
- **Manager/Admin:** discounts approval, voids with reason, stock adjustments, GST settings, staff management (per-tenant users), reports (87 builders), audit logs.
- **Kitchen:** KOT board + stations + prep stages + print jobs + labels; throttling queue.
- **Owner:** dashboard revenue, margin cockpit (top-5 losers + why), menu engineering matrix, outlet compare, franchise royalties.
- **Superadmin:** tenants, plans/subscriptions, payment gateways, platform health, support access, licence.
- **Franchise HQ:** recipe/price publish to outlets, margin benchmarks, royalty invoices.

## 7. What did NOT change

- No `src` file was deleted — the initial product surface (POS/kitchen/inventory/invoices/reports/QR) still exists, hardened in place.
- Old role model (admin/user) kept; SCOPES expanded underneath it.

## 8. Honest caveats (unchanged from the live assessment)

- Live external systems need credentials/hardware: Twilio WhatsApp, payment gateways, aggregator accounts, GST portal filing, printers/scanners. Code paths exist; production proof needs the operator's keys and hardware.
- Q-01–Q-06 answered + recorded (new checkout only, open signup, shared DB, VPS pilot, usernames never shadow superadmin, solo). Workbook + `ENGINEERING_EXECUTION.md` carry the full evidence trail.

## 9. Folder organisation (applied 2026-11-06)

```
Pos-System/
├─ archive/old-initial-version/   ← backend.zip, frontend.zip, restropro_saas.sql (moved from "old initial version/")
├─ backend/ frontend/ tools/ docs/ .github/
├─ docker-compose.yml  .env.example  backup-offsite.env.example
└─ ENGINEERING_EXECUTION.md  LAUNCH-SCOPE.md  RestroPro-Fix-Plan.xlsx
```

- `docs/` (untracked, your docs tooling) left in place.
- `DEPLOYMENT.md` shows as deleted in the working tree (pre-existing, not touched by this comparison) — restore with `git checkout -- DEPLOYMENT.md` if unintended.

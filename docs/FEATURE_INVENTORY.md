# Feature Inventory

The application mounts an always-on core spine plus add-on feature areas.
Source of truth: `backend/src/config/features.js` (53 add-ons, all enabled by
default) and `FEATURES.md` (catalogue with opt-outs). The SPA mirrors these
under `frontend/src/views/features/<area>/` with i18n catalogues under
`frontend/src/i18n/features/<area>/`.

| Area | Implementation | Status |
| --- | --- | --- |
| Core sell (POS, cart, checkout, payments, receipts) | `views/POSPage.jsx`, `backend/src/routes/pos.routes.js`, `services/checkout*`, `services/payment*` | Working; cash/card/UPI checkout E2E + 100-cart MySQL parity; discount selection control added to checkout dialog with per-role UI tests |
| Kitchen/KDS and prep stages | `views/features/kitchen/*`, `routes/kot.routes.js`, `routes/prep-stages.routes.js` | Working; E2E kitchen screen verified |
| Billing (invoices, discounts, coupons, day close, tips, split bill, refunds) | `views/features/billing/*`, matching backend routes | Working; gates corrected, discount SQL fixed, refund+credit note verified on MySQL |
| Reports and analytics | `views/features/analytics/*`, `views/ReportsPage.jsx`, `routes/reports.routes.js` | Working; reporting landing corrected |
| Inventory, purchasing, suppliers, transfers, serials | `views/features/inventory/*`, `routes/inventory.routes.js` and related | Working; PO receipt raises stock on MySQL; SQL-result defects fixed |
| Customers, loyalty, gift cards, wallet | `views/features/customer/*`, `routes/customers.routes.js`, `routes/wallet.routes.js` | Working (wallet provider features return explicit 501 when unconfigured) |
| Dining (tables, reservations, waitlist, feedback, QR menu) | `views/features/dining/*`, `views/QRMenuPage.jsx`, guest routes | Working; guest QR E2E uses the real API |
| Workforce (employees, attendance, schedule, payroll, staff meals) | `views/features/workforce/*`, matching backend routes | Working; guard aligned, payroll run→paid slip verified on MySQL |
| Channels (kiosk, waiter, delivery, social) | `views/KioskPage.jsx`, `views/WaiterPage.jsx`, channels APIs | Working; `/waiter` and `/kiosk/:code` routes restored |
| Payments/gateways (Stripe, Paystack, payment methods) | `views/features/payments/*`, `services/gateway*` | Working when provider keys are configured |
| Platform/superadmin (tenants, plans, gateways, support) | `views/SuperAdmin/*`, `routes/superadmin.routes.js` | Working; separate principal/route guard |
| Dataops (sync, import/export, audit, storage quota) | `views/features/dataops/*`, `routes/sync.routes.js`, `routes/tenant-data.routes.js` | Working; tenant-scoped |
| AI assistant/import/report | `views/features/ai/*`, `services/ai_*` | Working; returns explicit `AI_NOT_CONFIGURED` without a provider key |
| Offline POS | `src/infrastructure/offline/*`, `components/sync/*` | Working; E2E offline banner verified |

## Deferred / external prerequisites

- Apple Wallet pass generation returns 501 unless Apple certificates are
  configured (explicit, documented behaviour).
- AI features require a provider key.
- A small set of add-ons is opt-in by `LAUNCH_FEATURES`; the catalogue in
  `FEATURES.md` records each key and its opt-out.

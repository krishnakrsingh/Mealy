# Modules Map

Every API prefix mounted in `backend/src/app.js` (core) and `backend/src/routes/registry.js` (feature routers), mapped to frontend folders and addon keys.

## Core Mounts (`backend/src/app.js`)

| Prefix | Router | Frontend Area |
| :--- | :--- | :--- |
| `/api/v1/auth` | `auth.routes.js` | `LoginPage`, `RegistrationPage`, `RefreshPage`, `ForgotPasswordPage`, `ResetPasswordPage` |
| `/api/v1/settings` | `settings.routes.js` | `views/SettingsViews/` |
| `/api/v1/customers` | `customer.routes.js` | `CustomersPage`, `CustomersImportPage` |
| `/api/v1/reservations` | `reservation.routes.js` (only when `reservations` addon is off; otherwise `reservations-v2.routes.js` wraps it) | `ReservationPage` |
| `/api/v1/users` | `user.routes.js` | `UsersPage` |
| `/api/v1/menu-items` | `menu_item.routes.js` | `SettingsViews/MenuItemsSettingsPage`, `MenuItemViewPage` |
| `/api/v1/pos` | `pos.routes.js` | `POSPage`, `views/pos/` |
| `/api/v1/kitchen` | `kitchen.routes.js` | `KitchenPage` |
| `/api/v1/orders` | `orders.routes.js` | `OrdersPage` |
| `/api/v1/invoices` | `invoice.routes.js` | `InvoicesPage` |
| `/api/v1/dashboard` | `dashboard.routes.js` | `DashboardPage` |
| `/api/v1/reports` | `reports.routes.js` | `ReportsPage`, `views/reports/` |
| `/api/v1/qrmenu` | `qrmenu.routes.js` | `QRMenuPage`, `CartPage`, `TakeawayOrderPage` |
| `/api/v1/feedback` | `feedback.routes.js` | `FeedbackPage`, `FeedbackCollectPage` |
| `/api/v1/superadmin` | `superadmin.routes.js` | `views/SuperAdmin/` |
| `/api/v1/inventory` | `inventory.routes.js` | `InventoryPage`, `InventoryLogsPage`, `InventoryDashboard` |
| `/api/v1/plans` | `plans.routes.js` | `SuperAdminPlansPage`, `InActiveSubscriptionPage` |

## Feature Domains (`backend/src/routes/registry.js` + `frontend/src/views/features/`)

| Domain | Key API Prefixes | Frontend Folder |
| :--- | :--- | :--- |
| **Core Platform** | `/outlets`, `/roles`, `/feature-flags`, `/staff-invites`, `/audit` | `views/features/core/` |
| **Billing & Payments** | `/discounts`, `/coupons`, `/payments`, `/gateways`, `/pos-profiles`, `/cash-sessions`, `/shifts`, `/day-close`, `/gst`, `/number-policies`, `/closing-cycles`, `/held-orders`, `/bundles`, `/bar-tabs`, `/covers`, `/deposits`, `/consents`, `/staff-meals` | `views/features/billing/`, `views/features/payments/` |
| **Kitchen & Printing** | `/stations`, `/kot`, `/print-jobs`, `/printers`, `/print-templates`, `/prep-stages`, `/kitchen-messages`, `/labels` | `views/features/kitchen/` |
| **Inventory & Procurement** | `/suppliers`, `/purchase-orders`, `/stock-transfers`, `/locations`, `/inventory/procurement`, `/inventory/cost-changes`, `/serials`, `/production`, `/buffet`, `/bar`, `/requisitions`, `/quotations`, `/central-kitchen` | `views/features/inventory/` |
| **Workforce** | `/employees`, `/attendance`, `/schedule`, `/leave`, `/payroll`, `/commissions`, `/contracts` | `views/features/workforce/` |
| **Dining & Delivery** | `/floors`, `/tables`, `/reservations` (v2), `/waitlist`, `/loyalty`, `/delivery`, `/marketplace` | `views/features/dining/` |
| **Guest & Channels** | `/guest`, `/menus`, `/kiosk`, `/waiter`, `/branding`, `/public-menu`, `/qr-sheet`, `/token-board`, `/public-receipt`, `/display` | `views/features/guest/`, `views/features/channels/` |
| **Customer Portal** | `/customer-accounts`, `/wallet` | `views/features/customer/` |
| **Accounting** | `/accounting`, `/expenses` | `views/features/accounting/` |
| **Analytics & Comms** | `/notifications`, `/campaigns`, `/report-subscriptions`, `/ops`, `/integrations`, `/email-templates`, `/social` | `views/features/analytics/` |
| **AI** | `/ai` | `views/features/ai/` |
| **Offline Sync** | `/sync`, `/branch-sync` | `views/features/offline/` |
| **Data Ops** | `/imports`, `/exports`, `/files`, `/tenant-data` | `views/features/dataops/` |
| **Platform Ops** | `/account-identity`, `/setup-wizard`, `/storage-quota`, `/support`, `/announcements`, `/agency`, `/client-errors`, `/two-factor`, `/platform/licence`, `/dashboard-layout` | `views/features/platform/` |

## Frontend Shared UI Primitives

- `frontend/src/components/ui/` — general design system (`PageHeader`, `States`, `StatusBadge`, `VirtualTable`, `Tabs`, `Toast`, etc.)
- `frontend/src/components/ui/featurePrimitives.jsx` — shared card/button/field/state primitives used by `billing/ui.jsx`, `workforce/ui.jsx`, `payments/ui.jsx`, `inventory/ui.jsx`.
- `frontend/src/components/ui/sectionPrimitives.jsx` — shared section/table/status primitives used by `accounting/ui.jsx`, `ai/ui.jsx`, `analytics/ui.jsx`, `dataops/ui.jsx`.
- `frontend/src/components/ui/StateBlock.jsx` — shared loading/error/empty wrapper used by `customer/ui.jsx`, `dining/ui.jsx`.
- `frontend/src/components/navConfig.jsx` — sidebar structure + RBAC/plan filtering (extracted from `Navbar.jsx`).
- `frontend/src/components/ReservationStatusBoard.jsx` — v2 reservation status board (extracted from `ReservationPage.jsx`).

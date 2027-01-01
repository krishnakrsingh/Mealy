# Modules Map

Focused flagship surface after pruning low-signal ERP sprawl (agency, social, campaigns, double-entry accounting, payroll/HR ERP, buffet/bar/serials/central-kitchen, regional stub gateways, and unimplemented integrations).

## Core Mounts (`backend/src/app.js`)

| Prefix | Router | Frontend Area |
| :--- | :--- | :--- |
| `/api/v1/auth` | `auth.routes.js` | `LoginPage`, `RegistrationPage`, `RefreshPage`, `ForgotPasswordPage`, `ResetPasswordPage` |
| `/api/v1/settings` | `settings.routes.js` | `views/SettingsViews/` |
| `/api/v1/customers` | `customer.routes.js` | `CustomersPage`, `CustomersImportPage` |
| `/api/v1/reservations` | `reservation.routes.js` (when `reservations` addon is off; otherwise `reservations-v2.routes.js`) | `ReservationPage` |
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

## Feature Domains (`backend/src/routes/registry.js`)

| Domain | API Prefixes | Frontend Folder |
| :--- | :--- | :--- |
| **Core Platform** | `/outlets`, `/roles`, `/feature-flags`, `/staff-invites`, `/audit` | `views/features/core/` |
| **Billing & Payments** | `/discounts`, `/coupons`, `/payments`, `/gateways` (**Razorpay, Cash, Sandbox**), `/pos-profiles`, `/cash-sessions`, `/shifts`, `/day-close`, `/gst`, `/number-policies`, `/closing-cycles`, `/held-orders` | `views/features/billing/`, `views/features/payments/` |
| **Kitchen & Printing** | `/stations`, `/kot`, `/print-jobs`, `/printers`, `/print-templates`, `/prep-stages`, `/kitchen-messages`, `/labels` | `views/features/kitchen/` |
| **Dining & Delivery** | `/floors`, `/tables`, `/reservations` (v2), `/waitlist`, `/loyalty`, `/delivery` | `views/features/dining/` |
| **Guest & Channels** | `/guest`, `/menus`, `/kiosk`, `/waiter` | `views/features/guest/`, `views/features/channels/`, `KioskPage`, `WaiterPage` |
| **AI Assistant** | `/ai` | `views/features/ai/` |
| **Offline Sync** | `/sync` | `views/features/offline/` |
| **Analytics & Ops** | `/notifications`, `/ops` | `views/features/analytics/` |
| **Data Ops** | `/imports`, `/exports`, `/files`, `/tenant-data` | `views/features/dataops/` |
| **Platform Ops** | `/account-identity`, `/setup-wizard`, `/storage-quota`, `/support`, `/client-errors`, `/two-factor`, `/dashboard-layout` | `views/features/platform/` |

## Modularized Services & UI Kits

- `backend/src/services/ai_tools/` — `pure`, `sales_menu_orders`, `ops_tools`, `finance_shift_res`
- `backend/src/services/pos/` — `init`, `pricing`, `qr_orders`
- `backend/src/services/sync/` — `pure`, `mysql_adapter`
- `backend/src/services/kot/` — `pure`, `analytics`
- `frontend/src/components/ui/` — `featurePrimitives.jsx`, `sectionPrimitives.jsx`, `StateBlock.jsx`
- `frontend/src/components/navConfig.jsx` & `ReservationStatusBoard.jsx`

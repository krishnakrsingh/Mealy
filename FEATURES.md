# RestroPro POS — Feature Catalogue (`LAUNCH_FEATURES`)

Every feature area in RestroPro is mounted under a single environment switch:
backend reads `LAUNCH_FEATURES` (`backend/src/config/features.js`). Route
activation happens in `backend/src/routes/registry.js`, which only mounts an
add-on router when its key is enabled.

> **Current default: all 53 add-ons are ON.** An unset or empty `LAUNCH_FEATURES`
> mounts every add-on at boot, exactly like `LAUNCH_FEATURES=all`; an operator
> can narrow the set or opt out to the spine (see [Opt-out](#how-to-opt-out-spine-only)).
> The always-mounted core spine is listed first.

Values accepted:

| Value | Effect |
|---|---|
| unset / empty / `all` (default) | Mount every add-on (53 keys, verified via `require('./backend/src/config/features').addonKeys().length`). Unset/empty is the default and behaves exactly like `all`. |
| `key1,key2,…` | Mount only the named add-ons (unknown keys are ignored). |
| `none` / `spine` | Mount the core spine only (opt-out). |

## Core spine (always mounted)

The launch loop **sell → kitchen → bill → report** plus platform/admin basics.
These are never gated by `LAUNCH_FEATURES`:

| Area | Registry paths |
|---|---|
| Core POS / register / checkout | `src/app.js` POS mounts, `/api/v1/orders`, `/api/v1/invoices` (mounted in `app.js`) |
| Kitchen (KOT, stations, printers, print jobs/templates, prep stages, labels, kitchen messages) | `/api/v1/kot`, `/api/v1/stations`, `/api/v1/printers`, `/api/v1/print-jobs`, `/api/v1/print-templates`, `/api/v1/prep-stages`, `/api/v1/kitchen-messages`, `/api/v1/labels` |
| Billing and payments | `/api/v1/payments`, `/api/v1/gateways`, `/api/v1/discounts`, `/api/v1/coupons`, `/api/v1/cash-sessions`, `/api/v1/shifts`, `/api/v1/day-close`, `/api/v1/closing-cycles`, `/api/v1/pos-profiles`, `/api/v1/number-policies`, `/api/v1/held-orders` |
| GST and tax | `/api/v1/gst` |
| Dining operations | `/api/v1/tables`, `/api/v1/menus` |
| Inventory correctness (deduction only) | `applyInventoryDeduction` inside the checkout transaction (no route) |
| Platform and administration | `/api/v1/outlets`, `/api/v1/roles`, `/api/v1/feature-flags`, `/api/v1/staff-invites`, `/api/v1/audit`, `/api/v1/account-identity`, `/api/v1/two-factor`, `/api/v1/setup-wizard`, `/api/v1/storage-quota`, `/api/v1/support`, `/api/v1/client-errors`, `/api/v1/platform/licence`, `/api/v1/dashboard-layout`, `/api/v1/email-templates`, `/api/v1/imports`, `/api/v1/exports`, `/api/v1/files`, `/api/v1/tenant-data` |
| Offline POS | `/api/v1/sync` |
| Reporting | `/api/v1/reports`, `/api/v1/dashboard`, `/api/v1/settings`, `/api/v1/users`, `/api/v1/menu-items`, `/api/v1/customers` (mounted in `app.js`) |
| Notifications and ops | `/api/v1/notifications`, `/api/v1/ops` |

## Add-ons (53, mounted when enabled)

Order matches `ADDON_KEYS` in `backend/src/config/features.js`. Each row:

| # | Key | Registry path | Frontend area | What it does | DB / migration |
|---|---|---|---|---|---|
| 1 | `guest` | `/api/v1/guest` | `views/features/guest/*`, `QRMenuPage.jsx`, `TakeawayOrderPage.jsx` | QR self-ordering and takeaway (public requester). | `guest_sessions`, `self_order_checkouts`, `menus`, `menu_items_map`, `guest_menu_settings`, `table_pin_attempts` — `2026_10_22_010_guest_qr`, `2026_10_22_012_guest` |
| 2 | `social` | `/api/v1/social` | `features/payments/SocialPostsPage.jsx`, `SocialIntegrationsPage` | Social integrations and post management. | `social_integrations`, `social_posts` — `2026_10_22_021_payments_comms` |
| 3 | `commissions` | `/api/v1/commissions` | `features/workforce/CommissionsPage.jsx` | Staff commission rates and payouts. | `commission_rates`, `commission_payouts`, `commission_payout_items`, `commission_entries` — `2026_10_22_032_ops_deep` |
| 4 | `contracts` | `/api/v1/contracts` | `features/workforce/ContractsPage.jsx`, `ContractTemplatesPage.jsx` | Employee contracts, versions and documents. | `staff_contracts`, `staff_contract_versions`, `staff_contract_documents`, `staff_contract_templates` — `2026_10_22_032_ops_deep` |
| 5 | `covers` | `/api/v1/covers` | `features/billing/CoversPage.jsx` | Covers / complimentary items on an order. | `covers`, `cover_redemptions` — `2026_10_22_032_ops_deep` |
| 6 | `deposits` | `/api/v1/deposits` | POS billing dialogs (`features/billing/*`, checkout) | Order deposits (advance amounts against a bill). | `order_deposits` — `2026_10_22_032_ops_deep` |
| 7 | `bundles` | `/api/v1/bundles` | POS order dialogs (order bundles) | Bundled items sold as one order line/group. | `order_bundles`, `order_bundle_items` — `2026_10_22_035_growth_ops` |
| 8 | `consents` | `/api/v1/consents` | Customer consent dialogs (`features/customer/*`) | Customer consent records (marketing/privacy). | `customer_consents` — `2026_10_22_035_growth_ops` |
| 9 | `bar-tabs` | `/api/v1/bar-tabs` | POS bar-tab dialogs | Open/park bar tabs until settlement. | `bar_tabs`, `bar_tab_items` — `2026_10_22_035_growth_ops` |
| 10 | `staff-meals` | `/api/v1/staff-meals` | Billing/POS (staff-meal entry) | Staff meal charges and settlement. | `staff_meals` — `2026_10_22_035_growth_ops` |
| 11 | `suppliers` | `/api/v1/suppliers` | `features/inventory/SuppliersPage.jsx` | Supplier directory and supplier items/invoices. | `suppliers`, `supplier_items`, `supplier_invoices` — `2026_10_22_004_inventory_procurement`, `2026_10_22_015_inventory` |
| 12 | `purchase-orders` | `/api/v1/purchase-orders` | `features/inventory/PurchaseOrdersPage.jsx`, `PurchaseOrderDetailPage.jsx` | Purchase orders and goods receipts. | `purchase_orders`, `purchase_order_items`, `purchase_receipts`, `purchase_receipt_items`, `po_number_counters` — `2026_10_22_004_inventory_procurement`, `2026_10_22_015_inventory` |
| 13 | `stock-transfers` | `/api/v1/stock-transfers` | `features/inventory/StockTransfersPage.jsx` | Stock transfers between locations. | `stock_transfers`, `stock_transfer_items` — `2026_10_22_004_inventory_procurement` |
| 14 | `locations` | `/api/v1/locations` | `features/inventory/LocationsPage.jsx` | Inventory locations and per-location stock. | `locations`, `location_stock` — `2026_10_22_004_inventory_procurement` |
| 15 | `procurement` | `/api/v1/inventory/procurement` | Inventory procurement (PO + requisition pages) | Internal purchase requisitions and procurement flow. | `purchase_requisitions`, `purchase_requisition_items` — `2026_10_22_031_inventory_deep` (with `2026_10_22_004_inventory_procurement`) |
| 16 | `cost-changes` | `/api/v1/inventory/cost-changes` | `features/inventory/RecipeCostPage.jsx` | Ingredient/item cost change log and recipe costing. | `cost_change_log` — `2026_10_22_035_growth_ops` |
| 17 | `serials` | `/api/v1/serials` | `features/inventory/SerialNumbersPage.jsx` | Serial number tracking and movements. | `serial_numbers`, `serial_movements` — `2026_10_22_031_inventory_deep` |
| 18 | `production` | `/api/v1/production` | `features/inventory/ProductionPage.jsx` | Production batches and their items. | `production_batches`, `production_batch_items` — `2026_10_22_031_inventory_deep` |
| 19 | `buffet` | `/api/v1/buffet` | `features/inventory/BuffetPage.jsx` | Buffet menus and sessions. | `buffet_menus`, `buffet_menu_items`, `buffet_sessions` — `2026_10_22_031_inventory_deep` |
| 20 | `bar` | `/api/v1/bar` | `features/inventory/BarCountPage.jsx`, `KegsPage.jsx`, `LiquorRegisterPage.jsx` | Bar stock counts, keg changes, liquor register. | `bar_counts`, `bar_count_lines`, `keg_changes`, `liquor_register` — `2026_10_22_031_inventory_deep` |
| 21 | `requisitions` | `/api/v1/requisitions` | `features/inventory/RequisitionsPage.jsx` | Internal stock requisitions. | `stock_requisitions`, `requisition_items` — `2026_10_22_031_inventory_deep` |
| 22 | `quotations` | `/api/v1/quotations` | `features/inventory/QuotationsPage.jsx`, `QuotationComparePage.jsx` | Supplier quotations and comparison. | `supplier_quotations`, `supplier_quotation_items` — `2026_10_22_031_inventory_deep` |
| 23 | `central-kitchen` | `/api/v1/central-kitchen` | `features/inventory/CentralKitchenPage.jsx` | Central kitchen batches and transfers to outlets. | `central_kitchen_batches`, `central_batch_items`, `central_batch_transfers`, `central_transfer_items` — `2026_10_22_031_inventory_deep` |
| 24 | `employees` | `/api/v1/employees` | `features/workforce/EmployeesPage.jsx`, `EmployeeDetailPage.jsx`, `DepartmentsPage.jsx` | Employee directory, departments, positions. | `employees`, `departments`, `positions`, `cost_centers` — `2026_10_22_005_workforce` |
| 25 | `attendance` | `/api/v1/attendance` | `features/workforce/AttendancePage.jsx` | Attendance entries, breaks and adjustments. | `attendance_entries`, `attendance_breaks`, `attendance_adjustments`, `venue_clockin_secrets` — `2026_10_22_005_workforce`, `2026_10_22_016_workforce` |
| 26 | `schedule` | `/api/v1/schedule` | `features/workforce/RosterPage.jsx` | Shift templates, employee shifts and roster. | `shift_templates`, `employee_shifts` — `2026_10_22_005_workforce` |
| 27 | `leave` | `/api/v1/leave` | `features/workforce/LeavePage.jsx`, `LeaveTypesPage.jsx`, `HolidaysPage.jsx` | Leave types, requests, balances and ledger. | `leave_types`, `leave_requests`, `leave_balances`, `leave_ledger`, `public_holidays` — `2026_10_22_005_workforce`, `2026_10_22_016_workforce` |
| 28 | `payroll` | `/api/v1/payroll` | `features/workforce/PayrollRunsPage.jsx`, `PayProfilesPage.jsx`, `LabourCostPage.jsx` | Pay profiles, payroll runs/slips and adjustments. | `pay_profiles`, `payroll_runs`, `payroll_slips`, `payroll_adjustments` — `2026_10_22_005_workforce`, `2026_10_22_016_workforce` |
| 29 | `floors` | `/api/v1/floors` | `features/dining/FloorsPage.jsx`, `FloorPlanPage.jsx`, `TableMapPage.jsx` | Dining floors, table groups and floor assignment. | `floors`, `table_groups`, `table_group_members`, `floor_waiters` — `2026_10_22_006_tables_reservations`, `2026_10_22_017_dining` |
| 30 | `reservations` | `/api/v1/reservations` | `views/ReservationPage.jsx`, `features/dining/PublicReservationPage.jsx` | Reservations v2 (slots, public booking token). | `reservations`, `reservation_slots` — `2026_10_22_000_legacy_core`, `2026_10_22_006_tables_reservations` |
| 31 | `waitlist` | `/api/v1/waitlist` | `features/dining/WaitlistPage.jsx` | Waitlist entries. | `waitlist_entries` — `2026_10_22_006_tables_reservations` |
| 32 | `loyalty` | `/api/v1/loyalty` | `features/dining/LoyaltyPage.jsx`, `LoyaltyMembersPage.jsx`, `GiftCardsPage.jsx`, `customer/CustomerLoyaltyPage.jsx` | Loyalty programs/tiers/memberships, gift cards. | `loyalty_programs`, `loyalty_tiers`, `loyalty_memberships`, `loyalty_transactions`, `gift_cards`, `gift_card_transactions` — `2026_10_22_007_loyalty_delivery` |
| 33 | `delivery` | `/api/v1/delivery` | `features/dining/DeliveryBoardPage.jsx`, `DeliveryZonesPage.jsx`, `CouriersPage.jsx`, `DeliveryBannersPage.jsx` | Delivery zones, couriers, delivery orders/tracking. | `delivery_zones`, `couriers`, `delivery_orders`, `delivery_tracking_events`, `delivery_banners`, `aggregator_integrations` — `2026_10_22_007_loyalty_delivery`, `2026_10_22_033_guest_delivery` |
| 34 | `campaigns` | `/api/v1/campaigns` | `features/analytics/CampaignsPage.jsx` | Marketing campaigns and recipients. | `campaigns`, `campaign_recipients` — `2026_10_22_008_notifications`, `2026_10_22_018_analytics` |
| 35 | `report-subscriptions` | `/api/v1/report-subscriptions` | `features/analytics/ReportSubscriptionsPage.jsx` | Scheduled report subscriptions/digests. | `report_subscriptions`, `report_digest_runs` — `2026_10_22_008_notifications`, `2026_10_22_018_analytics` |
| 36 | `integrations` | `/api/v1/integrations` | `features/analytics/IntegrationsPage.jsx` | Third-party integration catalogue and runs. | `integration_configs`, `integration_runs`, `aggregator_integrations` — `2026_10_22_018_analytics`, `2026_10_22_007_loyalty_delivery` |
| 37 | `accounting` | `/api/v1/accounting` | `features/accounting/*` (chart, journals, trial balance, P&L, balance sheet, bank, budgets, period closing) | Full general-ledger accounting. | `chart_of_accounts`, `journal_entries*`, `gl_entries`, `payment_entries*`, `bank_*`, `budgets*`, `accounting_periods`, `posting_rules`, `account_mapping` — `2026_10_22_020_accounting` |
| 38 | `expenses` | `/api/v1/expenses` | `features/accounting/ExpensesPage.jsx` | Business expenses. | `expenses` — `2026_10_22_020_accounting` |
| 39 | `ai` | `/api/v1/ai` | `features/ai/*` (`AiAssistantPage`, `AiImportPage`, `AiReportPage`, `AiUsagePage`, `AiWarningsPage`) | AI assistant, imports, reports, anomaly warnings. | `ai_tenant_settings`, `ai_provider_profiles`, `ai_usage_*`, `ai_conversations`, `ai_messages`, `ai_anomalies` — `2026_10_22_023_ai` |
| 40 | `branch-sync` | `/api/v1/branch-sync` | `features/offline/*` (SyncStatus, ConflictQueue, OfflineSales) | Multi-branch sync (changes + cursors). | `branch_changes`, `branch_sync_cursors` — `2026_10_22_022_sync` |
| 41 | `kiosk` | `/api/v1/kiosk` | `views/KioskPage.jsx`, `features/channels/KioskSettingsPage.jsx` | Self-service kiosk channel. | `kiosk_sessions`, `channel_settings` — `2026_10_22_029_channels` |
| 42 | `waiter` | `/api/v1/waiter` | `views/WaiterPage.jsx` | Waiter-mode ordering and payment requests. | `waiter_payment_requests`, `channel_settings` — `2026_10_22_029_channels` |
| 43 | `branding` | `/api/v1/branding` | `features/channels/BrandingPage.jsx` | Tenant branding. | `brand_settings` — `2026_10_22_029_channels` |
| 44 | `customer-accounts` | `/api/v1/customer-accounts` | `features/customer/CustomerPortalPage.jsx`, `CustomerLoginPage.jsx`, `CustomerRegisterPage.jsx`, `CustomerOrdersPage.jsx`, `CustomerProfilePage.jsx` (`/portal/*`) | Customer portal accounts. | `customer_accounts`, `customer_account_sessions`, `customer_account_tokens`, `customer_favourites`, `customer_login_attempts` — `2026_10_22_025_customer_accounts` |
| 45 | `wallet` | `/api/v1/wallet` | `features/customer/WalletButtons.jsx`, `CustomerGiftCardsPage.jsx` | Customer wallets (passes/tokens, gift cards). | `wallet_passes`, `wallet_tokens` — `2026_10_22_025_customer_accounts` |
| 46 | `display` | `/api/v1/display` | `features/customer/CustomerDisplayPage.jsx` (`/display/:outletId`) | Customer-facing now-serving display. | `display_now_serving` — `2026_10_22_025_customer_accounts` |
| 47 | `public-receipt` | `/api/v1/public-receipt` | `views/PrintReceiptPage.jsx` | Public receipt lookup/view. | No dedicated tables — reads core `invoices`/`orders` (`2026_10_22_000_legacy_core`) |
| 48 | `marketplace` | `/api/v1/marketplace` | `features/dining/MarketplacePage.jsx` | Marketplace item mapping and outbound events. | `marketplace_item_map`, `marketplace_outbound_events`, `marketplace_outbound_queue` — `2026_10_22_033_guest_delivery` |
| 49 | `qr-sheet` | `/api/v1/qr-sheet` | `features/dining/QrSheetPage.jsx` | Printable QR sheets for tables/menus. | No dedicated tables — prints from `menus`/`menu_items_map` (`2026_10_22_010_guest_qr`) |
| 50 | `token-board` | `/api/v1/token-board` | `features/dining/TokenBoardPage.jsx`, `views/PrintTokenPage.jsx` | Token/pickup display board. | `token_sequences` — `2026_10_22_000_legacy_core` |
| 51 | `public-menu` | `/api/v1/public-menu` | `views/QRMenuPage.jsx`, `features/channels/MenusPage.jsx` | Public menu pages. | `public_menu_settings` — `2026_10_22_033_guest_delivery` |
| 52 | `agency` | `/api/v1/agency` | `features/platform/AgencyPage.jsx` | Agency/multi-tenant management and franchise publish layer. | `agents`, `agent_tenants` — `2026_10_22_027_platform`; `franchise_publish`, `franchise_agreements`, `franchise_royalty_invoices` — `2026_11_06_001_batch2_features` |
| 53 | `announcements` | `/api/v1/announcements` | `features/platform/AnnouncementsPage.jsx` | Platform announcements and targeting. | `announcements`, `announcement_targets`, `announcement_dismissals` — `2026_10_22_027_platform` |

## How to opt out (spine-only)

```properties
# .env (Docker Compose) or backend/.env (non-Docker)
LAUNCH_FEATURES=none
```

Both `none` and `spine` mount only the core spine. Leave `LAUNCH_FEATURES`
unset/empty (or set `all`) to mount every add-on — that is the default. Unknown
keys are ignored, so `LAUNCH_FEATURES=none` grants nothing but the spine. To
mount a subset instead, list keys explicitly, e.g.
`LAUNCH_FEATURES=guest,kiosk,agency`.

Composer note: `docker-compose.yml` must pass `LAUNCH_FEATURES` through to the
backend service (`environment: LAUNCH_FEATURES: ${LAUNCH_FEATURES:-all}`) for
the Compose flow to honour the `.env` value.

## Attack-surface note

Enabling everything widens the API surface: all 53 add-on routers mount, so
every gated route becomes reachable (subject to auth + per-tenant plans/scopes,
which still apply — `LAUNCH_FEATURES` is an environment gate, not an
authorization decision). Per-tenant capability and role/scope checks continue
to enforce per-tenant plans/scopes on each route. Since all add-ons mount by
default, this is the default posture and warrants review: every mounted router
is new code that can leak tenant data or skip a price check if it is
under-hardened — review the add-ons you expose, apply rate limits, and run the
launch-scope tests (`backend/test/platform/launch_scope.test.js`) after changing
the value.

Count note: `ADDON_KEYS` in `backend/src/config/features.js` holds 53 keys
(the registry has 53 `addon:` entries and 43 always-mounted core routes —
96 routes total). Any external brief stating 54 should be read as 53.

Notes: `2026_11_06_001_batch2_features` also adds `eway_bills` (GST e-way bill
flow) and `aggregator_payouts` (expected-vs-actual aggregator reconciliation)
used by delivery/integrations — additive tables that apply even on spine-only
deploys. `frontend/.env` / `frontend/.env.production` carry no feature-flag
variables (`VITE_*` is build-time origins/keys only); the frontend does not gate
on `LAUNCH_FEATURES`.

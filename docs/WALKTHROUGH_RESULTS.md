# Manual-style browser walkthrough results

Generated from the step-by-step records in `frontend/test-results/walkthrough/*.json`.
Each step opened the screen in a real browser, filled every visible editable field,
clicked every safe business action, captured a screenshot, and recorded API failures
and uncaught page errors. Destructive actions were excluded.

## Summary

| Role | Screens | Forms filled | Safe actions | Blank | Runtime errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| accountant@demo.test | 6 | 6 | 10 | 0 | 0 |
| admin@demo.test | 203 | 185 | 337 | 0 | 0 |
| cashier@demo.test | 4 | 4 | 12 | 0 | 0 |
| chef@demo.test | 2 | 2 | 9 | 0 | 0 |
| manager@demo.test | 11 | 11 | 36 | 0 | 0 |
| storemanager@demo.test | 5 | 5 | 17 | 0 | 0 |
| waiter@demo.test | 3 | 3 | 11 | 0 | 0 |

All steps recorded **0 blank screens and 0 uncaught runtime errors**.

## accountant@demo.test

| # | Route | Fields | Actions | API failures | Screenshot |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `/dashboard/home` | 1 | Search K | 1 | `test-results/walkthrough/accountant_demo_test_000_dashboard_home.png` |
| 2 | `/dashboard/accounting/chart-of-accounts` | 1 | Search K, Seed the default chart, New account | 1 | `test-results/walkthrough/accountant_demo_test_001_dashboard_accounting_chart_of_accounts.png` |
| 3 | `/dashboard/accounting/trial-balance` | 1 | Search K, Refresh | 1 | `test-results/walkthrough/accountant_demo_test_002_dashboard_accounting_trial_balance.png` |
| 4 | `/dashboard/accounting/profit-loss` | 1 | Search K, Refresh | 1 | `test-results/walkthrough/accountant_demo_test_003_dashboard_accounting_profit_loss.png` |
| 5 | `/dashboard/reports` | 1 | Search K | 1 | `test-results/walkthrough/accountant_demo_test_004_dashboard_reports.png` |
| 6 | `/dashboard/workforce/payroll` | 1 | Search K | 1 | `test-results/walkthrough/accountant_demo_test_005_dashboard_workforce_payroll.png` |

## admin@demo.test

| # | Route | Fields | Actions | API failures | Screenshot |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `/` | 2 | — | 0 | `test-results/walkthrough/admin_demo_test_000_.png` |
| 2 | `/book` | 7 | Request the booking | 0 | `test-results/walkthrough/admin_demo_test_001_book.png` |
| 3 | `/book/1` | 7 | — | 1 | `test-results/walkthrough/admin_demo_test_002_book_1.png` |
| 4 | `/cancelled-payment` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_003_cancelled_payment.png` |
| 5 | `/dashboard` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_004_dashboard.png` |
| 6 | `/dashboard/accounting/account-mapping` | 12 | Search K, Refresh, Save, Save | 0 | `test-results/walkthrough/admin_demo_test_005_dashboard_accounting_account_mapping.png` |
| 7 | `/dashboard/accounting/aged-payables` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_006_dashboard_accounting_aged_payables.png` |
| 8 | `/dashboard/accounting/aged-receivables` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_007_dashboard_accounting_aged_receivables.png` |
| 9 | `/dashboard/accounting/audit` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_008_dashboard_accounting_audit.png` |
| 10 | `/dashboard/accounting/balance-sheet` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_009_dashboard_accounting_balance_sheet.png` |
| 11 | `/dashboard/accounting/bank-accounts` | 1 | Search K, Refresh, New bank account | 0 | `test-results/walkthrough/admin_demo_test_010_dashboard_accounting_bank_accounts.png` |
| 12 | `/dashboard/accounting/bank-reconciliation` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_011_dashboard_accounting_bank_reconciliation.png` |
| 13 | `/dashboard/accounting/budgets` | 1 | Search K, Refresh, New budget | 0 | `test-results/walkthrough/admin_demo_test_012_dashboard_accounting_budgets.png` |
| 14 | `/dashboard/accounting/cash-flow` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_013_dashboard_accounting_cash_flow.png` |
| 15 | `/dashboard/accounting/chart-of-accounts` | 1 | Search K, Seed the default chart, New account | 0 | `test-results/walkthrough/admin_demo_test_014_dashboard_accounting_chart_of_accounts.png` |
| 16 | `/dashboard/accounting/expenses` | 1 | Search K, Refresh, New expense | 0 | `test-results/walkthrough/admin_demo_test_015_dashboard_accounting_expenses.png` |
| 17 | `/dashboard/accounting/fiscal-years` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_016_dashboard_accounting_fiscal_years.png` |
| 18 | `/dashboard/accounting/journal-entries` | 2 | Search K | 0 | `test-results/walkthrough/admin_demo_test_017_dashboard_accounting_journal_entries.png` |
| 19 | `/dashboard/accounting/journal-entries/1` | 1 | Search K, Try again | 1 | `test-results/walkthrough/admin_demo_test_018_dashboard_accounting_journal_entries_1.png` |
| 20 | `/dashboard/accounting/payment-entries` | 2 | Search K | 0 | `test-results/walkthrough/admin_demo_test_019_dashboard_accounting_payment_entries.png` |
| 21 | `/dashboard/accounting/period-closing` | 1 | Search K, Refresh, New period | 0 | `test-results/walkthrough/admin_demo_test_020_dashboard_accounting_period_closing.png` |
| 22 | `/dashboard/accounting/profit-loss` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_021_dashboard_accounting_profit_loss.png` |
| 23 | `/dashboard/accounting/trial-balance` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_022_dashboard_accounting_trial_balance.png` |
| 24 | `/dashboard/ai/assistant` | 2 | Search K, New conversation, Refresh | 0 | `test-results/walkthrough/admin_demo_test_023_dashboard_ai_assistant.png` |
| 25 | `/dashboard/ai/import` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_024_dashboard_ai_import.png` |
| 26 | `/dashboard/ai/proposals` | 2 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_025_dashboard_ai_proposals.png` |
| 27 | `/dashboard/ai/recipe-import` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_026_dashboard_ai_recipe_import.png` |
| 28 | `/dashboard/ai/report` | 3 | Search K | 0 | `test-results/walkthrough/admin_demo_test_027_dashboard_ai_report.png` |
| 29 | `/dashboard/ai/usage` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_028_dashboard_ai_usage.png` |
| 30 | `/dashboard/ai/warnings` | 2 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_029_dashboard_ai_warnings.png` |
| 31 | `/dashboard/analytics/campaigns` | 5 | Search K, Refresh, Save | 1 | `test-results/walkthrough/admin_demo_test_030_dashboard_analytics_campaigns.png` |
| 32 | `/dashboard/analytics/integrations` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_031_dashboard_analytics_integrations.png` |
| 33 | `/dashboard/analytics/notification-templates` | 6 | Search K, Refresh, Save | 0 | `test-results/walkthrough/admin_demo_test_032_dashboard_analytics_notification_templates.png` |
| 34 | `/dashboard/analytics/notifications` | 1 | Search K, New notification, Refresh | 0 | `test-results/walkthrough/admin_demo_test_033_dashboard_analytics_notifications.png` |
| 35 | `/dashboard/analytics/ops-health` | 1 | Search K, Refresh, Run now, Run now | 0 | `test-results/walkthrough/admin_demo_test_034_dashboard_analytics_ops_health.png` |
| 36 | `/dashboard/analytics/report-subscriptions` | 5 | Search K, Refresh, Save | 1 | `test-results/walkthrough/admin_demo_test_035_dashboard_analytics_report_subscriptions.png` |
| 37 | `/dashboard/audit-log` | 4 | Search K | 0 | `test-results/walkthrough/admin_demo_test_036_dashboard_audit_log.png` |
| 38 | `/dashboard/billing/cash-session` | 2 | Search K, Add, Open a cash session | 1 | `test-results/walkthrough/admin_demo_test_037_dashboard_billing_cash_session.png` |
| 39 | `/dashboard/billing/coupons` | 10 | Search K, Save | 2 | `test-results/walkthrough/admin_demo_test_038_dashboard_billing_coupons.png` |
| 40 | `/dashboard/billing/covers` | 11 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_039_dashboard_billing_covers.png` |
| 41 | `/dashboard/billing/day-close` | 2 | Search K | 0 | `test-results/walkthrough/admin_demo_test_040_dashboard_billing_day_close.png` |
| 42 | `/dashboard/billing/day-close-settings` | 6 | Search K, Save, Refresh, Start closing | 1 | `test-results/walkthrough/admin_demo_test_041_dashboard_billing_day_close_settings.png` |
| 43 | `/dashboard/billing/discounts` | 15 | Search K, Save, Edit | 0 | `test-results/walkthrough/admin_demo_test_042_dashboard_billing_discounts.png` |
| 44 | `/dashboard/billing/gst` | 13 | Search K, Save, Save, Save | 0 | `test-results/walkthrough/admin_demo_test_043_dashboard_billing_gst.png` |
| 45 | `/dashboard/billing/number-policies` | 6 | Search K, Save | 0 | `test-results/walkthrough/admin_demo_test_044_dashboard_billing_number_policies.png` |
| 46 | `/dashboard/billing/payment-methods` | 13 | Search K, Save, Edit, Edit | 0 | `test-results/walkthrough/admin_demo_test_045_dashboard_billing_payment_methods.png` |
| 47 | `/dashboard/billing/refunds` | 4 | Search K | 0 | `test-results/walkthrough/admin_demo_test_046_dashboard_billing_refunds.png` |
| 48 | `/dashboard/billing/shifts` | 3 | Search K, Open a shift | 1 | `test-results/walkthrough/admin_demo_test_047_dashboard_billing_shifts.png` |
| 49 | `/dashboard/billing/split-bill` | 4 | Search K, Add, Preview the split | 0 | `test-results/walkthrough/admin_demo_test_048_dashboard_billing_split_bill.png` |
| 50 | `/dashboard/billing/tips` | 5 | Search K, Add, Create a tip pool | 1 | `test-results/walkthrough/admin_demo_test_049_dashboard_billing_tips.png` |
| 51 | `/dashboard/channels/branding` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_050_dashboard_channels_branding.png` |
| 52 | `/dashboard/channels/kiosk-settings` | 4 | Search K, Save | 1 | `test-results/walkthrough/admin_demo_test_051_dashboard_channels_kiosk_settings.png` |
| 53 | `/dashboard/channels/menu-items` | 2 | Search K, Add a dish | 0 | `test-results/walkthrough/admin_demo_test_052_dashboard_channels_menu_items.png` |
| 54 | `/dashboard/channels/menus` | 2 | Search K, New menu, Manage the dishes, Edit Demo Menu | 0 | `test-results/walkthrough/admin_demo_test_053_dashboard_channels_menus.png` |
| 55 | `/dashboard/channels/takeaway` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_054_dashboard_channels_takeaway.png` |
| 56 | `/dashboard/contact-support` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_055_dashboard_contact_support.png` |
| 57 | `/dashboard/customers` | 11 | Search K, New, Search, Save | 1 | `test-results/walkthrough/admin_demo_test_056_dashboard_customers.png` |
| 58 | `/dashboard/customers/import` | 1 | Search K, Download Template | 0 | `test-results/walkthrough/admin_demo_test_057_dashboard_customers_import.png` |
| 59 | `/dashboard/dataops/export` | 5 | Search K, Download the export | 0 | `test-results/walkthrough/admin_demo_test_058_dashboard_dataops_export.png` |
| 60 | `/dashboard/dataops/files` | 2 | Search K | 0 | `test-results/walkthrough/admin_demo_test_059_dashboard_dataops_files.png` |
| 61 | `/dashboard/dataops/import` | 3 | Search K, Download the template, Select a file, Next | 0 | `test-results/walkthrough/admin_demo_test_060_dashboard_dataops_import.png` |
| 62 | `/dashboard/dataops/import-jobs` | 1 | Search K, Import data | 0 | `test-results/walkthrough/admin_demo_test_061_dashboard_dataops_import_jobs.png` |
| 63 | `/dashboard/dataops/tenant-data` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_062_dashboard_dataops_tenant_data.png` |
| 64 | `/dashboard/delivery/banners` | 1 | Search K, Refresh, Add banner | 0 | `test-results/walkthrough/admin_demo_test_063_dashboard_delivery_banners.png` |
| 65 | `/dashboard/delivery/board` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_064_dashboard_delivery_board.png` |
| 66 | `/dashboard/delivery/couriers` | 1 | Search K, Add | 0 | `test-results/walkthrough/admin_demo_test_065_dashboard_delivery_couriers.png` |
| 67 | `/dashboard/delivery/marketplace` | 1 | Search K, Refresh, Add integration, Refresh log | 1 | `test-results/walkthrough/admin_demo_test_066_dashboard_delivery_marketplace.png` |
| 68 | `/dashboard/delivery/zones` | 1 | Search K, Add a zone | 0 | `test-results/walkthrough/admin_demo_test_067_dashboard_delivery_zones.png` |
| 69 | `/dashboard/devices` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_068_dashboard_devices.png` |
| 70 | `/dashboard/dining/floor-plan` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_069_dashboard_dining_floor_plan.png` |
| 71 | `/dashboard/dining/floors` | 1 | Search K, Add | 0 | `test-results/walkthrough/admin_demo_test_070_dashboard_dining_floors.png` |
| 72 | `/dashboard/dining/gift-cards` | 2 | Search K, Issue a gift card | 0 | `test-results/walkthrough/admin_demo_test_071_dashboard_dining_gift_cards.png` |
| 73 | `/dashboard/dining/loyalty` | 10 | Search K, Save, Add | 0 | `test-results/walkthrough/admin_demo_test_072_dashboard_dining_loyalty.png` |
| 74 | `/dashboard/dining/loyalty/members` | 2 | Search K, Add a member | 0 | `test-results/walkthrough/admin_demo_test_073_dashboard_dining_loyalty_members.png` |
| 75 | `/dashboard/dining/qr-sheet` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_074_dashboard_dining_qr_sheet.png` |
| 76 | `/dashboard/dining/table-map` | 4 | Search K, Recompute the statuses | 3 | `test-results/walkthrough/admin_demo_test_075_dashboard_dining_table_map.png` |
| 77 | `/dashboard/dining/token-board` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_076_dashboard_dining_token_board.png` |
| 78 | `/dashboard/dining/waitlist` | 1 | Search K, Add to the waitlist | 0 | `test-results/walkthrough/admin_demo_test_077_dashboard_dining_waitlist.png` |
| 79 | `/dashboard/feature-flags` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_078_dashboard_feature_flags.png` |
| 80 | `/dashboard/feedbacks` | 5 | Search K, Search, Export, Apply | 0 | `test-results/walkthrough/admin_demo_test_079_dashboard_feedbacks.png` |
| 81 | `/dashboard/home` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_080_dashboard_home.png` |
| 82 | `/dashboard/inventory` | 11 | Search K, Add Stock Items, Save, Save | 1 | `test-results/walkthrough/admin_demo_test_081_dashboard_inventory.png` |
| 83 | `/dashboard/inventory/bar-count` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_082_dashboard_inventory_bar_count.png` |
| 84 | `/dashboard/inventory/buffet` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_083_dashboard_inventory_buffet.png` |
| 85 | `/dashboard/inventory/central-kitchen` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_084_dashboard_inventory_central_kitchen.png` |
| 86 | `/dashboard/inventory/dashboard` | 5 | Search K, Apply | 0 | `test-results/walkthrough/admin_demo_test_085_dashboard_inventory_dashboard.png` |
| 87 | `/dashboard/inventory/goods-receipt/1` | 1 | Search K | 1 | `test-results/walkthrough/admin_demo_test_086_dashboard_inventory_goods_receipt_1.png` |
| 88 | `/dashboard/inventory/kegs` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_087_dashboard_inventory_kegs.png` |
| 89 | `/dashboard/inventory/liquor-register` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_088_dashboard_inventory_liquor_register.png` |
| 90 | `/dashboard/inventory/locations` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_089_dashboard_inventory_locations.png` |
| 91 | `/dashboard/inventory/production` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_090_dashboard_inventory_production.png` |
| 92 | `/dashboard/inventory/purchase-orders` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_091_dashboard_inventory_purchase_orders.png` |
| 93 | `/dashboard/inventory/purchase-orders/1` | 1 | Search K | 1 | `test-results/walkthrough/admin_demo_test_092_dashboard_inventory_purchase_orders_1.png` |
| 94 | `/dashboard/inventory/quotation-compare` | 1 | Search K, Add reference item | 0 | `test-results/walkthrough/admin_demo_test_093_dashboard_inventory_quotation_compare.png` |
| 95 | `/dashboard/inventory/quotations` | 9 | Search K, Refresh, Add item, Create quotation | 0 | `test-results/walkthrough/admin_demo_test_094_dashboard_inventory_quotations.png` |
| 96 | `/dashboard/inventory/recipe-cost` | 3 | Search K | 0 | `test-results/walkthrough/admin_demo_test_095_dashboard_inventory_recipe_cost.png` |
| 97 | `/dashboard/inventory/reorder` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_096_dashboard_inventory_reorder.png` |
| 98 | `/dashboard/inventory/requisitions` | 6 | Search K, Refresh, Add item, Create requisition | 1 | `test-results/walkthrough/admin_demo_test_097_dashboard_inventory_requisitions.png` |
| 99 | `/dashboard/inventory/serials` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_098_dashboard_inventory_serials.png` |
| 100 | `/dashboard/inventory/stock-counts` | 2 | Search K, Create, Record the count | 0 | `test-results/walkthrough/admin_demo_test_099_dashboard_inventory_stock_counts.png` |
| 101 | `/dashboard/inventory/stock-movements` | 5 | Search K, Apply | 0 | `test-results/walkthrough/admin_demo_test_100_dashboard_inventory_stock_movements.png` |
| 102 | `/dashboard/inventory/stock-transfers` | 3 | Search K, Add, Save | 0 | `test-results/walkthrough/admin_demo_test_101_dashboard_inventory_stock_transfers.png` |
| 103 | `/dashboard/inventory/suppliers` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_102_dashboard_inventory_suppliers.png` |
| 104 | `/dashboard/inventory/wastage` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_103_dashboard_inventory_wastage.png` |
| 105 | `/dashboard/invoices` | 5 | Search K, Search, Apply | 0 | `test-results/walkthrough/admin_demo_test_104_dashboard_invoices.png` |
| 106 | `/dashboard/kiosk` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_105_dashboard_kiosk.png` |
| 107 | `/dashboard/kitchen` | 1 | Search K, Refresh, Manage stations, Print queue | 0 | `test-results/walkthrough/admin_demo_test_106_dashboard_kitchen.png` |
| 108 | `/dashboard/kitchen/kds-settings` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_107_dashboard_kitchen_kds_settings.png` |
| 109 | `/dashboard/kitchen/label-designer` | 1 | Search K, New label template | 0 | `test-results/walkthrough/admin_demo_test_108_dashboard_kitchen_label_designer.png` |
| 110 | `/dashboard/kitchen/label-print` | 1 | Search K, Refresh | 0 | `test-results/walkthrough/admin_demo_test_109_dashboard_kitchen_label_print.png` |
| 111 | `/dashboard/kitchen/messages` | 1 | Search K, Refresh, Send message, Open | 0 | `test-results/walkthrough/admin_demo_test_110_dashboard_kitchen_messages.png` |
| 112 | `/dashboard/kitchen/prep-stages` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_111_dashboard_kitchen_prep_stages.png` |
| 113 | `/dashboard/kitchen/print-jobs` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_112_dashboard_kitchen_print_jobs.png` |
| 114 | `/dashboard/kitchen/print-templates` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_113_dashboard_kitchen_print_templates.png` |
| 115 | `/dashboard/kitchen/printers` | 10 | Search K, Add printer | 1 | `test-results/walkthrough/admin_demo_test_114_dashboard_kitchen_printers.png` |
| 116 | `/dashboard/kitchen/stations` | 1 | Search K | 0 | `test-results/walkthrough/admin_demo_test_115_dashboard_kitchen_stations.png` |
| 117 | `/dashboard/language` | 2 | Search K | 0 | `test-results/walkthrough/admin_demo_test_116_dashboard_language.png` |
| 118 | `/dashboard/offline/conflicts` | 1 | Sync conflicts | 0 | `test-results/walkthrough/admin_demo_test_117_dashboard_offline_conflicts.png` |
| 119 | `/dashboard/offline/sales` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_118_dashboard_offline_sales.png` |
| 120 | `/dashboard/offline/sync-status` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_119_dashboard_offline_sync_status.png` |
| 121 | `/dashboard/orders` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_120_dashboard_orders.png` |
| 122 | `/dashboard/outlets` | 1 | Seed default outlet, Add outlet, Add outlet | 1 | `test-results/walkthrough/admin_demo_test_121_dashboard_outlets.png` |
| 123 | `/dashboard/payments/email-settings` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_122_dashboard_payments_email_settings.png` |
| 124 | `/dashboard/payments/email-templates` | 5 | Save, Edit, Edit, Edit | 1 | `test-results/walkthrough/admin_demo_test_123_dashboard_payments_email_templates.png` |
| 125 | `/dashboard/payments/gateways` | 3 | Edit, Edit, Test, Edit | 0 | `test-results/walkthrough/admin_demo_test_124_dashboard_payments_gateways.png` |
| 126 | `/dashboard/payments/payment-method-discounts` | 5 | Save, Preview | 1 | `test-results/walkthrough/admin_demo_test_125_dashboard_payments_payment_method_discounts.png` |
| 127 | `/dashboard/payments/pos-profiles` | 4 | Save | 1 | `test-results/walkthrough/admin_demo_test_126_dashboard_payments_pos_profiles.png` |
| 128 | `/dashboard/payments/social-integrations` | 6 | Connect | 0 | `test-results/walkthrough/admin_demo_test_127_dashboard_payments_social_integrations.png` |
| 129 | `/dashboard/payments/social-posts` | 4 | Publish the due posts, Save | 1 | `test-results/walkthrough/admin_demo_test_128_dashboard_payments_social_posts.png` |
| 130 | `/dashboard/platform/agency` | 1 | — | 2 | `test-results/walkthrough/admin_demo_test_129_dashboard_platform_agency.png` |
| 131 | `/dashboard/platform/announcements` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_130_dashboard_platform_announcements.png` |
| 132 | `/dashboard/platform/client-errors` | 3 | Send the report | 1 | `test-results/walkthrough/admin_demo_test_131_dashboard_platform_client_errors.png` |
| 133 | `/dashboard/platform/customizer` | 11 | Save layout | 0 | `test-results/walkthrough/admin_demo_test_132_dashboard_platform_customizer.png` |
| 134 | `/dashboard/platform/security-alerts` | 1 | Scan now | 0 | `test-results/walkthrough/admin_demo_test_133_dashboard_platform_security_alerts.png` |
| 135 | `/dashboard/platform/setup-wizard` | 5 | Save, Next | 1 | `test-results/walkthrough/admin_demo_test_134_dashboard_platform_setup_wizard.png` |
| 136 | `/dashboard/platform/storage` | 2 | Save | 0 | `test-results/walkthrough/admin_demo_test_135_dashboard_platform_storage.png` |
| 137 | `/dashboard/platform/support` | 3 | Send | 1 | `test-results/walkthrough/admin_demo_test_136_dashboard_platform_support.png` |
| 138 | `/dashboard/platform/support-access` | 4 | — | 0 | `test-results/walkthrough/admin_demo_test_137_dashboard_platform_support_access.png` |
| 139 | `/dashboard/platform/two-factor` | 1 | Save the policy | 0 | `test-results/walkthrough/admin_demo_test_138_dashboard_platform_two_factor.png` |
| 140 | `/dashboard/pos` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_139_dashboard_pos.png` |
| 141 | `/dashboard/profile` | 1 | Manage Subscription | 1 | `test-results/walkthrough/admin_demo_test_140_dashboard_profile.png` |
| 142 | `/dashboard/reports` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_141_dashboard_reports.png` |
| 143 | `/dashboard/reports/1` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_142_dashboard_reports_1.png` |
| 144 | `/dashboard/reservation` | 21 | — | 1 | `test-results/walkthrough/admin_demo_test_143_dashboard_reservation.png` |
| 145 | `/dashboard/roles` | 4 | Create role, Edit, Edit, Edit | 1 | `test-results/walkthrough/admin_demo_test_144_dashboard_roles.png` |
| 146 | `/dashboard/settings` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_145_dashboard_settings.png` |
| 147 | `/dashboard/settings/contact-support` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_146_dashboard_settings_contact_support.png` |
| 148 | `/dashboard/settings/details` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_147_dashboard_settings_details.png` |
| 149 | `/dashboard/settings/devices` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_148_dashboard_settings_devices.png` |
| 150 | `/dashboard/settings/menu-items` | 6 | — | 0 | `test-results/walkthrough/admin_demo_test_149_dashboard_settings_menu_items.png` |
| 151 | `/dashboard/settings/menu-items/1` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_150_dashboard_settings_menu_items_1.png` |
| 152 | `/dashboard/settings/menu-items/categories` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_151_dashboard_settings_menu_items_categories.png` |
| 153 | `/dashboard/settings/payment-types` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_152_dashboard_settings_payment_types.png` |
| 154 | `/dashboard/settings/print-settings` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_153_dashboard_settings_print_settings.png` |
| 155 | `/dashboard/settings/tables` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_154_dashboard_settings_tables.png` |
| 156 | `/dashboard/settings/tax-setup` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_155_dashboard_settings_tax_setup.png` |
| 157 | `/dashboard/staff-invites` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_156_dashboard_staff_invites.png` |
| 158 | `/dashboard/users` | 12 | — | 0 | `test-results/walkthrough/admin_demo_test_157_dashboard_users.png` |
| 159 | `/dashboard/waiter` | 2 | — | 0 | `test-results/walkthrough/admin_demo_test_158_dashboard_waiter.png` |
| 160 | `/dashboard/workforce/attendance` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_159_dashboard_workforce_attendance.png` |
| 161 | `/dashboard/workforce/commissions` | 8 | Add | 0 | `test-results/walkthrough/admin_demo_test_160_dashboard_workforce_commissions.png` |
| 162 | `/dashboard/workforce/contract-templates` | 5 | Save | 0 | `test-results/walkthrough/admin_demo_test_161_dashboard_workforce_contract_templates.png` |
| 163 | `/dashboard/workforce/contracts` | 7 | Create, Edit | 1 | `test-results/walkthrough/admin_demo_test_162_dashboard_workforce_contracts.png` |
| 164 | `/dashboard/workforce/departments` | 1 | Add, Edit, Add, Edit | 0 | `test-results/walkthrough/admin_demo_test_163_dashboard_workforce_departments.png` |
| 165 | `/dashboard/workforce/employees` | 3 | — | 0 | `test-results/walkthrough/admin_demo_test_164_dashboard_workforce_employees.png` |
| 166 | `/dashboard/workforce/employees/1` | 1 | — | 1 | `test-results/walkthrough/admin_demo_test_165_dashboard_workforce_employees_1.png` |
| 167 | `/dashboard/workforce/holidays` | 1 | Add | 0 | `test-results/walkthrough/admin_demo_test_166_dashboard_workforce_holidays.png` |
| 168 | `/dashboard/workforce/labour-cost` | 3 | Download the report (CSV), Download the report (XLSX) | 0 | `test-results/walkthrough/admin_demo_test_167_dashboard_workforce_labour_cost.png` |
| 169 | `/dashboard/workforce/leave` | 2 | Request leave | 0 | `test-results/walkthrough/admin_demo_test_168_dashboard_workforce_leave.png` |
| 170 | `/dashboard/workforce/leave-types` | 1 | Add, Edit | 0 | `test-results/walkthrough/admin_demo_test_169_dashboard_workforce_leave_types.png` |
| 171 | `/dashboard/workforce/pay-profiles` | 1 | Add | 0 | `test-results/walkthrough/admin_demo_test_170_dashboard_workforce_pay_profiles.png` |
| 172 | `/dashboard/workforce/payroll` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_171_dashboard_workforce_payroll.png` |
| 173 | `/dashboard/workforce/payroll/1` | 1 | — | 1 | `test-results/walkthrough/admin_demo_test_172_dashboard_workforce_payroll_1.png` |
| 174 | `/dashboard/workforce/roster` | 4 | Add, Create, Add | 0 | `test-results/walkthrough/admin_demo_test_173_dashboard_workforce_roster.png` |
| 175 | `/dashboard/workforce/tip-distribution` | 1 | Create a tip pool | 0 | `test-results/walkthrough/admin_demo_test_174_dashboard_workforce_tip_distribution.png` |
| 176 | `/display/1` | 0 | — | 1 | `test-results/walkthrough/admin_demo_test_175_display_1.png` |
| 177 | `/display/1/now-serving` | 0 | — | 1 | `test-results/walkthrough/admin_demo_test_176_display_1_now_serving.png` |
| 178 | `/kiosk` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_177_kiosk.png` |
| 179 | `/kiosk/demo-kiosk` | 3 | — | 0 | `test-results/walkthrough/admin_demo_test_178_kiosk_demo_kiosk.png` |
| 180 | `/m/demo-bistro` | 2 | Search dishes, Start fresh as a new guest, Add to cart | 0 | `test-results/walkthrough/admin_demo_test_179_m_demo_bistro.png` |
| 181 | `/m/demo-bistro/call-waiter` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_180_m_demo_bistro_call_waiter.png` |
| 182 | `/m/demo-bistro/cart` | 1 | Add, Continue as guest, Save | 1 | `test-results/walkthrough/admin_demo_test_181_m_demo_bistro_cart.png` |
| 183 | `/m/demo-bistro/checkout` | 0 | Try again | 0 | `test-results/walkthrough/admin_demo_test_182_m_demo_bistro_checkout.png` |
| 184 | `/m/demo-bistro/feedback` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_183_m_demo_bistro_feedback.png` |
| 185 | `/m/demo-bistro/feedback/success` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_184_m_demo_bistro_feedback_success.png` |
| 186 | `/m/demo-bistro/orders` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_185_m_demo_bistro_orders.png` |
| 187 | `/m/demo-bistro/orders/1` | 0 | Try again | 2 | `test-results/walkthrough/admin_demo_test_186_m_demo_bistro_orders_1.png` |
| 188 | `/m/order-failed` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_187_m_order_failed.png` |
| 189 | `/m/order-success` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_188_m_order_success.png` |
| 190 | `/portal` | 0 | Add to Apple Wallet, Add to Google Wallet | 2 | `test-results/walkthrough/admin_demo_test_189_portal.png` |
| 191 | `/portal/gift-cards` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_190_portal_gift_cards.png` |
| 192 | `/portal/login` | 2 | — | 0 | `test-results/walkthrough/admin_demo_test_191_portal_login.png` |
| 193 | `/portal/loyalty` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_192_portal_loyalty.png` |
| 194 | `/portal/orders` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_193_portal_orders.png` |
| 195 | `/portal/profile` | 5 | Save the profile | 1 | `test-results/walkthrough/admin_demo_test_194_portal_profile.png` |
| 196 | `/portal/register` | 4 | Create the account | 0 | `test-results/walkthrough/admin_demo_test_195_portal_register.png` |
| 197 | `/portal/verify` | 2 | Send the code again | 0 | `test-results/walkthrough/admin_demo_test_196_portal_verify.png` |
| 198 | `/reservation` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_197_reservation.png` |
| 199 | `/reservation/1` | 0 | — | 1 | `test-results/walkthrough/admin_demo_test_198_reservation_1.png` |
| 200 | `/success` | 0 | — | 0 | `test-results/walkthrough/admin_demo_test_199_success.png` |
| 201 | `/takeaway/demo-bistro` | 2 | Search dishes, Start fresh as a new guest, Add to cart | 0 | `test-results/walkthrough/admin_demo_test_200_takeaway_demo_bistro.png` |
| 202 | `/takeaway/demo-bistro/cart` | 4 | Add, Continue as guest, Save | 1 | `test-results/walkthrough/admin_demo_test_201_takeaway_demo_bistro_cart.png` |
| 203 | `/waiter` | 1 | — | 0 | `test-results/walkthrough/admin_demo_test_202_waiter.png` |

## cashier@demo.test

| # | Route | Fields | Actions | API failures | Screenshot |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `/dashboard/pos` | 1 | Search K | 2 | `test-results/walkthrough/cashier_demo_test_000_dashboard_pos.png` |
| 2 | `/dashboard/orders` | 1 | Search K, Refresh, Open in New Tab | 1 | `test-results/walkthrough/cashier_demo_test_001_dashboard_orders.png` |
| 3 | `/dashboard/billing/cash-session` | 2 | Search K, Add, Open a cash session | 2 | `test-results/walkthrough/cashier_demo_test_002_dashboard_billing_cash_session.png` |
| 4 | `/dashboard/customers` | 11 | Search K, New, Search, Save | 3 | `test-results/walkthrough/cashier_demo_test_003_dashboard_customers.png` |

## chef@demo.test

| # | Route | Fields | Actions | API failures | Screenshot |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `/dashboard/kitchen` | 1 | Search K, Refresh, Manage stations, Print queue | 2 | `test-results/walkthrough/chef_demo_test_000_dashboard_kitchen.png` |
| 2 | `/dashboard/orders` | 1 | Search K, Refresh, Open in New Tab | 1 | `test-results/walkthrough/chef_demo_test_001_dashboard_orders.png` |

## manager@demo.test

| # | Route | Fields | Actions | API failures | Screenshot |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `/dashboard/home` | 1 | Search K | 0 | `test-results/walkthrough/manager_demo_test_000_dashboard_home.png` |
| 2 | `/dashboard/pos` | 1 | Search K | 0 | `test-results/walkthrough/manager_demo_test_001_dashboard_pos.png` |
| 3 | `/dashboard/orders` | 1 | Search K, Refresh, Open in New Tab | 0 | `test-results/walkthrough/manager_demo_test_002_dashboard_orders.png` |
| 4 | `/dashboard/inventory` | 11 | Search K, Add Stock Items, Save, Save | 1 | `test-results/walkthrough/manager_demo_test_003_dashboard_inventory.png` |
| 5 | `/dashboard/reports` | 1 | Search K | 0 | `test-results/walkthrough/manager_demo_test_004_dashboard_reports.png` |
| 6 | `/dashboard/kitchen` | 1 | Search K, Refresh, Manage stations, Print queue | 0 | `test-results/walkthrough/manager_demo_test_005_dashboard_kitchen.png` |
| 7 | `/dashboard/customers` | 11 | Search K, New, Search, Save | 1 | `test-results/walkthrough/manager_demo_test_006_dashboard_customers.png` |
| 8 | `/dashboard/reservation` | 21 | Search K, New, Search, Apply | 2 | `test-results/walkthrough/manager_demo_test_007_dashboard_reservation.png` |
| 9 | `/dashboard/billing/discounts` | 15 | Search K, Save, Edit, Edit | 0 | `test-results/walkthrough/manager_demo_test_008_dashboard_billing_discounts.png` |
| 10 | `/dashboard/inventory/suppliers` | 1 | Search K | 0 | `test-results/walkthrough/manager_demo_test_009_dashboard_inventory_suppliers.png` |
| 11 | `/dashboard/inventory/purchase-orders` | 1 | Search K | 0 | `test-results/walkthrough/manager_demo_test_010_dashboard_inventory_purchase_orders.png` |

## storemanager@demo.test

| # | Route | Fields | Actions | API failures | Screenshot |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `/dashboard/inventory` | 11 | Search K, Add Stock Items, Save, Save | 2 | `test-results/walkthrough/storemanager_demo_test_000_dashboard_inventory.png` |
| 2 | `/dashboard/pos` | 1 | Search K | 3 | `test-results/walkthrough/storemanager_demo_test_001_dashboard_pos.png` |
| 3 | `/dashboard/orders` | 1 | Search K, Refresh, Open in New Tab | 1 | `test-results/walkthrough/storemanager_demo_test_002_dashboard_orders.png` |
| 4 | `/dashboard/workforce/attendance` | 3 | Search K, Clock in the whole team, Clock in with the QR code, Download the timesheet (CSV) | 2 | `test-results/walkthrough/storemanager_demo_test_003_dashboard_workforce_attendance.png` |
| 5 | `/dashboard/inventory/suppliers` | 1 | Search K | 1 | `test-results/walkthrough/storemanager_demo_test_004_dashboard_inventory_suppliers.png` |

## waiter@demo.test

| # | Route | Fields | Actions | API failures | Screenshot |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `/dashboard/waiter` | 1 | Search K | 1 | `test-results/walkthrough/waiter_demo_test_000_dashboard_waiter.png` |
| 2 | `/dashboard/orders` | 1 | Search K, Refresh, Open in New Tab | 1 | `test-results/walkthrough/waiter_demo_test_001_dashboard_orders.png` |
| 3 | `/dashboard/reservation` | 21 | Search K, New, Search, Apply | 4 | `test-results/walkthrough/waiter_demo_test_002_dashboard_reservation.png` |


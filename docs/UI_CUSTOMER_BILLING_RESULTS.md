# UI-driven customer and billing results

Total steps: 27.

Every step below was executed with Playwright clicks and typing against the real React forms. A few read-only diagnostic probes logged server state; no business state change was made through `fetch`. Screenshots and raw step records are in `frontend/test-results/ui-customer-billing/`.

## accountant@demo.test — 7 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| auth | sign-in | signed in as accountant@demo.test | `test-results/ui-customer-billing/020_accountant_demo_test_auth_sign_in.png` |
| customers | view-and-search | customer search submitted through the UI; New/create button absent (no customers.create permission) | `test-results/ui-customer-billing/021_accountant_demo_test_customers_view_and_search.png` |
| billing | gift-cards-access | /dashboard/dining/gift-cards: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/022_accountant_demo_test_billing_gift_cards_access.png` |
| billing | day-close-access | /dashboard/billing/day-close: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/023_accountant_demo_test_billing_day_close_access.png` |
| billing | tips-access | /dashboard/billing/tips: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/024_accountant_demo_test_billing_tips_access.png` |
| billing | split-bill-access | /dashboard/billing/split-bill: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/025_accountant_demo_test_billing_split_bill_access.png` |
| billing | coupons-access | /dashboard/billing/coupons: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/026_accountant_demo_test_billing_coupons_access.png` |

## admin@demo.test — 13 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| auth | sign-in | signed in as admin@demo.test | `test-results/ui-customer-billing/000_admin_demo_test_auth_sign_in.png` |
| customers | create | customer "UI Customer 1796013372705" submitted through the New dialog form | `test-results/ui-customer-billing/001_admin_demo_test_customers_create.png` |
| customers | search | customer search filter typed and submitted through the UI button | `test-results/ui-customer-billing/002_admin_demo_test_customers_search.png` |
| loyalty | programme-save | loyalty programme "UI Loyalty 1796013374845" typed and saved through the UI form | `test-results/ui-customer-billing/003_admin_demo_test_loyalty_programme_save.png` |
| loyalty | member-add | loyalty member "UI Member 1796013377956" submitted through the modal form | `test-results/ui-customer-billing/004_admin_demo_test_loyalty_member_add.png` |
| giftcards | issue | gift card "UI Gift 1796013378930" submitted through the issue modal form | `test-results/ui-customer-billing/005_admin_demo_test_giftcards_issue.png` |
| auth | sign-in | signed in as admin@demo.test | `test-results/ui-customer-billing/006_admin_demo_test_auth_sign_in.png` |
| coupons | create | coupon "UICPN13380211" created through the create form (value 12, percentage) | `test-results/ui-customer-billing/007_admin_demo_test_coupons_create.png` |
| coupons | validate | coupon "UICPN13380211" checked through the validation form | `test-results/ui-customer-billing/008_admin_demo_test_coupons_validate.png` |
| invoices | search | invoice search for "UICPN13380211" submitted through the UI form | `test-results/ui-customer-billing/009_admin_demo_test_invoices_search.png` |
| dayclose | preview-and-close | day-close Preview clicked; no Close button because the selected day has no invoices (read-only state) | `test-results/ui-customer-billing/010_admin_demo_test_dayclose_preview_and_close.png` |
| wallet | dashboard-route | /dashboard/customers/wallet renders a blank page (unsupported route); no wallet form/action and no 501 response surfaced in the UI | `test-results/ui-customer-billing/011_admin_demo_test_wallet_dashboard_route.png` |
| wallet | loyalty-wallet-toggle | wallet-enabled checkbox toggled and saved through the loyalty programme UI form | `test-results/ui-customer-billing/012_admin_demo_test_wallet_loyalty_wallet_toggle.png` |

## storemanager@demo.test — 7 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| auth | sign-in | signed in as storemanager@demo.test | `test-results/ui-customer-billing/013_storemanager_demo_test_auth_sign_in.png` |
| giftcards | issue | gift card "UI Gift 1796013390525" submitted through the issue modal form | `test-results/ui-customer-billing/014_storemanager_demo_test_giftcards_issue.png` |
| tips | create-pool | tip pool (2500 minor units, one allocation) submitted through the UI form; POST status 500 | `test-results/ui-customer-billing/015_storemanager_demo_test_tips_create_pool.png` |
| splitbill | preview-and-split | split preview shown and "Split the bill" clicked for invoice 1 (label UI Split 1796013393066); POST status 400 | `test-results/ui-customer-billing/016_storemanager_demo_test_splitbill_preview_and_split.png` |
| billing | invoices-access | /dashboard/invoices: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/017_storemanager_demo_test_billing_invoices_access.png` |
| billing | coupons-access | /dashboard/billing/coupons: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/018_storemanager_demo_test_billing_coupons_access.png` |
| billing | day-close-access | /dashboard/billing/day-close: permission-denied screen (Go to My Workspace / Switch Role shown) | `test-results/ui-customer-billing/019_storemanager_demo_test_billing_day_close_access.png` |


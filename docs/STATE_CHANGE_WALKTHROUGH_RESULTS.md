# State-changing browser walkthrough results

Every step ran in a real browser against the disposable in-memory dev stub.
Records were created, transitioned through their full lifecycle and then deleted.
Screenshots and raw step records are in `frontend/test-results/state-changes/`.

## account — 4 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | account-signin | POST | `/account-identity/signin` | 200 | account session created | `test-results/state-changes/account_demo_test_01_account_signin.png` |
| 2 | account-link-staff | POST | `/account-identity/link-staff` | 200 | staff delegation created | `test-results/state-changes/account_demo_test_02_account_link_staff.png` |
| 3 | account-switch-tenant | POST | `/account-identity/switch-tenant` | 200 | staff session minted | `test-results/state-changes/account_demo_test_03_account_switch_tenant.png` |
| 4 | account-staff-api | GET | `/orders` | 200 | delegated staff can read orders | `test-results/state-changes/account_demo_test_04_account_staff_api.png` |

## accountant — 4 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | accountant-accounts | GET | `/accounting/accounts` | 200 | chart of accounts readable | `test-results/state-changes/accountant_demo_test_01_accountant_accounts.png` |
| 2 | accountant-journal-create | POST | `/accounting/journal-entries` | 201 | balanced journal entry created | `test-results/state-changes/accountant_demo_test_02_accountant_journal_create.png` |
| 3 | accountant-journal-submit | POST | `/accounting/journal-entries/4373/submit` | 200 | journal submitted | `test-results/state-changes/accountant_demo_test_03_accountant_journal_submit.png` |
| 4 | accountant-journal-post | POST | `/accounting/journal-entries/4373/post` | 200 | journal posted | `test-results/state-changes/accountant_demo_test_04_accountant_journal_post.png` |

## cashier — 3 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | cashier-checkout | POST | `/pos/checkout` | 201 | cash sale by cashier | `test-results/state-changes/cashier_demo_test_01_cashier_checkout.png` |
| 2 | cashier-payments | GET | `/payments?method_type=cash` | 200 | cash payment visible | `test-results/state-changes/cashier_demo_test_02_cashier_payments.png` |
| 3 | cashier-refund-request | POST | `/payments/refunds/6100` | 201 | refund requested by cashier | `test-results/state-changes/cashier_demo_test_03_cashier_refund_request.png` |

## chef — 3 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | chef-kot-settings-read | GET | `/kot/settings` | 200 | KOT settings readable | `test-results/state-changes/chef_demo_test_01_chef_kot_settings_read.png` |
| 2 | chef-kot-sound-off | PUT | `/kot/settings` | 200 | sound disabled by chef | `test-results/state-changes/chef_demo_test_02_chef_kot_sound_off.png` |
| 3 | chef-kot-sound-on | PUT | `/kot/settings` | 200 | sound restored by chef | `test-results/state-changes/chef_demo_test_03_chef_kot_sound_on.png` |

## guest — 4 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | guest-menu | GET | `/qrmenu/demo-bistro` | 200 | public menu readable | `test-results/state-changes/guest_01_guest_menu.png` |
| 2 | guest-quote | POST | `/qrmenu/demo-bistro/quote` | 200 | cart priced by server | `test-results/state-changes/guest_02_guest_quote.png` |
| 3 | guest-place-order | POST | `/qrmenu/demo-bistro/place-order` | 200 | guest order placed | `test-results/state-changes/guest_03_guest_place_order.png` |
| 4 | guest-feedback | POST | `/qrmenu/demo-bistro/feedback` | 200 | feedback submitted | `test-results/state-changes/guest_04_guest_feedback.png` |

## manager — 8 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | manager-supplier-create | POST | `/suppliers` | 201 | supplier created by manager | `test-results/state-changes/manager_demo_test_01_manager_supplier_create.png` |
| 2 | manager-po-create | POST | `/purchase-orders` | 201 | purchase order created by manager | `test-results/state-changes/manager_demo_test_02_manager_po_create.png` |
| 3 | manager-po-submit | POST | `/purchase-orders/4039/submit` | 200 | PO submit by manager | `test-results/state-changes/manager_demo_test_03_manager_po_submit.png` |
| 4 | manager-po-approve | POST | `/purchase-orders/4039/approve` | 200 | PO approve by manager | `test-results/state-changes/manager_demo_test_04_manager_po_approve.png` |
| 5 | manager-po-order | POST | `/purchase-orders/4039/order` | 200 | PO order by manager | `test-results/state-changes/manager_demo_test_05_manager_po_order.png` |
| 6 | manager-po-receive | POST | `/purchase-orders/4039/receive` | 201 | goods received by manager | `test-results/state-changes/manager_demo_test_06_manager_po_receive.png` |
| 7 | manager-discount-create | POST | `/discounts` | 201 | discount created by manager | `test-results/state-changes/manager_demo_test_07_manager_discount_create.png` |
| 8 | manager-discount-delete | DELETE | `/discounts/4050` | 200 | discount deleted by manager | `test-results/state-changes/manager_demo_test_08_manager_discount_delete.png` |

## owner — 28 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | checkout-for-refund | POST | `/pos/checkout` | 201 | card sale created | `test-results/state-changes/admin_demo_test_01_checkout_for_refund.png` |
| 2 | list-card-payments | GET | `/payments?method_type=card` | 200 | captured payment visible | `test-results/state-changes/admin_demo_test_02_list_card_payments.png` |
| 3 | discount-create | POST | `/discounts` | 201 | discount created | `test-results/state-changes/admin_demo_test_03_discount_create.png` |
| 4 | discount-apply | POST | `/discounts/order/6009/apply` | 200 | discount applied to order | `test-results/state-changes/admin_demo_test_04_discount_apply.png` |
| 5 | discount-remove | DELETE | `/discounts/applied/3958` | 200 | applied discount removed / money restored | `test-results/state-changes/admin_demo_test_05_discount_remove.png` |
| 6 | refund-request | POST | `/payments/refunds/6100` | 201 | refund requested | `test-results/state-changes/admin_demo_test_06_refund_request.png` |
| 7 | refund-approve | POST | `/payments/refunds/3962/approve` | 200 | refund approved | `test-results/state-changes/admin_demo_test_07_refund_approve.png` |
| 8 | refund-complete | POST | `/payments/refunds/3962/complete` | 200 | refund completed | `test-results/state-changes/admin_demo_test_08_refund_complete.png` |
| 9 | refund-verify | GET | `/payments/refunds` | 200 | refund state visible in list | `test-results/state-changes/admin_demo_test_09_refund_verify.png` |
| 10 | supplier-create | POST | `/suppliers` | 201 | supplier created | `test-results/state-changes/admin_demo_test_10_supplier_create.png` |
| 11 | po-create | POST | `/purchase-orders` | 201 | purchase order created | `test-results/state-changes/admin_demo_test_11_po_create.png` |
| 12 | po-submit | POST | `/purchase-orders/4011/submit` | 200 | PO moved to submit | `test-results/state-changes/admin_demo_test_12_po_submit.png` |
| 13 | po-approve | POST | `/purchase-orders/4011/approve` | 200 | PO moved to approve | `test-results/state-changes/admin_demo_test_13_po_approve.png` |
| 14 | po-order | POST | `/purchase-orders/4011/order` | 200 | PO moved to order | `test-results/state-changes/admin_demo_test_14_po_order.png` |
| 15 | po-items | GET | `/purchase-orders/4011/items` | 200 | PO items readable | `test-results/state-changes/admin_demo_test_15_po_items.png` |
| 16 | po-receive | POST | `/purchase-orders/4011/receive` | 201 | goods received | `test-results/state-changes/admin_demo_test_16_po_receive.png` |
| 17 | stock-after-receipt | ASSERT | `/inventory?status=all` | 200 | stock 12 -> 17 | — |
| 18 | employee-create | POST | `/employees` | 201 | employee created | `test-results/state-changes/admin_demo_test_18_employee_create.png` |
| 19 | pay-profile-create | POST | `/payroll/pay-profiles` | 201 | pay profile created | `test-results/state-changes/admin_demo_test_19_pay_profile_create.png` |
| 20 | attendance-clock-in | POST | `/attendance/clock-in` | 201 | attendance recorded | `test-results/state-changes/admin_demo_test_20_attendance_clock_in.png` |
| 21 | payroll-run-create | POST | `/payroll/runs` | 201 | payroll run created | `test-results/state-changes/admin_demo_test_21_payroll_run_create.png` |
| 22 | payroll-process | POST | `/payroll/runs/4028/process` | 200 | payroll run processed | `test-results/state-changes/admin_demo_test_22_payroll_process.png` |
| 23 | payroll-approve | POST | `/payroll/runs/4028/approve` | 200 | payroll run approveed | `test-results/state-changes/admin_demo_test_23_payroll_approve.png` |
| 24 | payroll-pay | POST | `/payroll/runs/4028/pay` | 200 | payroll run payed | `test-results/state-changes/admin_demo_test_24_payroll_pay.png` |
| 25 | discount-delete | DELETE | `/discounts/3957` | 200 | discount deleted | `test-results/state-changes/admin_demo_test_25_discount_delete.png` |
| 26 | discount-delete-verified | ASSERT | `/discounts/3957` | 200 | get after delete -> 404 | — |
| 27 | supplier-delete | DELETE | `/suppliers/4008` | 200 | supplier deleted | `test-results/state-changes/admin_demo_test_27_supplier_delete.png` |
| 28 | supplier-delete-verified | ASSERT | `/suppliers/4008` | 200 | get after delete -> 404 | — |

## storemanager — 2 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | storemanager-stock-in | PATCH | `/inventory/1/add-stock-movement` | 200 | stock increased by store manager | `test-results/state-changes/storemanager_demo_test_01_storemanager_stock_in.png` |
| 2 | storemanager-stock-verified | ASSERT | `/inventory?status=all` | 200 | stock 17 -> 18 | — |

## superadmin — 3 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | superadmin-tenants | GET | `/superadmin/tenants` | 200 | tenant list readable | `test-results/state-changes/superadmin_restropro_example_01_superadmin_tenants.png` |
| 2 | superadmin-tenant-create | POST | `/superadmin/tenants/add` | 200 | tenant created | `test-results/state-changes/superadmin_restropro_example_02_superadmin_tenant_create.png` |
| 3 | superadmin-tenant-delete | DELETE | `/superadmin/tenants/delete/4389` | 200 | tenant deleted | `test-results/state-changes/superadmin_restropro_example_03_superadmin_tenant_delete.png` |

## waiter — 4 steps

| # | Step | Method | Endpoint | Result | Assertion | Screenshot |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | waiter-open-check | POST | `/waiter/checks` | 201 | table check opened by waiter | `test-results/state-changes/waiter_demo_test_01_waiter_open_check.png` |
| 2 | waiter-add-item | POST | `/waiter/checks/6013/items` | 200 | item added to check | `test-results/state-changes/waiter_demo_test_02_waiter_add_item.png` |
| 3 | waiter-send-kitchen | POST | `/waiter/checks/6013/send-to-kitchen` | 200 | check sent to kitchen | `test-results/state-changes/waiter_demo_test_03_waiter_send_kitchen.png` |
| 4 | waiter-request-payment | POST | `/waiter/checks/6013/request-payment` | 200 | counter asked to collect | `test-results/state-changes/waiter_demo_test_04_waiter_request_payment.png` |


# UI-driven workflow checklist results

Total steps: 7.

Every step below was executed with Playwright clicks and typing against the real React forms. A few read-only diagnostic probes logged server state; no business state change was made through `fetch`. Screenshots and raw step records are in `frontend/test-results/ui-workflows/`.

## admin@demo.test — 2 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| inventory | supplier-created | supplier created by clicking the form | `test-results/ui-workflows/admin_demo_test_inventory_supplier_created.png` |
| billing | discount-created | discount created by clicking the form | `test-results/ui-workflows/admin_demo_test_billing_discount_created.png` |

## cashier@demo.test — 2 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| pos | cart-built | item added and table selected through UI | `test-results/ui-workflows/cashier_demo_test_pos_cart_built.png` |
| pos | card-checkout | card checkout confirmed through UI dialog | `test-results/ui-workflows/cashier_demo_test_pos_card_checkout.png` |

## chef@demo.test — 1 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| kitchen | kds-settings-saved | KDS settings saved through UI form | `test-results/ui-workflows/chef_demo_test_kitchen_kds_settings_saved.png` |

## storemanager@demo.test — 1 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| inventory | stock-movement-saved | stock movement submitted through UI modal | `test-results/ui-workflows/storemanager_demo_test_inventory_stock_movement_saved.png` |

## superadmin@restropro.example — 1 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| platform | tenant-created | tenant created through superadmin UI modal | `test-results/ui-workflows/superadmin_restropro_example_platform_tenant_created.png` |


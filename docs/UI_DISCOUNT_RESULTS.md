# UI-driven POS discount results

Total steps: 7.

Every step below was executed with Playwright clicks and typing against the real React forms. A few read-only diagnostic probes logged server state; no business state change was made through `fetch`. Screenshots and raw step records are in `frontend/test-results/ui-discount/`.

## admin@demo.test — 1 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| - | discount-created | 5% manual discount created via form (under cashier cap) | `test-results/ui-discount/admin_demo_test_discount_created.png` |

## cashier@demo.test — 3 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| - | discount-selected | POS UI Discount 2026-11-30 chosen in checkout dialog | `test-results/ui-discount/cashier_demo_test_discount_selected.png` |
| - | checkout-with-discount | checkout 201, discount_minor=44 | `test-results/ui-discount/cashier_demo_test_checkout_with_discount.png` |
| - | discount-reset | selector cleared for the next order | `test-results/ui-discount/cashier_demo_test_discount_reset.png` |

## manager@demo.test — 3 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| - | discount-selected | POS UI Discount 2026-11-30 chosen in checkout dialog | `test-results/ui-discount/manager_demo_test_discount_selected.png` |
| - | checkout-with-discount | checkout 201, discount_minor=44 | `test-results/ui-discount/manager_demo_test_checkout_with_discount.png` |
| - | discount-reset | selector cleared for the next order | `test-results/ui-discount/manager_demo_test_discount_reset.png` |


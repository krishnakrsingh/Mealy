# UI-driven refunds and payroll results

Total steps: 9.

Every step below was executed with Playwright clicks and typing against the real React forms. A few read-only diagnostic probes logged server state; no business state change was made through `fetch`. Screenshots and raw step records are in `frontend/test-results/ui-refunds-payroll/`.

## accountant@demo.test — 5 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| payroll | run-created | payroll run created via modal | `test-results/ui-refunds-payroll/accountant_demo_test_payroll_run_created.png` |
| payroll | detail-opened | run detail opened via UI button | `test-results/ui-refunds-payroll/accountant_demo_test_payroll_detail_opened.png` |
| payroll | processed | Process the run clicked through UI | `test-results/ui-refunds-payroll/accountant_demo_test_payroll_processed.png` |
| payroll | approved | Approve the run clicked through UI | `test-results/ui-refunds-payroll/accountant_demo_test_payroll_approved.png` |
| payroll | paid | Mark as paid clicked through UI | `test-results/ui-refunds-payroll/accountant_demo_test_payroll_paid.png` |

## admin@demo.test — 4 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| refunds | sale-created | card payment 6107 created via POS UI | `test-results/ui-refunds-payroll/admin_demo_test_refunds_sale_created.png` |
| refunds | requested | refund for payment 6107 requested via form | `test-results/ui-refunds-payroll/admin_demo_test_refunds_requested.png` |
| refunds | approved | own refund row approved via UI | `test-results/ui-refunds-payroll/admin_demo_test_refunds_approved.png` |
| refunds | completed | own refund row completed via UI | `test-results/ui-refunds-payroll/admin_demo_test_refunds_completed.png` |


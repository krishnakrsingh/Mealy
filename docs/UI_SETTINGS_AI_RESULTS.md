# UI-driven settings, AI and dataops results

Total steps: 16.

Every step below was executed with Playwright clicks and typing against the real React forms. A few read-only diagnostic probes logged server state; no business state change was made through `fetch`. Screenshots and raw step records are in `frontend/test-results/ui-settings-ai/`.

## admin@demo.test — 14 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| auth | sign-in | signed in as admin@demo.test | `test-results/ui-settings-ai/000_admin_demo_test_auth_sign_in.png` |
| settings | store-name-save | store name typed and Save clicked through the UI form | `test-results/ui-settings-ai/001_admin_demo_test_settings_store_name_save.png` |
| settings | tax-add | new tax submitted through the add-tax modal form | `test-results/ui-settings-ai/002_admin_demo_test_settings_tax_add.png` |
| settings | service-charge-save | service charge typed and saved through the UI form | `test-results/ui-settings-ai/003_admin_demo_test_settings_service_charge_save.png` |
| auth | sign-in | signed in as admin@demo.test | `test-results/ui-settings-ai/004_admin_demo_test_auth_sign_in.png` |
| ai | assistant-prompt | typed "What was the revenue today?" and submitted the prompt through the UI | `test-results/ui-settings-ai/005_admin_demo_test_ai_assistant_prompt.png` |
| ai | report-prompt | typed "Show me the top selling items" and submitted the prompt through the UI | `test-results/ui-settings-ai/006_admin_demo_test_ai_report_prompt.png` |
| auth | sign-in | signed in as admin@demo.test | `test-results/ui-settings-ai/007_admin_demo_test_auth_sign_in.png` |
| dataops | export-form | export form submitted through UI (entity=orders) | `test-results/ui-settings-ai/008_admin_demo_test_dataops_export_form.png` |
| dataops | import-jobs-action | no pending job; opened the import form through UI | `test-results/ui-settings-ai/009_admin_demo_test_dataops_import_jobs_action.png` |
| dataops | storage-quota-save | storage quota typed and saved through UI form (translated labels verified) | `test-results/ui-settings-ai/010_admin_demo_test_dataops_storage_quota_save.png` |
| dataops | storage-measure | storage measurement triggered through UI button | `test-results/ui-settings-ai/011_admin_demo_test_dataops_storage_measure.png` |
| dataops | audit-filter | audit log search filter applied through UI form | `test-results/ui-settings-ai/012_admin_demo_test_dataops_audit_filter.png` |
| dataops | audit-reset | audit filter reset through UI button | `test-results/ui-settings-ai/013_admin_demo_test_dataops_audit_reset.png` |

## storemanager@demo.test — 2 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| auth | sign-in | signed in as storemanager@demo.test | `test-results/ui-settings-ai/014_storemanager_demo_test_auth_sign_in.png` |
| workforce | employee-create | employee "UI Employee 1796013343817" submitted through the UI modal form | `test-results/ui-settings-ai/015_storemanager_demo_test_workforce_employee_create.png` |


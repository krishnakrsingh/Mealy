# UI-driven remaining workflow results

Total steps: 10.

Every step below was executed with Playwright clicks and typing against the real React forms. A few read-only diagnostic probes logged server state; no business state change was made through `fetch`. Screenshots and raw step records are in `frontend/test-results/ui-remaining/`.

## accountant@demo.test — 3 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| accounting | journal-create | journal created via form, id=4373, status=201 | `test-results/ui-remaining/accountant_demo_test_accounting_journal_create.png` |
| accounting | journal-submit | FAILED: locator.click: Timeout 8000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: 'Submit for review' }).first()[22m
 | `test-results/ui-remaining/accountant_demo_test_accounting_journal_submit.png` |
| accounting | journal-post | FAILED: locator.click: Timeout 8000ms exceeded.
Call log:
[2m  - waiting for getByRole('button', { name: 'Post the entry' }).first()[22m
 | `test-results/ui-remaining/accountant_demo_test_accounting_journal_post.png` |

## admin@demo.test — 7 steps

| Workflow | Step | Result | Screenshot |
| --- | --- | --- | --- |
| purchasing | supplier-form | supplier created by clicking form | `test-results/ui-remaining/admin_demo_test_purchasing_supplier_form.png` |
| purchasing | po-create | PO created via form, id=4540, status=201 | `test-results/ui-remaining/admin_demo_test_purchasing_po_create.png` |
| purchasing | send-for-approval | Send for approval clicked, API 200 | `test-results/ui-remaining/admin_demo_test_purchasing_send_for_approval.png` |
| purchasing | approve | Approve clicked, API 200 | `test-results/ui-remaining/admin_demo_test_purchasing_approve.png` |
| purchasing | mark-as-ordered | Mark as ordered clicked, API 200 | `test-results/ui-remaining/admin_demo_test_purchasing_mark_as_ordered.png` |
| purchasing | receive-goods | goods receipt page opened | `test-results/ui-remaining/admin_demo_test_purchasing_receive_goods.png` |
| purchasing | post-receipt | receipt posted by clicking form | `test-results/ui-remaining/admin_demo_test_purchasing_post_receipt.png` |


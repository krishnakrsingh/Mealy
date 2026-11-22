-- ============================================================================
-- 2026_11_19_002 — Database integrity hardening (P041-01 + P041-02)
-- ============================================================================
-- Forward-only, additive, idempotent, safe on existing data.
--
-- PART 1 (P041-01): business-key columns that are the right-hand side of a
-- UNIQUE index must be NOT NULL, otherwise MySQL treats every NULL as distinct
-- and the "unique" key is not unique.
--
-- PART 2 (P041-02): `invoices.id` is a per-tenant sequence (invoices has PK
-- (id, tenant_id)), so a child carrying a bare `invoice_id` cannot be tied to
-- the right tenant.  Add an explicit (tenant_id, id) UNIQUE key on invoices as
-- the FK target and give every invoice child a composite FK
-- (child.tenant_id, child.invoice_id) -> invoices (tenant_id, id).
--
-- Every DDL change is wrapped in a PREPARE/EXECUTE guard based on
-- information_schema, so re-runs are no-ops and pre-existing bad rows cause
-- only that individual constraint to be SKIPPED — never a migration abort.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- PART 1 — P041-01: guarded backfill + NOT NULL on required business keys
-- ---------------------------------------------------------------------------
-- Backfill strategy: the sentinel is derived from the row's own PRIMARY KEY
-- (e.g. CONCAT('PO-', id)).  Because `id` is unique within each table, every
-- generated value is unique, so the existing UNIQUE index stays valid and no
-- duplicate-key error can be raised.  The UPDATEs only touch NULLs (idempotent)
-- and the MODIFYs are guarded by IS_NULLABLE so a re-run is a no-op.
--
-- OPERATIONS NOTE — cleanup / follow-up:
--   * The sentinels are deliberately mechanical.  Replace them with real
--     business numbers via a normal UPDATE whenever convenient; NOT NULL only
--     forbids NULL, it does not freeze the value.
--   * The write path MUST now supply a value for each of these columns.  If any
--     INSERT omits one it will fail loudly instead of silently creating a
--     duplicate.  The service layer is outside this migration's file scope.
--   * Nullable `outlet_id` columns inside uq_number_policy / uq_number_sequence
--     / uq_aggregator_tenant_provider are deliberately NOT changed: NULL there
--     means "tenant-wide" and is part of the key's meaning, not a missing value.
--     If a deployment wants one row per outlet as well, add a generated
--     `outlet_key = COALESCE(outlet_id, 0)` column and index that instead.
-- ---------------------------------------------------------------------------

-- locations.code (uq_location_tenant_code) ----------------------------------
UPDATE `locations` SET `code` = CONCAT('LOC-', `id`) WHERE `code` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'locations' AND COLUMN_NAME = 'code' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `locations` MODIFY COLUMN `code` VARCHAR(30) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- stock_batches.batch_code (uq_batch_tenant_code) ----------------------------
UPDATE `stock_batches` SET `batch_code` = CONCAT('BATCH-', `id`) WHERE `batch_code` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_batches' AND COLUMN_NAME = 'batch_code' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `stock_batches` MODIFY COLUMN `batch_code` VARCHAR(96) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- purchase_orders.po_number (uq_po_tenant_number) ----------------------------
UPDATE `purchase_orders` SET `po_number` = CONCAT('PO-', `id`) WHERE `po_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders' AND COLUMN_NAME = 'po_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `purchase_orders` MODIFY COLUMN `po_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- purchase_receipts.grn_number (uq_grn_tenant_number) ------------------------
UPDATE `purchase_receipts` SET `grn_number` = CONCAT('GRN-', `id`) WHERE `grn_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_receipts' AND COLUMN_NAME = 'grn_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `purchase_receipts` MODIFY COLUMN `grn_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- production_batches.batch_number (uq_production_batch_tenant_number) --------
UPDATE `production_batches` SET `batch_number` = CONCAT('PB-', `id`) WHERE `batch_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'production_batches' AND COLUMN_NAME = 'batch_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `production_batches` MODIFY COLUMN `batch_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- buffet_sessions.session_number (uq_buffet_session_tenant_number) -----------
UPDATE `buffet_sessions` SET `session_number` = CONCAT('SESS-', `id`) WHERE `session_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'buffet_sessions' AND COLUMN_NAME = 'session_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `buffet_sessions` MODIFY COLUMN `session_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- bar_counts.count_number (uq_bar_count_tenant_number) -----------------------
UPDATE `bar_counts` SET `count_number` = CONCAT('BC-', `id`) WHERE `count_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bar_counts' AND COLUMN_NAME = 'count_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `bar_counts` MODIFY COLUMN `count_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- central_kitchen_batches.batch_number (uq_ck_batch_tenant_number) ----------
UPDATE `central_kitchen_batches` SET `batch_number` = CONCAT('CKB-', `id`) WHERE `batch_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'central_kitchen_batches' AND COLUMN_NAME = 'batch_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `central_kitchen_batches` MODIFY COLUMN `batch_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- stock_requisitions.requisition_number (uq_stock_requisition_tenant_number) -
UPDATE `stock_requisitions` SET `requisition_number` = CONCAT('SR-', `id`) WHERE `requisition_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_requisitions' AND COLUMN_NAME = 'requisition_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `stock_requisitions` MODIFY COLUMN `requisition_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- purchase_requisitions.requisition_number (uq_purchase_requisition_...) ----
UPDATE `purchase_requisitions` SET `requisition_number` = CONCAT('PR-', `id`) WHERE `requisition_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_requisitions' AND COLUMN_NAME = 'requisition_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `purchase_requisitions` MODIFY COLUMN `requisition_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- supplier_quotations.quotation_number (uq_quotation_tenant_number) ---------
UPDATE `supplier_quotations` SET `quotation_number` = CONCAT('QUO-', `id`) WHERE `quotation_number` IS NULL;
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplier_quotations' AND COLUMN_NAME = 'quotation_number' AND IS_NULLABLE = 'YES') = 1, 'ALTER TABLE `supplier_quotations` MODIFY COLUMN `quotation_number` VARCHAR(32) NOT NULL', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- PART 2 — P041-02: composite (tenant_id, id) uniqueness on invoices + FKs
-- ---------------------------------------------------------------------------
-- `invoices` already has PK (id, tenant_id) because the sequence is per tenant.
-- Add an explicit tenant-first UNIQUE key so children can reference the pair in
-- (tenant_id, invoice_id) order — a child with a wrong/missing tenant_id can no
-- longer silently point money at another tenant's invoice (id 1 of tenant A is
-- a different invoice from id 1 of tenant B).
--
-- OPERATIONS NOTE — cleanup / follow-up:
--   * A composite FK is only added when the child table has no orphan rows,
--     i.e. no non-NULL (tenant_id, invoice_id) pair absent from `invoices`.
--     Detect them with:
--       SELECT c.* FROM `<child>` c
--         LEFT JOIN `invoices` i
--           ON i.`tenant_id` = c.`tenant_id` AND i.`id` = c.`invoice_id`
--        WHERE c.`invoice_id` IS NOT NULL AND c.`tenant_id` IS NOT NULL
--          AND i.`id` IS NULL;
--     Fix or delete those rows, then re-run this migration (or apply the
--     skipped ADD CONSTRAINT manually) to enforce the constraint.  The guard
--     is per table, so one dirty table never blocks the others.
--   * `feedbacks` is intentionally NOT touched: it already has the correct
--     composite FK (invoice_id, tenant_id) -> invoices (id, tenant_id).
--   * `orders` is intentionally NOT touched: it is the order head, not an
--     invoice child, and a cascading FK there would delete the order itself.
--   * MySQL auto-creates the supporting child index when the FK is added, so
--     no separate index DDL is needed.  ON DELETE/UPDATE CASCADE mirrors the
--     existing feedbacks FK; rows with a NULL invoice_id are never checked.
-- ---------------------------------------------------------------------------

-- Canonical tenant-first FK target on invoices -------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND INDEX_NAME = 'uq_invoice_tenant_id') = 0, 'ALTER TABLE `invoices` ADD UNIQUE KEY `uq_invoice_tenant_id` (`tenant_id`, `id`)', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- invoice children: one guarded composite FK each ---------------------------
-- print_jobs
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'print_jobs') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'print_jobs' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_print_jobs_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `print_jobs` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `print_jobs` ADD CONSTRAINT `fk_print_jobs_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- order_discounts
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_discounts') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_discounts' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_order_discounts_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `order_discounts` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `order_discounts` ADD CONSTRAINT `fk_order_discounts_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- coupon_redemptions
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupon_redemptions') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupon_redemptions' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_coupon_redemptions_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `coupon_redemptions` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `coupon_redemptions` ADD CONSTRAINT `fk_coupon_redemptions_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- payments
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_payments_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `payments` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `payments` ADD CONSTRAINT `fk_payments_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- order_events
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_events') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_events' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_order_events_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `order_events` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `order_events` ADD CONSTRAINT `fk_order_events_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- loyalty_transactions
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loyalty_transactions') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'loyalty_transactions' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_loyalty_transactions_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `loyalty_transactions` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `loyalty_transactions` ADD CONSTRAINT `fk_loyalty_transactions_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- gift_card_transactions
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gift_card_transactions') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gift_card_transactions' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_gift_card_transactions_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `gift_card_transactions` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `gift_card_transactions` ADD CONSTRAINT `fk_gift_card_transactions_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- delivery_orders
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_orders') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'delivery_orders' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_delivery_orders_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `delivery_orders` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `delivery_orders` ADD CONSTRAINT `fk_delivery_orders_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- self_order_checkouts
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'self_order_checkouts') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'self_order_checkouts' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_self_order_checkouts_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `self_order_checkouts` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `self_order_checkouts` ADD CONSTRAINT `fk_self_order_checkouts_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- invoice_tips
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_tips') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_tips' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_invoice_tips_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `invoice_tips` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `invoice_tips` ADD CONSTRAINT `fk_invoice_tips_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- discount_approvals
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_approvals') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_approvals' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_discount_approvals_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `discount_approvals` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `discount_approvals` ADD CONSTRAINT `fk_discount_approvals_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- customer_visits
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_visits') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_visits' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_customer_visits_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `customer_visits` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `customer_visits` ADD CONSTRAINT `fk_customer_visits_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- gateway_qr_codes
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gateway_qr_codes') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gateway_qr_codes' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_gateway_qr_codes_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `gateway_qr_codes` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `gateway_qr_codes` ADD CONSTRAINT `fk_gateway_qr_codes_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- commission_entries
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'commission_entries') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'commission_entries' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_commission_entries_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `commission_entries` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `commission_entries` ADD CONSTRAINT `fk_commission_entries_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- cover_redemptions
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cover_redemptions') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cover_redemptions' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_cover_redemptions_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `cover_redemptions` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `cover_redemptions` ADD CONSTRAINT `fk_cover_redemptions_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- order_deposits
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_deposits') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_deposits' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_order_deposits_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `order_deposits` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `order_deposits` ADD CONSTRAINT `fk_order_deposits_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- eway_bills
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'eway_bills') = 1 AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'eway_bills' AND COLUMN_NAME IN ('tenant_id','invoice_id')) = 2 AND (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_eway_bills_invoice_tenant') = 0 AND NOT EXISTS (SELECT 1 FROM `eway_bills` `c` LEFT JOIN `invoices` `i` ON `i`.`tenant_id` = `c`.`tenant_id` AND `i`.`id` = `c`.`invoice_id` WHERE `c`.`invoice_id` IS NOT NULL AND `c`.`tenant_id` IS NOT NULL AND `i`.`id` IS NULL), 'ALTER TABLE `eway_bills` ADD CONSTRAINT `fk_eway_bills_invoice_tenant` FOREIGN KEY (`tenant_id`, `invoice_id`) REFERENCES `invoices` (`tenant_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- END ------------------------------------------------------------------------

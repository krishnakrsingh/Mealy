-- ============================================================================
-- 019 -- Staff attribution on orders and invoices.
--
-- Renumbered from `2026_04_19_add_staff_attribution_to_orders_and_invoices.sql`
-- so it sorts AFTER the 2026_10_22_* series. The old name sorted before
-- migrations that were already applied, which is exactly the situation the
-- migration-order validator refuses to accept.
--
-- The columns already exist in the base schema (`restropro_saas.sql`), so
-- every statement below is guarded by an information_schema check: on a
-- database created from the base schema this migration is a no-op, and on an
-- older database it adds what is missing.
--
-- The column is `varchar(255)`, not `int`: attribution is by username
-- throughout the application (`orders.created_by` is compared with
-- `req.user.username` in the waiter board, joined to `users.username` in the
-- reports, and grouped by staff in the commission report). The column is
-- always read together with `tenant_id`, and `(tenant_id, username)` is unique
-- (SEC-08), so a username is unambiguous inside its tenant.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- orders.created_by
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `orders`
       ADD COLUMN `created_by` VARCHAR(255) DEFAULT NULL AFTER `tenant_id`,
       ADD KEY `orders_created_by_idx` (`created_by`)',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'created_by'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- invoices.created_by
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `invoices`
       ADD COLUMN `created_by` VARCHAR(255) DEFAULT NULL AFTER `service_charge_total`,
       ADD KEY `invoices_created_by_idx` (`created_by`)',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'created_by'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

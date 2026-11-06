-- ============================================================================
-- 011 — Core platform extension (A1).
--
--  * Outlet scoping on the transactional tables (orders, order_items, invoices,
--    store_tables, reservations) so every read/write can be filtered by branch.
--  * A default outlet pointer on the tenant record.
--  * RBAC link columns: invites can carry an RBAC role + granular permissions.
--  * Typed tenant settings (setting_type) so get/set can round-trip
--    string / number / boolean / json values.
--
-- MySQL 8 has no `ADD COLUMN IF NOT EXISTS`, so every DDL statement is guarded
-- with an information_schema lookup and executed through PREPARE/EXECUTE.
-- The migration runner executes one statement per call, in file order.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- orders.outlet_id
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'outlet_id') = 0, 'ALTER TABLE `orders` ADD COLUMN `outlet_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND INDEX_NAME = 'idx_orders_outlet') = 0, 'ALTER TABLE `orders` ADD INDEX `idx_orders_outlet` (`tenant_id`, `outlet_id`)', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'orders_outlet_fk') = 0, 'ALTER TABLE `orders` ADD CONSTRAINT `orders_outlet_fk` FOREIGN KEY (`outlet_id`) REFERENCES `outlets` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- order_items.outlet_id
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_items' AND COLUMN_NAME = 'outlet_id') = 0, 'ALTER TABLE `order_items` ADD COLUMN `outlet_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_items' AND INDEX_NAME = 'idx_order_items_outlet') = 0, 'ALTER TABLE `order_items` ADD INDEX `idx_order_items_outlet` (`tenant_id`, `outlet_id`)', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'order_items_outlet_fk') = 0, 'ALTER TABLE `order_items` ADD CONSTRAINT `order_items_outlet_fk` FOREIGN KEY (`outlet_id`) REFERENCES `outlets` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- invoices.outlet_id
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'outlet_id') = 0, 'ALTER TABLE `invoices` ADD COLUMN `outlet_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND INDEX_NAME = 'idx_invoices_outlet') = 0, 'ALTER TABLE `invoices` ADD INDEX `idx_invoices_outlet` (`tenant_id`, `outlet_id`)', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'invoices_outlet_fk') = 0, 'ALTER TABLE `invoices` ADD CONSTRAINT `invoices_outlet_fk` FOREIGN KEY (`outlet_id`) REFERENCES `outlets` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- store_tables.outlet_id
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'store_tables' AND COLUMN_NAME = 'outlet_id') = 0, 'ALTER TABLE `store_tables` ADD COLUMN `outlet_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'store_tables' AND INDEX_NAME = 'idx_store_tables_outlet') = 0, 'ALTER TABLE `store_tables` ADD INDEX `idx_store_tables_outlet` (`tenant_id`, `outlet_id`)', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'store_tables_outlet_fk') = 0, 'ALTER TABLE `store_tables` ADD CONSTRAINT `store_tables_outlet_fk` FOREIGN KEY (`outlet_id`) REFERENCES `outlets` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- reservations.outlet_id
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reservations' AND COLUMN_NAME = 'outlet_id') = 0, 'ALTER TABLE `reservations` ADD COLUMN `outlet_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reservations' AND INDEX_NAME = 'idx_reservations_outlet') = 0, 'ALTER TABLE `reservations` ADD INDEX `idx_reservations_outlet` (`tenant_id`, `outlet_id`)', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'reservations_outlet_fk') = 0, 'ALTER TABLE `reservations` ADD CONSTRAINT `reservations_outlet_fk` FOREIGN KEY (`outlet_id`) REFERENCES `outlets` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- tenants.default_outlet_id
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'default_outlet_id') = 0, 'ALTER TABLE `tenants` ADD COLUMN `default_outlet_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'tenants_default_outlet_fk') = 0, 'ALTER TABLE `tenants` ADD CONSTRAINT `tenants_default_outlet_fk` FOREIGN KEY (`default_outlet_id`) REFERENCES `outlets` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- staff_invites RBAC link columns
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'staff_invites' AND COLUMN_NAME = 'role_id') = 0, 'ALTER TABLE `staff_invites` ADD COLUMN `role_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'staff_invites' AND COLUMN_NAME = 'permission_codes') = 0, 'ALTER TABLE `staff_invites` ADD COLUMN `permission_codes` TEXT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'staff_invites_role_fk') = 0, 'ALTER TABLE `staff_invites` ADD CONSTRAINT `staff_invites_role_fk` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- tenant_settings typing
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenant_settings' AND COLUMN_NAME = 'setting_type') = 0, 'ALTER TABLE `tenant_settings` ADD COLUMN `setting_type` VARCHAR(16) NOT NULL DEFAULT ''string''', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenant_settings' AND COLUMN_NAME = 'created_at') = 0, 'ALTER TABLE `tenant_settings` ADD COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- permissions.is_active — soft deactivation of a permission code
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'permissions' AND COLUMN_NAME = 'is_active') = 0, 'ALTER TABLE `permissions` ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

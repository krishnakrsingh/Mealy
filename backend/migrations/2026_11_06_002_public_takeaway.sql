-- ============================================================================
-- 041 -- public takeaway ordering (Phase 2) + takeaway board (Phase 3).
--
-- qr_orders gains the customer identity + pickup time a takeaway order
-- carries (name/phone were previously kept only in customers + sessions).
-- Idempotent conditional ALTERs, matching the repo migration style.
-- ============================================================================

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'customer_name');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `customer_name` VARCHAR(200) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'pickup_time');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `pickup_time` DATETIME DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @k := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND INDEX_NAME = 'idx_qr_orders_pickup');
SET @s := IF(@k = 0, 'ALTER TABLE `qr_orders` ADD KEY `idx_qr_orders_pickup` (`tenant_id`, `pickup_time`)', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

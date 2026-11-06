-- ============================================================================
-- 012 — Guest QR ordering: brand/theming settings, table PIN attempt
--       throttling, guest session ↔ order binding, server-authoritative
--       order totals, and the self-order checkout payment state machine.
--
-- Every ALTER is guarded with an information_schema lookup so the migration is
-- safe to re-run and never fights another agent's column of the same name.
-- ============================================================================

-- Per-tenant guest menu branding / configuration -----------------------------
CREATE TABLE IF NOT EXISTS `guest_menu_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `primary_color` VARCHAR(20) NOT NULL DEFAULT '#16a34a',
  `theme_mode` ENUM('light','dark','system') NOT NULL DEFAULT 'light',
  `logo_url` VARCHAR(2000) DEFAULT NULL,
  `welcome_text` VARCHAR(500) DEFAULT NULL,
  `show_prices` TINYINT(1) NOT NULL DEFAULT 1,
  `prices_include_tax` TINYINT(1) NOT NULL DEFAULT 1,
  `show_categories` TINYINT(1) NOT NULL DEFAULT 1,
  `hidden_categories` JSON DEFAULT NULL,
  `allow_call_waiter` TINYINT(1) NOT NULL DEFAULT 1,
  `allow_self_checkout` TINYINT(1) NOT NULL DEFAULT 0,
  `support_phone` VARCHAR(20) DEFAULT NULL,
  `footer_text` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_guest_menu_settings_tenant` (`tenant_id`),
  CONSTRAINT `guest_menu_settings_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Table PIN verification throttle (per table + per identifier) ---------------
CREATE TABLE IF NOT EXISTS `table_pin_attempts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `table_id` INT NOT NULL,
  `identifier` VARCHAR(64) NOT NULL COMMENT 'ip address or "table"',
  `attempts` INT NOT NULL DEFAULT 0,
  `window_started_at` DATETIME DEFAULT NULL,
  `blocked_until` DATETIME DEFAULT NULL,
  `last_attempt_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_table_pin_attempt` (`tenant_id`, `table_id`, `identifier`),
  KEY `idx_table_pin_attempts` (`tenant_id`, `table_id`),
  CONSTRAINT `table_pin_attempt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Guest sessions: bind a session to the QR it was opened from ----------------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'guest_sessions' AND COLUMN_NAME = 'qr_code');
SET @s := IF(@c = 0, 'ALTER TABLE `guest_sessions` ADD COLUMN `qr_code` VARCHAR(96) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'guest_sessions' AND COLUMN_NAME = 'device_id');
SET @s := IF(@c = 0, 'ALTER TABLE `guest_sessions` ADD COLUMN `device_id` VARCHAR(96) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'guest_sessions' AND COLUMN_NAME = 'cart_updated_at');
SET @s := IF(@c = 0, 'ALTER TABLE `guest_sessions` ADD COLUMN `cart_updated_at` DATETIME DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'guest_sessions' AND COLUMN_NAME = 'last_order_id');
SET @s := IF(@c = 0, 'ALTER TABLE `guest_sessions` ADD COLUMN `last_order_id` INT DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- QR orders: session binding + server-computed (authoritative) totals -------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'session_token');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `session_token` VARCHAR(96) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'guest_session_id');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `guest_session_id` INT DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'client_request_id');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `client_request_id` VARCHAR(191) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'subtotal');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `subtotal` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'tax_total');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `tax_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'service_charge');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `service_charge` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'total_amount');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'currency');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `currency` VARCHAR(10) NOT NULL DEFAULT ''INR''', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND COLUMN_NAME = 'order_source');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_orders` ADD COLUMN `order_source` VARCHAR(32) NOT NULL DEFAULT ''qr''', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @k := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_orders' AND INDEX_NAME = 'uq_qr_orders_client_request');
SET @s := IF(@k = 0, 'ALTER TABLE `qr_orders` ADD UNIQUE KEY `uq_qr_orders_client_request` (`tenant_id`, `client_request_id`)', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- QR order items: snapshot of the server-computed price ----------------------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_order_items' AND COLUMN_NAME = 'item_title');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_order_items` ADD COLUMN `item_title` VARCHAR(255) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_order_items' AND COLUMN_NAME = 'variant_title');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_order_items` ADD COLUMN `variant_title` VARCHAR(255) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_order_items' AND COLUMN_NAME = 'unit_price');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_order_items` ADD COLUMN `unit_price` DECIMAL(10,2) NOT NULL DEFAULT 0.00', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_order_items' AND COLUMN_NAME = 'line_total');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_order_items` ADD COLUMN `line_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_order_items' AND COLUMN_NAME = 'tax_amount');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_order_items` ADD COLUMN `tax_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_order_items' AND COLUMN_NAME = 'tax_rate');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_order_items` ADD COLUMN `tax_rate` DECIMAL(6,3) NOT NULL DEFAULT 0.000', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qr_order_items' AND COLUMN_NAME = 'tax_type');
SET @s := IF(@c = 0, 'ALTER TABLE `qr_order_items` ADD COLUMN `tax_type` VARCHAR(20) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Self-order checkouts: gateway money state + settlement + sandbox flag -----
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'self_order_checkouts' AND COLUMN_NAME = 'payment_status');
SET @s := IF(@c = 0, 'ALTER TABLE `self_order_checkouts` ADD COLUMN `payment_status` ENUM(''initiated'',''captured'',''settled'',''failed'',''refunded'') NOT NULL DEFAULT ''initiated''', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'self_order_checkouts' AND COLUMN_NAME = 'settlement_status');
SET @s := IF(@c = 0, 'ALTER TABLE `self_order_checkouts` ADD COLUMN `settlement_status` ENUM(''pending'',''settled'',''failed'') NOT NULL DEFAULT ''pending''', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'self_order_checkouts' AND COLUMN_NAME = 'is_sandbox');
SET @s := IF(@c = 0, 'ALTER TABLE `self_order_checkouts` ADD COLUMN `is_sandbox` TINYINT(1) NOT NULL DEFAULT 1', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'self_order_checkouts' AND COLUMN_NAME = 'client_payload');
SET @s := IF(@c = 0, 'ALTER TABLE `self_order_checkouts` ADD COLUMN `client_payload` JSON DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Held guest orders: remember which session parked the hold ----------------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'held_orders' AND COLUMN_NAME = 'session_token');
SET @s := IF(@c = 0, 'ALTER TABLE `held_orders` ADD COLUMN `session_token` VARCHAR(96) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

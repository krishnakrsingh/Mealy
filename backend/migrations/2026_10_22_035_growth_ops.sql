-- ============================================================================
-- 035 - Growth & operations: server-side held orders, combo bundles, marketing
--       consent records, bar tabs, staff meals and inventory cost-change
--       provenance.
--
-- The tables here back features that used to live in `localStorage` (POS
-- drafts) or only in reference products:
--
--   1.15  POS hold / recall (extends `held_orders` with a client reference)
--   1.21  Combo / bundle pricing (`order_bundles`, `order_bundle_items`)
--   1.24  Bar tabs (`bar_tabs`, `bar_tab_items`)
--   4.25  Staff meals (`staff_meals`)
--   5.23  Cost-change sources (`cost_change_log`)
--   11.12 Marketing consent records (`customer_consents`)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1.15 - Held orders: give every hold a stable client reference so a POS
-- terminal can re-sync its local draft list without creating duplicates.
-- ---------------------------------------------------------------------------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'held_orders'
             AND COLUMN_NAME = 'client_ref');
SET @s := IF(@c = 0, 'ALTER TABLE `held_orders` ADD COLUMN `client_ref` VARCHAR(64) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'held_orders'
             AND COLUMN_NAME = 'kind');
SET @s := IF(@c = 0, 'ALTER TABLE `held_orders` ADD COLUMN `kind` ENUM(''hold'',''draft'') NOT NULL DEFAULT ''hold''', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'held_orders'
             AND COLUMN_NAME = 'meta');
SET @s := IF(@c = 0, 'ALTER TABLE `held_orders` ADD COLUMN `meta` JSON DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'held_orders'
             AND COLUMN_NAME = 'updated_at');
SET @s := IF(@c = 0, 'ALTER TABLE `held_orders` ADD COLUMN `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.STATISTICS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'held_orders'
             AND INDEX_NAME = 'uq_held_order_client');
SET @s := IF(@c = 0, 'ALTER TABLE `held_orders` ADD UNIQUE KEY `uq_held_order_client` (`tenant_id`, `client_ref`)', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 1.19 - Reprint governance: a reprint is a new print job that points at the
-- original, carries the cashier's reason and a bounded copy number.
-- ---------------------------------------------------------------------------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'print_jobs'
             AND COLUMN_NAME = 'reprint_of');
SET @s := IF(@c = 0, 'ALTER TABLE `print_jobs` ADD COLUMN `reprint_of` INT DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'print_jobs'
             AND COLUMN_NAME = 'reprint_reason');
SET @s := IF(@c = 0, 'ALTER TABLE `print_jobs` ADD COLUMN `reprint_reason` VARCHAR(500) DEFAULT NULL', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'print_jobs'
             AND COLUMN_NAME = 'copy_number');
SET @s := IF(@c = 0, 'ALTER TABLE `print_jobs` ADD COLUMN `copy_number` TINYINT NOT NULL DEFAULT 0', 'DO 0');
PREPARE stmt FROM @s; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 1.21 - Combo / bundle pricing
--
-- A bundle either sells at a fixed price or at the sum of its components with
-- a discount applied. `choice_group` marks a slot the cashier fills from a set
-- of alternatives (e.g. "pick a drink").
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `order_bundles` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `name` VARCHAR(150) NOT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `pricing_mode` ENUM('fixed','component_discount') NOT NULL DEFAULT 'fixed',
  `price` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `discount_type` ENUM('none','percent','amount') NOT NULL DEFAULT 'none',
  `discount_value` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `image_url` VARCHAR(500) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `available_from` TIME DEFAULT NULL,
  `available_to` TIME DEFAULT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bundle_tenant` (`tenant_id`, `is_active`, `sort_order`),
  CONSTRAINT `bundle_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `order_bundle_items` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `bundle_id` BIGINT NOT NULL,
  `menu_item_id` INT NOT NULL,
  `variant_id` INT DEFAULT NULL,
  `quantity` INT NOT NULL DEFAULT 1,
  `is_choice` TINYINT(1) NOT NULL DEFAULT 0,
  `choice_group` VARCHAR(64) DEFAULT NULL,
  `price_override` DECIMAL(14,2) DEFAULT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bundle_item_bundle` (`tenant_id`, `bundle_id`, `sort_order`),
  CONSTRAINT `bundle_item_bundle_fk` FOREIGN KEY (`bundle_id`) REFERENCES `order_bundles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bundle_item_menu_fk` FOREIGN KEY (`menu_item_id`) REFERENCES `menu_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bundle_item_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 1.24 - Bar tabs (open a running tab against a table or a guest, close it to
-- an order, void it with a reason)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `bar_tabs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `table_id` INT DEFAULT NULL,
  `customer_id` VARCHAR(20) DEFAULT NULL,
  `name` VARCHAR(150) NOT NULL,
  `status` ENUM('open','closed','void') NOT NULL DEFAULT 'open',
  `order_id` INT DEFAULT NULL,
  `opened_by` VARCHAR(255) DEFAULT NULL,
  `closed_by` VARCHAR(255) DEFAULT NULL,
  `opened_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `closed_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bar_tab_tenant_status` (`tenant_id`, `status`, `opened_at`),
  CONSTRAINT `bar_tab_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bar_tab_items` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `tab_id` BIGINT NOT NULL,
  `menu_item_id` INT DEFAULT NULL,
  `name` VARCHAR(200) NOT NULL,
  `quantity` INT NOT NULL DEFAULT 1,
  `unit_price` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(255) DEFAULT NULL,
  `added_by` VARCHAR(255) DEFAULT NULL,
  `voided_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bar_tab_item_tab` (`tenant_id`, `tab_id`, `created_at`),
  CONSTRAINT `bar_tab_item_tab_fk` FOREIGN KEY (`tab_id`) REFERENCES `bar_tabs` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bar_tab_item_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 4.25 - Staff meals (free / discounted / charged, approved by a manager)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `staff_meals` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `employee_id` INT NOT NULL,
  `menu_item_id` INT DEFAULT NULL,
  `name` VARCHAR(200) NOT NULL,
  `quantity` INT NOT NULL DEFAULT 1,
  `unit_cost` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `charge_type` ENUM('free','discount','full') NOT NULL DEFAULT 'free',
  `discount_percent` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `amount_charged` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('pending','approved','rejected','charged') NOT NULL DEFAULT 'pending',
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_staff_meal_tenant` (`tenant_id`, `status`, `created_at`),
  KEY `idx_staff_meal_employee` (`tenant_id`, `employee_id`, `created_at`),
  CONSTRAINT `staff_meal_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `staff_meal_employee_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 5.23 - Cost-change provenance: every movement of an item's unit cost is
-- traced to the purchase, recipe, wastage, revaluation or import that caused
-- it.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `cost_change_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `source` ENUM('purchase','recipe','manual','wastage','revaluation','import','production') NOT NULL,
  `old_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `new_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `variance` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `reference_type` VARCHAR(64) DEFAULT NULL,
  `reference_id` VARCHAR(64) DEFAULT NULL,
  `note` VARCHAR(500) DEFAULT NULL,
  `changed_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cost_change_item` (`tenant_id`, `inventory_item_id`, `created_at`),
  KEY `idx_cost_change_source` (`tenant_id`, `source`, `created_at`),
  CONSTRAINT `cost_change_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `cost_change_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 11.12 - Marketing consent records (one row per customer + channel, with the
-- policy version and the moment consent was granted or withdrawn)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_consents` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `customer_phone` VARCHAR(20) NOT NULL,
  `channel` ENUM('marketing_email','marketing_sms','marketing_whatsapp','analytics','profiling','third_party') NOT NULL,
  `granted` TINYINT(1) NOT NULL DEFAULT 0,
  `source` VARCHAR(64) DEFAULT NULL,
  `policy_version` VARCHAR(32) DEFAULT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `user_agent` VARCHAR(255) DEFAULT NULL,
  `granted_at` DATETIME DEFAULT NULL,
  `revoked_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customer_consent` (`tenant_id`, `customer_phone`, `channel`),
  KEY `idx_customer_consent_channel` (`tenant_id`, `channel`, `granted`),
  CONSTRAINT `customer_consent_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

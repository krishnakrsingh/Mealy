-- ============================================================================
-- 040 -- batch-2 features (FEA-03, FEA-05, FEA-07, FEA-08, FEA-09).
--
-- Everything here is additive and idempotent: fresh installs get the same
-- schema as existing databases because the conditional ALTERs below run in
-- order after the baseline chain.
-- ============================================================================

-- FEA-07: IRN on invoices (B2B). Unique so a regenerated IRN cannot collide.
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `invoices` ADD COLUMN `irn` VARCHAR(64) NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'invoices'
    AND COLUMN_NAME = 'irn'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `invoices` ADD UNIQUE KEY `uq_invoices_irn` (`irn`), ADD KEY `idx_invoices_irn_tenant` (`tenant_id`, `irn`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'invoices'
    AND INDEX_NAME = 'uq_invoices_irn'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- FEA-03: promised-ready + throttle persistence on KOT batches.
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kot_batches` ADD COLUMN `promised_ready_at` DATETIME NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'kot_batches'
    AND COLUMN_NAME = 'promised_ready_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kot_batches` ADD COLUMN `throttled` TINYINT(1) NOT NULL DEFAULT 0',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'kot_batches'
    AND COLUMN_NAME = 'throttled'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kot_batches` ADD COLUMN `throttle_limit` INT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'kot_batches'
    AND COLUMN_NAME = 'throttle_limit'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kot_batches` ADD KEY `idx_kot_throttled` (`tenant_id`, `throttled`, `station_id`, `status`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'kot_batches'
    AND INDEX_NAME = 'idx_kot_throttled'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kitchen_stations` ADD COLUMN `max_pending_tickets` INT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'kitchen_stations'
    AND COLUMN_NAME = 'max_pending_tickets'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- FEA-07: e-way bills.
CREATE TABLE IF NOT EXISTS `eway_bills` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `invoice_id` INT NULL DEFAULT NULL,
  `eway_bill_number` VARCHAR(32) DEFAULT NULL,
  `ewb_date` DATETIME DEFAULT NULL,
  `valid_upto` DATETIME DEFAULT NULL,
  `transporter` VARCHAR(255) DEFAULT NULL,
  `vehicle_number` VARCHAR(32) DEFAULT NULL,
  `distance_km` DECIMAL(10,2) DEFAULT NULL,
  `document` JSON DEFAULT NULL,
  `status` ENUM('draft','submitted','cancelled') NOT NULL DEFAULT 'draft',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_eway_tenant_invoice` (`tenant_id`, `invoice_id`),
  CONSTRAINT `eway_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- FEA-05: aggregator payouts (expected vs actual variance).
CREATE TABLE IF NOT EXISTS `aggregator_payouts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `integration_id` INT DEFAULT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `gross_amount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `expected_commission` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `expected_fees` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `expected_net` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `actual_received` DECIMAL(14,2) DEFAULT NULL,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `status` ENUM('expected','received','disputed') NOT NULL DEFAULT 'expected',
  `reference` VARCHAR(120) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_agg_payout_tenant_provider_period` (`tenant_id`, `provider`, `period_start`, `period_end`),
  CONSTRAINT `agg_payout_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- FEA-08: franchise publish layer + agreements + royalty invoices.
CREATE TABLE IF NOT EXISTS `franchise_publish` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_ids` JSON NOT NULL,
  `payload_type` ENUM('recipe','price') NOT NULL DEFAULT 'recipe',
  `item_ids` JSON DEFAULT NULL,
  `payload` JSON DEFAULT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `published_by` VARCHAR(120) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_franchise_publish_version` (`tenant_id`, `payload_type`, `version`),
  CONSTRAINT `franchise_publish_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- P054-05: two concurrent publishes must never receive the same version.
-- Existing databases need the UNIQUE KEY added idempotently (a duplicate row
-- makes the ALTER fail loudly rather than silently keeping two live versions).
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `franchise_publish` ADD UNIQUE KEY `uq_franchise_publish_version` (`tenant_id`, `payload_type`, `version`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'franchise_publish'
    AND INDEX_NAME = 'uq_franchise_publish_version'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Atomic version allocation: one counter row per tenant + payload type.
CREATE TABLE IF NOT EXISTS `franchise_version_counters` (
  `tenant_id` INT NOT NULL,
  `payload_type` ENUM('recipe','price') NOT NULL,
  `current_value` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`tenant_id`, `payload_type`),
  CONSTRAINT `franchise_version_counter_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed counters from existing publishes so the next bump is MAX(version)+1.
INSERT INTO `franchise_version_counters` (`tenant_id`, `payload_type`, `current_value`)
SELECT `tenant_id`, `payload_type`, MAX(`version`)
FROM `franchise_publish`
GROUP BY `tenant_id`, `payload_type`
ON DUPLICATE KEY UPDATE `current_value` = GREATEST(`current_value`, VALUES(`current_value`));

-- P069-05: a real acknowledgement is a persisted per-outlet receipt, not mere
-- membership in a publish's JSON target list.
CREATE TABLE IF NOT EXISTS `franchise_publish_receipts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `publish_id` INT NOT NULL,
  `outlet_id` INT NOT NULL,
  `acknowledged_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_franchise_publish_receipt` (`tenant_id`, `publish_id`, `outlet_id`),
  KEY `idx_franchise_publish_receipt_outlet` (`tenant_id`, `outlet_id`),
  CONSTRAINT `franchise_publish_receipt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `franchise_agreements` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT NOT NULL,
  `royalty_rate` DECIMAL(6,2) NOT NULL DEFAULT 0,
  `effective_from` DATE DEFAULT NULL,
  `effective_to` DATE DEFAULT NULL,
  `status` ENUM('active','inactive') NOT NULL DEFAULT 'active',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_franchise_agreement_outlet` (`tenant_id`, `outlet_id`),
  CONSTRAINT `franchise_agreement_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `franchise_royalty_invoices` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT NOT NULL,
  `agreement_id` INT DEFAULT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `outlet_revenue` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `royalty_rate` DECIMAL(6,2) NOT NULL DEFAULT 0,
  `royalty_amount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `status` ENUM('draft','issued','paid') NOT NULL DEFAULT 'draft',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_franchise_royalty` (`tenant_id`, `outlet_id`, `period_start`, `period_end`),
  KEY `idx_franchise_royalty_outlet` (`tenant_id`, `outlet_id`, `period_start`),
  CONSTRAINT `franchise_royalty_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- FEA-09: hot-query indexes (POS init/checkout paths).
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `invoices` ADD KEY `idx_invoices_tenant_business_date` (`tenant_id`, `business_date`), ADD KEY `idx_invoices_tenant_created` (`tenant_id`, `created_at`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'invoices'
    AND INDEX_NAME = 'idx_invoices_tenant_business_date'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `order_items` ADD KEY `idx_order_items_tenant_item` (`tenant_id`, `item_id`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'order_items'
    AND INDEX_NAME = 'idx_order_items_tenant_item'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `orders` ADD KEY `idx_orders_tenant_invoice` (`tenant_id`, `invoice_id`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'orders'
    AND INDEX_NAME = 'idx_orders_tenant_invoice'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `menu_items` ADD KEY `idx_menu_items_tenant_enabled` (`tenant_id`, `is_enabled`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'menu_items'
    AND INDEX_NAME = 'idx_menu_items_tenant_enabled'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

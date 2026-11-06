-- ============================================================================
-- 032 — B11 ops deep: closing cycles + enforcement, auto check-close,
-- carry-forward balances, commissions & payouts, staff contracts, covers,
-- order deposits, packing charge columns.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- closing_cycle_config — per tenant/outlet closing window + automation
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `closing_cycle_config` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `start_time` TIME NOT NULL DEFAULT '23:00:00',
  `end_time` TIME NOT NULL DEFAULT '01:00:00',
  `cross_midnight` TINYINT(1) NOT NULL DEFAULT 1,
  `enforce_block` TINYINT(1) NOT NULL DEFAULT 1,
  `auto_close_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `auto_close_payment_method_id` INT DEFAULT NULL,
  `auto_close_print` TINYINT(1) NOT NULL DEFAULT 0,
  `carry_forward_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `idle_clockout_minutes` INT NOT NULL DEFAULT 0 COMMENT '0 = disabled',
  `updated_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ccc_tenant` (`tenant_id`, `outlet_id`),
  CONSTRAINT `ccc_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- closing_cycles — the state machine (open -> closing -> closed) per day
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `closing_cycles` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `business_date` DATE NOT NULL,
  `state` ENUM('open','closing','closed') NOT NULL DEFAULT 'open',
  `opened_at` DATETIME DEFAULT NULL,
  `closing_started_at` DATETIME DEFAULT NULL,
  `closed_at` DATETIME DEFAULT NULL,
  `closing_started_by` VARCHAR(255) DEFAULT NULL,
  `closed_by` VARCHAR(255) DEFAULT NULL,
  `open_checks_snapshot` INT NOT NULL DEFAULT 0,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cc_tenant_date` (`tenant_id`, `business_date`),
  KEY `idx_cc_state` (`tenant_id`, `outlet_id`, `state`),
  CONSTRAINT `cc_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- auto_close_runs — one idempotent auto-close per cycle (dry runs separate)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `auto_close_runs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `closing_cycle_id` INT NOT NULL,
  `dry_run` TINYINT(1) NOT NULL DEFAULT 0,
  `payment_method_id` INT DEFAULT NULL,
  `payment_method_type` VARCHAR(32) DEFAULT NULL,
  `checks_closed` INT NOT NULL DEFAULT 0,
  `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `printed` TINYINT(1) NOT NULL DEFAULT 0,
  `run_by` VARCHAR(255) NOT NULL DEFAULT 'AUTO_CLOSE',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_auto_close_run` (`tenant_id`, `closing_cycle_id`, `dry_run`),
  CONSTRAINT `acr_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- carry_forward_balances — yesterday's drawer flows into today's opening float
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `carry_forward_balances` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `business_date` DATE NOT NULL,
  `opening_float` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `prior_variance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `prior_cash_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `prior_session_id` INT DEFAULT NULL,
  `applied` TINYINT(1) NOT NULL DEFAULT 0,
  `applied_session_id` INT DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_carry_forward_day` (`tenant_id`, `business_date`, `outlet_id`),
  CONSTRAINT `cfb_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- commission_rates
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `commission_rates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `service_type` VARCHAR(64) DEFAULT NULL,
  `category_id` INT DEFAULT NULL,
  `rate_type` ENUM('percent','flat') NOT NULL DEFAULT 'percent',
  `rate_value` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `effective_from` DATE NOT NULL,
  `effective_to` DATE DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_commission_rate_tenant` (`tenant_id`, `is_active`),
  KEY `idx_commission_rate_employee` (`tenant_id`, `employee_id`),
  CONSTRAINT `cr_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- commission_payouts + items + entries
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `commission_payouts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `period_from` DATE NOT NULL,
  `period_to` DATE NOT NULL,
  `status` ENUM('draft','approved','paid','cancelled') NOT NULL DEFAULT 'draft',
  `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `item_count` INT NOT NULL DEFAULT 0,
  `payment_reference` VARCHAR(255) DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `paid_by` VARCHAR(255) DEFAULT NULL,
  `paid_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_commission_payout_tenant` (`tenant_id`, `status`),
  CONSTRAINT `cp_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `commission_payout_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `payout_id` INT NOT NULL,
  `employee_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `commission_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `entry_count` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_commission_payout_item_payout` (`tenant_id`, `payout_id`),
  CONSTRAINT `cpi_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `cpi_payout_fk` FOREIGN KEY (`payout_id`) REFERENCES `commission_payouts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `commission_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `payout_id` INT DEFAULT NULL,
  `rate_id` INT DEFAULT NULL,
  `employee_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `order_id` INT NOT NULL,
  `invoice_id` INT DEFAULT NULL,
  `service_type` VARCHAR(64) DEFAULT NULL,
  `category_id` INT DEFAULT NULL,
  `order_date` DATE DEFAULT NULL,
  `base_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `rate_type` ENUM('percent','flat') NOT NULL DEFAULT 'percent',
  `rate_value` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `commission_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_commission_entry` (`tenant_id`, `order_id`, `rate_id`),
  KEY `idx_commission_entry_tenant` (`tenant_id`, `username`),
  CONSTRAINT `ce_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- staff contracts: contracts, immutable versions, documents, templates
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `staff_contracts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `kind` ENUM('employment','nda','consultancy','other') NOT NULL DEFAULT 'employment',
  `status` ENUM('draft','active','expired','terminated') NOT NULL DEFAULT 'draft',
  `payment_structure` VARCHAR(255) DEFAULT NULL,
  `salary` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `start_date` DATE DEFAULT NULL,
  `end_date` DATE DEFAULT NULL,
  `notes` VARCHAR(1000) DEFAULT NULL,
  `current_version` INT NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_staff_contract_tenant` (`tenant_id`, `employee_id`),
  CONSTRAINT `staff_contracts_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_contract_versions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `contract_id` INT NOT NULL,
  `version` INT NOT NULL,
  `snapshot` TEXT NOT NULL,
  `changed_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_contract_version` (`tenant_id`, `contract_id`, `version`),
  CONSTRAINT `scv_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_contract_documents` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `contract_id` INT NOT NULL,
  `version_id` INT DEFAULT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `mime_type` VARCHAR(120) NOT NULL DEFAULT 'application/pdf',
  `file_size` INT NOT NULL DEFAULT 0,
  `file_data` LONGTEXT DEFAULT NULL,
  `uploaded_by` VARCHAR(255) DEFAULT NULL,
  `uploaded_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_scd_contract` (`tenant_id`, `contract_id`),
  CONSTRAINT `scd_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_contract_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `country` VARCHAR(8) DEFAULT NULL,
  `name` VARCHAR(200) NOT NULL,
  `body` MEDIUMTEXT NOT NULL,
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sct_tenant` (`tenant_id`, `country`),
  CONSTRAINT `sct_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- covers — pub/bar entry charge
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `covers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `code` VARCHAR(32) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `remaining` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `guests` INT NOT NULL DEFAULT 1,
  `guest_name` VARCHAR(200) DEFAULT NULL,
  `guest_phone` VARCHAR(20) DEFAULT NULL,
  `business_date` DATE NOT NULL,
  `sold_by` VARCHAR(255) DEFAULT NULL,
  `method_type` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('active','partially_redeemed','redeemed','lapsed','cancelled') NOT NULL DEFAULT 'active',
  `lapsed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cover_code` (`tenant_id`, `code`),
  KEY `idx_cover_tenant_date` (`tenant_id`, `business_date`),
  CONSTRAINT `cover_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cover_redemptions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `cover_id` INT NOT NULL,
  `invoice_id` INT DEFAULT NULL,
  `order_id` INT DEFAULT NULL,
  `payment_id` INT DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `redeemed_by` VARCHAR(255) DEFAULT NULL,
  `refunded` TINYINT(1) NOT NULL DEFAULT 0,
  `refunded_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cover_redemption_cover` (`tenant_id`, `cover_id`),
  KEY `idx_cover_redemption_invoice` (`tenant_id`, `invoice_id`),
  CONSTRAINT `crd_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `crd_cover_fk` FOREIGN KEY (`cover_id`) REFERENCES `covers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- order_deposits — deposits on orders AND reservations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `order_deposits` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `order_id` INT DEFAULT NULL,
  `reservation_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `payment_id` INT DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `method_type` VARCHAR(32) DEFAULT 'cash',
  `status` ENUM('held','applied','refunded') NOT NULL DEFAULT 'held',
  `note` VARCHAR(255) DEFAULT NULL,
  `received_by` VARCHAR(255) DEFAULT NULL,
  `applied_at` DATETIME DEFAULT NULL,
  `refunded_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_order_deposit_order` (`tenant_id`, `order_id`),
  KEY `idx_order_deposit_reservation` (`tenant_id`, `reservation_id`),
  CONSTRAINT `order_deposits_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Column extensions (guarded, safe to re-run)
-- ---------------------------------------------------------------------------

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menu_items' AND COLUMN_NAME = 'parcel_charge') = 0, 'ALTER TABLE `menu_items` ADD COLUMN `parcel_charge` DECIMAL(14,2) DEFAULT NULL COMMENT ''per-item packing charge override (major units)''', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'store_details' AND COLUMN_NAME = 'packing_charge_tax_rate') = 0, 'ALTER TABLE `store_details` ADD COLUMN `packing_charge_tax_rate` DECIMAL(6,3) NOT NULL DEFAULT 0.000 COMMENT ''GST rate applied to the packing charge''', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'packing_charge') = 0, 'ALTER TABLE `orders` ADD COLUMN `packing_charge` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'apply_packing_charge') = 0, 'ALTER TABLE `orders` ADD COLUMN `apply_packing_charge` TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'deposit_total') = 0, 'ALTER TABLE `orders` ADD COLUMN `deposit_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'closing_cycle_id') = 0, 'ALTER TABLE `orders` ADD COLUMN `closing_cycle_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'auto_closed_at') = 0, 'ALTER TABLE `orders` ADD COLUMN `auto_closed_at` DATETIME DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'auto_closed_by') = 0, 'ALTER TABLE `orders` ADD COLUMN `auto_closed_by` VARCHAR(64) DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices' AND COLUMN_NAME = 'packing_charge') = 0, 'ALTER TABLE `invoices` ADD COLUMN `packing_charge` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

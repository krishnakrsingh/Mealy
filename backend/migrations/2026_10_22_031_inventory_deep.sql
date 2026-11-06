-- ============================================================================
-- 031 — Inventory deep-dive: serials, production, buffet, bar, central
--       kitchen / franchise distribution, requisitions, quotations.
--
-- Builds on 004 (inventory_procurement) and 015 (inventory extensions).
-- Everything here is additive and safe to re-apply by hand.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Serial numbers: one row per physical unit of an inventory item.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `serial_numbers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `serial` VARCHAR(96) NOT NULL,
  `status` ENUM('available','reserved','sold','returned','defective','scrapped','lost') NOT NULL DEFAULT 'available',
  `purchase_receipt_id` INT DEFAULT NULL,
  `sale_id` INT DEFAULT NULL,
  `order_id` INT DEFAULT NULL,
  `location_id` INT DEFAULT NULL,
  `warranty_until` DATE DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_serial_tenant_item_serial` (`tenant_id`, `inventory_item_id`, `serial`),
  KEY `idx_serial_status` (`tenant_id`, `inventory_item_id`, `status`),
  KEY `idx_serial_warranty` (`tenant_id`, `warranty_until`),
  CONSTRAINT `serial_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `serial_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `serial_movements` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `serial_number_id` INT NOT NULL,
  `from_status` VARCHAR(20) DEFAULT NULL,
  `to_status` VARCHAR(20) NOT NULL,
  `reference_type` VARCHAR(40) DEFAULT NULL,
  `reference_id` VARCHAR(64) DEFAULT NULL,
  `reason` VARCHAR(255) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_serial_movement_serial` (`tenant_id`, `serial_number_id`, `created_at`),
  CONSTRAINT `serial_movement_serial_fk` FOREIGN KEY (`serial_number_id`) REFERENCES `serial_numbers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Production batches: prep runs (produce) and repacks (move).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `production_batches` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `type` ENUM('produce','move') NOT NULL DEFAULT 'produce',
  `location_id` INT DEFAULT NULL,
  `outlet_id` INT DEFAULT NULL,
  `batch_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('draft','in_progress','completed','cancelled') NOT NULL DEFAULT 'draft',
  `output_item_id` INT DEFAULT NULL,
  `expected_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `produced_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `wastage_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `wastage_reason_id` INT DEFAULT NULL,
  `yield_percent` DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  `ingredient_cost` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `completed_by` VARCHAR(255) DEFAULT NULL,
  `completed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_production_batch_tenant_number` (`tenant_id`, `batch_number`),
  KEY `idx_production_batch_status` (`tenant_id`, `status`),
  CONSTRAINT `production_batch_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `production_batch_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `production_batch_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `role` ENUM('input','output') NOT NULL DEFAULT 'input',
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `actual_quantity` DECIMAL(14,4) DEFAULT NULL,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `line_cost` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`id`),
  KEY `idx_pbi_batch` (`production_batch_id`),
  KEY `idx_pbi_item` (`tenant_id`, `inventory_item_id`),
  CONSTRAINT `pbi_batch_fk` FOREIGN KEY (`production_batch_id`) REFERENCES `production_batches` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Buffet menus & sessions.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `buffet_menus` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `price_per_cover` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_buffet_menu_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `buffet_menu_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `buffet_menu_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `buffet_menu_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `expected_per_cover` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_buffet_menu_item` (`buffet_menu_id`, `inventory_item_id`),
  CONSTRAINT `bmi_menu_fk` FOREIGN KEY (`buffet_menu_id`) REFERENCES `buffet_menus` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `buffet_sessions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `buffet_menu_id` INT NOT NULL,
  `location_id` INT DEFAULT NULL,
  `outlet_id` INT DEFAULT NULL,
  `session_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('open','closed','cancelled') NOT NULL DEFAULT 'open',
  `opened_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `closed_at` DATETIME DEFAULT NULL,
  `expected_covers` INT NOT NULL DEFAULT 0,
  `actual_covers` INT NOT NULL DEFAULT 0,
  `expected_consumption` JSON DEFAULT NULL,
  `actual_consumption` JSON DEFAULT NULL,
  `total_cost` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `waste_cost` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `revenue` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `closed_by` VARCHAR(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_buffet_session_tenant_number` (`tenant_id`, `session_number`),
  KEY `idx_buffet_session_status` (`tenant_id`, `status`),
  CONSTRAINT `buffet_session_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Bar: blind counts, kegs, liquor register.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `bar_counts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `location_id` INT DEFAULT NULL,
  `count_number` VARCHAR(32) DEFAULT NULL,
  `business_date` DATE DEFAULT NULL,
  `status` ENUM('draft','counted','pending_approval','approved','posted','cancelled') NOT NULL DEFAULT 'draft',
  `counted_by` VARCHAR(255) DEFAULT NULL,
  `counted_at` DATETIME DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `posted_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_bar_count_tenant_number` (`tenant_id`, `count_number`),
  KEY `idx_bar_count_status` (`tenant_id`, `status`),
  CONSTRAINT `bar_count_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bar_count_lines` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `bar_count_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `system_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `counted_quantity` DECIMAL(14,4) DEFAULT NULL,
  `variance_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `variance_value` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('pending','counted','approved','rejected','posted') NOT NULL DEFAULT 'pending',
  `notes` VARCHAR(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_bar_count_line` (`bar_count_id`, `inventory_item_id`),
  KEY `idx_bar_count_line_item` (`tenant_id`, `inventory_item_id`),
  CONSTRAINT `bcl_count_fk` FOREIGN KEY (`bar_count_id`) REFERENCES `bar_counts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `keg_changes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `location_id` INT DEFAULT NULL,
  `inventory_item_id` INT NOT NULL,
  `keg_code` VARCHAR(64) DEFAULT NULL,
  `change_type` ENUM('tap_in','tap_out','return') NOT NULL DEFAULT 'tap_in',
  `full_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `remaining_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `sold_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `lost_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit` VARCHAR(20) DEFAULT 'l',
  `stock_adjusted` TINYINT(1) NOT NULL DEFAULT 0,
  `reason` VARCHAR(255) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_keg_changes_tenant_item` (`tenant_id`, `inventory_item_id`),
  CONSTRAINT `keg_changes_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `liquor_register` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `location_id` INT DEFAULT NULL,
  `inventory_item_id` INT NOT NULL,
  `movement_type` ENUM('receipt','sale','wastage','bar_count','keg_change','transfer_in','transfer_out','adjustment') NOT NULL DEFAULT 'adjustment',
  `quantity_in` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `quantity_out` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `balance_after` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `reference_type` VARCHAR(40) DEFAULT NULL,
  `reference_id` VARCHAR(64) DEFAULT NULL,
  `note` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_liquor_register_tenant_item` (`tenant_id`, `inventory_item_id`, `created_at`),
  KEY `idx_liquor_register_outlet` (`tenant_id`, `outlet_id`),
  CONSTRAINT `liquor_register_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Central kitchen / franchise distribution.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `central_kitchen_batches` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `source_location_id` INT DEFAULT NULL,
  `batch_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('draft','in_production','ready','dispatched','completed','cancelled') NOT NULL DEFAULT 'draft',
  `produced_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ck_batch_tenant_number` (`tenant_id`, `batch_number`),
  KEY `idx_ck_batch_status` (`tenant_id`, `status`),
  CONSTRAINT `ck_batch_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `central_batch_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `central_kitchen_batch_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `barcode` VARCHAR(96) DEFAULT NULL,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  PRIMARY KEY (`id`),
  KEY `idx_cbi_batch` (`central_kitchen_batch_id`),
  KEY `idx_cbi_barcode` (`tenant_id`, `barcode`),
  CONSTRAINT `cbi_batch_fk` FOREIGN KEY (`central_kitchen_batch_id`) REFERENCES `central_kitchen_batches` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `central_batch_transfers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `central_kitchen_batch_id` INT NOT NULL,
  `outlet_id` INT NOT NULL,
  `destination_location_id` INT DEFAULT NULL,
  `transfer_number` VARCHAR(32) DEFAULT NULL,
  `stock_transfer_id` INT DEFAULT NULL,
  `status` ENUM('pending','dispatched','received','cancelled') NOT NULL DEFAULT 'pending',
  `dispatched_at` DATETIME DEFAULT NULL,
  `received_at` DATETIME DEFAULT NULL,
  `received_by` VARCHAR(255) DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cbt_batch` (`central_kitchen_batch_id`),
  KEY `idx_cbt_outlet` (`tenant_id`, `outlet_id`),
  CONSTRAINT `cbt_batch_fk` FOREIGN KEY (`central_kitchen_batch_id`) REFERENCES `central_kitchen_batches` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `central_transfer_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `central_batch_transfer_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `received_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `barcode` VARCHAR(96) DEFAULT NULL,
  `batch_id` INT DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cti_transfer` (`central_batch_transfer_id`),
  CONSTRAINT `cti_transfer_fk` FOREIGN KEY (`central_batch_transfer_id`) REFERENCES `central_batch_transfers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Branch stock requisitions.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `stock_requisitions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `location_id` INT DEFAULT NULL,
  `requisition_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('draft','pending','approved','rejected','in_production','ordered','fulfilled','cancelled') NOT NULL DEFAULT 'draft',
  `route` ENUM('central_kitchen','vendor','none') NOT NULL DEFAULT 'none',
  `routed_to_location_id` INT DEFAULT NULL,
  `routed_to_supplier_id` INT DEFAULT NULL,
  `purchase_order_id` INT DEFAULT NULL,
  `central_kitchen_batch_id` INT DEFAULT NULL,
  `requested_by` VARCHAR(255) DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_requisition_tenant_number` (`tenant_id`, `requisition_number`),
  KEY `idx_stock_requisition_status` (`tenant_id`, `status`),
  CONSTRAINT `stock_requisition_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `requisition_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `stock_requisition_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `approved_quantity` DECIMAL(14,4) DEFAULT NULL,
  `fulfilled_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  PRIMARY KEY (`id`),
  KEY `idx_requisition_items_req` (`stock_requisition_id`),
  CONSTRAINT `ri_req_fk` FOREIGN KEY (`stock_requisition_id`) REFERENCES `stock_requisitions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Purchase requisitions + supplier quotations.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `purchase_requisitions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `location_id` INT DEFAULT NULL,
  `requisition_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('draft','submitted','approved','rejected','converted','cancelled') NOT NULL DEFAULT 'draft',
  `requested_by` VARCHAR(255) DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `purchase_order_id` INT DEFAULT NULL,
  `attachment` VARCHAR(500) DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_purchase_requisition_tenant_number` (`tenant_id`, `requisition_number`),
  KEY `idx_purchase_requisition_status` (`tenant_id`, `status`),
  CONSTRAINT `purchase_requisition_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_requisition_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `purchase_requisition_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `approved_quantity` DECIMAL(14,4) DEFAULT NULL,
  `estimated_price` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  PRIMARY KEY (`id`),
  KEY `idx_pri_req` (`purchase_requisition_id`),
  CONSTRAINT `prri_req_fk` FOREIGN KEY (`purchase_requisition_id`) REFERENCES `purchase_requisitions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `supplier_quotations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `supplier_id` INT DEFAULT NULL,
  `quotation_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('draft','submitted','received','awarded','rejected','expired') NOT NULL DEFAULT 'draft',
  `quotation_date` DATE DEFAULT NULL,
  `valid_until` DATE DEFAULT NULL,
  `lead_time_days` INT DEFAULT NULL,
  `payment_terms` VARCHAR(120) DEFAULT NULL,
  `sub_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_quotation_tenant_number` (`tenant_id`, `quotation_number`),
  KEY `idx_quotation_supplier` (`tenant_id`, `supplier_id`),
  KEY `idx_quotation_status` (`tenant_id`, `status`),
  CONSTRAINT `quotation_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `quotation_supplier_fk` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `supplier_quotation_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `supplier_quotation_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_price` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `line_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`id`),
  KEY `idx_sqi_quotation` (`supplier_quotation_id`),
  CONSTRAINT `sqi_quotation_fk` FOREIGN KEY (`supplier_quotation_id`) REFERENCES `supplier_quotations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- inventory_items: serial tracking flag.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `inventory_items` ADD COLUMN `track_serials` TINYINT(1) NOT NULL DEFAULT 0',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_items' AND COLUMN_NAME = 'track_serials'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

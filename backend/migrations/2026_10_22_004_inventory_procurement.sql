-- ============================================================================
-- 004 — Inventory & procurement: suppliers, purchase orders, receipts,
--       locations, transfers, batches, wastage reasons, unit conversion.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `suppliers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `contact_person` VARCHAR(150) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `address` VARCHAR(500) DEFAULT NULL,
  `gstin` VARCHAR(20) DEFAULT NULL,
  `payment_terms` VARCHAR(120) DEFAULT NULL,
  `credit_limit` DECIMAL(14,2) DEFAULT NULL,
  `balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_supplier_tenant_name` (`tenant_id`, `name`),
  KEY `idx_supplier_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `supplier_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `supplier_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `supplier_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `unit_price` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `pack_size` DECIMAL(14,4) DEFAULT NULL,
  `pack_unit` VARCHAR(20) DEFAULT NULL,
  `lead_time_days` INT DEFAULT NULL,
  `is_preferred` TINYINT(1) NOT NULL DEFAULT 0,
  `last_purchased_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_supplier_item` (`supplier_id`, `inventory_item_id`),
  CONSTRAINT `si_supplier_fk` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `si_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `locations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `name` VARCHAR(150) NOT NULL,
  `code` VARCHAR(30) DEFAULT NULL,
  `location_type` ENUM('main_store','kitchen','bar','warehouse','storage','other') NOT NULL DEFAULT 'main_store',
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_location_tenant_code` (`tenant_id`, `code`),
  CONSTRAINT `location_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `location_stock` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `location_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `average_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_location_stock` (`location_id`, `inventory_item_id`),
  KEY `idx_ls_tenant_item` (`tenant_id`, `inventory_item_id`),
  CONSTRAINT `ls_location_fk` FOREIGN KEY (`location_id`) REFERENCES `locations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ls_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_batches` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `location_id` INT DEFAULT NULL,
  `batch_code` VARCHAR(96) DEFAULT NULL,
  `barcode` VARCHAR(96) DEFAULT NULL,
  `quantity_received` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `quantity_remaining` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `received_at` DATETIME DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `status` ENUM('active','quarantine','expired','consumed','depleted') NOT NULL DEFAULT 'active',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_batch_tenant_code` (`tenant_id`, `batch_code`),
  KEY `idx_batch_item_expiry` (`inventory_item_id`, `expires_at`),
  CONSTRAINT `batch_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_orders` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `supplier_id` INT DEFAULT NULL,
  `po_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('draft','pending_approval','approved','ordered','partially_received','received','cancelled') NOT NULL DEFAULT 'draft',
  `order_date` DATE DEFAULT NULL,
  `expected_date` DATE DEFAULT NULL,
  `sub_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tax_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(1000) DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_po_tenant_number` (`tenant_id`, `po_number`),
  KEY `idx_po_status` (`tenant_id`, `status`),
  CONSTRAINT `po_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `po_supplier_fk` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_order_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `purchase_order_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `received_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_price` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `tax_rate` DECIMAL(6,3) NOT NULL DEFAULT 0.000,
  `line_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_poi_po` (`purchase_order_id`),
  CONSTRAINT `poi_po_fk` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `poi_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_receipts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `purchase_order_id` INT DEFAULT NULL,
  `supplier_id` INT DEFAULT NULL,
  `grn_number` VARCHAR(32) DEFAULT NULL,
  `invoice_number` VARCHAR(64) DEFAULT NULL,
  `invoice_date` DATE DEFAULT NULL,
  `received_at` DATETIME DEFAULT NULL,
  `sub_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tax_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('draft','received','cancelled') NOT NULL DEFAULT 'draft',
  `notes` VARCHAR(1000) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_grn_tenant_number` (`tenant_id`, `grn_number`),
  KEY `idx_grn_po` (`purchase_order_id`),
  CONSTRAINT `grn_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `purchase_receipt_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `purchase_receipt_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_price` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `tax_rate` DECIMAL(6,3) NOT NULL DEFAULT 0.000,
  `line_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `batch_id` INT DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_pri_receipt` (`purchase_receipt_id`),
  CONSTRAINT `pri_receipt_fk` FOREIGN KEY (`purchase_receipt_id`) REFERENCES `purchase_receipts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_transfers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `from_location_id` INT NOT NULL,
  `to_location_id` INT NOT NULL,
  `status` ENUM('draft','in_transit','completed','cancelled') NOT NULL DEFAULT 'draft',
  `transfer_number` VARCHAR(32) DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `completed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_transfer_status` (`tenant_id`, `status`),
  CONSTRAINT `transfer_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_transfer_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `stock_transfer_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  PRIMARY KEY (`id`),
  KEY `idx_sti_transfer` (`stock_transfer_id`),
  CONSTRAINT `sti_transfer_fk` FOREIGN KEY (`stock_transfer_id`) REFERENCES `stock_transfers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `wastage_reasons` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `reason` VARCHAR(200) NOT NULL,
  `category` ENUM('spillage','spoilage','over_prep','over_pour','quality','staff_meal','complimentary','other') NOT NULL DEFAULT 'other',
  `requires_note` TINYINT(1) NOT NULL DEFAULT 0,
  `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_wastage_reason` (`tenant_id`, `reason`),
  CONSTRAINT `wastage_reason_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `unit_conversions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `from_unit` VARCHAR(20) NOT NULL,
  `to_unit` VARCHAR(20) NOT NULL,
  `multiplier` DECIMAL(18,8) NOT NULL,
  `item_id` INT DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_unit_conversion` (`tenant_id`, `from_unit`, `to_unit`, `item_id`),
  CONSTRAINT `uc_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Extend inventory ---------------------------------------------------------
ALTER TABLE `inventory_items`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `location_id` INT DEFAULT NULL,
  ADD COLUMN `supplier_id` INT DEFAULT NULL,
  ADD COLUMN `barcode` VARCHAR(96) DEFAULT NULL,
  ADD COLUMN `hsn_code` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `cost_price` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `last_purchase_price` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `reorder_quantity` DECIMAL(14,4) DEFAULT NULL,
  ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `track_batches` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `notes` VARCHAR(500) DEFAULT NULL,
  ADD KEY `idx_inventory_barcode` (`tenant_id`, `barcode`),
  ADD KEY `idx_inventory_supplier` (`supplier_id`);

ALTER TABLE `inventory_logs`
  ADD COLUMN `location_id` INT DEFAULT NULL,
  ADD COLUMN `reason_id` INT DEFAULT NULL,
  ADD COLUMN `reference_type` VARCHAR(40) DEFAULT NULL COMMENT 'purchase_receipt|sale|transfer|wastage|adjustment|opening',
  ADD COLUMN `reference_id` VARCHAR(64) DEFAULT NULL,
  ADD COLUMN `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `balance_after` DECIMAL(14,4) DEFAULT NULL,
  ADD KEY `idx_inv_logs_item` (`inventory_item_id`, `created_at`);

ALTER TABLE `menu_item_recipes`
  ADD COLUMN `wastage_percent` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `notes` VARCHAR(255) DEFAULT NULL;

-- ============================================================================
-- 015 — Inventory & procurement extensions.
--
-- Builds on 004 (inventory_procurement) and 013 (billing). Everything here is
-- additive: the core tables (`suppliers`, `purchase_orders`, `purchase_receipts`,
-- `stock_transfers`, `stock_batches`, `wastage_reasons`, `unit_conversions`,
-- `locations`, `location_stock`) already exist.
--
-- New tables:
--   * `supplier_invoices`      — PO converted into a supplier bill (payables)
--   * `wastage_entries`        — wastage records (reason, approval, unit cost)
--   * `stock_count_sessions`   — physical stock count header
--   * `stock_count_items`      — counted vs system quantity, variance
--   * `po_number_counters`     — row locked fallback PO number counter
--
-- New columns:
--   * `suppliers.deleted_at`            — soft delete marker
--   * `locations.updated_at`            — row maintenance
--   * `purchase_receipts.location_id`   — where the goods landed
--   * `purchase_receipt_items.po_unit_price` / `price_variance`
--   * `purchase_orders.cancellation_reason`
--
-- Column additions are guarded with an information_schema lookup so the file
-- can be re-applied safely by hand.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Supplier invoices: a purchase order converted into a supplier bill.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `supplier_invoices` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `supplier_id` INT DEFAULT NULL,
  `purchase_order_id` INT DEFAULT NULL,
  `invoice_number` VARCHAR(64) DEFAULT NULL,
  `invoice_date` DATE DEFAULT NULL,
  `due_date` DATE DEFAULT NULL,
  `sub_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tax_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `amount_paid` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('open','partially_paid','paid','cancelled') NOT NULL DEFAULT 'open',
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_supplier_invoice_tenant_number` (`tenant_id`, `invoice_number`),
  KEY `idx_si_supplier` (`tenant_id`, `supplier_id`),
  KEY `idx_si_po` (`purchase_order_id`),
  CONSTRAINT `si_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `sinv_supplier_fk` FOREIGN KEY (`supplier_id`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Wastage entries: stock written off for a reason (approval driven).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `wastage_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `reason_id` INT NOT NULL,
  `location_id` INT DEFAULT NULL,
  `quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `total_cost` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('pending_approval','approved','rejected') NOT NULL DEFAULT 'approved',
  `note` VARCHAR(500) DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_wastage_tenant_item` (`tenant_id`, `inventory_item_id`),
  KEY `idx_wastage_reason` (`tenant_id`, `reason_id`),
  CONSTRAINT `wastage_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `wastage_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `wastage_reason_fk` FOREIGN KEY (`reason_id`) REFERENCES `wastage_reasons` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Physical stock counts: counted vs system (theoretical) quantity.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `stock_count_sessions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `location_id` INT DEFAULT NULL,
  `count_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('draft','counted','pending_approval','approved','posted','cancelled') NOT NULL DEFAULT 'draft',
  `counted_by` VARCHAR(255) DEFAULT NULL,
  `counted_at` DATETIME DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `posted_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_count_tenant_number` (`tenant_id`, `count_number`),
  KEY `idx_stock_count_status` (`tenant_id`, `status`),
  CONSTRAINT `stock_count_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_count_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `stock_count_id` INT NOT NULL,
  `inventory_item_id` INT NOT NULL,
  `system_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `counted_quantity` DECIMAL(14,4) DEFAULT NULL,
  `variance_quantity` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `unit_cost` DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
  `variance_value` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('pending','approved','rejected','posted') NOT NULL DEFAULT 'pending',
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_count_item` (`stock_count_id`, `inventory_item_id`),
  KEY `idx_sci_tenant_item` (`tenant_id`, `inventory_item_id`),
  CONSTRAINT `sci_count_fk` FOREIGN KEY (`stock_count_id`) REFERENCES `stock_count_sessions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `sci_item_fk` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Fallback purchase order number counter (row locked).
-- Used only when the shared numbering service has no policy for the entity.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `po_number_counters` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `entity` VARCHAR(32) NOT NULL DEFAULT 'purchase_order',
  `outlet_id` INT NOT NULL DEFAULT 0,
  `year` INT NOT NULL,
  `current_value` INT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_po_counter` (`tenant_id`, `entity`, `outlet_id`, `year`),
  CONSTRAINT `po_counter_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- suppliers: soft delete marker.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `suppliers` ADD COLUMN `deleted_at` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suppliers' AND COLUMN_NAME = 'deleted_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `suppliers` ADD INDEX `idx_supplier_deleted` (`tenant_id`, `deleted_at`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'suppliers' AND INDEX_NAME = 'idx_supplier_deleted'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- locations: keep an updated_at stamp.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `locations` ADD COLUMN `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'locations' AND COLUMN_NAME = 'updated_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- purchase_receipts: the location the goods were received into.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `purchase_receipts` ADD COLUMN `location_id` INT DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_receipts' AND COLUMN_NAME = 'location_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- purchase_receipt_items: price variance against the purchase order.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `purchase_receipt_items`
       ADD COLUMN `po_unit_price` DECIMAL(14,4) DEFAULT NULL,
       ADD COLUMN `price_variance` DECIMAL(14,4) NOT NULL DEFAULT 0.0000',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_receipt_items' AND COLUMN_NAME = 'po_unit_price'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- purchase_orders: why it was cancelled.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `purchase_orders` ADD COLUMN `cancellation_reason` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'purchase_orders' AND COLUMN_NAME = 'cancellation_reason'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- menu_item_recipes: the unit of the recipe quantity.
-- A recipe may be written in a different unit than the inventory item is
-- stored in ("1 cup" of flour vs. "kg" of flour) — the costing converts it.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `menu_item_recipes` ADD COLUMN `unit` VARCHAR(20) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menu_item_recipes' AND COLUMN_NAME = 'unit'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

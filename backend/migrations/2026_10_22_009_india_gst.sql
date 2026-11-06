-- ============================================================================
-- 009 — India GST / fiscal: tax templates, HSN, bill series, fiscal years,
--       invoice numbering policy, GSTR-1 export staging.
--
-- This module is jurisdiction-specific and kept isolated so other regions can
-- be added without touching order/invoice core logic.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `tax_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tax_template_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `tax_template_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tax_template_lines` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tax_template_id` INT NOT NULL,
  `tax_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `applies_to` ENUM('subtotal','item','service_charge','packaging','discount','delivery_fee','tip') NOT NULL DEFAULT 'item',
  `is_inclusive` TINYINT(1) NOT NULL DEFAULT 0,
  `priority` INT NOT NULL DEFAULT 100,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tax_template_line` (`tax_template_id`, `tax_id`, `applies_to`),
  CONSTRAINT `ttl_template_fk` FOREIGN KEY (`tax_template_id`) REFERENCES `tax_templates` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ttl_tax_fk` FOREIGN KEY (`tax_id`) REFERENCES `taxes` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `hsn_codes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `hsn_code` VARCHAR(12) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `gst_rate` DECIMAL(6,3) NOT NULL DEFAULT 0.000,
  `sac_code` VARCHAR(12) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hsn_tenant` (`tenant_id`, `hsn_code`),
  CONSTRAINT `hsn_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `fiscal_years` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(64) NOT NULL,
  `start_date` DATE NOT NULL,
  `end_date` DATE NOT NULL,
  `is_closed` TINYINT(1) NOT NULL DEFAULT 0,
  `closed_at` DATETIME DEFAULT NULL,
  `closed_by` VARCHAR(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_fiscal_year_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `fiscal_year_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bill numbering series (GST Rule 46 style: series/financial-year/sequence)
CREATE TABLE IF NOT EXISTS `bill_series` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `series_code` VARCHAR(12) NOT NULL,
  `financial_year` VARCHAR(20) NOT NULL,
  `last_number` BIGINT NOT NULL DEFAULT 0,
  `prefix` VARCHAR(12) DEFAULT NULL,
  `next_number` BIGINT NOT NULL DEFAULT 1,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_bill_series` (`tenant_id`, `series_code`, `financial_year`),
  CONSTRAINT `bill_series_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Numbering policy for orders, invoices, tokens and KOTs -------------------
CREATE TABLE IF NOT EXISTS `number_policies` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `entity` ENUM('order','invoice','token','kot','purchase_order','grn') NOT NULL,
  `pattern` VARCHAR(191) NOT NULL COMMENT 'e.g. {prefix}/{outlet}/{seq}/{yyyy}/{mm}/{dd}',
  `padding` TINYINT NOT NULL DEFAULT 4,
  `reset` ENUM('never','daily','monthly','yearly') NOT NULL DEFAULT 'daily',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_number_policy` (`tenant_id`, `entity`, `outlet_id`),
  CONSTRAINT `number_policy_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `number_sequences` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `entity` VARCHAR(32) NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `period_key` VARCHAR(32) NOT NULL COMMENT 'YYYY-MM-DD / YYYY-MM / YYYY / never',
  `current_value` BIGINT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_number_sequence` (`tenant_id`, `entity`, `outlet_id`, `period_key`),
  CONSTRAINT `number_sequence_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- GST return export staging ------------------------------------------------
CREATE TABLE IF NOT EXISTS `gst_return_exports` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `financial_year` VARCHAR(20) NOT NULL,
  `month` TINYINT NOT NULL,
  `return_type` ENUM('gstr1','gstr3b','gstr1_summary') NOT NULL DEFAULT 'gstr1',
  `status` ENUM('pending','generated','exported') NOT NULL DEFAULT 'pending',
  `file_path` VARCHAR(500) DEFAULT NULL,
  `summary` JSON DEFAULT NULL,
  `generated_by` VARCHAR(255) DEFAULT NULL,
  `generated_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_gst_export_tenant` (`tenant_id`, `financial_year`, `month`),
  CONSTRAINT `gst_export_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Menu extensions used by the GST module and by the menu editor -------------
ALTER TABLE `menu_items`
  ADD COLUMN `hsn_code` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `sac_code` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `tax_template_id` INT DEFAULT NULL,
  ADD COLUMN `prep_time_minutes` INT DEFAULT NULL,
  ADD COLUMN `is_veg` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `is_available` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `available_from` TIME DEFAULT NULL,
  ADD COLUMN `available_to` TIME DEFAULT NULL,
  ADD COLUMN `available_days` VARCHAR(32) DEFAULT NULL,
  ADD COLUMN `allergens` VARCHAR(500) DEFAULT NULL,
  ADD COLUMN `calories` INT DEFAULT NULL,
  ADD COLUMN `sort_order` INT NOT NULL DEFAULT 100,
  ADD COLUMN `external_id` VARCHAR(96) DEFAULT NULL,
  ADD COLUMN `archived_at` DATETIME DEFAULT NULL;

ALTER TABLE `categories`
  ADD COLUMN `sort_order` INT NOT NULL DEFAULT 100,
  ADD COLUMN `parent_id` INT DEFAULT NULL,
  ADD COLUMN `image` VARCHAR(2000) DEFAULT NULL,
  ADD COLUMN `is_guest_visible` TINYINT(1) NOT NULL DEFAULT 1;

ALTER TABLE `taxes`
  ADD COLUMN `cgst_rate` DECIMAL(6,3) DEFAULT NULL,
  ADD COLUMN `sgst_rate` DECIMAL(6,3) DEFAULT NULL,
  ADD COLUMN `igst_rate` DECIMAL(6,3) DEFAULT NULL,
  ADD COLUMN `cess_rate` DECIMAL(6,3) NOT NULL DEFAULT 0.000,
  ADD COLUMN `is_gst` TINYINT(1) NOT NULL DEFAULT 1;

ALTER TABLE `store_details`
  ADD COLUMN `gstin` VARCHAR(20) DEFAULT NULL,
  ADD COLUMN `fssai_license` VARCHAR(30) DEFAULT NULL,
  ADD COLUMN `sac_code` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `state_code` VARCHAR(4) DEFAULT NULL,
  ADD COLUMN `invoice_prefix` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `token_prefix` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `bill_footer_note` VARCHAR(500) DEFAULT NULL,
  ADD COLUMN `bill_terms` VARCHAR(1000) DEFAULT NULL,
  ADD COLUMN `business_day_start_hour` TINYINT NOT NULL DEFAULT 0,
  ADD COLUMN `packing_charge` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `packing_charge_per_item` TINYINT(1) NOT NULL DEFAULT 0;

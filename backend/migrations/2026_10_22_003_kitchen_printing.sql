-- ============================================================================
-- 003 — Kitchen display, stations, KOT tickets, print jobs, print templates.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `kitchen_stations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `name` VARCHAR(120) NOT NULL,
  `code` VARCHAR(30) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `color` VARCHAR(16) DEFAULT NULL,
  `is_bar` TINYINT(1) NOT NULL DEFAULT 0,
  `made_on_send` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Items sent here are considered prepared immediately',
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 100,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_station_tenant_code` (`tenant_id`, `code`),
  KEY `idx_station_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `station_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Which station(s) prepare which dish.
CREATE TABLE IF NOT EXISTS `dish_station_routes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `menu_item_id` INT NOT NULL,
  `station_id` INT NOT NULL,
  `priority` INT NOT NULL DEFAULT 100,
  `prep_seconds` INT DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_dish_station` (`menu_item_id`, `station_id`),
  KEY `idx_dsr_tenant` (`tenant_id`, `station_id`),
  CONSTRAINT `dsr_item_fk` FOREIGN KEY (`menu_item_id`) REFERENCES `menu_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `dsr_station_fk` FOREIGN KEY (`station_id`) REFERENCES `kitchen_stations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `kot_batches` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `order_id` INT NOT NULL,
  `order_item_id` INT DEFAULT NULL,
  `station_id` INT NOT NULL,
  `kot_number` VARCHAR(32) DEFAULT NULL,
  `status` ENUM('pending','preparing','ready','served','cancelled','recalled') NOT NULL DEFAULT 'pending',
  `priority` ENUM('normal','rush') NOT NULL DEFAULT 'normal',
  `notes` VARCHAR(500) DEFAULT NULL,
  `sent_at` DATETIME DEFAULT NULL,
  `started_at` DATETIME DEFAULT NULL,
  `ready_at` DATETIME DEFAULT NULL,
  `served_at` DATETIME DEFAULT NULL,
  `cancelled_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kot_tenant_number` (`tenant_id`, `kot_number`),
  KEY `idx_kot_station_status` (`station_id`, `status`),
  KEY `idx_kot_order` (`order_id`),
  CONSTRAINT `kot_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `kot_station_fk` FOREIGN KEY (`station_id`) REFERENCES `kitchen_stations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `kot_sequences` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `station_id` INT NOT NULL,
  `business_date` DATE NOT NULL,
  `sequence_no` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kot_seq` (`tenant_id`, `station_id`, `business_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `print_jobs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `printer_id` INT DEFAULT NULL,
  `job_type` ENUM('receipt','kot','bill','invoice','refund','void','delivery','report','shift','other') NOT NULL DEFAULT 'receipt',
  `status` ENUM('queued','printing','completed','failed','cancelled') NOT NULL DEFAULT 'queued',
  `payload` MEDIUMTEXT DEFAULT NULL COMMENT 'ESC/POS bytes (base64) or HTML',
  `payload_encoding` ENUM('base64','text','html','json') NOT NULL DEFAULT 'base64',
  `paper_size` SMALLINT DEFAULT 80,
  `copies` TINYINT NOT NULL DEFAULT 1,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `attempts` TINYINT NOT NULL DEFAULT 0,
  `last_error` VARCHAR(1000) DEFAULT NULL,
  `printed_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_print_jobs_status` (`tenant_id`, `status`),
  KEY `idx_print_jobs_printer` (`printer_id`, `status`),
  CONSTRAINT `print_jobs_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `print_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `document_type` ENUM('receipt','kot','bill','invoice','refund','void','delivery','shift_z','label') NOT NULL DEFAULT 'receipt',
  `name` VARCHAR(150) NOT NULL,
  `template_data` MEDIUMTEXT DEFAULT NULL,
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_print_templates_tenant` (`tenant_id`, `document_type`),
  CONSTRAINT `pt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Extend printer_configs with the fields a real print pipeline needs -------
ALTER TABLE `printer_configs`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `station_id` INT DEFAULT NULL,
  ADD COLUMN `printer_type` ENUM('receipt','kot','label','report') NOT NULL DEFAULT 'receipt',
  ADD COLUMN `command_set` ENUM('escpos','star','tspl','zpl') NOT NULL DEFAULT 'escpos',
  ADD COLUMN `encoding` ENUM('cp437','cp850','utf8') NOT NULL DEFAULT 'cp437',
  ADD COLUMN `cut_type` ENUM('none','partial','full') NOT NULL DEFAULT 'full',
  ADD COLUMN `char_width` TINYINT NOT NULL DEFAULT 42,
  ADD COLUMN `profile` VARCHAR(64) DEFAULT NULL COMMENT 'ESC/POS device profile id',
  ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `last_status` VARCHAR(32) DEFAULT NULL,
  ADD COLUMN `last_checked_at` DATETIME DEFAULT NULL,
  ADD COLUMN `notes` VARCHAR(500) DEFAULT NULL;

-- Kitchen display settings -------------------------------------------------
CREATE TABLE IF NOT EXISTS `kitchen_display_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `station_id` INT DEFAULT NULL,
  `wait_warn_minutes` INT NOT NULL DEFAULT 10,
  `wait_critical_minutes` INT NOT NULL DEFAULT 20,
  `sound_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `sound_on_ready` TINYINT(1) NOT NULL DEFAULT 0,
  `voice_announcements` TINYINT(1) NOT NULL DEFAULT 0,
  `auto_bump` TINYINT(1) NOT NULL DEFAULT 0,
  `show_notes` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kds_settings` (`tenant_id`, `station_id`),
  CONSTRAINT `kds_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

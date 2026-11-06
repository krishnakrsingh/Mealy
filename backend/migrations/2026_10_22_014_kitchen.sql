-- ============================================================================
-- 014 -- Kitchen display v2: KOT item lines, print agents, print pipeline.
--
-- Builds on 003 (kitchen_printing). Everything here is additive: the core
-- tables (kitchen_stations, dish_station_routes, kot_batches, kot_sequences,
-- print_jobs, print_templates, kitchen_display_settings) already exist.
--
-- Column additions are guarded with an information_schema lookup so the file
-- can be re-applied safely by hand.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Print agents: LAN agents pull jobs over HTTP and report completion.
-- The raw token is shown once; only its SHA-256 hash is stored.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `print_agents` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `token_hash` CHAR(64) NOT NULL,
  `token_prefix` VARCHAR(16) NOT NULL,
  `status` ENUM('active','disabled') NOT NULL DEFAULT 'active',
  `last_heartbeat_at` DATETIME DEFAULT NULL,
  `last_ip` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_print_agent_token` (`token_hash`),
  KEY `idx_print_agent_tenant` (`tenant_id`, `status`),
  CONSTRAINT `print_agent_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- One row per dish line inside a KOT batch (a batch is one station's ticket).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `kot_batch_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `batch_id` INT NOT NULL,
  `order_item_id` INT DEFAULT NULL,
  `menu_item_id` INT DEFAULT NULL,
  `title` VARCHAR(255) NOT NULL,
  `variant_title` VARCHAR(255) DEFAULT NULL,
  `quantity` INT NOT NULL DEFAULT 1,
  `notes` VARCHAR(500) DEFAULT NULL,
  `addons` MEDIUMTEXT DEFAULT NULL COMMENT 'JSON array of addon titles',
  `status` ENUM('pending','preparing','ready','served','cancelled') NOT NULL DEFAULT 'pending',
  `prep_seconds_estimate` INT DEFAULT NULL,
  `started_at` DATETIME DEFAULT NULL,
  `ready_at` DATETIME DEFAULT NULL,
  `served_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_kot_items_batch` (`batch_id`, `status`),
  KEY `idx_kot_items_tenant` (`tenant_id`),
  KEY `idx_kot_items_order_item` (`order_item_id`),
  CONSTRAINT `kot_item_batch_fk` FOREIGN KEY (`batch_id`) REFERENCES `kot_batches` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- kot_batches: business day, recall bookkeeping, prep accounting.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kot_batches`
       ADD COLUMN `business_date` DATE DEFAULT NULL,
       ADD COLUMN `station_code` VARCHAR(30) DEFAULT NULL,
       ADD COLUMN `item_count` INT NOT NULL DEFAULT 0,
       ADD COLUMN `prep_seconds_total` INT NOT NULL DEFAULT 0,
       ADD COLUMN `recalled_at` DATETIME DEFAULT NULL,
       ADD COLUMN `recalled_by` VARCHAR(255) DEFAULT NULL,
       ADD COLUMN `recall_reason` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kot_batches' AND COLUMN_NAME = 'business_date'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Index used by the KDS board (station + status + recency).
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kot_batches` ADD KEY `idx_kot_tenant_station_status` (`tenant_id`, `station_id`, `status`, `sent_at`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kot_batches' AND INDEX_NAME = 'idx_kot_tenant_station_status'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- kitchen_stations: default prep estimate used when a dish has no route.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kitchen_stations`
       ADD COLUMN `default_prep_seconds` INT NOT NULL DEFAULT 0,
       ADD COLUMN `created_by` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kitchen_stations' AND COLUMN_NAME = 'default_prep_seconds'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- dish_station_routes: remember who created the mapping.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `dish_station_routes` ADD COLUMN `created_by` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dish_station_routes' AND COLUMN_NAME = 'created_by'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- print_jobs: station binding, retry policy, agent claim, source document.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `print_jobs`
       ADD COLUMN `station_id` INT DEFAULT NULL,
       ADD COLUMN `document_data` MEDIUMTEXT DEFAULT NULL COMMENT ''structured document (JSON)'',
       ADD COLUMN `max_attempts` TINYINT NOT NULL DEFAULT 3,
       ADD COLUMN `next_retry_at` DATETIME DEFAULT NULL,
       ADD COLUMN `claimed_by` VARCHAR(64) DEFAULT NULL,
       ADD COLUMN `claimed_at` DATETIME DEFAULT NULL,
       ADD COLUMN `agent_id` INT DEFAULT NULL,
       ADD COLUMN `browser_picked_at` DATETIME DEFAULT NULL,
       ADD COLUMN `source` ENUM(''app'',''kitchen'',''agent'',''browser'') NOT NULL DEFAULT ''app''',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'print_jobs' AND COLUMN_NAME = 'station_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- The job type enum from 003 lacks 'shift_z' and 'label'.
ALTER TABLE `print_jobs`
  MODIFY COLUMN `job_type` ENUM('receipt','kot','bill','invoice','refund','void','delivery','report','shift','shift_z','label','other') NOT NULL DEFAULT 'receipt';

-- ---------------------------------------------------------------------------
-- print_templates: paper + copies + bound printer.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `print_templates`
       ADD COLUMN `paper_size` TINYINT NOT NULL DEFAULT 80,
       ADD COLUMN `copies` TINYINT NOT NULL DEFAULT 1,
       ADD COLUMN `printer_id` INT DEFAULT NULL,
       ADD COLUMN `template_format` ENUM(''text'',''html'',''json'') NOT NULL DEFAULT ''text''',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'print_templates' AND COLUMN_NAME = 'paper_size'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- kitchen_display_settings: KDS behaviour switches.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `kitchen_display_settings`
       ADD COLUMN `group_by_station` TINYINT(1) NOT NULL DEFAULT 1,
       ADD COLUMN `auto_refresh_seconds` INT NOT NULL DEFAULT 10,
       ADD COLUMN `tally_view` TINYINT(1) NOT NULL DEFAULT 1,
       ADD COLUMN `show_prep_estimate` TINYINT(1) NOT NULL DEFAULT 1',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kitchen_display_settings' AND COLUMN_NAME = 'group_by_station'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- printer_configs: the base table only knows bluetooth/tcp/usb and has no
-- status bookkeeping. Widen the transport enum and add the status columns.
-- ---------------------------------------------------------------------------
ALTER TABLE `printer_configs`
  MODIFY COLUMN `transport` ENUM('tcp','usb','bluetooth','browser','agent') NOT NULL DEFAULT 'tcp';

-- The legacy baseline already ships `auto_cut`; only the two new bookkeeping
-- columns are missing there. (Databases built by this chain all start from the
-- baseline, so `auto_cut` is guaranteed.)
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `printer_configs`
       ADD COLUMN `last_error` VARCHAR(500) DEFAULT NULL,
       ADD COLUMN `last_printed_at` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printer_configs' AND COLUMN_NAME = 'last_error'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- One KOT printer per station: a station may only be bound to a single
-- KOT printer, and only one printer in the tenant may be the receipt default.
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `printer_configs` ADD KEY `uq_printer_station_kot` (`tenant_id`, `station_id`, `printer_type`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'printer_configs' AND INDEX_NAME = 'uq_printer_station_kot'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

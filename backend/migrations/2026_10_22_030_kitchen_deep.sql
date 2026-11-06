-- ============================================================================
-- 030 — Kitchen workflow deep dive: prep stages, kitchen messaging,
--       made-on-send / holds_items stations, print modes, label templates.
--       All features are opt-in: tenants without rows behave exactly as before.
-- ============================================================================

-- Reusable stage templates ("Bar: pour -> garnish -> serve") ----------------
CREATE TABLE IF NOT EXISTS `prep_stage_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `code` VARCHAR(30) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pst_tenant_code` (`tenant_id`, `code`),
  CONSTRAINT `pst_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Individual stages. `template_id` groups stages into a reusable template;
-- standalone stages (template_id NULL) are configured per station or tenant.
CREATE TABLE IF NOT EXISTS `prep_stages` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `template_id` INT DEFAULT NULL,
  `name` VARCHAR(120) NOT NULL,
  `code` VARCHAR(30) NOT NULL,
  `color` VARCHAR(16) DEFAULT NULL,
  `warn_minutes` INT NOT NULL DEFAULT 0,
  `sort_order` INT NOT NULL DEFAULT 100,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ps_tenant_code` (`tenant_id`, `code`),
  KEY `idx_ps_template` (`tenant_id`, `template_id`),
  CONSTRAINT `ps_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ps_template_fk` FOREIGN KEY (`template_id`) REFERENCES `prep_stage_templates` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Which stage sequence applies: station specific rows win over the
-- tenant-wide route (station_id IS NULL); menu_item_id NULL means every dish
-- prepared at that station.
CREATE TABLE IF NOT EXISTS `dish_stage_routes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `station_id` INT DEFAULT NULL,
  `menu_item_id` INT DEFAULT NULL,
  `template_id` INT DEFAULT NULL,
  `prep_stage_id` INT NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 100,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_dsr_stage_tenant` (`tenant_id`, `station_id`),
  KEY `idx_dsr_stage_item` (`tenant_id`, `menu_item_id`),
  CONSTRAINT `dsr_stage_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `dsr_stage_stage_fk` FOREIGN KEY (`prep_stage_id`) REFERENCES `prep_stages` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per KOT item stage state. Created only when the station has a stage route,
-- so tenants without stages never get rows and the simple flow is unchanged.
CREATE TABLE IF NOT EXISTS `kot_item_stages` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `batch_id` INT NOT NULL,
  `batch_item_id` INT NOT NULL,
  `order_item_id` INT DEFAULT NULL,
  `prep_stage_id` INT NOT NULL,
  `status` ENUM('pending','active','done','skipped') NOT NULL DEFAULT 'pending',
  `started_at` DATETIME DEFAULT NULL,
  `completed_at` DATETIME DEFAULT NULL,
  `skipped_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_kis_batch` (`tenant_id`, `batch_id`),
  KEY `idx_kis_item` (`batch_item_id`, `status`),
  CONSTRAINT `kis_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kitchen -> waiter messaging ------------------------------------------------
CREATE TABLE IF NOT EXISTS `kitchen_messages` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `order_id` INT DEFAULT NULL,
  `batch_id` INT DEFAULT NULL,
  `from_username` VARCHAR(255) DEFAULT NULL,
  `to_username` VARCHAR(255) DEFAULT NULL COMMENT 'NULL + is_broadcast = floor broadcast',
  `is_broadcast` TINYINT(1) NOT NULL DEFAULT 0,
  `severity` ENUM('info','warning','critical') NOT NULL DEFAULT 'info',
  `message` VARCHAR(500) NOT NULL,
  `status` ENUM('open','resolved') NOT NULL DEFAULT 'open',
  `resolved_by` VARCHAR(255) DEFAULT NULL,
  `resolved_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_km_tenant_status` (`tenant_id`, `status`),
  KEY `idx_km_order` (`tenant_id`, `order_id`),
  KEY `idx_km_to` (`tenant_id`, `to_username`, `status`),
  CONSTRAINT `km_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Made-on-send inverse flag: pass/expo stations that hold items until the
-- waiter collects them.
ALTER TABLE `kitchen_stations`
  ADD COLUMN `holds_items` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Pass/expo station: ready tickets wait for waiter collection';

-- Print mode per print profile: strip (receipt + KOT1..N on one strip with
-- partial cuts) / split (bill full cut, each KOT its own partial-cut doc).
ALTER TABLE `printer_configs`
  ADD COLUMN `print_mode` ENUM('strip','split','single') NOT NULL DEFAULT 'split';

ALTER TABLE `print_templates`
  ADD COLUMN `print_mode` ENUM('strip','split','single') DEFAULT NULL COMMENT 'Overrides the printer print_mode for this document type';

-- Label / shelf-tag / price-label templates. The layout is a JSON list of
-- positioned elements (mm) the frontend canvas designer edits and the backend
-- renders to ESC/POS raster.
CREATE TABLE IF NOT EXISTS `label_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `paper_width_mm` SMALLINT NOT NULL DEFAULT 50,
  `paper_height_mm` SMALLINT NOT NULL DEFAULT 30,
  `dpi` SMALLINT NOT NULL DEFAULT 203,
  `layout` JSON DEFAULT NULL COMMENT 'Array of {type,x,y,w,h,align,bold,barcode_type,...}',
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `printer_id` INT DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_lt_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `lt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

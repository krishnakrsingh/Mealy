-- ============================================================================
-- 034 - Platform licences (16.11 white-label offline edition) and the per-user
--       dashboard layouts (16.15 custom workspace).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Signed offline licences (one active licence per tenant)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `tenant_licences` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `licence_key` TEXT NOT NULL,
  `signature` VARCHAR(512) NOT NULL,
  `payload` JSON DEFAULT NULL,
  `plan` VARCHAR(64) DEFAULT NULL,
  `features` JSON DEFAULT NULL,
  `allowed_outlets` INT NOT NULL DEFAULT 0,
  `issued_at` DATETIME DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `status` ENUM('active','expired','revoked','invalid') NOT NULL DEFAULT 'active',
  `verified_at` DATETIME DEFAULT NULL,
  `issued_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_licence` (`tenant_id`),
  KEY `idx_tenant_licences_status` (`status`, `expires_at`),
  CONSTRAINT `tlic_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Per-user dashboard layouts (one saved layout per tenant + user)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `user_dashboard_layouts` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) NOT NULL,
  `layout` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_dashboard_layout_user` (`tenant_id`, `username`),
  CONSTRAINT `udl_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Extend `tenants` with the licence state, so the offline edition can read it
-- without joining the licence table. Every ALTER is guarded, so the migration
-- is a no-op on a database that already has the column.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `licence_status` VARCHAR(32) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'licence_status'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `licence_expires_at` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'licence_expires_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `licence_features` JSON DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'licence_features'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ============================================================================
-- Auth hardening: refresh rotation tombstones, single-use 2FA challenges,
-- tenant-scoped password resets, and recovery-code expiry.
--
-- Every DDL statement is guarded / IF NOT EXISTS so the migration is a no-op
-- on a database that already has the object, matching the repo style.
--
-- NOTE on reset_password_tokens: the primary key stays (username) here. Making
-- it (tenant_id, username) needs a backfill walk (orphan rows, duplicate
-- usernames across tenants) and a PK rebuild that is not safe as an
-- unattended auto-migration. This migration only adds a nullable tenant_id
-- column + key; the application scopes resets through the users JOIN and
-- records the resolved tenant for auditing / a future composite-PK step.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `refresh_token_tombstones` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(255) NOT NULL,
  `tenant_id` INT DEFAULT NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `superseded_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tombstone_hash` (`token_hash`),
  KEY `idx_tombstone_principal` (`username`, `tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `two_factor_challenges` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `jti` VARCHAR(36) NOT NULL,
  `revoked_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_challenge_jti` (`jti`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `reset_password_tokens` ADD COLUMN `tenant_id` INT DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reset_password_tokens' AND COLUMN_NAME = 'tenant_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `reset_password_tokens` ADD KEY `idx_reset_tenant` (`tenant_id`, `username`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reset_password_tokens' AND INDEX_NAME = 'idx_reset_tenant'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `two_factor_recovery_codes` ADD COLUMN `expires_at` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'two_factor_recovery_codes' AND COLUMN_NAME = 'expires_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `two_factor_recovery_codes` ADD KEY `idx_recovery_expiry` (`expires_at`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'two_factor_recovery_codes' AND INDEX_NAME = 'idx_recovery_expiry'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

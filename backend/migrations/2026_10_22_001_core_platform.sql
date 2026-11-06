-- ============================================================================
-- 001 — Core platform: audit trail, job runs, idempotency, outlets/branches,
--       RBAC (roles + permissions), feature flags, staff invitations.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `role` VARCHAR(50) DEFAULT NULL,
  `action` VARCHAR(50) NOT NULL,
  `entity` VARCHAR(64) NOT NULL,
  `entity_id` VARCHAR(128) DEFAULT NULL,
  `summary` VARCHAR(500) DEFAULT NULL,
  `before_data` JSON DEFAULT NULL,
  `after_data` JSON DEFAULT NULL,
  `meta` JSON DEFAULT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `user_agent` VARCHAR(500) DEFAULT NULL,
  `request_id` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit_tenant_created` (`tenant_id`, `created_at`),
  KEY `idx_audit_entity` (`entity`, `entity_id`),
  KEY `idx_audit_username` (`username`),
  KEY `idx_audit_action` (`action`),
  KEY `idx_audit_request_id` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `job_runs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `job_name` VARCHAR(128) NOT NULL,
  `run_id` VARCHAR(64) NOT NULL,
  `status` ENUM('success','failed','skipped','watchdog') NOT NULL,
  `duration_ms` INT DEFAULT NULL,
  `detail` TEXT DEFAULT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_job_runs_name` (`job_name`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `idempotency_keys` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `scope` VARCHAR(64) NOT NULL,
  `idempotency_key` VARCHAR(191) NOT NULL,
  `response_hash` VARCHAR(64) DEFAULT NULL,
  `response_body` JSON DEFAULT NULL,
  `status_code` SMALLINT DEFAULT NULL,
  `locked_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_idempotency` (`tenant_id`, `scope`, `idempotency_key`),
  KEY `idx_idempotency_expiry` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Branches / outlets ------------------------------------------------------
CREATE TABLE IF NOT EXISTS `outlets` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `code` VARCHAR(20) DEFAULT NULL,
  `address` VARCHAR(500) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `city` VARCHAR(100) DEFAULT NULL,
  `state` VARCHAR(100) DEFAULT NULL,
  `country` VARCHAR(100) DEFAULT NULL,
  `pincode` VARCHAR(15) DEFAULT NULL,
  `gstin` VARCHAR(20) DEFAULT NULL,
  `fssai_license` VARCHAR(30) DEFAULT NULL,
  `sac_code` VARCHAR(12) DEFAULT NULL,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  `business_day_start_hour` TINYINT NOT NULL DEFAULT 0,
  `invoice_prefix` VARCHAR(12) DEFAULT NULL,
  `token_prefix` VARCHAR(12) DEFAULT NULL,
  `opening_time` TIME DEFAULT NULL,
  `closing_time` TIME DEFAULT NULL,
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `opened_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_outlet_tenant_code` (`tenant_id`, `code`),
  KEY `idx_outlet_tenant` (`tenant_id`),
  CONSTRAINT `outlets_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- RBAC --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `permissions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(128) NOT NULL,
  `module` VARCHAR(64) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_permission_code` (`code`),
  KEY `idx_permission_module` (`module`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `roles` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT DEFAULT NULL,
  `name` VARCHAR(64) NOT NULL,
  `slug` VARCHAR(64) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `level` INT NOT NULL DEFAULT 10,
  `is_system` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_role_tenant_slug` (`tenant_id`, `slug`),
  KEY `idx_role_tenant` (`tenant_id`),
  CONSTRAINT `roles_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `role_permissions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `role_id` INT NOT NULL,
  `permission_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_role_permission` (`role_id`, `permission_id`),
  CONSTRAINT `rp_role_fk` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `rp_permission_fk` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_roles` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(255) NOT NULL,
  `role_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_role` (`tenant_id`, `username`, `role_id`),
  CONSTRAINT `ur_user_fk` FOREIGN KEY (`tenant_id`, `username`) REFERENCES `users` (`tenant_id`, `username`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ur_role_fk` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-user scope grants: the granular replacement for the flat `users.scope` CSV.
CREATE TABLE IF NOT EXISTS `user_permissions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(255) NOT NULL,
  `permission_id` INT NOT NULL,
  `scope` VARCHAR(64) DEFAULT NULL,
  `tenant_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_permission_scope` (`tenant_id`, `username`, `permission_id`, `scope`),
  CONSTRAINT `up_user_fk` FOREIGN KEY (`tenant_id`, `username`) REFERENCES `users` (`tenant_id`, `username`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `up_permission_fk` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Feature flags -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS `feature_flags` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(96) NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `module` VARCHAR(64) DEFAULT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `default_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `is_plan_feature` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_feature_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tenant_feature_flags` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `feature_code` VARCHAR(96) NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_by` VARCHAR(255) DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_feature` (`tenant_id`, `feature_code`),
  CONSTRAINT `tff_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tenant_feature_audit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `feature_code` VARCHAR(96) NOT NULL,
  `enabled` TINYINT(1) NOT NULL,
  `changed_by` VARCHAR(255) DEFAULT NULL,
  `source` VARCHAR(32) NOT NULL DEFAULT 'manual',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tfa_tenant` (`tenant_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Staff invitations -------------------------------------------------------
CREATE TABLE IF NOT EXISTS `staff_invites` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `token` VARCHAR(96) NOT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `name` VARCHAR(150) DEFAULT NULL,
  `role` VARCHAR(32) NOT NULL DEFAULT 'user',
  `scopes` TEXT DEFAULT NULL,
  `status` ENUM('pending','accepted','revoked','expired') NOT NULL DEFAULT 'pending',
  `expires_at` DATETIME DEFAULT NULL,
  `accepted_at` DATETIME DEFAULT NULL,
  `invited_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_invite_token` (`token`),
  KEY `idx_invite_tenant` (`tenant_id`, `status`),
  CONSTRAINT `staff_invites_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-tenant key/value settings -----------------------------------------
CREATE TABLE IF NOT EXISTS `tenant_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `setting_key` VARCHAR(128) NOT NULL,
  `setting_value` TEXT DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_setting` (`tenant_id`, `setting_key`),
  CONSTRAINT `ts_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Extend the tenant record ------------------------------------------------
ALTER TABLE `tenants`
  ADD COLUMN `country` VARCHAR(100) DEFAULT NULL,
  ADD COLUMN `state` VARCHAR(100) DEFAULT NULL,
  ADD COLUMN `city` VARCHAR(100) DEFAULT NULL,
  ADD COLUMN `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN `primary_currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  ADD COLUMN `gstin` VARCHAR(20) DEFAULT NULL,
  ADD COLUMN `fssai_license` VARCHAR(30) DEFAULT NULL,
  ADD COLUMN `sac_code` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `is_gst_registered` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `gst_inclusive` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `business_day_start_hour` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `invoice_prefix` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `trial_ends_at` DATETIME DEFAULT NULL,
  ADD COLUMN `locked_reason` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `data_export_requested_at` DATETIME DEFAULT NULL;

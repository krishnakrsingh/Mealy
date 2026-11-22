-- ============================================================================
-- 027 - Platform operations: account identity, onboarding wizard, storage
--       quota, trial enforcement, support desk, announcements, agency,
--       security anomalies, client telemetry, 2FA, idle timeout and
--       support-access grants.
-- ============================================================================

-- Numbering note: there is intentionally no 026 in this series. No
-- `2026_10_22_026_*.sql` exists in the tree or in git history, so the 025 ->
-- 027 jump is expected, not a missing file. Migrations are never renumbered:
-- the numeric prefix is a stable identifier recorded in `schema_migrations`,
-- so gaps are harmless and must not be "fixed" by inserting a file out of
-- order.
--
-- Migration-system note: the authoritative schema migrations are these *.sql
-- files, applied in filename order by `npm run migrate` (src/db/migrate.js),
-- which records each applied file in `schema_migrations`. Canonical RBAC
-- seeding/reconciliation is runtime DATA maintenance, not schema DDL:
-- `src/db/migrations/sync_canonical_rbac.js` is an explicit, separately
-- invoked post-deploy step (it delegates to roleService.seedDefaultRoles())
-- and is intentionally NOT part of the numbered SQL migration runner. For a
-- fresh install, run the SQL migrations first, then the RBAC sync step.

-- ---------------------------------------------------------------------------
-- Account level identity (one login, many companies)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `accounts` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(150) NOT NULL,
  `email` VARCHAR(255) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `status` ENUM('active','suspended','pending') NOT NULL DEFAULT 'active',
  `email_verified_at` DATETIME DEFAULT NULL,
  `last_login_at` DATETIME DEFAULT NULL,
  `token_version` INT NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_accounts_email` (`email`),
  KEY `idx_accounts_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_tenants` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `account_id` BIGINT NOT NULL,
  `tenant_id` INT NOT NULL,
  `role` ENUM('owner','admin','member') NOT NULL DEFAULT 'member',
  `is_owner` TINYINT(1) NOT NULL DEFAULT 0,
  `custom_role_id` INT DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_tenant` (`account_id`, `tenant_id`),
  KEY `idx_account_tenants_tenant` (`tenant_id`),
  KEY `idx_account_tenants_account` (`account_id`),
  CONSTRAINT `at_account_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `at_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_sessions` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `account_id` BIGINT NOT NULL,
  `refresh_token` VARCHAR(500) NOT NULL,
  `device_ip` VARCHAR(64) DEFAULT NULL,
  `device_name` VARCHAR(255) DEFAULT NULL,
  `device_location` VARCHAR(255) DEFAULT NULL,
  `active_tenant_id` INT DEFAULT NULL,
  `expiry` DATETIME DEFAULT NULL,
  `revoked_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_session_token` (`refresh_token`),
  KEY `idx_account_sessions_account` (`account_id`),
  CONSTRAINT `as_account_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_password_resets` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `account_id` BIGINT NOT NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `used_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_reset_token` (`token_hash`),
  KEY `idx_account_reset_account` (`account_id`),
  CONSTRAINT `apr_account_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_email_verifications` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `account_id` BIGINT NOT NULL,
  `token_hash` VARCHAR(128) NOT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `verified_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_verify_token` (`token_hash`),
  KEY `idx_account_verify_account` (`account_id`),
  CONSTRAINT `aev_account_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Onboarding setup wizard
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `tenant_setup_wizard` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `current_step` VARCHAR(64) NOT NULL DEFAULT 'business_profile',
  `status` ENUM('not_started','in_progress','completed','abandoned') NOT NULL DEFAULT 'not_started',
  `completed_steps` JSON DEFAULT NULL,
  `data` JSON DEFAULT NULL,
  `completed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_setup_wizard_tenant` (`tenant_id`),
  CONSTRAINT `tsw_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Storage quota + usage accounting
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `storage_quotas` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `plan_id` INT NOT NULL,
  `quota_bytes` BIGINT NOT NULL DEFAULT 0,
  `max_file_bytes` BIGINT NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_by` VARCHAR(255) DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_storage_quota_plan` (`plan_id`),
  KEY `idx_storage_quotas_active` (`is_active`),
  CONSTRAINT `sq_plan_fk` FOREIGN KEY (`plan_id`) REFERENCES `plans` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tenant_storage_quotas` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `quota_bytes` BIGINT NOT NULL DEFAULT 0,
  `max_file_bytes` BIGINT NOT NULL DEFAULT 0,
  `updated_by` VARCHAR(255) DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_storage_quota` (`tenant_id`),
  CONSTRAINT `tsq_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tenant_storage_usage` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `db_bytes` BIGINT NOT NULL DEFAULT 0,
  `file_bytes` BIGINT NOT NULL DEFAULT 0,
  `total_bytes` BIGINT NOT NULL DEFAULT 0,
  `table_breakdown` JSON DEFAULT NULL,
  `measured_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_storage_usage_tenant` (`tenant_id`, `measured_at`),
  CONSTRAINT `tsu_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Trial enforcement / tenant lock
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `tenant_locks` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `status` ENUM('locked','scheduled_for_deletion','released','deleted') NOT NULL DEFAULT 'locked',
  `reason` VARCHAR(255) NOT NULL,
  `locked_at` DATETIME DEFAULT NULL,
  `unlock_at` DATETIME DEFAULT NULL,
  `delete_scheduled_at` DATETIME DEFAULT NULL,
  `deleted_at` DATETIME DEFAULT NULL,
  `notified_at` DATETIME DEFAULT NULL,
  `notified_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tenant_locks_tenant` (`tenant_id`, `status`),
  KEY `idx_tenant_locks_status` (`status`, `delete_scheduled_at`),
  CONSTRAINT `tl_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Support desk
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `support_conversations` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT DEFAULT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `category` VARCHAR(64) DEFAULT NULL,
  `priority` ENUM('low','normal','high','urgent') NOT NULL DEFAULT 'normal',
  `status` ENUM('open','pending','resolved','closed') NOT NULL DEFAULT 'open',
  `assigned_to` VARCHAR(255) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `last_message_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_support_conversations_tenant` (`tenant_id`, `status`),
  CONSTRAINT `sc_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `support_messages` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `conversation_id` BIGINT NOT NULL,
  `tenant_id` INT DEFAULT NULL,
  `sender_type` ENUM('tenant','support') NOT NULL DEFAULT 'tenant',
  `sender_id` VARCHAR(255) DEFAULT NULL,
  `body` TEXT NOT NULL,
  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
  `read_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_support_messages_conversation` (`conversation_id`, `created_at`),
  KEY `idx_support_messages_tenant` (`tenant_id`),
  CONSTRAINT `sm_conversation_fk` FOREIGN KEY (`conversation_id`) REFERENCES `support_conversations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `sm_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `support_attachments` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `message_id` BIGINT DEFAULT NULL,
  `conversation_id` BIGINT NOT NULL,
  `tenant_id` INT NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_path` VARCHAR(500) NOT NULL,
  `mime_type` VARCHAR(128) DEFAULT NULL,
  `size_bytes` BIGINT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_support_attachments_conversation` (`conversation_id`),
  KEY `idx_support_attachments_tenant` (`tenant_id`),
  CONSTRAINT `sa_conversation_fk` FOREIGN KEY (`conversation_id`) REFERENCES `support_conversations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `sa_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Platform announcements
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `announcements` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `title` VARCHAR(255) NOT NULL,
  `body` TEXT NOT NULL,
  `display_type` ENUM('banner','modal') NOT NULL DEFAULT 'banner',
  `target_type` ENUM('all','plan','tenants') NOT NULL DEFAULT 'all',
  `target_plan_id` INT DEFAULT NULL,
  `publish_at` DATETIME DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `is_published` TINYINT(1) NOT NULL DEFAULT 0,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_announcements_publish` (`is_published`, `publish_at`, `expires_at`),
  KEY `idx_announcements_plan` (`target_plan_id`),
  CONSTRAINT `ann_plan_fk` FOREIGN KEY (`target_plan_id`) REFERENCES `plans` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `announcement_targets` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `announcement_id` BIGINT NOT NULL,
  `tenant_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_announcement_target` (`announcement_id`, `tenant_id`),
  KEY `idx_announcement_targets_tenant` (`tenant_id`),
  CONSTRAINT `at_announcement_fk` FOREIGN KEY (`announcement_id`) REFERENCES `announcements` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `at_target_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `announcement_dismissals` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `announcement_id` BIGINT NOT NULL,
  `tenant_id` INT NOT NULL,
  `dismissed_by` VARCHAR(255) DEFAULT NULL,
  `dismissed_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_announcement_dismissal` (`announcement_id`, `tenant_id`),
  KEY `idx_announcement_dismissals_tenant` (`tenant_id`),
  CONSTRAINT `ad_announcement_fk` FOREIGN KEY (`announcement_id`) REFERENCES `announcements` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ad_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Agency / sales agents
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `agents` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(150) NOT NULL,
  `email` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `status` ENUM('active','inactive') NOT NULL DEFAULT 'active',
  `commission_percent` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agents_email` (`email`),
  KEY `idx_agents_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `agent_tenants` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `agent_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `assigned_by` VARCHAR(255) DEFAULT NULL,
  `assigned_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `unassigned_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_tenant` (`agent_id`, `tenant_id`),
  KEY `idx_agent_tenants_tenant` (`tenant_id`),
  KEY `idx_agent_tenants_agent` (`agent_id`),
  CONSTRAINT `agt_agent_fk` FOREIGN KEY (`agent_id`) REFERENCES `agents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `agt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Security anomaly detection
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `security_login_events` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `user_agent` VARCHAR(500) DEFAULT NULL,
  `device_fingerprint` VARCHAR(128) DEFAULT NULL,
  `outcome` ENUM('success','failure','locked') NOT NULL DEFAULT 'success',
  `geo_country` VARCHAR(100) DEFAULT NULL,
  `geo_city` VARCHAR(100) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_login_events_username` (`username`, `created_at`),
  KEY `idx_login_events_ip` (`ip_address`, `created_at`),
  KEY `idx_login_events_tenant` (`tenant_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `security_alerts` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT DEFAULT NULL,
  `rule_code` VARCHAR(64) NOT NULL,
  `severity` ENUM('low','medium','high','critical') NOT NULL DEFAULT 'medium',
  `username` VARCHAR(255) DEFAULT NULL,
  `entity` VARCHAR(64) DEFAULT NULL,
  `entity_id` VARCHAR(128) DEFAULT NULL,
  `summary` VARCHAR(500) NOT NULL,
  `evidence` JSON DEFAULT NULL,
  `status` ENUM('open','acknowledged','resolved','dismissed') NOT NULL DEFAULT 'open',
  `resolved_by` VARCHAR(255) DEFAULT NULL,
  `resolved_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_security_alerts_status` (`status`, `created_at`),
  KEY `idx_security_alerts_tenant` (`tenant_id`, `created_at`),
  KEY `idx_security_alerts_rule` (`rule_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Client error telemetry + bug reports
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `client_errors` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `message` VARCHAR(1000) NOT NULL,
  `stack` TEXT DEFAULT NULL,
  `route` VARCHAR(255) DEFAULT NULL,
  `component` VARCHAR(255) DEFAULT NULL,
  `level` ENUM('error','warning') NOT NULL DEFAULT 'error',
  `user_agent` VARCHAR(500) DEFAULT NULL,
  `fingerprint` VARCHAR(64) DEFAULT NULL,
  `occurrence_count` INT NOT NULL DEFAULT 1,
  `first_seen_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_seen_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `request_id` VARCHAR(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_client_errors_fingerprint` (`fingerprint`),
  KEY `idx_client_errors_tenant` (`tenant_id`, `created_at`),
  KEY `idx_client_errors_request_id` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bug_reports` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `title` VARCHAR(255) NOT NULL,
  `description` TEXT NOT NULL,
  `ai_description` TEXT DEFAULT NULL,
  `screenshot_path` VARCHAR(500) DEFAULT NULL,
  `route` VARCHAR(255) DEFAULT NULL,
  `status` ENUM('new','triaged','in_progress','resolved','closed') NOT NULL DEFAULT 'new',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bug_reports_tenant` (`tenant_id`, `created_at`),
  KEY `idx_bug_reports_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Two factor authentication (TOTP + recovery codes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `two_factor_auth` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `principal_type` ENUM('user','account') NOT NULL DEFAULT 'user',
  `principal_id` VARCHAR(255) NOT NULL,
  `tenant_id` INT DEFAULT NULL,
  `secret` VARCHAR(255) NOT NULL,
  `status` ENUM('pending','enabled','disabled') NOT NULL DEFAULT 'pending',
  `confirmed_at` DATETIME DEFAULT NULL,
  `enabled_at` DATETIME DEFAULT NULL,
  `last_used_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_two_factor_principal` (`principal_type`, `principal_id`),
  KEY `idx_two_factor_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `two_factor_recovery_codes` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `principal_type` ENUM('user','account') NOT NULL DEFAULT 'user',
  `principal_id` VARCHAR(255) NOT NULL,
  `code_hash` VARCHAR(128) NOT NULL,
  `used_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_recovery_code` (`code_hash`),
  KEY `idx_recovery_codes_principal` (`principal_type`, `principal_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `two_factor_tenant_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `is_required` TINYINT(1) NOT NULL DEFAULT 0,
  `require_for_admins` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_by` VARCHAR(255) DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_two_factor_tenant` (`tenant_id`),
  CONSTRAINT `tfts_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Idle auto lock / session timeout
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `idle_session_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `timeout_minutes` INT NOT NULL DEFAULT 30,
  `lock_mode` ENUM('lock','logout') NOT NULL DEFAULT 'lock',
  `updated_by` VARCHAR(255) DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_idle_settings_tenant` (`tenant_id`, `username`),
  CONSTRAINT `iss_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Support access grants (temporary, auditable administrator access)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `support_access_grants` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `support_username` VARCHAR(255) NOT NULL,
  `granted_by` VARCHAR(255) DEFAULT NULL,
  `scope` VARCHAR(64) NOT NULL DEFAULT 'admin',
  `reason` VARCHAR(500) DEFAULT NULL,
  `status` ENUM('active','expired','revoked') NOT NULL DEFAULT 'active',
  `expires_at` DATETIME NOT NULL,
  `revoked_at` DATETIME DEFAULT NULL,
  `revoked_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_support_grants_tenant` (`tenant_id`, `status`),
  KEY `idx_support_grants_user` (`support_username`, `status`),
  CONSTRAINT `sag_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `support_access_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `grant_id` BIGINT NOT NULL,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `action` VARCHAR(64) NOT NULL,
  `entity` VARCHAR(64) DEFAULT NULL,
  `entity_id` VARCHAR(128) DEFAULT NULL,
  `summary` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_support_access_log_grant` (`grant_id`, `created_at`),
  KEY `idx_support_access_log_tenant` (`tenant_id`, `created_at`),
  CONSTRAINT `sal_grant_fk` FOREIGN KEY (`grant_id`) REFERENCES `support_access_grants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `sal_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Extend `tenants` with the lifecycle columns the platform console needs.
-- Every column is guarded, so the migration is a no-op on a database that
-- already has one of them.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `account_id` BIGINT DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'account_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `locked_at` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'locked_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `lock_reason` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'lock_reason'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `trial_started_at` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'trial_started_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `agent_id` INT DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'agent_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- Extend `refresh_tokens` with the idle-timeout bookkeeping.
-- The guarded ALTER keeps the migration safe on a database that already has
-- the column (and on the base schema, which does not).
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `refresh_tokens` ADD COLUMN `idle_last_seen_at` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'refresh_tokens' AND COLUMN_NAME = 'idle_last_seen_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

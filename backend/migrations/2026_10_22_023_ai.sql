-- ============================================================================
-- 023 — AI workstream: provider profiles, tenant opt-in, usage metering,
--       assistant conversations, staged imports, smart warnings, anomaly
--       detection and human-reviewed write proposals.
--
-- Everything here is additive. `tenants` only gains a nullable-free boolean
-- with a default, so an already-migrated database keeps working.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- tenants.ai_enabled — the per-tenant opt-in.
-- Guarded so the migration is a no-op on a database that already has it.
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `tenants` ADD COLUMN `ai_enabled` TINYINT(1) NOT NULL DEFAULT 0 AFTER `is_active`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants' AND COLUMN_NAME = 'ai_enabled'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- Per-tenant AI settings: quotas and the default profile.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ai_tenant_settings` (
  `tenant_id` INT NOT NULL,
  `daily_call_limit` INT NOT NULL DEFAULT 200 COMMENT '0 = unlimited',
  `daily_token_limit` INT NOT NULL DEFAULT 200000 COMMENT '0 = unlimited',
  `monthly_call_limit` INT NOT NULL DEFAULT 4000 COMMENT '0 = unlimited',
  `monthly_token_limit` INT NOT NULL DEFAULT 4000000 COMMENT '0 = unlimited',
  `default_profile` VARCHAR(64) DEFAULT NULL,
  `disabled_reason` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`tenant_id`),
  CONSTRAINT `ai_tenant_settings_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Named provider profiles (reporting / analysis / forecast / ocr / vision).
-- The API key is stored encrypted; the platform-wide key comes from the env.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ai_provider_profiles` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(64) NOT NULL,
  `base_url` VARCHAR(255) NOT NULL DEFAULT 'https://api.openai.com/v1',
  `model` VARCHAR(128) NOT NULL,
  `api_key_encrypted` TEXT DEFAULT NULL,
  `extra_headers` JSON DEFAULT NULL,
  `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ai_profile_name` (`tenant_id`, `name`),
  KEY `idx_ai_profile_tenant` (`tenant_id`, `is_enabled`),
  CONSTRAINT `ai_profile_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Every AI call is metered here: prompt hash, model, tokens, duration.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ai_usage_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `profile` VARCHAR(64) DEFAULT NULL,
  `task` VARCHAR(32) DEFAULT NULL,
  `model` VARCHAR(128) DEFAULT NULL,
  `prompt_hash` CHAR(64) NOT NULL,
  `prompt_tokens` INT NOT NULL DEFAULT 0,
  `completion_tokens` INT NOT NULL DEFAULT 0,
  `total_tokens` INT NOT NULL DEFAULT 0,
  `duration_ms` INT NOT NULL DEFAULT 0,
  `status` VARCHAR(24) NOT NULL DEFAULT 'ok',
  `error_code` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ai_usage_tenant_created` (`tenant_id`, `created_at`),
  KEY `idx_ai_usage_tenant_task` (`tenant_id`, `task`),
  CONSTRAINT `ai_usage_log_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Daily and monthly counters used to enforce the quota.
CREATE TABLE IF NOT EXISTS `ai_usage_daily` (
  `tenant_id` INT NOT NULL,
  `usage_date` DATE NOT NULL,
  `calls` INT NOT NULL DEFAULT 0,
  `failed_calls` INT NOT NULL DEFAULT 0,
  `tokens` INT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`tenant_id`, `usage_date`),
  CONSTRAINT `ai_usage_daily_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_usage_monthly` (
  `tenant_id` INT NOT NULL,
  `usage_month` CHAR(7) NOT NULL COMMENT 'YYYY-MM',
  `calls` INT NOT NULL DEFAULT 0,
  `failed_calls` INT NOT NULL DEFAULT 0,
  `tokens` INT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`tenant_id`, `usage_month`),
  CONSTRAINT `ai_usage_monthly_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Assistant conversations (history is persisted per user).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ai_conversations` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) NOT NULL,
  `title` VARCHAR(255) DEFAULT NULL,
  `message_count` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ai_conv_tenant_user` (`tenant_id`, `username`, `updated_at`),
  CONSTRAINT `ai_conversation_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_messages` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `conversation_id` BIGINT NOT NULL,
  `tenant_id` INT NOT NULL,
  `role` ENUM('system','user','assistant','tool') NOT NULL DEFAULT 'user',
  `content` MEDIUMTEXT DEFAULT NULL,
  `tool_calls` JSON DEFAULT NULL,
  `tool_results` JSON DEFAULT NULL,
  `citations` JSON DEFAULT NULL,
  `is_verified` TINYINT(1) NOT NULL DEFAULT 1,
  `total_tokens` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ai_messages_conversation` (`conversation_id`, `id`),
  KEY `idx_ai_messages_tenant` (`tenant_id`),
  CONSTRAINT `ai_message_conversation_fk` FOREIGN KEY (`conversation_id`) REFERENCES `ai_conversations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ai_message_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Staged imports: the reviewable preview of an AI import. The source image
-- is NEVER persisted — only the extracted rows.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ai_import_staged` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `kind` ENUM('menu','recipe','columns','multimodal') NOT NULL,
  `source_kind` VARCHAR(24) DEFAULT NULL,
  `records` JSON NOT NULL,
  `issues` JSON DEFAULT NULL,
  `mapping` JSON DEFAULT NULL,
  `status` ENUM('staged','applied','discarded') NOT NULL DEFAULT 'staged',
  `created_by` VARCHAR(255) DEFAULT NULL,
  `applied_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ai_staged_tenant_status` (`tenant_id`, `status`, `created_at`),
  CONSTRAINT `ai_import_staged_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Smart warnings raised by the rules engine.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ai_warnings` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `rule_code` VARCHAR(64) NOT NULL,
  `severity` ENUM('info','warning','critical') NOT NULL DEFAULT 'warning',
  `message` VARCHAR(500) NOT NULL,
  `entity_type` VARCHAR(48) DEFAULT NULL,
  `entity_id` VARCHAR(64) DEFAULT NULL,
  `context` JSON DEFAULT NULL,
  `is_acknowledged` TINYINT(1) NOT NULL DEFAULT 0,
  `acknowledged_by` VARCHAR(255) DEFAULT NULL,
  `acknowledged_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ai_warning_tenant` (`tenant_id`, `created_at`),
  KEY `idx_ai_warning_rule` (`tenant_id`, `rule_code`, `created_at`),
  CONSTRAINT `ai_warning_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Detected anomalies. `fingerprint` makes the detector idempotent.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `ai_anomalies` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `anomaly_type` VARCHAR(64) NOT NULL,
  `severity` ENUM('info','warning','critical') NOT NULL DEFAULT 'warning',
  `score` DECIMAL(6,2) NOT NULL DEFAULT 0,
  `entity_type` VARCHAR(48) DEFAULT NULL,
  `entity_id` VARCHAR(64) DEFAULT NULL,
  `summary` VARCHAR(500) NOT NULL,
  `details` JSON DEFAULT NULL,
  `fingerprint` VARCHAR(191) NOT NULL,
  `is_notified` TINYINT(1) NOT NULL DEFAULT 0,
  `detected_at` DATETIME NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ai_anomaly_fingerprint` (`tenant_id`, `fingerprint`),
  KEY `idx_ai_anomaly_tenant` (`tenant_id`, `detected_at`),
  CONSTRAINT `ai_anomaly_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Write proposals: the assistant may only ever *propose*. A human has to
-- approve a proposal before it is applied.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `write_proposal` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `operation` VARCHAR(64) NOT NULL,
  `payload` JSON NOT NULL,
  `summary` VARCHAR(500) DEFAULT NULL,
  `status` ENUM('pending','approved','rejected','applied','failed') NOT NULL DEFAULT 'pending',
  `created_by` VARCHAR(255) DEFAULT NULL,
  `reviewed_by` VARCHAR(255) DEFAULT NULL,
  `reviewed_at` DATETIME DEFAULT NULL,
  `applied_at` DATETIME DEFAULT NULL,
  `result` JSON DEFAULT NULL,
  `error_message` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_write_proposal_tenant` (`tenant_id`, `status`, `created_at`),
  CONSTRAINT `write_proposal_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

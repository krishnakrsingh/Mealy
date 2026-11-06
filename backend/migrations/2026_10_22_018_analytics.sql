-- ============================================================================
-- 018 — Analytics workstream: notification dedupe + usage quota,
--       integration registry/configs, campaign and digest bookkeeping.
--
-- Everything here is additive. Existing tables (notifications,
-- notification_logs, campaigns, report_subscriptions) are extended with
-- nullable columns only, so an already-migrated database keeps working.
-- ============================================================================

-- Idempotency for domain-event driven notifications ------------------------
-- A duplicate `order.paid` event must not create a second notification for the
-- same recipient. The dedupe key is derived from (event, entity, recipient).
CREATE TABLE IF NOT EXISTS `notification_dedupe` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `event_key` VARCHAR(96) DEFAULT NULL,
  `entity_type` VARCHAR(64) DEFAULT NULL,
  `entity_id` VARCHAR(64) DEFAULT NULL,
  `recipient_username` VARCHAR(255) DEFAULT NULL,
  `dedupe_key` VARCHAR(191) NOT NULL,
  `notification_id` BIGINT DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notif_dedupe` (`tenant_id`, `dedupe_key`),
  KEY `idx_notif_dedupe_event` (`tenant_id`, `event_key`, `created_at`),
  CONSTRAINT `notif_dedupe_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Monthly usage quota per tenant and channel --------------------------------
CREATE TABLE IF NOT EXISTS `notification_usage` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `period` CHAR(7) NOT NULL COMMENT 'YYYY-MM',
  `channel` VARCHAR(20) NOT NULL DEFAULT 'all',
  `sent_count` INT NOT NULL DEFAULT 0,
  `failed_count` INT NOT NULL DEFAULT 0,
  `quota_limit` INT NOT NULL DEFAULT 0 COMMENT '0 = unlimited',
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notif_usage` (`tenant_id`, `period`, `channel`),
  CONSTRAINT `notif_usage_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Integration registry (per tenant enable/disable + config) ------------------
CREATE TABLE IF NOT EXISTS `integration_configs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `provider_id` VARCHAR(64) NOT NULL,
  `is_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `config` JSON DEFAULT NULL,
  `status` ENUM('unconfigured','configured','healthy','error','disabled') NOT NULL DEFAULT 'unconfigured',
  `last_run_at` DATETIME DEFAULT NULL,
  `last_success_at` DATETIME DEFAULT NULL,
  `last_error` VARCHAR(1000) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_integration_provider` (`tenant_id`, `provider_id`),
  KEY `idx_integration_tenant` (`tenant_id`, `is_enabled`),
  CONSTRAINT `integration_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `integration_runs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `provider_id` VARCHAR(64) NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `status` ENUM('success','failed','skipped') NOT NULL DEFAULT 'success',
  `detail` JSON DEFAULT NULL,
  `error_message` VARCHAR(1000) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_integration_runs` (`tenant_id`, `provider_id`, `created_at`),
  CONSTRAINT `integration_run_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Extend the delivery log ---------------------------------------------------
-- `meta` carries provider specific detail (sandbox flags, dedupe keys,
-- campaign / subscription references) so a delivery can always be audited.
-- `event_key` is already part of the table created by 008.
ALTER TABLE `notification_logs`
  ADD COLUMN `meta` JSON DEFAULT NULL,
  ADD COLUMN `campaign_id` INT DEFAULT NULL,
  ADD COLUMN `subscription_id` INT DEFAULT NULL,
  ADD KEY `idx_notif_log_campaign` (`campaign_id`),
  ADD KEY `idx_notif_log_event` (`tenant_id`, `event_key`);

-- Extend the in-app notification with the channel / event it came from ------
ALTER TABLE `notifications`
  ADD COLUMN `event_key` VARCHAR(96) DEFAULT NULL,
  ADD COLUMN `channel` VARCHAR(20) NOT NULL DEFAULT 'in_app',
  ADD COLUMN `dedupe_key` VARCHAR(191) DEFAULT NULL,
  ADD KEY `idx_notification_event` (`tenant_id`, `event_key`),
  ADD KEY `idx_notification_dedupe` (`tenant_id`, `dedupe_key`);

-- Report digest bookkeeping -------------------------------------------------
CREATE TABLE IF NOT EXISTS `report_digest_runs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `subscription_id` INT NOT NULL,
  `frequency` ENUM('daily','weekly','monthly') NOT NULL DEFAULT 'daily',
  `period_start` DATE DEFAULT NULL,
  `period_end` DATE DEFAULT NULL,
  `report_ids` VARCHAR(1000) DEFAULT NULL,
  `recipient_email` VARCHAR(255) DEFAULT NULL,
  `status` ENUM('success','failed','skipped') NOT NULL DEFAULT 'success',
  `error_message` VARCHAR(1000) DEFAULT NULL,
  `sent_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_digest_runs_tenant` (`tenant_id`, `created_at`),
  CONSTRAINT `digest_run_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Campaign audience / recipient bookkeeping --------------------------------
CREATE TABLE IF NOT EXISTS `campaign_recipients` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `campaign_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `recipient_key` VARCHAR(191) NOT NULL COMMENT 'phone or email of the recipient',
  `channel` VARCHAR(20) NOT NULL DEFAULT 'sms',
  `status` ENUM('pending','sent','skipped','failed') NOT NULL DEFAULT 'pending',
  `skip_reason` VARCHAR(255) DEFAULT NULL,
  `notification_log_id` BIGINT DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_campaign_recipient` (`campaign_id`, `recipient_key`),
  KEY `idx_campaign_recipients_tenant` (`tenant_id`, `campaign_id`),
  CONSTRAINT `campaign_recipient_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

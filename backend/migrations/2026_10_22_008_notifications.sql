-- ============================================================================
-- 008 — Notifications, templates, preferences, delivery logs.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `notification_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `channel` ENUM('in_app','email','sms','whatsapp','push') NOT NULL DEFAULT 'in_app',
  `event_key` VARCHAR(96) NOT NULL COMMENT 'order.paid, stock.low, reservation.reminder, ...',
  `name` VARCHAR(150) NOT NULL,
  `subject_template` VARCHAR(500) DEFAULT NULL,
  `body_template` MEDIUMTEXT DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notif_template` (`tenant_id`, `channel`, `event_key`),
  CONSTRAINT `notif_template_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notifications` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `recipient_username` VARCHAR(255) DEFAULT NULL,
  `recipient_role` VARCHAR(64) DEFAULT NULL,
  `type` VARCHAR(64) NOT NULL,
  `severity` ENUM('info','success','warning','error') NOT NULL DEFAULT 'info',
  `title` VARCHAR(255) NOT NULL,
  `body` TEXT DEFAULT NULL,
  `entity_type` VARCHAR(64) DEFAULT NULL,
  `entity_id` VARCHAR(64) DEFAULT NULL,
  `action_url` VARCHAR(500) DEFAULT NULL,
  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
  `read_at` DATETIME DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_notification_recipient` (`tenant_id`, `recipient_username`, `is_read`),
  KEY `idx_notification_type` (`tenant_id`, `type`),
  KEY `idx_notification_created` (`tenant_id`, `created_at`),
  CONSTRAINT `notification_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notification_preferences` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) NOT NULL,
  `channel` ENUM('in_app','email','sms','whatsapp','push') NOT NULL DEFAULT 'in_app',
  `event_key` VARCHAR(96) NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notif_pref` (`tenant_id`, `username`, `channel`, `event_key`),
  CONSTRAINT `notif_pref_user_fk` FOREIGN KEY (`tenant_id`, `username`) REFERENCES `users` (`tenant_id`, `username`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notification_logs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `notification_id` BIGINT DEFAULT NULL,
  `channel` VARCHAR(20) NOT NULL,
  `event_key` VARCHAR(96) DEFAULT NULL,
  `recipient` VARCHAR(255) DEFAULT NULL,
  `destination` VARCHAR(255) DEFAULT NULL,
  `status` ENUM('queued','sent','delivered','failed','suppressed') NOT NULL DEFAULT 'queued',
  `provider` VARCHAR(50) DEFAULT NULL,
  `provider_message_id` VARCHAR(191) DEFAULT NULL,
  `error_message` VARCHAR(1000) DEFAULT NULL,
  `cost` DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  `attempt_count` TINYINT NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_notif_log_tenant` (`tenant_id`, `created_at`),
  KEY `idx_notif_log_status` (`tenant_id`, `status`),
  CONSTRAINT `notif_log_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Marketing / bulk dispatch ------------------------------------------------
CREATE TABLE IF NOT EXISTS `campaigns` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `channel` ENUM('sms','email','whatsapp','push') NOT NULL DEFAULT 'sms',
  `audience` ENUM('all','segment','table_list','manual') NOT NULL DEFAULT 'all',
  `audience_filter` JSON DEFAULT NULL,
  `message_template` MEDIUMTEXT DEFAULT NULL,
  `status` ENUM('draft','scheduled','sending','sent','cancelled') NOT NULL DEFAULT 'draft',
  `scheduled_at` DATETIME DEFAULT NULL,
  `sent_at` DATETIME DEFAULT NULL,
  `recipient_count` INT NOT NULL DEFAULT 0,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_campaign_tenant` (`tenant_id`, `status`),
  CONSTRAINT `campaign_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Scheduled report digests --------------------------------------------------
CREATE TABLE IF NOT EXISTS `report_subscriptions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `recipient_email` VARCHAR(255) NOT NULL,
  `report_ids` VARCHAR(1000) DEFAULT NULL COMMENT 'comma separated report ids; empty = all',
  `frequency` ENUM('daily','weekly','monthly') NOT NULL DEFAULT 'daily',
  `send_time` TIME NOT NULL DEFAULT '07:00:00',
  `weekday` TINYINT DEFAULT NULL,
  `day_of_month` TINYINT DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `last_sent_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_report_sub_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `report_sub_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

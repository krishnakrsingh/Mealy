-- ============================================================================
-- 021 — Payment gateway expansion, POS profiles and business communications.
--
--   - pos_profiles             per outlet / terminal payment method allow-list
--   - payment_method_discounts a discount attached to a payment method
--   - tenant_email_settings    per tenant SMTP transport (password encrypted)
--   - email_templates          per tenant e-mail templates
--   - social_integrations      Facebook Page / Instagram Business (tokens encrypted)
--   - social_posts             scheduled posts + per channel result
--   - gateway_qr_codes         dynamic, amount bound UPI QR codes
--
-- Money convention: DECIMAL(14,2) fixed point in the database, integer minor
-- units everywhere else (see src/utils/money.js).
-- ============================================================================

-- POS profiles ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `pos_profiles` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `allowed_payment_method_ids` JSON DEFAULT NULL COMMENT 'JSON array of payment_methods.id',
  `allow_refunds` TINYINT(1) NOT NULL DEFAULT 1,
  `print_format` VARCHAR(32) NOT NULL DEFAULT 'standard',
  `allow_negative_stock` TINYINT(1) NOT NULL DEFAULT 0,
  `is_default` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pos_profile_name` (`tenant_id`, `name`),
  KEY `idx_pos_profile_tenant` (`tenant_id`, `is_active`),
  KEY `idx_pos_profile_outlet` (`tenant_id`, `outlet_id`),
  CONSTRAINT `pos_profile_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Payment method discounts ---------------------------------------------------
CREATE TABLE IF NOT EXISTS `payment_method_discounts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `payment_method_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `type` ENUM('percentage','fixed') NOT NULL DEFAULT 'percentage',
  `value` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `max_discount_amount` DECIMAL(14,2) DEFAULT NULL,
  `min_order_amount` DECIMAL(14,2) DEFAULT NULL,
  `tax_treatment` ENUM('tax_before_discount','tax_after_discount','inclusive','exclusive') NOT NULL DEFAULT 'tax_after_discount',
  `stacking_mode` ENUM('allow','prevent','highest_wins','priority') NOT NULL DEFAULT 'allow',
  `priority` INT NOT NULL DEFAULT 100,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pmd_method_name` (`tenant_id`, `payment_method_id`, `name`),
  KEY `idx_pmd_tenant` (`tenant_id`, `is_active`),
  KEY `idx_pmd_method` (`tenant_id`, `payment_method_id`),
  CONSTRAINT `pmd_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pmd_method_fk` FOREIGN KEY (`payment_method_id`) REFERENCES `payment_methods` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per tenant SMTP -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS `tenant_email_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `host` VARCHAR(255) NOT NULL,
  `port` INT NOT NULL DEFAULT 587,
  `use_tls` TINYINT(1) NOT NULL DEFAULT 1,
  `use_ssl` TINYINT(1) NOT NULL DEFAULT 0,
  `username` VARCHAR(255) DEFAULT NULL,
  `password_encrypted` TEXT DEFAULT NULL COMMENT 'AES-256-GCM envelope, never returned to a client',
  `from_name` VARCHAR(150) DEFAULT NULL,
  `from_email` VARCHAR(255) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `last_verified_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tenant_email_settings` (`tenant_id`),
  CONSTRAINT `tes_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per tenant e-mail templates ------------------------------------------------
CREATE TABLE IF NOT EXISTS `email_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `template_key` VARCHAR(96) NOT NULL COMMENT 'event key, e.g. order.paid',
  `name` VARCHAR(150) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `body` TEXT NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_email_template_key` (`tenant_id`, `template_key`),
  KEY `idx_email_template_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `email_template_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Social integrations --------------------------------------------------------
CREATE TABLE IF NOT EXISTS `social_integrations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `channel` ENUM('facebook','instagram') NOT NULL,
  `account_id` VARCHAR(191) NOT NULL COMMENT 'Page id / IG business account id',
  `account_name` VARCHAR(191) DEFAULT NULL,
  `access_token_encrypted` TEXT DEFAULT NULL COMMENT 'AES-256-GCM envelope, never returned to a client',
  `token_expires_at` DATETIME DEFAULT NULL,
  `mode` ENUM('sandbox','live') NOT NULL DEFAULT 'sandbox',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_social_integration` (`tenant_id`, `channel`, `account_id`),
  KEY `idx_social_integration_tenant` (`tenant_id`, `channel`, `is_active`),
  CONSTRAINT `social_integration_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Social posts ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `social_posts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `integration_id` INT DEFAULT NULL,
  `caption` TEXT NOT NULL,
  `image_path` VARCHAR(500) DEFAULT NULL,
  `image_url` VARCHAR(500) DEFAULT NULL,
  `scheduled_at` DATETIME DEFAULT NULL,
  `status` ENUM('draft','scheduled','publishing','published','failed') NOT NULL DEFAULT 'draft',
  `published_at` DATETIME DEFAULT NULL,
  `channel_status` JSON DEFAULT NULL COMMENT 'per channel result, never optimistic',
  `error_message` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_social_posts_due` (`tenant_id`, `status`, `scheduled_at`),
  KEY `idx_social_posts_integration` (`tenant_id`, `integration_id`),
  CONSTRAINT `social_post_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Dynamic, amount bound UPI QR codes ----------------------------------------
CREATE TABLE IF NOT EXISTS `gateway_qr_codes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `gateway` VARCHAR(50) NOT NULL DEFAULT 'razorpay',
  `gateway_qr_id` VARCHAR(191) NOT NULL,
  `payment_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `order_id` INT DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `qr_image_url` VARCHAR(500) DEFAULT NULL,
  `status` ENUM('created','paid','expired','failed','mismatched') NOT NULL DEFAULT 'created',
  `expires_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_gateway_qr` (`tenant_id`, `gateway`, `gateway_qr_id`),
  KEY `idx_gateway_qr_tenant` (`tenant_id`, `status`),
  CONSTRAINT `gateway_qr_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

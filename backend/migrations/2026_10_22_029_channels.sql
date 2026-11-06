-- ============================================================================
-- 026 — Menu channels, waiter mode, kiosk mode and brand packs.
--
-- Adds the tables and the columns the "channels" workstream needs:
--
--   - `menu_items_map` gets a per-menu price override and its own flags.
--   - `channel_settings` holds the per tenant / per outlet channel switches
--     (waiter mode, kiosk mode, touch mode, kiosk timings, takeaway menu).
--   - `kiosk_sessions` holds the short lived kiosk session tokens.
--   - `brand_settings` holds the colour pack of a tenant / outlet.
--   - `waiter_payment_requests` holds the "the customer wants to pay" calls.
--
-- Every statement is idempotent: the ALTERs are guarded by an
-- information_schema check so the file can be applied on a database that
-- already carries part of the work.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- menu_items_map: per menu price override + availability
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `menu_items_map`
       ADD COLUMN `price_override` DECIMAL(14,2) DEFAULT NULL,
       ADD COLUMN `is_available` TINYINT(1) NOT NULL DEFAULT 1',
    'SELECT 1')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menu_items_map' AND COLUMN_NAME = 'price_override'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- channel_settings: the switches of every channel
-- `outlet_id = 0` means "applies to the whole tenant".
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `channel_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT NOT NULL DEFAULT 0 COMMENT '0 = the whole tenant',
  `waiter_mode` TINYINT(1) NOT NULL DEFAULT 0,
  `kiosk_mode` TINYINT(1) NOT NULL DEFAULT 0,
  `touch_mode` TINYINT(1) NOT NULL DEFAULT 0,
  `kiosk_session_ttl_minutes` INT NOT NULL DEFAULT 30,
  `kiosk_idle_timeout_seconds` INT NOT NULL DEFAULT 90,
  `takeaway_menu_id` INT DEFAULT NULL,
  `takeaway_packing_charge` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `kiosk_code` VARCHAR(64) DEFAULT NULL COMMENT 'The public code of a kiosk screen',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_channel_settings_scope` (`tenant_id`, `outlet_id`),
  UNIQUE KEY `uq_channel_settings_kiosk_code` (`kiosk_code`),
  KEY `idx_channel_settings_tenant` (`tenant_id`),
  CONSTRAINT `channel_settings_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- kiosk_sessions: the short lived token of a self service screen
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `kiosk_sessions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT NOT NULL DEFAULT 0,
  `session_token` VARCHAR(96) NOT NULL,
  `device_label` VARCHAR(120) DEFAULT NULL,
  `table_ref` VARCHAR(64) DEFAULT NULL,
  `cart_payload` JSON DEFAULT NULL,
  `status` ENUM('active','ordered','expired','cancelled') NOT NULL DEFAULT 'active',
  `order_id` INT DEFAULT NULL,
  `last_seen_at` DATETIME DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_kiosk_session_token` (`session_token`),
  KEY `idx_kiosk_sessions_tenant` (`tenant_id`, `status`),
  KEY `idx_kiosk_sessions_expiry` (`status`, `expires_at`),
  CONSTRAINT `kiosk_session_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- brand_settings: the colour pack of a tenant / outlet
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `brand_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT NOT NULL DEFAULT 0 COMMENT '0 = the whole tenant',
  `pack_code` VARCHAR(30) NOT NULL DEFAULT 'classic',
  `custom_primary` VARCHAR(20) DEFAULT NULL,
  `logo_url` VARCHAR(2000) DEFAULT NULL,
  `receipt_theme` VARCHAR(30) NOT NULL DEFAULT 'classic',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_brand_settings_scope` (`tenant_id`, `outlet_id`),
  KEY `idx_brand_settings_tenant` (`tenant_id`),
  CONSTRAINT `brand_settings_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- waiter_payment_requests: "the table wants to pay"
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `waiter_payment_requests` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `order_id` INT DEFAULT NULL,
  `table_id` INT DEFAULT NULL,
  `requested_by` VARCHAR(255) DEFAULT NULL,
  `status` ENUM('pending','accepted','cancelled') NOT NULL DEFAULT 'pending',
  `note` VARCHAR(255) DEFAULT NULL,
  `responded_by` VARCHAR(255) DEFAULT NULL,
  `responded_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_waiter_requests_tenant` (`tenant_id`, `status`),
  KEY `idx_waiter_requests_order` (`tenant_id`, `order_id`),
  CONSTRAINT `waiter_request_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

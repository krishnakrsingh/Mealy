-- ============================================================================
-- 033 — Guest & delivery completion (B12).
--
--   - `menus.channel`         : the ordering channel a menu serves
--                               (all / dine_in / takeaway / delivery / aggregator).
--   - `menu_items_map.channel_price_overrides`
--                             : per channel price override JSON
--                               ({"delivery": 250.00, "aggregator": 300.00}).
--   - `outlets.display_token` : the public access key of the token board.
--   - `delivery_banners`      : the banners of the guest menu (8.10).
--   - `marketplace_item_map`  : local dish -> provider item id (8.6).
--   - `marketplace_outbound_events`
--                             : the outbound call log of a marketplace (8.6).
--   - `marketplace_outbound_queue`
--                             : the retry queue of failed outbound calls (8.6).
--   - `public_menu_settings`  : the per tenant visibility flag of the
--                               public marketing menu API (6.16).
--
-- Every statement is idempotent: the ALTERs are guarded by an
-- information_schema check so the file can be applied twice.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- menus.channel
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `menus`
       ADD COLUMN `channel` VARCHAR(20) NOT NULL DEFAULT ''all''',
    'SELECT 1')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menus' AND COLUMN_NAME = 'channel'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- menu_items_map.channel_price_overrides
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `menu_items_map`
       ADD COLUMN `channel_price_overrides` JSON DEFAULT NULL',
    'SELECT 1')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menu_items_map' AND COLUMN_NAME = 'channel_price_overrides'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- outlets.display_token (the public access key of the token board)
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `outlets`
       ADD COLUMN `display_token` VARCHAR(64) DEFAULT NULL,
       ADD UNIQUE KEY `uq_outlet_display_token` (`display_token`)',
    'SELECT 1')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'outlets' AND COLUMN_NAME = 'display_token'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- delivery_banners (8.10)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `delivery_banners` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL COMMENT 'NULL = every outlet of the tenant',
  `title` VARCHAR(150) DEFAULT NULL,
  `image_url` VARCHAR(2000) NOT NULL,
  `link_url` VARCHAR(2000) DEFAULT NULL,
  `position` ENUM('top','bottom','hero') NOT NULL DEFAULT 'top',
  `sort_order` INT NOT NULL DEFAULT 100,
  `starts_at` DATETIME DEFAULT NULL,
  `ends_at` DATETIME DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_delivery_banners_tenant` (`tenant_id`, `is_active`),
  KEY `idx_delivery_banners_window` (`is_active`, `starts_at`, `ends_at`),
  CONSTRAINT `delivery_banners_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- marketplace_item_map (8.6) — the local dish of a provider integration
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `marketplace_item_map` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `integration_id` INT NOT NULL COMMENT 'aggregator_integrations.id',
  `provider` VARCHAR(30) NOT NULL,
  `menu_item_id` INT NOT NULL,
  `provider_item_id` VARCHAR(120) DEFAULT NULL,
  `title` VARCHAR(255) DEFAULT NULL,
  `price` DECIMAL(14,2) DEFAULT NULL COMMENT 'the price pushed to the provider',
  `is_available` TINYINT(1) NOT NULL DEFAULT 1,
  `last_pushed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_marketplace_item` (`tenant_id`, `integration_id`, `menu_item_id`),
  KEY `idx_marketplace_item_provider` (`tenant_id`, `provider`),
  CONSTRAINT `marketplace_item_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- marketplace_outbound_events (8.6) — the per provider event log
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `marketplace_outbound_events` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `integration_id` INT DEFAULT NULL,
  `provider` VARCHAR(30) NOT NULL,
  `event_type` VARCHAR(40) NOT NULL COMMENT 'test_connection | catalogue_push | availability_push | order_accept | order_reject | order_status',
  `status` VARCHAR(20) NOT NULL DEFAULT 'ok' COMMENT 'ok | failed | not_configured',
  `http_status` INT DEFAULT NULL,
  `request_summary` VARCHAR(500) DEFAULT NULL,
  `response_summary` VARCHAR(1000) DEFAULT NULL,
  `error_message` VARCHAR(500) DEFAULT NULL,
  `delivery_order_id` INT DEFAULT NULL,
  `external_order_id` VARCHAR(120) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_marketplace_events_tenant` (`tenant_id`, `provider`, `created_at`),
  KEY `idx_marketplace_events_order` (`tenant_id`, `delivery_order_id`),
  CONSTRAINT `marketplace_events_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- marketplace_outbound_queue (8.6) — the bounded retry of failed pushes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `marketplace_outbound_queue` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `integration_id` INT NOT NULL,
  `provider` VARCHAR(30) NOT NULL,
  `event_type` VARCHAR(40) NOT NULL,
  `payload` JSON DEFAULT NULL,
  `status` ENUM('pending','done','failed','dead','blocked') NOT NULL DEFAULT 'pending',
  `attempts` INT NOT NULL DEFAULT 0,
  `max_attempts` INT NOT NULL DEFAULT 5,
  `next_attempt_at` DATETIME DEFAULT NULL,
  `last_error` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_marketplace_queue_due` (`status`, `next_attempt_at`),
  KEY `idx_marketplace_queue_tenant` (`tenant_id`, `provider`),
  CONSTRAINT `marketplace_queue_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- public_menu_settings (6.16) — the per tenant visibility flag
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `public_menu_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `is_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `default_lang` VARCHAR(10) NOT NULL DEFAULT 'en',
  `cache_seconds` INT NOT NULL DEFAULT 300,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_public_menu_tenant` (`tenant_id`),
  CONSTRAINT `public_menu_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

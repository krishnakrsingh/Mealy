-- ============================================================================
-- 007 — Loyalty, gift cards, delivery, couriers.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `loyalty_programs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `mode` ENUM('points','stamps') NOT NULL DEFAULT 'points',
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `earn_rate` DECIMAL(10,4) NOT NULL DEFAULT 1.0000 COMMENT 'points earned per currency unit spent',
  `redeem_rate` DECIMAL(10,4) NOT NULL DEFAULT 1.0000 COMMENT 'currency value per point redeemed',
  `min_redemption_points` INT NOT NULL DEFAULT 100,
  `points_expiry_days` INT DEFAULT NULL,
  `birthday_bonus_points` INT NOT NULL DEFAULT 0,
  `referral_bonus_points` INT NOT NULL DEFAULT 0,
  `referral_invitee_bonus_points` INT NOT NULL DEFAULT 0,
  `is_wallet_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_loyalty_program_tenant` (`tenant_id`),
  CONSTRAINT `loyalty_program_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `loyalty_tiers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `loyalty_program_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `min_lifetime_points` INT NOT NULL DEFAULT 0,
  `earn_multiplier` DECIMAL(6,3) NOT NULL DEFAULT 1.000,
  `redeem_rate` DECIMAL(10,4) NOT NULL DEFAULT 1.0000,
  `sort_order` INT NOT NULL DEFAULT 100,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_loyalty_tier` (`loyalty_program_id`, `name`),
  CONSTRAINT `loyalty_tier_program_fk` FOREIGN KEY (`loyalty_program_id`) REFERENCES `loyalty_programs` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `loyalty_memberships` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `loyalty_program_id` INT NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `name` VARCHAR(200) DEFAULT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `birth_date` DATE DEFAULT NULL,
  `points_balance` INT NOT NULL DEFAULT 0,
  `stamps_balance` INT NOT NULL DEFAULT 0,
  `lifetime_points` INT NOT NULL DEFAULT 0,
  `loyalty_tier_id` INT DEFAULT NULL,
  `wallet_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `referral_code` VARCHAR(32) DEFAULT NULL,
  `referred_by_membership_id` INT DEFAULT NULL,
  `card_token` VARCHAR(96) DEFAULT NULL,
  `status` ENUM('active','blocked','opted_out') NOT NULL DEFAULT 'active',
  `joined_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_loyalty_member_phone` (`tenant_id`, `phone`),
  UNIQUE KEY `uq_loyalty_card_token` (`card_token`),
  KEY `idx_loyalty_member_email` (`tenant_id`, `email`),
  CONSTRAINT `loyalty_member_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `loyalty_transactions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `membership_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `type` ENUM('earn','redeem','adjust','expire','bonus','referral','birthday','refund') NOT NULL,
  `points` INT NOT NULL DEFAULT 0,
  `stamps` INT NOT NULL DEFAULT 0,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `balance_after` INT NOT NULL DEFAULT 0,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_loyalty_tx_member` (`membership_id`, `created_at`),
  CONSTRAINT `loyalty_tx_member_fk` FOREIGN KEY (`membership_id`) REFERENCES `loyalty_memberships` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `gift_cards` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `card_number` VARCHAR(32) NOT NULL,
  `pin_hash` VARCHAR(255) DEFAULT NULL,
  `customer_name` VARCHAR(200) DEFAULT NULL,
  `customer_phone` VARCHAR(20) DEFAULT NULL,
  `initial_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `status` ENUM('inactive','active','used','expired','blocked') NOT NULL DEFAULT 'inactive',
  `expires_at` DATETIME DEFAULT NULL,
  `activated_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_gift_card_number` (`tenant_id`, `card_number`),
  CONSTRAINT `gift_card_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `gift_card_transactions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `gift_card_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `type` ENUM('issued','reloaded','redeemed','refunded','expired','breakage') NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `balance_after` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_gift_tx_card` (`gift_card_id`, `created_at`),
  CONSTRAINT `gift_tx_card_fk` FOREIGN KEY (`gift_card_id`) REFERENCES `gift_cards` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Delivery ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `delivery_zones` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `name` VARCHAR(150) NOT NULL,
  `zone_type` ENUM('polygon','rectangle','circle') NOT NULL DEFAULT 'circle',
  `shape_data` JSON DEFAULT NULL,
  `center_lat` DECIMAL(10,7) DEFAULT NULL,
  `center_lng` DECIMAL(10,7) DEFAULT NULL,
  `radius_meters` INT DEFAULT NULL,
  `delivery_fee` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `min_order_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `estimated_minutes` INT DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_zone_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `delivery_zone_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `couriers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `name` VARCHAR(200) NOT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `vehicle_type` ENUM('bike','scooter','car','bicycle','foot','other') NOT NULL DEFAULT 'bike',
  `vehicle_number` VARCHAR(30) DEFAULT NULL,
  `is_available` TINYINT(1) NOT NULL DEFAULT 1,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_courier_tenant` (`tenant_id`, `is_available`),
  CONSTRAINT `courier_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `delivery_orders` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `channel` ENUM('first_party','aggregator','website','phone') NOT NULL DEFAULT 'first_party',
  `aggregator` VARCHAR(50) DEFAULT NULL,
  `external_order_id` VARCHAR(191) DEFAULT NULL,
  `customer_name` VARCHAR(200) NOT NULL,
  `customer_phone` VARCHAR(20) NOT NULL,
  `address_line1` VARCHAR(255) DEFAULT NULL,
  `address_line2` VARCHAR(255) DEFAULT NULL,
  `city` VARCHAR(100) DEFAULT NULL,
  `pincode` VARCHAR(15) DEFAULT NULL,
  `latitude` DECIMAL(10,7) DEFAULT NULL,
  `longitude` DECIMAL(10,7) DEFAULT NULL,
  `delivery_fee` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('pending','accepted','rider_assigned','on_the_way','delivered','failed','cancelled') NOT NULL DEFAULT 'pending',
  `courier_id` INT DEFAULT NULL,
  `eta_minutes` INT DEFAULT NULL,
  `delivered_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_delivery_tenant_channel_ext` (`tenant_id`, `channel`, `external_order_id`),
  KEY `idx_delivery_status` (`tenant_id`, `status`),
  CONSTRAINT `delivery_order_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `delivery_tracking_events` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `delivery_order_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `status` VARCHAR(50) NOT NULL,
  `latitude` DECIMAL(10,7) DEFAULT NULL,
  `longitude` DECIMAL(10,7) DEFAULT NULL,
  `note` VARCHAR(500) DEFAULT NULL,
  `actor` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tracking_order` (`delivery_order_id`, `created_at`),
  CONSTRAINT `tracking_order_fk` FOREIGN KEY (`delivery_order_id`) REFERENCES `delivery_orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Aggregator integrations -------------------------------------------------
CREATE TABLE IF NOT EXISTS `aggregator_integrations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `provider` VARCHAR(50) NOT NULL COMMENT 'zomato|swiggy|uber_eats|glovo|deliveroo',
  `display_name` VARCHAR(100) DEFAULT NULL,
  `webhook_secret` VARCHAR(255) DEFAULT NULL,
  `operator_gstin` VARCHAR(20) DEFAULT NULL,
  `is_enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `auto_accept` TINYINT(1) NOT NULL DEFAULT 1,
  `ip_allowlist` TEXT DEFAULT NULL,
  `settings` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_aggregator_tenant_provider` (`tenant_id`, `provider`, `outlet_id`),
  CONSTRAINT `aggregator_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-tenant payment gateway credentials (BYOK) --------------------------
CREATE TABLE IF NOT EXISTS `gateway_credentials` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `gateway` VARCHAR(50) NOT NULL,
  `credentials` TEXT DEFAULT NULL COMMENT 'AES-256-GCM encrypted JSON',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `mode` ENUM('sandbox','live') NOT NULL DEFAULT 'sandbox',
  `last_verified_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_gateway_tenant` (`tenant_id`, `gateway`),
  CONSTRAINT `gateway_cred_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

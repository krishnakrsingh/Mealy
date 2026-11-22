-- ============================================================================
-- 025 — Customer accounts, loyalty wallets, customer-facing display.
--
-- `customer_accounts` is a SEPARATE identity from the staff `users` table and
-- from the CRM `customers` table: it owns the credentials (password hash),
-- the e-mail verification state and the session list.
--
-- The loyalty balance itself is NOT duplicated here: the wallet tables point
-- at `loyalty_memberships` (owned by the loyalty workstream) so the points
-- stay in a single place.
-- ============================================================================

-- Numbering note: there is no 026 in this migration series — the sequence
-- goes 025 -> 027. No `2026_10_22_026_*.sql` exists in this repository or its
-- git history, so this gap is expected and must not be read as a lost/skipped
-- migration. See 2026_10_22_027_platform.sql for the full note on the
-- migration system and which runner is authoritative.

-- ---------------------------------------------------------------------------
-- Customer accounts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_accounts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `name` VARCHAR(200) DEFAULT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `email_verified_at` DATETIME DEFAULT NULL,
  `status` ENUM('pending_verification','active','suspended','deleted') NOT NULL DEFAULT 'pending_verification',
  `last_login_at` DATETIME DEFAULT NULL,
  `token_version` INT NOT NULL DEFAULT 0 COMMENT 'Bumped to revoke every outstanding token',
  `guest_session_token` VARCHAR(96) DEFAULT NULL COMMENT 'The guest session this account was registered from',
  `loyalty_membership_id` INT DEFAULT NULL COMMENT 'Link to loyalty_memberships (points live there)',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customer_account_email` (`tenant_id`, `email`),
  UNIQUE KEY `uq_customer_account_phone` (`tenant_id`, `phone`),
  KEY `idx_customer_account_tenant` (`tenant_id`, `status`),
  KEY `idx_customer_account_membership` (`loyalty_membership_id`),
  CONSTRAINT `customer_account_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Customer sessions (refresh tokens + revocation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_account_sessions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `customer_account_id` INT NOT NULL,
  `refresh_token_hash` VARCHAR(128) NOT NULL COMMENT 'SHA-256 of the opaque refresh token',
  `user_agent` VARCHAR(255) DEFAULT NULL,
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `expires_at` DATETIME NOT NULL,
  `revoked_at` DATETIME DEFAULT NULL,
  `last_used_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customer_session_refresh` (`refresh_token_hash`),
  KEY `idx_customer_session_account` (`tenant_id`, `customer_account_id`),
  CONSTRAINT `customer_session_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `customer_session_account_fk` FOREIGN KEY (`customer_account_id`) REFERENCES `customer_accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- One-time codes (e-mail verification + password reset)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_account_tokens` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `customer_account_id` INT NOT NULL,
  `purpose` ENUM('email_verification','password_reset') NOT NULL,
  `code_hash` VARCHAR(128) NOT NULL COMMENT 'SHA-256 of the one-time code',
  `expires_at` DATETIME NOT NULL,
  `consumed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_customer_token_lookup` (`tenant_id`, `purpose`, `customer_account_id`),
  CONSTRAINT `customer_token_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `customer_token_account_fk` FOREIGN KEY (`customer_account_id`) REFERENCES `customer_accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Login attempts (lockout bookkeeping)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_login_attempts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `identifier` VARCHAR(255) NOT NULL COMMENT 'The e-mail or phone the attempt was made with',
  `ip_address` VARCHAR(64) DEFAULT NULL,
  `successful` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_customer_login_attempts` (`tenant_id`, `identifier`, `created_at`),
  CONSTRAINT `customer_login_attempt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Favourites
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_favourites` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `customer_account_id` INT NOT NULL,
  `menu_item_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customer_favourite` (`customer_account_id`, `menu_item_id`),
  KEY `idx_customer_favourite_account` (`tenant_id`, `customer_account_id`),
  CONSTRAINT `customer_favourite_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `customer_favourite_account_fk` FOREIGN KEY (`customer_account_id`) REFERENCES `customer_accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Wallet passes (Apple + Google)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `wallet_passes` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `customer_account_id` INT NOT NULL,
  `loyalty_membership_id` INT DEFAULT NULL,
  `platform` ENUM('apple','google') NOT NULL,
  `serial_number` VARCHAR(96) NOT NULL,
  `pass_type_id` VARCHAR(96) DEFAULT NULL,
  `google_object_id` VARCHAR(96) DEFAULT NULL,
  `google_class_id` VARCHAR(96) DEFAULT NULL,
  `save_url` VARCHAR(512) DEFAULT NULL COMMENT 'The "Add to Google Wallet" URL',
  `web_service_url` VARCHAR(255) DEFAULT NULL COMMENT 'The PassKit web service that updates the pass',
  `authentication_token` TEXT DEFAULT NULL COMMENT 'AES-256-GCM encrypted pass web-service token',
  `last_updated_tag` VARCHAR(96) DEFAULT NULL,
  `points_balance` INT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_wallet_pass_serial` (`platform`, `serial_number`),
  KEY `idx_wallet_pass_account` (`tenant_id`, `customer_account_id`),
  KEY `idx_wallet_pass_membership` (`tenant_id`, `loyalty_membership_id`),
  CONSTRAINT `wallet_pass_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `wallet_pass_account_fk` FOREIGN KEY (`customer_account_id`) REFERENCES `customer_accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Wallet device tokens (push updates)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `wallet_tokens` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `wallet_pass_id` INT DEFAULT NULL,
  `loyalty_membership_id` INT DEFAULT NULL,
  `customer_account_id` INT DEFAULT NULL,
  `platform` ENUM('apple','google') NOT NULL,
  `device_token` VARCHAR(255) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `last_synced_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_wallet_token` (`platform`, `device_token`),
  KEY `idx_wallet_token_membership` (`tenant_id`, `loyalty_membership_id`),
  CONSTRAINT `wallet_token_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- "Now serving" board of the customer-facing display
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `display_now_serving` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT NOT NULL,
  `token_no` VARCHAR(32) NOT NULL,
  `order_id` INT DEFAULT NULL,
  `state` ENUM('ready','called','served') NOT NULL DEFAULT 'called',
  `called_at` DATETIME DEFAULT NULL,
  `served_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_display_now_serving` (`tenant_id`, `outlet_id`, `state`, `called_at`),
  CONSTRAINT `display_now_serving_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

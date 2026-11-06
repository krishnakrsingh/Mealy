-- ============================================================================
-- 010 — Guest sessions, QR tables, menu groups, feedback extensions,
--       idempotency for orders, and per-order wait/hold state.
-- ============================================================================

-- A guest browser session on a table (QR ordering) -------------------------
CREATE TABLE IF NOT EXISTS `guest_sessions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `table_id` INT DEFAULT NULL,
  `session_token` VARCHAR(96) NOT NULL,
  `guest_name` VARCHAR(200) DEFAULT NULL,
  `guest_phone` VARCHAR(20) DEFAULT NULL,
  `cart_payload` JSON DEFAULT NULL,
  `status` ENUM('active','ordered','abandoned','expired') NOT NULL DEFAULT 'active',
  `last_seen_at` DATETIME DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_guest_session_token` (`session_token`),
  KEY `idx_guest_session_table` (`tenant_id`, `table_id`, `status`),
  CONSTRAINT `guest_session_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Abandoned / failed self-order checkouts that were paid but not imported ----
CREATE TABLE IF NOT EXISTS `self_order_checkouts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `session_token` VARCHAR(96) DEFAULT NULL,
  `table_id` INT DEFAULT NULL,
  `checkout_token` VARCHAR(96) NOT NULL,
  `idempotency_key` VARCHAR(191) DEFAULT NULL,
  `status` ENUM('pending','paid','imported','failed','expired') NOT NULL DEFAULT 'pending',
  `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `gateway` VARCHAR(50) DEFAULT NULL,
  `gateway_payment_id` VARCHAR(191) DEFAULT NULL,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `payload` JSON DEFAULT NULL,
  `failure_reason` VARCHAR(500) DEFAULT NULL,
  `retried_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_self_order_checkout` (`tenant_id`, `checkout_token`),
  UNIQUE KEY `uq_self_order_idempotency` (`tenant_id`, `idempotency_key`),
  KEY `idx_self_order_status` (`tenant_id`, `status`),
  CONSTRAINT `self_order_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Multiple menus per tenant (breakfast / lunch / dinner) ---------------------
CREATE TABLE IF NOT EXISTS `menus` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `code` VARCHAR(40) DEFAULT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `available_from` TIME DEFAULT NULL,
  `available_to` TIME DEFAULT NULL,
  `available_days` VARCHAR(32) DEFAULT NULL,
  `ends_on_next_day` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 100,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_menu_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `menu_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `menu_items_map` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `menu_id` INT NOT NULL,
  `menu_item_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 100,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_menu_item_map` (`menu_id`, `menu_item_id`),
  CONSTRAINT `mim_menu_fk` FOREIGN KEY (`menu_id`) REFERENCES `menus` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `mim_item_fk` FOREIGN KEY (`menu_item_id`) REFERENCES `menu_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Held / parked (suspended) orders ------------------------------------------
CREATE TABLE IF NOT EXISTS `held_orders` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `table_id` INT DEFAULT NULL,
  `customer_id` VARCHAR(20) DEFAULT NULL,
  `title` VARCHAR(150) DEFAULT NULL,
  `payload` JSON NOT NULL,
  `status` ENUM('held','restored','expired') NOT NULL DEFAULT 'held',
  `expires_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `restored_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_held_order_status` (`tenant_id`, `status`),
  CONSTRAINT `held_order_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Split-bill groups ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS `split_groups` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `group_key` VARCHAR(64) NOT NULL,
  `parent_order_id` INT DEFAULT NULL,
  `parent_invoice_id` INT DEFAULT NULL,
  `split_mode` ENUM('by_amount','by_item','by_seat','equally') NOT NULL DEFAULT 'equally',
  `status` ENUM('open','settled','cancelled') NOT NULL DEFAULT 'open',
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_split_group` (`tenant_id`, `group_key`),
  CONSTRAINT `split_group_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Feedback extensions --------------------------------------------------------
ALTER TABLE `feedbacks`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `order_id` INT DEFAULT NULL,
  ADD COLUMN `table_id` INT DEFAULT NULL,
  ADD COLUMN `source` ENUM('qr','receipt','web','manual') NOT NULL DEFAULT 'qr',
  ADD COLUMN `is_public` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `token` VARCHAR(96) DEFAULT NULL;

-- Menu item variant/addon extension (modifier groups) -----------------------
CREATE TABLE IF NOT EXISTS `modifier_groups` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `min_select` TINYINT NOT NULL DEFAULT 0,
  `max_select` TINYINT NOT NULL DEFAULT 1,
  `is_required` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 100,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_modifier_group_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `modifier_group_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `menu_item_modifier_groups` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `menu_item_id` INT NOT NULL,
  `modifier_group_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 100,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_item_modifier_group` (`menu_item_id`, `modifier_group_id`),
  CONSTRAINT `mimg_item_fk` FOREIGN KEY (`menu_item_id`) REFERENCES `menu_items` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `mimg_group_fk` FOREIGN KEY (`modifier_group_id`) REFERENCES `modifier_groups` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

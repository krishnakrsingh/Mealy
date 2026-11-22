-- ============================================================================
-- 002 — Billing: discounts, coupons, payments, refunds, order events,
--       shifts, cash sessions, business day, tips, split bills.
--
-- Money convention: all monetary columns are DECIMAL(14,2) fixed-point.
-- Services must do arithmetic in integer minor units (see src/utils/money.js)
-- and only convert at the persistence boundary.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `discounts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `type` ENUM('percentage','fixed','buy_x_get_y') NOT NULL DEFAULT 'percentage',
  `value` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `buy_x_quantity` INT DEFAULT NULL,
  `get_y_quantity` INT DEFAULT NULL,
  `buy_x_get_y_discount_percent` DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  `scope` ENUM('order','item','category','table','order_type') NOT NULL DEFAULT 'order',
  `application` ENUM('automatic','manual') NOT NULL DEFAULT 'manual',
  `stacking_mode` ENUM('allow','prevent','highest_wins','priority') NOT NULL DEFAULT 'allow',
  `priority` INT NOT NULL DEFAULT 100,
  `tax_treatment` ENUM('tax_before_discount','tax_after_discount','inclusive','exclusive') NOT NULL DEFAULT 'tax_after_discount',
  `max_discount_amount` DECIMAL(14,2) DEFAULT NULL,
  `min_order_amount` DECIMAL(14,2) DEFAULT NULL,
  `valid_from` DATETIME DEFAULT NULL,
  `valid_to` DATETIME DEFAULT NULL,
  `valid_days` VARCHAR(32) DEFAULT NULL COMMENT 'JSON array of weekday numbers 0-6',
  `valid_from_time` TIME DEFAULT NULL,
  `valid_to_time` TIME DEFAULT NULL,
  `usage_limit` INT DEFAULT NULL,
  `used_count` INT NOT NULL DEFAULT 0,
  `per_user_limit` INT DEFAULT NULL,
  `requires_approval` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_discount_tenant` (`tenant_id`, `is_active`),
  KEY `idx_discount_validity` (`valid_from`, `valid_to`),
  CONSTRAINT `discounts_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `discount_targets` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `discount_id` INT NOT NULL,
  `target_type` ENUM('menu_item','category','table','order_type','floor','payment_type') NOT NULL,
  `target_id` VARCHAR(64) NOT NULL,
  `tenant_id` INT NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_discount_target` (`discount_id`, `target_type`, `target_id`),
  KEY `idx_dt_target` (`tenant_id`, `target_type`, `target_id`),
  CONSTRAINT `dt_discount_fk` FOREIGN KEY (`discount_id`) REFERENCES `discounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `discount_conditions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `discount_id` INT NOT NULL,
  `condition_type` ENUM('min_amount','max_amount','day_of_week','time_window','customer_segment','item_quantity') NOT NULL,
  `operator` ENUM('eq','gte','lte','gt','lt','in') NOT NULL DEFAULT 'eq',
  `value` VARCHAR(255) DEFAULT NULL,
  `tenant_id` INT NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_dc_discount` (`discount_id`),
  CONSTRAINT `dc_discount_fk` FOREIGN KEY (`discount_id`) REFERENCES `discounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `discount_reasons` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `reason` VARCHAR(255) NOT NULL,
  `requires_manager` TINYINT(1) NOT NULL DEFAULT 0,
  `max_percent` DECIMAL(5,2) DEFAULT NULL,
  `max_amount` DECIMAL(14,2) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_discount_reason` (`tenant_id`, `reason`),
  CONSTRAINT `dr_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `order_discounts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `order_id` INT NOT NULL,
  `order_item_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `discount_id` INT DEFAULT NULL,
  `coupon_id` INT DEFAULT NULL,
  `reason_id` INT DEFAULT NULL,
  `type` ENUM('percentage','fixed','buy_x_get_y','complimentary') NOT NULL,
  `value` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `discount_amount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `tenant_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_od_order` (`order_id`),
  KEY `idx_od_invoice` (`invoice_id`),
  KEY `idx_od_tenant` (`tenant_id`),
  CONSTRAINT `od_order_fk` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `od_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `coupons` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `type` ENUM('percentage','fixed') NOT NULL DEFAULT 'percentage',
  `value` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `min_order_amount` DECIMAL(14,2) DEFAULT NULL,
  `max_discount_amount` DECIMAL(14,2) DEFAULT NULL,
  `usage_limit` INT DEFAULT NULL,
  `used_count` INT NOT NULL DEFAULT 0,
  `per_user_limit` INT DEFAULT NULL,
  `valid_from` DATETIME DEFAULT NULL,
  `valid_to` DATETIME DEFAULT NULL,
  `valid_days` VARCHAR(32) DEFAULT NULL,
  `valid_from_time` TIME DEFAULT NULL,
  `valid_to_time` TIME DEFAULT NULL,
  `is_stackable` TINYINT(1) NOT NULL DEFAULT 0,
  `first_order_only` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_coupon_code` (`tenant_id`, `code`),
  CONSTRAINT `coupons_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `coupon_redemptions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `coupon_id` INT NOT NULL,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `customer_phone` VARCHAR(20) DEFAULT NULL,
  `discount_amount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `tenant_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cr_coupon` (`coupon_id`),
  KEY `idx_cr_customer` (`tenant_id`, `customer_phone`),
  CONSTRAINT `cr_coupon_fk` FOREIGN KEY (`coupon_id`) REFERENCES `coupons` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Payments ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `payment_methods` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `title` VARCHAR(150) NOT NULL,
  `code` VARCHAR(50) NOT NULL,
  `method_type` ENUM('cash','card','upi','netbanking','wallet','gift_card','credit','online','aggregator','other') NOT NULL DEFAULT 'cash',
  `gateway` VARCHAR(50) DEFAULT NULL COMMENT 'stripe|razorpay|paypal|mpesa|jazzcash|telebirr|none',
  `gateway_mode` ENUM('sandbox','live') NOT NULL DEFAULT 'sandbox',
  `icon` VARCHAR(64) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `is_refundable` TINYINT(1) NOT NULL DEFAULT 1,
  `allow_partial` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 100,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payment_method_code` (`tenant_id`, `code`),
  KEY `idx_pm_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `pm_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payments` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `invoice_id` INT DEFAULT NULL,
  `order_id` INT DEFAULT NULL,
  `payment_method_id` INT DEFAULT NULL,
  `method_type` ENUM('cash','card','upi','netbanking','wallet','gift_card','credit','online','aggregator','other') NOT NULL DEFAULT 'cash',
  `gateway` VARCHAR(50) DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `change_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tip_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `status` ENUM('pending','initiated','authorized','captured','failed','refunded','partially_refunded','cancelled') NOT NULL DEFAULT 'pending',
  `gateway_payment_id` VARCHAR(191) DEFAULT NULL,
  `gateway_order_id` VARCHAR(191) DEFAULT NULL,
  `gateway_signature` VARCHAR(255) DEFAULT NULL,
  `gateway_response` JSON DEFAULT NULL,
  `idempotency_key` VARCHAR(191) DEFAULT NULL,
  `failure_reason` VARCHAR(500) DEFAULT NULL,
  `refunded_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `settled_at` DATETIME DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payment_idempotency` (`tenant_id`, `idempotency_key`),
  KEY `idx_payment_invoice` (`invoice_id`),
  KEY `idx_payment_order` (`order_id`),
  KEY `idx_payment_status` (`tenant_id`, `status`),
  KEY `idx_payment_gateway_ref` (`gateway`, `gateway_payment_id`),
  CONSTRAINT `payments_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payment_refunds` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `payment_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `reason` VARCHAR(500) DEFAULT NULL,
  `status` ENUM('requested','approved','rejected','processing','completed','failed') NOT NULL DEFAULT 'requested',
  `gateway_refund_id` VARCHAR(191) DEFAULT NULL,
  `requested_by` VARCHAR(255) DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `completed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_refund_payment` (`payment_id`),
  UNIQUE KEY `uq_refund_gateway_id` (`tenant_id`, `payment_id`, `gateway_refund_id`),
  KEY `idx_refund_tenant_status` (`tenant_id`, `status`),
  CONSTRAINT `refund_payment_fk` FOREIGN KEY (`payment_id`) REFERENCES `payments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Order events / audit trail for the order lifecycle -----------------------
CREATE TABLE IF NOT EXISTS `order_events` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `order_id` INT DEFAULT NULL,
  `order_item_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `event_type` VARCHAR(64) NOT NULL,
  `actor` VARCHAR(255) DEFAULT NULL,
  `actor_role` VARCHAR(64) DEFAULT NULL,
  `reason` VARCHAR(500) DEFAULT NULL,
  `before_data` JSON DEFAULT NULL,
  `after_data` JSON DEFAULT NULL,
  `request_id` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_oe_order` (`order_id`, `created_at`),
  KEY `idx_oe_tenant` (`tenant_id`, `created_at`),
  KEY `idx_oe_type` (`event_type`),
  CONSTRAINT `oe_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `void_reasons` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `reason` VARCHAR(255) NOT NULL,
  `applies_to` ENUM('order','order_item','payment','table') NOT NULL DEFAULT 'order_item',
  `requires_manager` TINYINT(1) NOT NULL DEFAULT 0,
  `restores_stock` TINYINT(1) NOT NULL DEFAULT 1,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_void_reason` (`tenant_id`, `applies_to`, `reason`),
  CONSTRAINT `vr_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Business day ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `business_days` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `business_date` DATE NOT NULL,
  `opened_at` DATETIME DEFAULT NULL,
  `closed_at` DATETIME DEFAULT NULL,
  `opened_by` VARCHAR(255) DEFAULT NULL,
  `closed_by` VARCHAR(255) DEFAULT NULL,
  `status` ENUM('open','closed') NOT NULL DEFAULT 'open',
  `summary` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_business_day` (`tenant_id`, `outlet_id`, `business_date`),
  KEY `idx_bd_tenant_date` (`tenant_id`, `business_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Shifts and cash sessions -------------------------------------------------
CREATE TABLE IF NOT EXISTS `shifts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `username` VARCHAR(255) NOT NULL,
  `shift_date` DATE NOT NULL,
  `started_at` DATETIME NOT NULL,
  `ended_at` DATETIME DEFAULT NULL,
  `opening_float` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `expected_cash` DECIMAL(14,2) DEFAULT NULL,
  `actual_cash` DECIMAL(14,2) DEFAULT NULL,
  `variance_amount` DECIMAL(14,2) DEFAULT NULL,
  `variance_reason` VARCHAR(255) DEFAULT NULL,
  `status` ENUM('open','closed') NOT NULL DEFAULT 'open',
  `notes` VARCHAR(500) DEFAULT NULL,
  `closed_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_shift_user_date` (`tenant_id`, `username`, `shift_date`),
  KEY `idx_shift_status` (`tenant_id`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cash_sessions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `shift_id` INT DEFAULT NULL,
  `username` VARCHAR(255) NOT NULL,
  `opened_at` DATETIME NOT NULL,
  `closed_at` DATETIME DEFAULT NULL,
  `opening_float` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `expected_amount` DECIMAL(14,2) DEFAULT NULL,
  `actual_amount` DECIMAL(14,2) DEFAULT NULL,
  `variance_amount` DECIMAL(14,2) DEFAULT NULL,
  `variance_reason` VARCHAR(255) DEFAULT NULL,
  `status` ENUM('open','closed') NOT NULL DEFAULT 'open',
  `recap` JSON DEFAULT NULL,
  `closed_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cash_session_status` (`tenant_id`, `status`),
  KEY `idx_cash_session_user` (`tenant_id`, `username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cash_session_movements` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `cash_session_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `movement_type` ENUM('in','out') NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `reason` VARCHAR(255) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_csm_session` (`cash_session_id`),
  CONSTRAINT `csm_session_fk` FOREIGN KEY (`cash_session_id`) REFERENCES `cash_sessions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cash_session_balances` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `cash_session_id` INT NOT NULL,
  `payment_method_id` INT DEFAULT NULL,
  `method_title` VARCHAR(150) DEFAULT NULL,
  `opening_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `expected_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `actual_amount` DECIMAL(14,2) DEFAULT NULL,
  `variance_amount` DECIMAL(14,2) DEFAULT NULL,
  `tenant_id` INT NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_csb_session_method` (`cash_session_id`, `payment_method_id`),
  CONSTRAINT `csb_session_fk` FOREIGN KEY (`cash_session_id`) REFERENCES `cash_sessions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Extend orders / order_items / invoices ----------------------------------
ALTER TABLE `orders`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `order_type` ENUM('dine_in','takeaway','delivery','counter','drive_through') NOT NULL DEFAULT 'dine_in',
  ADD COLUMN `source` ENUM('pos','qr','waiter','online','aggregator','delivery','kiosk') NOT NULL DEFAULT 'pos',
  ADD COLUMN `notes` VARCHAR(1000) DEFAULT NULL,
  ADD COLUMN `discount_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `tip_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `rounding_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `business_date` DATE DEFAULT NULL,
  ADD COLUMN `shift_id` INT DEFAULT NULL,
  ADD COLUMN `cash_session_id` INT DEFAULT NULL,
  ADD COLUMN `is_quote` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `parent_order_id` INT DEFAULT NULL,
  ADD COLUMN `split_group_id` VARCHAR(64) DEFAULT NULL,
  ADD COLUMN `cancelled_reason` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `cancelled_by` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `completed_at` DATETIME DEFAULT NULL,
  ADD COLUMN `kitchen_status` ENUM('none','sent','partially_served','served') NOT NULL DEFAULT 'none',
  ADD COLUMN `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  MODIFY COLUMN `status` ENUM('created','confirmed','in_preparation','ready','completed','cancelled','held') NOT NULL DEFAULT 'created',
  MODIFY COLUMN `payment_status` ENUM('pending','partial','paid','refunded','cancelled') NOT NULL DEFAULT 'pending',
  ADD KEY `idx_orders_business_date` (`tenant_id`, `business_date`),
  ADD KEY `idx_orders_outlet` (`outlet_id`),
  ADD KEY `idx_orders_status` (`tenant_id`, `status`);

ALTER TABLE `order_items`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `line_discount_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `tax_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `tax_rate` DECIMAL(6,3) NOT NULL DEFAULT 0.000,
  ADD COLUMN `tax_type` VARCHAR(20) DEFAULT NULL,
  ADD COLUMN `is_complimentary` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `void_reason_id` INT DEFAULT NULL,
  ADD COLUMN `voided_by` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `voided_at` DATETIME DEFAULT NULL,
  ADD COLUMN `prepared_at` DATETIME DEFAULT NULL,
  ADD COLUMN `ready_at` DATETIME DEFAULT NULL,
  ADD COLUMN `served_at` DATETIME DEFAULT NULL,
  MODIFY COLUMN `status` ENUM('queued','created','preparing','completed','ready','served','cancelled','delivered','voided') NOT NULL DEFAULT 'created',
  MODIFY COLUMN `notes` VARCHAR(500) DEFAULT NULL,
  ADD KEY `idx_order_items_order` (`order_id`),
  ADD KEY `idx_order_items_status` (`tenant_id`, `status`);

ALTER TABLE `invoices`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `discount_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `tip_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `rounding_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `business_date` DATE DEFAULT NULL,
  ADD COLUMN `status` ENUM('open','paid','partially_paid','refunded','cancelled') NOT NULL DEFAULT 'open',
  ADD COLUMN `paid_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `split_group_id` VARCHAR(64) DEFAULT NULL,
  ADD COLUMN `parent_invoice_id` INT DEFAULT NULL,
  ADD COLUMN `notes` VARCHAR(1000) DEFAULT NULL,
  ADD COLUMN `cash_session_id` INT DEFAULT NULL,
  ADD COLUMN `shift_id` INT DEFAULT NULL,
  ADD COLUMN `bill_number` VARCHAR(32) DEFAULT NULL,
  ADD COLUMN `gstin` VARCHAR(20) DEFAULT NULL,
  ADD COLUMN `fssai_license` VARCHAR(30) DEFAULT NULL,
  ADD COLUMN `sac_code` VARCHAR(12) DEFAULT NULL,
  ADD COLUMN `customer_name` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `customer_gstin` VARCHAR(20) DEFAULT NULL,
  ADD COLUMN `is_credit_note` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  ADD KEY `idx_invoices_business_date` (`tenant_id`, `business_date`),
  ADD KEY `idx_invoices_status` (`tenant_id`, `status`);

ALTER TABLE `payment_types`
  ADD COLUMN `code` VARCHAR(50) DEFAULT NULL,
  ADD COLUMN `method_type` ENUM('cash','card','upi','netbanking','wallet','gift_card','credit','online','aggregator','other') NOT NULL DEFAULT 'cash',
  ADD COLUMN `gateway` VARCHAR(50) DEFAULT NULL,
  ADD COLUMN `is_refundable` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `sort_order` INT NOT NULL DEFAULT 100;

ALTER TABLE `customers`
  ADD COLUMN `notes` VARCHAR(500) DEFAULT NULL,
  ADD COLUMN `referral_source` VARCHAR(120) DEFAULT NULL,
  ADD COLUMN `marketing_opt_in` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `total_visits` INT NOT NULL DEFAULT 0,
  ADD COLUMN `total_spend` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `last_visit_at` DATETIME DEFAULT NULL,
  ADD COLUMN `loyalty_tier_id` INT DEFAULT NULL;

-- ============================================================================
-- 013 — Billing extension pack (agent A3).
--
-- Adds the pieces the money path needs on top of 002/005/007/009:
--   - split bills (split_groups + split_group_allocations)
--   - webhook idempotency (payment_webhook_events)
--   - per-invoice tips (invoice_tips)
--   - payment_type scope for discounts, `settled` payment status, cash-session
--     link on payments, legacy payment-type link on payment methods
--   - per-line discount allocations (order_discounts.line_allocations)
--   - place of supply on invoices, seat on order items / orders
--
-- Money convention: DECIMAL(14,2) fixed point. Services compute in integer
-- minor units (see src/utils/money.js) and convert here.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Discounts: the scope enum must accept 'payment_type'.
-- ---------------------------------------------------------------------------
ALTER TABLE `discounts`
  MODIFY COLUMN `scope` ENUM('order','item','category','table','order_type','payment_type') NOT NULL DEFAULT 'order';

-- Store the exact per-line allocation of an applied discount so the money can
-- always be taken back (removal / void) without recomputing it.
ALTER TABLE `order_discounts`
  ADD COLUMN `line_allocations` JSON DEFAULT NULL;

-- ---------------------------------------------------------------------------
-- Payments: 'settled' is a distinct state from 'captured'.
-- A payment that is only `initiated` must never be reported as settled.
-- ---------------------------------------------------------------------------
ALTER TABLE `payments`
  MODIFY COLUMN `status` ENUM('pending','initiated','authorized','captured','settled','failed','refunded','partially_refunded','cancelled') NOT NULL DEFAULT 'pending',
  ADD COLUMN `cash_session_id` INT DEFAULT NULL,
  ADD COLUMN `paid_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `settlement_reference` VARCHAR(191) DEFAULT NULL,
  ADD KEY `idx_payment_cash_session` (`tenant_id`, `cash_session_id`);

-- Link a payment method to the legacy `payment_types` row so the old reports
-- and `invoices.payment_type_id` keep working.
ALTER TABLE `payment_methods`
  ADD COLUMN `legacy_payment_type_id` INT DEFAULT NULL,
  ADD COLUMN `notes` VARCHAR(500) DEFAULT NULL;

-- ---------------------------------------------------------------------------
-- Per-invoice tips.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `invoice_tips` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `invoice_id` INT NOT NULL,
  `payment_id` INT DEFAULT NULL,
  `tip_type` ENUM('percent','amount','overpayment') NOT NULL DEFAULT 'amount',
  `tip_value` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tip_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_invoice_tips_invoice` (`tenant_id`, `invoice_id`),
  CONSTRAINT `invoice_tips_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Split bills.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `split_groups` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `parent_invoice_id` INT DEFAULT NULL,
  `parent_order_id` INT DEFAULT NULL,
  `group_key` VARCHAR(64) NOT NULL,
  `mode` ENUM('amount','equal','item','seat') NOT NULL DEFAULT 'equal',
  `total_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('created','completed','cancelled') NOT NULL DEFAULT 'created',
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_split_group_key` (`tenant_id`, `group_key`),
  KEY `idx_split_group_parent` (`tenant_id`, `parent_invoice_id`),
  CONSTRAINT `split_group_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `split_group_allocations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `split_group_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `child_invoice_id` INT DEFAULT NULL,
  `child_order_id` INT DEFAULT NULL,
  `allocated_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `allocation_type` ENUM('amount','equal','item','seat') NOT NULL DEFAULT 'equal',
  `reference` VARCHAR(191) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_split_allocation_group` (`split_group_id`),
  KEY `idx_split_allocation_invoice` (`tenant_id`, `child_invoice_id`),
  CONSTRAINT `split_allocation_group_fk` FOREIGN KEY (`split_group_id`) REFERENCES `split_groups` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Webhook idempotency: a replayed gateway event must not move money twice.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `payment_webhook_events` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `gateway` VARCHAR(50) NOT NULL,
  `event_id` VARCHAR(191) NOT NULL,
  `event_type` VARCHAR(100) DEFAULT NULL,
  `payload` JSON DEFAULT NULL,
  `status` ENUM('received','processing','processed','unmatched','failed') NOT NULL DEFAULT 'received',
  `processed_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_webhook_event` (`tenant_id`, `gateway`, `event_id`),
  KEY `idx_webhook_status` (`tenant_id`, `status`),
  CONSTRAINT `webhook_event_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Order / invoice extras used by the split-by-seat and GST modules.
-- ---------------------------------------------------------------------------
ALTER TABLE `order_items`
  ADD COLUMN `seat_number` VARCHAR(32) DEFAULT NULL,
  ADD COLUMN `bill_group` VARCHAR(64) DEFAULT NULL;

ALTER TABLE `orders`
  ADD COLUMN `seat_number` VARCHAR(32) DEFAULT NULL;

ALTER TABLE `invoices`
  ADD COLUMN `place_of_supply_state` VARCHAR(4) DEFAULT NULL,
  ADD COLUMN `is_settlement_pending` TINYINT(1) NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- Business day start hour per outlet (falls back to store_details).
-- `outlets` is created by 001 with this column already; nothing to add here.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Discount approvals: a discount that needs a manager sign-off is recorded
-- here until it is approved or rejected.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `discount_approvals` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `order_discount_id` INT DEFAULT NULL,
  `discount_id` INT DEFAULT NULL,
  `reason_id` INT DEFAULT NULL,
  `requested_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  `requested_by` VARCHAR(255) DEFAULT NULL,
  `approved_by` VARCHAR(255) DEFAULT NULL,
  `approved_at` DATETIME DEFAULT NULL,
  `rejection_reason` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_discount_approval_order` (`tenant_id`, `order_id`),
  KEY `idx_discount_approval_status` (`tenant_id`, `status`),
  CONSTRAINT `discount_approval_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

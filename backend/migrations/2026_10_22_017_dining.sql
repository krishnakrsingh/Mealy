-- ============================================================================
-- 017 — Dining operations: floors, tables, reservations, waitlist, loyalty,
--       gift cards, delivery, couriers, aggregator ingestion.
--
-- Extends the tables created by 006 / 007 with the columns the dining
-- workstream needs, and adds the few tables those workstreams require.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables: manual status override + walk-in reservation
-- ---------------------------------------------------------------------------
ALTER TABLE `store_tables`
  ADD COLUMN `status_override` VARCHAR(20) DEFAULT NULL COMMENT 'Manual status that wins over the derived one',
  ADD COLUMN `status_override_at` DATETIME DEFAULT NULL,
  ADD COLUMN `reserved_for_walkins` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Excluded from the reservable seat pool',
  ADD COLUMN `floor_sort_order` INT DEFAULT NULL,
  ADD KEY `idx_store_tables_override` (`tenant_id`, `status_override`);

-- ---------------------------------------------------------------------------
-- Reservations: prepayment + cancellation policy
-- ---------------------------------------------------------------------------
ALTER TABLE `reservations`
  ADD COLUMN `cancellation_policy` VARCHAR(500) DEFAULT NULL,
  ADD COLUMN `prepayment_status` ENUM('none','pending','paid','refunded') NOT NULL DEFAULT 'none',
  ADD COLUMN `prepaid_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `cancel_reason` VARCHAR(255) DEFAULT NULL;

-- ---------------------------------------------------------------------------
-- Waitlist: staff / public source + guest token
-- ---------------------------------------------------------------------------
ALTER TABLE `waitlist_entries`
  ADD COLUMN `source` VARCHAR(20) NOT NULL DEFAULT 'staff',
  ADD COLUMN `public_token` VARCHAR(96) DEFAULT NULL,
  ADD UNIQUE KEY `uq_waitlist_public_token` (`public_token`);

-- ---------------------------------------------------------------------------
-- Loyalty: one transaction per idempotency key (one earn per invoice)
-- ---------------------------------------------------------------------------
ALTER TABLE `loyalty_transactions`
  ADD COLUMN `idempotency_key` VARCHAR(191) DEFAULT NULL,
  ADD UNIQUE KEY `uq_loyalty_tx_idempotency` (`tenant_id`, `idempotency_key`);

-- ---------------------------------------------------------------------------
-- Gift cards: issued-by attribution
-- ---------------------------------------------------------------------------
ALTER TABLE `gift_cards`
  ADD COLUMN `issued_by` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `broken_at` DATETIME DEFAULT NULL,
  ADD COLUMN `broken_reason` VARCHAR(255) DEFAULT NULL;

-- ---------------------------------------------------------------------------
-- Delivery orders: guest token, zone, operator supply (GST s.9(5))
-- ---------------------------------------------------------------------------
ALTER TABLE `delivery_orders`
  ADD COLUMN `public_token` VARCHAR(96) DEFAULT NULL,
  ADD COLUMN `delivery_zone_id` INT DEFAULT NULL,
  ADD COLUMN `is_operator_supply` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Tax is payable by the aggregator (s.9(5))',
  ADD COLUMN `operator_gstin` VARCHAR(20) DEFAULT NULL,
  ADD COLUMN `tax_payable_by` VARCHAR(20) NOT NULL DEFAULT 'restaurant',
  ADD COLUMN `failure_reason` VARCHAR(255) DEFAULT NULL,
  ADD UNIQUE KEY `uq_delivery_public_token` (`public_token`);

-- ---------------------------------------------------------------------------
-- Couriers: contact notes
-- ---------------------------------------------------------------------------
ALTER TABLE `couriers`
  ADD COLUMN `notes` VARCHAR(500) DEFAULT NULL;

-- ---------------------------------------------------------------------------
-- Floor waiters (waiter assignment per floor)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `floor_waiters` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `floor_id` INT NOT NULL,
  `waiter_name` VARCHAR(255) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_floor_waiter` (`tenant_id`, `floor_id`, `waiter_name`),
  KEY `idx_floor_waiters_floor` (`tenant_id`, `floor_id`),
  CONSTRAINT `floor_waiter_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `floor_waiter_floor_fk` FOREIGN KEY (`floor_id`) REFERENCES `floors` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- CRM: one row per visit (the unique key makes the order.paid hook idempotent)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_visits` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `order_id` INT DEFAULT NULL,
  `invoice_id` INT DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `source` VARCHAR(32) DEFAULT NULL,
  `visited_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customer_visit` (`tenant_id`, `invoice_id`),
  KEY `idx_customer_visits_phone` (`tenant_id`, `phone`, `visited_at`),
  CONSTRAINT `customer_visit_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Aggregator webhook ledger (idempotency + audit of the raw payload)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `aggregator_webhook_events` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `integration_id` INT DEFAULT NULL,
  `provider` VARCHAR(50) NOT NULL,
  `external_order_id` VARCHAR(191) DEFAULT NULL,
  `event_id` VARCHAR(191) DEFAULT NULL,
  `payload_hash` VARCHAR(64) DEFAULT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'received',
  `delivery_order_id` INT DEFAULT NULL,
  `order_id` INT DEFAULT NULL,
  `error_message` VARCHAR(500) DEFAULT NULL,
  `received_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agg_event` (`tenant_id`, `provider`, `event_id`),
  KEY `idx_agg_event_ext` (`tenant_id`, `provider`, `external_order_id`),
  CONSTRAINT `agg_event_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

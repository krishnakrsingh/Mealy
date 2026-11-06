-- ============================================================================
-- 022 — Offline-first POS: terminal sync, conflict resolution, branch sync (B3).
--
--  * sync_terminals        — the registered POS terminals of a tenant
--  * sync_cursors          — per (tenant, scope, terminal) cursor bookkeeping
--  * sync_counters         — monotonic per-tenant sequence allocation
--  * sync_events           — the changefeed a terminal pulls after a cursor
--  * sync_operations       — idempotency ledger of the push protocol
--  * sync_conflicts        — the conflicts that were surfaced to the operator
--  * sync_order_locks      — the owner terminal of an order + its heartbeat
--  * sync_number_counters  — the number series used by `reserve-numbers`
--  * sync_number_reservations — the ranges handed out to a terminal
--  * branch_changes        — the branch -> cloud master-data changefeed
--  * branch_sync_cursors   — the per (branch, table) backfill cursor
--
-- `orders` gains the owner terminal and the sync version used by the
-- conflict rules.
--
-- MySQL 8 has no `ADD COLUMN IF NOT EXISTS`, so every DDL statement on an
-- existing table is guarded with an information_schema lookup and executed
-- through PREPARE/EXECUTE (same pattern as migration 011).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Terminals
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sync_terminals` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `terminal_id` VARCHAR(64) NOT NULL,
  `label` VARCHAR(150) DEFAULT NULL,
  `outlet_id` INT DEFAULT NULL,
  `protocol_version` SMALLINT NOT NULL DEFAULT 1,
  `schema_version` SMALLINT NOT NULL DEFAULT 1,
  `status` ENUM('active','offline','blocked') NOT NULL DEFAULT 'active',
  `last_cursor` BIGINT NOT NULL DEFAULT 0,
  `last_heartbeat_at` DATETIME DEFAULT NULL,
  `metadata` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_terminal` (`tenant_id`, `terminal_id`),
  KEY `idx_sync_terminal_tenant` (`tenant_id`, `updated_at`),
  CONSTRAINT `sync_terminal_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Cursor bookkeeping
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sync_cursors` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `scope` VARCHAR(32) NOT NULL,
  `terminal_id` VARCHAR(64) NOT NULL DEFAULT '',
  `cursor` BIGINT NOT NULL DEFAULT 0,
  `high_watermark` BIGINT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_cursor` (`tenant_id`, `scope`, `terminal_id`),
  CONSTRAINT `sync_cursor_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sync_counters` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(64) NOT NULL,
  `value` BIGINT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_counter` (`tenant_id`, `name`),
  CONSTRAINT `sync_counter_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- The changefeed a terminal pulls
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sync_events` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `cursor` BIGINT NOT NULL,
  `entity_type` VARCHAR(64) NOT NULL,
  `entity_id` VARCHAR(64) NOT NULL,
  `operation` VARCHAR(16) NOT NULL DEFAULT 'updated',
  `payload` JSON DEFAULT NULL,
  `origin_terminal_id` VARCHAR(64) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_event_cursor` (`tenant_id`, `cursor`),
  KEY `idx_sync_event_entity` (`tenant_id`, `entity_type`, `entity_id`),
  KEY `idx_sync_event_cursor` (`tenant_id`, `cursor`),
  CONSTRAINT `sync_event_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- The push ledger — one row per accepted / rejected operation
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sync_operations` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `operation_id` VARCHAR(64) NOT NULL,
  `terminal_id` VARCHAR(64) NOT NULL,
  `operation_type` VARCHAR(32) NOT NULL,
  `aggregate_type` VARCHAR(32) DEFAULT NULL,
  `aggregate_id` VARCHAR(64) DEFAULT NULL,
  `expected_version` INT DEFAULT NULL,
  `sequence_no` BIGINT DEFAULT NULL,
  `payload_hash` VARCHAR(64) DEFAULT NULL,
  `payload` JSON DEFAULT NULL,
  `status` ENUM('accepted','conflict','failed') NOT NULL DEFAULT 'accepted',
  `result` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_operation` (`tenant_id`, `operation_id`),
  KEY `idx_sync_operation_terminal` (`tenant_id`, `terminal_id`, `created_at`),
  CONSTRAINT `sync_operation_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sync_conflicts` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `operation_id` VARCHAR(64) NOT NULL,
  `terminal_id` VARCHAR(64) NOT NULL,
  `order_id` INT DEFAULT NULL,
  `code` VARCHAR(48) NOT NULL,
  `message` VARCHAR(500) NOT NULL,
  `details` JSON DEFAULT NULL,
  `resolved` TINYINT(1) NOT NULL DEFAULT 0,
  `resolution` VARCHAR(32) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `resolved_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_conflict_operation` (`tenant_id`, `operation_id`),
  KEY `idx_sync_conflict_open` (`tenant_id`, `resolved`, `created_at`),
  CONSTRAINT `sync_conflict_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- The owner terminal of an order
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sync_order_locks` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `order_id` INT NOT NULL,
  `terminal_id` VARCHAR(64) NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `heartbeat_at` DATETIME DEFAULT NULL,
  `acquired_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_order_lock` (`tenant_id`, `order_id`),
  KEY `idx_sync_order_lock_terminal` (`tenant_id`, `terminal_id`),
  CONSTRAINT `sync_order_lock_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Reserved number ranges (offline invoice / token numbering)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `sync_number_counters` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `series` VARCHAR(32) NOT NULL,
  `scope_id` VARCHAR(64) NOT NULL DEFAULT '',
  `next_value` BIGINT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_number_counter` (`tenant_id`, `series`, `scope_id`),
  CONSTRAINT `sync_number_counter_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sync_number_reservations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `reservation_id` VARCHAR(128) NOT NULL,
  `terminal_id` VARCHAR(64) NOT NULL,
  `series` VARCHAR(32) NOT NULL,
  `scope_id` VARCHAR(64) NOT NULL DEFAULT '',
  `start_no` BIGINT NOT NULL,
  `end_no` BIGINT NOT NULL,
  `status` ENUM('active','exhausted','released') NOT NULL DEFAULT 'active',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sync_reservation` (`tenant_id`, `reservation_id`),
  KEY `idx_sync_reservation_terminal` (`tenant_id`, `terminal_id`, `series`),
  CONSTRAINT `sync_reservation_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Branch -> cloud master sync
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `branch_changes` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `branch_id` INT NOT NULL,
  `table_name` VARCHAR(64) NOT NULL,
  `record_id` VARCHAR(64) NOT NULL,
  `operation` VARCHAR(16) NOT NULL DEFAULT 'updated',
  `cursor` BIGINT NOT NULL,
  `payload` JSON DEFAULT NULL,
  `source` VARCHAR(64) DEFAULT NULL,
  `source_cursor` BIGINT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_branch_change` (`tenant_id`, `branch_id`, `table_name`, `record_id`, `source_cursor`),
  KEY `idx_branch_change_cursor` (`tenant_id`, `cursor`),
  KEY `idx_branch_change_branch` (`tenant_id`, `branch_id`, `table_name`, `cursor`),
  CONSTRAINT `branch_change_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `branch_sync_cursors` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `branch_id` INT NOT NULL,
  `table_name` VARCHAR(64) NOT NULL,
  `cursor` BIGINT NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_branch_sync_cursor` (`tenant_id`, `branch_id`, `table_name`),
  CONSTRAINT `branch_sync_cursor_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- orders: the owner terminal and the sync version
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'owner_terminal_id') = 0, 'ALTER TABLE `orders` ADD COLUMN `owner_terminal_id` VARCHAR(64) DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'sync_version') = 0, 'ALTER TABLE `orders` ADD COLUMN `sync_version` INT NOT NULL DEFAULT 0', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND COLUMN_NAME = 'sync_locked_at') = 0, 'ALTER TABLE `orders` ADD COLUMN `sync_locked_at` DATETIME DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND INDEX_NAME = 'idx_orders_owner_terminal') = 0, 'ALTER TABLE `orders` ADD INDEX `idx_orders_owner_terminal` (`tenant_id`, `owner_terminal_id`)', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

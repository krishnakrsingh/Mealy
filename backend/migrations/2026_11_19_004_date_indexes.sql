-- Migration: 2026_11_19_004 — functional (generated-column) date indexes
-- ---------------------------------------------------------------------------
-- The dashboard hot path (backend/src/services/dashboard.service.js) filters
-- DATETIME columns by wrapping them in DATE(), e.g.:
--   orders      : DATE(`date`) = CURDATE()   (getTodaysOrdersCountDB,
--                 getTodaysRepeatCustomerCountDB, getOrdersByTypeDB,
--                 getCancelledOrdersCountDB, getOutletConsolidationDB)
--   order_items : DATE(`date`) = CURDATE()   (getTodaysTopSellingItemsDB,
--                 getTopModifiersDB)
--   feedbacks   : ORDER BY f.date DESC       (getRecentFeedbackDB / P042-16;
--                 also the DATE(f.date) report filters)
-- Wrapping the column makes the predicate non-sargable: the existing
-- (tenant_id) keys cannot narrow the scan down to a single day.
--
-- For each table this migration adds a STORED generated column holding
-- DATE(<date column>) plus a composite (tenant_id, <generated column>) index.
-- MySQL's optimizer matches the DATE(col) expression in the query to the
-- generated column, so the index serves the UNCHANGED dashboard queries — no
-- application-code change is required.
--
-- Generated columns are used instead of functional key parts because they are
-- supported from MySQL 5.7 / MariaDB 10.2, so an older server is skipped rather
-- than broken (functional indexes need 8.0.13+). Every statement is guarded by
-- information_schema (and a server-version check) so the migration is
-- idempotent and safe to re-run after a partial failure. Forward-only and
-- non-destructive: only additive generated columns and indexes are created.

-- Version guard: generated columns require MySQL >= 5.7 / MariaDB >= 10.2.
-- The project standard is mysql:8.4; unsupported/older servers are skipped.
SET @supports_generated = (
  (CAST(SUBSTRING_INDEX(@@version, '.', 1) AS UNSIGNED) >= 8)
  OR (CAST(SUBSTRING_INDEX(@@version, '.', 1) AS UNSIGNED) >= 10)
  OR (
       CAST(SUBSTRING_INDEX(@@version, '.', 1) AS UNSIGNED) = 5
       AND CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(@@version, '.', 2), '.', -1) AS UNSIGNED) >= 7
     )
);

-- ============================ orders =====================================
-- 1a. Generated column DATE(`date`) -> `date_day`, only when the base `date`
--     column exists and the generated column has not been added yet.
SET @s = (
  SELECT IF(
    @supports_generated
      AND (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
             AND COLUMN_NAME = 'date') = 1
      AND (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
             AND COLUMN_NAME = 'date_day') = 0,
    'ALTER TABLE `orders` ADD COLUMN `date_day` DATE GENERATED ALWAYS AS (DATE(`date`)) STORED',
    'SELECT 1'
  )
);
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- 1b. Tenant-leading composite index on the generated day value.
SET @s = (
  SELECT IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
       AND COLUMN_NAME = 'date_day') = 1
      AND (SELECT COUNT(*) FROM information_schema.STATISTICS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
             AND INDEX_NAME = 'idx_orders_tenant_date_day') = 0,
    'ALTER TABLE `orders` ADD INDEX `idx_orders_tenant_date_day` (`tenant_id`, `date_day`)',
    'SELECT 1'
  )
);
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ========================== order_items ==================================
-- 2a. Generated column DATE(`date`) -> `date_day`.
SET @s = (
  SELECT IF(
    @supports_generated
      AND (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_items'
             AND COLUMN_NAME = 'date') = 1
      AND (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_items'
             AND COLUMN_NAME = 'date_day') = 0,
    'ALTER TABLE `order_items` ADD COLUMN `date_day` DATE GENERATED ALWAYS AS (DATE(`date`)) STORED',
    'SELECT 1'
  )
);
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- 2b. Tenant-leading composite index on the generated day value.
SET @s = (
  SELECT IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_items'
       AND COLUMN_NAME = 'date_day') = 1
      AND (SELECT COUNT(*) FROM information_schema.STATISTICS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_items'
             AND INDEX_NAME = 'idx_order_items_tenant_date_day') = 0,
    'ALTER TABLE `order_items` ADD INDEX `idx_order_items_tenant_date_day` (`tenant_id`, `date_day`)',
    'SELECT 1'
  )
);
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- =========================== feedbacks ===================================
-- 3a. Generated column DATE(`date`) -> `date_day`.
SET @s = (
  SELECT IF(
    @supports_generated
      AND (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedbacks'
             AND COLUMN_NAME = 'date') = 1
      AND (SELECT COUNT(*) FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedbacks'
             AND COLUMN_NAME = 'date_day') = 0,
    'ALTER TABLE `feedbacks` ADD COLUMN `date_day` DATE GENERATED ALWAYS AS (DATE(`date`)) STORED',
    'SELECT 1'
  )
);
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- 3b. Tenant-leading composite index on the generated day value; serves both
--     DATE(f.date) filters and the recent-feedback ORDER BY f.date DESC.
SET @s = (
  SELECT IF(
    (SELECT COUNT(*) FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedbacks'
       AND COLUMN_NAME = 'date_day') = 1
      AND (SELECT COUNT(*) FROM information_schema.STATISTICS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedbacks'
             AND INDEX_NAME = 'idx_feedbacks_tenant_date_day') = 0,
    'ALTER TABLE `feedbacks` ADD INDEX `idx_feedbacks_tenant_date_day` (`tenant_id`, `date_day`)',
    'SELECT 1'
  )
);
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

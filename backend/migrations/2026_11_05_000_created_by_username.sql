-- ============================================================================
-- 037 -- Staff attribution is a username, not a user id.
--
-- 000/019 originally declared `orders.created_by`, `invoices.created_by`,
-- `inventory_logs.created_by` and `feedbacks.created_by` as `INT` with a
-- foreign key to `users.user_id`. The application has always written a
-- username into them:
--
--   * the waiter board compares `o.created_by = ?` with `req.user.username`,
--   * the reports join `users u ON u.username = o.created_by`,
--   * the commission report groups by `o.created_by AS username`,
--   * the POS checkout passes `req.user.username` when it creates the order
--     and the invoice.
--
-- The `INT` column therefore made the primary checkout fail on a real
-- database ("Incorrect integer value: 'admin' for column 'created_by'"),
-- which the stubbed unit tests could not see. It is also inconsistent with
-- the other 75 `created_by`/`approved_by` columns, which are all `VARCHAR`.
--
-- This migration converges databases that already applied the old definition.
-- On a database created from the corrected baseline (000) every statement is
-- a no-op.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- orders.created_by
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `orders` DROP FOREIGN KEY `orders_created_by_fk`',
    'SELECT 1')
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'orders'
    AND CONSTRAINT_NAME = 'orders_created_by_fk'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `orders` MODIFY COLUMN `created_by` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'orders'
    AND COLUMN_NAME = 'created_by'
    AND DATA_TYPE IN ('int', 'bigint', 'mediumint', 'smallint', 'tinyint')
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- invoices.created_by
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `invoices` DROP FOREIGN KEY `invoices_created_by_fk`',
    'SELECT 1')
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'invoices'
    AND CONSTRAINT_NAME = 'invoices_created_by_fk'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `invoices` MODIFY COLUMN `created_by` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'invoices'
    AND COLUMN_NAME = 'created_by'
    AND DATA_TYPE IN ('int', 'bigint', 'mediumint', 'smallint', 'tinyint')
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- inventory_logs.created_by
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `inventory_logs` DROP FOREIGN KEY `inventory_logs_ibfk_3`',
    'SELECT 1')
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'inventory_logs'
    AND CONSTRAINT_NAME = 'inventory_logs_ibfk_3'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `inventory_logs` MODIFY COLUMN `created_by` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'inventory_logs'
    AND COLUMN_NAME = 'created_by'
    AND DATA_TYPE IN ('int', 'bigint', 'mediumint', 'smallint', 'tinyint')
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- feedbacks.created_by (no foreign key, but the same attribution rule)
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `feedbacks` MODIFY COLUMN `created_by` VARCHAR(255) DEFAULT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'feedbacks'
    AND COLUMN_NAME = 'created_by'
    AND DATA_TYPE IN ('int', 'bigint', 'mediumint', 'smallint', 'tinyint')
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

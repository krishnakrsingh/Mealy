-- ============================================================================
-- Gift-card PIN lockout: durable attempt counters.
--
-- The service enforces a 5-failure / 15-minute lock in memory first (so the
-- protection works before this migration is applied), and mirrors failures
-- into these columns best-effort once they exist. The columns are guarded,
-- matching the repo DDL style, so re-running the migration is a no-op.
-- ============================================================================

SET @giftcard_failed_attempts_column := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `gift_cards` ADD COLUMN `failed_pin_attempts` INT NOT NULL DEFAULT 0',
    'SELECT 1')
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'gift_cards'
    AND COLUMN_NAME = 'failed_pin_attempts'
);
PREPARE giftcard_stmt FROM @giftcard_failed_attempts_column;
EXECUTE giftcard_stmt;
DEALLOCATE PREPARE giftcard_stmt;

SET @giftcard_locked_until_column := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `gift_cards` ADD COLUMN `pin_locked_until` DATETIME DEFAULT NULL',
    'SELECT 1')
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'gift_cards'
    AND COLUMN_NAME = 'pin_locked_until'
);
PREPARE giftcard_stmt FROM @giftcard_locked_until_column;
EXECUTE giftcard_stmt;
DEALLOCATE PREPARE giftcard_stmt;

SET @giftcard_locked_index := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `gift_cards` ADD KEY `idx_gift_card_pin_lock` (`tenant_id`, `pin_locked_until`)',
    'SELECT 1')
  FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'gift_cards'
    AND INDEX_NAME = 'idx_gift_card_pin_lock'
);
PREPARE giftcard_stmt FROM @giftcard_locked_index;
EXECUTE giftcard_stmt;
DEALLOCATE PREPARE giftcard_stmt;

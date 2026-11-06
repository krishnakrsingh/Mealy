-- ============================================================================
-- 039 -- job_runs.created_at gains millisecond precision.
--
-- The scheduler's duplicate-interval suppression compares the DB clock with
-- the created_at of the last successful run of a job (two instances may run
-- the same interval with unaligned timers; payment reminders must not fire
-- twice). Second precision truncation introduced up to a 999 ms error in
-- that comparison, which left a window where a second instance could run
-- the interval again sooner than `everyMs` after the first run.
-- ============================================================================

SET @sql := (
  SELECT IF(COUNT(*) = 0 OR MAX(DATETIME_PRECISION) <> 3,
    'ALTER TABLE `job_runs`
       MODIFY COLUMN `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'job_runs'
    AND COLUMN_NAME = 'created_at'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

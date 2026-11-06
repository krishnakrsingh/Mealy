-- ============================================================================
-- 038 -- Correlation ids on the audit trail and the error report (OPS-06).
--
-- One request id (`X-Request-Id`) must join the access log, the error report
-- (`client_errors`) and the audit trail (`audit_logs`), so a failed sale
-- produces a single traceable id end to end.
--
-- The baseline migrations were corrected to carry these columns for new
-- databases; this migration converges databases that already applied them.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- audit_logs.request_id
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `audit_logs`
       ADD COLUMN `request_id` VARCHAR(64) DEFAULT NULL AFTER `user_agent`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'audit_logs'
    AND COLUMN_NAME = 'request_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `audit_logs` ADD KEY `idx_audit_request_id` (`request_id`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'audit_logs'
    AND INDEX_NAME = 'idx_audit_request_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- client_errors.request_id
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `client_errors`
       ADD COLUMN `request_id` VARCHAR(64) DEFAULT NULL AFTER `created_at`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'client_errors'
    AND COLUMN_NAME = 'request_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `client_errors` ADD KEY `idx_client_errors_request_id` (`request_id`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'client_errors'
    AND INDEX_NAME = 'idx_client_errors_request_id'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- job_runs.status learns 'watchdog'
-- ---------------------------------------------------------------------------
SET @sql := (
  SELECT IF(COUNT(*) = 1 AND MAX(COLUMN_TYPE) NOT LIKE '%watchdog%',
    'ALTER TABLE `job_runs` MODIFY COLUMN `status` ENUM(''success'',''failed'',''skipped'',''watchdog'') NOT NULL',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'job_runs'
    AND COLUMN_NAME = 'status'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

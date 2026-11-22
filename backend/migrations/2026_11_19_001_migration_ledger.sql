-- ============================================================================
-- Migration ledger hardening (P031-05/06, P093-03).
--
-- Adds a content checksum to the migration ledger so the runner can detect an
-- applied migration file that was edited after it had been applied. The change
-- is purely additive: one new nullable column, guarded so re-running the file
-- against a database that already has it is a no-op. Nothing is dropped,
-- renamed or rewritten — forward-only, no destructive DDL.
--
-- The runner also bootstraps this column with the same idempotent guard
-- (src/db/migrate.js), so a fresh database has it from the start and a legacy
-- database converges either way. On such databases the guard below is a no-op.
-- ============================================================================

SET @migration_ledger_checksum := (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `schema_migrations`
       ADD COLUMN `checksum` CHAR(64) NULL DEFAULT NULL AFTER `filename`',
    'SELECT 1')
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'schema_migrations'
    AND COLUMN_NAME = 'checksum'
);
PREPARE migration_ledger_stmt FROM @migration_ledger_checksum;
EXECUTE migration_ledger_stmt;
DEALLOCATE PREPARE migration_ledger_stmt;

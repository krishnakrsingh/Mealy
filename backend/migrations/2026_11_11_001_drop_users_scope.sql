-- Migration: Drop deprecated users.scope column after complete RBAC consolidation
-- Runtime dependencies on users.scope have been fully replaced with relational
-- role-permission tables (roles, permissions, role_permissions, user_roles, user_permissions).
--
-- ONE-WAY MIGRATION / ROLLBACK GATE
-- ---------------------------------
-- MySQL DDL implicitly commits, and this repository's migration runner
-- (src/db/migrate.js) is forward-only: there is no down/rollback file mechanism.
-- Dropping a column is therefore irreversible on its own. To make a bad deploy
-- recoverable WITHOUT a full database restore, this migration first copies the
-- existing values into `users_scope_backup`, then drops the column only if it
-- still exists (so a re-run is a safe no-op).
--
-- Before applying to production: run this against a staging snapshot of the
-- production database and verify that the relational RBAC tables hold the
-- authoritative permissions for every user.
--
-- Rollback (only if the deploy must be reverted; run manually):
--   ALTER TABLE `users` ADD COLUMN `scope` varchar(2000) DEFAULT NULL;
--   UPDATE `users` u JOIN `users_scope_backup` b ON b.`user_id` = u.`user_id`
--      SET u.`scope` = b.`scope`;
-- Once the deploy is confirmed stable, `users_scope_backup` may be dropped.

-- 1. Preserve the current scope values before the irreversible drop.
CREATE TABLE IF NOT EXISTS `users_scope_backup` (
  `user_id` INT NOT NULL,
  `tenant_id` INT DEFAULT NULL,
  `scope` varchar(2000) DEFAULT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Copy the values into the backup, but only while the source column still
--    exists, so re-running after the drop cannot fail on a missing column.
SET @sql := (
  SELECT IF(COUNT(*) = 1,
    'INSERT INTO `users_scope_backup` (`user_id`, `tenant_id`, `scope`) SELECT `user_id`, `tenant_id`, `scope` FROM `users` ON DUPLICATE KEY UPDATE `scope` = VALUES(`scope`), `tenant_id` = VALUES(`tenant_id`)',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'scope'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3. Drop the column only if it still exists (no-op on an already-migrated DB).
SET @sql := (
  SELECT IF(COUNT(*) = 1,
    'ALTER TABLE `users` DROP COLUMN `scope`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'scope'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

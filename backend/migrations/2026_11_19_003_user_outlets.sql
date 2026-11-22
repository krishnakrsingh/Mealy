-- ============================================================================
-- User -> outlet assignments (P069-06 outlet scoping).
--
-- Backs the controller's outlet-scoped write guard: a non-owner staff member
-- may only write to an outlet they are assigned to. Tenant owners always pass
-- the guard and are seeded here so a freshly migrated database has a
-- consistent membership baseline.
--
-- Forward-only and guarded: CREATE TABLE IF NOT EXISTS plus INSERT IGNORE ...
-- SELECT make re-running this file a safe no-op. Nothing is dropped, renamed
-- or rewritten.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `user_outlets` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `username` VARCHAR(255) NOT NULL,
  `outlet_id` INT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_outlet` (`tenant_id`, `username`, `outlet_id`),
  KEY `idx_user_outlets_outlet` (`tenant_id`, `outlet_id`),
  CONSTRAINT `uo_user_fk` FOREIGN KEY (`tenant_id`, `username`)
    REFERENCES `users` (`tenant_id`, `username`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `uo_outlet_fk` FOREIGN KEY (`outlet_id`)
    REFERENCES `outlets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed-from-owner: give every owner-level role an assignment to every outlet
-- in its tenant. INSERT IGNORE keeps this idempotent and tolerates a row that
-- was added manually between the CREATE and the seed.
INSERT IGNORE INTO `user_outlets` (`tenant_id`, `username`, `outlet_id`)
SELECT ur.`tenant_id`, ur.`username`, o.`id`
  FROM `user_roles` ur
  JOIN `roles` r
    ON r.`id` = ur.`role_id` AND r.`tenant_id` = ur.`tenant_id`
  JOIN `outlets` o
    ON o.`tenant_id` = ur.`tenant_id`
 WHERE r.`is_active` = 1
   AND (r.`slug` = 'owner' OR r.`level` >= 100);

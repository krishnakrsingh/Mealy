-- ============================================================================
-- 024 — Import / export framework, file manager and tenant data lifecycle.
--
--   * `files`        — the tenant scoped attachment store (versioned, tagged)
--   * `import_jobs`  — the asynchronous import queue with its progress
--   * `tenants`      — the archive flag of a tenant
-- ============================================================================

-- Tenant attachments ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS `files` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `folder` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Logical folder, "" is the root',
  `name` VARCHAR(255) NOT NULL COMMENT 'Logical file name (the version key)',
  `mime` VARCHAR(160) DEFAULT NULL,
  `size` BIGINT NOT NULL DEFAULT 0 COMMENT 'Size in bytes',
  `storage_key` VARCHAR(500) NOT NULL COMMENT 'Path relative to the storage root',
  `checksum` CHAR(64) DEFAULT NULL COMMENT 'SHA-256 of the content',
  `tags` VARCHAR(500) DEFAULT NULL COMMENT 'Comma separated tags',
  `starred` TINYINT(1) NOT NULL DEFAULT 0,
  `version` INT NOT NULL DEFAULT 1 COMMENT 'Version of the logical file',
  `uploaded_by` VARCHAR(255) DEFAULT NULL,
  `deleted_at` DATETIME DEFAULT NULL COMMENT 'Soft delete marker',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_file_version` (`tenant_id`, `folder`, `name`, `version`),
  KEY `idx_files_folder` (`tenant_id`, `folder`, `deleted_at`),
  KEY `idx_files_name` (`tenant_id`, `name`),
  KEY `idx_files_tag` (`tenant_id`, `tags`),
  CONSTRAINT `file_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Asynchronous import jobs ---------------------------------------------------
CREATE TABLE IF NOT EXISTS `import_jobs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `entity` VARCHAR(64) NOT NULL COMMENT 'The registry key of the imported entity',
  `mode` ENUM('create','update','upsert') NOT NULL DEFAULT 'upsert',
  `status` ENUM('pending','running','succeeded','failed','cancelled') NOT NULL DEFAULT 'pending',
  `file_name` VARCHAR(255) DEFAULT NULL,
  `total_rows` INT NOT NULL DEFAULT 0,
  `processed_rows` INT NOT NULL DEFAULT 0,
  `created_rows` INT NOT NULL DEFAULT 0,
  `updated_rows` INT NOT NULL DEFAULT 0,
  `skipped_rows` INT NOT NULL DEFAULT 0,
  `error_rows` INT NOT NULL DEFAULT 0,
  `payload` MEDIUMTEXT DEFAULT NULL COMMENT 'The parsed source and the column mapping',
  `error` VARCHAR(1000) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `started_at` DATETIME DEFAULT NULL,
  `finished_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_import_jobs_tenant` (`tenant_id`, `status`, `id`),
  KEY `idx_import_jobs_status` (`status`, `id`),
  CONSTRAINT `import_job_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tenant archive -------------------------------------------------------------
ALTER TABLE `tenants`
  ADD COLUMN `is_archived` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `archived_at` DATETIME DEFAULT NULL,
  ADD KEY `idx_tenants_archived` (`is_archived`);

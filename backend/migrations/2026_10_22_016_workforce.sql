-- ============================================================================
-- 016 — Workforce extension (A6).
--
-- The core workforce tables live in 005. This migration adds the pieces the
-- workforce module needs on top of them:
--
--  * employees.position_id           — structured link to `positions`
--  * workforce_settings              — tenant level rules (grace, max hours,
--                                      overtime threshold, weekly working days)
--  * attendance_adjustments          — audit trail of every manual correction
--  * leave_ledger                    — accrual / usage / carry-forward ledger
--  * venue_clockin_secrets           — HMAC secret backing the venue clock-in QR
--  * payroll_adjustments             — manual bonus / deduction lines
--  * payroll_runs.currency           — the currency the run was computed in
--  * payroll_slips.basic_amount/pay_type/pay_rate — the itemised basic pay
--
-- MySQL 8 has no `ADD COLUMN IF NOT EXISTS`, so every column change is guarded
-- with an information_schema lookup and executed through PREPARE/EXECUTE.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- employees.position_id
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND COLUMN_NAME = 'position_id') = 0, 'ALTER TABLE `employees` ADD COLUMN `position_id` INT DEFAULT NULL', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'employees' AND INDEX_NAME = 'idx_employee_position') = 0, 'ALTER TABLE `employees` ADD INDEX `idx_employee_position` (`tenant_id`, `position_id`)', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'employee_position_fk') = 0, 'ALTER TABLE `employees` ADD CONSTRAINT `employee_position_fk` FOREIGN KEY (`position_id`) REFERENCES `positions` (`id`) ON DELETE SET NULL ON UPDATE CASCADE', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- payroll_runs.currency
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_runs' AND COLUMN_NAME = 'currency') = 0, 'ALTER TABLE `payroll_runs` ADD COLUMN `currency` VARCHAR(8) NOT NULL DEFAULT ''INR''', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- payroll_slips itemisation columns
-- ---------------------------------------------------------------------------
SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_slips' AND COLUMN_NAME = 'basic_amount') = 0, 'ALTER TABLE `payroll_slips` ADD COLUMN `basic_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_slips' AND COLUMN_NAME = 'pay_type') = 0, 'ALTER TABLE `payroll_slips` ADD COLUMN `pay_type` VARCHAR(24) NOT NULL DEFAULT ''hourly''', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

SET @s = (SELECT IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payroll_slips' AND COLUMN_NAME = 'pay_rate') = 0, 'ALTER TABLE `payroll_slips` ADD COLUMN `pay_rate` DECIMAL(14,2) NOT NULL DEFAULT 0.00', 'SELECT 1'));
PREPARE st FROM @s;
EXECUTE st;
DEALLOCATE PREPARE st;

-- ---------------------------------------------------------------------------
-- workforce_settings — the tenant level roster / attendance rules
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `workforce_settings` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `default_grace_minutes` INT NOT NULL DEFAULT 10,
  `default_break_minutes` INT NOT NULL DEFAULT 60,
  `max_daily_minutes` INT NOT NULL DEFAULT 720,
  `max_weekly_minutes` INT NOT NULL DEFAULT 3600,
  `overtime_threshold_minutes` INT NOT NULL DEFAULT 480,
  `weekly_working_days` INT NOT NULL DEFAULT 6,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_workforce_settings_tenant` (`tenant_id`),
  CONSTRAINT `workforce_settings_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- attendance_adjustments — the audit trail of every manual correction
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `attendance_adjustments` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `attendance_entry_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `field_name` VARCHAR(64) NOT NULL,
  `old_value` VARCHAR(255) DEFAULT NULL,
  `new_value` VARCHAR(255) DEFAULT NULL,
  `reason` VARCHAR(500) DEFAULT NULL,
  `adjusted_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_attendance_adjustments_entry` (`tenant_id`, `attendance_entry_id`),
  CONSTRAINT `attendance_adjustment_entry_fk` FOREIGN KEY (`attendance_entry_id`) REFERENCES `attendance_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- leave_ledger — entitlement, carry forward and usage of leave
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `leave_ledger` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `leave_type_id` INT NOT NULL,
  `leave_request_id` INT DEFAULT NULL,
  `year` INT NOT NULL,
  `entry_type` ENUM('accrual','carry_forward','usage','reversal','adjustment') NOT NULL DEFAULT 'accrual',
  `days` DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  `balance_after` DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  `note` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_leave_ledger_employee` (`tenant_id`, `employee_id`, `year`),
  KEY `idx_leave_ledger_request` (`leave_request_id`),
  CONSTRAINT `leave_ledger_employee_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `leave_ledger_type_fk` FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- venue_clockin_secrets — HMAC secret behind the venue clock-in QR code
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `venue_clockin_secrets` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `label` VARCHAR(120) DEFAULT NULL,
  `secret_encrypted` TEXT NOT NULL COMMENT 'AES-256-GCM envelope of the raw secret',
  `secret_hash` CHAR(64) NOT NULL COMMENT 'sha256 of the raw secret, for lookups',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `revoked_at` DATETIME DEFAULT NULL,
  `expires_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_venue_secret_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `venue_clockin_secret_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- payroll_adjustments — manual bonus / deduction lines on a payslip
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `payroll_adjustments` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `payroll_run_id` INT NOT NULL,
  `payroll_slip_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `kind` ENUM('bonus','deduction') NOT NULL DEFAULT 'bonus',
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `note` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_payroll_adjustments_slip` (`tenant_id`, `payroll_slip_id`),
  CONSTRAINT `payroll_adjustment_slip_fk` FOREIGN KEY (`payroll_slip_id`) REFERENCES `payroll_slips` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

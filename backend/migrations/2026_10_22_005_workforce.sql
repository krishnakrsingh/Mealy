-- ============================================================================
-- 005 — Workforce: employees, attendance, scheduling, leave, payroll.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `employees` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `username` VARCHAR(255) DEFAULT NULL COMMENT 'Linked users.username when the staff member has a login',
  `employee_code` VARCHAR(50) DEFAULT NULL,
  `full_name` VARCHAR(200) NOT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `designation` VARCHAR(120) DEFAULT NULL,
  `department_id` INT DEFAULT NULL,
  `employment_type` ENUM('full_time','part_time','contract','intern','probation','seasonal') NOT NULL DEFAULT 'full_time',
  `status` ENUM('active','on_leave','suspended','terminated','resigned') NOT NULL DEFAULT 'active',
  `date_joined` DATE DEFAULT NULL,
  `date_left` DATE DEFAULT NULL,
  `hourly_rate` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `monthly_salary` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_employee_tenant_code` (`tenant_id`, `employee_code`),
  KEY `idx_employee_tenant` (`tenant_id`, `status`),
  KEY `idx_employee_username` (`username`),
  CONSTRAINT `employee_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `departments` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `cost_center` VARCHAR(50) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `department_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `positions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `department_id` INT DEFAULT NULL,
  `default_hourly_rate` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_position_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `position_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cost_centers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `code` VARCHAR(50) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cost_center_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `cost_center_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `shift_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `start_time` TIME NOT NULL,
  `end_time` TIME NOT NULL,
  `break_minutes` INT NOT NULL DEFAULT 0,
  `grace_minutes` INT NOT NULL DEFAULT 10,
  `color` VARCHAR(16) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_shift_template_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `shift_template_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `employee_shifts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `shift_date` DATE NOT NULL,
  `shift_template_id` INT DEFAULT NULL,
  `start_time` TIME NOT NULL,
  `end_time` TIME NOT NULL,
  `break_minutes` INT NOT NULL DEFAULT 0,
  `role` VARCHAR(64) DEFAULT NULL,
  `status` ENUM('scheduled','confirmed','swapped','completed','absent') NOT NULL DEFAULT 'scheduled',
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_employee_shift` (`employee_id`, `shift_date`, `start_time`),
  KEY `idx_employee_shifts_date` (`tenant_id`, `shift_date`),
  CONSTRAINT `employee_shift_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `attendance_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `attendance_date` DATE NOT NULL,
  `clock_in_at` DATETIME DEFAULT NULL,
  `clock_out_at` DATETIME DEFAULT NULL,
  `scheduled_start` TIME DEFAULT NULL,
  `scheduled_end` TIME DEFAULT NULL,
  `worked_minutes` INT NOT NULL DEFAULT 0,
  `break_minutes` INT NOT NULL DEFAULT 0,
  `overtime_minutes` INT NOT NULL DEFAULT 0,
  `late_minutes` INT NOT NULL DEFAULT 0,
  `early_leave_minutes` INT NOT NULL DEFAULT 0,
  `status` ENUM('present','absent','late','half_day','leave','holiday','week_off') NOT NULL DEFAULT 'present',
  `clock_in_method` ENUM('app','qr','manual','auto') NOT NULL DEFAULT 'app',
  `clock_in_ip` VARCHAR(64) DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `adjusted_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attendance_employee_date` (`employee_id`, `attendance_date`),
  KEY `idx_attendance_tenant_date` (`tenant_id`, `attendance_date`),
  CONSTRAINT `attendance_employee_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `attendance_breaks` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `attendance_entry_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `break_start` DATETIME NOT NULL,
  `break_end` DATETIME DEFAULT NULL,
  `break_type` ENUM('meal','rest','other') NOT NULL DEFAULT 'meal',
  PRIMARY KEY (`id`),
  KEY `idx_attendance_breaks_entry` (`attendance_entry_id`),
  CONSTRAINT `att_break_fk` FOREIGN KEY (`attendance_entry_id`) REFERENCES `attendance_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leave_types` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `is_paid` TINYINT(1) NOT NULL DEFAULT 1,
  `annual_quota` DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  `max_consecutive_days` INT DEFAULT NULL,
  `carry_forward` TINYINT(1) NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_leave_type_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `leave_type_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leave_requests` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `leave_type_id` INT NOT NULL,
  `from_date` DATE NOT NULL,
  `to_date` DATE NOT NULL,
  `days` DECIMAL(8,2) NOT NULL DEFAULT 1.00,
  `reason` VARCHAR(500) DEFAULT NULL,
  `status` ENUM('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
  `reviewed_by` VARCHAR(255) DEFAULT NULL,
  `reviewed_at` DATETIME DEFAULT NULL,
  `review_note` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_leave_employee` (`employee_id`, `from_date`),
  KEY `idx_leave_status` (`tenant_id`, `status`),
  CONSTRAINT `leave_request_employee_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `leave_request_type_fk` FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leave_balances` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `leave_type_id` INT NOT NULL,
  `year` INT NOT NULL,
  `entitled` DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  `used` DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  `carried_forward` DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_leave_balance` (`employee_id`, `leave_type_id`, `year`),
  CONSTRAINT `leave_balance_employee_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `public_holidays` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `holiday_date` DATE NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `is_optional` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_holiday_tenant_date` (`tenant_id`, `holiday_date`),
  CONSTRAINT `holiday_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pay_profiles` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `employee_id` INT DEFAULT NULL,
  `name` VARCHAR(150) NOT NULL,
  `pay_type` ENUM('hourly','daily','monthly','weekly','per_shift','per_cover','commission') NOT NULL DEFAULT 'hourly',
  `rate` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `overtime_multiplier` DECIMAL(6,3) NOT NULL DEFAULT 1.500,
  `working_days_per_month` DECIMAL(5,2) NOT NULL DEFAULT 26.00,
  `working_hours_per_day` DECIMAL(4,2) NOT NULL DEFAULT 8.00,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pay_profile_employee` (`employee_id`),
  CONSTRAINT `pay_profile_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payroll_runs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `status` ENUM('draft','processing','completed','cancelled') NOT NULL DEFAULT 'draft',
  `employee_count` INT NOT NULL DEFAULT 0,
  `gross_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `deduction_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `net_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `processed_by` VARCHAR(255) DEFAULT NULL,
  `processed_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_payroll_run_period` (`tenant_id`, `period_start`, `period_end`),
  CONSTRAINT `payroll_run_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payroll_slips` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `payroll_run_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  `worked_minutes` INT NOT NULL DEFAULT 0,
  `overtime_minutes` INT NOT NULL DEFAULT 0,
  `pay_days` DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  `gross_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `overtime_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `bonus_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tip_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `deduction_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `net_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `breakdown` JSON DEFAULT NULL,
  `status` ENUM('draft','approved','paid') NOT NULL DEFAULT 'draft',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payroll_slip` (`payroll_run_id`, `employee_id`),
  CONSTRAINT `payroll_slip_run_fk` FOREIGN KEY (`payroll_run_id`) REFERENCES `payroll_runs` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tip_distributions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `shift_id` INT DEFAULT NULL,
  `business_date` DATE NOT NULL,
  `tip_pool_total` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `status` ENUM('draft','approved','paid') NOT NULL DEFAULT 'draft',
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tip_dist_date` (`tenant_id`, `business_date`),
  CONSTRAINT `tip_dist_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tip_distribution_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tip_distribution_id` INT NOT NULL,
  `employee_id` INT NOT NULL,
  `username` VARCHAR(255) DEFAULT NULL,
  `tenant_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `weight` DECIMAL(6,3) NOT NULL DEFAULT 1.000,
  `paid_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tip_entry` (`tip_distribution_id`, `employee_id`),
  CONSTRAINT `tip_entry_fk` FOREIGN KEY (`tip_distribution_id`) REFERENCES `tip_distributions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

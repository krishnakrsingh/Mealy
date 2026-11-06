-- ============================================================================
-- 020 — Accounting & finance: chart of accounts, journal entries, general
--       ledger, payment entries (AR/AP), bank reconciliation, budgets,
--       fiscal periods & closing, recurring journals, the auto-posting
--       engine, expenses and the customer credit ledger.
--
-- Money convention: all monetary columns are DECIMAL(14,2) fixed-point.
-- Services must do arithmetic in integer minor units (see src/utils/money.js)
-- and only convert at the persistence boundary.
--
-- Every table is tenant owned and carries a `tenant_id` FK to `tenants(id)`.
-- ============================================================================

-- ---------------------------------------------------------------- Chart of accounts
CREATE TABLE IF NOT EXISTS `chart_of_accounts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `code` VARCHAR(32) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `account_type` VARCHAR(40) NOT NULL COMMENT 'one of the 17 account types',
  `root_type` ENUM('Asset','Liability','Equity','Income','Expense') NOT NULL,
  `parent_id` INT DEFAULT NULL,
  `is_group` TINYINT(1) NOT NULL DEFAULT 0,
  `is_postable` TINYINT(1) NOT NULL DEFAULT 1,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `opening_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `description` VARCHAR(500) DEFAULT NULL,
  `system_key` VARCHAR(64) DEFAULT NULL COMMENT 'stable logical key used by the posting engine',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_coa_tenant_code` (`tenant_id`, `code`),
  KEY `idx_coa_tenant_parent` (`tenant_id`, `parent_id`),
  KEY `idx_coa_tenant_type` (`tenant_id`, `account_type`),
  KEY `idx_coa_system_key` (`tenant_id`, `system_key`),
  CONSTRAINT `coa_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Journal entries
CREATE TABLE IF NOT EXISTS `journal_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `entry_no` VARCHAR(32) NOT NULL,
  `entry_date` DATE NOT NULL,
  `memo` VARCHAR(500) DEFAULT NULL,
  `reference` VARCHAR(191) DEFAULT NULL,
  `status` ENUM('draft','submitted','posted','cancelled') NOT NULL DEFAULT 'draft',
  `fiscal_year_id` INT DEFAULT NULL,
  `period` VARCHAR(16) DEFAULT NULL COMMENT 'YYYY-MM of the entry date',
  `total_debit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `total_credit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `source_type` VARCHAR(64) DEFAULT NULL COMMENT 'manual|order.paid|payment.captured|...',
  `source_id` VARCHAR(191) DEFAULT NULL,
  `source_event_key` VARCHAR(191) DEFAULT NULL COMMENT 'idempotency key of the source domain event',
  `reversal_of_id` INT DEFAULT NULL,
  `attachment` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `submitted_by` VARCHAR(255) DEFAULT NULL,
  `submitted_at` DATETIME DEFAULT NULL,
  `posted_by` VARCHAR(255) DEFAULT NULL,
  `posted_at` DATETIME DEFAULT NULL,
  `cancelled_by` VARCHAR(255) DEFAULT NULL,
  `cancelled_at` DATETIME DEFAULT NULL,
  `cancel_reason` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_je_tenant_no` (`tenant_id`, `entry_no`),
  UNIQUE KEY `uq_je_source_event` (`tenant_id`, `source_event_key`),
  KEY `idx_je_tenant_status` (`tenant_id`, `status`),
  KEY `idx_je_tenant_date` (`tenant_id`, `entry_date`),
  KEY `idx_je_period` (`tenant_id`, `period`),
  CONSTRAINT `je_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `journal_entry_lines` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `journal_entry_id` INT NOT NULL,
  `line_no` INT NOT NULL DEFAULT 1,
  `account_id` INT NOT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `debit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `credit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tax_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tax_code` VARCHAR(32) DEFAULT NULL,
  `outlet_id` INT DEFAULT NULL,
  `party_type` VARCHAR(32) DEFAULT NULL COMMENT 'customer|supplier|employee|account',
  `party_id` INT DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_jel_entry` (`journal_entry_id`),
  KEY `idx_jel_account` (`tenant_id`, `account_id`),
  KEY `idx_jel_party` (`tenant_id`, `party_type`, `party_id`),
  CONSTRAINT `jel_entry_fk` FOREIGN KEY (`journal_entry_id`) REFERENCES `journal_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `jel_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- General ledger
CREATE TABLE IF NOT EXISTS `gl_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `journal_entry_id` INT NOT NULL,
  `journal_line_id` INT NOT NULL,
  `account_id` INT NOT NULL,
  `entry_date` DATE NOT NULL,
  `fiscal_year_id` INT DEFAULT NULL,
  `period` VARCHAR(16) DEFAULT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `memo` VARCHAR(500) DEFAULT NULL,
  `reference` VARCHAR(191) DEFAULT NULL,
  `debit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `credit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `running_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `outlet_id` INT DEFAULT NULL,
  `party_type` VARCHAR(32) DEFAULT NULL,
  `party_id` INT DEFAULT NULL,
  `source_type` VARCHAR(64) DEFAULT NULL,
  `source_id` VARCHAR(191) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_gl_line` (`journal_line_id`),
  KEY `idx_gl_account_date` (`tenant_id`, `account_id`, `entry_date`),
  KEY `idx_gl_tenant_date` (`tenant_id`, `entry_date`),
  KEY `idx_gl_entry` (`journal_entry_id`),
  KEY `idx_gl_period` (`tenant_id`, `period`),
  CONSTRAINT `gl_entry_fk` FOREIGN KEY (`journal_entry_id`) REFERENCES `journal_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `gl_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Payment entries (AR / AP)
CREATE TABLE IF NOT EXISTS `payment_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `entry_no` VARCHAR(32) NOT NULL,
  `entry_date` DATE NOT NULL,
  `entry_type` ENUM('receive','pay','transfer') NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `account_id` INT NOT NULL COMMENT 'cash / bank / ledger account the money lands in',
  `counter_account_id` INT DEFAULT NULL COMMENT 'the other side of a transfer',
  `party_type` VARCHAR(32) DEFAULT NULL COMMENT 'customer|supplier',
  `party_id` INT DEFAULT NULL,
  `party_name` VARCHAR(191) DEFAULT NULL,
  `status` ENUM('draft','posted','cancelled') NOT NULL DEFAULT 'posted',
  `reference` VARCHAR(191) DEFAULT NULL,
  `memo` VARCHAR(500) DEFAULT NULL,
  `bank_account_id` INT DEFAULT NULL,
  `source_type` VARCHAR(64) DEFAULT NULL,
  `source_id` VARCHAR(191) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pe_tenant_no` (`tenant_id`, `entry_no`),
  KEY `idx_pe_tenant_date` (`tenant_id`, `entry_date`),
  KEY `idx_pe_party` (`tenant_id`, `party_type`, `party_id`),
  KEY `idx_pe_account` (`tenant_id`, `account_id`),
  CONSTRAINT `pe_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payment_entry_references` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `payment_entry_id` INT NOT NULL,
  `reference_type` VARCHAR(40) NOT NULL COMMENT 'invoice|purchase_receipt|bill',
  `reference_id` INT NOT NULL,
  `reference_no` VARCHAR(64) DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `due_date` DATE DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_per_entry` (`payment_entry_id`),
  KEY `idx_per_reference` (`tenant_id`, `reference_type`, `reference_id`),
  CONSTRAINT `per_entry_fk` FOREIGN KEY (`payment_entry_id`) REFERENCES `payment_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `per_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payment_allocations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `payment_entry_id` INT NOT NULL,
  `reference_type` VARCHAR(40) NOT NULL,
  `reference_id` INT NOT NULL,
  `reference_no` VARCHAR(64) DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `allocated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pa_entry` (`payment_entry_id`),
  KEY `idx_pa_reference` (`tenant_id`, `reference_type`, `reference_id`),
  CONSTRAINT `pa_entry_fk` FOREIGN KEY (`payment_entry_id`) REFERENCES `payment_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pa_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `payment_entry_deductions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `payment_entry_id` INT NOT NULL,
  `account_id` INT NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `description` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ped_entry` (`payment_entry_id`),
  CONSTRAINT `ped_entry_fk` FOREIGN KEY (`payment_entry_id`) REFERENCES `payment_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ped_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Bank reconciliation
CREATE TABLE IF NOT EXISTS `bank_accounts` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `account_id` INT NOT NULL COMMENT 'chart of accounts id of the ledger account',
  `bank_name` VARCHAR(150) DEFAULT NULL,
  `account_number` VARCHAR(64) DEFAULT NULL,
  `ifsc` VARCHAR(20) DEFAULT NULL,
  `branch` VARCHAR(150) DEFAULT NULL,
  `currency` VARCHAR(10) NOT NULL DEFAULT 'INR',
  `opening_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `opening_date` DATE DEFAULT NULL,
  `current_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ba_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `ba_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bank_transactions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `bank_account_id` INT NOT NULL,
  `transaction_date` DATE NOT NULL,
  `value_date` DATE DEFAULT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `reference` VARCHAR(191) DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00 COMMENT 'signed: negative = money out',
  `transaction_type` ENUM('debit','credit') NOT NULL DEFAULT 'credit',
  `balance` DECIMAL(14,2) DEFAULT NULL,
  `status` ENUM('unmatched','matched','reconciled') NOT NULL DEFAULT 'unmatched',
  `matched_journal_entry_id` INT DEFAULT NULL,
  `matched_payment_entry_id` INT DEFAULT NULL,
  `import_batch_id` INT DEFAULT NULL,
  `source` ENUM('manual','csv') NOT NULL DEFAULT 'manual',
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bt_account_date` (`tenant_id`, `bank_account_id`, `transaction_date`),
  KEY `idx_bt_status` (`tenant_id`, `status`),
  KEY `idx_bt_batch` (`import_batch_id`),
  CONSTRAINT `bt_account_fk` FOREIGN KEY (`bank_account_id`) REFERENCES `bank_accounts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bank_statement_imports` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `bank_account_id` INT NOT NULL,
  `file_name` VARCHAR(255) DEFAULT NULL,
  `column_mapping` JSON DEFAULT NULL,
  `imported_count` INT NOT NULL DEFAULT 0,
  `matched_count` INT NOT NULL DEFAULT 0,
  `status` ENUM('completed','failed') NOT NULL DEFAULT 'completed',
  `imported_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bsi_tenant` (`tenant_id`, `bank_account_id`),
  CONSTRAINT `bsi_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Budgets
CREATE TABLE IF NOT EXISTS `budgets` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `fiscal_year_id` INT DEFAULT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `department_id` INT DEFAULT NULL,
  `status` ENUM('draft','active','closed') NOT NULL DEFAULT 'active',
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_budget_tenant_period` (`tenant_id`, `period_start`, `period_end`),
  CONSTRAINT `budget_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `budget_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `budget_id` INT NOT NULL,
  `account_id` INT NOT NULL,
  `planned_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `control_action` ENUM('warn','stop','ignore') NOT NULL DEFAULT 'warn',
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bi_budget` (`budget_id`),
  KEY `idx_bi_account` (`tenant_id`, `account_id`),
  CONSTRAINT `bi_budget_fk` FOREIGN KEY (`budget_id`) REFERENCES `budgets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bi_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Fiscal periods & closing
CREATE TABLE IF NOT EXISTS `accounting_periods` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `fiscal_year_id` INT DEFAULT NULL,
  `name` VARCHAR(64) NOT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `status` ENUM('open','locked','closed') NOT NULL DEFAULT 'open',
  `close_entry_id` INT DEFAULT NULL COMMENT 'the close voucher (journal entry)',
  `closed_by` VARCHAR(255) DEFAULT NULL,
  `closed_at` DATETIME DEFAULT NULL,
  `notes` VARCHAR(500) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ap_tenant_name` (`tenant_id`, `name`),
  KEY `idx_ap_range` (`tenant_id`, `period_start`, `period_end`),
  CONSTRAINT `ap_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `opening_balances` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `fiscal_year_id` INT NOT NULL,
  `account_id` INT NOT NULL,
  `opening_balance` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `opening_date` DATE NOT NULL,
  `reference` VARCHAR(191) DEFAULT NULL,
  `memo` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ob_account` (`tenant_id`, `fiscal_year_id`, `account_id`),
  KEY `idx_ob_tenant` (`tenant_id`, `fiscal_year_id`),
  CONSTRAINT `ob_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Recurring journals
CREATE TABLE IF NOT EXISTS `recurring_journal_templates` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `memo` VARCHAR(500) DEFAULT NULL,
  `reference` VARCHAR(191) DEFAULT NULL,
  `frequency` ENUM('daily','weekly','biweekly','monthly') NOT NULL DEFAULT 'monthly',
  `day_of_week` INT DEFAULT NULL COMMENT '0 = Sunday .. 6 = Saturday',
  `day_of_month` INT DEFAULT NULL,
  `interval_count` INT NOT NULL DEFAULT 1,
  `start_date` DATE NOT NULL,
  `end_date` DATE DEFAULT NULL,
  `next_run_date` DATE DEFAULT NULL,
  `last_run_date` DATE DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_rjt_tenant_due` (`tenant_id`, `is_active`, `next_run_date`),
  CONSTRAINT `rjt_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `recurring_journal_lines` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `template_id` INT NOT NULL,
  `line_no` INT NOT NULL DEFAULT 1,
  `account_id` INT NOT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `debit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `credit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tax_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tax_code` VARCHAR(32) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_rjl_template` (`template_id`),
  CONSTRAINT `rjl_template_fk` FOREIGN KEY (`template_id`) REFERENCES `recurring_journal_templates` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `rjl_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Posting engine
CREATE TABLE IF NOT EXISTS `posting_rules` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `event_name` VARCHAR(64) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `debit_account_key` VARCHAR(64) DEFAULT NULL,
  `credit_account_key` VARCHAR(64) DEFAULT NULL,
  `tax_account_key` VARCHAR(64) DEFAULT NULL,
  `amount_basis` ENUM('gross','net','tax','tip','total') NOT NULL DEFAULT 'total',
  `tax_treatment` ENUM('none','on_gross','on_net','inclusive','exclusive') NOT NULL DEFAULT 'none',
  `tax_percent` DECIMAL(6,3) NOT NULL DEFAULT 0.000,
  `outlet_id` INT DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pr_tenant_event_name` (`tenant_id`, `event_name`, `name`),
  KEY `idx_pr_tenant_event` (`tenant_id`, `event_name`, `is_active`),
  CONSTRAINT `pr_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_mapping` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `logical_key` VARCHAR(64) NOT NULL,
  `account_id` INT NOT NULL,
  `description` VARCHAR(255) DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_am_tenant_key` (`tenant_id`, `logical_key`),
  CONSTRAINT `am_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Accounting audit
CREATE TABLE IF NOT EXISTS `accounting_audit` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `check_type` VARCHAR(64) NOT NULL,
  `severity` ENUM('info','warning','error') NOT NULL DEFAULT 'warning',
  `entity_type` VARCHAR(64) DEFAULT NULL,
  `entity_id` VARCHAR(64) DEFAULT NULL,
  `message` VARCHAR(500) NOT NULL,
  `details` JSON DEFAULT NULL,
  `status` ENUM('open','resolved') NOT NULL DEFAULT 'open',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_aa_tenant` (`tenant_id`, `status`, `check_type`),
  CONSTRAINT `aa_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Expenses
CREATE TABLE IF NOT EXISTS `expenses` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `category` VARCHAR(120) NOT NULL,
  `description` VARCHAR(500) DEFAULT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `expense_date` DATE NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `scope` ENUM('outlet','head_office') NOT NULL DEFAULT 'outlet',
  `is_recurring` TINYINT(1) NOT NULL DEFAULT 0,
  `recurrence_rule` VARCHAR(64) DEFAULT NULL,
  `payment_method` VARCHAR(64) DEFAULT NULL,
  `account_id` INT DEFAULT NULL,
  `vendor` VARCHAR(191) DEFAULT NULL,
  `reference` VARCHAR(191) DEFAULT NULL,
  `attachment` VARCHAR(500) DEFAULT NULL,
  `status` ENUM('draft','posted','cancelled') NOT NULL DEFAULT 'posted',
  `journal_entry_id` INT DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_exp_tenant_date` (`tenant_id`, `expense_date`),
  KEY `idx_exp_category` (`tenant_id`, `category`),
  KEY `idx_exp_outlet` (`tenant_id`, `outlet_id`),
  CONSTRAINT `exp_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Customer credit ledger
CREATE TABLE IF NOT EXISTS `customer_credit_transactions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `customer_id` INT DEFAULT NULL,
  `customer_phone` VARCHAR(20) NOT NULL,
  `customer_name` VARCHAR(191) DEFAULT NULL,
  `transaction_type` ENUM('issued','repaid','adjusted','written_off') NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `balance_after` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `credit_limit` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `transaction_date` DATE NOT NULL,
  `reference` VARCHAR(191) DEFAULT NULL,
  `memo` VARCHAR(500) DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cct_tenant_phone` (`tenant_id`, `customer_phone`, `transaction_date`),
  KEY `idx_cct_customer` (`tenant_id`, `customer_id`),
  CONSTRAINT `cct_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

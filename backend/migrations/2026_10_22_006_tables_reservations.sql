-- ============================================================================
-- 006 — Tables, floors, table groups, reservations, waitlist.
-- ============================================================================

CREATE TABLE IF NOT EXISTS `floors` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `name` VARCHAR(120) NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 100,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_floor_tenant_name` (`tenant_id`, `name`),
  CONSTRAINT `floor_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `table_groups` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `name` VARCHAR(150) DEFAULT NULL,
  `primary_table_id` INT DEFAULT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_table_group_tenant` (`tenant_id`, `is_active`),
  CONSTRAINT `table_group_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `table_group_members` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `table_group_id` INT NOT NULL,
  `table_id` INT NOT NULL,
  `tenant_id` INT NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_group_member` (`table_group_id`, `table_id`),
  CONSTRAINT `group_member_group_fk` FOREIGN KEY (`table_group_id`) REFERENCES `table_groups` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `group_member_table_fk` FOREIGN KEY (`table_id`) REFERENCES `store_tables` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Extend store_tables into a real, stateful table model ------------------
ALTER TABLE `store_tables`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `floor_id` INT DEFAULT NULL,
  ADD COLUMN `status` ENUM('available','occupied','reserved','ordering','preparing','ready','billing','cleaning','unavailable') NOT NULL DEFAULT 'available',
  ADD COLUMN `shape` ENUM('rect','circle','round','square') NOT NULL DEFAULT 'rect',
  ADD COLUMN `pos_x` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `pos_y` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `width` DECIMAL(10,2) NOT NULL DEFAULT 100.00,
  ADD COLUMN `height` DECIMAL(10,2) NOT NULL DEFAULT 100.00,
  ADD COLUMN `rotation` DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `section` VARCHAR(100) DEFAULT NULL,
  ADD COLUMN `qr_token` VARCHAR(96) DEFAULT NULL,
  ADD COLUMN `pin_hash` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `pin_expires_at` DATETIME DEFAULT NULL,
  ADD COLUMN `assigned_waiter` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `merged_into_table_id` INT DEFAULT NULL,
  ADD COLUMN `activated_at` DATETIME DEFAULT NULL,
  ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  ADD COLUMN `notes` VARCHAR(500) DEFAULT NULL,
  ADD UNIQUE KEY `uq_table_qr_token` (`qr_token`),
  ADD KEY `idx_store_tables_floor` (`tenant_id`, `floor_id`),
  ADD KEY `idx_store_tables_status` (`tenant_id`, `status`);

-- Reservations ------------------------------------------------------------
-- The legacy table already has `status` (VARCHAR(100)); widen it into the
-- booking lifecycle enum instead of adding a second column.
UPDATE `reservations`
   SET `status` = 'pending'
 WHERE `status` IS NULL
    OR `status` NOT IN ('pending','confirmed','seated','completed','cancelled','no_show','waitlisted');

ALTER TABLE `reservations`
  ADD COLUMN `outlet_id` INT DEFAULT NULL,
  ADD COLUMN `guest_name` VARCHAR(200) DEFAULT NULL,
  ADD COLUMN `guest_email` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN `booking_date` DATE DEFAULT NULL,
  ADD COLUMN `booking_time` TIME DEFAULT NULL,
  ADD COLUMN `duration_minutes` INT NOT NULL DEFAULT 90,
  ADD COLUMN `occasion` VARCHAR(120) DEFAULT NULL,
  ADD COLUMN `source` ENUM('staff','public','phone','walk_in','website') NOT NULL DEFAULT 'staff',
  MODIFY COLUMN `status` ENUM('pending','confirmed','seated','completed','cancelled','no_show','waitlisted') NOT NULL DEFAULT 'pending',
  ADD COLUMN `confirmed_at` DATETIME DEFAULT NULL,
  ADD COLUMN `seated_at` DATETIME DEFAULT NULL,
  ADD COLUMN `cancelled_at` DATETIME DEFAULT NULL,
  ADD COLUMN `no_show_at` DATETIME DEFAULT NULL,
  ADD COLUMN `owner_notes` VARCHAR(500) DEFAULT NULL,
  ADD COLUMN `client_notes` VARCHAR(500) DEFAULT NULL,
  ADD COLUMN `deposit_amount` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN `reminder_24h_sent_at` DATETIME DEFAULT NULL,
  ADD COLUMN `reminder_2h_sent_at` DATETIME DEFAULT NULL,
  ADD COLUMN `public_token` VARCHAR(96) DEFAULT NULL,
  ADD KEY `idx_reservation_booking` (`tenant_id`, `booking_date`, `booking_time`),
  ADD KEY `idx_reservation_status` (`tenant_id`, `status`),
  ADD UNIQUE KEY `uq_reservation_public_token` (`public_token`);

CREATE TABLE IF NOT EXISTS `waitlist_entries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `guest_name` VARCHAR(200) NOT NULL,
  `phone` VARCHAR(20) DEFAULT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `party_size` INT NOT NULL DEFAULT 2,
  `quoted_wait_minutes` INT DEFAULT NULL,
  `position` INT NOT NULL DEFAULT 1,
  `status` ENUM('waiting','notified','seated','cancelled','expired') NOT NULL DEFAULT 'waiting',
  `notes` VARCHAR(500) DEFAULT NULL,
  `reservation_id` INT DEFAULT NULL,
  `notified_at` DATETIME DEFAULT NULL,
  `seated_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_waitlist_status` (`tenant_id`, `status`, `position`),
  CONSTRAINT `waitlist_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reservation_slots` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tenant_id` INT NOT NULL,
  `outlet_id` INT DEFAULT NULL,
  `booking_date` DATE NOT NULL,
  `slot_time` TIME NOT NULL,
  `capacity` INT NOT NULL DEFAULT 0,
  `booked` INT NOT NULL DEFAULT 0,
  `is_blocked` TINYINT(1) NOT NULL DEFAULT 0,
  `label` VARCHAR(120) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_slot` (`tenant_id`, `outlet_id`, `booking_date`, `slot_time`),
  CONSTRAINT `reservation_slot_tenant_fk` FOREIGN KEY (`tenant_id`) REFERENCES `tenants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

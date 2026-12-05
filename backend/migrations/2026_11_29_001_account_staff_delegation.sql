-- Account-to-staff delegation (additive, non-destructive).
--
-- An `account` principal is not a staff user: tenant staff APIs reject it by
-- design. When an account is explicitly linked to an existing staff member in
-- a tenant, switching to that company can mint a real staff session whose
-- permissions come from the staff user's DB roles. Without a link, the
-- account keeps its account-scoped session and cannot inherit permissions
-- from a same-named user.

ALTER TABLE `account_tenants`
  ADD COLUMN `staff_username` VARCHAR(255) NULL DEFAULT NULL AFTER `custom_role_id`,
  ADD KEY `idx_account_tenants_staff` (`staff_username`);

-- Rollback Migration: Restore users.scope column if emergency legacy fallback is required
-- Note: In consolidated RBAC v2, runtime authorization is authoritative in role_permissions/user_permissions.
-- Restoring this column allows backward compatibility with legacy tooling if needed.

ALTER TABLE users ADD COLUMN scope TEXT NULL AFTER role;

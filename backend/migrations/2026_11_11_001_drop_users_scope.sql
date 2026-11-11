-- Migration: Drop deprecated users.scope column after complete RBAC consolidation
-- Runtime dependencies on users.scope have been fully replaced with relational
-- role-permission tables (roles, permissions, role_permissions, user_roles, user_permissions).

ALTER TABLE users DROP COLUMN scope;

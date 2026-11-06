/**
 * Core platform screens — outlets, roles, feature flags, staff invites and
 * the audit trail.
 *
 * The screens are exported from here so the router (`src/App.jsx`) can mount
 * them with a single import and the navigation can link to them.
 */

export { default as OutletsPage } from "./OutletsPage";
export { default as RolesPage } from "./RolesPage";
export { default as FeatureFlagsPage } from "./FeatureFlagsPage";
export { default as StaffInvitesPage } from "./StaffInvitesPage";
export { default as AuditLogPage } from "./AuditLogPage";

export * from "./api";

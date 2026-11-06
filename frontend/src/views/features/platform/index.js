/**
 * Platform operations screens — setup wizard, storage usage, support desk,
 * support access, announcements, agency, security alerts, client errors, two
 * factor authentication and the account switcher.
 *
 * The screens are exported from here so the router (`src/App.jsx`) can mount
 * them with a single import.
 */

export { default as SetupWizardPage } from "./SetupWizardPage";
export { default as StorageUsagePage } from "./StorageUsagePage";
export { default as SupportPage } from "./SupportPage";
export { default as SupportAccessPage } from "./SupportAccessPage";
export { default as AnnouncementsPage } from "./AnnouncementsPage";
export { default as AgencyPage } from "./AgencyPage";
export { default as SecurityAlertsPage } from "./SecurityAlertsPage";
export { default as ClientErrorsPage } from "./ClientErrorsPage";
export { default as TwoFactorPage } from "./TwoFactorPage";
export { default as AccountSwitcher } from "./AccountSwitcher";
export { default as CustomizerPage } from "./CustomizerPage";
export { default as ClientErrorBoundary } from "./ClientErrorBoundary";
export { default as IdleLock, useIdleLock } from "./IdleLock";

export * from "./api";

/**
 * The data operations feature area (import, export, files and the tenant data
 * lifecycle).
 *
 * The screens are exported here so the platform router can mount them with a
 * single import:
 *
 *   import { DataOpsRoutes } from "./views/features/dataops";
 *
 *   <DataOpsRoutes />
 */

export { DATAOPS_ROUTES } from "./routes";
export { default as DataOpsRoutes } from "./DataOpsRoutes";
export { default as ImportPage } from "./ImportPage";
export { default as ImportMappingPage } from "./ImportMappingPage";
export { default as ImportReviewPage } from "./ImportReviewPage";
export { default as ImportJobsPage } from "./ImportJobsPage";
export { default as ExportPage } from "./ExportPage";
export { default as FileManagerPage } from "./FileManagerPage";
export { default as TenantDataPage } from "./TenantDataPage";
export * from "./api";

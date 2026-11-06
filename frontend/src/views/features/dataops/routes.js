/**
 * The routes of the data operations area.
 *
 * The platform router (`src/App.jsx`) and the navigation read the paths from
 * here, so a route can never drift away from its link. The integrator mounts
 * them with the `<DataOpsRoutes />` component exported by `index.js`.
 */

export const DATAOPS_ROUTES = {
  import: "/dashboard/dataops/import",
  importMapping: "/dashboard/dataops/import/mapping",
  importReview: "/dashboard/dataops/import/review",
  importJobs: "/dashboard/dataops/import/jobs",
  export: "/dashboard/dataops/export",
  files: "/dashboard/dataops/files",
  tenantData: "/dashboard/dataops/tenant",
};

export default DATAOPS_ROUTES;

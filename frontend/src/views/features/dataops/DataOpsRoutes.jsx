/**
 * The routes of the data operations area.
 *
 * Drop this into the dashboard layout of `src/App.jsx` to make the screens
 * reachable:
 *
 *   import { DataOpsRoutes } from "./views/features/dataops";
 *
 *   <DataOpsRoutes />
 */

import React from "react";
import { Route, Routes } from "react-router-dom";

import ImportPage from "./ImportPage";
import ImportMappingPage from "./ImportMappingPage";
import ImportReviewPage from "./ImportReviewPage";
import ImportJobsPage from "./ImportJobsPage";
import ExportPage from "./ExportPage";
import FileManagerPage from "./FileManagerPage";
import TenantDataPage from "./TenantDataPage";
import { DATAOPS_ROUTES } from "./routes";

export default function DataOpsRoutes() {
  return (
    <Routes>
      <Route path={DATAOPS_ROUTES.import} element={<ImportPage />} />
      <Route path={DATAOPS_ROUTES.importMapping} element={<ImportMappingPage />} />
      <Route path={DATAOPS_ROUTES.importReview} element={<ImportReviewPage />} />
      <Route path={DATAOPS_ROUTES.importJobs} element={<ImportJobsPage />} />
      <Route path={DATAOPS_ROUTES.export} element={<ExportPage />} />
      <Route path={DATAOPS_ROUTES.files} element={<FileManagerPage />} />
      <Route path={DATAOPS_ROUTES.tenantData} element={<TenantDataPage />} />
    </Routes>
  );
}

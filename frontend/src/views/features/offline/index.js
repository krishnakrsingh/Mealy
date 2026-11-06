/**
 * The offline screens of the terminal.
 *
 * They are exported from here so the router (`src/App.jsx`) can mount them
 * with a single import, and so the navigation can link to them.
 *
 * The routes are declared next to the screens: the router mounts them under
 * the dashboard, next to the other feature areas.
 */

export { default as SyncStatusPage } from "./SyncStatusPage";
export { default as OfflineSalesPage } from "./OfflineSalesPage";
export { default as ConflictQueuePage } from "./ConflictQueuePage";

/** The paths of the offline screens, relative to the dashboard. */
export const OFFLINE_ROUTES = {
  sync: "offline",
  sales: "offline/sales",
  conflicts: "offline/conflicts",
};

/**
 * Route registry.
 *
 * Feature routers are registered here instead of being imported individually in
 * `src/app.js`. A router whose file does not exist yet is skipped with a warning
 * rather than crashing the whole API at boot.
 *
 * To add a new area: create `src/routes/<name>.routes.js` and add one entry to
 * `REGISTRY` below. Do not edit `src/app.js`.
 *
 * Each entry may declare:
 *   - `rate`: "public" | "auth" | undefined — which limiter to apply
 *   - `public`: true — mount under the public (guest-facing) limiter
 */

const ROUTES = [
  // Each entry declares `addon: "<key>"` when the surface is *not* part of the
  // launch product. Core loop only: sell → kitchen → bill → report. See
  // `src/config/features.js` and LAUNCH-SCOPE.md.
  // --- Core platform -------------------------------------------------------
  { path: "/api/v1/outlets", file: "outlets.routes.js" },
  { path: "/api/v1/roles", file: "roles.routes.js" },
  { path: "/api/v1/feature-flags", file: "feature-flags.routes.js" },
  { path: "/api/v1/staff-invites", file: "staff-invites.routes.js" },
  { path: "/api/v1/audit", file: "audit.routes.js" },

  // --- Guest / QR ----------------------------------------------------------
  { path: "/api/v1/guest", file: "guest.routes.js", public: true, addon: "guest" },

  // --- Billing, discounts, payments ---------------------------------------
  { path: "/api/v1/discounts", file: "discounts.routes.js" },
  { path: "/api/v1/coupons", file: "coupons.routes.js" },
  { path: "/api/v1/payments", file: "payments.routes.js" },
  { path: "/api/v1/gateways", file: "gateways.routes.js" },
  { path: "/api/v1/pos-profiles", file: "pos-profiles.routes.js" },
  { path: "/api/v1/email-templates", file: "email-templates.routes.js" },
  { path: "/api/v1/social", file: "social.routes.js", addon: "social" },
  { path: "/api/v1/cash-sessions", file: "cash-sessions.routes.js" },
  { path: "/api/v1/shifts", file: "shifts.routes.js" },
  { path: "/api/v1/day-close", file: "day-close.routes.js" },
  { path: "/api/v1/gst", file: "gst.routes.js" },
  { path: "/api/v1/number-policies", file: "number-policies.routes.js" },
  { path: "/api/v1/closing-cycles", file: "closing-cycles.routes.js" },
  { path: "/api/v1/commissions", file: "commissions.routes.js", addon: "commissions" },
  { path: "/api/v1/contracts", file: "contracts.routes.js", addon: "contracts" },
  { path: "/api/v1/covers", file: "covers.routes.js", addon: "covers" },
  { path: "/api/v1/deposits", file: "deposits.routes.js", addon: "deposits" },
  { path: "/api/v1/held-orders", file: "held-orders.routes.js" },
  { path: "/api/v1/bundles", file: "bundles.routes.js", addon: "bundles" },
  { path: "/api/v1/consents", file: "consents.routes.js", addon: "consents" },
  { path: "/api/v1/bar-tabs", file: "bar-tabs.routes.js", addon: "bar-tabs" },
  { path: "/api/v1/staff-meals", file: "staff-meals.routes.js", addon: "staff-meals" },

  // --- Kitchen & printing --------------------------------------------------
  { path: "/api/v1/stations", file: "stations.routes.js" },
  { path: "/api/v1/kot", file: "kot.routes.js" },
  { path: "/api/v1/print-jobs", file: "print-jobs.routes.js" },
  { path: "/api/v1/printers", file: "printers.routes.js" },
  { path: "/api/v1/print-templates", file: "print-templates.routes.js" },
  { path: "/api/v1/prep-stages", file: "prep-stages.routes.js" },
  { path: "/api/v1/kitchen-messages", file: "kitchen-messages.routes.js" },
  { path: "/api/v1/labels", file: "labels.routes.js" },

  // --- Inventory & procurement --------------------------------------------
  { path: "/api/v1/suppliers", file: "suppliers.routes.js", addon: "suppliers" },
  { path: "/api/v1/purchase-orders", file: "purchase-orders.routes.js", addon: "purchase-orders" },
  { path: "/api/v1/stock-transfers", file: "stock-transfers.routes.js", addon: "stock-transfers" },
  { path: "/api/v1/locations", file: "locations.routes.js", addon: "locations" },
  { path: "/api/v1/inventory/procurement", file: "procurement.routes.js", addon: "procurement" },
  { path: "/api/v1/inventory/cost-changes", file: "cost-changes.routes.js", addon: "cost-changes" },
  { path: "/api/v1/serials", file: "serials.routes.js", addon: "serials" },
  { path: "/api/v1/production", file: "production.routes.js", addon: "production" },
  { path: "/api/v1/buffet", file: "buffet.routes.js", addon: "buffet" },
  { path: "/api/v1/bar", file: "bar.routes.js", addon: "bar" },
  { path: "/api/v1/requisitions", file: "requisitions.routes.js", addon: "requisitions" },
  { path: "/api/v1/quotations", file: "quotations.routes.js", addon: "quotations" },
  { path: "/api/v1/central-kitchen", file: "central-kitchen.routes.js", addon: "central-kitchen" },

  // --- Workforce ------------------------------------------------------------
  { path: "/api/v1/employees", file: "employees.routes.js", addon: "employees" },
  { path: "/api/v1/attendance", file: "attendance.routes.js", addon: "attendance" },
  { path: "/api/v1/schedule", file: "schedule.routes.js", addon: "schedule" },
  { path: "/api/v1/leave", file: "leave.routes.js", addon: "leave" },
  { path: "/api/v1/payroll", file: "payroll.routes.js", addon: "payroll" },

  // --- Dining operations ----------------------------------------------------
  { path: "/api/v1/floors", file: "floors.routes.js", addon: "floors" },
  { path: "/api/v1/tables", file: "tables.routes.js" },
  { path: "/api/v1/reservations", file: "reservations-v2.routes.js", addon: "reservations" },
  { path: "/api/v1/waitlist", file: "waitlist.routes.js", addon: "waitlist" },
  { path: "/api/v1/loyalty", file: "loyalty.routes.js", addon: "loyalty" },
  { path: "/api/v1/delivery", file: "delivery.routes.js", addon: "delivery" },

  // --- Notifications, campaigns, subscriptions ------------------------------
  { path: "/api/v1/notifications", file: "notifications.routes.js" },
  { path: "/api/v1/campaigns", file: "campaigns.routes.js", addon: "campaigns" },
  { path: "/api/v1/report-subscriptions", file: "report-subscriptions.routes.js", addon: "report-subscriptions" },

  // --- Ops / integrations ---------------------------------------------------
  { path: "/api/v1/ops", file: "ops.routes.js" },
  { path: "/api/v1/integrations", file: "integrations.routes.js", addon: "integrations" },

  // --- Accounting & finance -------------------------------------------------
  { path: "/api/v1/accounting", file: "accounting.routes.js", addon: "accounting" },
  { path: "/api/v1/expenses", file: "expenses.routes.js", addon: "expenses" },

  // --- AI -------------------------------------------------------------------
  { path: "/api/v1/ai", file: "ai.routes.js", addon: "ai" },

  // --- Offline-first POS: terminal sync + branch sync ----------------------
  { path: "/api/v1/sync", file: "sync.routes.js" },
  { path: "/api/v1/branch-sync", file: "branch-sync.routes.js", addon: "branch-sync" },

  // --- Menu channels, waiter mode, kiosk mode and branding ------------------
  { path: "/api/v1/menus", file: "menus.routes.js" },
  { path: "/api/v1/kiosk", file: "kiosk.routes.js", addon: "kiosk" },
  { path: "/api/v1/waiter", file: "waiter.routes.js", addon: "waiter" },
  { path: "/api/v1/branding", file: "branding.routes.js", addon: "branding" },

  // --- Import / export, files and the tenant data lifecycle -----------------
  { path: "/api/v1/imports", file: "imports.routes.js" },
  { path: "/api/v1/exports", file: "exports.routes.js" },
  { path: "/api/v1/files", file: "files.routes.js" },
  { path: "/api/v1/tenant-data", file: "tenant-data.routes.js" },

  // --- Customer accounts, loyalty wallets and the customer-facing display ----
  { path: "/api/v1/customer-accounts", file: "customer-accounts.routes.js", addon: "customer-accounts" },
  { path: "/api/v1/wallet", file: "wallet.routes.js", addon: "wallet" },
  { path: "/api/v1/display", file: "display.routes.js", addon: "display" },
  { path: "/api/v1/public-receipt", file: "public-receipt.routes.js", addon: "public-receipt" },
  { path: "/api/v1/marketplace", file: "marketplace.routes.js", addon: "marketplace" },
  { path: "/api/v1/qr-sheet", file: "qr-sheet.routes.js", addon: "qr-sheet" },
  { path: "/api/v1/token-board", file: "token-board.routes.js", addon: "token-board" },
  { path: "/api/v1/public-menu", file: "public-menu.routes.js", addon: "public-menu" },

  // --- Platform operations, security hardening and tenant lifecycle ---------
  // Owner/account sign-in lives here; apply the strict auth limiter so the
  // credential endpoints are not only covered by the global 600/min bucket.
  { path: "/api/v1/account-identity", file: "account-identity.routes.js", auth: true },
  { path: "/api/v1/setup-wizard", file: "setup-wizard.routes.js" },
  { path: "/api/v1/storage-quota", file: "storage-quota.routes.js" },
  { path: "/api/v1/support", file: "support.routes.js" },
  { path: "/api/v1/announcements", file: "announcements.routes.js", addon: "announcements" },
  { path: "/api/v1/agency", file: "agency.routes.js", addon: "agency" },
  { path: "/api/v1/client-errors", file: "client-errors.routes.js" },
  { path: "/api/v1/two-factor", file: "two-factor.routes.js", auth: true },
  { path: "/api/v1/platform/licence", file: "licence.routes.js" },
  { path: "/api/v1/dashboard-layout", file: "dashboard-layout.routes.js" },
];

const features = require("../config/features");

/**
 * Mount every available feature router onto the Express app.
 *
 * Add-on areas (everything outside the launch spine) are *not* mounted unless
 * they are explicitly enabled with `LAUNCH_FEATURES` (comma-separated keys, or
 * `all`). The launch product is `sell → kitchen → bill → report`; nothing else
 * may leak into a production build by accident.
 *
 * @param {import('express').Application} app
 * @param {{publicLimiter?: Function, authLimiter?: Function, logger?: Console}} options
 * @returns {{mounted: string[], skipped: string[], gated: string[]}}
 */
function mountFeatureRoutes(app, options = {}) {
  const { publicLimiter, authLimiter, logger = console } = options;
  const mounted = [];
  const skipped = [];
  const gated = [];

  for (const entry of ROUTES) {
    if (entry.addon && !features.isAddonEnabled(entry.addon)) {
      gated.push(entry.path);
      continue;
    }

    let router;
    try {
      // eslint-disable-next-line global-require, import/no-dynamic-require
      router = require(`./${entry.file}`);
    } catch (error) {
      if (error && error.code === "MODULE_NOT_FOUND" && String(error.message).includes(entry.file)) {
        skipped.push(entry.path);
        continue;
      }
      logger.error?.(`[routes] failed to load ${entry.file}:`, error.message);
      skipped.push(entry.path);
      continue;
    }

    const middlewares = [];
    if (entry.public && publicLimiter) middlewares.push(publicLimiter);
    if (entry.auth && authLimiter) middlewares.push(authLimiter);

    app.use(entry.path, ...middlewares, router);
    mounted.push(entry.path);
  }

  if (gated.length) {
    logger.log?.(`[routes] ${gated.length} non-launch areas gated off (set LAUNCH_FEATURES to enable, or LAUNCH_FEATURES=all)`);
  }
  if (skipped.length) {
    logger.log?.(`[routes] ${mounted.length} feature routers mounted, ${skipped.length} skipped (not implemented yet)`);
  }

  return { mounted, skipped, gated };
}

module.exports = { ROUTES, mountFeatureRoutes };

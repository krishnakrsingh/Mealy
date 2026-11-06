/**
 * Launch-scope gate (FEA-10).
 *
 * The launch product is one core loop: **sell → kitchen → bill → report**.
 * Everything outside that spine is a half-finished surface that costs more
 * hardening than it earns before launch, so it is *off by default in every
 * environment* and has to be opted into explicitly.
 *
 * Enabling an add-on is an explicit, per-environment decision. Set
 * `LAUNCH_FEATURES` to a comma-separated list of keys, or `all`:
 *
 *   LAUNCH_FEATURES=guest,kiosk,agency
 *
 * Core is always mounted. Nothing else is.
 *
 * `LAUNCH_FEATURES=all` restores the pre-prune behaviour — it is an escape
 * hatch for a development database, never a production default.
 */

const FLAG = "LAUNCH_FEATURES";

/** Additions to core, keyed by their registry id. */
const ADDON_KEYS = new Set([
  "guest",
  "social",
  "commissions",
  "contracts",
  "covers",
  "deposits",
  "bundles",
  "consents",
  "bar-tabs",
  "staff-meals",
  "suppliers",
  "purchase-orders",
  "stock-transfers",
  "locations",
  "procurement",
  "cost-changes",
  "serials",
  "production",
  "buffet",
  "bar",
  "requisitions",
  "quotations",
  "central-kitchen",
  "employees",
  "attendance",
  "schedule",
  "leave",
  "payroll",
  "floors",
  "reservations",
  "waitlist",
  "loyalty",
  "delivery",
  "campaigns",
  "report-subscriptions",
  "integrations",
  "accounting",
  "expenses",
  "ai",
  "branch-sync",
  "kiosk",
  "waiter",
  "branding",
  "customer-accounts",
  "wallet",
  "display",
  "public-receipt",
  "marketplace",
  "qr-sheet",
  "token-board",
  "public-menu",
  "agency",
  "announcements",
]);

/** Normalise the env value every time it is read so tests can flip it. */
function enabledAddons() {
  const raw = String(process.env[FLAG] || "").trim().toLowerCase();
  if (!raw) return new Set();
  const list = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (list.includes("all")) return new Set(ADDON_KEYS);
  return new Set(list.filter((name) => ADDON_KEYS.has(name)));
}

function isAddonEnabled(key) {
  return enabledAddons().has(String(key).toLowerCase());
}

/** Every key this gate knows about (for tests and the launch-scope page). */
function addonKeys() {
  return [...ADDON_KEYS].sort();
}

module.exports = {
  FLAG,
  addonKeys,
  enabledAddons,
  isAddonEnabled,
};

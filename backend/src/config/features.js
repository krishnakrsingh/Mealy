/**
 * Launch-scope gate (FEA-10).
 *
 * All add-ons are ON by default (default-on). If `LAUNCH_FEATURES`
 * is unset or empty, every add-on is enabled. Opt-out explicitly per
 * environment with `none` or `spine` (empty set / spine-only):
 *
 *   LAUNCH_FEATURES=none    # spine only
 *   LAUNCH_FEATURES=spine   # spine only (alias)
 *   LAUNCH_FEATURES=all     # explicit all (same as default)
 *   LAUNCH_FEATURES=guest,kiosk,agency   # subset: only those keys
 *
 * Unknown keys are ignored. Core is always mounted.
 */

const FLAG = "LAUNCH_FEATURES";

/** Additions to core, keyed by their registry id. */
const ADDON_KEYS = new Set([
  "guest",
  "floors",
  "reservations",
  "waitlist",
  "loyalty",
  "delivery",
  "ai",
  "kiosk",
  "waiter",
]);

/** Normalise the env value every time it is read so tests can flip it. */
function enabledAddons() {
  const raw = String(process.env[FLAG] || "").trim().toLowerCase();
  if (!raw) return new Set(ADDON_KEYS);
  const list = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (list.includes("none") || list.includes("spine")) return new Set();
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

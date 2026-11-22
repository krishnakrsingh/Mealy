/**
 * JOB INVENTORY — central registry documentation (wave-2).
 *
 * Why this file exists: every recurring job currently self-registers at
 * module-load time from inside its service (`scheduler.register(...)` at the
 * bottom of the service file). Moving that wiring into `jobs/` would mean
 * touching ~13 service files and the require/boot order — deliberately NOT
 * done here (risk). Instead this file is the single authoritative inventory of
 * what SHOULD be registered, and `scripts/check-job-registry.js` (plus
 * `test/ops/job_registry.test.js`) fails when a service adds a
 * `.register(...)` call that has no entry here, so a new job cannot appear
 * (or a rename cannot drift) without becoming visible in one place.
 *
 * How registration still works (unchanged):
 *   1. `backend/index.js` requires services, which register into the
 *      singleton `src/jobs/scheduler` at load time.
 *   2. `backend/index.js` then calls `scheduler.start()`.
 *   3. The scheduler serialises each run with a MySQL advisory lock and
 *      de-dupes intervals across instances via `job_runs`
 *      (see `src/jobs/scheduler.js`).
 *
 * Future centralisation path (do NOT do piecemeal): move each service's
 * register call into a `registerJobs(scheduler)` export invoked from
 * `jobs/bootstrap.js` in boot order, delete the load-time side effect, and
 * keep this inventory as the order-of-registration list.
 *
 * Fields:
 *   name       — job name as registered (must match the service constant).
 *   service    — service file relative to `src/` that registers it.
 *   everyMs    — nominal cadence in milliseconds.
 *   note       — one-line purpose (for the ops dashboard / on-call).
 *
 * NOTE: `kiosk.session.expire` is exported by `kiosk.service.js` but never
 * registered — listed below under NOT_REGISTERED so the drift stays visible.
 * It is not counted by the registry check (which only counts `.register(`
 * call sites).
 */
"use strict";

const JOB_INVENTORY = Object.freeze([
  Object.freeze({
    name: "ai.anomaly_scan",
    service: "services/ai_anomaly.service.js",
    everyMs: 6 * 60 * 60 * 1000,
    note: "AI anomaly scan (duplicate payments, abnormal discounts, refund spikes).",
  }),
  Object.freeze({
    name: "inventory.batch-expiry",
    service: "services/batch.service.js",
    everyMs: 60 * 60 * 1000,
    note: "Expire inventory batches past their expiry date.",
  }),
  Object.freeze({
    name: "campaign.winback.daily",
    service: "services/campaign.service.js",
    everyMs: 24 * 60 * 60 * 1000,
    note: "Campaign win-back sweep.",
  }),
  Object.freeze({
    name: "closing-cycle-end",
    service: "services/closing_cycle.service.js",
    everyMs: 5 * 60 * 1000,
    note: "Closing-cycle window-end sweep (put outlets into `closing`).",
  }),
  Object.freeze({
    name: "auto-clockout-idle",
    service: "services/closing_cycle.service.js",
    everyMs: 10 * 60 * 1000,
    note: "Auto clock-out idle staff.",
  }),
  Object.freeze({
    name: "cover-lapse",
    service: "services/cover.service.js",
    everyMs: 30 * 60 * 1000,
    note: "Cover lapse sweep.",
  }),
  Object.freeze({
    name: "franchise.royalty.monthly",
    service: "services/franchise.service.js",
    everyMs: 24 * 60 * 60 * 1000,
    note: "Franchise royalty accrual (daily cadence implementing monthly logic).",
  }),
  Object.freeze({
    name: "guest.session.expire",
    service: "services/guest_session.service.js",
    everyMs: 5 * 60 * 1000,
    note: "Expire guest sessions.",
  }),
  Object.freeze({
    name: "import.jobs",
    service: "services/import_engine.service.js",
    everyMs: 15 * 1000,
    note: "Drain the import queue (default cadence; caller may override).",
  }),
  Object.freeze({
    name: "marketplace.outbound.retry",
    service: "services/marketplace.service.js",
    everyMs: 5 * 60 * 1000,
    note: "Retry marketplace outbound deliveries.",
  }),
  Object.freeze({
    name: "report-digests",
    service: "services/report_subscription.service.js",
    everyMs: 15 * 60 * 1000,
    note: "Scheduled report digests.",
  }),
  Object.freeze({
    name: "reservation.reminders",
    service: "services/reservation_v2.service.js",
    everyMs: 5 * 60 * 1000,
    note: "Reservation reminder sweep (24h/2h windows).",
  }),
  Object.freeze({
    name: "reservation.holds.expire",
    service: "services/reservation_v2.service.js",
    everyMs: 5 * 60 * 1000,
    note: "Expire abandoned pending reservation holds and release their seats.",
  }),
  Object.freeze({
    name: "social.publish",
    service: "services/social_publish.service.js",
    everyMs: 60 * 1000,
    note: "Scheduled social posts publish worker.",
  }),
  Object.freeze({
    name: "platform.trial_enforcement",
    service: "services/trial_enforcement.service.js",
    everyMs: 6 * 60 * 60 * 1000,
    note: "Trial expiry enforcement + scheduled deletions + grant expiry.",
  }),
]);

/** Exported by their service but never passed to `.register(` — drift ledger. */
const NOT_REGISTERED = Object.freeze([
  Object.freeze({
    name: "kiosk.session.expire",
    service: "services/kiosk.service.js",
    everyMs: 5 * 60 * 1000,
    note: "Exported by kiosk.service.js (EXPIRY_JOB_NAME) but no scheduler.register call exists yet.",
  }),
]);

/** Expected number of `.register(` call sites per service file. */
const EXPECTED_REGISTER_COUNTS = Object.freeze({
  "services/ai_anomaly.service.js": 1,
  "services/batch.service.js": 1,
  "services/campaign.service.js": 1,
  "services/closing_cycle.service.js": 2,
  "services/cover.service.js": 1,
  "services/franchise.service.js": 1,
  "services/guest_session.service.js": 1,
  "services/import_engine.service.js": 1,
  "services/marketplace.service.js": 1,
  "services/report_subscription.service.js": 1,
  "services/reservation_v2.service.js": 2,
  "services/social_publish.service.js": 1,
  "services/trial_enforcement.service.js": 1,
});

function listJobs() {
  return JOB_INVENTORY.map((j) => ({ ...j }));
}

function jobNames() {
  return JOB_INVENTORY.map((j) => j.name);
}

module.exports = {
  JOB_INVENTORY,
  NOT_REGISTERED,
  EXPECTED_REGISTER_COUNTS,
  listJobs,
  jobNames,
};

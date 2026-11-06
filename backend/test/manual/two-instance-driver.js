/**
 * One scheduler instance for the two-instance G-14 live check.
 *
 * A child process spawned twice by `two-instance-run.js`. Each instance
 * registers the same job on the same database and ticks every 2 s for a
 * fixed window. Only the lock holder records a run, so the resulting
 * `job_runs` rows prove both instances contended on one MySQL advisory lock.
 *
 * The instance id is returned by the handler and stored in the run detail,
 * which lets the parent see which instance held the lock.
 */

"use strict";

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });

const path = require("path");
const scheduler = require(path.join(__dirname, "..", "..", "src", "jobs", "scheduler"));
const pool = require(path.join(__dirname, "..", "..", "src", "db", "pool"));

const INSTANCE = process.env.INSTANCE_ID || "unknown";
const JOB_NAME = process.env.JOB_NAME || "parity2inst";
const WINDOW_MS = Number(process.env.WINDOW_MS || 11000);
const EVERY_MS = Number(process.env.EVERY_MS || 2000);

const instance = scheduler.createScheduler({});

instance.register(JOB_NAME, {
  everyMs: EVERY_MS,
  runOnStart: true,
  handler: async () => ({ instance: INSTANCE, at: new Date().toISOString() }),
});
instance.start();

console.log(`[instance ${INSTANCE}] scheduler started; ticking every ${EVERY_MS}ms`);

setTimeout(() => {
  instance.stop();
  console.log(`[instance ${INSTANCE}] window complete; exiting`);
  process.exit(0);
  /* a belated in-flight tick cannot hang us; the safety timer below is the
     hard stop */
}, WINDOW_MS);

setTimeout(() => {
  process.exit(0);
}, WINDOW_MS + 5000);

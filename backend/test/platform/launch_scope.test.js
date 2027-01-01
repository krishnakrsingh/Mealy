/**
 * Launch scope gate (FEA-10).
 *
 * `mountFeatureRoutes` is the switch between "the launch spine" (sell →
 * kitchen → bill → report) and the add-on long tail. These tests boot it with
 * a mock app and assert exactly which surfaces exist by default, which can be
 * switched on, and that the registry and the flag catalogue stay in sync.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const path = require("path");

/* `src/config` snapshots the environment at require time, and several routers
   validate URLs at module load — load .env before anything under `src`. */
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const { mountFeatureRoutes, ROUTES } = require("../../src/routes/registry");
const features = require("../../src/config/features");

function mockApp() {
  const mounted = [];
  return {
    mounted,
    use(url, ...handlers) {
      mounted.push({ url, handlers: handlers.length });
    },
  };
}

function withEnv(value, fn) {
  const prev = process.env.LAUNCH_FEATURES;
  if (value === undefined) delete process.env.LAUNCH_FEATURES;
  else process.env.LAUNCH_FEATURES = value;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.LAUNCH_FEATURES;
    else process.env.LAUNCH_FEATURES = prev;
  }
}

const CORE = [
  "/api/v1/discounts",
  "/api/v1/gst",
  "/api/v1/kot",
  "/api/v1/payments",
  "/api/v1/sync",
];

const ADD_ONS = [
  "/api/v1/ai",
  "/api/v1/guest",
  "/api/v1/floors",
  "/api/v1/waitlist",
  "/api/v1/loyalty",
  "/api/v1/delivery",
  "/api/v1/kiosk",
  "/api/v1/waiter",
];

test("by default all add-ons are mounted (gated == [])", () => {
  withEnv(undefined, () => {
    const app = mockApp();
    const result = mountFeatureRoutes(app, { logger: { log() {}, error() {} } });
    const mounted = result.mounted;
    const gated = result.gated;

    for (const core of CORE) assert.ok(mounted.includes(core), `${core} must be mounted`);
    for (const addon of ADD_ONS) assert.ok(mounted.includes(addon), `${addon} must be mounted`);

    assert.deepEqual(gated, []);
    assert.equal(result.gated.length, 0);
  });
});

test("an explicit add-on list enables only those surfaces", () => {
  withEnv("ai,floors", () => {
    const app = mockApp();
    const result = mountFeatureRoutes(app, { logger: { log() {}, error() {} } });
    assert.ok(result.mounted.includes("/api/v1/ai"));
    assert.ok(result.mounted.includes("/api/v1/floors"));
    assert.ok(!result.mounted.includes("/api/v1/kiosk"));
    assert.ok(result.gated.includes("/api/v1/waiter"));
  });
});

test("LAUNCH_FEATURES=all restores the full registry", () => {
  withEnv("all", () => {
    const app = mockApp();
    const result = mountFeatureRoutes(app, { logger: { log() {}, error() {} } });
    assert.deepEqual(result.gated, []);
    for (const entry of ROUTES) assert.ok(result.mounted.includes(entry.path), `${entry.path} must be mounted`);
  });
});

test("unknown add-on keys are ignored, never open the door", () => {
  withEnv("ai,not-a-real-feature", () => {
    const app = mockApp();
    const result = mountFeatureRoutes(app, { logger: { log() {}, error() {} } });
    assert.ok(result.mounted.includes("/api/v1/ai"));
    assert.ok(!result.mounted.includes("/api/v1/not-a-real-feature"));
    assert.ok(!result.mounted.includes("/api/v1/marketplace"));
  });
});

test("every gated registry entry names a key the flag understands", () => {
  const known = new Set(features.addonKeys());
  for (const entry of ROUTES) {
    if (!entry.addon) continue;
    assert.ok(known.has(entry.addon), `registry addon "${entry.addon}" (${entry.path}) is unknown to src/config/features.js`);
  }
  /* the reverse: a known key that no route uses means the catalogue lies */
  const used = new Set(ROUTES.map((entry) => entry.addon).filter(Boolean));
  for (const key of known) {
    assert.ok(used.has(key), `LAUNCH_FEATURES key "${key}" gates no route in registry.js`);
  }
});

test("whitespace-only LAUNCH_FEATURES means default-on (all add-ons)", () => {
  withEnv("   ", () => {
    const app = mockApp();
    const result = mountFeatureRoutes(app, { logger: { log() {}, error() {} } });
    assert.deepEqual(result.gated, []);
  });
});

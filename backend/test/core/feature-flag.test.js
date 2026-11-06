/**
 * Unit tests for the per-tenant feature flag resolution.
 * Pure logic only — no database involved.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FEATURE_CATALOGUE,
  FEATURE_CODE_SET,
  resolveEffectiveFlag,
  shapeFlag,
} = require("../../src/services/featureflag.service");

test("the tenant override wins over the catalogue default", () => {
  const definition = { default_enabled: 1 };
  assert.equal(resolveEffectiveFlag(definition, { enabled: 1 }), true);
  assert.equal(resolveEffectiveFlag(definition, { enabled: 0 }), false);

  const off = { default_enabled: 0 };
  assert.equal(resolveEffectiveFlag(off, { enabled: 1 }), true);
  assert.equal(resolveEffectiveFlag(off, { enabled: 0 }), false);
});

test("without an override the catalogue default is used", () => {
  assert.equal(resolveEffectiveFlag({ default_enabled: 1 }, null), true);
  assert.equal(resolveEffectiveFlag({ default_enabled: 0 }, null), false);
  assert.equal(resolveEffectiveFlag({ default_enabled: 1 }, { enabled: null }), true);
});

test("an unknown flag resolves to disabled", () => {
  assert.equal(resolveEffectiveFlag(null, null), false);
  assert.equal(resolveEffectiveFlag(undefined, undefined), false);
});

test("shapeFlag reports the override and the effective value", () => {
  const definition = {
    code: "multi_outlet",
    name: "Multi outlet",
    module: "platform",
    description: "d",
    default_enabled: 0,
    is_plan_feature: 1,
  };

  const inherited = shapeFlag(definition, null);
  assert.equal(inherited.overridden, false);
  assert.equal(inherited.override_enabled, null);
  assert.equal(inherited.effective_enabled, false);

  const overridden = shapeFlag(definition, { enabled: 1, updated_by: "owner", updated_at: null });
  assert.equal(overridden.overridden, true);
  assert.equal(overridden.override_enabled, true);
  assert.equal(overridden.effective_enabled, true);
  assert.equal(overridden.updated_by, "owner");
});

test("the feature catalogue is well formed", () => {
  assert.ok(FEATURE_CATALOGUE.length >= 15);

  const codes = FEATURE_CATALOGUE.map((f) => f.code);
  assert.equal(new Set(codes).size, codes.length);
  assert.equal(FEATURE_CODE_SET.size, FEATURE_CATALOGUE.length);

  for (const flag of FEATURE_CATALOGUE) {
    assert.ok(/^[a-z0-9_]+$/.test(flag.code), `${flag.code} must be snake_case`);
    assert.ok(flag.name && flag.description);
    assert.equal(typeof flag.default_enabled, "boolean");
    assert.equal(typeof flag.is_plan_feature, "boolean");
  }
});

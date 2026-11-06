/**
 * Signed offline licences (backlog 16.11).
 *
 * The crypto round trip is pure (Node crypto, Ed25519); the persistence tests
 * run against an in-memory pool stub, so no MySQL is needed.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const licence = require("../../src/services/licence.service");

const NOW = "2026-10-22T12:00:00.000Z";

/* -------------------------------------------------------------------------- */
/* Sign -> verify round trip                                                   */
/* -------------------------------------------------------------------------- */

test("a signed licence verifies and keeps every field", () => {
  const { licence: text, payload } = licence.signLicence({
    tenant_id: 7,
    plan: "enterprise",
    expiry: "2027-10-22T00:00:00.000Z",
    allowed_outlets: 5,
    features: ["offline_mode", "multi_branch", "demand_forecast"],
  });

  assert.match(text, /^RPL1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

  const verdict = licence.verifyLicence(text, { expectedTenantId: 7, now: NOW });
  assert.equal(verdict.valid, true);
  assert.equal(verdict.payload.tenant_id, 7);
  assert.equal(verdict.payload.plan, "enterprise");
  assert.equal(verdict.payload.allowed_outlets, 5);
  assert.deepEqual([...verdict.payload.features].sort(), ["demand_forecast", "multi_branch", "offline_mode"]);
  assert.equal(verdict.payload.features_hash, licence.featuresHash(verdict.payload.features));
});

test("the feature hash is order independent and covers the whole list", () => {
  assert.equal(
    licence.featuresHash(["a", "b", "c"]),
    licence.featuresHash(["c", "a", "b"])
  );
  assert.notEqual(licence.featuresHash(["a", "b"]), licence.featuresHash(["a", "b", "c"]));
});

test("a licence without a tenant id or a valid expiry is rejected", () => {
  assert.throws(() => licence.signLicence({ expiry: "2027-01-01T00:00:00Z" }), (e) => e.status === 400);
  assert.throws(() => licence.signLicence({ tenant_id: 3, expiry: "not-a-date" }), (e) => e.status === 400);
});

/* -------------------------------------------------------------------------- */
/* Tampered / expired / wrong tenant / malformed                               */
/* -------------------------------------------------------------------------- */

test("a tampered payload fails the signature check", () => {
  const { licence: text } = licence.signLicence({
    tenant_id: 7,
    expiry: "2027-10-22T00:00:00.000Z",
    features: ["offline_mode"],
  });

  const parts = text.split(".");
  const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  payload.allowed_outlets = 999; // escalate the entitlements
  const forged = Buffer.from(JSON.stringify(payload))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const tampered = [parts[0], forged, parts[2]].join(".");

  const verdict = licence.verifyLicence(tampered, { expectedTenantId: 7, now: NOW });
  assert.equal(verdict.valid, false);
  assert.equal(verdict.code, "BAD_SIGNATURE");
});

test("a licence past its expiry (and grace window) is rejected", () => {
  const { licence: text } = licence.signLicence({
    tenant_id: 7,
    expiry: "2026-10-01T00:00:00.000Z", // three weeks before NOW
    features: [],
  });

  const verdict = licence.verifyLicence(text, { expectedTenantId: 7, now: NOW });
  assert.equal(verdict.valid, false);
  assert.equal(verdict.code, "EXPIRED_LICENCE");

  // Inside the licence window it is fine.
  const early = licence.verifyLicence(text, { expectedTenantId: 7, now: "2026-09-30T00:00:00.000Z" });
  assert.equal(early.valid, true);
});

test("a licence that is still inside its grace window verifies, one past it does not", () => {
  const { licence: text } = licence.signLicence({
    tenant_id: 7,
    expiry: "2026-10-10T00:00:00.000Z",
    features: [],
  });

  // GRACE_DAYS after the expiry.
  const graceMs = licence.GRACE_DAYS * 24 * 60 * 60 * 1000;
  const inGrace = licence.verifyLicence(text, {
    expectedTenantId: 7,
    now: new Date(Date.parse("2026-10-10T00:00:00.000Z") + graceMs - 1000).toISOString(),
  });
  assert.equal(inGrace.valid, true);

  const pastGrace = licence.verifyLicence(text, {
    expectedTenantId: 7,
    now: new Date(Date.parse("2026-10-10T00:00:00.000Z") + graceMs + 1000).toISOString(),
  });
  assert.equal(pastGrace.valid, false);
  assert.equal(pastGrace.code, "EXPIRED_LICENCE");
});

test("a licence of another tenant is rejected as WRONG_TENANT", () => {
  const { licence: text } = licence.signLicence({
    tenant_id: 7,
    expiry: "2027-10-22T00:00:00.000Z",
    features: [],
  });

  const verdict = licence.verifyLicence(text, { expectedTenantId: 9, now: NOW });
  assert.equal(verdict.valid, false);
  assert.equal(verdict.code, "WRONG_TENANT");
});

test("a malformed or tampered token never panics", () => {
  assert.equal(licence.verifyLicence("", { now: NOW }).valid, false);
  assert.equal(licence.verifyLicence("garbage", { now: NOW }).code, "MALFORMED_LICENCE");
  assert.equal(licence.verifyLicence("RPL1.!!!.%%%", { now: NOW }).code, "MALFORMED_LICENCE");
  assert.equal(licence.verifyLicence("RPL1.not-json.not-a-sig", { now: NOW }).code, "MALFORMED_LICENCE");
});

test("a tampered signature block fails even when the payload is untouched", () => {
  const { licence: text } = licence.signLicence({ tenant_id: 7, expiry: "2027-01-01T00:00:00.000Z" });
  const parts = text.split(".");
  const flipped = [parts[0], parts[1], parts[2].slice(0, -2) + (parts[2].endsWith("AA") ? "BB" : "AA")].join(".");
  const verdict = licence.verifyLicence(flipped, { expectedTenantId: 7, now: NOW });
  assert.equal(verdict.valid, false);
});

/* -------------------------------------------------------------------------- */
/* Feature gating                                                              */
/* -------------------------------------------------------------------------- */

test("feature gating works on a payload and on a stored state", () => {
  const payload = { features: ["offline_mode", "multi_branch"] };
  assert.equal(licence.hasFeature(payload, "offline_mode"), true);
  assert.equal(licence.hasFeature(payload, "payroll"), false);
  assert.equal(licence.hasFeature(null, "offline_mode"), false);
  assert.equal(licence.hasFeature({ valid: false, features: ["offline_mode"] }, "offline_mode"), false);
});

/* -------------------------------------------------------------------------- */
/* Persistence (in-memory pool stub)                                           */
/* -------------------------------------------------------------------------- */

/**
 * A tiny in-memory pool that understands exactly the statements the licence
 * service issues.
 */
function makeLicencePool() {
  const db = {
    licences: new Map(), // tenant_id -> row
    tenants: new Map(), // tenant_id -> tenant row
  };
  db.tenants.set(7, { id: 7, licence_status: null, licence_expires_at: null, licence_features: null });

  const stub = {
    db,
    async query(sql, params = []) {
      if (/SELECT \* FROM tenant_licences/.test(sql)) {
        return [db.licences.get(Number(params[0]))].filter(Boolean);
      }
      if (/SELECT logo_url, custom_primary, pack_code FROM brand_settings/.test(sql)) {
        return [];
      }
      if (/INSERT INTO tenant_licences/.test(sql)) {
        const [tenantId, licenceKey, signature, payload, plan, features, outlets, issuedAt, expiresAt, issuedBy] =
          params;
        db.licences.set(Number(tenantId), {
          tenant_id: Number(tenantId),
          licence_key: licenceKey,
          signature,
          payload,
          plan,
          features,
          allowed_outlets: outlets,
          issued_at: issuedAt,
          expires_at: expiresAt,
          status: "active",
          issued_by: issuedBy,
          verified_at: null,
        });
        return { affectedRows: 1 };
      }
      if (/UPDATE tenant_licences SET status = 'invalid'/.test(sql)) {
        const row = db.licences.get(Number(params[0]));
        if (row) row.status = "invalid";
        return { affectedRows: row ? 1 : 0 };
      }
      if (/UPDATE tenant_licences/.test(sql)) {
        const row = db.licences.get(Number(params[0]));
        if (row) {
          row.status = "active";
          row.verified_at = new Date();
        }
        return { affectedRows: row ? 1 : 0 };
      }
      if (/UPDATE tenants SET licence_status/.test(sql)) {
        // params: [expiresAt, featuresJson, tenantId]
        const tenant = db.tenants.get(Number(params[2]));
        if (tenant) {
          tenant.licence_status = "active";
          tenant.licence_expires_at = params[0];
          tenant.licence_features = params[1];
        }
        return { affectedRows: tenant ? 1 : 0 };
      }
      if (/INSERT INTO tenant_settings/.test(sql)) {
        db.settings = db.settings || new Map();
        db.settings.set(`${params[0]}:${params[1]}`, params[2]);
        return { affectedRows: 1 };
      }
      if (/SELECT setting_key, setting_value FROM tenant_settings/.test(sql)) {
        db.settings = db.settings || new Map();
        const rows = [];
        for (const key of ["offline_product_name", "offline_support_contact", "offline_primary_colour"]) {
          const value = db.settings.get(`${params[0]}:${key}`);
          if (value !== undefined) rows.push({ setting_key: key, setting_value: value });
        }
        return rows;
      }
      throw new Error(`stub pool: unexpected statement: ${sql.slice(0, 80)}`);
    },
    async queryOne(sql, params = []) {
      if (/FROM tenant_licences/.test(sql)) {
        return db.licences.get(Number(params[0])) || null;
      }
      if (/FROM brand_settings/.test(sql)) {
        return null;
      }
      throw new Error(`stub pool: unexpected queryOne: ${sql.slice(0, 80)}`);
    },
    async withTransaction(fn) {
      return fn(stub);
    },
  };
  return stub;
}

test("issue -> verify round trip stores the licence state on the tenant", async () => {
  const stub = makeLicencePool();
  pool.setPool(stub);
  try {
    const { licence: text, payload } = await licence.issueLicenceDB({
      tenantId: 7,
      plan: "enterprise",
      expiry: "2027-10-22T00:00:00.000Z",
      allowedOutlets: 5,
      features: ["offline_mode", "multi_branch"],
      issuedBy: "platform-admin",
    });

    assert.ok(stub.db.licences.get(7));
    assert.equal(stub.db.licences.get(7).issued_by, "platform-admin");

    const state = await licence.verifyAndApplyDB({ tenantId: 7, licenceText: text, now: NOW });
    assert.equal(state.status, "active");
    assert.equal(state.allowed_outlets, 5);
    assert.deepEqual(state.features, ["offline_mode", "multi_branch"]);

    const tenant = stub.db.tenants.get(7);
    assert.equal(tenant.licence_status, "active");
    assert.equal(tenant.licence_expires_at, "2027-10-22T00:00:00.000Z");
    assert.deepEqual(JSON.parse(tenant.licence_features), ["offline_mode", "multi_branch"]);

    // The stored state re-validates against the clock.
    const stored = await licence.getLicenceStateDB(7, { now: NOW });
    assert.equal(stored.status, "active");
    assert.equal(stored.plan, payload.plan);
  } finally {
    pool.setPool(null);
  }
});

test("verifying a licence of another tenant fails and never touches the tenant state", async () => {
  const stub = makeLicencePool();
  pool.setPool(stub);
  try {
    // A licence issued to tenant 9.
    const { licence: text } = licence.signLicence({
      tenant_id: 9,
      expiry: "2027-10-22T00:00:00.000Z",
      features: ["offline_mode"],
    });

    await assert.rejects(
      () => licence.verifyAndApplyDB({ tenantId: 7, licenceText: text, now: NOW }),
      (error) => error.code === "WRONG_TENANT" && error.status === 400
    );

    const tenant = stub.db.tenants.get(7);
    assert.equal(tenant.licence_status, null);
  } finally {
    pool.setPool(null);
  }
});

test("an expired licence is rejected on verify and the stored row is flagged", async () => {
  const stub = makeLicencePool();
  pool.setPool(stub);
  try {
    await licence.issueLicenceDB({
      tenantId: 7,
      expiry: "2026-01-01T00:00:00.000Z",
      features: [],
    });

    await assert.rejects(
      () => licence.verifyAndApplyDB({ tenantId: 7, licenceText: stub.db.licences.get(7).licence_key, now: NOW }),
      (error) => error.code === "EXPIRED_LICENCE"
    );

    assert.equal(stub.db.licences.get(7).status, "invalid");
  } finally {
    pool.setPool(null);
  }
});

test("a tenant without a licence reports the none state", async () => {
  const stub = makeLicencePool();
  pool.setPool(stub);
  try {
    const state = await licence.getLicenceStateDB(42, { now: NOW });
    assert.equal(state.status, "none");
    assert.deepEqual(state.features, []);
    assert.equal(await licence.getLicenceDB(42), null);
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* White-label offline branding                                                */
/* -------------------------------------------------------------------------- */

test("the offline branding falls back to the defaults", async () => {
  const stub = makeLicencePool();
  pool.setPool(stub);
  try {
    const branding = await licence.getOfflineBrandingDB(7);
    assert.equal(branding.product_name, "RestroPro");
    assert.equal(branding.primary_colour, "#16a34a");
    assert.equal(branding.logo_url, null);
  } finally {
    pool.setPool(null);
  }
});

test("the offline branding can be overridden and is read back", async () => {
  const stub = makeLicencePool();
  pool.setPool(stub);
  try {
    const branding = await licence.upsertOfflineBrandingDB(7, {
      product_name: "Masala POS",
      support_contact: "help@masala.example",
      primary_colour: "#7c3aed",
    });
    assert.equal(branding.product_name, "Masala POS");
    assert.equal(branding.support_contact, "help@masala.example");
    assert.equal(branding.primary_colour, "#7c3aed");

    const readBack = await licence.getOfflineBrandingDB(7);
    assert.equal(readBack.product_name, "Masala POS");
  } finally {
    pool.setPool(null);
  }
});

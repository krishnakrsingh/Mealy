/**
 * The setup wizard: the steps, their validation and the resume behaviour.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const wizard = require("../../src/services/setup_wizard.service");

/** A complete wizard payload. */
const COMPLETE = {
  business_profile: {
    businessName: "Saffron Kitchen",
    address: "12 MG Road",
    phone: "9876543210",
    email: "owner@example.com",
  },
  currency_gstin: {
    currency: "INR",
    gstin: "29ABCDE1234F1Z5",
    isGstRegistered: true,
  },
  outlets: { outlets: [{ name: "Main Outlet", code: "MAIN" }] },
  menu_categories: { categories: [{ title: "Starters" }, { title: "Mains" }] },
  menu_items: {
    menuItems: [
      { title: "Paneer Tikka", price: 250, category: "Starters" },
      { title: "Butter Chicken", price: 420, category: "Mains" },
    ],
  },
  tables: { tables: [{ title: "T1", capacity: 4, floor: "Ground" }] },
  payment_methods: { paymentMethods: [{ title: "Cash" }, { title: "UPI" }] },
  taxes: { taxes: [{ title: "GST 5%", rate: 5, type: "exclusive" }] },
  staff: { staff: [{ name: "Ravi", email: "ravi@example.com", role: "user" }] },
};

test("the wizard has the ten documented steps, in order", () => {
  assert.deepEqual(wizard.STEP_KEYS, [
    "business_profile",
    "currency_gstin",
    "outlets",
    "menu_categories",
    "menu_items",
    "tables",
    "payment_methods",
    "taxes",
    "staff",
    "review",
  ]);
});

test("the next step of every step is known", () => {
  assert.equal(wizard.nextStep("business_profile"), "currency_gstin");
  assert.equal(wizard.nextStep("taxes"), "staff");
  assert.equal(wizard.nextStep("review"), null);
  assert.equal(wizard.nextStep("nope"), null);
});

test("a valid step passes", () => {
  for (const key of wizard.STEP_KEYS) {
    const data = key === "review" ? COMPLETE : COMPLETE[key];
    const result = wizard.validateStep(key, data);
    assert.equal(result.valid, true, `the step ${key} must be valid: ${result.errors.join(", ")}`);
  }
});

test("the business profile needs a name and a valid e-mail", () => {
  assert.equal(wizard.validateStep("business_profile", {}).valid, false);
  assert.equal(wizard.validateStep("business_profile", { businessName: "x" }).valid, false);
  assert.equal(
    wizard.validateStep("business_profile", { businessName: "Saffron Kitchen", email: "nope" }).valid,
    false
  );
  assert.equal(
    wizard.validateStep("business_profile", { businessName: "Saffron Kitchen", email: "a@b.co" }).valid,
    true
  );
});

test("the currency must be an ISO code and the GSTIN 15 characters", () => {
  assert.equal(wizard.validateStep("currency_gstin", { currency: "RUPEES" }).valid, false);
  assert.equal(
    wizard.validateStep("currency_gstin", { currency: "INR", gstin: "123", isGstRegistered: true }).valid,
    false
  );
  assert.equal(
    wizard.validateStep("currency_gstin", { currency: "inr", gstin: "29ABCDE1234F1Z5" }).valid,
    true
  );
});

test("the collections need at least one entry", () => {
  for (const key of ["outlets", "menu_categories", "menu_items", "tables", "payment_methods"]) {
    assert.equal(wizard.validateStep(key, {}).valid, false, `${key} must not be empty`);
    assert.equal(wizard.validateStep(key, { [key]: [] }).valid, false, `${key} must not be empty`);
  }
});

test("a menu item needs a title and a positive price", () => {
  assert.equal(
    wizard.validateStep("menu_items", { menuItems: [{ title: "X", price: -1 }] }).valid,
    false
  );
  assert.equal(
    wizard.validateStep("menu_items", { menuItems: [{ title: "X", price: 10 }] }).valid,
    true
  );
});

test("the staff step rejects duplicate e-mail addresses", () => {
  const result = wizard.validateStep("staff", {
    staff: [
      { name: "A", email: "same@example.com" },
      { name: "B", email: "same@example.com" },
    ],
  });
  assert.equal(result.valid, false);
  assert.match(result.errors.join(" "), /duplicated/);
});

test("the review step reports every missing step", () => {
  const result = wizard.validateStep("review", {});
  assert.equal(result.valid, false);
  assert.match(result.errors.join(" "), /business_profile/);
  assert.match(result.errors.join(" "), /payment_methods/);
});

test("an unknown step is rejected", () => {
  const result = wizard.validateStep("does_not_exist", {});
  assert.equal(result.valid, false);
  assert.match(result.errors.join(" "), /unknown step/);
});

test("the wizard state is persisted and can be resumed", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();

  const statements = [];
  let stored = null;

  pool.setPool({
    // `pool.query` resolves with the ROWS only.
    query: async (sql, params) => {
      statements.push({ sql, params });
      if (sql.includes("INSERT INTO tenant_setup_wizard")) {
        const payload = JSON.parse(params[4]);
        stored = {
          id: 1,
          tenant_id: params[0],
          current_step: params[1],
          status: params[2],
          completed_steps: JSON.parse(params[3]),
          data: payload,
          completed_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return [];
      }
      if (sql.includes("FROM tenant_setup_wizard")) {
        return stored ? [stored] : [];
      }
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [{ affectedRows: 1 }, []] }),
  });

  try {
    const state = await wizard.saveStep({
      tenantId: 7,
      step: "business_profile",
      data: COMPLETE.business_profile,
      actor: "owner@example.com",
    });

    assert.equal(state.currentStep, "currency_gstin");
    assert.equal(state.status, "in_progress");
    assert.deepEqual(state.completedSteps, ["business_profile"]);
    assert.equal(state.data.business_profile.businessName, "Saffron Kitchen");
    assert.ok(statements.some((call) => call.sql.includes("INSERT INTO tenant_setup_wizard")));
  } finally {
    pool.setPool(original);
  }
});

test("an invalid step is never stored", async () => {
  const pool = require("../../src/db/pool");
  const original = pool.getPool();
  const statements = [];

  pool.setPool({
    query: async (sql, params) => {
      statements.push({ sql, params });
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [{ affectedRows: 1 }, []] }),
  });

  try {
    await assert.rejects(
      () => wizard.saveStep({ tenantId: 7, step: "business_profile", data: {} }),
      (error) => {
        assert.equal(error.status, 422);
        assert.equal(error.code, "INVALID_STEP");
        return true;
      }
    );
    assert.equal(
      statements.some((call) => call.sql.includes("INSERT INTO tenant_setup_wizard")),
      false
    );
  } finally {
    pool.setPool(original);
  }
});

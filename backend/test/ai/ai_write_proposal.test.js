/**
 * The write proposals.
 *
 * The most important guarantee: a REJECTED proposal changes nothing in the
 * database — the business tables are never touched.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { withStub } = require("./_helpers");

const proposals = require("../../src/services/ai_write_proposal.service");

const TENANT = 21;

/**
 * The tables a proposal could write to.
 */
const BUSINESS_TABLES = ["menu_items", "categories", "menu_item_addons", "menu_item_recipes", "staff_invites"];

/* -------------------------------------------------------------------------- */
/* The allow-list                                                              */
/* -------------------------------------------------------------------------- */

test("the allow-list only holds known write operations", () => {
  assert.ok(proposals.OPERATION_NAMES.length >= 5);
  for (const name of proposals.OPERATION_NAMES) {
    assert.ok(proposals.OPERATIONS[name]);
    assert.equal(typeof proposals.OPERATIONS[name].validate, "function");
    assert.equal(typeof proposals.OPERATIONS[name].apply, "function");
  }
});

test("an unknown operation is refused", () => {
  const result = proposals.validateProposal("drop_everything", {});
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /not an allowed write operation/);
});

test("a payload without the required fields is refused", () => {
  const result = proposals.validateProposal("menu_item.create", {});
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("title")));
});

test("a valid payload is normalised", () => {
  const result = proposals.validateProposal("menu_item.create", {
    title: "  Paneer Tikka ",
    price: 250,
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.title, "Paneer Tikka");
  assert.equal(result.value.price_minor, 25000);
});

test("a negative price is refused", () => {
  const result = proposals.validateProposal("menu_item.create", { title: "X", price_minor: -5 });
  assert.equal(result.ok, false);
});

test("a price change without a price is refused", () => {
  const result = proposals.validateProposal("menu_item.update_price", { item_id: 4 });
  assert.equal(result.ok, false);
});

test("a recipe line without a quantity is refused", () => {
  const result = proposals.validateProposal("menu_item_recipe.set", {
    menu_item_id: 1,
    inventory_item_id: 2,
    quantity: 0,
  });
  assert.equal(result.ok, false);
});

test("a staff invite without a valid e-mail is refused", () => {
  assert.equal(proposals.validateProposal("staff_invite.create", { email: "nope", role: "user" }).ok, false);
  assert.equal(proposals.validateProposal("staff_invite.create", { email: "a@b.com", role: "root" }).ok, false);
  assert.equal(proposals.validateProposal("staff_invite.create", { email: "a@b.com", role: "admin" }).ok, true);
});

test("the summary is human readable", () => {
  const summary = proposals.defaultSummary("menu_item.create", { title: "Paneer Tikka", price_minor: 25000 });
  assert.match(summary, /Paneer Tikka/);
});

/* -------------------------------------------------------------------------- */
/* The review flow                                                             */
/* -------------------------------------------------------------------------- */

test("a rejected proposal changes nothing in the database", async () => {
  await withStub(
    { rules: [{ match: "FROM write_proposal", rows: [{ id: 5, operation: "menu_item.create", payload: JSON.stringify({ title: "Paneer Tikka", price_minor: 25000 }), status: "pending", created_by: "chef" }] }] },
    async (stub) => {
      const result = await proposals.rejectProposal(TENANT, 5, "manager");

      assert.equal(result.status, "rejected");

      // Nothing was written to a business table.
      for (const table of BUSINESS_TABLES) {
        const writes = stub.calls.filter(
          (call) => new RegExp(`(INSERT INTO|UPDATE|DELETE FROM)\\s+\`?${table}\`?`, "i").test(call.sql)
        );
        assert.deepEqual(writes, [], `the rejection wrote to ${table}`);
      }

      // Only the proposal row itself was touched, and only its status.
      const updates = stub.calls.filter((call) => /UPDATE write_proposal/i.test(call.sql));
      assert.equal(updates.length, 1);
      assert.match(updates[0].sql, /status = 'rejected'/);
    }
  );
});

test("an approved proposal applies exactly one write", async () => {
  await withStub(
    { rules: [{ match: "FROM write_proposal", rows: [{ id: 6, operation: "menu_item.create", payload: JSON.stringify({ title: "Paneer Tikka", price_minor: 25000 }), status: "pending", created_by: "chef" }] }] },
    async (stub) => {
      const result = await proposals.approveProposal(TENANT, 6, "manager");

      assert.equal(result.status, "applied");
      assert.equal(result.result.title, "Paneer Tikka");

      const inserts = stub.calls.filter((call) => /INSERT INTO menu_items/i.test(call.sql));
      assert.equal(inserts.length, 1, "exactly one dish is created");
      assert.equal(inserts[0].params[0], "Paneer Tikka");
      assert.equal(inserts[0].params[1], 250);
      assert.equal(inserts[0].params[5], TENANT);
    }
  );
});

test("a proposal that is not pending cannot be approved twice", async () => {
  await withStub(
    { rules: [{ match: "FROM write_proposal", rows: [{ id: 7, operation: "menu_item.create", payload: JSON.stringify({ title: "X", price_minor: 100 }), status: "applied" }] }] },
    async () => {
      await assert.rejects(
        () => proposals.approveProposal(TENANT, 7, "manager"),
        (error) => {
          assert.equal(error.code, "AI_PROPOSAL_NOT_PENDING");
          return true;
        }
      );
    }
  );
});

test("a missing proposal is reported", async () => {
  await withStub({}, async () => {
    await assert.rejects(
      () => proposals.rejectProposal(TENANT, 999, "manager"),
      (error) => {
        assert.equal(error.code, "AI_PROPOSAL_NOT_FOUND");
        return true;
      }
    );
  });
});

test("storing a proposal writes nothing but the proposal row", async () => {
  await withStub(
    { rules: [{ match: "INSERT INTO write_proposal", rows: [{ id: 8 }] }] },
    async (stub) => {
      const created = await proposals.createProposal({
        tenantId: TENANT,
        username: "chef",
        operation: "category.create",
        payload: { title: "Starters" },
      });

      assert.equal(created.id, 8);
      assert.equal(created.status, "pending");

      for (const table of BUSINESS_TABLES) {
        const writes = stub.calls.filter(
          (call) => new RegExp(`(INSERT INTO|UPDATE|DELETE FROM)\\s+\`?${table}\`?`, "i").test(call.sql)
        );
        assert.deepEqual(writes, [], `the proposal wrote to ${table}`);
      }
    }
  );
});

/**
 * Receipt reprint governance (feature 1.19) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const reprint = require("../../src/services/reprint.service");

const completedReceipt = {
  id: 10,
  job_type: "receipt",
  status: "completed",
  payload: "AAECAw==",
};

test("a completed receipt with a payload can be reprinted", () => {
  const plan = reprint.planReprint(completedReceipt, { priorReprints: 0, copies: 1 });
  assert.equal(plan.allowed, true);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.copy_number, 1);
  assert.equal(plan.copies, 1);
});

test("the copy number follows the number of prior reprints", () => {
  const plan = reprint.planReprint(completedReceipt, { priorReprints: 3 });
  assert.equal(plan.copy_number, 4);
});

test("the reprint limit is enforced", () => {
  const plan = reprint.planReprint(completedReceipt, { priorReprints: reprint.MAX_REPRINTS });
  assert.equal(plan.allowed, false);
  assert.match(plan.errors.join(" "), /reprint limit/);
});

test("a custom limit is honoured", () => {
  const allowed = reprint.planReprint(completedReceipt, { priorReprints: 2, maxReprints: 3 });
  assert.equal(allowed.allowed, true);
  const blocked = reprint.planReprint(completedReceipt, { priorReprints: 3, maxReprints: 3 });
  assert.equal(blocked.allowed, false);
});

test("only completed or failed prints can be reprinted", () => {
  const plan = reprint.planReprint({ ...completedReceipt, status: "queued" });
  assert.equal(plan.allowed, false);
  assert.match(plan.errors.join(" "), /completed or failed/);
});

test("a KOT is not part of the receipt reprint flow", () => {
  assert.equal(reprint.REPRINTABLE_TYPES.includes("kot"), false);
  const plan = reprint.planReprint({ ...completedReceipt, job_type: "kot" });
  assert.equal(plan.allowed, false);
  assert.match(plan.errors.join(" "), /cannot be reprinted/);
});

test("a job without a stored payload cannot be reprinted", () => {
  const plan = reprint.planReprint({ ...completedReceipt, payload: null });
  assert.equal(plan.allowed, false);
  assert.match(plan.errors.join(" "), /no stored payload/);
});

test("a missing job is reported", () => {
  const plan = reprint.planReprint(null);
  assert.equal(plan.allowed, false);
  assert.match(plan.errors.join(" "), /not found/);
});

test("the copy count is capped at five", () => {
  assert.equal(reprint.planReprint(completedReceipt, { copies: 99 }).copies, 5);
  assert.equal(reprint.planReprint(completedReceipt, { copies: 0 }).copies, 1);
});

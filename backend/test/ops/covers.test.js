/**
 * Covers — pub/bar entry charge (1.20) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  generateCoverCode,
  isValidCoverCode,
  computeRedemption,
  lapsableCovers,
  CODE_ALPHABET,
} = require("../../src/services/cover.service");

/* -------------------------------------------------------------------------- */
/* Codes                                                                      */
/* -------------------------------------------------------------------------- */

test("cover codes are ambiguity-free: CV- + safe alphabet only", () => {
  for (let i = 0; i < 50; i += 1) {
    const code = generateCoverCode();
    assert.equal(isValidCoverCode(code), true, code);
    assert.match(code, /^CV-[2-9A-HJ-NP-Z]{6}$/);
  }
});

test("ambiguous characters never appear in a code", () => {
  for (let i = 0; i < 40; i += 1) {
    const body = generateCoverCode().slice(3);
    for (const ch of body) {
      assert.ok(CODE_ALPHABET.includes(ch), `${ch} is not in the safe alphabet`);
      assert.ok(!"0O1IL".includes(ch), `${ch} is ambiguous`);
    }
  }
});

test("a hand-typed lookalike code with 0/1 is rejected", () => {
  assert.equal(isValidCoverCode("CV-10B2CD"), false);
  assert.equal(isValidCoverCode("CV-AB"), false);
  assert.equal(isValidCoverCode("XX-ABC234"), false);
  assert.equal(isValidCoverCode(null), false);
});

/* -------------------------------------------------------------------------- */
/* Redemption                                                                 */
/* -------------------------------------------------------------------------- */

test("a cover pays the due amount when the balance covers it fully", () => {
  const result = computeRedemption({ remainingMinor: 50000, dueMinor: 30000 });
  assert.equal(result.applied_minor, 30000);
  assert.equal(result.remaining_minor, 20000);
  assert.equal(result.status, "partially_redeemed");
});

test("the due amount is capped at the remaining balance", () => {
  const result = computeRedemption({ remainingMinor: 25000, dueMinor: 30000 });
  assert.equal(result.applied_minor, 25000);
  assert.equal(result.remaining_minor, 0);
});

test("spending the last paise marks the cover fully redeemed", () => {
  const result = computeRedemption({ remainingMinor: 25000, dueMinor: 25000 });
  assert.equal(result.applied_minor, 25000);
  assert.equal(result.remaining_minor, 0);
  assert.equal(result.status, "redeemed");
});

test("negative or empty inputs redeem nothing", () => {
  assert.equal(computeRedemption({ remainingMinor: -5, dueMinor: 100 }).applied_minor, 0);
  assert.equal(computeRedemption({ remainingMinor: 100, dueMinor: 0 }).applied_minor, 0);
});

/* -------------------------------------------------------------------------- */
/* Lapsing                                                                    */
/* -------------------------------------------------------------------------- */

test("only active covers of EARLIER business days lapse", () => {
  const covers = [
    { id: 1, status: "active", business_date: "2026-10-22", remaining: 100 },
    { id: 2, status: "partially_redeemed", business_date: "2026-10-22", remaining: 250 },
    { id: 3, status: "active", business_date: "2026-10-23", remaining: 500 },
    { id: 4, status: "redeemed", business_date: "2026-10-22", remaining: 0 },
    { id: 5, status: "lapsed", business_date: "2026-10-20", remaining: 0 },
  ];
  const lapsed = lapsableCovers(covers, "2026-10-23");
  assert.deepEqual(
    lapsed.map((c) => c.id),
    [1, 2],
    "today's cover stays live, settled covers stay settled"
  );
});

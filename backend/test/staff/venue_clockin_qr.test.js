/**
 * Venue clock-in QR (4.16).
 *
 * The QR code is `base64url(claims).base64url(hmac-sha256)`; the HMAC key is
 * the venue secret, which never leaves the server. Verification rejects a
 * tampered body, a wrong secret, a foreign tenant and an expired payload.
 * A location fix is optional: nothing in the payload is required but the
 * signature, the tenant and the expiry.
 *
 * The QR helpers are pure (node:crypto), so no database is needed.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildQrPayload,
  verifyQrPayload,
  signQrBody,
} = require("../../src/services/attendance.service");

const SECRET = "venue-secret-0123456789abcdef";
const NOW = Date.parse("2026-10-22T10:00:00Z");

/* -------------------------------------------------------------------------- */
/* Sign -> verify                                                             */
/* -------------------------------------------------------------------------- */

test("a signed payload verifies for the right venue", () => {
  const signed = buildQrPayload({
    secret: SECRET,
    tenantId: 1,
    secretId: 5,
    nowMs: NOW,
  });

  assert.match(signed.payload, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

  const verification = verifyQrPayload({
    payload: signed.payload,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW + 60_000,
  });

  assert.equal(verification.valid, true);
  assert.equal(verification.claims.tid, 1);
  assert.equal(verification.claims.sid, 5);
  assert.equal(verification.claims.exp, signed.expiresAt);
  assert.ok(verification.claims.exp > Math.floor(NOW / 1000));
});

test("the payload needs no GPS fix to be valid", () => {
  const signed = buildQrPayload({ secret: SECRET, tenantId: 1, secretId: 5, nowMs: NOW });
  const verification = verifyQrPayload({
    payload: signed.payload,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW,
  });

  assert.equal(verification.valid, true);
  assert.ok(!("gps" in verification.claims) && !("lat" in verification.claims));
});

/* -------------------------------------------------------------------------- */
/* Rejections                                                                 */
/* -------------------------------------------------------------------------- */

test("a tampered body is rejected", () => {
  const signed = buildQrPayload({ secret: SECRET, tenantId: 1, secretId: 5, nowMs: NOW });
  const [body, signature] = signed.payload.split(".");
  const forged = `${body.slice(0, -2)}X.${signature}`;

  const verification = verifyQrPayload({
    payload: forged,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW,
  });

  assert.equal(verification.valid, false);
  assert.equal(verification.reason, "QR_SIGNATURE_INVALID");
});

test("a forged signature is rejected", () => {
  const signed = buildQrPayload({ secret: SECRET, tenantId: 1, secretId: 5, nowMs: NOW });
  const [body] = signed.payload.split(".");
  const forged = `${body}.${signQrBody("attacker-secret", body)}`;

  const verification = verifyQrPayload({
    payload: forged,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW,
  });

  assert.equal(verification.valid, false);
  assert.equal(verification.reason, "QR_SIGNATURE_INVALID");
});

test("a payload signed by another venue is rejected", () => {
  const signed = buildQrPayload({ secret: "other-venue-secret", tenantId: 1, secretId: 5, nowMs: NOW });

  const verification = verifyQrPayload({
    payload: signed.payload,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW,
  });

  assert.equal(verification.valid, false);
  assert.equal(verification.reason, "QR_SIGNATURE_INVALID");
});

test("a QR code of another venue is rejected", () => {
  const signed = buildQrPayload({ secret: SECRET, tenantId: 2, secretId: 5, nowMs: NOW });

  const verification = verifyQrPayload({
    payload: signed.payload,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW,
  });

  assert.equal(verification.valid, false);
  assert.equal(verification.reason, "QR_TENANT_MISMATCH");
});

test("an expired QR code is rejected", () => {
  const signed = buildQrPayload({
    secret: SECRET,
    tenantId: 1,
    secretId: 5,
    ttlSeconds: 600,
    nowMs: NOW,
  });

  const verification = verifyQrPayload({
    payload: signed.payload,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW + 601_000,
  });

  assert.equal(verification.valid, false);
  assert.equal(verification.reason, "QR_PAYLOAD_EXPIRED");
});

test("a payload from the future is rejected", () => {
  const signed = buildQrPayload({ secret: SECRET, tenantId: 1, secretId: 5, nowMs: NOW });
  const verification = verifyQrPayload({
    payload: signed.payload,
    secret: SECRET,
    tenantId: 1,
    nowMs: NOW - 10 * 60_000,
  });

  assert.equal(verification.valid, false);
  assert.equal(verification.reason, "QR_PAYLOAD_NOT_YET_VALID");
});

test("a malformed or missing payload is rejected without throwing", () => {
  for (const payload of [null, undefined, "", "garbage", `${signQrBody(SECRET, "x")}.`, "a.b.c"]) {
    const verification = verifyQrPayload({ payload, secret: SECRET, tenantId: 1, nowMs: NOW });
    assert.equal(verification.valid, false, `"${payload}" must not verify`);
  }
  const missing = verifyQrPayload({ payload: undefined, secret: SECRET, tenantId: 1 });
  assert.equal(missing.reason, "QR_PAYLOAD_MISSING");
});

test("the signature is deterministic per body and secret", () => {
  const body = "eyJ2IjoxfQ";
  assert.equal(signQrBody(SECRET, body), signQrBody(SECRET, body));
  assert.notEqual(signQrBody(SECRET, body), signQrBody("other", body));
  assert.notEqual(signQrBody(SECRET, body), signQrBody(SECRET, `${body}x`));
});

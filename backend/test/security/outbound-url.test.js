/**
 * Outbound URL safety (SSRF).
 *
 * A tenant can configure the URL the server posts to. Without a guard that is
 * a server-side request forgery primitive — the API could be made to call the
 * cloud metadata endpoint or an internal service.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const { assertSafeOutboundUrl, isPrivateAddress } = require(
  path.join(__dirname, "..", "..", "src", "utils", "urlSafety.js")
);

test("private and internal address ranges are recognised", () => {
  const blocked = [
    "127.0.0.1",
    "127.10.20.30",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
  ];
  for (const address of blocked) {
    assert.equal(isPrivateAddress(address), true, `${address} must be blocked`);
  }

  const allowed = ["8.8.8.8", "1.1.1.1", "172.32.0.1", "192.169.0.1", "2606:4700::1111"];
  for (const address of allowed) {
    assert.equal(isPrivateAddress(address), false, `${address} must be allowed`);
  }
});

test("a non-HTTP scheme is rejected", async () => {
  await assert.rejects(
    () => assertSafeOutboundUrl("file:///etc/passwd"),
    (error) => error.status === 400 && error.code === "INVALID_OUTBOUND_URL"
  );
  await assert.rejects(
    () => assertSafeOutboundUrl("gopher://example.com"),
    (error) => error.status === 400 && error.code === "INVALID_OUTBOUND_URL"
  );
});

test("a malformed URL is rejected", async () => {
  await assert.rejects(
    () => assertSafeOutboundUrl("not a url"),
    (error) => error.status === 400 && error.code === "INVALID_OUTBOUND_URL"
  );
});

test("a literal internal address is rejected", async () => {
  await assert.rejects(
    () => assertSafeOutboundUrl("http://169.254.169.254/latest/meta-data/"),
    (error) => error.status === 400 && error.code === "BLOCKED_OUTBOUND_URL"
  );
  await assert.rejects(
    () => assertSafeOutboundUrl("http://127.0.0.1:8080/admin"),
    (error) => error.status === 400 && error.code === "BLOCKED_OUTBOUND_URL"
  );
  await assert.rejects(
    () => assertSafeOutboundUrl("http://[::1]/admin"),
    (error) => error.status === 400 && error.code === "BLOCKED_OUTBOUND_URL"
  );
});

test("a public address is accepted", async () => {
  const url = await assertSafeOutboundUrl("https://example.com/webhook");
  assert.equal(url.hostname, "example.com");
  assert.equal(url.protocol, "https:");
});

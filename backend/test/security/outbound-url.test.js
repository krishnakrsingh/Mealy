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

const {
  assertSafeOutboundUrl,
  assertSafeSmtpHost,
  isPrivateAddress,
} = require(path.join(__dirname, "..", "..", "src", "utils", "urlSafety.js"));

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
    "100.127.255.255",
    "0.0.0.0",
    "198.18.0.1",
    "198.19.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "fc00::1",
    "::ffff:127.0.0.1",
  ];
  for (const address of blocked) {
    assert.equal(isPrivateAddress(address), true, `${address} must be blocked`);
  }

  const allowed = [
    "8.8.8.8",
    "1.1.1.1",
    "172.32.0.1",
    "192.169.0.1",
    "2606:4700::1111",
    "100.128.0.1",
    "198.20.0.1",
    "198.17.255.255",
  ];
  for (const address of allowed) {
    assert.equal(isPrivateAddress(address), false, `${address} must be allowed`);
  }
});

test("IPv4-mapped IPv6 in hex / expanded / URL-normalized forms is blocked", () => {
  const blocked = [
    "::ffff:7f00:1", // 127.0.0.1 in hex groups
    "::ffff:7f00:0001",
    "0:0:0:0:0:ffff:7f00:1",
    "0:0:0:0:0:ffff:a9fe:a9fe", // 169.254.169.254
    "::ffff:a9fe:a9fe",
    "0:0:0:0:0:ffff:0a00:0001", // 10.0.0.1
    "::ffff:0a00:1",
    "::7f00:1", // IPv4-compatible ::/96
  ];
  for (const address of blocked) {
    assert.equal(isPrivateAddress(address), true, `${address} must be blocked`);
  }

  const allowed = [
    "::ffff:808:808", // 8.8.8.8 via mapped form
    "0:0:0:0:0:ffff:808:808",
  ];
  for (const address of allowed) {
    assert.equal(isPrivateAddress(address), false, `${address} must be allowed`);
  }
});

test("NAT64, 6to4, Teredo, site-local and multicast are blocked", () => {
  const blocked = [
    "64:ff9b::a9fe:a9fe", // NAT64 well-known, embeds 169.254.169.254
    "64:ff9b::7f00:1", // NAT64 embeds 127.0.0.1
    "2002:7f00:1::", // 6to4 embeds 127.0.0.1
    "2002:a9fe:a9fe::", // 6to4 embeds 169.254.169.254
    // Teredo 2001:0000::/32 — client IPv4 (last 4 bytes XOR 0xffffffff) is 127.0.0.1
    "2001:0:4136:e378:8000:63bf:80ff:fffe",
    "fec0::1",
    "fec0::",
    "ff02::1",
    "ff05::1",
    "fe80::1",
    "febf::1", // still link-local /10 boundary
  ];
  for (const address of blocked) {
    assert.equal(isPrivateAddress(address), true, `${address} must be blocked`);
  }

  const allowed = [
    "64:ff9b::808:808", // NAT64 embeds 8.8.8.8
    "2002:808:808::", // 6to4 embeds 8.8.8.8
  ];
  for (const address of allowed) {
    assert.equal(isPrivateAddress(address), false, `${address} must be allowed`);
  }
  // Teredo carrying a public client IPv4 must remain allowed:
  // client 8.8.8.8 XOR 0xffffffff = f7f7 f7f7.
  assert.equal(isPrivateAddress("2001:0:4136:e378:8000:63bf:f7f7:f7f7"), false);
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

test("encoded IPv6 bypasses are rejected in URLs", async () => {
  const blockedUrls = [
    "http://[::ffff:7f00:1]/admin",
    "http://[0:0:0:0:0:ffff:a9fe:a9fe]/latest/meta-data/",
    "http://[64:ff9b::a9fe:a9fe]/admin",
    "http://[2002:7f00:1::]/admin",
    "http://[2001:0:4136:e378:8000:63bf:80ff:fffe]/admin",
    "http://[fec0::1]/admin",
    "http://[ff02::1]/admin",
    "http://198.18.0.1/admin",
  ];
  for (const url of blockedUrls) {
    await assert.rejects(
      () => assertSafeOutboundUrl(url),
      (error) => error.status === 400 && error.code === "BLOCKED_OUTBOUND_URL",
      url
    );
  }
});

test("a public address is accepted", async () => {
  const url = await assertSafeOutboundUrl("https://example.com/webhook");
  assert.equal(url.hostname, "example.com");
  assert.equal(url.protocol, "https:");
});

test("SMTP hosts pointing at private addresses are blocked", async () => {
  await assert.rejects(
    () => assertSafeSmtpHost("127.0.0.1"),
    (error) => error.status === 400 && error.code === "BLOCKED_OUTBOUND_URL"
  );
  await assert.rejects(
    () => assertSafeSmtpHost("[::ffff:7f00:1]"),
    (error) => error.status === 400 && error.code === "BLOCKED_OUTBOUND_URL"
  );
  await assert.rejects(
    () => assertSafeSmtpHost("169.254.169.254"),
    (error) => error.status === 400 && error.code === "BLOCKED_OUTBOUND_URL"
  );
  const host = await assertSafeSmtpHost("8.8.8.8");
  assert.equal(host, "8.8.8.8");
});

/**
 * Database connection options.
 *
 * The pool used to hardcode `ssl={"rejectUnauthorized":true}` into the
 * connection URL. That is the right production default, but it made every
 * self-signed MySQL (the bundled compose stack, a local container) fail the
 * TLS handshake at startup, so the only way to run was to edit code.
 *
 * These tests pin the switch: verification stays the default, and an operator
 * has to opt out explicitly.
 */

"use strict";

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const { buildPoolConfig, normaliseSslMode } = require("../../src/config/mysql.db");

const URL_OK = "mysql://app:p%40ss@db.internal:3307/restropro";

test("TLS verification is the default", () => {
  const config = buildPoolConfig(URL_OK, {});
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.equal(config.ssl.ca, undefined);
});

test("an explicit CA is passed to the TLS layer", () => {
  const ca = "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----";
  const config = buildPoolConfig(URL_OK, { DB_SSL_CA: ca });
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.equal(config.ssl.ca, ca);
});

test("DB_SSL_MODE=require encrypts without verifying a self-signed cert", () => {
  const config = buildPoolConfig(URL_OK, { DB_SSL_MODE: "require" });
  assert.equal(config.ssl.rejectUnauthorized, false);
});

test("DB_SSL_MODE=disable turns TLS off for local development", () => {
  const config = buildPoolConfig(URL_OK, { DB_SSL_MODE: "disable" });
  assert.equal(config.ssl, undefined);
});

test("an unknown TLS mode is refused instead of silently downgraded", () => {
  assert.throws(() => normaliseSslMode("maybe"), /Unknown DB_SSL_MODE/);
});

test("stacked statements stay disabled and the invalid option is gone", () => {
  const config = buildPoolConfig(URL_OK, {});
  assert.equal(config.multipleStatements, false);
  assert.equal(config.acquireTimeout, undefined);
  assert.equal(config.connectTimeout, 10000);
});

test("credentials and the database name are URL-decoded", () => {
  const config = buildPoolConfig(URL_OK, {});
  assert.equal(config.host, "db.internal");
  assert.equal(config.port, 3307);
  assert.equal(config.user, "app");
  assert.equal(config.password, "p@ss");
  assert.equal(config.database, "restropro");
});

test("a non-mysql URL is rejected", () => {
  assert.throws(() => buildPoolConfig("postgres://a:b@h/db", {}), /mysql:\/\//);
});

test("a missing DATABASE_URL is rejected with a clear message", () => {
  assert.throws(() => buildPoolConfig("", {}), /DATABASE_URL is not set/);
});

/**
 * The loyalty wallet.
 *
 * The Apple pass is only produced when the pass type material is really
 * there: without it the service must fail with a clear "not configured"
 * error instead of returning an unsigned pass.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const crypto = require("crypto");
const { test } = require("node:test");
const assert = require("node:assert/strict");

const passkit = require("../../src/services/wallet_passkit.service");
const google = require("../../src/services/wallet_google.service");

/* -------------------------------------------------------------------------- */
/* A minimal DER writer (test material only)                                   */
/* -------------------------------------------------------------------------- */

function derLength(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  let value = length;
  while (value > 0) {
    bytes.unshift(value & 0xff);
    value >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function der(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSeq(...items) {
  return der(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return der(0x31, Buffer.concat(items));
}

function derInt(content) {
  let value = content;
  if (value[0] & 0x80) value = Buffer.concat([Buffer.from([0]), value]);
  return der(0x02, value);
}

function derOid(dotted) {
  const parts = dotted.split(".").map(Number);
  const bytes = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let value = parts[i];
    const chunk = [value & 0x7f];
    value = Math.floor(value / 128);
    while (value > 0) {
      chunk.unshift((value & 0x7f) | 0x80);
      value = Math.floor(value / 128);
    }
    bytes.push(...chunk);
  }
  return der(0x06, Buffer.from(bytes));
}

function derNull() {
  return Buffer.from([0x05, 0x00]);
}

function derUtf8(text) {
  return der(0x0c, Buffer.from(text, "utf8"));
}

function derUtc(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const text = [
    pad(date.getUTCFullYear() % 100),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
    "Z",
  ].join("");
  return der(0x17, Buffer.from(text, "ascii"));
}

function derBitString(content) {
  return der(0x03, Buffer.concat([Buffer.from([0]), content]));
}

/**
 * Build a self signed certificate (PEM) for the structure test.
 */
function buildSelfSignedCertificate(privateKey, publicKey) {
  const spki = publicKey.export({ type: "spki", format: "der" });
  const name = derSeq(
    derSet(derSeq(derOid("2.5.4.3"), derUtf8("RestroPro Test CA")))
  );

  const tbs = derSeq(
    der(0xa0, derInt(Buffer.from([2]))),
    derInt(Buffer.from([1])),
    derSeq(derOid("1.2.840.113549.1.1.11"), derNull()),
    name,
    derSeq(derUtc(new Date("2026-01-01T00:00:00Z")), derUtc(new Date("2030-01-01T00:00:00Z"))),
    name,
    spki
  );

  const signature = crypto.sign("sha256", tbs, privateKey);
  const certificate = derSeq(
    tbs,
    derSeq(derOid("1.2.840.113549.1.1.11"), derNull()),
    derBitString(signature)
  );

  const base64 = certificate.toString("base64").replace(/(.{64})/g, "$1\n");
  return `-----BEGIN CERTIFICATE-----\n${base64}\n-----END CERTIFICATE-----\n`;
}

/* -------------------------------------------------------------------------- */
/* Tests                                                                        */
/* -------------------------------------------------------------------------- */

test("without the Apple material the pass is refused", () => {
  const config = passkit.readConfig({});
  const state = passkit.isConfigured(config);

  assert.equal(state.configured, false);
  assert.ok(state.missing.length >= 3);
  assert.ok(state.missing.some((entry) => entry.includes("APPLE_PASS_TYPE_ID")));

  assert.throws(
    () => passkit.assertConfigured(config),
    (error) => {
      assert.equal(error.code, "PASSKIT_NOT_CONFIGURED");
      assert.equal(error.status, 501);
      assert.match(error.message, /not configured/i);
      return true;
    }
  );
});

test("a pass is never produced when the material is missing", () => {
  assert.throws(
    () => passkit.createPassBundle({ serialNumber: "x" }, passkit.readConfig({})),
    (error) => {
      assert.equal(error.code, "PASSKIT_NOT_CONFIGURED");
      return true;
    }
  );
});

test("the pass description carries the serial, the barcode and the tag", () => {
  const pass = passkit.buildPassJson({
    serialNumber: "rp-1-2-abcdef",
    passTypeId: "pass.com.restropro.loyalty",
    teamId: "TEAM123456",
    organizationName: "RestroPro Test Kitchen",
    memberName: "Alice",
    points: 120,
    stamps: 2,
    tierName: "Silver",
    barcodeMessage: "lc_abc",
    authenticationToken: "token",
    webServiceUrl: "https://api.example.com/pass",
    lastUpdated: "2026-10-22T10:00:00.000Z",
  });

  assert.equal(pass.serialNumber, "rp-1-2-abcdef");
  assert.equal(pass.passTypeIdentifier, "pass.com.restropro.loyalty");
  assert.equal(pass.teamIdentifier, "TEAM123456");
  assert.equal(pass.loyaltyBalance.primary, 120);
  assert.equal(pass.loyaltyBalance.secondary, 2);
  assert.equal(pass.barcode.message, "lc_abc");
  assert.equal(pass.barcode.format, "PKBarcodeFormatQR");
  assert.equal(pass.webServiceURL, "https://api.example.com/pass");
  assert.equal(pass.authenticationToken, "token");
  assert.equal(pass.userInfo.lastUpdated, "2026-10-22T10:00:00.000Z");
});

test("the manifest holds the SHA-1 digest of every file", () => {
  const files = {
    "pass.json": Buffer.from("{}", "utf8"),
    "icon.png": Buffer.from("png", "utf8"),
  };

  const manifest = passkit.buildManifest(files);

  assert.equal(Object.keys(manifest).length, 2);
  assert.equal(manifest["pass.json"], crypto.createHash("sha1").update(files["pass.json"]).digest("hex"));
  assert.equal(manifest["icon.png"], crypto.createHash("sha1").update(files["icon.png"]).digest("hex"));
});

test("the artwork is a real PNG", () => {
  const png = passkit.createSolidPng(29, 29);

  assert.deepEqual([...png.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.toString("ascii", 12, 16), "IHDR");
  assert.equal(png.readUInt32BE(16), 29);
  assert.equal(png.readUInt32BE(20), 29);
});

test("the ZIP container holds every file of the pass", () => {
  const entries = {
    "pass.json": Buffer.from("{}", "utf8"),
    "manifest.json": Buffer.from("{}", "utf8"),
    signature: Buffer.from([1, 2, 3, 4]),
  };

  const zip = passkit.createZip(entries);
  const read = passkit.readZip(zip);

  assert.deepEqual(Object.keys(read).sort(), ["manifest.json", "pass.json", "signature"]);
  assert.equal(read["pass.json"].toString("utf8"), "{}");
  assert.deepEqual([...read.signature], [1, 2, 3, 4]);
});

test("the serial number of a member pass is unique", () => {
  const first = passkit.buildSerialNumber(1, 7);
  const second = passkit.buildSerialNumber(1, 7);

  assert.match(first, /^rp-1-7-[0-9a-f]{12}$/);
  assert.notEqual(first, second);
});

test("the CMS signature carries the certificate chain", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const certificatePem = buildSelfSignedCertificate(privateKey, publicKey);

  // Node must be able to read the certificate back — the pass service does
  // the same.
  const certificate = new crypto.X509Certificate(certificatePem);
  assert.match(certificate.subject, /RestroPro Test CA/);

  const signature = passkit.buildCmsSignature({
    manifest: Buffer.from(JSON.stringify({ "pass.json": "abc" }), "utf8"),
    certificatePem,
    keyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
    wwdrPem: certificatePem,
  });

  // A DER SEQUENCE that holds the signedData.
  assert.equal(signature[0], 0x30);

  const hex = signature.toString("hex");
  // The content type OID of a signedData (1.2.840.113549.1.7.2).
  assert.ok(hex.includes("2a864886f70d010702"), "expected the signedData content type");
  // The SHA-1 digest algorithm (1.3.14.3.2.26).
  assert.ok(hex.includes("2b0e03021a"), "expected the SHA-1 OID");
  // The certificate itself is part of the signature.
  assert.ok(hex.includes(certificate.serialNumber), "expected the signer certificate in the chain");
});

test("the Google Wallet save URL points at the object", () => {
  assert.equal(
    google.buildSaveUrl("restropro.member.7"),
    "https://pay.google.com/gp/v/save/restropro.member.7"
  );
});

test("the Google loyalty object carries the balance", () => {
  const object = google.buildLoyaltyObject({
    objectId: "restropro.member.7",
    classId: "restropro.loyalty.1",
    accountName: "Alice",
    points: 250,
  });

  assert.equal(object.id, "restropro.member.7");
  assert.equal(object.classId, "restropro.loyalty.1");
  assert.equal(object.state, "ACTIVE");
  assert.equal(object.loyaltyPoints.balance, 250);
});

test("the Google loyalty class carries the programme", () => {
  const klass = google.buildLoyaltyClass({
    classId: "restropro.loyalty.1",
    issuerName: "RestroPro",
    programName: "Gold Card",
  });

  assert.equal(klass.id, "restropro.loyalty.1");
  assert.equal(klass.programName, "Gold Card");
  assert.equal(klass.issuerName, "RestroPro");
});

test("the Google API is not called without an access token", () => {
  assert.throws(
    () => google.googleRequest({ method: "GET", path: "/loyaltyObject/1", accessToken: null }),
    (error) => {
      assert.equal(error.code, "GOOGLE_WALLET_NO_TOKEN");
      return true;
    }
  );
});

test("a push is only reported as delivered when it was really sent", () => {
  const wallet = require("../../src/services/wallet.service");

  assert.equal(wallet.summarizePush([{ platform: "apple", status: "skipped" }]).delivered, false);
  assert.equal(wallet.summarizePush([{ platform: "apple", status: "failed" }]).delivered, false);
  assert.equal(wallet.summarizePush([]).delivered, false);
  assert.equal(
    wallet.summarizePush([
      { platform: "apple", status: "skipped" },
      { platform: "google", status: "sent" },
    ]).delivered,
    true
  );
  assert.equal(wallet.summarizePush([{ platform: "apple", status: "sent" }]).delivered, true);
});

test("the PassKit web service call reports the HTTP status", async () => {
  const wallet = require("../../src/services/wallet.service");

  const requestImpl = (url, options, callback) => {
    const response = { statusCode: 200, on: (event, handler) => handler() };
    const request = { on: () => {}, write: () => {}, end: () => callback(response) };
    return request;
  };

  const result = await wallet.callPassKitWebService({
    passTypeId: "pass.com.restropro.loyalty",
    serialNumber: "rp-1-2-abcdef",
    authenticationToken: "token",
    tag: "120-1",
    requestImpl,
  });

  assert.equal(result.status, 200);
});

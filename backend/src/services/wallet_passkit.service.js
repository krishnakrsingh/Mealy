/**
 * Apple Wallet (PassKit) passes.
 *
 * A `.pkpass` is a ZIP archive that holds
 *   pass.json       the pass description
 *   manifest.json   the SHA-1 digest of every other file
 *   signature       a CMS (PKCS#7) detached signature of manifest.json
 *   icon.png, logo.png, strip.png, thumbnail.png   the artwork
 *
 * The barcode is NOT an image: PassKit renders it on the device from the
 * `barcode` object of pass.json.
 *
 * SIGNING
 * -------
 * Signing needs three pieces of material that Apple only hands to the pass
 * type owner:
 *   - the pass type certificate (the "leaf"),
 *   - its private key (a .p8),
 *   - the Apple WWDR intermediate certificate.
 *
 * They are loaded from the environment. When any of them is missing the
 * service refuses to produce a pass: a pass that is not really signed would be
 * rejected by every iPhone, so returning one would be a lie. The caller gets a
 * clear "not configured" error instead.
 *
 * The CMS signature is assembled here (Node's crypto only produces the raw
 * RSA signature, not the SignedData structure Apple expects) and carries the
 * WWDR certificate so the chain validates on the device.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { AppError } = require("../utils/errors");

/* -------------------------------------------------------------------------- */
/* Configuration                                                                */
/* -------------------------------------------------------------------------- */

/** The environment variables the pass type material is read from. */
const CONFIG_KEYS = {
  passTypeId: "APPLE_PASS_TYPE_ID",
  teamId: "APPLE_PASS_TEAM_ID",
  organizationName: "APPLE_PASS_ORGANIZATION_NAME",
  certificate: "APPLE_PASS_CERTIFICATE",
  certificatePath: "APPLE_PASS_CERTIFICATE_PATH",
  key: "APPLE_PASS_KEY",
  keyPath: "APPLE_PASS_KEY_PATH",
  wwdr: "APPLE_PASS_WWDR_CERTIFICATE",
  wwdrPath: "APPLE_PASS_WWDR_CERTIFICATE_PATH",
  webServiceUrl: "APPLE_PASS_WEBSERVICE_URL",
};

/**
 * Read a file if it exists, otherwise return null.
 * @param {string} filePath
 * @returns {string|null}
 */
function readMaybeFile(filePath) {
  if (!filePath) return null;
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, "utf8");
  } catch (error) {
    return null;
  }
}

/**
 * Load the Apple signing configuration.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {object} the configuration and the list of missing pieces
 */
function readConfig(env = process.env) {
  const certificate =
    env[CONFIG_KEYS.certificate] || readMaybeFile(env[CONFIG_KEYS.certificatePath]) || null;
  const key = env[CONFIG_KEYS.key] || readMaybeFile(env[CONFIG_KEYS.keyPath]) || null;
  const wwdr = env[CONFIG_KEYS.wwdr] || readMaybeFile(env[CONFIG_KEYS.wwdrPath]) || null;

  const config = {
    passTypeId: env[CONFIG_KEYS.passTypeId] || null,
    teamId: env[CONFIG_KEYS.teamId] || null,
    organizationName: env[CONFIG_KEYS.organizationName] || null,
    certificate,
    key,
    wwdr,
    webServiceUrl: env[CONFIG_KEYS.webServiceUrl] || null,
  };

  const missing = [];
  if (!config.passTypeId) missing.push(CONFIG_KEYS.passTypeId);
  if (!config.certificate) missing.push(`${CONFIG_KEYS.certificate} (or ${CONFIG_KEYS.certificatePath})`);
  if (!config.key) missing.push(`${CONFIG_KEYS.key} (or ${CONFIG_KEYS.keyPath})`);
  if (!config.wwdr) missing.push(`${CONFIG_KEYS.wwdr} (or ${CONFIG_KEYS.wwdrPath})`);

  return { ...config, missing };
}

/**
 * Is the Apple Wallet integration configured?
 *
 * @param {object} [config] the result of `readConfig()`
 * @returns {{configured:boolean, missing:string[]}}
 */
function isConfigured(config = readConfig()) {
  const missing = config.missing || [];
  return { configured: missing.length === 0, missing };
}

/**
 * Refuse to continue when the Apple material is missing.
 *
 * @param {object} [config]
 * @throws {AppError} 501 PASSKIT_NOT_CONFIGURED
 */
function assertConfigured(config = readConfig()) {
  const state = isConfigured(config);
  if (state.configured) return config;

  throw new AppError(
    501,
    "PASSKIT_NOT_CONFIGURED",
    "Apple Wallet is not configured on this server. An Apple pass type certificate, its private key and the Apple WWDR certificate are required.",
    { missing: state.missing }
  );
}

/* -------------------------------------------------------------------------- */
/* pass.json                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Build the pass description.
 *
 * @param {object} input
 * @param {string} input.serialNumber
 * @param {string} input.passTypeId
 * @param {string} input.organizationName
 * @param {string} input.memberName
 * @param {number} input.points
 * @param {number} [input.stamps]
 * @param {string} [input.tierName]
 * @param {string} [input.barcodeMessage]
 * @param {string} [input.logoText]
 * @param {string} [input.webServiceUrl]
 * @param {string} [input.authenticationToken]
 * @param {string} [input.lastUpdated] ISO date of the last balance change
 * @param {string} [input.backgroundColor]
 * @param {string} [input.foregroundColor]
 * @param {string} [input.labelColor]
 * @returns {object} the pass.json document
 */
function buildPassJson(input = {}) {
  const serialNumber = String(input.serialNumber || "");
  const points = Number(input.points || 0);
  const stamps = Number(input.stamps || 0);

  const pass = {
    formatVersion: 1,
    passTypeIdentifier: String(input.passTypeId || ""),
    serialNumber,
    teamIdentifier: String(input.teamId || ""),
    organizationName: String(input.organizationName || "Loyalty"),
    description: `${String(input.organizationName || "Loyalty")} loyalty card`,
    foregroundColor: input.foregroundColor || "rgb(255, 255, 255)",
    backgroundColor: input.backgroundColor || "rgb(21, 91, 74)",
    labelColor: input.labelColor || "rgb(255, 255, 255)",
    logoText: input.logoText || String(input.tierName || "Loyalty"),
    userInfo: { lastUpdated: input.lastUpdated || new Date().toISOString() },
    barcodes: [
      {
        format: "PKBarcodeFormatQR",
        message: String(input.barcodeMessage || serialNumber),
        messageEncoding: "iso-8859-1",
        altText: String(input.memberName || "Loyalty card"),
      },
    ],
    barcode: {
      format: "PKBarcodeFormatQR",
      message: String(input.barcodeMessage || serialNumber),
      messageEncoding: "iso-8859-1",
      altText: String(input.memberName || "Loyalty card"),
    },
    associatedStoreIdentifiers: input.storeIdentifiers || undefined,
    loyaltyBalance: {
      primary: points,
      secondary: stamps,
      labelType: input.labelType || "POINTS",
    },
    serializationNumber: String(points),
  };

  if (input.webServiceUrl) {
    pass.webServiceURL = String(input.webServiceUrl);
  }
  if (input.authenticationToken) {
    pass.authenticationToken = String(input.authenticationToken);
  }

  return pass;
}

/* -------------------------------------------------------------------------- */
/* Images                                                                       */
/* -------------------------------------------------------------------------- */

/** The CRC-32 table (used by both the PNG and the ZIP writers). */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

/**
 * The CRC-32 of a buffer.
 * @param {Buffer} buffer
 * @returns {number} unsigned 32 bit
 */
function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ -1) >>> 0;
}

/**
 * A PNG chunk (length + type + data + crc).
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/**
 * A solid colour PNG.
 *
 * The artwork is generated instead of being shipped as a binary blob, so a
 * tenant can regenerate a pass with its own colours without any asset
 * pipeline.
 *
 * @param {number} width
 * @param {number} height
 * @param {[number,number,number,number]} [rgba]
 * @returns {Buffer}
 */
function createSolidPng(width, height, rgba = [21, 91, 74, 255]) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));

  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y += 1) {
    const rowStart = y * (1 + w * 4);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < w; x += 1) {
      const offset = rowStart + 1 + x * 4;
      raw[offset] = rgba[0];
      raw[offset + 1] = rgba[1];
      raw[offset + 2] = rgba[2];
      raw[offset + 3] = rgba[3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * The artwork of a pass.
 * @param {object} [options]
 * @returns {Object<string, Buffer>}
 */
function buildImages(options = {}) {
  const background = options.backgroundColor || "rgb(21, 91, 74)";
  const match = background.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/i);
  const rgba = match
    ? [Number(match[1]), Number(match[2]), Number(match[3]), 255]
    : [21, 91, 74, 255];

  return {
    "icon.png": createSolidPng(29, 29, rgba),
    "logo.png": createSolidPng(160, 160, rgba),
    "strip.png": createSolidPng(584, 280, rgba),
    "thumbnail.png": createSolidPng(90, 90, rgba),
  };
}

/* -------------------------------------------------------------------------- */
/* Manifest                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The manifest of a pass: the SHA-1 digest of every file except the manifest
 * itself and the signature.
 *
 * @param {Object<string, Buffer>} files
 * @returns {Object<string, string>}
 */
function buildManifest(files = {}) {
  const manifest = {};
  for (const [name, content] of Object.entries(files)) {
    if (name === "manifest.json" || name === "signature") continue;
    manifest[name] = crypto.createHash("sha1").update(content).digest("hex");
  }
  return manifest;
}

/* -------------------------------------------------------------------------- */
/* The CMS (PKCS#7) signature                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Encode a DER length.
 * @param {number} length
 * @returns {Buffer}
 */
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

/**
 * Encode a DER value.
 * @param {number} tag
 * @param {Buffer} content
 * @returns {Buffer}
 */
function der(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

/**
 * A DER SEQUENCE.
 * @param {...Buffer} items
 * @returns {Buffer}
 */
function derSequence(...items) {
  return der(0x30, Buffer.concat(items));
}

/**
 * A DER SET.
 * @param {...Buffer} items
 * @returns {Buffer}
 */
function derSet(...items) {
  return der(0x31, Buffer.concat(items));
}

/**
 * A DER INTEGER.
 * @param {Buffer} content
 * @returns {Buffer}
 */
function derInteger(content) {
  let value = content;
  // A leading zero is needed when the high bit is set.
  if (value[0] & 0x80) value = Buffer.concat([Buffer.from([0]), value]);
  return der(0x02, value);
}

/**
 * A DER OBJECT IDENTIFIER.
 * @param {string} dotted
 * @returns {Buffer}
 */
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

/**
 * A DER OCTET STRING.
 * @param {Buffer} content
 * @returns {Buffer}
 */
function derOctetString(content) {
  return der(0x04, content);
}

/**
 * A DER NULL.
 * @returns {Buffer}
 */
function derNull() {
  return Buffer.from([0x05, 0x00]);
}

/**
 * A DER UTCTime.
 * @param {Date} date
 * @returns {Buffer}
 */
function derUtcTime(date) {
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

/**
 * A DER [context] EXPLICIT value.
 * @param {number} number
 * @param {Buffer} content
 * @returns {Buffer}
 */
function derExplicit(number, content) {
  return der(0xa0 | number, content);
}

/**
 * Read one DER element.
 *
 * @param {Buffer} buffer
 * @param {number} [offset]
 * @returns {{tag:number, start:number, end:number, contentStart:number, contentEnd:number}}
 */
function readDer(buffer, offset = 0) {
  const tag = buffer[offset];
  let index = offset + 1;
  let length = buffer[index];
  index += 1;
  if (length & 0x80) {
    const count = length & 0x7f;
    length = 0;
    for (let i = 0; i < count; i += 1) {
      length = length * 256 + buffer[index];
      index += 1;
    }
  }
  const contentStart = index;
  const contentEnd = contentStart + length;
  return { tag, start: offset, end: contentEnd, contentStart, contentEnd };
}

/**
 * The issuer name and the serial number of a certificate, as raw DER.
 *
 * @param {Buffer} certificateDer
 * @returns {{issuer:Buffer, serial:Buffer}}
 */
function readIssuerAndSerial(certificateDer) {
  const certificate = readDer(certificateDer, 0);
  const tbs = readDer(certificateDer, certificate.contentStart);

  let cursor = tbs.contentStart;
  const version = readDer(certificateDer, cursor);
  // The version is optional ([0] EXPLICIT); when it is absent the serial
  // number is the first element.
  if (version.tag === 0xa0) cursor = version.end;

  const serial = readDer(certificateDer, cursor);
  cursor = serial.end;

  const signature = readDer(certificateDer, cursor);
  cursor = signature.end;

  const issuer = readDer(certificateDer, cursor);

  return {
    issuer: certificateDer.slice(issuer.start, issuer.end),
    serial: certificateDer.slice(serial.start, serial.end),
  };
}

/**
 * Build the CMS SignedData of a manifest.
 *
 * @param {object} input
 * @param {Buffer} input.manifest the raw manifest bytes that are signed
 * @param {string} input.certificatePem the pass type certificate
 * @param {string} input.keyPem the private key of that certificate
 * @param {string} [input.wwdrPem] the Apple WWDR intermediate certificate
 * @param {Date} [input.signingTime]
 * @returns {Buffer} the DER encoded SignedData
 */
function buildCmsSignature(input = {}) {
  const certificatePem = String(input.certificatePem || "");
  const keyPem = String(input.keyPem || "");

  const certificate = new crypto.X509Certificate(certificatePem);
  const certificateDer = certificate.raw;

  const chain = [certificateDer];
  if (input.wwdrPem) {
    const wwdr = new crypto.X509Certificate(String(input.wwdrPem));
    chain.push(wwdr.raw);
  }

  const { issuer, serial } = readIssuerAndSerial(certificateDer);

  const digest = crypto.createHash("sha1").update(input.manifest).digest();
  const signingTime = input.signingTime || new Date();

  const contentTypeAttribute = derSequence(
    derOid("1.2.840.113549.1.9.3"),
    derSet(derOid("1.2.840.113549.1.7.1"))
  );
  const signingTimeAttribute = derSequence(
    derOid("1.2.840.113549.1.9.5"),
    derSet(derUtcTime(signingTime))
  );
  const messageDigestAttribute = derSequence(
    derOid("1.2.840.113549.1.9.4"),
    derSet(derOctetString(digest))
  );

  // The signature is computed over the SET OF attributes (tag 0x31).
  const attributesContent = Buffer.concat([
    contentTypeAttribute,
    signingTimeAttribute,
    messageDigestAttribute,
  ]);
  const attributesForSigning = der(0x31, attributesContent);
  const signature = crypto.sign("sha1", attributesForSigning, keyPem);

  const signerInfo = derSequence(
    derInteger(Buffer.from([1])),
    derSequence(issuer, serial),
    derSequence(derOid("1.3.14.3.2.26"), derNull()),
    derSequence(derOid("1.2.840.113549.1.1.1"), derNull()),
    der(0xa0, attributesContent), // [0] IMPLICIT SET OF Attribute
    derOctetString(signature)
  );

  const signedData = derSequence(
    derInteger(Buffer.from([1])),
    derSet(derSequence(derOid("1.3.14.3.2.26"), derNull())),
    derSequence(derOid("1.2.840.113549.1.7.1")),
    der(0xa0, Buffer.concat(chain)), // [0] IMPLICIT SET OF Certificate
    derSet(signerInfo)
  );

  return derSequence(derOid("1.2.840.113549.1.7.2"), derExplicit(0, signedData));
}

/* -------------------------------------------------------------------------- */
/* The ZIP container                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Build a ZIP archive (stored, no compression).
 *
 * @param {Object<string, Buffer>} entries
 * @returns {Buffer}
 */
function createZip(entries = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const nameBuffer = Buffer.from(name, "utf8");
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
    const checksum = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(0, 8); // method: stored
    localHeader.writeUInt16LE(0, 10); // time
    localHeader.writeUInt16LE(0x21, 12); // date (1980-01-01)
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    locals.push(localHeader, nameBuffer, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x21, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra
    centralHeader.writeUInt16LE(0, 32); // comment
    centralHeader.writeUInt16LE(0, 34); // disk
    centralHeader.writeUInt16LE(0, 36); // internal attributes
    centralHeader.writeUInt32LE(0, 38); // external attributes
    centralHeader.writeUInt32LE(offset, 42); // local header offset

    centrals.push(centralHeader, nameBuffer);
    offset += localHeader.length + nameBuffer.length + data.length;
  }

  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuffer, end]);
}

/* -------------------------------------------------------------------------- */
/* The pass bundle                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The serial number of a member's pass.
 * @param {number} tenantId
 * @param {number} membershipId
 * @returns {string}
 */
function buildSerialNumber(tenantId, membershipId) {
  return `rp-${tenantId}-${membershipId}-${crypto.randomBytes(6).toString("hex")}`;
}

/**
 * Build the complete `.pkpass` bundle.
 *
 * @param {object} input
 * @param {string} input.serialNumber
 * @param {string} [input.passTypeId]
 * @param {string} [input.organizationName]
 * @param {string} [input.memberName]
 * @param {number} [input.points]
 * @param {number} [input.stamps]
 * @param {string} [input.tierName]
 * @param {string} [input.barcodeMessage]
 * @param {string} [input.webServiceUrl]
 * @param {string} [input.authenticationToken]
 * @param {string} [input.lastUpdated]
 * @param {object} [config] the Apple configuration
 * @returns {{buffer:Buffer, manifest:object, pass:object, files:Object<string, Buffer>}}
 */
function createPassBundle(input = {}, config = readConfig()) {
  const settings = assertConfigured(config);

  const pass = buildPassJson({
    ...input,
    passTypeId: input.passTypeId || settings.passTypeId,
    organizationName: input.organizationName || settings.organizationName || "Loyalty",
    teamId: settings.teamId,
    webServiceUrl: input.webServiceUrl || settings.webServiceUrl || null,
  });

  const images = buildImages({ backgroundColor: pass.backgroundColor });

  const files = {
    "pass.json": Buffer.from(JSON.stringify(pass, null, 2), "utf8"),
    ...images,
  };

  const manifest = buildManifest(files);
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");

  const signature = buildCmsSignature({
    manifest: manifestBytes,
    certificatePem: settings.certificate,
    keyPem: settings.key,
    wwdrPem: settings.wwdr,
  });

  const bundle = {
    ...files,
    "manifest.json": manifestBytes,
    signature,
  };

  return { buffer: createZip(bundle), manifest, pass, files: bundle };
}

/**
 * Read the entries of a ZIP archive (used by the tests and by the tooling).
 * @param {Buffer} buffer
 * @returns {Object<string, Buffer>}
 */
function readZip(buffer) {
  const entries = {};
  let offset = 0;

  while (offset + 4 <= buffer.length) {
    const signature = buffer.readUInt32LE(offset);
    if (signature !== 0x04034b50) break;

    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.slice(nameStart, nameStart + nameLength).toString("utf8");
    const dataStart = nameStart + nameLength + extraLength;

    if (method !== 0) {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }

    entries[name] = buffer.slice(dataStart, dataStart + compressedSize);
    offset = dataStart + compressedSize;
  }

  return entries;
}

module.exports = {
  CONFIG_KEYS,
  readConfig,
  isConfigured,
  assertConfigured,
  buildPassJson,
  buildManifest,
  buildImages,
  createSolidPng,
  crc32,
  buildSerialNumber,
  buildCmsSignature,
  readIssuerAndSerial,
  readDer,
  createZip,
  readZip,
  createPassBundle,
  path,
};

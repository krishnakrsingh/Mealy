/**
 * Barcode rendering — pure JS, no dependencies (QR excepted).
 *
 * Supported symbologies:
 *   CODE128 (B + auto C for digit runs), EAN13, EAN8, UPCA, CODE39, ITF14, QR.
 *
 * Everything here is deterministic and unit tested:
 *   - Code128 checksum (mod 103) against published vectors
 *   - EAN13/8/UPC-A check digits (GS1 mod 10) against published vectors
 *   - the standard EAN L/G/R 7-module digit patterns
 *   - Code39 (mod 43 optional) from the ISO 16388 element table
 *   - ITF-14 (Interleaved 2 of 5 + GS1 check digit)
 *
 * A symbology encoding returns a `modules` string of "1" (ink) / "0" (paper)
 * for a single row; the label rasteriser turns it into ESC/POS dot rows.
 */

const { AppError } = require("../utils/errors");

/* -------------------------------------------------------------------------- *
 * Code 128
 * -------------------------------------------------------------------------- */

/**
 * The standard Code 128 width table. Index = symbol value (0..106); the string
 * holds the widths of the 6 bar/space elements (bar first), plus the stop
 * pattern (7 elements) as entry 107.
 */
const CODE128_PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213",
  "122312", "132212", "221213", "221312", "231212", "112232", "122132",
  "122231", "113222", "123122", "123221", "223211", "221132", "221231",
  "213212", "223112", "312131", "311222", "321122", "321221", "312212",
  "322112", "322211", "212123", "212321", "232121", "111323", "131123",
  "131321", "112313", "132113", "132311", "211313", "231113", "231311",
  "112133", "112331", "132131", "113123", "113321", "133121", "313121",
  "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111",
  "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114",
  "413111", "241112", "134111", "111242", "121142", "121241", "114212",
  "124112", "124211", "411212", "421112", "421211", "212141", "214121",
  "412121", "111143", "111341", "131141", "114113", "114311", "411113",
  "411311", "113141", "114131", "311141", "411131",
  "211412", // 103 start A
  "211214", // 104 start B
  "211232", // 105 start C
  "2331112", // stop
];

const CODE128_START_A = 103;
const CODE128_START_B = 104;
const CODE128_START_C = 105;
const CODE128_STOP = 106;
const CODE128_SHIFT_VALUES = { START_A: 103, START_B: 104, START_C: 105 };

/**
 * Pure: Code 128 checksum (mod 103) over the symbol values.
 * @param {Array<number>} values symbol values INCLUDING the start code
 * @returns {number}
 */
function code128Checksum(values) {
  // ISO/IEC 15417: checksum = (start value + 1*val[1] + 2*val[2] + ...) mod 103.
  // The start code participates with weight 1.
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += (i === 0 ? 1 : i) * values[i];
  }
  return sum % 103;
}

/** ASCII value of a Code B character (32..126 -> 0..102, 103+ reserved). */
function codeBValue(char) {
  const code = char.charCodeAt(0);
  if (code < 32 || code > 126) return null;
  return code - 32;
}

/**
 * Encode text to Code 128 symbol values.
 * Uses code set B; pure digit runs of 4+ characters use code set C.
 *
 * @param {string} text
 * @returns {{values: Array<number>, checkValue: number, codesetStart: string}}
 */
function code128Values(text) {
  const value = String(text ?? "");
  if (!value.length) throw AppError.badRequest("BARCODE_EMPTY", "Barcode value is empty");

  const values = [];
  let i = 0;
  const isDigitRun = (from, min) => {
    let n = 0;
    while (from + n < value.length && value[from + n] >= "0" && value[from + n] <= "9") n += 1;
    return n >= min ? n : 0;
  };

  if (/^\d{4,}$/.test(value)) {
    values.push(CODE128_START_C);
    while (i < value.length) {
      if (value.length - i === 1) {
        // Single leftover digit: switch to code set B for the last digit.
        // 100 = "Code B" latch, valid from within code C.
        values.push(100);
        values.push(codeBValue(value[i]));
        i += 1;
        break;
      }
      values.push(Number(value.slice(i, i + 2)));
      i += 2;
    }
    return finish128(values, "C");
  }

  values.push(CODE128_START_B);
  while (i < value.length) {
    const run = isDigitRun(i, 6);
    if (run && run % 2 === 0) {
      values.push(99); // Code C
      while (run > 0) {
        values.push(Number(value.slice(i, i + 2)));
        i += 2;
        run -= 2;
      }
      continue;
    }
    const byte = codeBValue(value[i]);
    if (byte === null) {
      throw AppError.badRequest("BARCODE_INVALID_CHAR", `Character not encodable in Code 128: ${value[i]}`);
    }
    values.push(byte);
    i += 1;
  }
  return finish128(values, "B");
}

function finish128(values, startSet) {
  const checkValue = code128Checksum(values);
  return { values, checkValue, codesetStart: startSet };
}

/**
 * Pure: Code 128 -> module string ("1" ink, "0" paper).
 * @param {string} text
 * @returns {{modules: string, moduleCount: number, checkValue: number}}
 */
function code128(text) {
  const { values, checkValue, codesetStart } = code128Values(text);
  const widths = [...values, checkValue, CODE128_STOP].map((v) => CODE128_PATTERNS[v]);
  const modules = widthsToModules(widths.join(""));
  return { modules, moduleCount: modules.length, checkValue, codesetStart, values };
}

/** Expand a Code128 width digit string (6 or 7 elements) to a module string. */
function widthsToModules(widths) {
  let out = "";
  let isInk = true;
  for (const ch of widths) {
    const width = Number(ch);
    out += (isInk ? "1" : "0").repeat(width);
    isInk = !isInk;
  }
  return out;
}

/* -------------------------------------------------------------------------- *
 * EAN-13 / EAN-8 / UPC-A
 * -------------------------------------------------------------------------- */

const EAN_L = [
  "0001101", "0011001", "0010011", "0111101", "0100011",
  "0110001", "0101111", "0111011", "0110111", "0001011",
];
const EAN_G = [
  "0100111", "0110011", "0011011", "0100001", "0011101",
  "0111001", "0000101", "0010001", "0001001", "0010111",
];
const EAN_R = [
  "1110010", "1100110", "1101100", "1000010", "1011100",
  "1001110", "1010000", "1000100", "1001000", "1110100",
];

/** Structure of the 6 left digits, indexed by the first (implicit) digit. */
const EAN13_PARITY = [
  "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
  "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL",
];

/**
 * Pure: GS1 mod-10 check digit (weights 1,3,1,3... from the left).
 * @param {string} digits
 * @returns {number}
 */
function gs1CheckDigit(digits) {
  const value = String(digits ?? "").replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < value.length; i += 1) {
    sum += Number(value[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10;
}

const EAN_GUARD = "101";
const EAN_CENTRE = "01010";

/**
 * EAN-13: 12 digits (check appended) or 13 digits (check validated).
 * @param {string} value
 * @returns {{modules: string, digits: string, checkDigit: number}}
 */
function ean13(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length !== 12 && digits.length !== 13) {
    throw AppError.badRequest("BARCODE_INVALID", `EAN-13 needs 12 or 13 digits, got ${digits.length}`);
  }
  const checkDigit = gs1CheckDigit(digits.slice(0, 12));
  const full = digits.length === 12 ? digits + String(checkDigit) : digits;
  if (Number(full[12]) !== checkDigit) {
    throw AppError.badRequest(
      "BARCODE_CHECK_DIGIT",
      `EAN-13 check digit mismatch: expected ${checkDigit}, got ${full[12]}`
    );
  }

  const parity = EAN13_PARITY[Number(full[0])];
  let modules = EAN_GUARD;
  for (let i = 0; i < 6; i += 1) {
    const digit = Number(full[1 + i]);
    modules += parity[i] === "G" ? EAN_G[digit] : EAN_L[digit];
  }
  modules += EAN_CENTRE;
  for (let i = 0; i < 6; i += 1) {
    modules += EAN_R[Number(full[7 + i])];
  }
  modules += EAN_GUARD;

  return { modules, digits: full, checkDigit };
}

/**
 * EAN-8: 7 digits (check appended) or 8 digits (validated).
 * Left field all L, right field all R.
 */
function ean8(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length !== 7 && digits.length !== 8) {
    throw AppError.badRequest("BARCODE_INVALID", `EAN-8 needs 7 or 8 digits, got ${digits.length}`);
  }
  const checkDigit = gs1CheckDigit(digits.slice(0, 7));
  const full = digits.length === 7 ? digits + String(checkDigit) : digits;
  if (Number(full[7]) !== checkDigit) {
    throw AppError.badRequest("BARCODE_CHECK_DIGIT", `EAN-8 check digit mismatch: expected ${checkDigit}`);
  }

  let modules = EAN_GUARD;
  for (let i = 0; i < 4; i += 1) modules += EAN_L[Number(full[i])];
  modules += EAN_CENTRE;
  for (let i = 0; i < 4; i += 1) modules += EAN_R[Number(full[4 + i])];
  modules += EAN_GUARD;
  return { modules, digits: full, checkDigit };
}

/** UPC-A is EAN-13 with an implicit leading zero. 11 or 12 digits. */
function upca(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length !== 11 && digits.length !== 12) {
    throw AppError.badRequest("BARCODE_INVALID", `UPC-A needs 11 or 12 digits, got ${digits.length}`);
  }
  const encoded = ean13(`0${digits}`);
  return { ...encoded, digits: encoded.digits.slice(1), upc: true };
}

/* -------------------------------------------------------------------------- *
 * Code 39
 * -------------------------------------------------------------------------- */

/** Code39 charset, index = mod-43 checksum value. */
const CODE39_CHARACTERS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*".split("");

/**
 * The Code 39 element table as packed integers (ISO/IEC 16388), decoded at
 * module load into 9-element width runs (bar first). Wide elements use 3
 * modules, narrow 1; the start/stop symbol carries a trailing separator.
 */
const CODE39_PACKED = [
  20957, 29783, 23639, 30485, 20951, 29813, 23669, 20855,
  29789, 23645, 29975, 23831, 30533, 22295, 30149, 24005,
  21623, 29981, 23837, 22301, 30023, 23879, 30545, 22343,
  30161, 24017, 21959, 30065, 23921, 22385, 29015, 18263,
  29141, 17879, 29045, 18293, 17783, 29021, 18269, 17477,
  17489, 17681, 20753, 35770,
];

function decodePacked39(packed, stripSeparator) {
  const body = packed.toString(2).slice(0, stripSeparator ? -1 : undefined);
  const widths = [];
  let run = 1;
  for (let i = 1; i < body.length; i += 1) {
    if (body[i] === body[i - 1]) run += 1;
    else {
      widths.push(run);
      run = 1;
    }
  }
  widths.push(run);
  return widths; // 9 element widths, bar first
}

const CODE39_WIDTHS = new Map(
  CODE39_CHARACTERS.map((char, index) => [
    char,
    decodePacked39(CODE39_PACKED[index], char === "*"),
  ])
);

/**
 * Pure: mod-43 checksum value of a Code39 payload.
 */
function code39Mod43(text) {
  let sum = 0;
  for (const ch of String(text ?? "").toUpperCase()) {
    const index = CODE39_CHARACTERS.indexOf(ch);
    if (index === -1 || index === 43) continue;
    sum += index;
  }
  return sum % 43;
}

/**
 * Code39 -> module string. Characters are separated by one narrow space.
 * @param {string} value
 * @param {object} [options]
 * @param {boolean} [options.mod43=false] append the mod-43 check character
 * @param {number} [options.wide=3] wide module width (2 or 3)
 */
function code39(value, options = {}) {
  const text = String(value ?? "").toUpperCase();
  if (!text.length) throw AppError.badRequest("BARCODE_EMPTY", "Barcode value is empty");
  const valid = /^[0-9A-Z\-. $/+%]+$/.test(text);
  if (!valid) {
    throw AppError.badRequest("BARCODE_INVALID_CHAR", `Character not encodable in Code 39: ${text}`);
  }
  const wide = Number(options.wide) === 2 ? 2 : 3;
  const payload = options.mod43 ? text + CODE39_CHARACTERS[code39Mod43(text)] : text;

  let modules = "";
  const append = (widths) => {
    widths.forEach((width, index) => {
      const size = width === 1 ? 1 : wide;
      modules += (index % 2 === 0 ? "1" : "0").repeat(size);
    });
  };

  append(CODE39_WIDTHS.get("*"));
  modules += "0";
  for (let i = 0; i < payload.length; i += 1) {
    append(CODE39_WIDTHS.get(payload[i]));
    if (i < payload.length - 1) modules += "0";
  }
  modules += "0";
  append(CODE39_WIDTHS.get("*"));

  return { modules, moduleCount: modules.length, text: payload, wide };
}

/* -------------------------------------------------------------------------- *
 * ITF-14 (Interleaved 2 of 5, GS1 check digit)
 * -------------------------------------------------------------------------- */

const ITF_PATTERNS = [
  "NNWWN", "WNNNW", "NWNNW", "WWNNN", "NNWNW",
  "WNWNN", "NWWNN", "NNNWW", "WNNWN", "NWNWN",
];
const ITF_START = "1010"; // narrow bar, narrow space, narrow bar, narrow space
const ITF_STOP = "11101"; // wide bar, narrow space, narrow bar

/**
 * ITF-14: 13 digits (check appended) or 14 digits (validated).
 * @param {string} value
 */
function itf14(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length !== 13 && digits.length !== 14) {
    throw AppError.badRequest("BARCODE_INVALID", `ITF-14 needs 13 or 14 digits, got ${digits.length}`);
  }
  const checkDigit = gs1CheckDigit(digits.slice(0, 13));
  const full = digits.length === 13 ? digits + String(checkDigit) : digits;
  if (Number(full[13]) !== checkDigit) {
    throw AppError.badRequest("BARCODE_CHECK_DIGIT", `ITF-14 check digit mismatch: expected ${checkDigit}`);
  }

  const expand = (pattern, isInk) =>
    pattern
      .split("")
      .map((el) => (el === "W" ? (isInk ? "11" : "00") : isInk ? "1" : "0"))
      .join("");

  let modules = ITF_START;
  for (let i = 0; i < full.length; i += 2) {
    const bars = ITF_PATTERNS[Number(full[i])];
    const spaces = ITF_PATTERNS[Number(full[i + 1])];
    for (let p = 0; p < 5; p += 1) {
      modules += bars[p] === "W" ? "11" : "1";
      modules += spaces[p] === "W" ? "00" : "0";
    }
  }
  modules += ITF_STOP;

  return { modules, digits: full, checkDigit };
}

/* -------------------------------------------------------------------------- *
 * QR (via the `qrcode` package, byte mode)
 * -------------------------------------------------------------------------- */

let _qr = null;
function qrLib() {
  if (!_qr) _qr = require("qrcode");
  return _qr;
}

/**
 * QR code -> module matrix ("1"/"0" per module, row-major).
 * @param {string} value
 * @param {object} [options] { errorCorrectionLevel: "L"|"M"|"Q"|"H" }
 */
function qr(value, options = {}) {
  const text = String(value ?? "");
  if (!text.length) throw AppError.badRequest("BARCODE_EMPTY", "QR value is empty");
  const qr = qrLib().create(text, { errorCorrectionLevel: options.errorCorrectionLevel || "M" });
  const size = qr.modules.size;
  const data = qr.modules.data;
  let modules = "";
  for (let i = 0; i < size * size; i += 1) modules += data[i] ? "1" : "0";
  return { modules, moduleCount: size, size, rows: size };
}

/* -------------------------------------------------------------------------- *
 * Facade
 * -------------------------------------------------------------------------- */

const SYMBOLOGIES = {
  CODE128: (value) => code128(value),
  EAN13: (value) => ean13(value),
  EAN8: (value) => ean8(value),
  UPCA: (value) => upca(value),
  CODE39: (value, options) => code39(value, options),
  ITF14: (value) => itf14(value),
  QR: (value, options) => qr(value, options),
};

const BARCODE_TYPES = Object.keys(SYMBOLOGIES);

/**
 * Encode any supported symbology.
 * @param {string} type see BARCODE_TYPES
 * @param {string} value
 * @param {object} [options]
 */
function encodeBarcode(type, value, options = {}) {
  const key = String(type || "CODE128").toUpperCase();
  const encoder = SYMBOLOGIES[key];
  if (!encoder) {
    throw AppError.badRequest("BARCODE_TYPE_UNSUPPORTED", `Unsupported barcode type: ${type}`);
  }
  const result = encoder(value, options);
  return { type: key, ...result };
}

module.exports = {
  BARCODE_TYPES,
  CODE128_PATTERNS,
  CODE39_CHARACTERS,
  EAN_L,
  EAN_G,
  EAN_R,
  EAN13_PARITY,
  ITF_PATTERNS,
  code128Checksum,
  code128Values,
  code128,
  code39,
  code39Mod43,
  gs1CheckDigit,
  ean13,
  ean8,
  upca,
  itf14,
  qr,
  encodeBarcode,
  widthsToModules,
};

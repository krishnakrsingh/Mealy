const test = require("node:test");
const assert = require("node:assert/strict");

const barcode = require("../../src/services/barcode.service");
const labelService = require("../../src/services/label.service");

const { code128, code128Checksum, code39, code39Mod43, gs1CheckDigit, ean13, ean8, upca, itf14, qr, encodeBarcode } = barcode;

/* -------------------------------------------------------------------------- *
 * Code 128
 * -------------------------------------------------------------------------- */

test("code128: checksum matches the published vector for HELLO (check value 40)", () => {
  // Start B + H(40) E(37) L(44) L(44) O(47)
  const values = [104, 40, 37, 44, 44, 47];
  assert.equal(code128Checksum(values), 40);
  const encoded = code128("HELLO");
  assert.equal(encoded.checkValue, 40);
  assert.equal(encoded.codesetStart, "B");
});

test("code128: ABC has check value 1 (104 + 33 + 2*34 + 3*35 mod 103)", () => {
  const encoded = code128("ABC");
  assert.deepEqual(encoded.values, [104, 33, 34, 35]);
  assert.equal(encoded.checkValue, 1);
});

test("code128: module string starts with the start-B pattern and ends with the stop pattern", () => {
  const encoded = code128("HELLO");
  assert.ok(encoded.modules.startsWith(barcode.widthsToModules("211214")), "starts with start-B 211214");
  assert.ok(encoded.modules.endsWith(barcode.widthsToModules("2331112")), "ends with stop 2331112");
  // 6 data symbols (start B + HELLO) + check symbol = 7 x 11 modules + 13 (stop)
  assert.equal(encoded.moduleCount, 7 * 11 + 13, "module count = (7 symbols x 11) + stop 13");
});

test("code128: pure digit strings of 4+ digits use code set C", () => {
  const encoded = code128("123456");
  assert.deepEqual(encoded.values, [105, 12, 34, 56]);
  assert.equal(encoded.codesetStart, "C");
  assert.equal(encoded.checkValue, code128Checksum([105, 12, 34, 56]));
});

/* -------------------------------------------------------------------------- *
 * EAN-13 / EAN-8 / UPC-A
 * -------------------------------------------------------------------------- */

test("ean13: GS1 check digit for 4006381333931 is 1 (published vector)", () => {
  assert.equal(gs1CheckDigit("400638133393"), 1);
  const encoded = ean13("4006381333931");
  assert.equal(encoded.checkDigit, 1);
  assert.equal(encoded.digits, "4006381333931");
});

test("ean13: encodes 95 modules with guards and centre pattern in the right places", () => {
  const { modules } = ean13("4006381333931");
  assert.equal(modules.length, 95);
  assert.ok(modules.startsWith("101"), "start guard");
  assert.ok(modules.endsWith("101"), "end guard");
  assert.equal(modules.slice(45, 50), "01010", "centre guard");
  // First left digit: 0 with parity L (first digit 4 -> LGLLGG)
  assert.equal(modules.slice(3, 10), barcode.EAN_L[0]);
});

test("ean13: standard L/G/R digit patterns match the specification", () => {
  assert.deepEqual(barcode.EAN_L.slice(0, 3), ["0001101", "0011001", "0010011"]);
  assert.deepEqual(barcode.EAN_G.slice(0, 3), ["0100111", "0110011", "0011011"]);
  assert.deepEqual(barcode.EAN_R.slice(0, 3), ["1110010", "1100110", "1101100"]);
  // G codes are the reverse-complement of the L codes.
  for (let d = 0; d < 10; d += 1) {
    const reversed = barcode.EAN_L[d].split("").reverse().join("");
    const complement = reversed
      .split("")
      .map((b) => (b === "1" ? "0" : "1"))
      .join("");
    assert.equal(barcode.EAN_G[d], complement, `G[${d}] = reverse-complement of L[${d}]`);
    // R codes are the complement of the L codes.
    assert.equal(barcode.EAN_R[d], barcode.EAN_L[d].split("").map((b) => (b === "1" ? "0" : "1")).join(""));
  }
});

test("ean13: check digit appended for 12-digit input (5901234123457 published vector)", () => {
  const encoded = ean13("590123412345");
  assert.equal(encoded.digits, "5901234123457");
  assert.equal(encoded.checkDigit, 7);
});

test("ean13: wrong check digit is rejected", () => {
  assert.throws(() => ean13("4006381333932"), /check digit/i);
});

test("ean8: 9638507 gets check digit 4", () => {
  assert.equal(gs1CheckDigit("9638507"), 4);
  const encoded = ean8("9638507");
  assert.equal(encoded.digits, "96385074");
  // EAN-8 = 67 modules: guard 3 + 4 digits x 7 + centre 5 + 4 digits x 7 + guard 3
  assert.equal(encoded.modules.length, 67);
});

test("upca: 036000291452 is the published vector with check digit 2", () => {
  const encoded = upca("036000291452");
  assert.equal(encoded.digits, "036000291452");
  assert.equal(encoded.checkDigit, 2);
  assert.equal(encoded.modules.length, 95);
});

/* -------------------------------------------------------------------------- *
 * Code 39 / ITF-14
 * -------------------------------------------------------------------------- */

test("code39: mod 43 checksum of HELLO is 11 (B)", () => {
  assert.equal(code39Mod43("HELLO"), 11);
  assert.equal(code39("HELLO", { mod43: true }).text, "HELLOB");
});

test("code39: encoding is delimited by * start/stop with inter-character narrow spaces", () => {
  const { modules } = code39("A");
  const starStart = "1".repeat(1) + "0".repeat(3) + "1" + "0" + "1".repeat(3) + "0" + "1".repeat(3) + "0" + "1";
  assert.ok(modules.startsWith(starStart), "starts with the * pattern");
  assert.ok(modules.endsWith(starStart), "ends with the * pattern");
  // exactly 3 wide elements per character -> wide modules come in runs of 3
  assert.ok(modules.includes("111"), "has wide bars");
});

test("itf14: 0001234567890 gets GS1 check digit 5", () => {
  assert.equal(gs1CheckDigit("0001234567890"), 5);
  const encoded = itf14("0001234567890");
  assert.equal(encoded.digits, "00012345678905");
  // start (nnnn) + 14 digits interleaved (5+5 modules per pair, 7 pairs) + stop
  assert.ok(encoded.modules.startsWith("1010"), "ITF start pattern");
  assert.ok(encoded.modules.endsWith("11101"), "ITF stop pattern");
});

/* -------------------------------------------------------------------------- *
 * QR + facade + label raster
 * -------------------------------------------------------------------------- */

test("qr: returns a square module matrix", () => {
  const encoded = qr("https://restropro.example/order/9");
  assert.equal(encoded.size * encoded.size, encoded.modules.length);
  assert.ok(encoded.modules.split("").every((bit) => bit === "0" || bit === "1"));
});

test("encodeBarcode: dispatches by type and rejects unknown types", () => {
  assert.equal(encodeBarcode("CODE128", "OK").type, "CODE128");
  assert.equal(encodeBarcode("ean13", "4006381333931").type, "EAN13");
  assert.throws(() => encodeBarcode("PDF417", "x"), /Unsupported barcode type/i);
});

test("label raster: 1-bit pattern packs into byte rows", () => {
  const raster = labelService.patternToRaster("101", { moduleDots: 2, heightDots: 4 });
  assert.equal(raster.widthDots, 6);
  assert.equal(raster.widthBytes, 1);
  assert.equal(raster.data.length, 4);
  // ink dots 0,1 and 4,5 (modules 0 and 2) -> 0b11001100, MSB-first ESC/POS packing
  assert.equal(raster.data[0], 0b11001100);
});

test("label rendering: ESC/POS output contains text, a GS v 0 raster barcode and the price", () => {
  const template = {
    paper_width_mm: 50,
    paper_height_mm: 30,
    dpi: 203,
    layout: [
      { type: "item_name", y: 1 },
      { type: "price", y: 8 },
      { type: "barcode", y: 15, h: 10, barcode_type: "EAN13" },
    ],
  };
  const buffer = labelService.renderLabelEscpos(template, {
    item_name: "Basmati Rice 5kg",
    price_minor: 49900,
    barcode_value: "4006381333931",
  });

  assert.ok(buffer.indexOf(Buffer.from("Basmati Rice 5kg", "ascii")) !== -1, "item name printed");
  assert.ok(buffer.indexOf(Buffer.from("499.00", "ascii")) !== -1, "price printed in major units");
  // GS v 0 raster command for the barcode
  assert.ok(
    buffer.indexOf(Buffer.from([0x1d, 0x76, 0x30])) !== -1,
    "barcode rendered as an ESC/POS raster image"
  );
});

test("label geometry: mm -> dots at 203 dpi", () => {
  assert.equal(labelService.mmToDots(25.4), 203);
  assert.equal(labelService.mmToDots(0), 1, "never zero");
});

const test = require("node:test");
const assert = require("node:assert/strict");

const escpos = require("../../src/services/escpos.service");

const { EscposBuilder, encodeText, renderDocument, resolveCharWidth } = escpos;

test("escpos: bold on/off uses ESC E n", () => {
  const builder = new EscposBuilder();
  builder.bold(true);
  assert.deepEqual([...builder.build()], [0x1b, 0x45, 0x01]);

  const off = new EscposBuilder();
  off.bold(false);
  assert.deepEqual([...off.build()], [0x1b, 0x45, 0x00]);
});

test("escpos: full cut uses GS V 0 and partial cut uses GS V 1", () => {
  const full = new EscposBuilder();
  full.cut("full");
  assert.deepEqual([...full.build()], [0x1d, 0x56, 0x00]);

  const partial = new EscposBuilder();
  partial.cut("partial");
  assert.deepEqual([...partial.build()], [0x1d, 0x56, 0x01]);

  const none = new EscposBuilder();
  none.cut("none");
  assert.deepEqual([...none.build()], []);
});

test("escpos: underline uses ESC - n", () => {
  const builder = new EscposBuilder();
  builder.underline(true);
  assert.deepEqual([...builder.build()], [0x1b, 0x2d, 0x01]);
});

test("escpos: double height uses GS ! 1 and double width GS ! 16", () => {
  const height = new EscposBuilder();
  height.doubleHeight(true);
  assert.deepEqual([...height.build()], [0x1d, 0x21, 0x01]);

  const width = new EscposBuilder();
  width.doubleWidth(true);
  assert.deepEqual([...width.build()], [0x1d, 0x21, 0x10]);
});

test("escpos: alignment uses ESC a n", () => {
  const left = new EscposBuilder();
  left.align("left");
  assert.deepEqual([...left.build()], [0x1b, 0x61, 0x00]);

  const center = new EscposBuilder();
  center.align("center");
  assert.deepEqual([...center.build()], [0x1b, 0x61, 0x01]);

  const right = new EscposBuilder();
  right.align("right");
  assert.deepEqual([...right.build()], [0x1b, 0x61, 0x02]);
});

test("escpos: initialise uses ESC @", () => {
  const builder = new EscposBuilder();
  builder.init();
  assert.deepEqual([...builder.build()], [0x1b, 0x40]);
});

test("escpos: code page selection uses ESC t n", () => {
  const cp437 = new EscposBuilder();
  cp437.codePage("cp437");
  assert.deepEqual([...cp437.build()], [0x1b, 0x74, 0x00]);

  const cp850 = new EscposBuilder();
  cp850.codePage("cp850");
  assert.deepEqual([...cp850.build()], [0x1b, 0x74, 0x02]);

  const utf8 = new EscposBuilder();
  utf8.codePage("utf8");
  assert.deepEqual([...utf8.build()], [0x1b, 0x74, 0xff]);
});

test("escpos: drawer pulse and feed", () => {
  const drawer = new EscposBuilder();
  drawer.drawerPulse();
  assert.deepEqual([...drawer.build()], [0x1b, 0x70, 0x00, 0x19, 0xfa]);

  const feed = new EscposBuilder();
  feed.feed(3);
  assert.deepEqual([...feed.build()], [0x1b, 0x64, 0x03]);
});

test("escpos: text is encoded and terminated with LF", () => {
  const builder = new EscposBuilder();
  builder.text("Hi");
  assert.deepEqual([...builder.build()], [0x48, 0x69, 0x0a]);
});

test("escpos: code page encoding maps CP437 / CP850 / UTF-8", () => {
  assert.deepEqual([...encodeText("é", "cp437")], [0x82]);
  assert.deepEqual([...encodeText("é", "cp850")], [0x82]);
  // CP437 0x9D is the yen sign, 0x9E the peseta sign.
  assert.deepEqual([...encodeText("¥", "cp437")], [0x9d]);
  assert.deepEqual([...encodeText("₧", "cp437")], [0x9e]);
  // CP850 0x9D is the O slash.
  assert.deepEqual([...encodeText("Ø", "cp850")], [0x9d]);
  assert.deepEqual([...encodeText("€", "utf8")], [0xe2, 0x82, 0xac]);
  // Characters that do not exist in the code page degrade to "?" instead of
  // silently printing a wrong glyph.
  assert.deepEqual([...encodeText("€", "cp437")], [0x3f]);
  assert.deepEqual([...encodeText("₧", "cp850")], [0x3f]);
});

test("escpos: STAR / TSP100 raster uses ESC * m and ESC/POS raster uses GS v 0", () => {
  const star = new EscposBuilder();
  star.rasterStar(Buffer.from([0x01, 0x02]), 2, 0);
  assert.deepEqual([...star.build()], [0x1b, 0x2a, 0x00, 0x02, 0x00, 0x01, 0x02]);

  const raster = new EscposBuilder();
  raster.raster(Buffer.from([0x01, 0x02]), 2, 1);
  assert.deepEqual([...raster.build()], [0x1d, 0x76, 0x30, 0x02, 0x00, 0x01, 0x00, 0x01, 0x02]);
});

test("escpos: char width follows the paper size", () => {
  assert.equal(resolveCharWidth(80), 42);
  assert.equal(resolveCharWidth(58), 32);
  assert.equal(resolveCharWidth(57), 32);
  assert.equal(resolveCharWidth(80, 48), 48);
});

test("escpos: renderDocument emits the command sequence of a document", () => {
  const document = {
    blocks: [
      { type: "text", text: "TOTAL", bold: true },
      { type: "row", left: "Subtotal", right: "700.00" },
      { type: "divider" },
    ],
  };

  const buffer = renderDocument(document, { paperSize: 80, encoding: "cp437", cut: "full" });
  const bytes = [...buffer];

  assert.deepEqual(bytes.slice(0, 3), [0x1b, 0x40, 0x1b]);
  assert.ok(bytes.includes(0x1b), "contains ESC");
  // bold on
  assert.ok(
    bytes.some((value, index) => value === 0x1b && bytes[index + 1] === 0x45 && bytes[index + 2] === 0x01),
    "contains bold on (ESC E 1)"
  );
  // cut at the end
  assert.deepEqual(bytes.slice(-3), [0x1d, 0x56, 0x00]);
});

test("escpos: renderDocument honours copies", () => {
  const document = { blocks: [{ type: "text", text: "X" }] };
  const one = renderDocument(document, { copies: 1 });
  const two = renderDocument(document, { copies: 2 });
  assert.equal(two.length, one.length * 2);
});

test("escpos: renderDocument can skip the cut", () => {
  const document = { blocks: [{ type: "text", text: "X" }] };
  const buffer = renderDocument(document, { cut: "none" });
  const bytes = [...buffer];
  assert.ok(!bytes.some((value, index) => value === 0x1d && bytes[index + 1] === 0x56));
});

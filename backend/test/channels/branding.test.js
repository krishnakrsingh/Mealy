/**
 * Brand colour packs and the derived palette.
 *
 * The palette must ALWAYS carry a text colour that reaches the WCAG AA
 * contrast ratio of 4.5:1 against the surface it is used on.
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const branding = require("../../src/services/branding.service");

/* -------------------------------------------------------------------------- */
/* The luminance maths                                                         */
/* -------------------------------------------------------------------------- */

test("the relative luminance follows the WCAG definition", () => {
  assert.equal(branding.relativeLuminance("#ffffff"), 1);
  assert.equal(branding.relativeLuminance("#000000"), 0);
  assert.ok(Math.abs(branding.relativeLuminance("#808080") - 0.2158) < 0.001);
});

test("the contrast ratio is 21 between black and white", () => {
  assert.equal(Math.round(branding.contrastRatio("#ffffff", "#000000")), 21);
  assert.equal(branding.contrastRatio("#123456", "#123456"), 1);
});

test("a colour can always be found that reaches 4.5:1", () => {
  // Even against a mid grey — the hardest surface — a readable colour exists.
  const result = branding.ensureContrast("#777777", ["#0f172a"]);
  assert.ok(result.ratio >= 4.5, `only ${result.ratio}`);
});

test("the hex helpers round trip", () => {
  assert.equal(branding.normalizeHex("#abc"), "#aabbcc");
  assert.equal(branding.normalizeHex("16a34a"), "#16a34a");
  assert.equal(branding.normalizeHex("nope"), null);
  assert.equal(branding.rgbToHex({ r: 22, g: 163, b: 74 }), "#16a34a");
});

/* -------------------------------------------------------------------------- */
/* The palette                                                                 */
/* -------------------------------------------------------------------------- */

test("every colour pack produces a readable palette", () => {
  const packs = branding.listPacks();
  assert.ok(packs.length >= 6, "at least six packs");

  for (const pack of packs) {
    const palette = pack.palette;

    const textRatio = branding.contrastRatio(palette.text, palette.surface);
    assert.ok(
      textRatio >= branding.MIN_TEXT_CONTRAST,
      `${pack.code}: the text only reaches ${textRatio.toFixed(2)}:1`
    );

    const mutedRatio = branding.contrastRatio(palette.text_muted, palette.surface);
    assert.ok(
      mutedRatio >= branding.MIN_TEXT_CONTRAST,
      `${pack.code}: the muted text only reaches ${mutedRatio.toFixed(2)}:1`
    );

    const buttonRatio = branding.contrastRatio(palette.on_primary, palette.primary_action);
    assert.ok(
      buttonRatio >= branding.MIN_TEXT_CONTRAST,
      `${pack.code}: the button label only reaches ${buttonRatio.toFixed(2)}:1`
    );

    const accentRatio = branding.contrastRatio(palette.on_accent, palette.accent);
    assert.ok(
      accentRatio >= branding.MIN_TEXT_CONTRAST,
      `${pack.code}: the accent label only reaches ${accentRatio.toFixed(2)}:1`
    );

    assert.equal(palette.primary, pack.primary);
  }
});

test("the six packs are available", () => {
  const codes = Object.keys(branding.COLOUR_PACKS);
  for (const code of ["classic", "ocean", "forest", "cream", "ruby", "sapphire"]) {
    assert.ok(codes.includes(code), `the ${code} pack is missing`);
  }
});

test("a custom primary colour is derived the same way", () => {
  const resolved = branding.resolvePalette({
    packCode: "ocean",
    customPrimary: "#7c3aed",
  });

  assert.equal(resolved.primary, "#7c3aed");
  assert.equal(resolved.is_custom, true);
  assert.ok(
    branding.contrastRatio(resolved.palette.text, resolved.palette.surface) >= 4.5
  );
});

test("an unknown pack falls back to the default one", () => {
  const resolved = branding.resolvePalette({ packCode: "neon" });
  assert.equal(resolved.pack_code, "classic");
});

test("the palette of a very light primary still has a readable text", () => {
  const palette = branding.derivePalette("#fafafa");
  assert.ok(branding.contrastRatio(palette.text, palette.surface) >= 4.5);
});

test("the palette of a very dark primary still has a readable button", () => {
  const palette = branding.derivePalette("#000000");
  assert.ok(
    branding.contrastRatio(palette.on_primary, palette.primary_action) >= 4.5
  );
  assert.ok(branding.contrastRatio(palette.text, palette.surface) >= 4.5);
});

test("the hue rotation keeps a valid colour", () => {
  const rotated = branding.rotateHue("#16a34a", 180);
  assert.match(rotated, /^#[0-9a-f]{6}$/);
});

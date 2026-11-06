/**
 * Receipt translation (18.9).
 *
 * The receipt labels (`print_receipt.*`) live in
 * `public/locales/<lng>/translation.json` and are rendered through i18next
 * (`src/i18n.js`), with `en` as the fallback language. A known label resolves
 * to the locale string; anything that is not a translation key â€” like the
 * name of a dish â€” falls back to the original text.
 *
 * The test builds the same i18next instance the app builds, from the same
 * catalogue files, so no browser is needed.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const FRONTEND_ROOT = path.resolve(__dirname, "..", "..", "..", "frontend");
const LOCALES = path.join(FRONTEND_ROOT, "public", "locales");
const i18next = require(path.join(FRONTEND_ROOT, "node_modules", "i18next"));

const LANGUAGES = fs.readdirSync(LOCALES).filter((name) =>
  fs.statSync(path.join(LOCALES, name)).isDirectory()
);

const catalogue = {};
for (const lng of LANGUAGES) {
  catalogue[lng] = JSON.parse(
    fs.readFileSync(path.join(LOCALES, lng, "translation.json"), "utf8")
  );
}

let t = null;

test.before(async () => {
  const resources = {};
  for (const [lng, bundle] of Object.entries(catalogue)) {
    resources[lng] = { translation: bundle };
  }
  await i18next.init({
    lng: "hi",
    fallbackLng: "en",
    resources,
    interpolation: { escapeValue: false },
  });
  t = i18next.t.bind(i18next);
});

/* -------------------------------------------------------------------------- */
/* Known labels                                                               */
/* -------------------------------------------------------------------------- */

test("a known receipt label resolves to the locale string", () => {
  assert.equal(t("print_receipt.total"), catalogue.hi.print_receipt.total);
  assert.equal(t("print_receipt.subtotal"), catalogue.hi.print_receipt.subtotal);
  assert.ok(String(t("print_receipt.total")).length > 0);
  assert.notEqual(t("print_receipt.total"), catalogue.en.print_receipt.total,
    "the Hindi label is not the English fallback");
});

test("the English labels are the base catalogue", () => {
  const en = i18next.getFixedT("en");
  assert.equal(en("print_receipt.receipt_no"), catalogue.en.print_receipt.receipt_no);
  assert.equal(en("print_receipt.token_no"), catalogue.en.print_receipt.token_no);
});

/* -------------------------------------------------------------------------- */
/* Fallback                                                                   */
/* -------------------------------------------------------------------------- */

test("a missing key falls back to the original text", () => {
  assert.equal(t("print_receipt.not_a_real_label"), "print_receipt.not_a_real_label");
});

test("an item name that is not a translation key passes through unchanged", () => {
  assert.equal(t("Paneer Tikka Masala"), "Paneer Tikka Masala");
  assert.equal(t("12"), "12");
});

/* -------------------------------------------------------------------------- */
/* Catalogue coverage                                                         */
/* -------------------------------------------------------------------------- */

test("every shipped locale carries the full receipt catalogue", () => {
  const expectedKeys = Object.keys(catalogue.en.print_receipt).sort();
  assert.ok(expectedKeys.length >= 10, "the English receipt catalogue is complete");

  for (const lng of LANGUAGES) {
    const receipt = catalogue[lng].print_receipt;
    assert.ok(receipt, `${lng} ships a print_receipt block`);
    assert.deepEqual(
      Object.keys(receipt).sort(),
      expectedKeys,
      `${lng} has exactly the receipt keys of the base catalogue`
    );
    for (const [key, value] of Object.entries(receipt)) {
      assert.equal(typeof value, "string", `${lng}.print_receipt.${key} is a string`);
      assert.ok(value.trim().length > 0, `${lng}.print_receipt.${key} is not empty`);
    }
  }
});

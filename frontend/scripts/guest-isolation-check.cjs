/**
 * Phase 1 client check: guest cart isolation.
 *
 * - the guest cart is scoped per QR code (no global RESTROPROSAAS__CART)
 *   in QRMenuPage, CartPage and GuestCheckoutPage;
 * - a start-fresh (end-session) action exists in QRMenuPage.
 *
 * Usage: node scripts/guest-isolation-check.cjs
 */

"use strict";

const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src", "views");

const files = [
  path.join(SRC, "QRMenuPage.jsx"),
  path.join(SRC, "CartPage.jsx"),
  path.join(SRC, "features", "guest", "GuestCheckoutPage.jsx"),
];

let failures = 0;
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  const rel = path.relative(path.join(__dirname, ".."), file);
  const scoped = src.includes("RESTROPROSAAS__CART__") && /cartKey\(/.test(src);
  if (!scoped) {
    console.error(`FAIL: ${rel} does not scope its cart key by QR code`);
    failures += 1;
  }
  if (/\bgetItem\(CART_KEY\)/.test(src) || /setItem\(CART_KEY,/.test(src)) {
    console.error(`FAIL: ${rel} still reads/writes the global CART_KEY`);
    failures += 1;
  }
}

const qrPage = fs.readFileSync(path.join(SRC, "QRMenuPage.jsx"), "utf8");
if (!/btnStartFresh/.test(qrPage) || !/clearStoredSessionToken/.test(qrPage)) {
  console.error("FAIL: QRMenuPage has no start-fresh (end-session) action");
  failures += 1;
}

if (failures) {
  console.error(`\nguest isolation check failed (${failures} problem(s))`);
  process.exit(1);
}
console.log("guest isolation check passed (scoped carts + start-fresh present).");

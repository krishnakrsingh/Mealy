/**
 * The keyboard contract of the components of the register.
 *
 * The virtual keypad and the virtualised grid must be usable WITHOUT a mouse
 * and without a touchscreen. These tests are static: they read the source of
 * the components and assert that the keyboard affordances are still there.
 *
 * They are cheap, and they fail loudly when somebody replaces a `<button>`
 * with a `<div onClick>` or drops the arrow key handling.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const FRONTEND_ROOT = path.join(BACKEND_ROOT, "..", "frontend");

/**
 * Read a component of the register.
 * @param {string} relative
 * @returns {string}
 */
function read(relative) {
  return fs.readFileSync(path.join(FRONTEND_ROOT, relative), "utf8");
}

test("the virtual keypad is operable with the keyboard alone", () => {
  const source = read("src/components/pos/VirtualKeypad.jsx");

  // The keys are real buttons: they are reachable with the tab key and they
  // are pressed with Enter / Space.
  assert.match(source, /<button/);
  assert.match(source, /type="button"/);

  // The display is a real input, so the digits can be typed.
  assert.match(source, /<input/);
  assert.match(source, /inputMode="decimal"/);

  // The keypad is a group with an accessible name.
  assert.match(source, /role="group"/);
  assert.match(source, /aria-label=\{label\}/);

  // The roving tabindex: only one key is in the tab order.
  assert.match(source, /tabIndex=\{index === focusIndex \? 0 : -1\}/);

  // The arrow keys move the focus from key to key.
  for (const key of ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"]) {
    assert.ok(source.includes(key), `the ${key} key is not handled`);
  }
  assert.match(source, /"Home"/);
  assert.match(source, /"End"/);

  // Every key has an accessible name (the symbols are not read out).
  assert.match(source, /aria-label=\{key\.ariaLabel \|\| key\.label\}/);
});

test("the virtualised grid is a grid that can be driven with the keyboard", () => {
  const source = read("src/components/ui/VirtualTable.jsx");

  // The ARIA grid roles.
  assert.match(source, /role="grid"/);
  assert.match(source, /role="row"/);
  assert.match(source, /role="gridcell"/);
  assert.match(source, /role="columnheader"/);
  assert.match(source, /aria-rowcount=\{total\}/);
  assert.match(source, /aria-rowindex=\{index \+ 1\}/);
  assert.match(source, /aria-colindex/);
  assert.match(source, /aria-label=\{ariaLabel\}/);

  // The roving tabindex: one tab stop for the whole grid.
  assert.match(source, /tabIndex=\{isActive \? 0 : -1\}/);

  // The navigation keys.
  for (const key of ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", "Enter"]) {
    assert.ok(source.includes(`"${key}"`), `the ${key} key is not handled`);
  }

  // Only the visible window is mounted.
  assert.match(source, /rows\.slice\(start, end\)/);
  assert.match(source, /height: `\$\{total \* rowHeight\}px`/);
});

test("the touch actions of a cart line are real buttons", () => {
  const source = read("src/components/pos/TouchCartActions.jsx");

  assert.match(source, /<button/);
  assert.match(source, /type="button"/);
  assert.match(source, /aria-label=\{increaseLabel\}/);
  assert.match(source, /aria-label=\{decreaseLabel\}/);
  assert.match(source, /aria-label=\{removeLabel\}/);
  // The hit targets are big enough for a finger.
  assert.match(source, /h-14 w-14|h-11 w-11/);
});

test("the components honour the reduced motion preference", () => {
  for (const file of [
    "src/components/pos/VirtualKeypad.jsx",
    "src/components/ui/VirtualTable.jsx",
    "src/components/pos/TouchCartActions.jsx",
    "src/components/pos/MenuPicker.jsx",
  ]) {
    const source = read(file);
    assert.match(source, /motion-reduce:transition-none/, `${file} ignores the motion preference`);
  }
});

test("the components show a visible focus ring", () => {
  for (const file of [
    "src/components/pos/VirtualKeypad.jsx",
    "src/components/ui/VirtualTable.jsx",
    "src/components/pos/TouchCartActions.jsx",
    "src/components/pos/MenuPicker.jsx",
  ]) {
    const source = read(file);
    assert.match(source, /focus-visible:ring-2/, `${file} has no visible focus ring`);
  }
});

test("the brand palette is derived by the server and checked in the test suite", () => {
  const service = fs.readFileSync(
    path.join(BACKEND_ROOT, "src", "services", "branding.service.js"),
    "utf8"
  );

  assert.match(service, /relativeLuminance/);
  assert.match(service, /contrastRatio/);
  assert.match(service, /MIN_TEXT_CONTRAST = 4\.5/);
});

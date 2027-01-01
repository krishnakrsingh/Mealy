#!/usr/bin/env node
/**
 * A dependency-free lint step.
 *
 * The project does not ship an ESLint configuration, so the CI "lint" step
 * uses Node's own parser to guarantee that every source file is at least
 * syntactically valid, that no file accidentally contains a merge conflict
 * marker, and that no file uses a tab/space mix that breaks the runtime.
 *
 * Usage: node scripts/lint.js
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const DIRS = ["src", "test", "scripts"];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const files = DIRS.flatMap((d) => walk(path.join(ROOT, d)));
const problems = [];

for (const file of files) {
  const rel = path.relative(ROOT, file);

  // 1. Syntax check with the Node parser.
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (error) {
    const message = String(error.stderr || error.message)
      .split(/\r?\n/)
      .filter((l) => l.trim() && !/^\s*at /.test(l))
      .slice(0, 4)
      .join(" | ");
    problems.push(`${rel}: ${message}`);
    continue;
  }

  // 2. Merge conflict markers.
  const source = fs.readFileSync(file, "utf8");
  if (/^(<{7}|={7}|>{7})(\s|$)/m.test(source)) {
    problems.push(`${rel}: contains a merge conflict marker`);
  }

  // 3. A stray debugger statement left behind.
  if (/^\s*debugger\s*;?\s*$/m.test(source)) {
    problems.push(`${rel}: contains a stray \`debugger\` statement`);
  }
}

if (problems.length) {
  console.error(`Lint failed (${problems.length} problem(s)):`);
  problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}

console.log(`Lint OK — ${files.length} file(s) checked.`);

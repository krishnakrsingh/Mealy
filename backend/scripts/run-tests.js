#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const stat = fs.statSync(dir);
  if (!stat.isDirectory()) {
    if (dir.endsWith(".test.js")) return [dir];
    return [];
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") out.push(...walk(full));
    } else if (entry.name.endsWith(".test.js")) {
      out.push(full);
    }
  }
  return out;
}

const args = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const flags = process.argv.slice(2).filter((a) => a.startsWith("-"));

const targets =
  args.length > 0
    ? args.map((a) => path.resolve(__dirname, "..", a))
    : [path.resolve(__dirname, "..", "test")];

const files = [];
for (const target of targets) {
  files.push(...walk(target));
}

if (files.length === 0) {
  console.error("No test files found in " + targets.join(", "));
  process.exit(1);
}

const res = spawnSync(process.execPath, ["--test", ...flags, ...files], {
  stdio: "inherit",
});

process.exit(res.status ?? 0);

/**
 * One-off codemod: make every controller preserve the HTTP status of an
 * AppError that was thrown by a service.
 *
 * Before: a service threw `AppError.badRequest(...)` (400), the controller
 * caught it and re-threw `AppError.internal(...)` (500), so the client saw
 * "Something went wrong" instead of the real reason.
 *
 * After: the catch block re-throws an error that already carries a status, and
 * only wraps genuinely unexpected failures.
 *
 * Usage:  node scripts/fix-error-status.js [--dry-run]
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "src", "controllers");
const dryRun = process.argv.includes("--dry-run");

const CATCH_RE = /^(\s*)(?:}\s*)?catch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*$/;
const GUARD_RE = /if\s*\(\s*\w+\s*&&\s*\w+\.status\s*\)/;

let filesChanged = 0;
let guardsAdded = 0;

for (const file of fs.readdirSync(ROOT)) {
  if (!file.endsWith(".js")) continue;
  const full = path.join(ROOT, file);
  const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    const match = CATCH_RE.exec(lines[i]);
    if (!match) continue;

    const indent = match[1];
    const varName = match[2];

    // Already guarded?
    const lookahead = lines.slice(i + 1, i + 4).join("\n");
    if (GUARD_RE.test(lookahead)) continue;

    const guard = `${indent}  if (${varName} && ${varName}.status) throw ${varName};`;
    lines.splice(i + 1, 0, guard);
    guardsAdded++;
    changed = true;
    i += 1; // skip the inserted line
  }

  if (changed) {
    filesChanged++;
    if (dryRun) {
      console.log(`would change: ${file}`);
    } else {
      fs.writeFileSync(full, lines.join("\n"), "utf8");
      console.log(`updated: ${file}`);
    }
  }
}

console.log(
  `${dryRun ? "[dry-run] " : ""}${guardsAdded} guards added across ${filesChanged} controller files.`
);

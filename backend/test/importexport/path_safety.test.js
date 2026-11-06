process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
/**
 * Path traversal.
 *
 * The file manager stores every file under a storage root. A tenant must never
 * be able to read or write outside of it, whatever it puts in a folder name, a
 * file name or a storage key.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const pathSafety = require("../../src/utils/pathSafety");
const files = require("../../src/services/file_manager.service");

const ROOT = path.resolve(path.join(__dirname, "..", "..", "storage"));

/** The escape attempts that must never resolve. */
const ESCAPES = [
  "../../etc/passwd",
  "..%2F..%2Fetc%2Fpasswd",
  "..%2f..%2fetc/passwd",
  "....//....//etc/passwd",
  "..\\..\\windows\\system32",
  "/etc/passwd",
  "C:\\Windows\\System32\\config",
  "\\\\server\\share\\file",
  "t/1/../../../etc/passwd",
  "t/1/..%2F..%2Fetc",
  "../",
  "..",
];

test("a path traversal is refused", () => {
  for (const attempt of ESCAPES) {
    assert.throws(
      () => pathSafety.resolveWithinRoot(ROOT, attempt),
      (error) => {
        assert.equal(error.name, "AppError", `${attempt} must raise an AppError`);
        assert.ok(
          ["PATH_TRAVERSAL", "INVALID_PATH"].includes(error.code),
          `${attempt} must be refused with a path error, got ${error.code}`
        );
        return true;
      },
      `${attempt} must not resolve`
    );
  }
});

test("a path traversal never produces a path outside the root", () => {
  for (const attempt of ESCAPES) {
    let resolved = null;
    try {
      resolved = pathSafety.resolveWithinRoot(ROOT, attempt);
    } catch (error) {
      continue;
    }
    assert.ok(
      pathSafety.isInsideRoot(ROOT, resolved),
      `${attempt} resolved outside the root: ${resolved}`
    );
  }
});

test("a legitimate path resolves inside the root", () => {
  const resolved = pathSafety.resolveWithinRoot(ROOT, "t/42/2026/10/file.pdf");
  assert.ok(pathSafety.isInsideRoot(ROOT, resolved));
  assert.equal(path.dirname(resolved), path.join(ROOT, "t", "42", "2026", "10"));
});

test("the root itself resolves to the root", () => {
  assert.equal(pathSafety.resolveWithinRoot(ROOT, "."), path.resolve(ROOT));
});

test("a name can never carry a directory", () => {
  const name = pathSafety.sanitizeSegment("../../etc/passwd");
  assert.ok(!name.includes("/"));
  assert.ok(!name.includes("\\"));
  assert.ok(!name.includes(".."));
});

test("a name can never carry a null byte", () => {
  const name = pathSafety.sanitizeSegment("invoice\u0000.pdf");
  assert.ok(!name.includes("\u0000"));
});

test("a folder is normalised to a safe relative path", () => {
  assert.equal(pathSafety.sanitizeFolder("staff-contracts"), "staff-contracts");
  assert.equal(pathSafety.sanitizeFolder("a/b"), "a/b");
  assert.equal(pathSafety.sanitizeFolder("../../etc"), "etc");
  assert.equal(pathSafety.sanitizeFolder("/absolute/"), "absolute");
  assert.equal(pathSafety.sanitizeFolder(""), "");
});

test("a folder that is nested too deeply is refused", () => {
  const deep = "a/b/c/d/e/f/g/h/i/j";
  assert.throws(() => pathSafety.sanitizeFolder(deep), /nested too deeply/);
});

test("the storage key of a file stays inside the root", () => {
  const key = files.buildStorageKey(42, "../../etc", "../../passwd");
  const resolved = pathSafety.resolveWithinRoot(files.storageRoot(), key);
  assert.ok(pathSafety.isInsideRoot(files.storageRoot(), resolved));
  assert.ok(key.startsWith("t/42/"));
});

test("the stored path of a hostile key is refused", () => {
  assert.throws(
    () => files.resolveStoredPath("../../etc/passwd"),
    (error) => ["PATH_TRAVERSAL", "INVALID_PATH"].includes(error.code)
  );
});

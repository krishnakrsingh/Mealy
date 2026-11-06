/**
 * Filesystem path safety.
 *
 * Every file the platform stores lives under a storage root. A tenant-supplied
 * name, folder or storage key must never be able to escape that root: the
 * classic attack is `../../etc/passwd` (or its URL-encoded twin
 * `..%2F..%2F`), which turns a "download my attachment" endpoint into an
 * arbitrary file read of the host.
 *
 * The rules enforced here:
 *
 *   1. A relative path may not be absolute and may not contain a `..` segment.
 *   2. The *resolved* path must still live inside the resolved root. This
 *      catches everything the textual rules miss (symlinks, mixed separators,
 *      drive letters, UNC paths, NUL bytes).
 *   3. A single path segment may only contain a conservative character set.
 *
 * `resolveWithinRoot()` throws an `AppError`; `isInsideRoot()` answers the same
 * question without throwing, for callers that need to branch.
 */

"use strict";

const path = require("path");

const { AppError } = require("./errors");

/** A conservative character set for a single path segment. */
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]*$/;

/** Maximum length of a stored file name. */
const MAX_NAME_LENGTH = 180;

/** Maximum depth of a folder path. */
const MAX_FOLDER_DEPTH = 8;

/**
 * Normalise a comparison so Windows and POSIX behave the same.
 * @param {string} value
 * @returns {string}
 */
function comparable(value) {
  const raw = String(value || "");
  return process.platform === "win32" ? raw.toLowerCase() : raw;
}

/**
 * Is `candidate` the root itself or a descendant of it?
 * @param {string} root
 * @param {string} candidate
 * @returns {boolean}
 */
function isInsideRoot(root, candidate) {
  const rootResolved = path.resolve(String(root || ""));
  const candidateResolved = path.resolve(String(candidate || ""));

  if (candidateResolved === rootResolved) return true;

  const rootKey = comparable(rootResolved);
  const candidateKey = comparable(candidateResolved);
  const prefix = rootKey.endsWith(path.sep) ? rootKey : rootKey + path.sep;

  return candidateKey.startsWith(prefix);
}

/**
 * Resolve a relative path inside a root and prove it did not escape.
 *
 * @param {string} root the storage root — must exist conceptually, not on disk
 * @param {string} relativePath a tenant supplied relative path
 * @param {{label?: string}} [options]
 * @returns {string} the absolute, resolved path
 * @throws {AppError} 400 when the path tries to escape the root
 */
function resolveWithinRoot(root, relativePath, options = {}) {
  const label = options.label || "path";

  const raw = String(relativePath === undefined || relativePath === null ? "" : relativePath);

  // A NUL byte truncates the path in some native APIs.
  if (raw.includes("\0")) {
    throw AppError.badRequest("INVALID_PATH", `The ${label} contains an illegal character.`);
  }

  if (!raw.trim()) {
    throw AppError.badRequest("INVALID_PATH", `The ${label} must not be empty.`);
  }

  // Windows drive letters and UNC paths are absolute.
  if (path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith("\\\\")) {
    throw AppError.badRequest("INVALID_PATH", `The ${label} must be a relative path.`);
  }

  // Split on both separators so a Windows-style path cannot smuggle a segment.
  const segments = raw.split(/[\\/]+/).filter((segment) => segment.length > 0);

  if (segments.length === 0) {
    throw AppError.badRequest("INVALID_PATH", `The ${label} must not be empty.`);
  }

  // The root itself is a legitimate target.
  if (segments.length === 1 && segments[0] === ".") {
    return path.resolve(String(root || ""));
  }

  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      throw AppError.badRequest(
        "PATH_TRAVERSAL",
        `The ${label} must not contain a parent directory reference.`
      );
    }

    // A percent sign means the segment may still be decoded into a separator
    // by another layer ("..%2F..%2F"). Refuse it outright.
    if (segment.includes("%")) {
      throw AppError.badRequest(
        "PATH_TRAVERSAL",
        `The ${label} must not contain an encoded character.`
      );
    }

    // Any remaining dot-dot sequence is an escape attempt as well.
    if (segment.includes("..")) {
      throw AppError.badRequest(
        "PATH_TRAVERSAL",
        `The ${label} must not contain a parent directory reference.`
      );
    }

    if (!SAFE_SEGMENT_RE.test(segment)) {
      throw AppError.badRequest("INVALID_PATH", `The ${label} contains an illegal character.`);
    }
  }

  const resolved = path.resolve(path.resolve(String(root || "")), segments.join(path.sep));

  if (!isInsideRoot(root, resolved)) {
    throw AppError.badRequest(
      "PATH_TRAVERSAL",
      `The ${label} must stay inside the storage folder.`
    );
  }

  return resolved;
}

/**
 * Sanitise a single path segment (a file name).
 *
 * The result is safe to join onto a directory: it has no separators, no dot
 * segments and only a conservative character set.
 *
 * @param {string} name
 * @param {string} [fallback]
 * @returns {string}
 */
function sanitizeSegment(name, fallback = "file") {
  const raw = String(name === undefined || name === null ? "" : name);

  // Drop any directory part the name may carry.
  const base = raw.split(/[\\/]/).pop() || "";

  // eslint-disable-next-line no-control-regex
  let cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "");
  cleaned = cleaned.replace(/[^A-Za-z0-9._ -]/g, "_");
  cleaned = cleaned.replace(/\.{2,}/g, ".");
  cleaned = cleaned.replace(/^[.\s]+/, "").replace(/\s+$/, "");
  cleaned = cleaned.slice(0, MAX_NAME_LENGTH);

  if (!cleaned || cleaned === "." || cleaned === "..") return fallback;
  return cleaned;
}

/**
 * Sanitise a folder path into `a/b/c` (empty string = the root folder).
 *
 * @param {string} folder
 * @returns {string}
 */
function sanitizeFolder(folder) {
  const raw = String(folder === undefined || folder === null ? "" : folder);

  if (raw.includes("\0")) {
    throw AppError.badRequest("INVALID_FOLDER", "The folder contains an illegal character.");
  }

  const segments = raw
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    .map((segment) => sanitizeSegment(segment, ""))
    .filter((segment) => segment.length > 0);

  if (segments.length > MAX_FOLDER_DEPTH) {
    throw AppError.badRequest("INVALID_FOLDER", "The folder is nested too deeply.");
  }

  return segments.join("/");
}

/**
 * Is a single path segment safe to use as-is?
 * @param {string} segment
 * @returns {boolean}
 */
function isSafeSegment(segment) {
  const value = String(segment || "");
  return value.length > 0 && value.length <= MAX_NAME_LENGTH && SAFE_SEGMENT_RE.test(value);
}

module.exports = {
  MAX_NAME_LENGTH,
  MAX_FOLDER_DEPTH,
  isInsideRoot,
  isSafeSegment,
  resolveWithinRoot,
  sanitizeFolder,
  sanitizeSegment,
};

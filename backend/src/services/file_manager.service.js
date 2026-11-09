/**
 * Tenant scoped file manager.
 *
 * A store of attachments: staff contracts, purchase invoices, receipt photos,
 * licence scans and anything else a tenant wants to keep next to its data.
 *
 * The files themselves live on disk under a storage root; the database holds
 * the metadata. Every path that comes from a request is resolved against the
 * storage root and proven to stay inside it (see `src/utils/pathSafety.js`),
 * so `../../etc/passwd` cannot escape.
 *
 * A logical file is identified by (tenant, folder, name). Uploading the same
 * name again creates a new *version* of that file rather than a new file.
 */

"use strict";

const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");

const { AppError } = require("../utils/errors");
const { query } = require("../db/pool");
const pathSafety = require("../utils/pathSafety");

/** The root of the file storage. */
const STORAGE_ROOT = path.resolve(
  process.env.RESTROPRO_STORAGE_ROOT || path.join(__dirname, "..", "..", "storage")
);

/** The maximum size of a single upload (25 MB). */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** The folders every tenant gets for free. */
const DEFAULT_FOLDERS = ["", "staff-contracts", "purchase-invoices", "receipts", "licences"];

/* -------------------------------------------------------------------------- */
/* Storage                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The storage root in use.
 * @returns {string}
 */
function storageRoot() {
  return path.resolve(process.env.RESTROPRO_STORAGE_ROOT || STORAGE_ROOT);
}

/**
 * Build the storage key of a new file.
 *
 * The key is relative to the storage root and never contains a user supplied
 * path: the tenant id and a UUID do the work.
 *
 * @param {number} tenantId
 * @param {string} folder
 * @param {string} name
 * @returns {string}
 */
function buildStorageKey(tenantId, folder, name) {
  const safeName = pathSafety.sanitizeSegment(name, "file");
  const safeFolder = pathSafety.sanitizeFolder(folder);
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const unique = crypto.randomUUID();

  const segments = ["t", String(tenantId), String(year), month];
  if (safeFolder) segments.push(safeFolder);

  return segments.concat([`${unique}-${safeName}`]).join("/");
}

/**
 * The absolute path of a storage key — proven to stay inside the root.
 *
 * @param {string} storageKey
 * @returns {string}
 */
function resolveStoredPath(storageKey) {
  return pathSafety.resolveWithinRoot(storageRoot(), storageKey, { label: "file" });
}

/**
 * The checksum of a buffer.
 * @param {Buffer} buffer
 * @returns {string}
 */
function checksum(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Write a buffer into the storage.
 *
 * @param {string} storageKey
 * @param {Buffer} buffer
 * @returns {Promise<string>} the absolute path
 */
async function writeStoredFile(storageKey, buffer) {
  const target = resolveStoredPath(storageKey);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, buffer);
  return target;
}

/**
 * Read a stored file.
 * @param {string} storageKey
 * @returns {Promise<Buffer>}
 */
async function readStoredFile(storageKey) {
  const target = resolveStoredPath(storageKey);
  try {
    return await fsp.readFile(target);
  } catch (error) {
    throw AppError.notFound("FILE_CONTENT_NOT_FOUND", "The content of the file is missing.");
  }
}

/**
 * Remove a stored file (missing files are not an error).
 * @param {string} storageKey
 * @returns {Promise<boolean>}
 */
async function removeStoredFile(storageKey) {
  const target = resolveStoredPath(storageKey);
  try {
    await fsp.unlink(target);
    return true;
  } catch (error) {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Metadata                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The columns of the file list.
 * @returns {string}
 */
const FILE_COLUMNS =
  "id, folder, name, mime, size, storage_key, checksum, tags, starred, version, uploaded_by, created_at, updated_at, deleted_at";

/**
 * Read a file row of the tenant.
 * @param {number} tenantId
 * @param {number} fileId
 * @returns {Promise<object|null>}
 */
async function getFileRow(tenantId, fileId) {
  const rows = await query(
    "SELECT " + FILE_COLUMNS + " FROM files WHERE id = ? AND tenant_id = ? LIMIT 1",
    [fileId, tenantId]
  );
  return rows && rows.length ? rows[0] : null;
}

/**
 * The public descriptor of a file (safe to embed in another module).
 *
 * @param {number} tenantId
 * @param {number} fileId
 * @returns {Promise<object|null>}
 */
async function describeFile(tenantId, fileId) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    folder: row.folder,
    mime: row.mime,
    size: row.size,
    version: row.version,
    starred: Boolean(row.starred),
    tags: splitTags(row.tags),
    url: `/api/v1/files/${row.id}/download`,
    created_at: row.created_at,
    uploaded_by: row.uploaded_by,
  };
}

/**
 * Split the comma separated tag list.
 * @param {string|null} tags
 * @returns {string[]}
 */
function splitTags(tags) {
  if (!tags) return [];
  return String(tags)
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

/**
 * Join a tag list.
 * @param {string[]} tags
 * @returns {string|null}
 */
function joinTags(tags) {
  const list = (tags || []).map((tag) => String(tag).trim()).filter(Boolean);
  return list.length ? list.join(",") : null;
}

/**
 * The next version number of a logical file.
 * @param {number} tenantId
 * @param {string} folder
 * @param {string} name
 * @returns {Promise<number>}
 */
async function nextVersion(tenantId, folder, name) {
  const rows = await query(
    `SELECT MAX(version) AS version FROM files WHERE tenant_id = ? AND folder = ? AND name = ?`,
    [tenantId, folder, name]
  );
  const current = rows && rows.length ? Number(rows[0].version) : 0;
  return (Number.isFinite(current) ? current : 0) + 1;
}

/* -------------------------------------------------------------------------- */
/* Upload                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Magic-byte signatures for the types the platform renders or executes.
 * The declared (client supplied) MIME is never trusted on its own: an
 * attacker can label HTML/JS as `image/png` and get it served inline
 * (XSS) or stored as a "PDF" that is really HTML. Sniffing the leading
 * bytes lets the service reject a mismatch before it is stored.
 *
 * @param {Buffer} buffer
 * @returns {string|null} the MIME matching the signature, or null
 */
function sniffMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  /* PNG: 89 50 4E 47 0D 0A 1A 0A */
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  /* JPEG: FF D8 FF */
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  /* GIF: GIF87a / GIF89a */
  if (
    buffer[0] === 0x47 && // G
    buffer[1] === 0x49 && // I
    buffer[2] === 0x46 && // F
    buffer[3] === 0x38 && // 8
    (buffer[4] === 0x37 || buffer[4] === 0x39) && // 7|9
    buffer[5] === 0x61 // a
  ) {
    return "image/gif";
  }
  /* WebP: RIFF....WEBP */
  if (
    buffer[0] === 0x52 && // R
    buffer[1] === 0x49 && // I
    buffer[2] === 0x46 && // F
    buffer[3] === 0x46 && // F
    buffer[8] === 0x57 && // W
    buffer[9] === 0x45 && // E
    buffer[10] === 0x42 && // B
    buffer[11] === 0x50 // P
  ) {
    return "image/webp";
  }
  /* PDF: %PDF- */
  if (
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d // -
  ) {
    return "application/pdf";
  }
  return null;
}

/**
 * Normalise a declared MIME for comparison (strip params, lowercase).
 * @param {string} mime
 * @returns {string}
 */
function normalizeMime(mime) {
  return String(mime || "").split(";")[0].trim().toLowerCase();
}

/**
 * MIME aliases that are equivalent for the sniff check (`image/jpg` is
 * not a registered type but clients send it for JPEG bytes).
 */
const MIME_ALIASES = {
  "image/jpg": "image/jpeg",
};

function canonicalMime(mime) {
  const normalized = normalizeMime(mime);
  return MIME_ALIASES[normalized] || normalized;
}

/**
 * Throw when the declared MIME disagrees with the magic bytes. Unknown
 * signatures are allowed through (plain text and other document types
 * have no stable magic), but a KNOWN signature that contradicts the
 * declaration is rejected — that mismatch is the spoofing vector.
 *
 * @param {Buffer} buffer
 * @param {string} declaredMime
 */
function assertMimeMatchesSniff(buffer, declaredMime) {
  const sniffed = sniffMime(buffer);
  if (!sniffed) return;
  const declared = canonicalMime(declaredMime);
  if (!declared || declared === "application/octet-stream") return;
  if (declared !== sniffed) {
    throw AppError.badRequest(
      "MIME_MISMATCH",
      `The file content is ${sniffed} but was declared as ${declared}.`
    );
  }
}

/**
 * Store an uploaded file.
 *
 * @param {{tenantId: number, folder?: string, name: string, mime?: string, buffer: Buffer, uploadedBy?: string, tags?: string[]}} input
 * @returns {Promise<object>} the file row
 */
async function uploadFile(input) {
  const folder = pathSafety.sanitizeFolder(input.folder || "");
  const name = pathSafety.sanitizeSegment(input.name, "file");
  const buffer = Buffer.isBuffer(input.buffer) ? input.buffer : Buffer.from(input.buffer || "");

  if (!buffer.length) {
    throw AppError.badRequest("EMPTY_FILE", "The uploaded file is empty.");
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw AppError.badRequest("FILE_TOO_LARGE", "The file is larger than the 25 MB limit.");
  }
  assertMimeMatchesSniff(buffer, input.mime || "application/octet-stream");

  const storageKey = buildStorageKey(input.tenantId, folder, name);
  await writeStoredFile(storageKey, buffer);

  const version = await nextVersion(input.tenantId, folder, name);
  const tags = joinTags(input.tags);

  try {
    const result = await query(
      `INSERT INTO files
         (tenant_id, folder, name, mime, size, storage_key, checksum, tags, starred, version, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        input.tenantId,
        folder,
        name,
        input.mime || "application/octet-stream",
        buffer.length,
        storageKey,
        checksum(buffer),
        tags,
        version,
        input.uploadedBy || null,
      ]
    );

    const row = await getFileRow(input.tenantId, result.insertId);
    return row;
  } catch (error) {
    // Never leave an orphan file behind when the metadata cannot be written.
    await removeStoredFile(storageKey);
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Listing and search                                                           */
/* -------------------------------------------------------------------------- */

/**
 * List the files of a tenant.
 *
 * @param {number} tenantId
 * @param {{folder?: string, search?: string, tag?: string, starred?: boolean, includeDeleted?: boolean, page?: number, perPage?: number}} [filters]
 * @returns {Promise<{files: object[], total: number, page: number, perPage: number}>}
 */
async function listFiles(tenantId, filters = {}) {
  const page = Math.max(Number(filters.page) || 1, 1);
  const perPage = Math.min(Math.max(Number(filters.perPage) || 50, 1), 200);

  const where = ["f.tenant_id = ?"];
  const params = [tenantId];

  if (!filters.includeDeleted) {
    where.push("f.deleted_at IS NULL");
  }

  if (filters.folder !== undefined && filters.folder !== null && filters.folder !== "") {
    where.push("f.folder = ?");
    params.push(pathSafety.sanitizeFolder(filters.folder));
  }

  if (filters.starred) {
    where.push("f.starred = 1");
  }

  if (filters.search) {
    where.push("(f.name LIKE ? OR f.tags LIKE ?)");
    const needle = `%${String(filters.search).trim()}%`;
    params.push(needle, needle);
  }

  if (filters.tag) {
    where.push("f.tags LIKE ?");
    params.push(`%${String(filters.tag).trim()}%`);
  }

  const latest = filters.includeDeleted
    ? ""
    : "INNER JOIN (SELECT name, folder, MAX(version) AS version FROM files WHERE tenant_id = ? AND deleted_at IS NULL GROUP BY name, folder) latest" +
      " ON latest.name = f.name AND latest.folder = f.folder AND latest.version = f.version";

  const joinParams = filters.includeDeleted ? [] : [tenantId];

  const selected = FILE_COLUMNS.split(", ")
    .map((column) => "f." + column)
    .join(", ");

  const sql =
    "SELECT " +
    selected +
    " FROM files f " +
    latest +
    " WHERE " +
    where.join(" AND ") +
    " ORDER BY f.starred DESC, f.name ASC";

  const rows = await query(sql, [...joinParams, ...params]);

  const start = (page - 1) * perPage;
  const files = rows.slice(start, start + perPage);

  return { files, total: rows.length, page, perPage };
}

/**
 * Search the files of a tenant by name or tag.
 * @param {number} tenantId
 * @param {string} search
 * @param {object} [filters]
 * @returns {Promise<object[]>}
 */
async function searchFiles(tenantId, search, filters = {}) {
  const result = await listFiles(tenantId, { ...filters, search });
  return result.files;
}

/**
 * The folders of a tenant with their file counts.
 * @param {number} tenantId
 * @returns {Promise<Array<{folder: string, count: number, size: number}>>}
 */
async function listFolders(tenantId) {
  const rows = await query(
    `SELECT folder, COUNT(*) AS count, COALESCE(SUM(size), 0) AS size
       FROM files
      WHERE tenant_id = ? AND deleted_at IS NULL
      GROUP BY folder
      ORDER BY folder ASC`,
    [tenantId]
  );
  return rows.map((row) => ({
    folder: row.folder,
    count: Number(row.count),
    size: Number(row.size),
  }));
}

/**
 * The versions of a logical file.
 * @param {number} tenantId
 * @param {string} name
 * @param {string} [folder]
 * @returns {Promise<object[]>}
 */
async function listVersions(tenantId, name, folder = "") {
  const safeFolder = pathSafety.sanitizeFolder(folder);
  const safeName = pathSafety.sanitizeSegment(name, "file");
  return query(
    "SELECT " +
      FILE_COLUMNS +
      " FROM files WHERE tenant_id = ? AND folder = ? AND name = ? ORDER BY version DESC",
    [tenantId, safeFolder, safeName]
  );
}

/* -------------------------------------------------------------------------- */
/* Mutating a file                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Soft delete a file.
 * @param {number} tenantId
 * @param {number} fileId
 * @returns {Promise<object>}
 */
async function deleteFile(tenantId, fileId) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

  await query(
    "UPDATE files SET deleted_at = NOW() WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL",
    [fileId, tenantId]
  );
  return row;
}

/**
 * Restore a soft deleted file.
 * @param {number} tenantId
 * @param {number} fileId
 * @returns {Promise<object>}
 */
async function restoreFile(tenantId, fileId) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

  await query(
    "UPDATE files SET deleted_at = NULL WHERE id = ? AND tenant_id = ?",
    [fileId, tenantId]
  );
  return row;
}

/**
 * Delete a file for good (the metadata and the content).
 * @param {number} tenantId
 * @param {number} fileId
 * @returns {Promise<{id: number, removed: boolean}>}
 */
async function purgeFile(tenantId, fileId) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

  await query("DELETE FROM files WHERE id = ? AND tenant_id = ?", [fileId, tenantId]);
  const removed = await removeStoredFile(row.storage_key);
  return { id: fileId, removed };
}

/**
 * Star or unstar a file.
 * @param {number} tenantId
 * @param {number} fileId
 * @param {boolean} starred
 * @returns {Promise<object>}
 */
async function setStarred(tenantId, fileId, starred) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

  await query("UPDATE files SET starred = ? WHERE id = ? AND tenant_id = ?", [
    starred ? 1 : 0,
    fileId,
    tenantId,
  ]);
  return { ...row, starred: starred ? 1 : 0 };
}

/**
 * Replace the tags of a file.
 * @param {number} tenantId
 * @param {number} fileId
 * @param {string[]} tags
 * @returns {Promise<object>}
 */
async function setTags(tenantId, fileId, tags) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

  await query("UPDATE files SET tags = ? WHERE id = ? AND tenant_id = ?", [
    joinTags(tags),
    fileId,
    tenantId,
  ]);
  return { ...row, tags: joinTags(tags) };
}

/**
 * Move a file to another folder.
 * @param {number} tenantId
 * @param {number} fileId
 * @param {string} folder
 * @returns {Promise<object>}
 */
async function moveFile(tenantId, fileId, folder) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

  const target = pathSafety.sanitizeFolder(folder);
  await query("UPDATE files SET folder = ? WHERE id = ? AND tenant_id = ?", [
    target,
    fileId,
    tenantId,
  ]);
  return { ...row, folder: target };
}

/**
 * Rename a file (a rename keeps the versions of the old name).
 * @param {number} tenantId
 * @param {number} fileId
 * @param {string} name
 * @returns {Promise<object>}
 */
async function renameFile(tenantId, fileId, name) {
  const row = await getFileRow(tenantId, fileId);
  if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

  const target = pathSafety.sanitizeSegment(name, "file");
  await query("UPDATE files SET name = ? WHERE id = ? AND tenant_id = ?", [
    target,
    fileId,
    tenantId,
  ]);
  return { ...row, name: target };
}

/**
 * Apply an action to many files at once.
 *
 * @param {number} tenantId
 * @param {number[]} fileIds
 * @param {"star"|"unstar"|"delete"|"restore"|"purge"|"move"|"tag"|"untag"} action
 * @param {{folder?: string, tag?: string}} [payload]
 * @returns {Promise<{affected: number, action: string}>}
 */
async function bulkAction(tenantId, fileIds, action, payload = {}) {
  const ids = (fileIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) {
    throw AppError.badRequest("NO_FILES", "No file was selected.");
  }

  const placeholders = ids.map(() => "?").join(", ");
  const params = [tenantId, ...ids];

  switch (action) {
    case "star":
      await query(
        "UPDATE files SET starred = 1 WHERE tenant_id = ? AND id IN (" + placeholders + ")",
        params
      );
      break;
    case "unstar":
      await query(
        "UPDATE files SET starred = 0 WHERE tenant_id = ? AND id IN (" + placeholders + ")",
        params
      );
      break;
    case "delete":
      await query(
        "UPDATE files SET deleted_at = NOW() WHERE tenant_id = ? AND id IN (" + placeholders + ") AND deleted_at IS NULL",
        params
      );
      break;
    case "restore":
      await query(
        "UPDATE files SET deleted_at = NULL WHERE tenant_id = ? AND id IN (" + placeholders + ")",
        params
      );
      break;
    case "move":
      await query(
        "UPDATE files SET folder = ? WHERE tenant_id = ? AND id IN (" + placeholders + ")",
        [pathSafety.sanitizeFolder(payload.folder || ""), tenantId, ...ids]
      );
      break;
    case "tag": {
      const tag = String(payload.tag || "").trim();
      if (!tag) throw AppError.badRequest("INVALID_TAG", "A tag is required.");
      const rows = await query(
        "SELECT id, tags FROM files WHERE tenant_id = ? AND id IN (" + placeholders + ")",
        params
      );
      for (const row of rows) {
        const tags = splitTags(row.tags);
        if (!tags.includes(tag)) tags.push(tag);
        await query("UPDATE files SET tags = ? WHERE id = ? AND tenant_id = ?", [
          joinTags(tags),
          row.id,
          tenantId,
        ]);
      }
      break;
    }
    case "untag": {
      const tag = String(payload.tag || "").trim();
      if (!tag) throw AppError.badRequest("INVALID_TAG", "A tag is required.");
      const rows = await query(
        "SELECT id, tags FROM files WHERE tenant_id = ? AND id IN (" + placeholders + ")",
        params
      );
      for (const row of rows) {
        const tags = splitTags(row.tags).filter((item) => item !== tag);
        await query("UPDATE files SET tags = ? WHERE id = ? AND tenant_id = ?", [
          joinTags(tags),
          row.id,
          tenantId,
        ]);
      }
      break;
    }
    case "purge": {
      const rows = await query(
        "SELECT id, storage_key FROM files WHERE tenant_id = ? AND id IN (" + placeholders + ")",
        params
      );
      await query("DELETE FROM files WHERE tenant_id = ? AND id IN (" + placeholders + ")", params);
      for (const row of rows) {
        await removeStoredFile(row.storage_key);
      }
      break;
    }
    default:
      throw AppError.badRequest("INVALID_BULK_ACTION", `Unknown bulk action "${action}".`);
  }

  return { affected: ids.length, action };
}

/* -------------------------------------------------------------------------- */
/* Usage                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The storage usage of a tenant.
 *
 * The quota *enforcement* lives in the platform workstream; this service only
 * reports what a tenant uses so both can use the same numbers.
 *
 * @param {number} tenantId
 * @returns {Promise<{files: number, bytes: number, versions: number, byFolder: Array<{folder: string, files: number, bytes: number}>}>}
 */
async function getStorageUsage(tenantId) {
  const rows = await query(
    `SELECT COUNT(*) AS versions, COALESCE(SUM(size), 0) AS bytes
       FROM files
      WHERE tenant_id = ? AND deleted_at IS NULL`,
    [tenantId]
  );

  const folderRows = await query(
    `SELECT folder, COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes
       FROM files
      WHERE tenant_id = ? AND deleted_at IS NULL
      GROUP BY folder
      ORDER BY folder ASC`,
    [tenantId]
  );

  const totals = rows && rows.length ? rows[0] : { versions: 0, bytes: 0 };

  return {
    files: folderRows.reduce((sum, row) => sum + Number(row.files || 0), 0),
    versions: Number(totals.versions || 0),
    bytes: Number(totals.bytes || 0),
    byFolder: folderRows.map((row) => ({
      folder: row.folder,
      files: Number(row.files || 0),
      bytes: Number(row.bytes || 0),
    })),
  };
}

/**
 * Delete every file of a tenant (used by the tenant purge).
 *
 * @param {number} tenantId
 * @returns {Promise<{files: number, bytes: number}>}
 */
async function purgeTenantFiles(tenantId) {
  const rows = await query(
    "SELECT id, storage_key, size FROM files WHERE tenant_id = ?",
    [tenantId]
  );

  let bytes = 0;
  for (const row of rows) {
    bytes += Number(row.size || 0);
    await removeStoredFile(row.storage_key);
  }

  await query("DELETE FROM files WHERE tenant_id = ?", [tenantId]);

  return { files: rows.length, bytes };
}

/**
 * Remove the storage folder of a tenant from disk.
 * @param {number} tenantId
 * @returns {Promise<boolean>}
 */
async function removeTenantFolder(tenantId) {
  const target = pathSafety.resolveWithinRoot(storageRoot(), `t/${tenantId}`, {
    label: "storage folder",
  });
  try {
    await fsp.rm(target, { recursive: true, force: true });
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Make sure the storage root exists.
 * @returns {string}
 */
function ensureStorageRoot() {
  const root = storageRoot();
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  return root;
}

module.exports = {
  DEFAULT_FOLDERS,
  MAX_UPLOAD_BYTES,
  STORAGE_ROOT,
  buildStorageKey,
  checksum,
  deleteFile,
  describeFile,
  ensureStorageRoot,
  getFileRow,
  getStorageUsage,
  joinTags,
  listFiles,
  listFolders,
  listVersions,
  moveFile,
  purgeFile,
  purgeTenantFiles,
  readStoredFile,
  removeStoredFile,
  removeTenantFolder,
  renameFile,
  resolveStoredPath,
  restoreFile,
  searchFiles,
  setStarred,
  setTags,
  splitTags,
  storageRoot,
  uploadFile,
  bulkAction,
  sniffMime,
  normalizeMime,
  assertMimeMatchesSniff,
};

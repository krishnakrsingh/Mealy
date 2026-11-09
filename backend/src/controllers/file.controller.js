/**
 * File manager controller.
 *
 * The routes behind it:
 *   GET    /files            list (by folder, search, tag, starred)
 *   GET    /files/folders    the folders of the tenant
 *   GET    /files/usage      the storage usage of the tenant
 *   POST   /files            upload
 *   POST   /files/bulk       a bulk action
 *   GET    /files/:id        the metadata
 *   GET    /files/:id/download  download
 *   GET    /files/:id/preview   preview (inline)
 *   GET    /files/:id/versions  the versions of the file
 *   PATCH  /files/:id/star   star / unstar
 *   PATCH  /files/:id/tags   replace the tags
 *   PATCH  /files/:id/move   move to a folder
 *   PATCH  /files/:id/rename rename
 *   POST   /files/:id/restore restore a deleted file
 *   DELETE /files/:id        delete (soft)
 *   DELETE /files/:id/purge  delete for good
 */

"use strict";

const fsp = require("fs/promises");
const fs = require("fs");

const { AppError } = require("../utils/errors");
const files = require("../services/file_manager.service");
const audit = require("../services/audit.service");

/**
 * The uploaded file of the request.
 * @param {import('express').Request} req
 * @returns {Promise<{buffer: Buffer, name: string, mime: string}>}
 */
async function readUpload(req) {
  if (!req.files || !req.files.file) {
    throw AppError.badRequest("NO_FILE", "No file was uploaded.");
  }

  const file = Array.isArray(req.files.file) ? req.files.file[0] : req.files.file;
  let buffer = file.data && file.data.length ? file.data : null;

  if (!buffer && file.tempFilePath) {
    try {
      buffer = await fsp.readFile(file.tempFilePath);
    } catch (error) {
      buffer = null;
    }
  }

  await cleanupTempFile(file.tempFilePath);

  if (!buffer) {
    throw AppError.badRequest("UNREADABLE_FILE", "The uploaded file could not be read.");
  }

  return {
    buffer,
    name: file.name,
    mime: file.mimetype || "application/octet-stream",
  };
}

/**
 * Remove the temporary file of an upload (express-fileupload leaves one behind).
 * @param {string} tempFilePath
 */
async function cleanupTempFile(tempFilePath) {
  if (!tempFilePath) return;
  try {
    await fsp.unlink(tempFilePath);
  } catch (error) {
    try {
      fs.unlinkSync(tempFilePath);
    } catch (ignored) {
      /* the file is already gone */
    }
  }
}

/**
 * A safe value for the Content-Disposition header.
 * @param {string} name
 * @returns {string}
 */
function dispositionName(name) {
  return String(name || "file").replace(/["\\\r\n]/g, "_");
}

/**
 * List the files of the tenant.
 */
exports.list = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await files.listFiles(tenantId, {
      folder: req.query.folder,
      search: req.query.search,
      tag: req.query.tag,
      starred: req.query.starred === "true" || req.query.starred === "1",
      includeDeleted: req.query.includeDeleted === "true" || req.query.includeDeleted === "1",
      page: req.query.page,
      perPage: req.query.perPage,
    });

    return res.status(200).json({
      success: true,
      data: result.files,
      pagination: { page: result.page, perPage: result.perPage, total: result.total },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The files could not be loaded.");
  }
};

/**
 * The folders of the tenant.
 */
exports.folders = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const folders = await files.listFolders(tenantId);
    return res.status(200).json({ success: true, data: folders });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The folders could not be loaded.");
  }
};

/**
 * The storage usage of the tenant.
 */
exports.usage = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const usage = await files.getStorageUsage(tenantId);
    return res.status(200).json({ success: true, data: usage });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The storage usage could not be loaded.");
  }
};

/**
 * Upload a file.
 */
exports.upload = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const upload = await readUpload(req);
    const body = req.body || {};

    const row = await files.uploadFile({
      tenantId,
      folder: body.folder || "",
      name: body.name || upload.name,
      mime: upload.mime,
      buffer: upload.buffer,
      uploadedBy: req.user.username || null,
      tags: body.tags ? String(body.tags).split(",").map((tag) => tag.trim()).filter(Boolean) : [],
    });

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "file",
        entity_id: row.id,
        summary: `Uploaded the file "${row.name}"`,
        meta: { folder: row.folder, size: row.size, version: row.version },
      },
      audit.contextFromRequest(req)
    );

    return res.status(201).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be uploaded.");
  }
};

/**
 * The metadata of a file.
 */
exports.get = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.getFileRow(tenantId, req.params.id);
    if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be loaded.");
  }
};

/**
 * Download a file.
 */
exports.download = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.getFileRow(tenantId, req.params.id);
    if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

    const buffer = await files.readStoredFile(row.storage_key);

    /* Re-sniff legacy rows: a mislabelled stored MIME must not be
       served verbatim. Downloads are always attachment, but the
       Content-Type still declares what the browser will save. */
    const sniffed = files.sniffMime(buffer);
    const stored = String(row.mime || "application/octet-stream").split(";")[0].trim().toLowerCase();
    const poisoned = sniffed && stored !== sniffed && stored !== "application/octet-stream";
    res.setHeader("Content-Type", poisoned ? "application/octet-stream" : row.mime || "application/octet-stream");
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Content-Disposition", `attachment; filename="${dispositionName(row.name)}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(200).send(buffer);
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be downloaded.");
  }
};

const INLINE_SAFE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * Preview a file (inline). Only known-safe images render inline;
 * anything else is served as an attachment so a stored PDF, HTML,
 * SVG or other document cannot be rendered in the API origin (XSS).
 *
 * Legacy rows that predate the magic-byte check are re-sniffed here:
 * when the bytes contradict the stored MIME the file is served as
 * octet-stream + attachment regardless of the label.
 */
exports.preview = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.getFileRow(tenantId, req.params.id);
    if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

    const buffer = await files.readStoredFile(row.storage_key);

    const sniffed = files.sniffMime(buffer);
    const stored = String(row.mime || "application/octet-stream").split(";")[0].trim().toLowerCase();
    const poisoned = sniffed && stored !== sniffed && stored !== "application/octet-stream";
    const mime = poisoned ? "application/octet-stream" : row.mime || "application/octet-stream";
    const canInline = !poisoned && INLINE_SAFE_MIMES.has(stored) && sniffed === stored;

    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Content-Disposition", `${canInline ? "inline" : "attachment"}; filename="${dispositionName(row.name)}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(200).send(buffer);
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be previewed.");
  }
};

/**
 * The versions of a logical file.
 */
exports.versions = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.getFileRow(tenantId, req.params.id);
    if (!row) throw AppError.notFound("FILE_NOT_FOUND", "The file does not exist.");

    const versions = await files.listVersions(tenantId, row.name, row.folder);
    return res.status(200).json({ success: true, data: versions });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The versions could not be loaded.");
  }
};

/**
 * Star or unstar a file.
 */
exports.star = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const starred = req.body.starred === undefined ? true : Boolean(req.body.starred);
    const row = await files.setStarred(tenantId, req.params.id, starred);
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be updated.");
  }
};

/**
 * Replace the tags of a file.
 */
exports.tags = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const tags = Array.isArray(req.body.tags) ? req.body.tags : [];
    const row = await files.setTags(tenantId, req.params.id, tags);
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The tags could not be updated.");
  }
};

/**
 * Move a file to another folder.
 */
exports.move = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.moveFile(tenantId, req.params.id, req.body.folder || "");
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be moved.");
  }
};

/**
 * Rename a file.
 */
exports.rename = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.renameFile(tenantId, req.params.id, req.body.name);
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be renamed.");
  }
};

/**
 * Delete a file (soft).
 */
exports.remove = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.deleteFile(tenantId, req.params.id);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "file",
        entity_id: row.id,
        summary: `Deleted the file "${row.name}"`,
        meta: { folder: row.folder },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: { id: row.id, deleted: true } });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be deleted.");
  }
};

/**
 * Restore a deleted file.
 */
exports.restore = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await files.restoreFile(tenantId, req.params.id);
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be restored.");
  }
};

/**
 * Delete a file for good.
 */
exports.purge = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await files.purgeFile(tenantId, req.params.id);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "file",
        entity_id: result.id,
        summary: `Purged the file #${result.id}`,
        meta: { permanent: true },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be purged.");
  }
};

/**
 * A bulk action on many files.
 */
exports.bulk = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const action = req.body.action;
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];

    const result = await files.bulkAction(tenantId, ids, action, {
      folder: req.body.folder,
      tag: req.body.tag,
    });

    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "file",
        entity_id: null,
        summary: `Applied the bulk action "${action}" to ${result.affected} file(s)`,
        meta: { action, ids },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The bulk action could not be applied.");
  }
};

module.exports = {
  bulk: exports.bulk,
  dispositionName,
  download: exports.download,
  folders: exports.folders,
  get: exports.get,
  list: exports.list,
  move: exports.move,
  preview: exports.preview,
  purge: exports.purge,
  readUpload,
  remove: exports.remove,
  rename: exports.rename,
  restore: exports.restore,
  star: exports.star,
  tags: exports.tags,
  upload: exports.upload,
  usage: exports.usage,
  versions: exports.versions,
};

/**
 * Import controller.
 *
 * The routes behind it:
 *   GET  /imports/entities                  the registry
 *   GET  /imports/entities/:entity          the columns of one entity
 *   GET  /imports/entities/:entity/template a blank CSV template
 *   POST /imports/entities/:entity/auto-map propose a column mapping
 *   POST /imports/preview                   a dry run: nothing is written
 *   POST /imports/run                       import the good rows
 *   POST /imports/jobs                      queue an asynchronous import
 *   GET  /imports/jobs                      the import jobs of the tenant
 *   GET  /imports/jobs/:id                  the progress of one job
 *   POST /imports/jobs/:id/run              run a queued job now
 */

"use strict";

const fs = require("fs");
const fsp = require("fs/promises");

const { AppError } = require("../utils/errors");
const config = require("../services/import_config.service");
const engine = require("../services/import_engine.service");
const exportEngine = require("../services/export_engine.service");
const audit = require("../services/audit.service");

/**
 * Read the source of an import from the request.
 *
 * The file may be uploaded as multipart (`req.files.file`) or sent already
 * parsed as JSON (`{ headers, rows }` — this is how the browser hands over an
 * XLSX it parsed itself).
 *
 * @param {import('express').Request} req
 * @returns {Promise<{content?: Buffer|string, headers?: string[], rows?: string[][], fileName?: string}>}
 */
async function readSource(req) {
  const body = req.body || {};

  if (req.files && req.files.file) {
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

    return { content: buffer, fileName: file.name };
  }

  if (Array.isArray(body.rows)) {
    return {
      headers: Array.isArray(body.headers) ? body.headers : [],
      rows: body.rows,
      fileName: body.fileName || null,
    };
  }

  if (typeof body.content === "string" && body.content.length) {
    return { content: body.content, fileName: body.fileName || null };
  }

  throw AppError.badRequest(
    "NO_SOURCE",
    "Send a CSV/TSV/XLSX file or the parsed rows of a file."
  );
}

/**
 * The mapping of the request (a JSON object of header -> field).
 * @param {import('express').Request} req
 * @returns {object}
 */
function readMapping(req) {
  const body = req.body || {};
  if (body.mapping && typeof body.mapping === "object") return body.mapping;
  if (typeof body.mapping === "string" && body.mapping.trim()) {
    try {
      const parsed = JSON.parse(body.mapping);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
      throw AppError.badRequest("INVALID_MAPPING", "The column mapping is not valid JSON.");
    }
  }
  return {};
}

/**
 * The entity key from the request body, falling back to the route parameter.
 * @param {import('express').Request} req
 * @returns {string|undefined}
 */
function readEntityKey(req) {
  const body = req.body || {};
  return body.entity || req.params.entity;
}

/**
 * The registry of the importable entities.
 */
exports.listEntities = async (req, res) => {
  try {
    const entities = config.listEntities().map((entity) => ({
      key: entity.key,
      label: entity.label,
      description: entity.description,
      readOnly: Boolean(entity.readOnly),
      table: entity.table,
      upsertKey: entity.upsertKey,
      columns: entity.columns.map((column) => ({
        field: column.field,
        label: column.label,
        type: column.type,
        required: Boolean(column.required),
        options: column.options || null,
        ref: column.ref ? column.ref.entity : null,
        upsertKey: Boolean(column.upsertKey),
      })),
    }));

    return res.status(200).json({ success: true, data: entities });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The import entities could not be loaded.");
  }
};

/**
 * The columns of a single entity.
 */
exports.getEntity = async (req, res) => {
  try {
    const entity = config.getEntity(req.params.entity);
    return res.status(200).json({
      success: true,
      data: {
        key: entity.key,
        label: entity.label,
        description: entity.description,
        readOnly: Boolean(entity.readOnly),
        table: entity.table,
        upsertKey: entity.upsertKey,
        columns: entity.columns.map((column) => ({
          field: column.field,
          label: column.label,
          type: column.type,
          required: Boolean(column.required),
          options: column.options || null,
          ref: column.ref || null,
          aliases: column.aliases || [],
          upsertKey: Boolean(column.upsertKey),
        })),
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The import entity could not be loaded.");
  }
};

/**
 * A blank CSV template of an entity.
 */
exports.getTemplate = async (req, res) => {
  try {
    const template = config.buildTemplate(req.params.entity);
    const columns = template.headers.map((header) => ({ label: header, column: header }));
    const rows = template.rows.map((row) => {
      const record = {};
      template.headers.forEach((header, index) => {
        record[header] = row[index];
      });
      return record;
    });
    const csv = exportEngine.buildCsv(columns, rows);

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${template.entity.key}-template.csv"`
    );
    return res.status(200).send(csv);
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The template could not be built.");
  }
};

/**
 * Propose a column mapping for an unknown file.
 */
exports.autoMap = async (req, res) => {
  try {
    const headers = Array.isArray(req.body && req.body.headers) ? req.body.headers : [];
    const result = config.autoMapHeaders(req.params.entity, headers);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The columns could not be mapped.");
  }
};

/**
 * A dry run: the review of the file, nothing is written.
 */
exports.preview = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entityKey = readEntityKey(req);
    const source = await readSource(req);
    const mapping = readMapping(req);

    const review = await engine.previewImport({
      tenantId,
      entityKey,
      content: source.content,
      headers: source.headers,
      rows: source.rows,
      mapping,
    });

    return res.status(200).json({
      success: true,
      data: {
        entity: review.entity.key,
        mapping: review.mapping,
        summary: review.summary,
        rows: review.rows.map((row) => ({
          index: row.index,
          status: row.status,
          values: row.values,
          labels: row.labels,
          errors: row.errors,
          warnings: row.warnings,
        })),
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be previewed.");
  }
};

/**
 * Import the good rows of a file.
 */
exports.run = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entityKey = readEntityKey(req);
    const mode = (req.body && req.body.mode) || "upsert";
    const source = await readSource(req);
    const mapping = readMapping(req);

    const entity = config.getEntity(entityKey);
    if (entity.readOnly) {
      throw AppError.badRequest(
        "IMPORT_READ_ONLY",
        `The entity "${entity.key}" is read-only and cannot be imported.`
      );
    }

    const result = await engine.importFile({
      tenantId,
      entityKey,
      content: source.content,
      headers: source.headers,
      rows: source.rows,
      mapping,
      mode,
    });

    await audit.record(
      {
        action: audit.ACTIONS.IMPORT,
        entity: entity.key,
        entity_id: entityKey,
        summary: `Imported ${result.outcome.created + result.outcome.updated} row(s) of ${entity.key}`,
        meta: {
          mode,
          created: result.outcome.created,
          updated: result.outcome.updated,
          skipped: result.outcome.skipped,
          failed: result.outcome.failed,
        },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({
      success: true,
      data: {
        entity: entity.key,
        mode,
        summary: result.summary,
        outcome: {
          created: result.outcome.created,
          updated: result.outcome.updated,
          skipped: result.outcome.skipped,
          failed: result.outcome.failed,
        },
        results: result.outcome.results,
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The file could not be imported.");
  }
};

/**
 * Queue an asynchronous import.
 */
exports.createJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const entityKey = req.body.entity;
    const mode = req.body.mode || "upsert";
    const source = await readSource(req);
    const mapping = readMapping(req);

    const entity = config.getEntity(entityKey);
    if (entity.readOnly) {
      throw AppError.badRequest(
        "IMPORT_READ_ONLY",
        `The entity "${entity.key}" is read-only and cannot be imported.`
      );
    }

    const parsed = engine.parseSource({
      content: source.content,
      headers: source.headers,
      rows: source.rows,
      fileName: source.fileName,
    });

    const job = await engine.createImportJob({
      tenantId,
      entityKey,
      mode,
      fileName: source.fileName || null,
      headers: parsed.headers,
      rows: parsed.rows,
      mapping,
      createdBy: req.user.username || null,
    });

    await audit.record(
      {
        action: audit.ACTIONS.IMPORT,
        entity: "import_job",
        entity_id: job.id,
        summary: `Queued an import of ${entity.key} (${parsed.rows.length} rows)`,
        meta: { mode, rows: parsed.rows.length },
      },
      audit.contextFromRequest(req)
    );

    return res.status(201).json({ success: true, data: job });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The import job could not be queued.");
  }
};

/**
 * The import jobs of the tenant.
 */
exports.listJobs = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const jobs = await engine.listImportJobs(tenantId, {
      limit: req.query.limit,
      offset: req.query.offset,
      status: req.query.status,
    });
    return res.status(200).json({ success: true, data: jobs });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The import jobs could not be loaded.");
  }
};

/**
 * The progress of one import job.
 */
exports.getJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const job = await engine.getImportJob(tenantId, req.params.id);
    if (!job) {
      throw AppError.notFound("IMPORT_JOB_NOT_FOUND", "The import job does not exist.");
    }
    return res.status(200).json({ success: true, data: job });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The import job could not be loaded.");
  }
};

/**
 * Run a queued import job right away.
 */
exports.runJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const job = await engine.getImportJob(tenantId, req.params.id);
    if (!job) {
      throw AppError.notFound("IMPORT_JOB_NOT_FOUND", "The import job does not exist.");
    }
    if (job.status !== "pending") {
      throw AppError.conflict("IMPORT_JOB_NOT_PENDING", "The import job has already been run.");
    }

    const result = await engine.runImportJob(job.id);
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The import job could not be run.");
  }
};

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

module.exports = {
  autoMap: exports.autoMap,
  cleanupTempFile,
  createJob: exports.createJob,
  getEntity: exports.getEntity,
  getJob: exports.getJob,
  getTemplate: exports.getTemplate,
  listEntities: exports.listEntities,
  listJobs: exports.listJobs,
  preview: exports.preview,
  readMapping,
  readSource,
  run: exports.run,
  runJob: exports.runJob,
};

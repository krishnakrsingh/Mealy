/**
 * Branch -> cloud master sync.
 *
 * A multi-branch deployment has one master catalogue (menu, categories,
 * taxes, tables, payment methods) that every branch needs. A branch edits
 * its own copy while it is offline; when the link comes back it uploads the
 * changes it made, stamped with its `branch_id`, and the cloud hands them
 * to the other branches through a paged backfill.
 *
 * The cursor model
 * ----------------
 *   - every change receives a cursor from a per-tenant sequence, so a cursor
 *     is comparable and never repeats;
 *   - the cursor is remembered per (branch, table): `branch_sync_cursors`;
 *   - a client pulls with "everything after cursor X" for one table at a
 *     time, which keeps the backfill resumable and lets a huge table stream
 *     without loading it all into memory.
 *
 * The service is written against an adapter so the cursor arithmetic can be
 * unit tested without a database (see test/sync/branch-sync.test.js).
 */

const { AppError } = require("../utils/errors");
const cursors = require("./sync_cursor.service");

/** The master-data tables a branch may push changes for. */
const BRANCH_TABLES = Object.freeze([
  "categories",
  "menu_items",
  "menu_item_variants",
  "menu_item_addons",
  "taxes",
  "store_tables",
  "payment_methods",
]);

/** The change operations a branch may report. */
const BRANCH_OPERATIONS = Object.freeze(["created", "updated", "deleted"]);

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise a change coming from a branch.
 * @param {object} raw
 * @returns {object}
 */
function normalizeBranchChange(raw) {
  const change = raw && typeof raw === "object" ? raw : {};
  const table = String(change.table || change.table_name || "").trim();
  const recordId = String(change.record_id ?? change.recordId ?? "").trim();
  const operation = String(change.operation || "updated").trim().toLowerCase();

  return {
    table,
    record_id: recordId,
    operation: BRANCH_OPERATIONS.includes(operation) ? operation : "updated",
    payload:
      change.payload && typeof change.payload === "object" ? change.payload : change.data ?? null,
    source: change.source ? String(change.source).slice(0, 64) : null,
  };
}

/**
 * The newer of two cursors.
 * @param {number} current
 * @param {number} candidate
 * @returns {number}
 */
function mergeBranchCursor(current, candidate) {
  return Math.max(Number(current) || 0, Number(candidate) || 0);
}

/**
 * One page of a backfill: everything after `cursor`, at most `limit` rows.
 *
 * @param {object[]} changes  sorted by cursor ascending
 * @param {number} cursor
 * @param {number} limit
 * @returns {{changes:object[], cursor:number, has_more:boolean}}
 */
function paginateChanges(changes, cursor, limit) {
  const from = Number(cursor) || 0;
  const size = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const sorted = [...(changes || [])].sort((a, b) => Number(a.cursor) - Number(b.cursor));
  const pending = sorted.filter((change) => Number(change.cursor) > from);
  const page = pending.slice(0, size);

  return {
    changes: page,
    cursor: page.length ? Number(page[page.length - 1].cursor) : from,
    has_more: pending.length > page.length,
  };
}

/* -------------------------------------------------------------------------- */
/* The service                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Build the branch sync service over an adapter.
 * @param {object} adapter
 */
function createBranchSyncService(adapter) {
  /**
   * Does the branch exist for this tenant?
   * @param {number} tenantId
   * @param {number} branchId
   */
  async function assertBranch(tenantId, branchId) {
    const branch = await adapter.getBranch(tenantId, branchId);
    if (!branch) {
      throw AppError.notFound("BRANCH_NOT_FOUND", "This branch does not exist");
    }
    return branch;
  }

  /**
   * The cursors of every table of a branch.
   * @param {number} tenantId
   * @param {number} branchId
   */
  async function getCursors(tenantId, branchId) {
    const rows = await adapter.listBranchCursors(tenantId, branchId);
    const out = {};
    for (const table of BRANCH_TABLES) out[table] = 0;
    for (const row of rows) out[row.table_name] = Number(row.cursor || 0);
    return out;
  }

  /**
   * The cursor of one table of a branch.
   * @param {number} tenantId
   * @param {number} branchId
   * @param {string} table
   */
  async function getCursor(tenantId, branchId, table) {
    const row = await adapter.getBranchCursor(tenantId, branchId, table);
    return Number(row?.cursor || 0);
  }

  /**
   * Upload the master-data changes a branch made.
   *
   * The upload is idempotent per (branch, table, record, source_cursor): a
   * branch that retries after a timeout does not duplicate its changes.
   *
   * @param {number} tenantId
   * @param {object} payload {branch_id, changes}
   */
  async function push(tenantId, payload = {}) {
    const branchId = Number(payload.branch_id ?? payload.branchId);
    const rawChanges = Array.isArray(payload.changes) ? payload.changes : [];

    if (!Number.isInteger(branchId) || branchId <= 0) {
      throw AppError.badRequest("BRANCH_ID_REQUIRED", "branch_id is required");
    }
    if (!rawChanges.length) {
      throw AppError.badRequest("NO_CHANGES", "changes must contain at least one item");
    }
    if (rawChanges.length > 500) {
      throw AppError.badRequest("TOO_MANY_CHANGES", "changes must contain at most 500 items");
    }

    await assertBranch(tenantId, branchId);

    const accepted = [];
    const rejected = [];

    for (const raw of rawChanges) {
      const change = normalizeBranchChange(raw);

      if (!BRANCH_TABLES.includes(change.table)) {
        rejected.push({
          table: change.table,
          record_id: change.record_id,
          code: "UNKNOWN_TABLE",
          message: `"${change.table}" is not a branch master table.`,
        });
        continue;
      }
      if (!change.record_id) {
        rejected.push({
          table: change.table,
          record_id: change.record_id,
          code: "RECORD_ID_REQUIRED",
          message: "Every change needs a record_id.",
        });
        continue;
      }

      const sourceCursor = Number(raw?.source_cursor ?? raw?.sourceCursor ?? 0) || 0;
      const duplicate = await adapter.findBranchChange(tenantId, branchId, {
        table: change.table,
        record_id: change.record_id,
        source_cursor: sourceCursor,
      });

      if (duplicate) {
        accepted.push({
          table: change.table,
          record_id: change.record_id,
          cursor: Number(duplicate.cursor),
          replayed: true,
        });
        continue;
      }

      const cursor = await adapter.nextBranchCursor(tenantId);
      await adapter.saveBranchChange(tenantId, {
        branch_id: branchId,
        table: change.table,
        record_id: change.record_id,
        operation: change.operation,
        cursor,
        payload: change.payload,
        source: change.source,
        source_cursor: sourceCursor,
      });
      await adapter.setBranchCursor(tenantId, branchId, change.table, cursor);

      accepted.push({
        table: change.table,
        record_id: change.record_id,
        cursor,
        replayed: false,
      });
    }

    return {
      branch_id: branchId,
      accepted,
      rejected,
      cursors: await getCursors(tenantId, branchId),
    };
  }

  /**
   * A page of the backfill of one table of a branch.
   *
   * @param {number} tenantId
   * @param {object} payload {branch_id, table, cursor, limit}
   */
  async function pull(tenantId, payload = {}) {
    const branchId = Number(payload.branch_id ?? payload.branchId);
    const table = String(payload.table || "").trim();
    const limit = Math.min(Math.max(Number(payload.limit) || 200, 1), 500);
    const cursor = cursors.normalizeCursor(payload.cursor ?? 0);

    if (!Number.isInteger(branchId) || branchId <= 0) {
      throw AppError.badRequest("BRANCH_ID_REQUIRED", "branch_id is required");
    }
    if (!BRANCH_TABLES.includes(table)) {
      throw AppError.badRequest(
        "UNKNOWN_TABLE",
        `table must be one of ${BRANCH_TABLES.join(", ")}`
      );
    }

    await assertBranch(tenantId, branchId);

    /* one row more than the page, so the service knows whether more follow */
    const changes = await adapter.listBranchChanges(tenantId, branchId, table, cursor, limit + 1);
    const page = paginateChanges(changes, cursor, limit);

    return {
      branch_id: branchId,
      table,
      changes: page.changes,
      cursor: page.cursor,
      high_watermark: await adapter.getBranchHighWatermark(tenantId, branchId, table),
      has_more: page.has_more,
      cursors: await getCursors(tenantId, branchId),
    };
  }

  /**
   * The cursor bookkeeping of a branch.
   * @param {number} tenantId
   * @param {object} payload {branch_id}
   */
  async function status(tenantId, payload = {}) {
    const branchId = Number(payload.branch_id ?? payload.branchId);
    if (!Number.isInteger(branchId) || branchId <= 0) {
      throw AppError.badRequest("BRANCH_ID_REQUIRED", "branch_id is required");
    }

    const branch = await assertBranch(tenantId, branchId);
    const cursorsByTable = await getCursors(tenantId, branchId);

    return {
      branch: {
        branch_id: Number(branch.id),
        name: branch.name ?? null,
        code: branch.code ?? null,
      },
      tables: BRANCH_TABLES,
      cursors: cursorsByTable,
      high_watermark: await adapter.getBranchHighWatermark(tenantId, branchId, null),
    };
  }

  return { push, pull, status, getCursor, getCursors };
}

/* -------------------------------------------------------------------------- */
/* The MySQL adapter                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Build the MySQL backed adapter of the branch sync service.
 * @param {object} [options]
 */
function createBranchMysqlAdapter(options = {}) {
  let poolModule = options.pool || null;
  function pool() {
    if (!poolModule) poolModule = require("../db/pool");
    return poolModule;
  }

  return {
    async getBranch(tenantId, branchId) {
      const { queryOne } = pool();
      return queryOne(`SELECT id, name, code FROM outlets WHERE tenant_id = ? AND id = ? LIMIT 1`, [
        tenantId,
        branchId,
      ]);
    },

    async nextBranchCursor(tenantId) {
      return cursors.nextSequenceDB(tenantId, cursors.SEQUENCES.BRANCH);
    },

    async findBranchChange(tenantId, branchId, { table, record_id: recordId, source_cursor: sourceCursor }) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT id, cursor FROM branch_changes
          WHERE tenant_id = ? AND branch_id = ? AND table_name = ? AND record_id = ?
            AND source_cursor = ?
          LIMIT 1`,
        [tenantId, branchId, table, recordId, Number(sourceCursor) || 0]
      );
    },

    async saveBranchChange(tenantId, change) {
      const { query } = pool();
      await query(
        `INSERT INTO branch_changes
           (tenant_id, branch_id, table_name, record_id, operation, cursor, payload, source, source_cursor)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE payload = VALUES(payload), operation = VALUES(operation)`,
        [
          tenantId,
          change.branch_id,
          change.table,
          change.record_id,
          change.operation,
          change.cursor,
          change.payload === null || change.payload === undefined
            ? null
            : JSON.stringify(change.payload),
          change.source ?? null,
          Number(change.source_cursor) || 0,
        ]
      );
    },

    async setBranchCursor(tenantId, branchId, table, cursor) {
      const { query } = pool();
      await query(
        `INSERT INTO branch_sync_cursors (tenant_id, branch_id, table_name, cursor)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE cursor = GREATEST(cursor, VALUES(cursor))`,
        [tenantId, branchId, table, Number(cursor) || 0]
      );
    },

    async getBranchCursor(tenantId, branchId, table) {
      const { queryOne } = pool();
      return queryOne(
        `SELECT cursor FROM branch_sync_cursors WHERE tenant_id = ? AND branch_id = ? AND table_name = ? LIMIT 1`,
        [tenantId, branchId, table]
      );
    },

    async listBranchCursors(tenantId, branchId) {
      const { query } = pool();
      return query(
        `SELECT table_name, cursor FROM branch_sync_cursors WHERE tenant_id = ? AND branch_id = ? ORDER BY table_name ASC`,
        [tenantId, branchId]
      );
    },

    async listBranchChanges(tenantId, branchId, table, cursor, limit) {
      const { query } = pool();
      const rows = await query(
        `SELECT id, cursor, table_name, record_id, operation, payload, source, created_at
           FROM branch_changes
          WHERE tenant_id = ? AND branch_id = ? AND table_name = ? AND cursor > ?
          ORDER BY cursor ASC
          LIMIT ?`,
        [tenantId, branchId, table, Number(cursor) || 0, Number(limit) || 200]
      );
      return rows.map((row) => ({ ...row, payload: cursors.parseJson(row.payload) }));
    },

    async getBranchHighWatermark(tenantId, branchId, table) {
      const { queryOne } = pool();
      const row = table
        ? await queryOne(
            `SELECT COALESCE(MAX(cursor), 0) AS cursor FROM branch_changes
              WHERE tenant_id = ? AND branch_id = ? AND table_name = ?`,
            [tenantId, branchId, table]
          )
        : await queryOne(
            `SELECT COALESCE(MAX(cursor), 0) AS cursor FROM branch_changes
              WHERE tenant_id = ? AND branch_id = ?`,
            [tenantId, branchId]
          );
      return Number(row?.cursor || 0);
    },
  };
}

let defaultService = null;

/**
 * The shared branch sync service (MySQL backed).
 */
function getBranchSyncService() {
  if (!defaultService) {
    defaultService = createBranchSyncService(createBranchMysqlAdapter());
  }
  return defaultService;
}

module.exports = {
  BRANCH_TABLES,
  BRANCH_OPERATIONS,
  normalizeBranchChange,
  mergeBranchCursor,
  paginateChanges,
  createBranchSyncService,
  createBranchMysqlAdapter,
  getBranchSyncService,
};

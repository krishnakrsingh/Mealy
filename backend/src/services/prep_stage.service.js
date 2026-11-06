/**
 * Multi-stage prep workflows (opt-in).
 *
 * A tenant may configure ordered stages (grill -> garnish -> pass) as
 * standalone stages or as a reusable template ("Bar: pour -> garnish ->
 * serve") bound to stations via `dish_stage_routes`. A KOT item then advances
 * stage by stage; each stage keeps its own status and timestamps in
 * `kot_item_stages`.
 *
 * Tenants WITHOUT routes never get stage rows: the simple
 * pending -> preparing -> ready -> served flow is untouched.
 *
 * The DB layer is required lazily so the pure stage helpers stay unit-testable
 * without a MySQL driver present.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/** Permission that allows skipping a stage on the KDS. */
const SKIP_STAGE_PERMISSION = "KITCHEN_STAGE_SKIP";

const STAGE_ITEM_STATUSES = ["pending", "active", "done", "skipped"];

/* -------------------------------------------------------------------------- *
 * Pure helpers
 * -------------------------------------------------------------------------- */

/**
 * Pure: order stages by sort_order then id.
 * @param {Array<object>} stages
 */
function orderStages(stages) {
  return [...(stages || [])].sort(
    (a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || Number(a.id) - Number(b.id)
  );
}

/**
 * Pure: resolve the ordered stage route for a station + dish.
 * Precedence: explicit dish route (menu_item_id set) > station route >
 * tenant-wide route (station_id IS NULL).
 *
 * @param {Array<{station_id: number|null, menu_item_id: number|null, prep_stage_id: number, sort_order: number, stage?: object}>} routes
 * @param {number} stationId
 * @param {number|null} [menuItemId]
 * @returns {Array<object>} route rows in execution order
 */
function resolveRouteForStation(routes, stationId, menuItemId) {
  const list = routes || [];
  const matches = (route, wantDish) =>
    wantDish
      ? Number(route.station_id) === Number(stationId) &&
        route.menu_item_id !== null &&
        Number(route.menu_item_id) === Number(menuItemId)
      : Number(route.station_id) === Number(stationId) && route.menu_item_id === null;
  const tenantWide = (route) =>
    route.station_id === null && route.menu_item_id === null;

  let picked = menuItemId ? list.filter((route) => matches(route, true)) : [];
  if (!picked.length) picked = list.filter((route) => matches(route, false));
  if (!picked.length) picked = list.filter(tenantWide);

  return orderStages(picked);
}

/**
 * Pure: initial stage rows for one KOT item â€” the first stage is active,
 * the rest pending.
 * @param {Array<object>} stages ordered stage definitions (need .id)
 * @param {Date|string} [now]
 */
function initialStageRows(stages, now) {
  const ordered = orderStages(stages);
  const stamp = now || new Date();
  return ordered.map((stage, index) => ({
    prep_stage_id: stage.id,
    status: index === 0 ? "active" : "pending",
    started_at: index === 0 ? stamp : null,
    completed_at: null,
    skipped_by: null,
  }));
}

/**
 * Pure: the row currently being worked on.
 * @param {Array<object>} rows stage rows (with prep_stage_id + status)
 */
function activeStageRow(rows) {
  return (rows || []).find((row) => row.status === "active") || null;
}

/**
 * Pure: apply an advance to the stage rows.
 * The active stage becomes done, the next pending stage becomes active.
 * When no pending stage remains the item is stage-complete.
 *
 * @param {Array<object>} rows
 * @param {Date|string} [now]
 * @returns {{rows: Array<object>, advanced: boolean, completed: boolean, previousStageId: number|null, currentStageId: number|null}}
 */
function advanceStageRows(rows, now) {
  const stamp = now || new Date();
  const next = (rows || []).map((row) => ({ ...row }));
  const activeIndex = next.findIndex((row) => row.status === "active");
  if (activeIndex === -1) {
    return { rows: next, advanced: false, completed: false, previousStageId: null, currentStageId: null };
  }

  const previousStageId = next[activeIndex].prep_stage_id;
  next[activeIndex] = { ...next[activeIndex], status: "done", completed_at: stamp };

  const pendingIndex = next.findIndex((row) => row.status === "pending");
  if (pendingIndex === -1) {
    return { rows: next, advanced: true, completed: true, previousStageId, currentStageId: null };
  }
  next[pendingIndex] = { ...next[pendingIndex], status: "active", started_at: stamp };
  return {
    rows: next,
    advanced: true,
    completed: false,
    previousStageId,
    currentStageId: next[pendingIndex].prep_stage_id,
  };
}

/**
 * Pure: skip the active stage (permission checked by the caller).
 * @param {Array<object>} rows
 * @param {string} [actor]
 * @param {Date|string} [now]
 */
function skipStageRows(rows, actor, now) {
  const result = advanceStageRows(rows, now);
  if (!result.advanced) return result;
  const stamped = result.rows.map((row) =>
    row.prep_stage_id === result.previousStageId && row.status === "done"
      ? { ...row, status: "skipped", skipped_by: actor || null }
      : row
  );
  return { ...result, rows: stamped };
}

/**
 * Pure: can this user skip a stage? Kitchen staff may only skip when they hold
 * the dedicated KITCHEN_STAGE_SKIP permission (or are admin).
 * @param {object|undefined} user req.user
 * @param {object} [stage] optional stage row
 */
function canSkipStage(user, stage) {
  if (!user) return false;
  if (stage && Number(stage.skippable) === 0) return false;
  const scopes = user.scopes || user.permissions || [];
  if (Array.isArray(scopes) && scopes.includes(SKIP_STAGE_PERMISSION)) return true;
  const role = String(user.role || "").toLowerCase();
  return role === "admin" || role === "administrator" || user.is_superadmin === true;
}

/**
 * Pure: group KDS tickets by the stage their items are currently in.
 * Tickets whose items are in different stages appear under each stage.
 *
 * @param {Array<object>} batches batches with items[].current_stage_id
 * @param {Array<object>} stages ordered stage definitions
 * @returns {Array<{stageId: number, name: string, color: string|null, tickets: Array<object>}>}
 */
function groupTicketsByStage(batches, stages) {
  const ordered = orderStages(stages);
  const buckets = new Map(
    ordered.map((stage) => [
      Number(stage.id),
      { stageId: Number(stage.id), name: stage.name, color: stage.color || null, tickets: [] },
    ])
  );
  const unassigned = { stageId: null, name: "â€”", color: null, tickets: [] };

  for (const batch of batches || []) {
    const stageIds = new Set(
      (batch.items || [])
        .map((item) => item.current_stage_id)
        .filter((id) => id !== null && id !== undefined)
        .map(Number)
    );
    if (!stageIds.size) {
      unassigned.tickets.push(batch);
      continue;
    }
    for (const stageId of stageIds) {
      const bucket = buckets.get(stageId);
      if (bucket) bucket.tickets.push(batch);
      else unassigned.tickets.push(batch);
    }
  }

  return [...buckets.values(), ...(unassigned.tickets.length ? [unassigned] : [])];
}

/**
 * Pure: per-stage timers (seconds spent per done/active stage).
 * @param {Array<object>} rows stage rows
 * @param {Array<{id: number, name: string}>} stages
 * @param {Date|string} [now]
 */
function stageTimers(rows, stages, now) {
  const names = new Map((stages || []).map((stage) => [Number(stage.id), stage.name]));
  const end = now ? new Date(now) : new Date();
  return (rows || []).map((row) => {
    const startedAt = row.started_at ? new Date(row.started_at) : null;
    const endedAt =
      row.status === "done" || row.status === "skipped"
        ? row.completed_at
          ? new Date(row.completed_at)
          : null
        : row.status === "active"
          ? end
          : null;
    const seconds =
      startedAt && endedAt && !Number.isNaN(startedAt.getTime()) && !Number.isNaN(endedAt.getTime())
        ? Math.max(0, Math.round((endedAt - startedAt) / 1000))
        : null;
    return {
      stage_id: row.prep_stage_id,
      name: names.get(Number(row.prep_stage_id)) || `Stage ${row.prep_stage_id}`,
      status: row.status,
      started_at: row.started_at,
      completed_at: row.completed_at,
      seconds,
    };
  });
}

/* -------------------------------------------------------------------------- *
 * Templates
 * -------------------------------------------------------------------------- */

async function listStageTemplates(tenantId) {
  const { query } = db();
  return query(
    `SELECT id, tenant_id, name, code, description, is_active, created_at, updated_at
       FROM prep_stage_templates WHERE tenant_id = ? ORDER BY name ASC`,
    [tenantId]
  );
}

async function createStageTemplate(tenantId, data, createdBy) {
  const { withTransaction } = db();
  const name = String(data.name || "").trim();
  const code = String(data.code || "").trim().toUpperCase();
  if (!name) throw AppError.badRequest("TEMPLATE_NAME_REQUIRED", "Template name is required");
  if (!code) throw AppError.badRequest("TEMPLATE_CODE_REQUIRED", "Template code is required");

  return withTransaction(async (conn) => {
    const [dupe] = await conn.query(
      `SELECT id FROM prep_stage_templates WHERE tenant_id = ? AND code = ?`,
      [tenantId, code]
    );
    if (dupe.length) throw AppError.conflict("STAGE_TEMPLATE_EXISTS", "A stage template with this code already exists");

    const [result] = await conn.query(
      `INSERT INTO prep_stage_templates (tenant_id, name, code, description, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [tenantId, name, code, data.description || null, data.is_active === false ? 0 : 1, createdBy || null]
    );
    return { id: result.insertId, name, code };
  });
}

async function updateStageTemplate(tenantId, templateId, data) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id FROM prep_stage_templates WHERE id = ? AND tenant_id = ?`,
      [templateId, tenantId]
    );
    if (!existing.length) throw AppError.notFound("STAGE_TEMPLATE_NOT_FOUND", "Stage template not found");

    const fields = [];
    const values = [];
    if (data.name !== undefined) fields.push("name = ?"), values.push(String(data.name).trim());
    if (data.description !== undefined) fields.push("description = ?"), values.push(data.description || null);
    if (data.is_active !== undefined) fields.push("is_active = ?"), values.push(data.is_active ? 1 : 0);
    if (fields.length) {
      values.push(templateId, tenantId);
      await conn.query(
        `UPDATE prep_stage_templates SET ${fields.join(", ")} WHERE id = ? AND tenant_id = ?`,
        values
      );
    }
    const [rows] = await conn.query(
      `SELECT id, tenant_id, name, code, description, is_active FROM prep_stage_templates WHERE id = ? AND tenant_id = ?`,
      [templateId, tenantId]
    );
    return rows[0];
  });
}

/* -------------------------------------------------------------------------- *
 * Stages
 * -------------------------------------------------------------------------- */

async function listStages(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  let sql = `SELECT id, tenant_id, template_id, name, code, color, warn_minutes, sort_order, is_active, created_at, updated_at FROM prep_stages WHERE tenant_id = ?`;
  if (filters.templateId) {
    sql += " AND template_id = ?";
    params.push(filters.templateId);
  }
  sql += " ORDER BY sort_order ASC, id ASC";
  return query(sql, params);
}

async function createStage(tenantId, data, createdBy) {
  const { withTransaction } = db();
  const name = String(data.name || "").trim();
  const code = String(data.code || "").trim().toUpperCase();
  if (!name) throw AppError.badRequest("STAGE_NAME_REQUIRED", "Stage name is required");
  if (!code) throw AppError.badRequest("STAGE_CODE_REQUIRED", "Stage code is required");

  return withTransaction(async (conn) => {
    if (data.template_id) {
      const [templates] = await conn.query(
        `SELECT id FROM prep_stage_templates WHERE id = ? AND tenant_id = ?`,
        [data.template_id, tenantId]
      );
      if (!templates.length) throw AppError.badRequest("STAGE_TEMPLATE_NOT_FOUND", "Stage template not found");
    }
    const [dupe] = await conn.query(`SELECT id FROM prep_stages WHERE tenant_id = ? AND code = ?`, [
      tenantId,
      code,
    ]);
    if (dupe.length) throw AppError.conflict("STAGE_CODE_EXISTS", "A stage with this code already exists");

    const [result] = await conn.query(
      `INSERT INTO prep_stages
         (tenant_id, template_id, name, code, color, warn_minutes, sort_order, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        data.template_id || null,
        name,
        code,
        data.color || null,
        Number(data.warn_minutes) || 0,
        Number.isFinite(Number(data.sort_order)) ? Number(data.sort_order) : 100,
        data.is_active === false ? 0 : 1,
        createdBy || null,
      ]
    );
    const [rows] = await conn.query(`SELECT id, tenant_id, template_id, name, code, color, warn_minutes, sort_order, is_active, created_at, updated_at FROM prep_stages WHERE id = ?`, [
      result.insertId,
    ]);
    return rows[0];
  });
}

async function updateStage(tenantId, stageId, data) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [existing] = await conn.query(`SELECT id FROM prep_stages WHERE id = ? AND tenant_id = ?`, [
      stageId,
      tenantId,
    ]);
    if (!existing.length) throw AppError.notFound("STAGE_NOT_FOUND", "Prep stage not found");

    if (data.code) {
      const [dupe] = await conn.query(
        `SELECT id FROM prep_stages WHERE tenant_id = ? AND code = ? AND id <> ?`,
        [tenantId, String(data.code).trim().toUpperCase(), stageId]
      );
      if (dupe.length) throw AppError.conflict("STAGE_CODE_EXISTS", "A stage with this code already exists");
    }

    const fields = [];
    const values = [];
    const push = (column, value) => (fields.push(`${column} = ?`), values.push(value));
    if (data.name !== undefined) push("name", String(data.name).trim());
    if (data.code !== undefined) push("code", String(data.code).trim().toUpperCase());
    if (data.color !== undefined) push("color", data.color || null);
    if (data.warn_minutes !== undefined) push("warn_minutes", Number(data.warn_minutes) || 0);
    if (data.sort_order !== undefined) push("sort_order", Number(data.sort_order) || 0);
    if (data.is_active !== undefined) push("is_active", data.is_active ? 1 : 0);
    if (data.template_id !== undefined) push("template_id", data.template_id || null);

    if (fields.length) {
      values.push(stageId, tenantId);
      await conn.query(`UPDATE prep_stages SET ${fields.join(", ")} WHERE id = ? AND tenant_id = ?`, values);
    }
    const [rows] = await conn.query(`SELECT id, tenant_id, template_id, name, code, color, warn_minutes, sort_order, is_active, created_at, updated_at FROM prep_stages WHERE id = ?`, [stageId]);
    return rows[0];
  });
}

async function deactivateStage(tenantId, stageId) {
  const { query } = db();
  const result = await query(
    `UPDATE prep_stages SET is_active = 0 WHERE id = ? AND tenant_id = ?`,
    [stageId, tenantId]
  );
  if (!result.affectedRows) throw AppError.notFound("STAGE_NOT_FOUND", "Prep stage not found");
  return { id: Number(stageId), is_active: 0 };
}

/* -------------------------------------------------------------------------- *
 * Stage routes
 * -------------------------------------------------------------------------- */

async function listStageRoutes(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  let sql = `
    SELECT dsr.id, dsr.tenant_id, dsr.station_id, dsr.menu_item_id, dsr.template_id,
           dsr.prep_stage_id, dsr.sort_order, dsr.created_at,
           ps.name AS stage_name, ps.code AS stage_code, ps.color AS stage_color,
           ks.name AS station_name, mi.title AS menu_item_title
      FROM dish_stage_routes dsr
      JOIN prep_stages ps ON ps.id = dsr.prep_stage_id AND ps.tenant_id = dsr.tenant_id
      LEFT JOIN kitchen_stations ks ON ks.id = dsr.station_id
      LEFT JOIN menu_items mi ON mi.id = dsr.menu_item_id AND mi.tenant_id = dsr.tenant_id
     WHERE dsr.tenant_id = ?`;
  if (filters.stationId) {
    sql += " AND (dsr.station_id = ? OR dsr.station_id IS NULL)";
    params.push(filters.stationId);
  }
  sql += " ORDER BY dsr.station_id IS NULL ASC, dsr.sort_order ASC, dsr.id ASC";
  return query(sql, params);
}

/**
 * Replace the stage route of a station (and optional dish).
 * @param {number} tenantId
 * @param {object} target { station_id: number|null, menu_item_id: number|null }
 * @param {Array<number>} stageIds ordered stage ids
 */
async function setStageRoute(tenantId, target, stageIds, createdBy) {
  const { withTransaction } = db();
  const stationId = target.station_id ? Number(target.station_id) : null;
  const menuItemId = target.menu_item_id ? Number(target.menu_item_id) : null;
  const list = (Array.isArray(stageIds) ? stageIds : []).map(Number).filter(Boolean);

  return withTransaction(async (conn) => {
    if (stationId) {
      const [stations] = await conn.query(
        `SELECT id FROM kitchen_stations WHERE id = ? AND tenant_id = ?`,
        [stationId, tenantId]
      );
      if (!stations.length) throw AppError.badRequest("STATION_NOT_FOUND", "Kitchen station not found");
    }
    if (list.length) {
      const [stages] = await conn.query(
        `SELECT id FROM prep_stages WHERE tenant_id = ? AND id IN (${list.map(() => "?").join(",")})`,
        [tenantId, ...list]
      );
      if (stages.length !== new Set(list).size) {
        throw AppError.badRequest("STAGE_NOT_FOUND", "One or more stages do not exist");
      }
    }

    await conn.query(
      `DELETE FROM dish_stage_routes
        WHERE tenant_id = ?
          AND station_id <=> ?
          AND menu_item_id <=> ?`,
      [tenantId, stationId, menuItemId]
    );

    let order = 100;
    for (const stageId of list) {
      await conn.query(
        `INSERT INTO dish_stage_routes
           (tenant_id, station_id, menu_item_id, prep_stage_id, sort_order, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [tenantId, stationId, menuItemId, stageId, order, createdBy || null]
      );
      order += 10;
    }

    const [rows] = await conn.query(
      `SELECT id, station_id, menu_item_id, prep_stage_id, sort_order
         FROM dish_stage_routes
        WHERE tenant_id = ? AND station_id <=> ? AND menu_item_id <=> ?
        ORDER BY sort_order ASC`,
      [tenantId, stationId, menuItemId]
    );
    return rows;
  });
}

/**
 * Ordered active stages for a station (and optional dish), DB aware.
 * @param {number} tenantId
 * @param {number} stationId
 * @param {number|null} [menuItemId]
 * @param {object} [executor] transaction connection
 * @returns {Promise<Array<object>>} [] when the station has no stage route
 */
async function resolveStagesForStation(tenantId, stationId, menuItemId, executor) {
  const runner = executor || db();
  const result = await runner.query(
    `SELECT dsr.prep_stage_id, dsr.sort_order, dsr.menu_item_id, dsr.station_id,
            ps.id, ps.name, ps.code, ps.color, ps.warn_minutes, ps.is_active
       FROM dish_stage_routes dsr
       JOIN prep_stages ps ON ps.id = dsr.prep_stage_id AND ps.tenant_id = dsr.tenant_id
      WHERE dsr.tenant_id = ? AND (dsr.station_id = ? OR dsr.station_id IS NULL)
        AND ps.is_active = 1
      ORDER BY dsr.sort_order ASC, dsr.id ASC`,
    [tenantId, stationId]
  );
  const rows = Array.isArray(result) && Array.isArray(result[0]) && result.length === 2 ? result[0] : result;
  const route = resolveRouteForStation(rows, stationId, menuItemId);
  return route.map((row) => ({
    id: Number(row.prep_stage_id ?? row.id),
    name: row.name,
    code: row.code,
    color: row.color,
    warn_minutes: Number(row.warn_minutes) || 0,
  }));
}

/* -------------------------------------------------------------------------- *
 * Per-item stage state
 * -------------------------------------------------------------------------- */

/**
 * Seed `kot_item_stages` for freshly fired batches. Called from the KOT fire
 * path; a station without a stage route gets no rows (feature stays opt-in).
 * @param {number} tenantId
 * @param {Array<{id: number, station_id: number, items?: Array<{order_item_id: number}>}>} batches
 */
async function seedBatchStages(tenantId, batches) {
  const { withTransaction } = db();
  const list = Array.isArray(batches) ? batches : [];
  if (!list.length) return [];

  return withTransaction(async (conn) => {
    const seeded = [];
    for (const batch of list) {
      const [itemRows] = await conn.query(
        `SELECT id, order_item_id, menu_item_id FROM kot_batch_items
          WHERE tenant_id = ? AND batch_id = ? ORDER BY id ASC`,
        [tenantId, batch.id]
      );
      if (!itemRows.length) continue;

      // Per-dish routes win over the station route; resolve per distinct dish.
      const stagesByDish = new Map();
      const stagesFor = async (menuItemId) => {
        const key = menuItemId === null || menuItemId === undefined ? "null" : Number(menuItemId);
        if (!stagesByDish.has(key)) {
          stagesByDish.set(
            key,
            await resolveStagesForStation(tenantId, batch.station_id, menuItemId, conn).catch(() => [])
          );
        }
        return stagesByDish.get(key);
      };

      for (const item of itemRows) {
        const stages = await stagesFor(item.menu_item_id ?? null);
        const rows = initialStageRows(stages, new Date());
        if (!rows.length) continue;
        for (const row of rows) {
          await conn.query(
            `INSERT INTO kot_item_stages
               (tenant_id, batch_id, batch_item_id, order_item_id, prep_stage_id, status, started_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              tenantId,
              batch.id,
              item.id,
              item.order_item_id || null,
              row.prep_stage_id,
              row.status,
              row.started_at,
            ]
          );
        }
        if (rows.length) {
          seeded.push({ batch_id: batch.id, batch_item_id: item.id, stages: rows.length });
        }
      }
    }
    return seeded;
  });
}

/**
 * Advance (or skip) the active stage of one KOT batch item.
 * @param {number} tenantId
 * @param {number} batchItemId kot_batch_items.id
 * @param {object} [options] { actor, skip: boolean, force: boolean }
 */
async function advanceBatchItemStage(tenantId, batchItemId, options = {}) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id, prep_stage_id, status, started_at, completed_at, skipped_by
         FROM kot_item_stages
        WHERE tenant_id = ? AND batch_item_id = ?
        ORDER BY id ASC
        FOR UPDATE`,
      [tenantId, batchItemId]
    );
    if (!rows.length) {
      throw AppError.notFound("STAGE_STATE_NOT_FOUND", "This ticket item has no prep stages");
    }

    const active = activeStageRow(rows);
    if (!active) {
      throw AppError.conflict("STAGE_FLOW_COMPLETE", "Every stage of this item is already completed");
    }

    const result = options.skip ? skipStageRows(rows, options.actor, new Date()) : advanceStageRows(rows, new Date());
    if (!result.advanced) {
      throw AppError.conflict("STAGE_FLOW_COMPLETE", "Nothing to advance");
    }

    for (const row of result.rows) {
      await conn.query(
        `UPDATE kot_item_stages
            SET status = ?, started_at = COALESCE(started_at, ?), completed_at = ?, skipped_by = ?
          WHERE id = ? AND tenant_id = ?`,
        [row.status, row.started_at, row.completed_at, row.skipped_by, row.id, tenantId]
      );
    }

    return {
      batch_item_id: Number(batchItemId),
      previous_stage_id: result.previousStageId,
      current_stage_id: result.currentStageId,
      completed: result.completed,
      skipped: !!options.skip,
      stages: result.rows,
    };
  });
}

/**
 * Stage rows of one batch (joined with the stage definitions).
 */
async function listBatchStages(tenantId, batchId) {
  const { query } = db();
  return query(
    `SELECT kis.id, kis.batch_id, kis.batch_item_id, kis.order_item_id, kis.prep_stage_id,
            kis.status, kis.started_at, kis.completed_at, kis.skipped_by,
            ps.name AS stage_name, ps.code AS stage_code, ps.color AS stage_color,
            ps.sort_order AS stage_sort_order
       FROM kot_item_stages kis
       JOIN prep_stages ps ON ps.id = kis.prep_stage_id AND ps.tenant_id = kis.tenant_id
      WHERE kis.tenant_id = ? AND kis.batch_id = ?
      ORDER BY kis.batch_item_id ASC, ps.sort_order ASC, ps.id ASC`,
    [tenantId, batchId]
  );
}

/**
 * Attach per-item stage state to KDS batches (mutates + returns the batches).
 * Batches without stage rows are left untouched â€” plain-flow tenants see no
 * difference.
 *
 * @param {number} tenantId
 * @param {Array<object>} batches output of kot.service.listBatches
 */
async function attachStageState(tenantId, batches) {
  const list = Array.isArray(batches) ? batches : [];
  if (!list.length) return list;

  const batchIds = list.map((batch) => Number(batch.id));
  const { query } = db();
  const rows = await query(
    `SELECT kis.id, kis.batch_id, kis.batch_item_id, kis.prep_stage_id, kis.status,
            kis.started_at, kis.completed_at,
            ps.name AS stage_name, ps.code AS stage_code, ps.color AS stage_color,
            ps.sort_order AS stage_sort_order
       FROM kot_item_stages kis
       JOIN prep_stages ps ON ps.id = kis.prep_stage_id AND ps.tenant_id = kis.tenant_id
      WHERE kis.tenant_id = ? AND kis.batch_id IN (${batchIds.map(() => "?").join(",")})
      ORDER BY ps.sort_order ASC, ps.id ASC`,
    [tenantId, ...batchIds]
  );
  if (!rows.length) return list;

  const byItem = new Map();
  for (const row of rows) {
    const key = Number(row.batch_item_id);
    if (!byItem.has(key)) byItem.set(key, []);
    byItem.get(key).push(row);
  }

  for (const batch of list) {
    for (const item of batch.items || []) {
      const stages = byItem.get(Number(item.id));
      if (!stages || !stages.length) continue;
      const active = stages.find((stage) => stage.status === "active") || null;
      item.stages = stages;
      item.current_stage_id = active ? Number(active.prep_stage_id) : null;
      item.current_stage = active ? active.stage_name : null;
    }
    const stageSummary = {};
    for (const item of batch.items || []) {
      const active = (item.stages || []).find((stage) => stage.status === "active");
      if (!active) continue;
      const key = Number(active.prep_stage_id);
      stageSummary[key] = (stageSummary[key] || 0) + 1;
    }
    if (Object.keys(stageSummary).length) batch.stage_summary = stageSummary;
  }

  return list;
}

/**
 * Does the tenant use stages at all (any active route)?
 */
async function tenantUsesStages(tenantId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id FROM dish_stage_routes WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );
  return !!row;
}

module.exports = {
  SKIP_STAGE_PERMISSION,
  STAGE_ITEM_STATUSES,
  orderStages,
  resolveRouteForStation,
  initialStageRows,
  activeStageRow,
  advanceStageRows,
  skipStageRows,
  canSkipStage,
  groupTicketsByStage,
  stageTimers,
  listStageTemplates,
  createStageTemplate,
  updateStageTemplate,
  listStages,
  createStage,
  updateStage,
  deactivateStage,
  listStageRoutes,
  setStageRoute,
  resolveStagesForStation,
  seedBatchStages,
  advanceBatchItemStage,
  listBatchStages,
  attachStageState,
  tenantUsesStages,
};

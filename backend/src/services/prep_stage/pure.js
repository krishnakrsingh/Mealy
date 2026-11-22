/**
 * Pure prep-stage helpers (no DB access).
 * Extracted from ../prep_stage.service.js (facade) so the stage ordering /
 * routing / advancement rules stay unit-testable without MySQL. The facade
 * keeps every DB query; the export surface stays identical.
 */

const { PERMISSIONS } = require("../../config/permissions.config");

// Canonical catalogue code (RBAC-11). The old "KITCHEN_STAGE_SKIP" literal was
// not in the catalogue and could never be granted through the RBAC resolver.
const SKIP_STAGE_PERMISSION = PERMISSIONS.KITCHEN_STAGE_SKIP;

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
 * the dedicated kitchen.stage.skip permission (or are admin).
 *
 * NOTE: this is a pure helper and must NOT be the authorization boundary —
 * tenant JWTs never carry a permissions/scopes claim. The real, database-backed
 * check lives in the skip controller/route (permissionService / authorize).
 * The legacy "KITCHEN_STAGE_SKIP" string is still accepted here only so old
 * callers/tests that pass a permissions list keep working.
 * @param {object|undefined} user req.user
 * @param {object} [stage] optional stage row
 */
function canSkipStage(user, stage) {
  if (!user) return false;
  if (stage && Number(stage.skippable) === 0) return false;
  if (user.role === "admin") return true;
  const perms = user.permissions || user.scopes || [];
  if (Array.isArray(perms)) {
    if (
      perms.includes(SKIP_STAGE_PERMISSION) ||
      perms.includes("KITCHEN_STAGE_SKIP") ||
      perms.includes("*") ||
      perms.includes("kitchen.*") ||
      perms.includes("kitchen.kot.update")
    ) {
      return true;
    }
  }
  return false;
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
};

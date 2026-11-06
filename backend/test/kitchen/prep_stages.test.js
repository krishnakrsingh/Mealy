const test = require("node:test");
const assert = require("node:assert/strict");

const prepStage = require("../../src/services/prep_stage.service");

const {
  orderStages,
  resolveRouteForStation,
  initialStageRows,
  advanceStageRows,
  skipStageRows,
  activeStageRow,
  canSkipStage,
  groupTicketsByStage,
  stageTimers,
} = prepStage;

const STAGES = [
  { id: 1, name: "Grill", sort_order: 100 },
  { id: 2, name: "Garnish", sort_order: 200 },
  { id: 3, name: "Pass", sort_order: 300 },
];

/* -------------------------------------------------------------------------- *
 * Stage routes
 * -------------------------------------------------------------------------- */

test("prep stages: stages are ordered by sort_order", () => {
  const ordered = orderStages([STAGES[2], STAGES[0], STAGES[1]]);
  assert.deepEqual(ordered.map((stage) => stage.id), [1, 2, 3]);
});

test("prep stages: a per-dish route wins over the station route, which wins over the tenant-wide route", () => {
  const routes = [
    { station_id: null, menu_item_id: null, prep_stage_id: 1, sort_order: 100 },
    { station_id: 7, menu_item_id: null, prep_stage_id: 2, sort_order: 100 },
    { station_id: 7, menu_item_id: 55, prep_stage_id: 3, sort_order: 100 },
  ];

  const dish = resolveRouteForStation(routes, 7, 55);
  assert.deepEqual(dish.map((route) => route.prep_stage_id), [3]);

  const station = resolveRouteForStation(routes, 7, null);
  assert.deepEqual(station.map((route) => route.prep_stage_id), [2]);

  const other = resolveRouteForStation(routes, 9, null);
  assert.deepEqual(other.map((route) => route.prep_stage_id), [1]);
});

/* -------------------------------------------------------------------------- *
 * Advancing / skipping
 * -------------------------------------------------------------------------- */

test("prep stages: the first stage starts active", () => {
  const rows = initialStageRows(STAGES);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].status, "active");
  assert.ok(rows[0].started_at);
  assert.equal(rows[1].status, "pending");
  assert.equal(rows[2].status, "pending");
});

test("prep stages: advancing moves active -> done and the next pending -> active", () => {
  let rows = initialStageRows(STAGES);
  let result = advanceStageRows(rows, new Date("2026-10-22T10:00:00Z"));

  assert.equal(result.advanced, true);
  assert.equal(result.completed, false);
  assert.equal(result.previousStageId, 1);
  assert.equal(result.currentStageId, 2);
  assert.equal(result.rows[0].status, "done");
  assert.equal(result.rows[1].status, "active");
  assert.equal(activeStageRow(result.rows).prep_stage_id, 2);

  rows = result.rows;
  result = advanceStageRows(rows, new Date("2026-10-22T10:05:00Z"));
  assert.equal(result.currentStageId, 3);

  rows = result.rows;
  result = advanceStageRows(rows, new Date("2026-10-22T10:10:00Z"));
  assert.equal(result.completed, true, "the last advance completes the item");
  assert.equal(result.currentStageId, null);
  assert.equal(activeStageRow(result.rows), null);
});

test("prep stages: skipping marks the stage skipped and records who skipped it", () => {
  const rows = initialStageRows(STAGES);
  const result = skipStageRows(rows, "chef_maria", new Date("2026-10-22T10:00:00Z"));

  assert.equal(result.advanced, true);
  assert.equal(result.rows[0].status, "skipped");
  assert.equal(result.rows[0].skipped_by, "chef_maria");
  assert.equal(result.rows[1].status, "active");
});

test("prep stages: skipping needs the dedicated permission (or admin)", () => {
  assert.equal(canSkipStage({ role: "waiter", scopes: ["ORDERS"] }), false);
  assert.equal(canSkipStage({ role: "kitchen", scopes: ["KITCHEN"] }), false);
  assert.equal(canSkipStage({ role: "kitchen", scopes: ["KITCHEN", "KITCHEN_STAGE_SKIP"] }), true);
  assert.equal(canSkipStage({ role: "admin", scopes: [] }), true);
  assert.equal(canSkipStage(null), false);
});

test("prep stages: an empty flow cannot be advanced", () => {
  const result = advanceStageRows([{ prep_stage_id: 1, status: "done" }]);
  assert.equal(result.advanced, false);
});

/* -------------------------------------------------------------------------- *
 * KDS grouping + timers
 * -------------------------------------------------------------------------- */

test("prep stages: the KDS groups tickets by the stage their items are in", () => {
  const batches = [
    {
      id: 11,
      items: [
        { id: 1, current_stage_id: 1 },
        { id: 2, current_stage_id: 2 },
      ],
    },
    { id: 12, items: [{ id: 3, current_stage_id: 1 }] },
    { id: 13, items: [{ id: 4, current_stage_id: null }] },
  ];

  const board = groupTicketsByStage(batches, STAGES);
  const byStage = new Map(board.map((bucket) => [bucket.stageId, bucket]));

  assert.deepEqual(byStage.get(1).tickets.map((t) => t.id), [11, 12]);
  assert.deepEqual(byStage.get(2).tickets.map((t) => t.id), [11]);
  assert.equal(byStage.get(3).tickets.length, 0);
  assert.deepEqual(board[board.length - 1].tickets.map((t) => t.id), [13], "stageless tickets land in the fallback bucket");
});

test("prep stages: each stage has its own timer", () => {
  const rows = [
    { prep_stage_id: 1, status: "done", started_at: "2026-10-22T10:00:00Z", completed_at: "2026-10-22T10:02:00Z" },
    { prep_stage_id: 2, status: "active", started_at: "2026-10-22T10:02:00Z" },
    { prep_stage_id: 3, status: "pending" },
  ];
  const timers = stageTimers(rows, STAGES, new Date("2026-10-22T10:04:00Z"));

  assert.equal(timers[0].seconds, 120);
  assert.equal(timers[0].name, "Grill");
  assert.equal(timers[1].seconds, 120, "active stage counts up to now");
  assert.equal(timers[2].seconds, null, "pending stage has no timer");
});

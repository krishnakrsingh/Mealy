/**
 * The branch -> cloud master sync: cursor bookkeeping and paged backfill.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createMemoryAdapter } = require("./_memory-adapter");
const {
  createBranchSyncService,
  normalizeBranchChange,
  paginateChanges,
  mergeBranchCursor,
  BRANCH_TABLES,
} = require("../../src/services/branch_sync.service");

const TENANT_ID = 7;
const BRANCH_ID = 1;

/**
 * A service over a fresh in-memory adapter.
 */
function build() {
  const adapter = createMemoryAdapter({
    branches: new Map([
      [1, { id: 1, name: "Main Street", code: "MAIN" }],
      [2, { id: 2, name: "Airport", code: "AIR" }],
    ]),
  });
  return { adapter, service: createBranchSyncService(adapter) };
}

/**
 * A master-data change.
 * @param {string} table
 * @param {string} recordId
 * @param {object} [extra]
 */
function change(table, recordId, extra = {}) {
  return {
    table,
    record_id: recordId,
    operation: "updated",
    payload: { title: `Item ${recordId}` },
    ...extra,
  };
}

test("a branch change is normalised", () => {
  const normalized = normalizeBranchChange({
    table_name: "menu_items",
    recordId: 42,
    operation: "CREATED",
    data: { title: "Paneer Tikka" },
  });

  assert.equal(normalized.table, "menu_items");
  assert.equal(normalized.record_id, "42");
  assert.equal(normalized.operation, "created");
  assert.deepEqual(normalized.payload, { title: "Paneer Tikka" });
});

test("an unknown operation falls back to updated", () => {
  const normalized = normalizeBranchChange({ table: "menu_items", record_id: "1", operation: "drop" });
  assert.equal(normalized.operation, "updated");
});

test("the cursor of a branch only moves forward", () => {
  assert.equal(mergeBranchCursor(10, 4), 10);
  assert.equal(mergeBranchCursor(10, 40), 40);
});

test("a branch uploads its master changes and gets a cursor per table", async () => {
  const { service } = build();

  const result = await service.push(TENANT_ID, {
    branch_id: BRANCH_ID,
    changes: [
      change("menu_items", "10", { source_cursor: 1 }),
      change("menu_items", "11", { source_cursor: 2 }),
      change("categories", "3", { source_cursor: 3 }),
    ],
  });

  assert.equal(result.accepted.length, 3);
  assert.deepEqual(result.rejected, []);
  assert.equal(result.cursors.menu_items, 2);
  assert.equal(result.cursors.categories, 3);
});

test("a branch may not push a table that is not master data", async () => {
  const { service } = build();

  const result = await service.push(TENANT_ID, {
    branch_id: BRANCH_ID,
    changes: [change("payments", "7")],
  });

  assert.equal(result.accepted.length, 0);
  assert.equal(result.rejected[0].code, "UNKNOWN_TABLE");
});

test("a branch that does not exist is refused", async () => {
  const { service } = build();

  await assert.rejects(
    () => service.push(TENANT_ID, { branch_id: 99, changes: [change("menu_items", "1")] }),
    (error) => {
      assert.equal(error.code, "BRANCH_NOT_FOUND");
      return true;
    }
  );
});

test("a retried upload does not duplicate a change", async () => {
  const { service, adapter } = build();

  const payload = {
    branch_id: BRANCH_ID,
    changes: [change("menu_items", "10", { source_cursor: 1 })],
  };

  await service.push(TENANT_ID, payload);
  const replay = await service.push(TENANT_ID, payload);

  assert.equal(replay.accepted[0].replayed, true);
  const stored = adapter.state.branchChanges.get(`${BRANCH_ID}:menu_items`);
  assert.equal(stored.length, 1);
});

test("the backfill is paged and resumable", async () => {
  const { service } = build();

  await service.push(TENANT_ID, {
    branch_id: BRANCH_ID,
    changes: [
      change("menu_items", "1"),
      change("menu_items", "2"),
      change("menu_items", "3"),
      change("menu_items", "4"),
      change("menu_items", "5"),
    ],
  });

  const first = await service.pull(TENANT_ID, {
    branch_id: BRANCH_ID,
    table: "menu_items",
    limit: 2,
  });

  assert.equal(first.changes.length, 2);
  assert.equal(first.has_more, true);
  assert.equal(first.cursor, 2);

  const second = await service.pull(TENANT_ID, {
    branch_id: BRANCH_ID,
    table: "menu_items",
    cursor: first.cursor,
    limit: 2,
  });

  assert.equal(second.changes.length, 2);
  assert.equal(second.cursor, 4);

  const last = await service.pull(TENANT_ID, {
    branch_id: BRANCH_ID,
    table: "menu_items",
    cursor: second.cursor,
    limit: 2,
  });

  assert.equal(last.changes.length, 1);
  assert.equal(last.has_more, false);
  assert.equal(last.cursor, 5);
  assert.equal(last.high_watermark, 5);
});

test("the backfill of one table does not leak the changes of another", async () => {
  const { service } = build();

  await service.push(TENANT_ID, {
    branch_id: BRANCH_ID,
    changes: [change("menu_items", "1"), change("categories", "2")],
  });

  const menu = await service.pull(TENANT_ID, {
    branch_id: BRANCH_ID,
    table: "menu_items",
  });
  const categories = await service.pull(TENANT_ID, {
    branch_id: BRANCH_ID,
    table: "categories",
  });

  assert.equal(menu.changes.length, 1);
  assert.equal(menu.changes[0].record_id, "1");
  assert.equal(categories.changes.length, 1);
  assert.equal(categories.changes[0].record_id, "2");
});

test("the cursor status of a branch lists every master table", async () => {
  const { service } = build();

  await service.push(TENANT_ID, {
    branch_id: BRANCH_ID,
    changes: [change("menu_items", "1")],
  });

  const status = await service.status(TENANT_ID, { branch_id: BRANCH_ID });

  assert.equal(status.branch.code, "MAIN");
  assert.deepEqual(status.tables, [...BRANCH_TABLES]);
  assert.equal(status.cursors.menu_items, 1);
  assert.equal(status.cursors.categories, 0);
});

test("the pagination helper never returns more than the limit", () => {
  const changes = [1, 2, 3, 4, 5].map((cursor) => ({ cursor }));

  const page = paginateChanges(changes, 1, 2);

  assert.equal(page.changes.length, 2);
  assert.equal(page.cursor, 3);
  assert.equal(page.has_more, true);
});

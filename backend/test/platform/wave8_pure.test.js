/**
 * Wave 8 facade splits: central_kitchen / chart_of_accounts / reservation_v2 /
 * prep_stage / integration / aggregator / ai_provider / security_anomaly.
 *
 * Each facade keeps an identical export surface after the pure helpers were
 * moved into `<name>/pure.js`, and the pure helpers behave exactly as before.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const facades = {
  central_kitchen: require("../../src/services/central_kitchen.service"),
  chart_of_accounts: require("../../src/services/chart_of_accounts.service"),
  reservation_v2: require("../../src/services/reservation_v2.service"),
  prep_stage: require("../../src/services/prep_stage.service"),
  integration: require("../../src/services/integration.service"),
  aggregator: require("../../src/services/aggregator.service"),
  ai_provider: require("../../src/services/ai_provider.service"),
  security_anomaly: require("../../src/services/security_anomaly.service"),
};

test("every Wave 8 facade keeps its export surface", () => {
  const expected = {
    central_kitchen: [
      "CK_BATCH_STATUSES",
      "CK_BATCH_TRANSITIONS",
      "CK_TRANSFER_STATUSES",
      "canTransitionCkBatch",
      "assertCkBatchTransition",
      "assertCkTransferTransition",
      "assertDispatchDestinations",
      "matchReceiveScan",
      "createCentralBatchDB",
      "getCentralBatchDB",
      "listCentralBatchesDB",
      "transitionCentralBatchDB",
      "dispatchCentralBatchDB",
      "getCentralDispatchDB",
      "listCentralDispatchesDB",
      "receiveCentralDispatchDB",
    ],
    chart_of_accounts: [
      "ROOT_TYPES",
      "ACCOUNT_TYPES",
      "ACCOUNT_TYPES_BY_ROOT",
      "DEFAULT_CHART_OF_ACCOUNTS",
      "isKnownAccountType",
      "rootTypeOf",
      "buildAccountTree",
      "flattenAccountTree",
      "isPostableAccount",
      "assertPostableAccount",
      "indexBySystemKey",
      "formatAmount",
      "listAccountsDB",
      "getAccountDB",
      "getAccountTreeDB",
      "getAccountBySystemKeyDB",
      "getSystemKeyIndexDB",
      "createAccountDB",
      "updateAccountDB",
      "deleteAccountDB",
      "seedDefaultChartOfAccounts",
    ],
    reservation_v2: [
      "RESERVATION_STATUSES",
      "RESERVATION_TRANSITIONS",
      "REMINDER_WINDOWS",
      "canTransitionReservation",
      "normalizeDate",
      "normalizeTime",
      "generatePublicToken",
      "generateUniqueCode",
      "publicReservation",
      "staffReservation",
      "getReservation",
      "createReservation",
      "updateReservation",
      "changeStatus",
      "confirmReservation",
      "seatReservation",
      "completeReservation",
      "cancelReservation",
      "markNoShow",
      "listReservations",
      "getCalendar",
      "searchReservations",
      "getReservationByToken",
      "cancelReservationByToken",
      "findDueReminders",
      "sendReminder",
      "runReminderSweep",
      "registerReminderJob",
    ],
    prep_stage: [
      "SKIP_STAGE_PERMISSION",
      "STAGE_ITEM_STATUSES",
      "orderStages",
      "resolveRouteForStation",
      "initialStageRows",
      "activeStageRow",
      "advanceStageRows",
      "skipStageRows",
      "canSkipStage",
      "groupTicketsByStage",
      "stageTimers",
      "listStageTemplates",
      "createStageTemplate",
      "updateStageTemplate",
      "listStages",
      "createStage",
      "updateStage",
      "deactivateStage",
      "listStageRoutes",
      "setStageRoute",
      "resolveStagesForStation",
      "seedBatchStages",
      "advanceBatchItemStage",
      "listBatchStages",
      "attachStageState",
      "tenantUsesStages",
    ],
    integration: [
      "INTEGRATION_REGISTRY",
      "REGISTRY_BY_ID",
      "PROVIDER_RUNNERS",
      "signWebhookPayload",
      "tableToCsv",
      "listIntegrations",
      "getIntegration",
      "getStatus",
      "isConfigured",
      "enableIntegration",
      "disableIntegration",
      "updateConfig",
      "readSecrets",
      "saveSecrets",
      "runIntegration",
      "listRuns",
    ],
    aggregator: [
      "PROVIDERS",
      "DEFAULT_TOLERANCE_SECONDS",
      "computeWebhookSignature",
      "isTimestampFresh",
      "verifyWebhookSignature",
      "parseAllowlist",
      "ipv4ToInt",
      "isIpAllowed",
      "extractExternalOrderId",
      "extractEventId",
      "normalizeAggregatorPayload",
      "encryptSecret",
      "decryptSecret",
      "generateSecret",
      "listIntegrations",
      "getIntegration",
      "createIntegration",
      "updateIntegration",
      "deleteIntegration",
      "findIntegrationCandidates",
      "resolveOutlet",
      "resolveTenant",
      "resolveMenuItems",
      "ingestWebhook",
      "recordWebhookEvent",
      "listWebhookEvents",
    ],
    ai_provider: [
      "TASKS",
      "DEFAULT_TASK",
      "DEFAULT_TIMEOUT_MS",
      "DEFAULT_MAX_ITERATIONS",
      "ERROR_CODES",
      "FALLBACK_MODEL",
      "hashPrompt",
      "todayKey",
      "monthKey",
      "parseJsonContent",
      "normaliseToolCalls",
      "envConfig",
      "isTenantEnabled",
      "getTenantSettings",
      "updateTenantSettings",
      "getUsageCounters",
      "getQuotaState",
      "assertQuota",
      "assertTenantEnabled",
      "listProfiles",
      "resolveProfile",
      "isConfigured",
      "assertConfigured",
      "chat",
      "chatJson",
      "recordUsage",
      "healthCheck",
    ],
    security_anomaly: [
      "RULES",
      "DEFAULT_THRESHOLDS",
      "SEVERITY",
      "haversineKm",
      "detectImpossibleTravel",
      "detectFailedLoginBurst",
      "detectConcurrentOutletUse",
      "detectLargeRefundByJuniorRole",
      "detectUnusualDiscountUsage",
      "detectNewDeviceLogin",
      "evaluateRules",
      "recordLoginEvent",
      "recordAlerts",
      "scanTenant",
      "scanAllTenants",
      "listAlerts",
      "setAlertStatus",
      "withTransaction",
    ],
  };
  for (const [name, keys] of Object.entries(expected)) {
    assert.deepEqual(Object.keys(facades[name]).sort(), keys.sort(), name);
  }
});

test("pure helpers preserve their behaviour after the split", () => {
  const pure = require("../../src/services/security_anomaly/pure");
  // Same facade object references: the facade re-uses the pure implementation.
  assert.equal(facades.security_anomaly.detectImpossibleTravel, pure.detectImpossibleTravel);
  assert.equal(facades.security_anomaly.haversineKm, pure.haversineKm);
  assert.equal(facades.security_anomaly.evaluateRules, pure.evaluateRules);
  assert.deepEqual(pure.RULES, facades.security_anomaly.RULES);

  const alerts = pure.evaluateRules({
    logins: [
      { username: "a", ip: "1.1.1.1", outcome: "success", lat: 0, lon: 0, at: 0 },
      { username: "a", ip: "2.2.2.2", outcome: "success", lat: 0, lon: 1, at: 60_000 },
    ],
  });
  assert.ok(alerts.some((alert) => alert.ruleCode === pure.RULES.IMPOSSIBLE_TRAVEL));
});

test("prep-stage pure helpers preserve their behaviour", () => {
  const pure = require("../../src/services/prep_stage/pure");
  assert.equal(facades.prep_stage.orderStages, pure.orderStages);

  const stages = [
    { id: 2, sort_order: 1 },
    { id: 1, sort_order: 0 },
  ];
  assert.deepEqual(pure.orderStages(stages).map((s) => s.id), [1, 2]);

  const rows = pure.initialStageRows(stages, new Date(0));
  assert.equal(pure.activeStageRow(rows).prep_stage_id, 1);

  const advanced = pure.advanceStageRows(rows, new Date(1000));
  assert.equal(advanced.advanced, true);
  assert.equal(advanced.completed, false);
  assert.equal(pure.activeStageRow(advanced.rows).prep_stage_id, 2);
});

test("central kitchen pure helpers preserve their behaviour", () => {
  const pure = require("../../src/services/central_kitchen/pure");
  assert.equal(facades.central_kitchen.canTransitionCkBatch, pure.canTransitionCkBatch);
  assert.equal(pure.canTransitionCkBatch("draft", "ready"), true);
  assert.equal(pure.canTransitionCkBatch("completed", "draft"), false);
  assert.throws(() => pure.assertCkTransferTransition("received", "pending"));
});

test("chart of accounts pure helpers preserve their behaviour", () => {
  const pure = require("../../src/services/chart_of_accounts/pure");
  assert.equal(facades.chart_of_accounts.buildAccountTree, pure.buildAccountTree);
  assert.equal(pure.isKnownAccountType("asset"), true);
  assert.equal(pure.rootTypeOf("tax"), "Expense");
  assert.equal(pure.isPostableAccount({ is_group: 0, is_postable: 1, is_active: 1 }), true);
  assert.equal(pure.isPostableAccount({ is_group: 1, is_postable: 1, is_active: 1 }), false);
  const tree = pure.buildAccountTree([
    { id: 1, code: "1000", parent_id: null },
    { id: 2, code: "1100", parent_id: 1 },
  ]);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].children.length, 1);
});

test("reservation pure helpers preserve their behaviour", () => {
  const pure = require("../../src/services/reservation_v2/pure");
  assert.equal(facades.reservation_v2.normalizeDate, pure.normalizeDate);
  assert.equal(pure.normalizeDate("2026-11-09"), "2026-11-09");
  assert.equal(pure.normalizeTime("9:05"), "09:05:00");
  assert.equal(pure.canTransitionReservation("pending", "confirmed"), true);
  assert.equal(pure.canTransitionReservation("completed", "pending"), false);
  assert.match(pure.generatePublicToken(), /^res_[0-9a-f]{36}$/);
});

test("integration pure helpers preserve their behaviour", () => {
  const pure = require("../../src/services/integration/pure");
  assert.equal(facades.integration.tableToCsv, pure.tableToCsv);
  assert.equal(pure.tableToCsv({ columns: [{ key: "a", label: "A" }], rows: [{ a: 1 }] }), "A\n1");
  assert.equal(pure.parseJson('{"x":1}').x, 1);
  assert.equal(pure.parseJson("{bad"), null);
  assert.match(pure.signWebhookPayload("s3cr3t", "body", 42), /^[0-9a-f]{64}$/);
});

test("aggregator pure helpers preserve their behaviour", () => {
  const pure = require("../../src/services/aggregator/pure");
  assert.equal(facades.aggregator.verifyWebhookSignature, pure.verifyWebhookSignature);

  const now = 1_700_000_000_000;
  const timestamp = Math.floor(now / 1000);
  const signature = pure.computeWebhookSignature({ secret: "shh", timestamp, body: "{}" });
  const verdict = pure.verifyWebhookSignature({ secret: "shh", timestamp, body: "{}", signature, nowMs: now });
  assert.equal(verdict.valid, true);

  assert.equal(pure.isIpAllowed("10.0.0.1", "10.0.0.0/8"), true);
  assert.equal(pure.isIpAllowed("10.0.0.1", "192.168.0.0/16"), false);
  assert.equal(pure.extractExternalOrderId({ order: { id: "Z-1" } }), "Z-1");
});

test("ai provider pure helpers preserve their behaviour", () => {
  const pure = require("../../src/services/ai_provider/pure");
  assert.equal(facades.ai_provider.parseJsonContent, pure.parseJsonContent);
  assert.deepEqual(pure.parseJsonContent('```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(pure.normaliseToolCalls([{ id: "1", function: { name: "x", arguments: '{"k":2}' } }])[0].arguments.k, 2);
  assert.equal(pure.hashPrompt("hi").length, 64);
  assert.match(pure.todayKey(new Date(2026, 10, 9)), /^2026-11-09$/);
});

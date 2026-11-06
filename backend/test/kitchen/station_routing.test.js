const test = require("node:test");
const assert = require("node:assert/strict");

const stationService = require("../../src/services/station.service");

const { resolveItemStations, groupItemsByStation } = stationService;

test("station routing: an explicit route wins over the default station", () => {
  const routed = resolveItemStations(
    [{ id: 11, menuItemId: 100 }],
    {
      routesByItem: { 100: [{ stationId: 3, priority: 10, prepSeconds: 300 }] },
      defaultFoodStation: { id: 1 },
      defaultBarStation: { id: 2 },
    }
  );

  assert.equal(routed[0].stations.length, 1);
  assert.equal(routed[0].stations[0].stationId, 3);
  assert.equal(routed[0].stations[0].fallback, false);
  assert.equal(routed[0].stations[0].prepSeconds, 300);
});

test("station routing: a dish without a route falls back to the food default", () => {
  const routed = resolveItemStations(
    [{ id: 11, menuItemId: 100, isBeverage: false }],
    { routesByItem: {}, defaultFoodStation: { id: 1 }, defaultBarStation: { id: 2 } }
  );

  assert.equal(routed[0].stations[0].stationId, 1);
  assert.equal(routed[0].stations[0].fallback, true);
});

test("station routing: a beverage falls back to the bar default", () => {
  const routed = resolveItemStations(
    [{ id: 12, menuItemId: 101, isBeverage: true }],
    { routesByItem: {}, defaultFoodStation: { id: 1 }, defaultBarStation: { id: 2 } }
  );

  assert.equal(routed[0].stations[0].stationId, 2);
});

test("station routing: no default station means the dish is unrouted", () => {
  const routed = resolveItemStations(
    [{ id: 13, menuItemId: 102 }],
    { routesByItem: {}, defaultFoodStation: null, defaultBarStation: null }
  );

  assert.deepEqual(routed[0].stations, []);
});

test("station routing: routes are ordered by priority", () => {
  const routed = resolveItemStations(
    [{ id: 14, menuItemId: 103 }],
    {
      routesByItem: {
        103: [
          { stationId: 9, priority: 50, prepSeconds: 120 },
          { stationId: 4, priority: 10, prepSeconds: 600 },
        ],
      },
    }
  );

  assert.deepEqual(
    routed[0].stations.map((station) => station.stationId),
    [4, 9]
  );
});

test("station routing: one dish can be split over two stations", () => {
  const routed = resolveItemStations(
    [{ id: 15, menuItemId: 104 }],
    {
      routesByItem: {
        104: [
          { stationId: 1, priority: 10, prepSeconds: null },
          { stationId: 2, priority: 20, prepSeconds: null },
        ],
      },
    }
  );

  assert.equal(routed[0].stations.length, 2);
});

test("station routing: items are grouped into one batch per station", () => {
  const items = [
    { id: 1, menuItemId: 100, quantity: 2 },
    { id: 2, menuItemId: 101, quantity: 1 },
    { id: 3, menuItemId: 102, quantity: 1 },
  ];

  const routed = resolveItemStations(items, {
    routesByItem: {
      100: [{ stationId: 1, priority: 10, prepSeconds: 300 }],
      101: [{ stationId: 2, priority: 10, prepSeconds: 60 }],
      102: [{ stationId: 1, priority: 10, prepSeconds: 120 }],
    },
  });

  const groups = groupItemsByStation(items, routed);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].stationId, 1);
  assert.deepEqual(groups[0].items.map((item) => item.id), [1, 3]);
  assert.equal(groups[0].prepSecondsTotal, 300 * 2 + 120 * 1);
  assert.equal(groups[1].stationId, 2);
  assert.deepEqual(groups[1].items.map((item) => item.id), [2]);
  assert.equal(groups[1].prepSecondsTotal, 60);
});

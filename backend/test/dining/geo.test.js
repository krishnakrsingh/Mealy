/**
 * Delivery zone geometry (pure module, no database).
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");

const geo = require("../../src/services/geo.service");

test("the haversine distance of two known cities is close to the real one", () => {
  const delhi = { lat: 28.6139, lng: 77.209 };
  const mumbai = { lat: 19.076, lng: 72.8777 };

  const distance = geo.haversineDistanceMeters(delhi, mumbai);

  assert.ok(distance > 1_100_000, `expected > 1100 km, got ${distance}`);
  assert.ok(distance < 1_250_000, `expected < 1250 km, got ${distance}`);
});

test("one degree of longitude at the equator is about 111 km", () => {
  const distance = geo.haversineDistanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });

  assert.ok(distance > 111_000 && distance < 111_500, `got ${distance}`);
});

test("the distance of a point with itself is zero", () => {
  assert.equal(geo.haversineDistanceMeters({ lat: 12.5, lng: 77.5 }, { lat: 12.5, lng: 77.5 }), 0);
});

test("a point inside a square polygon is detected", () => {
  const square = [
    { lat: 0, lng: 0 },
    { lat: 0, lng: 10 },
    { lat: 10, lng: 10 },
    { lat: 10, lng: 0 },
  ];

  assert.equal(geo.isPointInPolygon({ lat: 5, lng: 5 }, square), true);
  assert.equal(geo.isPointInPolygon({ lat: 5, lng: 15 }, square), false);
  assert.equal(geo.isPointInPolygon({ lat: -1, lng: 5 }, square), false);
});

test("a polygon accepts the [lat, lng] array form", () => {
  const square = [
    [0, 0],
    [0, 10],
    [10, 10],
    [10, 0],
  ];

  assert.equal(geo.isPointInPolygon({ lat: 1, lng: 1 }, square), true);
  assert.equal(geo.isPointInPolygon({ lat: 11, lng: 1 }, square), false);
});

test("a polygon with fewer than three points never contains a point", () => {
  assert.equal(geo.isPointInPolygon({ lat: 1, lng: 1 }, [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }]), false);
});

test("a point on the edge of a polygon counts as inside", () => {
  const square = [
    { lat: 0, lng: 0 },
    { lat: 0, lng: 10 },
    { lat: 10, lng: 10 },
    { lat: 10, lng: 0 },
  ];

  assert.equal(geo.isPointInPolygon({ lat: 0, lng: 5 }, square), true);
});

test("a rectangle contains the points between its corners", () => {
  const rectangle = { north: 20, south: 10, east: 80, west: 70 };

  assert.equal(geo.isPointInRectangle({ lat: 15, lng: 75 }, rectangle), true);
  assert.equal(geo.isPointInRectangle({ lat: 25, lng: 75 }, rectangle), false);
  assert.equal(geo.isPointInRectangle({ lat: 15, lng: 65 }, rectangle), false);
});

test("a rectangle accepts two opposite corners", () => {
  const rectangle = [
    [10, 70],
    [20, 80],
  ];

  assert.equal(geo.isPointInRectangle({ lat: 15, lng: 75 }, rectangle), true);
  assert.equal(geo.isPointInRectangle({ lat: 15, lng: 85 }, rectangle), false);
});

test("a circle contains the points inside its radius", () => {
  const center = { lat: 12.9716, lng: 77.5946 };

  assert.equal(geo.isPointInCircle({ lat: 12.9725, lng: 77.5946 }, center, 1000), true);
  assert.equal(geo.isPointInCircle({ lat: 12.99, lng: 77.5946 }, center, 1000), false);
});

test("a circle without a radius never contains a point", () => {
  assert.equal(geo.isPointInCircle({ lat: 1, lng: 1 }, { lat: 1, lng: 1 }, 0), false);
});

test("the zone geometry is read from the row", () => {
  const zone = {
    zone_type: "circle",
    center_lat: 12.9716,
    center_lng: 77.5946,
    radius_meters: 500,
  };

  const geometry = geo.parseZoneShape(zone);

  assert.equal(geometry.type, "circle");
  assert.equal(geometry.radiusMeters, 500);
  assert.equal(geo.isPointInZone({ lat: 12.972, lng: 77.5946 }, zone), true);
});

test("a polygon zone reads its points from the JSON column", () => {
  const zone = {
    zone_type: "polygon",
    shape_data: JSON.stringify([
      { lat: 0, lng: 0 },
      { lat: 0, lng: 1 },
      { lat: 1, lng: 1 },
      { lat: 1, lng: 0 },
    ]),
  };

  assert.equal(geo.isPointInZone({ lat: 0.5, lng: 0.5 }, zone), true);
  assert.equal(geo.isPointInZone({ lat: 2, lng: 2 }, zone), false);
});

test("the first zone that contains the point is returned", () => {
  const zones = [
    { id: 1, zone_type: "circle", center_lat: 0, center_lng: 0, radius_meters: 100 },
    { id: 2, zone_type: "circle", center_lat: 10, center_lng: 10, radius_meters: 100 },
  ];

  const zone = geo.findZoneForPoint(zones, { lat: 10, lng: 10 });

  assert.equal(zone.id, 2);
});

test("an inactive zone is never selected", () => {
  const zones = [
    { id: 1, is_active: 0, zone_type: "circle", center_lat: 0, center_lng: 0, radius_meters: 100 },
  ];

  assert.equal(geo.findZoneForPoint(zones, { lat: 0, lng: 0 }), null);
});

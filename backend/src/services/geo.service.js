/**
 * Geometry helpers for delivery zones.
 *
 * PURE MODULE — no database, no I/O. Everything here is deterministic so it can
 * be unit tested without MySQL (see test/dining/geo.test.js).
 *
 * Supported zone geometries:
 *   - `circle`    : centre (lat/lng) + radius in metres
 *   - `rectangle` : two opposite corners (or north/south/east/west)
 *   - `polygon`   : an ordered list of points
 */

const EARTH_RADIUS_METERS = 6371008.8;

/**
 * @param {*} degrees
 * @returns {number} radians
 */
function toRadians(degrees) {
  return (Number(degrees) * Math.PI) / 180;
}

/**
 * Read a point from any of the supported shapes.
 * @param {*} point {lat,lng} | {latitude,longitude} | [lat,lng]
 * @returns {{lat:number,lng:number}|null}
 */
function normalizePoint(point) {
  if (point === null || point === undefined) return null;

  if (Array.isArray(point)) {
    const lat = Number(point[0]);
    const lng = Number(point[1]);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  }

  if (typeof point !== "object") return null;

  const lat = Number(point.lat ?? point.latitude ?? point.y);
  const lng = Number(point.lng ?? point.lon ?? point.longitude ?? point.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return { lat, lng };
}

/**
 * Normalise a polygon: accept [{lat,lng}], [[lat,lng]] or {points:[...]}.
 * @param {*} polygon
 * @returns {Array<{lat:number,lng:number}>}
 */
function normalizePolygon(polygon) {
  let source = polygon;
  if (source && typeof source === "object" && !Array.isArray(source)) {
    source = source.points || source.polygon || source.coordinates || source.vertices || null;
  }
  if (!Array.isArray(source)) return [];

  return source.map(normalizePoint).filter(Boolean);
}

/**
 * Normalise a rectangle into {minLat,minLng,maxLat,maxLng}.
 * Accepts {north,south,east,west}, {minLat,...}, [minLat,minLng,maxLat,maxLng],
 * [[lat,lng],[lat,lng]] or {points:[[lat,lng],[lat,lng]]}.
 * @param {*} rect
 * @returns {{minLat:number,minLng:number,maxLat:number,maxLng:number}|null}
 */
function normalizeRectangle(rect) {
  if (!rect) return null;

  if (Array.isArray(rect) && rect.length === 4 && rect.every((n) => Number.isFinite(Number(n)))) {
    const [minLat, minLng, maxLat, maxLng] = rect.map(Number);
    return {
      minLat: Math.min(minLat, maxLat),
      maxLat: Math.max(minLat, maxLat),
      minLng: Math.min(minLng, maxLng),
      maxLng: Math.max(minLng, maxLng),
    };
  }

  let source = rect;
  if (source && typeof source === "object" && !Array.isArray(source)) {
    if (source.points || source.corners) source = source.points || source.corners;
    else if (source.bbox) source = source.bbox;
  }

  if (Array.isArray(source) && source.length === 2) {
    const a = normalizePoint(source[0]);
    const b = normalizePoint(source[1]);
    if (!a || !b) return null;
    return {
      minLat: Math.min(a.lat, b.lat),
      maxLat: Math.max(a.lat, b.lat),
      minLng: Math.min(a.lng, b.lng),
      maxLng: Math.max(a.lng, b.lng),
    };
  }

  if (source && typeof source === "object") {
    const north = Number(source.north ?? source.maxLat);
    const south = Number(source.south ?? source.minLat);
    const east = Number(source.east ?? source.maxLng);
    const west = Number(source.west ?? source.minLng);

    if ([north, south, east, west].every((n) => Number.isFinite(n))) {
      return {
        minLat: Math.min(north, south),
        maxLat: Math.max(north, south),
        minLng: Math.min(east, west),
        maxLng: Math.max(east, west),
      };
    }
  }

  return null;
}

/**
 * Great-circle distance between two points (haversine), in metres.
 * @param {{lat:number,lng:number}} a
 * @param {{lat:number,lng:number}} b
 * @returns {number} metres (0 when the input is unusable)
 */
function haversineDistanceMeters(a, b) {
  const p1 = normalizePoint(a);
  const p2 = normalizePoint(b);
  if (!p1 || !p2) return 0;

  const dLat = toRadians(p2.lat - p1.lat);
  const dLng = toRadians(p2.lng - p1.lng);
  const lat1 = toRadians(p1.lat);
  const lat2 = toRadians(p2.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);

  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ray-casting point-in-polygon test. Points on an edge count as inside.
 * @param {{lat:number,lng:number}} point
 * @param {Array} polygon
 * @returns {boolean}
 */
function isPointInPolygon(point, polygon) {
  const p = normalizePoint(point);
  const pts = normalizePolygon(polygon);
  if (!p || pts.length < 3) return false;

  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const a = pts[i];
    const b = pts[j];

    // On the edge?
    const cross =
      (p.lng - a.lng) * (b.lat - a.lat) - (p.lat - a.lat) * (b.lng - a.lng);
    if (
      Math.abs(cross) < 1e-12 &&
      p.lat >= Math.min(a.lat, b.lat) - 1e-12 &&
      p.lat <= Math.max(a.lat, b.lat) + 1e-12 &&
      p.lng >= Math.min(a.lng, b.lng) - 1e-12 &&
      p.lng <= Math.max(a.lng, b.lng) + 1e-12
    ) {
      return true;
    }

    const intersects =
      a.lat > p.lat !== b.lat > p.lat &&
      p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng;
    if (intersects) inside = !inside;
  }

  return inside;
}

/**
 * Point-in-rectangle test.
 * @param {{lat:number,lng:number}} point
 * @param {*} rect
 * @returns {boolean}
 */
function isPointInRectangle(point, rect) {
  const p = normalizePoint(point);
  const box = normalizeRectangle(rect);
  if (!p || !box) return false;

  return (
    p.lat >= box.minLat &&
    p.lat <= box.maxLat &&
    p.lng >= box.minLng &&
    p.lng <= box.maxLng
  );
}

/**
 * Point-in-circle test (haversine radius).
 * @param {{lat:number,lng:number}} point
 * @param {{lat:number,lng:number}} center
 * @param {number} radiusMeters
 * @returns {boolean}
 */
function isPointInCircle(point, center, radiusMeters) {
  const p = normalizePoint(point);
  const c = normalizePoint(center);
  const radius = Number(radiusMeters);
  if (!p || !c || !Number.isFinite(radius) || radius <= 0) return false;

  return haversineDistanceMeters(p, c) <= radius + 1e-6;
}

/**
 * Read the geometry of a delivery zone row.
 * @param {object} zone {zone_type, shape_data, center_lat, center_lng, radius_meters}
 * @returns {object} normalised geometry
 */
function parseZoneShape(zone) {
  const type = String(zone?.zone_type || "circle").toLowerCase();

  // The JSON column may arrive as a string.
  let shapeData = zone?.shape_data ?? null;
  if (typeof shapeData === "string") {
    try {
      shapeData = JSON.parse(shapeData);
    } catch (error) {
      shapeData = null;
    }
  }

  if (type === "polygon") {
    return { type: "polygon", polygon: normalizePolygon(shapeData) };
  }

  if (type === "rectangle") {
    return { type: "rectangle", rectangle: normalizeRectangle(shapeData) };
  }

  return {
    type: "circle",
    center: {
      lat: Number(zone?.center_lat),
      lng: Number(zone?.center_lng),
    },
    radiusMeters: Number(zone?.radius_meters),
  };
}

/**
 * Is a point inside a delivery zone?
 * @param {{lat:number,lng:number}} point
 * @param {object} zone
 * @returns {boolean}
 */
function isPointInZone(point, zone) {
  if (!zone) return false;
  const geometry = parseZoneShape(zone);

  if (geometry.type === "polygon") return isPointInPolygon(point, geometry.polygon);
  if (geometry.type === "rectangle") return isPointInRectangle(point, geometry.rectangle);
  return isPointInCircle(point, geometry.center, geometry.radiusMeters);
}

/**
 * Find the first active zone that contains the point.
 * @param {Array<object>} zones
 * @param {{lat:number,lng:number}} point
 * @returns {object|null}
 */
function findZoneForPoint(zones, point) {
  if (!Array.isArray(zones) || !zones.length) return null;
  const p = normalizePoint(point);
  if (!p) return null;

  for (const zone of zones) {
    if (zone && zone.is_active === 0) continue;
    if (isPointInZone(p, zone)) return zone;
  }
  return null;
}

module.exports = {
  EARTH_RADIUS_METERS,
  normalizePoint,
  normalizePolygon,
  normalizeRectangle,
  haversineDistanceMeters,
  isPointInPolygon,
  isPointInRectangle,
  isPointInCircle,
  parseZoneShape,
  isPointInZone,
  findZoneForPoint,
};

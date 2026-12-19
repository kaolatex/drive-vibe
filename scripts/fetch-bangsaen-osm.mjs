/**
 * Fetches real OpenStreetMap data for Bangsaen (roads, buildings, coastline, beach, water)
 * via Overpass API, projects coordinates to local 3D meters, computes an optimal
 * beachfront road spawn point, and saves offline-ready JSON to:
 *   public/assets/maps/bangsaen.json
 *
 * Usage:
 *   node scripts/fetch-bangsaen-osm.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'public', 'assets', 'maps', 'bangsaen.json');

// Bounding box derived from the 4 user-provided Bangsaen corner coordinates:
//   [13.261016, 100.913338], [13.287340, 100.891405],
//   [13.262843, 100.935192], [13.296343, 100.947795]
const BBOX = {
  south: 13.261016,
  west: 100.891405,
  north: 13.296343,
  east: 100.947795,
};

// Reference point near Bangsaen Sai 1 beachfront road (หาดบางแสน) for local (0, 0) origin
const ORIGIN_ANCHOR = {
  lat: 13.2832,
  lon: 100.9145,
};

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const DRIVABLE_HIGHWAYS = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'road',
]);

const ROAD_WIDTH_BY_TYPE = {
  motorway: 16,
  trunk: 15,
  primary: 13.5,
  secondary: 11.5,
  tertiary: 9.5,
  unclassified: 7.5,
  residential: 6.5,
  living_street: 5.5,
  service: 4.5,
  road: 6.5,
  motorway_link: 8,
  trunk_link: 8,
  primary_link: 7.5,
  secondary_link: 7,
  tertiary_link: 6.5,
};

const METERS_PER_DEG_LAT = 111320;
const METERS_PER_DEG_LON = METERS_PER_DEG_LAT * Math.cos((ORIGIN_ANCHOR.lat * Math.PI) / 180);

/**
 * Projects geographic (lat, lon) to Three.js right-handed local meters:
 *   +X = East, -Z = North, +Z = South
 */
function project(lat, lon) {
  const x = (lon - ORIGIN_ANCHOR.lon) * METERS_PER_DEG_LON;
  const z = -(lat - ORIGIN_ANCHOR.lat) * METERS_PER_DEG_LAT;
  return [Number(x.toFixed(2)), Number(z.toFixed(2))];
}

function buildOverpassQuery() {
  const box = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
  return `
[out:json][timeout:75];
(
  way["highway"](${box});
  way["building"](${box});
  relation["building"](${box});
  way["building:part"](${box});
  node["amenity"](${box});
  way["amenity"](${box});
  node["shop"](${box});
  way["shop"](${box});
  node["tourism"](${box});
  way["tourism"](${box});
  way["leisure"](${box});
  relation["leisure"](${box});
  way["landuse"~"^(commercial|retail)$"](${box});
  relation["landuse"~"^(commercial|retail)$"](${box});
  way["natural"="coastline"](${box});
  way["natural"="beach"](${box});
  way["natural"="water"](${box});
  relation["natural"="beach"](${box});
  relation["natural"="water"](${box});
);
out body;
>;
out skel qt;
`.trim();
}

async function fetchOverpassJson() {
  const query = buildOverpassQuery();
  const body = `data=${encodeURIComponent(query)}`;
  const errors = [];

  for (const endpoint of OVERPASS_ENDPOINTS) {
    console.log(`Querying Overpass API: ${endpoint} ...`);
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 55000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'DriveVibe-OSM-Builder/1.0',
        },
        body,
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        const msg = `${endpoint} returned HTTP ${res.status}`;
        console.warn(`  Warning: ${msg}`);
        errors.push(msg);
        continue;
      }

      const text = await res.text();
      if (!text.trim().startsWith('{')) {
        const msg = `${endpoint} returned non-JSON payload`;
        console.warn(`  Warning: ${msg}`);
        errors.push(msg);
        continue;
      }

      const json = JSON.parse(text);
      if (!Array.isArray(json.elements) || json.elements.length === 0) {
        const msg = `${endpoint} returned empty elements`;
        console.warn(`  Warning: ${msg}`);
        errors.push(msg);
        continue;
      }

      console.log(`  Success! Received ${json.elements.length} OSM elements.`);
      return json;
    } catch (err) {
      const msg = `${endpoint} failed: ${err instanceof Error ? err.message : String(err)}`;
      console.warn(`  Warning: ${msg}`);
      errors.push(msg);
    }
  }

  throw new Error(`All Overpass endpoints failed:\n - ${errors.join('\n - ')}`);
}

/**
 * Computes a compact oriented bounding box (center x/z, width, depth, angle)
 * aligned to the longest edge of an OSM building polygon for fast InstancedMesh rendering.
 */
function fitBuildingOBB(points, tags) {
  if (points.length < 3) return null;

  // Drop duplicate closing point if present
  const pts =
    points[0][0] === points[points.length - 1][0] &&
    points[0][1] === points[points.length - 1][1]
      ? points.slice(0, -1)
      : points;
  if (pts.length < 3) return null;

  // Find longest edge to align building orientation cleanly with its street
  let bestLenSq = 0;
  let angle = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const lenSq = dx * dx + dz * dz;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      angle = Math.atan2(dz, dx);
    }
  }

  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  let minU = Infinity, maxU = -Infinity;
  let minV = Infinity, maxV = -Infinity;

  for (const [x, z] of pts) {
    const u = x * cos - z * sin;
    const v = x * sin + z * cos;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const w = maxU - minU;
  const d = maxV - minV;
  if (w < 2.0 || d < 2.0 || w > 220 || d > 220) return null;

  const cu = (minU + maxU) * 0.5;
  const cv = (minV + maxV) * 0.5;
  const cosBack = Math.cos(angle);
  const sinBack = Math.sin(angle);
  const cx = cu * cosBack - cv * sinBack;
  const cz = cu * sinBack + cv * cosBack;

  // Estimate realistic height from OSM tags (`height` or `building:levels`)
  let height = 0;
  if (tags.height) {
    const parsed = parseFloat(String(tags.height).replace(/[^\d.]/g, ''));
    if (Number.isFinite(parsed) && parsed >= 2.5 && parsed <= 120) {
      height = parsed;
    }
  }
  if (!height && tags['building:levels']) {
    const levels = parseFloat(String(tags['building:levels']));
    if (Number.isFinite(levels) && levels >= 1 && levels <= 40) {
      height = levels * 3.3;
    }
  }
  if (!height) {
    // Deterministic height variation by footprint area and position
    const area = w * d;
    const hash = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453) % 1;
    if (tags.building === 'hotel' || tags.building === 'apartments' || area > 650) {
      height = 12 + hash * 16;
    } else if (tags.building === 'commercial' || tags.building === 'retail' || area > 220) {
      height = 7.5 + hash * 7.5;
    } else {
      height = 4.2 + hash * 5.2;
    }
  }

  // Infer building category for cohesive coastal facade styling
  const kind =
    tags.tourism === 'hotel' ||
    tags.tourism === 'resort' ||
    tags.tourism === 'guest_house' ||
    tags.building === 'hotel' ||
    tags.building === 'apartments'
      ? 'hotel'
      : tags.shop ||
          tags.amenity === 'restaurant' ||
          tags.amenity === 'cafe' ||
          tags.amenity === 'fast_food' ||
          tags.amenity === 'bar' ||
          tags.amenity === 'pub' ||
          tags.building === 'commercial' ||
          tags.building === 'retail'
        ? 'shop'
        : 'general';

  // Three.js rotation.y = -angle aligns local +X with (cos(angle), sin(angle)) in XZ
  return {
    x: Number(cx.toFixed(2)),
    z: Number(cz.toFixed(2)),
    w: Number(w.toFixed(2)),
    d: Number(d.toFixed(2)),
    h: Number(height.toFixed(2)),
    rotY: Number((-angle).toFixed(4)),
    kind,
  };
}

/**
 * Chains fragmented OSM coastline ways head-to-tail into continuous shorelines.
 */
function chainPolylines(segments) {
  const pool = segments.map((s) => s.slice());
  const chains = [];

  const ptEq = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;

  while (pool.length > 0) {
    let chain = pool.shift();
    let extended = true;
    while (extended) {
      extended = false;
      for (let i = 0; i < pool.length; i++) {
        const seg = pool[i];
        if (ptEq(chain[chain.length - 1], seg[0])) {
          chain = chain.concat(seg.slice(1));
          pool.splice(i, 1);
          extended = true;
          break;
        }
        if (ptEq(chain[0], seg[seg.length - 1])) {
          chain = seg.slice(0, -1).concat(chain);
          pool.splice(i, 1);
          extended = true;
          break;
        }
      }
    }
    chains.push(chain);
  }
  return chains;
}

/**
 * Picks a scenic spawn position & heading directly on the main beachfront road
 * (Bangsaen Sai 1 / secondary or tertiary road nearest the beach anchor).
 */
function findBeachfrontSpawn(roads) {
  let best = null;
  let bestScore = Infinity;

  const preferredTypes = new Set(['secondary', 'tertiary', 'primary', 'unclassified', 'residential']);

  for (const road of roads) {
    if (!preferredTypes.has(road.type) || road.points.length < 2) continue;

    // Prefer Bangsaen Sai 1 (บางแสนสาย 1) or secondary/tertiary coastal road near origin (0, 0)
    const nameLower = (road.name || '').toLowerCase();
    const isBeachRoadName =
      nameLower.includes('บางแสนสาย 1') ||
      nameLower.includes('bang saen sai 1') ||
      nameLower.includes('bangsaen sai 1') ||
      nameLower.includes('เลียบชายหาด');

    const typePenalty =
      isBeachRoadName ? 0 :
      road.type === 'secondary' ? 80 :
      road.type === 'tertiary' ? 140 :
      road.type === 'primary' ? 220 : 350;

    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i];
      const b = road.points[i + 1];
      const mx = (a[0] + b[0]) * 0.5;
      const mz = (a[1] + b[1]) * 0.5;
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (segLen < 8) continue;

      const distToAnchor = Math.hypot(mx, mz);
      const score = distToAnchor + typePenalty;

      if (score < bestScore) {
        bestScore = score;
        // Orient heading along the road segment (Three.js forward is -Z -> (-sin(h), -cos(h)))
        let dx = b[0] - a[0];
        let dz = b[1] - a[1];
        // Face roughly northwest/southeast along beach road (preferring southbound toward Wonnapha)
        if (dz < 0) {
          dx = -dx;
          dz = -dz;
        }
        const heading = Math.atan2(-dx, -dz);
        best = {
          x: Number(mx.toFixed(2)),
          z: Number(mz.toFixed(2)),
          heading: Number(heading.toFixed(4)),
          roadName: road.name || road.type,
        };
      }
    }
  }

  return best ?? { x: 0, z: 0, heading: 0, roadName: 'Origin' };
}

const NON_BUILDING_AMENITIES = new Set([
  'parking',
  'parking_space',
  'parking_entrance',
  'bicycle_parking',
  'motorcycle_parking',
  'bench',
  'waste_basket',
  'recycling',
  'fountain',
  'post_box',
  'atm',
  'vending_machine',
  'drinking_water',
  'telephone',
  'shelter',
  'charging_station',
  'taxi',
  'bus_station',
]);

const NON_BUILDING_TOURISM = new Set([
  'viewpoint',
  'artwork',
  'information',
  'picnic_site',
  'camp_site',
  'attraction',
]);

const GREEN_LEISURE_TYPES = new Set([
  'park',
  'garden',
  'playground',
  'recreation_ground',
  'common',
  'nature_reserve',
  'pitch',
]);

function processOsmData(raw) {
  const nodes = new Map();
  const taggedNodes = [];
  const ways = new Map();
  const relations = [];

  for (const el of raw.elements) {
    if (el.type === 'node') {
      nodes.set(el.id, [el.lat, el.lon]);
      if (el.tags && (el.tags.amenity || el.tags.shop || el.tags.tourism)) {
        taggedNodes.push(el);
      }
    } else if (el.type === 'way') {
      ways.set(el.id, el);
    } else if (el.type === 'relation') {
      relations.push(el);
    }
  }

  const wayToPoints = (way) => {
    const pts = [];
    for (const nid of way.nodes || []) {
      const coord = nodes.get(nid);
      if (coord) pts.push(project(coord[0], coord[1]));
    }
    return pts;
  };

  const roads = [];
  const buildings = [];
  const pois = [];
  const commercialZones = [];
  const leisureZones = [];
  const coastlineSegments = [];
  const beaches = [];
  const waters = [];
  const usedWaterWayIds = new Set();
  const usedZoneWayIds = new Set();

  for (const node of taggedNodes) {
    const tags = node.tags || {};
    let kind = null;
    let tag = '';
    if (tags.tourism && !NON_BUILDING_TOURISM.has(tags.tourism)) {
      kind = 'tourism';
      tag = tags.tourism;
    } else if (tags.shop) {
      kind = 'shop';
      tag = tags.shop;
    } else if (tags.amenity && !NON_BUILDING_AMENITIES.has(tags.amenity)) {
      kind = 'amenity';
      tag = tags.amenity;
    }
    if (!kind) continue;

    const [x, z] = project(node.lat, node.lon);
    pois.push({
      x,
      z,
      kind,
      tag,
      name: tags.name || tags['name:th'] || tags['name:en'] || '',
    });
  }

  for (const way of ways.values()) {
    const tags = way.tags || {};
    const pts = wayToPoints(way);
    if (pts.length < 2) continue;

    if (tags.highway && DRIVABLE_HIGHWAYS.has(tags.highway)) {
      const lanesNum = tags.lanes ? parseInt(String(tags.lanes), 10) : 0;
      const baseWidth = ROAD_WIDTH_BY_TYPE[tags.highway] ?? 6.5;
      const width =
        Number.isFinite(lanesNum) && lanesNum >= 1 && lanesNum <= 8
          ? Math.max(baseWidth * 0.8, lanesNum * 3.4)
          : baseWidth;

      roads.push({
        id: way.id,
        type: tags.highway,
        name: tags.name || tags['name:th'] || tags['name:en'] || '',
        width: Number(width.toFixed(1)),
        oneway: tags.oneway === 'yes' || tags.oneway === '1',
        points: pts,
      });
    }

    const isExplicitBuilding = Boolean(tags.building || tags['building:part']);
    const isVenueBuilding =
      !isExplicitBuilding &&
      !tags.landuse &&
      !tags.leisure &&
      ((tags.shop && pts.length >= 3) ||
        (tags.tourism && !NON_BUILDING_TOURISM.has(tags.tourism) && pts.length >= 3) ||
        (tags.amenity && !NON_BUILDING_AMENITIES.has(tags.amenity) && pts.length >= 3));

    if ((isExplicitBuilding || isVenueBuilding) && pts.length >= 3) {
      const obb = fitBuildingOBB(pts, tags);
      if (obb) buildings.push(obb);
    }

    if ((tags.landuse === 'commercial' || tags.landuse === 'retail') && pts.length >= 3) {
      commercialZones.push(pts);
      usedZoneWayIds.add(way.id);
    }

    if (tags.leisure && GREEN_LEISURE_TYPES.has(tags.leisure) && pts.length >= 3) {
      leisureZones.push(pts);
      usedZoneWayIds.add(way.id);
    }

    if (tags.natural === 'coastline') {
      coastlineSegments.push(pts);
    } else if (tags.natural === 'beach' && pts.length >= 3) {
      beaches.push(pts);
      usedWaterWayIds.add(way.id);
    } else if (tags.natural === 'water' && pts.length >= 3) {
      waters.push(pts);
      usedWaterWayIds.add(way.id);
    }
  }

  // Extract outer polygons from beach/water/building/landuse/leisure multipolygon relations
  for (const rel of relations) {
    const tags = rel.tags || {};
    if (tags.building) {
      const outerSegs = [];
      for (const member of rel.members || []) {
        if (member.type === 'way' && (member.role === 'outer' || member.role === '')) {
          const w = ways.get(member.ref);
          if (!w) continue;
          const pts = wayToPoints(w);
          if (pts.length >= 2) outerSegs.push(pts);
        }
      }
      const chained = chainPolylines(outerSegs);
      for (const poly of chained) {
        if (poly.length >= 3) {
          const obb = fitBuildingOBB(poly, tags);
          if (obb) buildings.push(obb);
        }
      }
      continue;
    }

    const targetList =
      tags.natural === 'beach'
        ? beaches
        : tags.natural === 'water'
          ? waters
          : tags.landuse === 'commercial' || tags.landuse === 'retail'
            ? commercialZones
            : tags.leisure && GREEN_LEISURE_TYPES.has(tags.leisure)
              ? leisureZones
              : null;
    if (!targetList) continue;

    const isZone = targetList === commercialZones || targetList === leisureZones;
    const outerSegs = [];
    for (const member of rel.members || []) {
      if (member.type === 'way' && (member.role === 'outer' || member.role === '')) {
        if (isZone ? usedZoneWayIds.has(member.ref) : usedWaterWayIds.has(member.ref)) continue;
        const w = ways.get(member.ref);
        if (!w) continue;
        const pts = wayToPoints(w);
        if (pts.length >= 2) outerSegs.push(pts);
      }
    }
    const chained = chainPolylines(outerSegs);
    for (const poly of chained) {
      if (poly.length >= 3) targetList.push(poly);
    }
  }

  const coastlines = chainPolylines(coastlineSegments);
  const spawn = findBeachfrontSpawn(roads);

  const boundsMin = project(BBOX.north, BBOX.west); // (minX, minZ)
  const boundsMax = project(BBOX.south, BBOX.east); // (maxX, maxZ)

  return {
    meta: {
      name: 'Bangsaen Beach, Chonburi (OSM)',
      fetchedAt: new Date().toISOString(),
      bbox: BBOX,
      origin: ORIGIN_ANCHOR,
      bounds: {
        minX: boundsMin[0],
        maxX: boundsMax[0],
        minZ: boundsMin[1],
        maxZ: boundsMax[1],
      },
      spawn,
      counts: {
        roads: roads.length,
        buildings: buildings.length,
        pois: pois.length,
        commercialZones: commercialZones.length,
        leisureZones: leisureZones.length,
        coastlines: coastlines.length,
        beaches: beaches.length,
        waters: waters.length,
      },
    },
    roads,
    buildings,
    pois,
    zones: {
      commercial: commercialZones,
      leisure: leisureZones,
    },
    coastlines,
    beaches,
    waters,
  };
}

async function main() {
  const raw = await fetchOverpassJson();
  const mapData = processOsmData(raw);

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(mapData));

  const sizeKB = (fs.statSync(OUTPUT_PATH).size / 1024).toFixed(1);
  console.log('\n=== BANGSAEN OSM MAP SAVED ===');
  console.log(`Path:   ${OUTPUT_PATH} (${sizeKB} KB)`);
  console.log(`Counts:`, mapData.meta.counts);
  console.log(`Bounds:`, mapData.meta.bounds);
  console.log(`Spawn: `, mapData.meta.spawn);
}

main().catch((err) => {
  console.error('\nFailed to fetch Bangsaen OSM data:', err.message);
  process.exit(1);
});

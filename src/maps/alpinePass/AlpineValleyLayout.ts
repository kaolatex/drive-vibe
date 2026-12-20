import * as THREE from 'three';
import type { OsmMapData } from '../../world/OsmMapBuilder';
import {
  clamp01,
  domainWarpedRidgedFbm,
  fbm2D,
  lerp,
  signedNoise2D,
  smootherstep,
  smoothstep,
} from './noise';
import {
  ALPINE_VALLEY_CONFIG,
  type AlpineLobbyPoses,
  type AlpineZone,
  type RoadSample,
} from './types';

/**
 * 2D planform waypoints `[x, z, zone]` for the ~5.5 km Grand Scenic Alpine Loop.
 * Elevation `y` is derived directly from the smoothed natural mountain & meadow terrain
 * so the road sits naturally ON the green chalet hillsides & mountain benches with ZERO
 * artificial grey viaduct/dike walls underneath!
 */
const GRAND_LOOP_WAYPOINTS_XZ: readonly [number, number, AlpineZone][] = [
  // Zone 1: Emerald Lakeshore Scenic Highway (South shore, lake to the North/Left)
  [-365, 268, 'lakeshore'],
  [-220, 308, 'lakeshore'],
  [-60, 316, 'lakeshore'],
  [105, 302, 'lakeshore'],
  [255, 256, 'lakeshore'],

  // Zone 2: Sunlit Swiss Chalet Meadow Village (East rolling pastures)
  [390, 182, 'village'],
  [505, 92, 'village'],
  [445, -18, 'village'],
  [558, -128, 'village'],
  [642, -248, 'village'],
  [575, -368, 'village'],

  // Zone 3: Cliffside Hairpin Switchbacks climbing the North Mountain Bench
  [430, -434, 'hairpins'],
  [260, -442, 'hairpins'],
  [90, -434, 'hairpins'],
  [-68, -444, 'hairpins'],

  // Hairpin 1 (West climbing apex)
  [-158, -488, 'hairpins'],
  [-166, -562, 'hairpins'],
  [-72, -606, 'hairpins'],

  // Mid-mountain panorama traverse East
  [90, -596, 'hairpins'],
  [258, -596, 'hairpins'],
  [408, -616, 'hairpins'],

  // Hairpin 2 (East summit switchback)
  [496, -662, 'hairpins'],
  [494, -740, 'hairpins'],
  [392, -782, 'hairpins'],

  // High Alpine Panorama Ridge heading West overlooking Oeschinensee Lake & Village
  [224, -774, 'hairpins'],
  [44, -756, 'hairpins'],
  [-136, -732, 'hairpins'],
  [-314, -690, 'hairpins'],
  [-478, -622, 'hairpins'],

  // West Lauterbrunnen Cliff Descent back to Lakeshore
  [-585, -512, 'hairpins'],
  [-632, -375, 'hairpins'],
  [-558, -248, 'hairpins'],
  [-492, -118, 'lakeshore'],
  [-518, 22, 'lakeshore'],
  [-496, 158, 'lakeshore'],
];

const ROAD_GRID_CELL = 44;

export interface ClosestRoadHit {
  sample: RoadSample;
  distXZ: number;
  signedLateral: number;
}

export interface BuiltValleyLayout {
  readonly samples: readonly RoadSample[];
  readonly totalRoadLengthMeters: number;
  readonly terrainGeo: THREE.BufferGeometry;
  readonly roadMeshGeo: THREE.BufferGeometry;
  readonly retainingWallGeo: THREE.BufferGeometry;
  readonly lobbyPoses: AlpineLobbyPoses;
  readonly minimapData: OsmMapData;
  getWaterDepth: (x: number, z: number) => number;
  sampleTerrainHeight: (x: number, z: number) => number;
  sampleTerrainNormal: (x: number, z: number) => { nx: number; ny: number; nz: number };
  findClosestRoad: (x: number, z: number, hintY?: number) => ClosestRoadHit | null;
}

/**
 * Signed water-basin depth (> 0 = underwater depth in meters, < 0 = dry land margin).
 * Central Turquoise Lake Oeschinen / Brienz + North-West Glacial River Gorge.
 */
export function evaluateWaterDepth(x: number, z: number): number {
  const shorelineWarp =
    signedNoise2D(x * 0.0045 + 2.1, z * 0.0045 - 3.7) * 0.14 +
    signedNoise2D(x * 0.011 - 5.4, z * 0.011 + 1.8) * 0.05;

  // Scenic grassy twin-pine peninsula jutting into SE lake shore (Ref Image 2!)
  const penDx = (x - 18) / 68;
  const penDz = (z - 215) / 56;
  const peninsulaPush = Math.exp(-(penDx * penDx + penDz * penDz)) * 0.28;

  const lx = (x + 92) / 282;
  const lz = (z - 84) / 172;
  const lakeNorm = Math.hypot(lx, lz) + shorelineWarp + peninsulaPush;
  const lakeDepth = (1.0 - lakeNorm) * 22.0;

  let riverDepth = -30;
  if (z >= -375 && z <= -35 && x >= -390 && x <= 10) {
    const t = clamp01((z + 360) / 310);
    const meander = Math.sin(t * Math.PI * 2.1) * 32 + signedNoise2D(z * 0.014, 4.2) * 14;
    const riverCenterX = lerp(-248, -142, t) + meander;
    const halfWidth = lerp(13.5, 24.0, t) + signedNoise2D(x * 0.03, z * 0.03) * 2.6;
    const distToRiver = Math.abs(x - riverCenterX);
    const endCap = smoothstep(-372, -342, z);
    riverDepth = ((halfWidth - distToRiver) / halfWidth) * 3.4 * endCap;
  }

  return Math.max(lakeDepth, riverDepth);
}

/**
 * Uncarved 4,500m x 4,500m Enclosed Swiss Alpine Valley Heightfield:
 * - Open sunlit inner valley (~1,800m) so 45-55% of the view is deep azure Swiss blue sky!
 * - Sculpted Domain-Warped Ridged Multifractal Mountain Massifs & V-shaped Alpine Passes
 *   all around 360° (peaks soaring 520m - 1,080m at r = 1,150m..2,250m — zero grey crater bowl,
 *   zero world-edge void from any angle!).
 */
function evaluateRawValleyHeight(x: number, z: number): number {
  const waterLevel = ALPINE_VALLEY_CONFIG.waterLevel;

  // Sharp Domain-Warped Ridged Multifractal FBM for jagged Swiss arêtes, cirques & vertical granite walls
  const ridgePrimary = domainWarpedRidgedFbm(x * 0.00085 + 4.3, z * 0.00085 - 2.9, 5, 2.35, 0.52);
  const ridgeSecondary = domainWarpedRidgedFbm(x * 0.0021 - 7.1, z * 0.0021 + 5.4, 4, 2.1, 0.36);
  const cragDetail = (fbm2D(x * 0.0085, z * 0.0085, 3) - 0.5) * 14.0;
  const meadowRoll = (fbm2D(x * 0.0022 + 1.7, z * 0.0022 - 3.2, 3) - 0.42) * 20.0;

  // 1. Sunlit Valley Floor & Rolling East Chalet Pastures (y = 21.5m .. 58m)
  const eastPastureSlope = smootherstep(-60, 720, x) * 34.0;
  let h = waterLevel + 3.6 + Math.max(0, meadowRoll) * 0.68 + eastPastureSlope;

  // 2. Broad North Mountain Bench supporting the Hairpin Switchback Climb naturally (y = 55m .. 158m)
  const northBench = smootherstep(-310, -860, z) * 134.0;
  h += northBench * (0.86 + ridgeSecondary * 0.24);

  // 3. Dramatic West Lauterbrunnen / Oeschinensee Vertical Granite Cliff Wall (starts at x < -680m)
  const westCliff = smootherstep(-680, -1380, x);
  h += Math.pow(westCliff, 1.18) * (155.0 + ridgePrimary * 255.0 + ridgeSecondary * 95.0);

  // 4. 360-Degree Jagged Alpine Peak Ring (r = 1,050m .. 2,250m) leaving 45-50% crisp Swiss Blue Sky overhead!
  const bx = (x + 20) / 1080;
  const bz = (z + 150) / 1050;
  const basinR = Math.hypot(bx, bz);
  const angle = Math.atan2(bz, bx);

  const massifWaves =
    0.52 +
    0.28 * Math.cos(angle * 3.0 + 1.35) +
    0.16 * Math.sin(angle * 5.0 - 0.7) +
    0.14 * Math.cos(angle * 2.0 + 2.4);
  const massifScale = Math.max(0.32, massifWaves);

  const ringRise = smootherstep(0.95, 2.08, basinR);
  // Sculpted granite cliffs + sharp snow-crowned peaks (320m - 690m high => authentic ~22° Swiss skyline!)
  const cliffEscarpment = Math.pow(smootherstep(1.02, 1.52, basinR), 1.35) * 125.0;
  const peakHeight =
    ringRise *
    massifScale *
    (165.0 + Math.pow(ridgePrimary, 1.22) * 435.0 + ridgeSecondary * 155.0);

  // Outer perimeter safety ridge near 2,150m..2,250m ensures zero horizon leaks through V-passes
  const outerRimFloor = smootherstep(1.80, 2.15, basinR) * (185.0 + ridgePrimary * 175.0);

  h +=
    cliffEscarpment * massifScale +
    Math.max(peakHeight, outerRimFloor) +
    cragDetail * clamp01(ringRise * 1.5 + westCliff);

  // 5. Carve Central Turquoise Lake & Glacial Valley River smoothly below waterLevel (18.0m)
  const wDepth = evaluateWaterDepth(x, z);
  if (wDepth > -18.0) {
    const shoreBlend = smoothstep(-16.0, 2.0, wDepth);
    const underwaterY = waterLevel - Math.max(0.25, wDepth * 0.72);
    const beachRimY = waterLevel + Math.max(0, -wDepth) * 0.24;
    const targetBasinY = wDepth > 0 ? underwaterY : Math.min(h, beachRimY);
    h = lerp(h, targetBasinY, shoreBlend);
  }

  return h;
}

/**
 * C1-smooth non-uniform grid coordinate mapping (`u in [-1, 1] -> [-2250, +2250]`):
 * Uses `splitU = 0.58` so both the playable `1,800m` valley (~9.4m spacing) AND the
 * `4,500m` outer snow peaks (~19m spacing) render with smooth, rib-free normals!
 */
function mapGridCoord(u: number): number {
  const halfInner = ALPINE_VALLEY_CONFIG.innerHighResSize * 0.5; // 900m
  const halfWorld = ALPINE_VALLEY_CONFIG.worldSize * 0.5; // 2250m
  const splitU = 0.58;
  const absU = Math.abs(u);
  const sign = u < 0 ? -1 : 1;
  const innerSlope = halfInner / splitU;

  if (absU <= splitU) {
    return sign * absU * innerSlope;
  }
  const t = (absU - splitU) / (1 - splitU);
  const du = 1 - splitU;
  const linearPart = innerSlope * du * t;
  const extraSpan = halfWorld - halfInner - innerSlope * du;
  const cubicBoost = extraSpan * (t * t * (2.2 - 1.2 * t));
  return sign * (halfInner + linearPart + cubicBoost);
}

function buildRoadSamples(): { samples: RoadSample[]; totalLength: number } {
  const waterLevel = ALPINE_VALLEY_CONFIG.waterLevel;
  const ctrlCount = GRAND_LOOP_WAYPOINTS_XZ.length;

  // Derive control-point elevations directly from natural terrain so road hugs hillsides flush!
  const rawCtrlY = GRAND_LOOP_WAYPOINTS_XZ.map(([x, z]) =>
    Math.max(waterLevel + 3.8, evaluateRawValleyHeight(x, z) + 0.35),
  );

  // Smooth control-point elevations along the loop (3-pass circular box filter) for silky driving grades
  let smoothedY = [...rawCtrlY];
  for (let pass = 0; pass < 2; pass++) {
    const nextY = new Array<number>(ctrlCount);
    for (let i = 0; i < ctrlCount; i++) {
      const prev = smoothedY[(i - 1 + ctrlCount) % ctrlCount];
      const curr = smoothedY[i];
      const next = smoothedY[(i + 1) % ctrlCount];
      nextY[i] = Math.max(waterLevel + 3.6, prev * 0.22 + curr * 0.56 + next * 0.22);
    }
    smoothedY = nextY;
  }

  const pts = GRAND_LOOP_WAYPOINTS_XZ.map(
    ([x, z], idx) => new THREE.Vector3(x, smoothedY[idx], z),
  );
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.42);
  const totalLength = curve.getLength();
  const count = ALPINE_VALLEY_CONFIG.roadSamples;
  const spaced = curve.getSpacedPoints(count);

  const samples: RoadSample[] = [];
  for (let i = 0; i < count; i++) {
    const prev = spaced[(i - 1 + count) % count];
    const curr = spaced[i];
    const next = spaced[(i + 1) % count];

    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len3 = Math.hypot(dx, dy, dz) || 1;
    const horiz = Math.hypot(dx, dz) || 1;
    const htx = dx / horiz;
    const htz = dz / horiz;
    const rx = -htz;
    const rz = htx;
    const heading = Math.atan2(-htx, -htz);

    const b3 = spaced[(i - 3 + count) % count];
    const f3 = spaced[(i + 3) % count];
    const v1x = curr.x - b3.x;
    const v1z = curr.z - b3.z;
    const v2x = f3.x - curr.x;
    const v2z = f3.z - curr.z;
    const l1 = Math.hypot(v1x, v1z) || 1;
    const l2 = Math.hypot(v2x, v2z) || 1;
    const cross = (v1x * v2z - v1z * v2x) / (l1 * l2);
    const curvature = -cross / ((l1 + l2) * 0.5 || 1);

    const approxCtrlIdx = Math.floor((i / count) * ctrlCount) % ctrlCount;
    const zone = GRAND_LOOP_WAYPOINTS_XZ[approxCtrlIdx][2];

    samples.push({
      index: i,
      arcDistance: (i / count) * totalLength,
      x: curr.x,
      y: Math.max(waterLevel + 3.4, curr.y),
      z: curr.z,
      tx: dx / len3,
      ty: dy / len3,
      tz: dz / len3,
      rx,
      rz,
      curvature,
      heading,
      slope: dy / horiz,
      zone,
    });
  }

  return { samples, totalLength };
}

export function buildAlpineValleyLayout(): BuiltValleyLayout {
  const { samples, totalLength } = buildRoadSamples();
  const n = samples.length;
  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5; // 5.6m
  const shoulderEnd = halfRoad + ALPINE_VALLEY_CONFIG.shoulderBlendWidth; // 39.6m wide natural hillside blend!

  const spatial = new Map<number, number[]>();
  const packKey = (cx: number, cz: number): number => ((cx + 512) << 10) | ((cz + 512) & 1023);

  let minRoadX = Infinity;
  let maxRoadX = -Infinity;
  let minRoadZ = Infinity;
  let maxRoadZ = -Infinity;

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    if (s.x < minRoadX) minRoadX = s.x;
    if (s.x > maxRoadX) maxRoadX = s.x;
    if (s.z < minRoadZ) minRoadZ = s.z;
    if (s.z > maxRoadZ) maxRoadZ = s.z;

    const cx = Math.floor(s.x / ROAD_GRID_CELL);
    const cz = Math.floor(s.z / ROAD_GRID_CELL);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const k = packKey(cx + ox, cz + oz);
        let bucket = spatial.get(k);
        if (!bucket) {
          bucket = [];
          spatial.set(k, bucket);
        }
        bucket.push(i);
      }
    }
  }

  const findClosestRoad = (x: number, z: number, hintY?: number): ClosestRoadHit | null => {
    const cx = Math.floor(x / ROAD_GRID_CELL);
    const cz = Math.floor(z / ROAD_GRID_CELL);
    const bucket = spatial.get(packKey(cx, cz));
    if (!bucket) return null;

    let bestIdx = -1;
    let bestScore = Infinity;
    let bestD2 = Infinity;

    for (let k = 0; k < bucket.length; k++) {
      const s = samples[bucket[k]];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      const yPen = hintY !== undefined ? (s.y - hintY) * (s.y - hintY) * 0.45 : 0;
      const sc = d2 + yPen;
      if (sc < bestScore) {
        bestScore = sc;
        bestD2 = d2;
        bestIdx = s.index;
      }
    }

    if (bestIdx < 0) return null;
    const sCurr = samples[bestIdx];
    const sPrev = samples[(bestIdx - 1 + n) % n];
    const sNext = samples[(bestIdx + 1) % n];

    const projectSeg = (a: RoadSample, b: RoadSample) => {
      const vx = b.x - a.x;
      const vz = b.z - a.z;
      const segLen2 = vx * vx + vz * vz || 1e-6;
      const t = clamp01(((x - a.x) * vx + (z - a.z) * vz) / segLen2);
      const px = a.x + vx * t;
      const pz = a.z + vz * t;
      const py = a.y + (b.y - a.y) * t;
      const dist2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      return { t, px, py, pz, dist2, a, b };
    };

    const p1 = projectSeg(sPrev, sCurr);
    const p2 = projectSeg(sCurr, sNext);
    const bestProj = p1.dist2 < p2.dist2 ? p1 : p2;

    const interpRx = lerp(bestProj.a.rx, bestProj.b.rx, bestProj.t);
    const interpRz = lerp(bestProj.a.rz, bestProj.b.rz, bestProj.t);
    const rLen = Math.hypot(interpRx, interpRz) || 1;
    const rx = interpRx / rLen;
    const rz = interpRz / rLen;
    const distXZ = Math.sqrt(Math.min(bestD2, bestProj.dist2));
    const signedLateral = (x - bestProj.px) * rx + (z - bestProj.pz) * rz;

    return {
      sample: {
        ...sCurr,
        x: bestProj.px,
        y: bestProj.py,
        z: bestProj.pz,
        rx,
        rz,
      },
      distXZ,
      signedLateral,
    };
  };

  /**
   * Smooth Road Carving Height Evaluator:
   * Because road elevation already follows the smoothed natural hillside, the 34m wide
   * quintic shoulder blend melts seamlessly into green pastures (never creating grey dike walls!).
   */
  const sampleCarvedHeight = (x: number, z: number): number => {
    const rawH = evaluateRawValleyHeight(x, z);
    const hit = findClosestRoad(x, z);
    if (!hit || hit.distXZ >= shoulderEnd) {
      return rawH;
    }
    const bedY = hit.sample.y - 0.12;
    if (hit.distXZ <= halfRoad + 0.4) {
      return bedY;
    }
    // Keep water untouched if shoreline comes within 25-39m of the road
    if (evaluateWaterDepth(x, z) > -2.0) {
      return rawH;
    }
    const blend = smootherstep(halfRoad + 0.4, shoulderEnd, hit.distXZ);
    return lerp(bedY, rawH, blend);
  };

  // --- 1. Build Unified 4,500m x 4,500m Crack-Free Terrain BufferGeometry ---
  const segs = ALPINE_VALLEY_CONFIG.gridSegments;
  const cols = segs + 1;
  const vertCount = cols * cols;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const gridCoords = new Float32Array(cols);

  for (let i = 0; i < cols; i++) {
    const u = (i / segs) * 2 - 1;
    gridCoords[i] = mapGridCoord(u);
  }

  for (let j = 0; j < cols; j++) {
    const wz = gridCoords[j];
    const rowOffset = j * cols;
    for (let i = 0; i < cols; i++) {
      const wx = gridCoords[i];
      const wy = sampleCarvedHeight(wx, wz);
      const idx = rowOffset + i;
      const p3 = idx * 3;
      positions[p3] = wx;
      positions[p3 + 1] = wy;
      positions[p3 + 2] = wz;
      const p2 = idx * 2;
      uvs[p2] = wx * 0.04;
      uvs[p2 + 1] = wz * 0.04;
    }
  }

  const indices = new Uint32Array(segs * segs * 6);
  let ptr = 0;
  for (let j = 0; j < segs; j++) {
    const r0 = j * cols;
    const r1 = (j + 1) * cols;
    for (let i = 0; i < segs; i++) {
      const a = r0 + i;
      const b = r0 + i + 1;
      const c = r1 + i;
      const d = r1 + i + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrainGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  terrainGeo.setIndex(new THREE.BufferAttribute(indices, 1));
  terrainGeo.computeVertexNormals();

  // --- 2. Build Crowned 2-Lane 2K Asphalt Road Ribbon (flush with meadow & mountain bench!) ---
  const roadPos: number[] = [];
  const roadUv: number[] = [];
  const roadIdx: number[] = [];
  const skirtW = halfRoad + 0.7;

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const vCoord = ((i / n) * totalLength) / 14.0;

    roadPos.push(s.x - s.rx * skirtW, s.y - 0.14, s.z - s.rz * skirtW);
    roadUv.push(0.0, vCoord);
    roadPos.push(s.x - s.rx * halfRoad, s.y + 0.06, s.z - s.rz * halfRoad);
    roadUv.push(0.04, vCoord);
    roadPos.push(s.x + s.rx * halfRoad, s.y + 0.06, s.z + s.rz * halfRoad);
    roadUv.push(0.96, vCoord);
    roadPos.push(s.x + s.rx * skirtW, s.y - 0.14, s.z + s.rz * skirtW);
    roadUv.push(1.0, vCoord);

    if (i < n) {
      const b = i * 4;
      const nb = (i + 1) * 4;
      for (let strip = 0; strip < 3; strip++) {
        const i0 = b + strip;
        const i1 = b + strip + 1;
        const i2 = nb + strip;
        const i3 = nb + strip + 1;
        roadIdx.push(i0, i1, i2, i1, i3, i2);
      }
    }
  }

  const roadMeshGeo = new THREE.BufferGeometry();
  roadMeshGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadMeshGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadMeshGeo.setIndex(roadIdx);
  roadMeshGeo.computeVertexNormals();

  // Empty retainingWallGeo unless a true sheer cliff cut occurs (no artificial grey causeway walls!)
  const retainingWallGeo = new THREE.BufferGeometry();
  retainingWallGeo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));

  const sampleTerrainNormal = (x: number, z: number): { nx: number; ny: number; nz: number } => {
    const eps = 2.4;
    const hL = sampleCarvedHeight(x - eps, z);
    const hR = sampleCarvedHeight(x + eps, z);
    const hD = sampleCarvedHeight(x, z - eps);
    const hU = sampleCarvedHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const len = Math.hypot(nx, ny, nz) || 1;
    return { nx: nx / len, ny: ny / len, nz: nz / len };
  };

  // --- 3. Scenic Lobby Camera Poses ---
  // Hero spot on South-East lakeshore curve looking across the road, turquoise lake, chalet hills & North Snow Massif!
  const heroSample = samples[Math.floor(n * 0.085)];
  const hairpinSample = samples[Math.floor(n * 0.54)];

  const lobbyPoses: AlpineLobbyPoses = {
    spawn: {
      x: heroSample.x,
      y: heroSample.y + 0.06,
      z: heroSample.z,
      heading: heroSample.heading,
    },
    showcase: {
      x: heroSample.x,
      y: heroSample.y + 0.06,
      z: heroSample.z,
      heading: heroSample.heading,
    },
    showcaseLookAt: new THREE.Vector3(-40, 220, -950),
    overviewCenter: new THREE.Vector3(-45, 72, -85),
    hairpinStart: new THREE.Vector3(hairpinSample.x + 48, hairpinSample.y + 24, hairpinSample.z - 36),
    hairpinLookAt: new THREE.Vector3(-85, 22, 75),
  };

  // --- 4. Minimap Data ---
  const roadPts: [number, number][] = [];
  for (let i = 0; i <= n; i += 2) {
    const s = samples[i % n];
    roadPts.push([s.x, s.z]);
  }

  const lakePoly: [number, number][] = [];
  const lakeSegs = 64;
  for (let i = 0; i < lakeSegs; i++) {
    const ang = (i / lakeSegs) * Math.PI * 2;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    let rShore = 40;
    for (let r = 60; r <= 360; r += 8) {
      if (evaluateWaterDepth(-92 + dx * r, 84 + dz * r) > 0) {
        rShore = r;
      } else if (rShore > 50) {
        break;
      }
    }
    lakePoly.push([-92 + dx * rShore, 84 + dz * rShore]);
  }

  const minimapData: OsmMapData = {
    meta: {
      name: 'ALPINE PASS · SWITZERLAND',
      fetchedAt: new Date().toISOString(),
      bounds: {
        minX: minRoadX - 120,
        maxX: maxRoadX + 120,
        minZ: minRoadZ - 120,
        maxZ: maxRoadZ + 120,
      },
      spawn: {
        x: heroSample.x,
        z: heroSample.z,
        heading: heroSample.heading,
        roadName: 'Grand Alpine Loop',
      },
      counts: {
        roads: 1,
        buildings: ALPINE_VALLEY_CONFIG.chaletCountTarget,
        coastlines: 0,
        beaches: 0,
        waters: 1,
      },
    },
    roads: [
      {
        id: 1,
        type: 'motorway',
        name: 'Alpine Pass',
        width: ALPINE_VALLEY_CONFIG.roadWidth,
        oneway: false,
        points: roadPts,
      },
    ],
    buildings: [],
    coastlines: [],
    beaches: [],
    waters: [lakePoly],
  };

  return {
    samples,
    totalRoadLengthMeters: totalLength,
    terrainGeo,
    roadMeshGeo,
    retainingWallGeo,
    lobbyPoses,
    minimapData,
    getWaterDepth: evaluateWaterDepth,
    sampleTerrainHeight: sampleCarvedHeight,
    sampleTerrainNormal,
    findClosestRoad,
  };
}

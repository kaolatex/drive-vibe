import * as THREE from 'three';
import type { OsmMapData, OsmRoad } from '../../world/OsmMapBuilder';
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
  type AlpineRouteId,
  type AlpineZone,
  type BridgeSpec,
  type RoadJunctionNode,
  type RoadSample,
  type ScenicPullOff,
  type SwissSignSpec,
  type TunnelSpec,
} from './types';

const ROAD_GRID_CELL = 44;

/** 120m Swiss Stone & Steel Arch Bridge spanning the Glacial River Gorge at z = -235 */
export const GLACIER_BRIDGE_SPEC: BridgeSpec = {
  xMin: -252,
  xMax: -132,
  zCenter: -235,
  deckWidth: ALPINE_VALLEY_CONFIG.roadWidth + 1.8,
  crestY: 28.6,
  eastBankY: 24.2,
  westBankY: 24.2,
  lengthMeters: 120,
};

/** 185m High-Alpine Mountain Tunnel boring through the North Granite Spur at z = -850 */
export const SUMMIT_TUNNEL_SPEC: TunnelSpec = {
  xMin: -93,
  xMax: 92,
  zCenter: -850,
  halfWidth: 7.2,
  wallHeight: 4.4,
  archRadius: 7.2,
  eastPortalY: 147.0,
  westPortalY: 144.6,
  lengthMeters: 185,
};

interface JunctionSeed {
  id: string;
  name: string;
  x: number;
  z: number;
  signs: readonly SwissSignSpec[];
}

/**
 * 7 Planar Graph Junction Nodes located directly on the main `lakeside-ring` loop.
 * Every branch route starts & ends cleanly at these shared coordinates so elevation (Y)
 * and surface slope planes match with C1 continuity and zero unintended road crossings.
 */
const JUNCTION_SEEDS: Record<string, JunctionSeed> = {
  J_SW: {
    id: 'J_SW',
    name: 'West Lakeshore Fork',
    x: -355,
    z: 278,
    signs: [
      {
        offsetX: 16,
        offsetZ: 11,
        yaw: Math.PI * 0.44,
        lines: [
          { label: 'LAKE OESCHINEN', arrow: '↑' },
          { label: 'DEEP FOREST WEST', arrow: '←' },
          { label: 'GLACIER BRIDGE', arrow: '↗' },
        ],
      },
    ],
  },
  J_SE: {
    id: 'J_SE',
    name: 'Chalet Village South Fork',
    x: 275,
    z: 242,
    signs: [
      {
        offsetX: -16,
        offsetZ: 12,
        yaw: -Math.PI * 0.48,
        lines: [
          { label: 'CHALET VILLAGE', arrow: '→' },
          { label: 'MEADOW RING', arrow: '↖' },
          { label: 'SUMMIT TUNNEL', arrow: '↑' },
        ],
      },
    ],
  },
  J_E: {
    id: 'J_E',
    name: 'East Valley Crossroads',
    x: 395,
    z: -145,
    signs: [
      {
        offsetX: 11,
        offsetZ: 16,
        yaw: 0.08,
        lines: [
          { label: 'DEEP FOREST EAST', arrow: '↗' },
          { label: 'CHALET VILLAGE', arrow: '→' },
          { label: 'LAKE OESCHINEN', arrow: '↖' },
        ],
      },
    ],
  },
  J_NE: {
    id: 'J_NE',
    name: 'Alpine Summit Pass Fork',
    x: 235,
    z: -365,
    signs: [
      {
        offsetX: 15,
        offsetZ: 11,
        yaw: 0.55,
        lines: [
          { label: 'SUMMIT TUNNEL', arrow: '↗' },
          { label: 'GLACIER BRIDGE', arrow: '←' },
          { label: 'DEEP FOREST', arrow: '→' },
        ],
      },
    ],
  },
  J_BR_E: {
    id: 'J_BR_E',
    name: 'Glacier Bridge East Bank',
    x: -55,
    z: -235,
    signs: [
      {
        offsetX: 14,
        offsetZ: -10,
        yaw: Math.PI * 0.55,
        lines: [
          { label: 'GLACIER BRIDGE', arrow: '↑' },
          { label: 'UPPER GORGE', arrow: '↗' },
          { label: 'CHALET VILLAGE', arrow: '←' },
        ],
      },
    ],
  },
  J_NW: {
    id: 'J_NW',
    name: 'North-West Cliff Descent Fork',
    x: -465,
    z: -398,
    signs: [
      {
        offsetX: 12,
        offsetZ: -14,
        yaw: Math.PI * 0.88,
        lines: [
          { label: 'SUMMIT TUNNEL', arrow: '←' },
          { label: 'GLACIER BRIDGE', arrow: '↑' },
          { label: 'LAKE OESCHINEN', arrow: '↗' },
        ],
      },
    ],
  },
  J_BR_W: {
    id: 'J_BR_W',
    name: 'Glacier Bridge West Bank',
    x: -430,
    z: -235,
    signs: [
      {
        offsetX: -11,
        offsetZ: -15,
        yaw: -Math.PI * 0.52,
        lines: [
          { label: 'GLACIER BRIDGE', arrow: '←' },
          { label: 'DEEP FOREST WEST', arrow: '→' },
          { label: 'LAKE OESCHINEN', arrow: '↑' },
        ],
      },
    ],
  },
};

/**
 * Main Ring Waypoints (`lakeside-ring`, closed loop ~3.6 km).
 * Note: tagged junction IDs lock exact node positions & elevations for all connecting branches.
 */
const MAIN_RING_WAYPOINTS: readonly {
  x: number;
  z: number;
  zone: AlpineZone;
  junctionId?: string;
}[] = [
  { x: -355, z: 278, zone: 'lakeshore', junctionId: 'J_SW' },
  { x: -210, z: 310, zone: 'lakeshore' },
  { x: -55, z: 318, zone: 'lakeshore' },
  { x: 115, z: 302, zone: 'lakeshore' },
  { x: 275, z: 242, zone: 'lakeshore', junctionId: 'J_SE' },
  { x: 365, z: 145, zone: 'village' },
  { x: 405, z: 10, zone: 'village' },
  { x: 395, z: -145, zone: 'village', junctionId: 'J_E' },
  { x: 355, z: -270, zone: 'lakeshore' },
  { x: 235, z: -365, zone: 'lakeshore', junctionId: 'J_NE' },
  { x: 115, z: -312, zone: 'lakeshore' },
  { x: 25, z: -258, zone: 'lakeshore' },
  { x: -55, z: -235, zone: 'lakeshore', junctionId: 'J_BR_E' },
  { x: -88, z: -338, zone: 'forest' },
  { x: -180, z: -408, zone: 'forest' },
  { x: -325, z: -420, zone: 'forest' },
  { x: -465, z: -398, zone: 'lakeshore', junctionId: 'J_NW' },
  { x: -462, z: -316, zone: 'lakeshore' },
  { x: -430, z: -235, zone: 'lakeshore', junctionId: 'J_BR_W' },
  { x: -468, z: -108, zone: 'lakeshore' },
  { x: -484, z: 35, zone: 'lakeshore' },
  { x: -455, z: 178, zone: 'lakeshore' },
];

interface BranchRouteDef {
  id: AlpineRouteId;
  name: string;
  minimapType: string;
  startJunctionId: string;
  endJunctionId: string;
  interiorWaypoints: readonly [number, number, AlpineZone][];
}

/**
 * 5 Open-World Branch Routes attaching to the 7 Main-Ring Junctions:
 * Combined with the 3.6 km Lakeside & Meadow Ring, the complete interconnected
 * non-overlapping road network totals ~14.1 km (right inside the 12-15 km target).
 */
const BRANCH_ROUTES: readonly BranchRouteDef[] = [
  // Route 2: Chalet Village & Sunny East/South-East Terrace Loop (~2.15 km)
  {
    id: 'chalet-village',
    name: 'Chalet Village Loop',
    minimapType: 'primary',
    startJunctionId: 'J_SE',
    endJunctionId: 'J_E',
    interiorWaypoints: [
      [385, 342, 'village'],
      [545, 402, 'village'],
      [715, 352, 'village'],
      [832, 225, 'village'],
      [872, 65, 'village'],
      [822, -85, 'village'],
      [692, -154, 'village'],
      [542, -152, 'village'],
    ],
  },

  // Route 3A: Glacier Stone & Steel Arch Bridge Route (~0.38 km shortcut over the Glacial River!)
  {
    id: 'glacier-bridge',
    name: 'Glacier Arch Bridge',
    minimapType: 'bridge',
    startJunctionId: 'J_BR_E',
    endJunctionId: 'J_BR_W',
    interiorWaypoints: [
      [-108, -235, 'lakeshore'],
      [-148, -235, 'bridge'],
      [-192, -235, 'bridge'],
      [-236, -235, 'bridge'],
      [-310, -235, 'lakeshore'],
      [-375, -235, 'lakeshore'],
    ],
  },

  // Route 3B: Deep Forest Eastern Timber Route (~2.25 km through dense East pine woods)
  {
    id: 'deep-forest-east',
    name: 'Deep Forest East',
    minimapType: 'secondary',
    startJunctionId: 'J_E',
    endJunctionId: 'J_NE',
    interiorWaypoints: [
      [535, -196, 'forest'],
      [715, -238, 'forest'],
      [872, -318, 'forest'],
      [920, -465, 'forest'],
      [830, -602, 'forest'],
      [665, -630, 'forest'],
      [512, -552, 'forest'],
      [372, -444, 'forest'],
    ],
  },

  // Route 3C: Deep Forest Western & Southern Lauterbrunnen Woods (~2.45 km)
  {
    id: 'deep-forest-west',
    name: 'Lauterbrunnen West Forest',
    minimapType: 'secondary',
    startJunctionId: 'J_BR_W',
    endJunctionId: 'J_SW',
    interiorWaypoints: [
      [-575, -242, 'forest'],
      [-738, -172, 'forest'],
      [-848, -25, 'forest'],
      [-868, 165, 'forest'],
      [-798, 352, 'forest'],
      [-658, 488, 'forest'],
      [-482, 525, 'forest'],
      [-335, 455, 'forest'],
      [-342, 362, 'lakeshore'],
    ],
  },

  // Route 4: High Alpine Hairpins & 185m Illuminated Mountain Tunnel (~3.55 km)
  {
    id: 'alpine-hairpins',
    name: 'High Alpine Hairpins & Summit Tunnel',
    minimapType: 'trunk',
    startJunctionId: 'J_NE',
    endJunctionId: 'J_NW',
    interiorWaypoints: [
      [205, -455, 'hairpins'],
      [85, -490, 'hairpins'],
      [-65, -500, 'hairpins'],
      // Hairpin 1 (West climbing switchback)
      [-175, -538, 'hairpins'],
      [-180, -612, 'hairpins'],
      [-70, -648, 'hairpins'],
      // Mid-cliff panorama traverse East
      [95, -645, 'hairpins'],
      [255, -650, 'hairpins'],
      [385, -678, 'hairpins'],
      // Hairpin 2 (East summit switchback)
      [465, -725, 'hairpins'],
      [460, -802, 'hairpins'],
      [345, -842, 'hairpins'],
      // East approach & 185m straight Mountain Tunnel (x: +92 -> -93 at z = -850)
      [215, -850, 'hairpins'],
      [130, -850, 'hairpins'],
      [92, -850, 'tunnel'],
      [31, -850, 'tunnel'],
      [-31, -850, 'tunnel'],
      [-93, -850, 'tunnel'],
      [-140, -850, 'hairpins'],
      // West tunnel exit & high overlook
      [-245, -848, 'hairpins'],
      [-388, -822, 'hairpins'],
      // Hairpin 3 (West upper switchback)
      [-512, -780, 'hairpins'],
      [-528, -705, 'hairpins'],
      [-415, -665, 'hairpins'],
      // Hairpin 4 (West mid-cliff switchback)
      [-295, -638, 'hairpins'],
      [-292, -565, 'hairpins'],
      [-410, -528, 'hairpins'],
      // Final descent back to NW junction
      [-512, -488, 'hairpins'],
      [-492, -442, 'hairpins'],
    ],
  },
];

export interface ClosestRoadHit {
  sample: RoadSample;
  distXZ: number;
  signedLateral: number;
}

export interface BuiltValleyLayout {
  readonly samples: readonly RoadSample[];
  readonly edgeSamples: ReadonlyMap<AlpineRouteId, readonly RoadSample[]>;
  readonly junctions: readonly RoadJunctionNode[];
  readonly pullOffs: readonly ScenicPullOff[];
  readonly bridgeSpec: BridgeSpec;
  readonly tunnelSpec: TunnelSpec;
  readonly totalRoadLengthMeters: number;
  readonly terrainGeo: THREE.BufferGeometry;
  readonly roadMeshGeo: THREE.BufferGeometry;
  readonly junctionApronGeo: THREE.BufferGeometry;
  readonly pullOffGravelGeo: THREE.BufferGeometry;
  readonly retainingWallGeo: THREE.BufferGeometry;
  readonly lobbyPoses: AlpineLobbyPoses;
  readonly minimapData: OsmMapData;
  getWaterDepth: (x: number, z: number) => number;
  sampleTerrainHeight: (x: number, z: number) => number;
  /** Exact Zero-GC barycentric height matching the rendered GPU terrain triangles. */
  sampleTerrainMeshHeight: (x: number, z: number) => number;
  sampleTerrainNormal: (x: number, z: number) => { nx: number; ny: number; nz: number };
  findClosestRoad: (x: number, z: number, hintY?: number) => ClosestRoadHit | null;
  findPullOffAt: (x: number, z: number) => { pullOff: ScenicPullOff; blend: number } | null;
  isInsideTunnelBore: (x: number, z: number, margin?: number) => boolean;
}

/**
 * Signed water-basin depth (> 0 = underwater depth in meters, < 0 = dry land margin).
 * Central Turquoise Lake Oeschinen / Brienz + North-West Glacial River Gorge.
 */
export function evaluateWaterDepth(x: number, z: number): number {
  const shorelineWarp =
    signedNoise2D(x * 0.0045 + 2.1, z * 0.0045 - 3.7) * 0.14 +
    signedNoise2D(x * 0.011 - 5.4, z * 0.011 + 1.8) * 0.05;

  // Scenic grassy twin-pine peninsula jutting into SE lake shore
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
    riverDepth = ((halfWidth - distToRiver) / halfWidth) * 4.2 * endCap;
  }

  return Math.max(lakeDepth, riverDepth);
}

/**
 * Uncarved 4,500m x 4,500m Enclosed Swiss Alpine Valley Heightfield:
 * - Wide sunlit inner valley (~2,000m) + 360° Ridged Multifractal Mountain Massifs (520m - 1,080m)
 * - Dedicated North Granite Spur over `(x = 0, z = -850)` so the 185m Summit Tunnel bores through
 *   a towering 115m-thick mountain ridge!
 */
function evaluateRawValleyHeight(x: number, z: number): number {
  const waterLevel = ALPINE_VALLEY_CONFIG.waterLevel;

  const ridgePrimary = domainWarpedRidgedFbm(x * 0.00085 + 4.3, z * 0.00085 - 2.9, 5, 2.35, 0.52);
  const ridgeSecondary = domainWarpedRidgedFbm(x * 0.0021 - 7.1, z * 0.0021 + 5.4, 4, 2.1, 0.36);
  const cragDetail = (fbm2D(x * 0.0085, z * 0.0085, 3) - 0.5) * 14.0;
  const meadowRoll = (fbm2D(x * 0.0022 + 1.7, z * 0.0022 - 3.2, 3) - 0.42) * 20.0;

  // 1. Sunlit Valley Floor & Rolling East Chalet Pastures (y = 21.5m .. 64m)
  const eastPastureSlope = smootherstep(-60, 920, x) * 38.0;
  let h = waterLevel + 3.6 + Math.max(0, meadowRoll) * 0.68 + eastPastureSlope;

  // 2. Broad North Mountain Bench supporting the Hairpin Switchback Climb naturally (y = 55m .. 154m)
  const northBench = smootherstep(-330, -880, z) * 128.0;
  h += northBench * (0.86 + ridgeSecondary * 0.22);

  // 2b. Towering Granite Ridge Spur directly above the 185m Summit Tunnel (x in [-93, +92], z = -850)
  const spurDx = x / 84.0;
  const spurDz = (z + 850) / 138.0;
  const tunnelSpur = Math.exp(-(spurDx * spurDx + spurDz * spurDz));
  h += tunnelSpur * (108.0 + ridgeSecondary * 42.0);

  // 3. Dramatic West Lauterbrunnen Vertical Granite Cliff Wall (starts outside West Forest loop at x < -920m)
  const westCliff = smootherstep(-910, -1520, x);
  h += Math.pow(westCliff, 1.18) * (155.0 + ridgePrimary * 255.0 + ridgeSecondary * 95.0);

  // 4. 360-Degree Jagged Alpine Peak Ring (r = 1,120m .. 2,250m)
  const bx = (x + 20) / 1140;
  const bz = (z + 150) / 1120;
  const basinR = Math.hypot(bx, bz);
  const angle = Math.atan2(bz, bx);

  const massifWaves =
    0.52 +
    0.28 * Math.cos(angle * 3.0 + 1.35) +
    0.16 * Math.sin(angle * 5.0 - 0.7) +
    0.14 * Math.cos(angle * 2.0 + 2.4);
  const massifScale = Math.max(0.32, massifWaves);

  const ringRise = smootherstep(0.95, 2.05, basinR);
  const cliffEscarpment = Math.pow(smootherstep(1.02, 1.52, basinR), 1.35) * 125.0;
  const peakHeight =
    ringRise *
    massifScale *
    (165.0 + Math.pow(ridgePrimary, 1.22) * 435.0 + ridgeSecondary * 155.0);

  const outerRimFloor = smootherstep(1.78, 2.12, basinR) * (185.0 + ridgePrimary * 175.0);

  h +=
    cliffEscarpment * massifScale +
    Math.max(peakHeight, outerRimFloor) +
    cragDetail * clamp01(ringRise * 1.5 + westCliff);

  // 5. Carve Central Turquoise Lake & Glacial Valley River smoothly below waterLevel (18.0m)
  const wDepth = evaluateWaterDepth(x, z);
  if (wDepth > -18.0) {
    const shoreBlend = smoothstep(-16.0, 2.0, wDepth);
    const underwaterY = waterLevel - Math.max(0.25, wDepth * 0.75);
    const beachRimY = waterLevel + Math.max(0, -wDepth) * 0.24;
    const targetBasinY = wDepth > 0 ? underwaterY : Math.min(h, beachRimY);
    h = lerp(h, targetBasinY, shoreBlend);
  }

  return h;
}

/**
 * C1-smooth non-uniform grid coordinate mapping (`u in [-1, 1] -> [-2250, +2250]`):
 * Concentrates dense ~8.8m vertices across the 2,080m drivable Open World valley
 * while smoothly expanding out to 4,500m 360-degree mountain peaks.
 */
function mapGridCoord(u: number): number {
  const halfInner = ALPINE_VALLEY_CONFIG.innerHighResSize * 0.5;
  const halfWorld = ALPINE_VALLEY_CONFIG.worldSize * 0.5;
  const splitU = 0.66;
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

/** Parabolic arch deck profile for the 120m Glacier Bridge over the river gorge. */
function evaluateBridgeDeckY(x: number, eastY: number, westY: number): number {
  const u = clamp01((x - GLACIER_BRIDGE_SPEC.xMin) / (GLACIER_BRIDGE_SPEC.xMax - GLACIER_BRIDGE_SPEC.xMin));
  const baseLine = lerp(westY, eastY, u);
  const archCrown = Math.sin(u * Math.PI);
  const peakLift = Math.max(2.6, GLACIER_BRIDGE_SPEC.crestY - (eastY + westY) * 0.5);
  return baseLine + archCrown * archCrown * peakLift;
}

/** Straight smooth grade inside the 185m Summit Tunnel (never rises with overhead mountain ridge!). */
function evaluateTunnelDeckY(x: number): number {
  const u = clamp01(
    (x - SUMMIT_TUNNEL_SPEC.xMin) / (SUMMIT_TUNNEL_SPEC.xMax - SUMMIT_TUNNEL_SPEC.xMin),
  );
  return lerp(SUMMIT_TUNNEL_SPEC.westPortalY, SUMMIT_TUNNEL_SPEC.eastPortalY, u);
}

function buildOpenWorldRoadGraph(): {
  allSamples: RoadSample[];
  edgeMap: Map<AlpineRouteId, RoadSample[]>;
  junctions: RoadJunctionNode[];
  totalLength: number;
} {
  const waterLevel = ALPINE_VALLEY_CONFIG.waterLevel;
  const edgeMap = new Map<AlpineRouteId, RoadSample[]>();
  const allSamples: RoadSample[] = [];
  let totalLength = 0;

  // --- 1. Build Main Closed Loop (`lakeside-ring`) first ---
  const ringCtrlCount = MAIN_RING_WAYPOINTS.length;
  let ringY = MAIN_RING_WAYPOINTS.map((wp) =>
    Math.max(waterLevel + 3.8, evaluateRawValleyHeight(wp.x, wp.z) + 0.35),
  );
  for (let pass = 0; pass < 2; pass++) {
    const nextY = new Array<number>(ringCtrlCount);
    for (let i = 0; i < ringCtrlCount; i++) {
      const p = ringY[(i - 1 + ringCtrlCount) % ringCtrlCount];
      const c = ringY[i];
      const n = ringY[(i + 1) % ringCtrlCount];
      nextY[i] = Math.max(waterLevel + 3.6, p * 0.22 + c * 0.56 + n * 0.22);
    }
    ringY = nextY;
  }

  // Pin bridge junction banks cleanly above river gorge rim
  for (let i = 0; i < ringCtrlCount; i++) {
    const jid = MAIN_RING_WAYPOINTS[i].junctionId;
    if (jid === 'J_BR_E' || jid === 'J_BR_W') {
      ringY[i] = Math.max(ringY[i], 23.6);
    }
  }

  const ringPts = MAIN_RING_WAYPOINTS.map(
    (wp, i) => new THREE.Vector3(wp.x, ringY[i], wp.z),
  );
  const ringCurve = new THREE.CatmullRomCurve3(ringPts, true, 'catmullrom', 0.42);
  const ringLen = ringCurve.getLength();
  const ringSampleCount = Math.max(640, Math.round(ringLen / 4.2));
  const ringSpaced = ringCurve.getSpacedPoints(ringSampleCount);

  // Extract authoritative Junction 3D Positions & Tangential Slope Planes directly from Main Ring!
  const junctionMap = new Map<string, RoadJunctionNode>();
  for (const seed of Object.values(JUNCTION_SEEDS)) {
    let bestIdx = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < ringSampleCount; i++) {
      const p = ringSpaced[i];
      const d2 = (p.x - seed.x) ** 2 + (p.z - seed.z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    const curr = ringSpaced[bestIdx];
    const prev = ringSpaced[(bestIdx - 1 + ringSampleCount) % ringSampleCount];
    const next = ringSpaced[(bestIdx + 1) % ringSampleCount];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const hLen2 = dx * dx + dz * dz || 1;
    // Project directional slope along main-ring tangent (cross-slope = 0 -> flat crowned table!)
    const slopeX = (dy * dx) / hLen2;
    const slopeZ = (dy * dz) / hLen2;

    junctionMap.set(seed.id, {
      id: seed.id,
      name: seed.name,
      x: curr.x,
      y: Math.max(waterLevel + 3.6, curr.y),
      z: curr.z,
      slopeX,
      slopeZ,
      signs: seed.signs,
    });
  }

  const junctions = Array.from(junctionMap.values());

  const ringSamples: RoadSample[] = [];
  for (let i = 0; i < ringSampleCount; i++) {
    const prev = ringSpaced[(i - 1 + ringSampleCount) % ringSampleCount];
    const curr = ringSpaced[i];
    const next = ringSpaced[(i + 1) % ringSampleCount];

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

    const b3 = ringSpaced[(i - 3 + ringSampleCount) % ringSampleCount];
    const f3 = ringSpaced[(i + 3) % ringSampleCount];
    const v1x = curr.x - b3.x;
    const v1z = curr.z - b3.z;
    const v2x = f3.x - curr.x;
    const v2z = f3.z - curr.z;
    const cross = (v1x * v2z - v1z * v2x) / ((Math.hypot(v1x, v1z) || 1) * (Math.hypot(v2x, v2z) || 1));
    const curvature = -cross / (((Math.hypot(v1x, v1z) + Math.hypot(v2x, v2z)) * 0.5) || 1);

    const ctrlIdx = Math.floor((i / ringSampleCount) * ringCtrlCount) % ringCtrlCount;
    let minJDist = Infinity;
    for (const jn of junctions) {
      const jd = Math.hypot(curr.x - jn.x, curr.z - jn.z);
      if (jd < minJDist) minJDist = jd;
    }

    const sample: RoadSample = {
      index: allSamples.length,
      routeId: 'lakeside-ring',
      localIndex: i,
      edgeSampleCount: ringSampleCount,
      isClosedLoop: true,
      arcDistance: (i / ringSampleCount) * ringLen,
      edgeLength: ringLen,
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
      zone: MAIN_RING_WAYPOINTS[ctrlIdx].zone,
      isBridge: false,
      isTunnel: false,
      junctionClearance: minJDist,
    };
    ringSamples.push(sample);
    allSamples.push(sample);
  }

  edgeMap.set('lakeside-ring', ringSamples);
  totalLength += ringLen;

  // Sync exact bridge bank heights from main ring junctions
  const jBrE = junctionMap.get('J_BR_E')!;
  const jBrW = junctionMap.get('J_BR_W')!;
  GLACIER_BRIDGE_SPEC.eastBankY = jBrE.y + 0.6;
  GLACIER_BRIDGE_SPEC.westBankY = jBrW.y + 0.6;

  // --- 2. Build All 5 Interconnected Branch Routes with C1 Junction Elevation Locking ---
  for (const branch of BRANCH_ROUTES) {
    const startJ = junctionMap.get(branch.startJunctionId)!;
    const endJ = junctionMap.get(branch.endJunctionId)!;

    const rawWaypoints: Array<{ x: number; z: number; zone: AlpineZone }> = [
      { x: startJ.x, z: startJ.z, zone: branch.interiorWaypoints[0][2] },
      ...branch.interiorWaypoints.map(([x, z, zone]) => ({ x, z, zone })),
      {
        x: endJ.x,
        z: endJ.z,
        zone: branch.interiorWaypoints[branch.interiorWaypoints.length - 1][2],
      },
    ];

    const m = rawWaypoints.length;
    let wpY = rawWaypoints.map((wp, idx) => {
      if (idx === 0) return startJ.y;
      if (idx === m - 1) return endJ.y;
      if (branch.id === 'glacier-bridge') {
        if (wp.x >= GLACIER_BRIDGE_SPEC.xMin && wp.x <= GLACIER_BRIDGE_SPEC.xMax) {
          return evaluateBridgeDeckY(wp.x, GLACIER_BRIDGE_SPEC.eastBankY, GLACIER_BRIDGE_SPEC.westBankY);
        }
      }
      if (
        branch.id === 'alpine-hairpins' &&
        Math.abs(wp.z - SUMMIT_TUNNEL_SPEC.zCenter) < 18 &&
        wp.x >= SUMMIT_TUNNEL_SPEC.xMin - 45 &&
        wp.x <= SUMMIT_TUNNEL_SPEC.xMax + 45
      ) {
        return evaluateTunnelDeckY(wp.x);
      }
      return Math.max(waterLevel + 3.8, evaluateRawValleyHeight(wp.x, wp.z) + 0.35);
    });

    // Smooth interior control elevations while keeping start & end junctions pinned
    for (let pass = 0; pass < 2; pass++) {
      const nextY = [...wpY];
      for (let i = 1; i < m - 1; i++) {
        const wp = rawWaypoints[i];
        if (wp.zone === 'bridge' || wp.zone === 'tunnel') continue;
        nextY[i] = Math.max(waterLevel + 3.6, wpY[i - 1] * 0.22 + wpY[i] * 0.56 + wpY[i + 1] * 0.22);
      }
      wpY = nextY;
    }

    const ctrlPts = rawWaypoints.map((wp, i) => new THREE.Vector3(wp.x, wpY[i], wp.z));
    const curve = new THREE.CatmullRomCurve3(ctrlPts, false, 'catmullrom', 0.38);
    const edgeLen = curve.getLength();
    const count = Math.max(96, Math.round(edgeLen / 4.0) + 1);
    const spaced = curve.getSpacedPoints(count - 1);

    // Apply C1 junction tangent-plane lock over the first & last 30m + exact bridge/tunnel deck profiles!
    for (let i = 0; i < count; i++) {
      const p = spaced[i];
      const arc = (i / (count - 1)) * edgeLen;

      // Tunnel straight-grade lock (x in [-93, +92], z ~ -850)
      if (
        branch.id === 'alpine-hairpins' &&
        Math.abs(p.z - SUMMIT_TUNNEL_SPEC.zCenter) < 12 &&
        p.x >= SUMMIT_TUNNEL_SPEC.xMin - 8 &&
        p.x <= SUMMIT_TUNNEL_SPEC.xMax + 8
      ) {
        const tLock =
          smoothstep(SUMMIT_TUNNEL_SPEC.xMin - 8, SUMMIT_TUNNEL_SPEC.xMin + 2, p.x) *
          (1 - smoothstep(SUMMIT_TUNNEL_SPEC.xMax - 2, SUMMIT_TUNNEL_SPEC.xMax + 8, p.x));
        p.y = lerp(p.y, evaluateTunnelDeckY(p.x), tLock);
      }

      // Glacier Bridge smooth parabolic arch deck lock
      if (
        branch.id === 'glacier-bridge' &&
        p.x >= GLACIER_BRIDGE_SPEC.xMin - 12 &&
        p.x <= GLACIER_BRIDGE_SPEC.xMax + 12
      ) {
        const bLock =
          smoothstep(GLACIER_BRIDGE_SPEC.xMin - 12, GLACIER_BRIDGE_SPEC.xMin + 4, p.x) *
          (1 - smoothstep(GLACIER_BRIDGE_SPEC.xMax - 4, GLACIER_BRIDGE_SPEC.xMax + 12, p.x));
        p.y = lerp(
          p.y,
          evaluateBridgeDeckY(p.x, GLACIER_BRIDGE_SPEC.eastBankY, GLACIER_BRIDGE_SPEC.westBankY),
          bLock,
        );
      }

      // Start Junction C1 plane lock (0m -> 30m)
      if (arc < 30.0) {
        const planeY = startJ.y + (p.x - startJ.x) * startJ.slopeX + (p.z - startJ.z) * startJ.slopeZ;
        const w = 1.0 - smootherstep(0, 30.0, arc);
        p.y = lerp(p.y, planeY, w);
      }
      // End Junction C1 plane lock (edgeLen - 30m -> edgeLen)
      const rem = edgeLen - arc;
      if (rem < 30.0) {
        const planeY = endJ.y + (p.x - endJ.x) * endJ.slopeX + (p.z - endJ.z) * endJ.slopeZ;
        const w = 1.0 - smootherstep(0, 30.0, rem);
        p.y = lerp(p.y, planeY, w);
      }
    }

    const edgeSamples: RoadSample[] = [];
    for (let i = 0; i < count; i++) {
      const prev = spaced[Math.max(0, i - 1)];
      const curr = spaced[i];
      const next = spaced[Math.min(count - 1, i + 1)];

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

      const b3 = spaced[Math.max(0, i - 3)];
      const f3 = spaced[Math.min(count - 1, i + 3)];
      const v1x = curr.x - b3.x;
      const v1z = curr.z - b3.z;
      const v2x = f3.x - curr.x;
      const v2z = f3.z - curr.z;
      const cross =
        (v1x * v2z - v1z * v2x) / ((Math.hypot(v1x, v1z) || 1) * (Math.hypot(v2x, v2z) || 1));
      const curvature = -cross / (((Math.hypot(v1x, v1z) + Math.hypot(v2x, v2z)) * 0.5) || 1);

      const arc = (i / (count - 1)) * edgeLen;
      const isBridge =
        branch.id === 'glacier-bridge' &&
        curr.x >= GLACIER_BRIDGE_SPEC.xMin &&
        curr.x <= GLACIER_BRIDGE_SPEC.xMax;
      const isTunnel =
        branch.id === 'alpine-hairpins' &&
        Math.abs(curr.z - SUMMIT_TUNNEL_SPEC.zCenter) < 10 &&
        curr.x >= SUMMIT_TUNNEL_SPEC.xMin &&
        curr.x <= SUMMIT_TUNNEL_SPEC.xMax;

      const ctrlIdx = Math.min(m - 1, Math.round((i / (count - 1)) * (m - 1)));
      const zone: AlpineZone = isTunnel
        ? 'tunnel'
        : isBridge
          ? 'bridge'
          : rawWaypoints[ctrlIdx].zone;

      const sample: RoadSample = {
        index: allSamples.length,
        routeId: branch.id,
        localIndex: i,
        edgeSampleCount: count,
        isClosedLoop: false,
        arcDistance: arc,
        edgeLength: edgeLen,
        x: curr.x,
        y: Math.max(waterLevel + 3.2, curr.y),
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
        isBridge,
        isTunnel,
        junctionClearance: Math.min(arc, edgeLen - arc),
      };
      edgeSamples.push(sample);
      allSamples.push(sample);
    }

    edgeMap.set(branch.id, edgeSamples);
    totalLength += edgeLen;
  }

  return { allSamples, edgeMap, junctions, totalLength };
}

/**
 * Anchors 3 drivable Scenic Gravel Pull-offs directly onto picturesque road segments
 * so their elevation & tangent alignment match the road edge seamlessly.
 */
function buildScenicPullOffs(edgeMap: ReadonlyMap<AlpineRouteId, RoadSample[]>): ScenicPullOff[] {
  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5;
  const out: ScenicPullOff[] = [];

  const anchorOnRoute = (
    id: string,
    name: string,
    routeId: AlpineRouteId,
    frac: number,
    side: 1 | -1,
    halfLength: number,
    depth: number,
    hasCliffGuardrail: boolean,
  ): void => {
    const list = edgeMap.get(routeId);
    if (!list || list.length === 0) return;
    const s = list[Math.min(list.length - 1, Math.floor(list.length * frac))];
    const ox = s.rx * side;
    const oz = s.rz * side;
    const horizT = Math.hypot(s.tx, s.tz) || 1;
    out.push({
      id,
      name,
      x: s.x + ox * (halfRoad + depth * 0.5),
      y: s.y,
      z: s.z + oz * (halfRoad + depth * 0.5),
      tx: s.tx / horizT,
      tz: s.tz / horizT,
      ox,
      oz,
      halfLength,
      depth,
      hasCliffGuardrail,
    });
  };

  // 1. South Lakeshore Turquoise Panorama Bay (bulges North toward Lake Oeschinen)
  anchorOnRoute(
    'pulloff-lakeshore',
    'Oeschinen Lake Overlook',
    'lakeside-ring',
    0.095,
    -1,
    25,
    13.5,
    false,
  );

  // 2. High-Alpine Cliff Summit Overlook (just East of Summit Tunnel overlooking the whole valley!)
  anchorOnRoute(
    'pulloff-summit-cliff',
    'Summit Panorama Overlook',
    'alpine-hairpins',
    0.46,
    -1,
    24,
    14.0,
    true,
  );

  // 3. Sunny Swiss Chalet Village Terrace Overlook
  anchorOnRoute(
    'pulloff-chalet-vista',
    'Chalet Terrace Overlook',
    'chalet-village',
    0.44,
    1,
    23,
    13.0,
    false,
  );

  return out;
}

export function buildAlpineValleyLayout(): BuiltValleyLayout {
  const { allSamples, edgeMap, junctions, totalLength } = buildOpenWorldRoadGraph();
  const pullOffs = buildScenicPullOffs(edgeMap);

  const halfRoad = ALPINE_VALLEY_CONFIG.roadWidth * 0.5; // 5.6m
  const shoulderEnd = halfRoad + ALPINE_VALLEY_CONFIG.shoulderBlendWidth;

  const spatial = new Map<number, number[]>();
  const packKey = (cx: number, cz: number): number => ((cx + 512) << 10) | ((cz + 512) & 1023);

  let minRoadX = Infinity;
  let maxRoadX = -Infinity;
  let minRoadZ = Infinity;
  let maxRoadZ = -Infinity;

  for (let i = 0; i < allSamples.length; i++) {
    const s = allSamples[i];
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

  const isInsideTunnelBore = (x: number, z: number, margin = 0): boolean =>
    x >= SUMMIT_TUNNEL_SPEC.xMin - margin &&
    x <= SUMMIT_TUNNEL_SPEC.xMax + margin &&
    Math.abs(z - SUMMIT_TUNNEL_SPEC.zCenter) <= SUMMIT_TUNNEL_SPEC.halfWidth + margin;

  const findPullOffAt = (
    x: number,
    z: number,
  ): { pullOff: ScenicPullOff; blend: number } | null => {
    for (let i = 0; i < pullOffs.length; i++) {
      const p = pullOffs[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const along = Math.abs(dx * p.tx + dz * p.tz);
      const outCoord = dx * p.ox + dz * p.oz; // [-depth/2, +depth/2] inside bay
      // Tapered trapezoidal bay shape (flares smoothly out from road edge)
      const taperMax = p.halfLength - Math.max(0, outCoord + p.depth * 0.5) * 0.45;
      if (along <= taperMax && Math.abs(outCoord) <= p.depth * 0.55) {
        const edgeMargin = Math.min(taperMax - along, p.depth * 0.55 - Math.abs(outCoord));
        return { pullOff: p, blend: clamp01(edgeMargin / 1.5) };
      }
    }
    return null;
  };

  const findClosestRoad = (x: number, z: number, hintY?: number): ClosestRoadHit | null => {
    const cx = Math.floor(x / ROAD_GRID_CELL);
    const cz = Math.floor(z / ROAD_GRID_CELL);
    const bucket = spatial.get(packKey(cx, cz));
    if (!bucket) return null;

    let bestIdx = -1;
    let bestScore = Infinity;

    for (let k = 0; k < bucket.length; k++) {
      const s = allSamples[bucket[k]];
      const dx = x - s.x;
      const dz = z - s.z;
      const d2 = dx * dx + dz * dz;
      // Prefer main ring slightly at exact junction overlap so primary lane normal is rock-steady
      const routeBias = s.routeId === 'lakeside-ring' ? 0 : 0.04;
      const yPen = hintY !== undefined ? (s.y - hintY) * (s.y - hintY) * 0.45 : 0;
      const sc = d2 + yPen + routeBias;
      if (sc < bestScore) {
        bestScore = sc;
        bestIdx = s.index;
      }
    }

    if (bestIdx < 0) return null;
    const sCurr = allSamples[bestIdx];
    const edgeList = edgeMap.get(sCurr.routeId)!;
    const li = sCurr.localIndex;
    const m = edgeList.length;

    const sPrev = sCurr.isClosedLoop
      ? edgeList[(li - 1 + m) % m]
      : edgeList[Math.max(0, li - 1)];
    const sNext = sCurr.isClosedLoop
      ? edgeList[(li + 1) % m]
      : edgeList[Math.min(m - 1, li + 1)];

    const projectSeg = (a: RoadSample, b: RoadSample) => {
      const vx = b.x - a.x;
      const vz = b.z - a.z;
      const segLen2 = vx * vx + vz * vz;
      if (segLen2 < 1e-5) {
        const dist2 = (x - a.x) * (x - a.x) + (z - a.z) * (z - a.z);
        return { t: 0, px: a.x, py: a.y, pz: a.z, dist2, a, b };
      }
      const t = clamp01(((x - a.x) * vx + (z - a.z) * vz) / segLen2);
      const px = a.x + vx * t;
      const pz = a.z + vz * t;
      const py = a.y + (b.y - a.y) * t;
      const dist2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      return { t, px, py, pz, dist2, a, b };
    };

    const p1 = projectSeg(sPrev, sCurr);
    const p2 = projectSeg(sCurr, sNext);
    const bestProj = p1.dist2 <= p2.dist2 ? p1 : p2;

    const interpRx = lerp(bestProj.a.rx, bestProj.b.rx, bestProj.t);
    const interpRz = lerp(bestProj.a.rz, bestProj.b.rz, bestProj.t);
    const rLen = Math.hypot(interpRx, interpRz) || 1;
    const rx = interpRx / rLen;
    const rz = interpRz / rLen;
    const distXZ = Math.sqrt(bestProj.dist2);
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
   * Network-Aware Terrain Carving Height Evaluator:
   * - Carves all 6 interconnected routes & 7 junctions smoothly into hillsides (32m shoulder blend)
   * - Levels all 3 Scenic Gravel Pull-offs flush with adjacent road elevation
   * - Preserves the deep Glacial River Gorge *under* the 120m Glacier Arch Bridge!
   * - Preserves the towering 260m Granite Mountain Spur *above* the 185m Summit Tunnel!
   */
  const sampleCarvedHeight = (x: number, z: number): number => {
    const rawH = evaluateRawValleyHeight(x, z);

    // 1. Keep overhead granite mountain ridge intact across the entire 185m Summit Tunnel span!
    if (
      x >= SUMMIT_TUNNEL_SPEC.xMin - 0.4 &&
      x <= SUMMIT_TUNNEL_SPEC.xMax + 0.4 &&
      Math.abs(z - SUMMIT_TUNNEL_SPEC.zCenter) < 46.0
    ) {
      return rawH;
    }

    let carvedH = rawH;
    const hit = findClosestRoad(x, z);

    if (hit && hit.distXZ < shoulderEnd) {
      const s = hit.sample;

      // Skip raising the river gorge underneath the Glacier Bridge span!
      const underBridgeSpan =
        s.routeId === 'glacier-bridge' &&
        x > GLACIER_BRIDGE_SPEC.xMin + 6.0 &&
        x < GLACIER_BRIDGE_SPEC.xMax - 6.0;

      // Smoothly transition tunnel portal cliff cuts right at the East & West tunnel headwalls
      const insideTunnelCore =
        s.isTunnel &&
        x > SUMMIT_TUNNEL_SPEC.xMin + 3.0 &&
        x < SUMMIT_TUNNEL_SPEC.xMax - 3.0;

      if (!underBridgeSpan && !insideTunnelCore) {
        const bedY = s.y - 0.12;
        if (hit.distXZ <= halfRoad + 0.45) {
          carvedH = bedY;
        } else if (evaluateWaterDepth(x, z) <= -2.0) {
          const blend = smootherstep(halfRoad + 0.45, shoulderEnd, hit.distXZ);
          carvedH = lerp(bedY, rawH, blend);
        }
      }
    }

    // 2. Carve level terraces for all 3 Scenic Gravel Overlook Pull-offs
    for (let i = 0; i < pullOffs.length; i++) {
      const p = pullOffs[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const along = Math.abs(dx * p.tx + dz * p.tz);
      const outCoord = Math.abs(dx * p.ox + dz * p.oz);
      const dAlong = Math.max(0, along - p.halfLength);
      const dOut = Math.max(0, outCoord - p.depth * 0.55);
      const pullDist = Math.hypot(dAlong, dOut);
      if (pullDist < 22.0 && evaluateWaterDepth(x, z) <= -1.8) {
        const pullBedY = p.y - 0.11;
        const w = pullDist <= 0.6 ? 0 : smootherstep(0.6, 22.0, pullDist);
        carvedH = lerp(pullBedY, carvedH, w);
      }
    }

    return carvedH;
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

  // Exact Zero-GC barycentric evaluator matching the exact terrainGeo quad split: (a, c, b) / (b, c, d)
  const sampleTerrainMeshHeight = (x: number, z: number): number => {
    const lastIdx = cols - 1;
    const minCoord = gridCoords[0];
    const maxCoord = gridCoords[lastIdx];
    const cx = x <= minCoord ? minCoord : x >= maxCoord ? maxCoord : x;
    const cz = z <= minCoord ? minCoord : z >= maxCoord ? maxCoord : z;

    // Binary search X interval [gridCoords[i], gridCoords[i + 1]]
    let loX = 0;
    let hiX = lastIdx - 1;
    while (loX < hiX) {
      const mid = (loX + hiX + 1) >> 1;
      if (gridCoords[mid] <= cx) loX = mid;
      else hiX = mid - 1;
    }

    // Binary search Z interval [gridCoords[j], gridCoords[j + 1]]
    let loZ = 0;
    let hiZ = lastIdx - 1;
    while (loZ < hiZ) {
      const mid = (loZ + hiZ + 1) >> 1;
      if (gridCoords[mid] <= cz) loZ = mid;
      else hiZ = mid - 1;
    }

    const x0 = gridCoords[loX];
    const x1 = gridCoords[loX + 1];
    const z0 = gridCoords[loZ];
    const z1 = gridCoords[loZ + 1];
    const u = x1 > x0 ? (cx - x0) / (x1 - x0) : 0;
    const v = z1 > z0 ? (cz - z0) / (z1 - z0) : 0;

    const r0 = loZ * cols;
    const r1 = (loZ + 1) * cols;
    const yA = positions[(r0 + loX) * 3 + 1];
    const yB = positions[(r0 + loX + 1) * 3 + 1];
    const yC = positions[(r1 + loX) * 3 + 1];
    const yD = positions[(r1 + loX + 1) * 3 + 1];

    // Exact match to indices: Tri 1 = (a, c, b) when u + v <= 1; Tri 2 = (b, c, d) when u + v > 1
    if (u + v <= 1.0) {
      return yA + (yB - yA) * u + (yC - yA) * v;
    }
    return yD + (yC - yD) * (1.0 - u) + (yB - yD) * (1.0 - v);
  };

  // --- 2. Build Multi-Route 2K Asphalt Road Network + Zero-Z-Fighting Junction Aprons ---
  const roadPos: number[] = [];
  const roadUv: number[] = [];
  const roadIdx: number[] = [];

  const apronPos: number[] = [];
  const apronUv: number[] = [];
  const apronIdx: number[] = [];

  const skirtW = halfRoad + 0.7;

  // Helper to distance-check any point against the main `lakeside-ring` centerline
  const ringSamples = edgeMap.get('lakeside-ring')!;
  const distanceToMainRing = (x: number, z: number): number => {
    let bestD2 = Infinity;
    for (let i = 0; i < ringSamples.length; i++) {
      const rs = ringSamples[i];
      const d2 = (x - rs.x) ** 2 + (z - rs.z) ** 2;
      if (d2 < bestD2) bestD2 = d2;
    }
    return Math.sqrt(bestD2);
  };

  for (const [routeId, list] of edgeMap) {
    const count = list.length;
    const isLoop = routeId === 'lakeside-ring';

    // Trim branch stripes inside the main-ring asphalt footprint so stripes NEVER cross or Z-fight!
    let startIdx = 0;
    let endIdx = count - 1;
    if (!isLoop) {
      while (startIdx < count - 4 && distanceToMainRing(list[startIdx].x, list[startIdx].z) < halfRoad + 0.35) {
        startIdx++;
      }
      while (endIdx > startIdx + 3 && distanceToMainRing(list[endIdx].x, list[endIdx].z) < halfRoad + 0.35) {
        endIdx--;
      }
    }

    const totalSteps = isLoop ? count : endIdx - startIdx;
    const vertBase = roadPos.length / 3;

    for (let step = 0; step <= totalSteps; step++) {
      const s = isLoop ? list[step % count] : list[startIdx + step];
      const vCoord = s.arcDistance / 14.0;
      const skirtDrop = s.isBridge || s.isTunnel ? 0.05 : -0.14;

      roadPos.push(s.x - s.rx * skirtW, s.y + skirtDrop, s.z - s.rz * skirtW);
      roadUv.push(0.0, vCoord);
      roadPos.push(s.x - s.rx * halfRoad, s.y + 0.06, s.z - s.rz * halfRoad);
      roadUv.push(0.04, vCoord);
      roadPos.push(s.x + s.rx * halfRoad, s.y + 0.06, s.z + s.rz * halfRoad);
      roadUv.push(0.96, vCoord);
      roadPos.push(s.x + s.rx * skirtW, s.y + skirtDrop, s.z + s.rz * skirtW);
      roadUv.push(1.0, vCoord);

      if (step < totalSteps) {
        const b = vertBase + step * 4;
        const nb = vertBase + (step + 1) * 4;
        for (let strip = 0; strip < 3; strip++) {
          const i0 = b + strip;
          const i1 = b + strip + 1;
          const i2 = nb + strip;
          const i3 = nb + strip + 1;
          roadIdx.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }

    // Build Flared Unmarked Asphalt Junction Merge Aprons at BOTH ends of every branch route!
    // Rendered at `y + 0.056` (4mm below primary road deck + polygonOffset) => ZERO Z-fighting & wide turning radii!
    if (!isLoop) {
      const buildApronEnd = (fromIdx: number, toIdx: number): void => {
        const lo = Math.max(0, Math.min(fromIdx, toIdx));
        const hi = Math.min(count - 1, Math.max(fromIdx, toIdx));
        if (hi - lo < 1) return;
        const base = apronPos.length / 3;
        const steps = hi - lo;
        for (let k = 0; k <= steps; k++) {
          const s = list[lo + k];
          // Flare width up to 1.85x near the junction node for sweeping Swiss Y/T turning radii!
          const jFrac = 1.0 - clamp01(s.junctionClearance / 22.0);
          const w = (halfRoad + 0.55) * (1.0 + jFrac * 0.85);
          const yDeck = s.y + 0.055;
          const yEdge = s.y - 0.12;

          apronPos.push(s.x - s.rx * (w + 0.7), yEdge, s.z - s.rz * (w + 0.7));
          apronUv.push((s.x - s.rx * (w + 0.7)) * 0.09, (s.z - s.rz * (w + 0.7)) * 0.09);
          apronPos.push(s.x - s.rx * w, yDeck, s.z - s.rz * w);
          apronUv.push((s.x - s.rx * w) * 0.09, (s.z - s.rz * w) * 0.09);
          apronPos.push(s.x + s.rx * w, yDeck, s.z + s.rz * w);
          apronUv.push((s.x + s.rx * w) * 0.09, (s.z + s.rz * w) * 0.09);
          apronPos.push(s.x + s.rx * (w + 0.7), yEdge, s.z + s.rz * (w + 0.7));
          apronUv.push((s.x + s.rx * (w + 0.7)) * 0.09, (s.z + s.rz * (w + 0.7)) * 0.09);

          if (k < steps) {
            const b = base + k * 4;
            const nb = base + (k + 1) * 4;
            for (let strip = 0; strip < 3; strip++) {
              const i0 = b + strip;
              const i1 = b + strip + 1;
              const i2 = nb + strip;
              const i3 = nb + strip + 1;
              apronIdx.push(i0, i1, i2, i1, i3, i2);
            }
          }
        }
      };

      buildApronEnd(0, Math.min(count - 1, startIdx + 4));
      buildApronEnd(Math.max(0, endIdx - 4), count - 1);
    }
  }

  const roadMeshGeo = new THREE.BufferGeometry();
  roadMeshGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadMeshGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadMeshGeo.setIndex(roadIdx);
  roadMeshGeo.computeVertexNormals();

  const junctionApronGeo = new THREE.BufferGeometry();
  junctionApronGeo.setAttribute('position', new THREE.Float32BufferAttribute(apronPos, 3));
  junctionApronGeo.setAttribute('uv', new THREE.Float32BufferAttribute(apronUv, 2));
  junctionApronGeo.setIndex(apronIdx);
  junctionApronGeo.computeVertexNormals();

  // --- 3. Build 3 Flush Scenic Gravel Pull-off Pad Meshes ---
  const gravelPos: number[] = [];
  const gravelUv: number[] = [];
  const gravelIdx: number[] = [];

  for (const p of pullOffs) {
    const base = gravelPos.length / 3;
    const roadEdgeX = p.x - p.ox * (p.depth * 0.5);
    const roadEdgeZ = p.z - p.oz * (p.depth * 0.5);
    const segAlong = 10;

    const flipWinding = p.ox * p.tz - p.oz * p.tx < 0;

    for (let i = 0; i <= segAlong; i++) {
      const u = (i / segAlong) * 2 - 1; // [-1, 1]
      const taper = 1.0 - Math.pow(Math.abs(u), 2.4) * 0.45;
      const dOut = p.depth * taper;

      const ax = roadEdgeX + p.tx * (u * p.halfLength);
      const az = roadEdgeZ + p.tz * (u * p.halfLength);

      // Inner lip tucks cleanly under asphalt road skirt (y + 0.042 -> zero Z-fighting!)
      const ix = ax - p.ox * 0.8;
      const iz = az - p.oz * 0.8;
      gravelPos.push(ix, p.y + 0.042, iz);
      gravelUv.push(ix * 0.14, iz * 0.14);

      // Flat drivable gravel bay deck
      const ox1 = ax + p.ox * dOut;
      const oz1 = az + p.oz * dOut;
      gravelPos.push(ox1, p.y + 0.045, oz1);
      gravelUv.push(ox1 * 0.14, oz1 * 0.14);

      // Feathered outer gravel bevel skirt into grass/terrace
      const ox2 = ax + p.ox * (dOut + 1.4);
      const oz2 = az + p.oz * (dOut + 1.4);
      gravelPos.push(ox2, p.y - 0.14, oz2);
      gravelUv.push(ox2 * 0.14, oz2 * 0.14);

      if (i < segAlong) {
        const b = base + i * 3;
        const nb = base + (i + 1) * 3;
        if (flipWinding) {
          gravelIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);
          gravelIdx.push(b + 1, nb + 1, b + 2, b + 2, nb + 1, nb + 2);
        } else {
          gravelIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
          gravelIdx.push(b + 1, b + 2, nb + 1, b + 2, nb + 2, nb + 1);
        }
      }
    }
  }

  const pullOffGravelGeo = new THREE.BufferGeometry();
  pullOffGravelGeo.setAttribute('position', new THREE.Float32BufferAttribute(gravelPos, 3));
  pullOffGravelGeo.setAttribute('uv', new THREE.Float32BufferAttribute(gravelUv, 2));
  pullOffGravelGeo.setIndex(gravelIdx);
  pullOffGravelGeo.computeVertexNormals();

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

  // --- 4. Scenic Lobby Camera Poses ---
  const heroSample = ringSamples[Math.floor(ringSamples.length * 0.135)];
  const hairpinList = edgeMap.get('alpine-hairpins')!;
  const hairpinSample = hairpinList[Math.floor(hairpinList.length * 0.34)];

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
    overviewCenter: new THREE.Vector3(-35, 82, -110),
    hairpinStart: new THREE.Vector3(
      hairpinSample.x + 48,
      hairpinSample.y + 24,
      hairpinSample.z - 36,
    ),
    hairpinLookAt: new THREE.Vector3(-90, 24, 65),
  };

  // --- 5. Full Open-World Minimap Dataset (All Routes, Bridge, Tunnel, Pull-offs, Lake & River!) ---
  const minimapRoads: OsmRoad[] = [];
  let roadIdSeq = 1;

  // Main Ring
  const mainPts: [number, number][] = [];
  for (let i = 0; i <= ringSamples.length; i += 2) {
    const s = ringSamples[i % ringSamples.length];
    mainPts.push([s.x, s.z]);
  }
  minimapRoads.push({
    id: roadIdSeq++,
    type: 'motorway',
    name: 'Lakeside & Meadow Ring',
    width: ALPINE_VALLEY_CONFIG.roadWidth,
    oneway: false,
    points: mainPts,
  });

  // Branch Routes (splitting alpine-hairpins & glacier-bridge into surface vs tunnel/bridge spans for crisp minimap symbols!)
  for (const branch of BRANCH_ROUTES) {
    const list = edgeMap.get(branch.id)!;
    if (branch.id === 'alpine-hairpins') {
      const eastClimb: [number, number][] = [];
      const tunnelSpan: [number, number][] = [];
      const westDescent: [number, number][] = [];

      for (const s of list) {
        if (s.isTunnel) {
          if (tunnelSpan.length === 0 && eastClimb.length > 0) {
            tunnelSpan.push(eastClimb[eastClimb.length - 1]);
          }
          tunnelSpan.push([s.x, s.z]);
        } else if (tunnelSpan.length === 0) {
          eastClimb.push([s.x, s.z]);
        } else {
          if (westDescent.length === 0) {
            westDescent.push(tunnelSpan[tunnelSpan.length - 1]);
          }
          westDescent.push([s.x, s.z]);
        }
      }
      if (eastClimb.length >= 2) {
        minimapRoads.push({
          id: roadIdSeq++,
          type: 'trunk',
          name: 'High Alpine Hairpins (East)',
          width: ALPINE_VALLEY_CONFIG.roadWidth,
          oneway: false,
          points: eastClimb,
        });
      }
      if (tunnelSpan.length >= 2) {
        minimapRoads.push({
          id: roadIdSeq++,
          type: 'tunnel',
          name: 'Summit Mountain Tunnel (185m)',
          width: ALPINE_VALLEY_CONFIG.roadWidth,
          oneway: false,
          points: tunnelSpan,
        });
      }
      if (westDescent.length >= 2) {
        minimapRoads.push({
          id: roadIdSeq++,
          type: 'trunk',
          name: 'High Alpine Hairpins (West)',
          width: ALPINE_VALLEY_CONFIG.roadWidth,
          oneway: false,
          points: westDescent,
        });
      }
    } else if (branch.id === 'glacier-bridge') {
      const eastApp: [number, number][] = [];
      const bridgeSpan: [number, number][] = [];
      const westApp: [number, number][] = [];
      for (const s of list) {
        if (s.isBridge) {
          if (bridgeSpan.length === 0 && eastApp.length > 0) {
            bridgeSpan.push(eastApp[eastApp.length - 1]);
          }
          bridgeSpan.push([s.x, s.z]);
        } else if (bridgeSpan.length === 0) {
          eastApp.push([s.x, s.z]);
        } else {
          if (westApp.length === 0) {
            westApp.push(bridgeSpan[bridgeSpan.length - 1]);
          }
          westApp.push([s.x, s.z]);
        }
      }
      if (eastApp.length >= 2) {
        minimapRoads.push({
          id: roadIdSeq++,
          type: 'primary_link',
          name: 'Glacier Bridge East Approach',
          width: ALPINE_VALLEY_CONFIG.roadWidth,
          oneway: false,
          points: eastApp,
        });
      }
      if (bridgeSpan.length >= 2) {
        minimapRoads.push({
          id: roadIdSeq++,
          type: 'bridge',
          name: 'Glacier Arch Bridge',
          width: ALPINE_VALLEY_CONFIG.roadWidth,
          oneway: false,
          points: bridgeSpan,
        });
      }
      if (westApp.length >= 2) {
        minimapRoads.push({
          id: roadIdSeq++,
          type: 'primary_link',
          name: 'Glacier Bridge West Approach',
          width: ALPINE_VALLEY_CONFIG.roadWidth,
          oneway: false,
          points: westApp,
        });
      }
    } else {
      const pts: [number, number][] = [];
      for (let i = 0; i < list.length; i += 2) {
        pts.push([list[i].x, list[i].z]);
      }
      pts.push([list[list.length - 1].x, list[list.length - 1].z]);
      minimapRoads.push({
        id: roadIdSeq++,
        type: branch.minimapType,
        name: branch.name,
        width: ALPINE_VALLEY_CONFIG.roadWidth,
        oneway: false,
        points: pts,
      });
    }
  }

  // Scenic Pull-offs on Minimap
  for (const p of pullOffs) {
    minimapRoads.push({
      id: roadIdSeq++,
      type: 'pulloff',
      name: p.name,
      width: p.depth,
      oneway: false,
      points: [
        [p.x - p.tx * p.halfLength * 0.75, p.z - p.tz * p.halfLength * 0.75],
        [p.x, p.z],
        [p.x + p.tx * p.halfLength * 0.75, p.z + p.tz * p.halfLength * 0.75],
      ],
    });
  }

  // Lake Oeschinen Polygon + Glacial River Polygon for Minimap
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

  const riverLeft: [number, number][] = [];
  const riverRight: [number, number][] = [];
  for (let z = -362; z <= -55; z += 14) {
    const t = clamp01((z + 360) / 310);
    const meander = Math.sin(t * Math.PI * 2.1) * 32 + signedNoise2D(z * 0.014, 4.2) * 14;
    const cx = lerp(-248, -142, t) + meander;
    const hw = lerp(12.5, 22.0, t);
    riverLeft.push([cx - hw, z]);
    riverRight.push([cx + hw, z]);
  }
  const riverPoly: [number, number][] = [...riverLeft, ...riverRight.reverse()];

  const minimapData: OsmMapData = {
    meta: {
      name: 'ALPINE PASS · OPEN WORLD (14 KM)',
      fetchedAt: new Date().toISOString(),
      bounds: {
        minX: minRoadX - 110,
        maxX: maxRoadX + 110,
        minZ: minRoadZ - 110,
        maxZ: maxRoadZ + 110,
      },
      spawn: {
        x: heroSample.x,
        z: heroSample.z,
        heading: heroSample.heading,
        roadName: 'Lakeside & Meadow Ring',
      },
      counts: {
        roads: minimapRoads.length,
        buildings: ALPINE_VALLEY_CONFIG.chaletCountTarget,
        coastlines: 0,
        beaches: 0,
        waters: 2,
      },
    },
    roads: minimapRoads,
    buildings: [],
    coastlines: [],
    beaches: [],
    waters: [lakePoly, riverPoly],
  };

  return {
    samples: allSamples,
    edgeSamples: edgeMap,
    junctions,
    pullOffs,
    bridgeSpec: GLACIER_BRIDGE_SPEC,
    tunnelSpec: SUMMIT_TUNNEL_SPEC,
    totalRoadLengthMeters: totalLength,
    terrainGeo,
    roadMeshGeo,
    junctionApronGeo,
    pullOffGravelGeo,
    retainingWallGeo,
    lobbyPoses,
    minimapData,
    getWaterDepth: evaluateWaterDepth,
    sampleTerrainHeight: sampleCarvedHeight,
    sampleTerrainMeshHeight,
    sampleTerrainNormal,
    findClosestRoad,
    findPullOffAt,
    isInsideTunnelBore,
  };
}

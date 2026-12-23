import type * as THREE from 'three';

/**
 * Swiss Alpine Valley (Lauterbrunnen / Oeschinensee / Lake Brienz) Open-World configuration.
 * 4,500m x 4,500m 360-degree enclosed alpine basin with 2,080m x 2,080m high-detail inner zone
 * hosting a 13-15 km interconnected multi-route Open World Scenic Road Network.
 */
export const ALPINE_VALLEY_CONFIG = {
  worldSize: 4500,
  innerHighResSize: 2080,
  gridSegments: 356,
  waterLevel: 18.0,
  roadWidth: 11.2,
  shoulderBlendWidth: 32.0,
  guardrailCurvatureThreshold: 0.0075,
  pineCountTarget: 4200,
  grassTuftCountTarget: 15500,
  wildflowerCountTarget: 3400,
  chaletCountTarget: 32,
} as const;

export const ALPINE_TEX_PATHS = {
  grassDiff: '/textures/alpine/grass_diff.jpg',
  grassNor: '/textures/alpine/grass_nor.jpg',
  grassRough: '/textures/alpine/grass_rough.jpg',
  cliffDiff: '/textures/alpine/cliff_diff.jpg',
  cliffNor: '/textures/alpine/cliff_nor.jpg',
  cliffRough: '/textures/alpine/cliff_rough.jpg',
  snowDiff: '/textures/alpine/snow_diff.jpg',
  snowNor: '/textures/alpine/snow_nor.jpg',
  snowRough: '/textures/alpine/snow_rough.jpg',
  asphaltDiff: '/textures/alpine/asphalt_diff.jpg',
  asphaltNor: '/textures/alpine/asphalt_nor.jpg',
  asphaltRough: '/textures/alpine/asphalt_rough.jpg',
  pebbleDiff: '/textures/alpine/pebble_diff.jpg',
  pebbleNor: '/textures/alpine/pebble_nor.jpg',
  pebbleRough: '/textures/alpine/pebble_rough.jpg',
} as const;

export const ALPINE_MODEL_PATHS = {
  spruceHero: '/assets/models/alpine/spruce_hero.glb',
  spruceFar: '/assets/models/alpine/spruce_far.glb',
  chaletA: '/assets/models/alpine/chalet_a.glb',
  chaletB: '/assets/models/alpine/chalet_b.glb',
  boulderA: '/assets/models/alpine/boulder_a.glb',
  boulderB: '/assets/models/alpine/boulder_b.glb',
  fenceSegment: '/assets/models/alpine/fence_segment.glb',
} as const;

export const ALPINE_ASSETS = {
  hdriPath: '/hdri/alpine_day.hdr',
  models: ALPINE_MODEL_PATHS,
} as const;

export type AlpineZone =
  | 'lakeshore'
  | 'village'
  | 'forest'
  | 'bridge'
  | 'hairpins'
  | 'tunnel';

export type AlpineRouteId =
  | 'lakeside-ring'
  | 'chalet-village'
  | 'glacier-bridge'
  | 'deep-forest-east'
  | 'deep-forest-west'
  | 'alpine-hairpins';

export type DrivingSurfaceKind = 'asphalt' | 'gravel' | 'grass';

export interface RoadSample {
  /** Global index across all network road samples */
  index: number;
  /** Route edge identifier */
  routeId: AlpineRouteId;
  /** Local sample index within its edge */
  localIndex: number;
  /** Total samples in its edge */
  edgeSampleCount: number;
  /** Whether this edge forms a closed loop */
  isClosedLoop: boolean;
  arcDistance: number;
  edgeLength: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  rz: number;
  curvature: number;
  heading: number;
  slope: number;
  zone: AlpineZone;
  isBridge: boolean;
  isTunnel: boolean;
  /** Distance in meters to the nearest graph junction along this edge */
  junctionClearance: number;
}

export interface RoadJunctionNode {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  /** Main road slope plane (dy/dx, dy/dz) locked across all branches meeting here */
  slopeX: number;
  slopeZ: number;
  signs: readonly SwissSignSpec[];
}

export interface SwissSignSpec {
  /** World offset from junction center */
  offsetX: number;
  offsetZ: number;
  /** Signboard facing yaw (radians, faces incoming traffic) */
  yaw: number;
  lines: readonly { label: string; arrow: '←' | '→' | '↑' | '↖' | '↗' }[];
}

export interface ScenicPullOff {
  id: string;
  name: string;
  /** Center of the gravel pull-off bay */
  x: number;
  y: number;
  z: number;
  /** Tangent direction parallel to adjacent road */
  tx: number;
  tz: number;
  /** Outward normal pointing from road center into the pull-off bay */
  ox: number;
  oz: number;
  /** Half-length along road (m) and outward depth from road edge (m) */
  halfLength: number;
  depth: number;
  hasCliffGuardrail: boolean;
}

export interface TunnelSpec {
  xMin: number;
  xMax: number;
  zCenter: number;
  halfWidth: number;
  wallHeight: number;
  archRadius: number;
  eastPortalY: number;
  westPortalY: number;
  lengthMeters: number;
}

export interface BridgeSpec {
  xMin: number;
  xMax: number;
  zCenter: number;
  deckWidth: number;
  crestY: number;
  eastBankY: number;
  westBankY: number;
  lengthMeters: number;
}

export interface GroundSample {
  height: number;
  nx: number;
  ny: number;
  nz: number;
  onRoad: boolean;
  inTunnel: boolean;
  onBridge: boolean;
  surface: DrivingSurfaceKind;
  distanceToRoad: number;
  /** Signed lateral distance from road centerline (+right, -left) */
  signedLateral: number;
  /** Road centerline X/Z/heading when hard guardrail/tunnel/bridge clamping applies */
  roadX: number;
  roadY: number;
  roadZ: number;
  roadRx: number;
  roadRz: number;
  /** Undefined when open free-roam meadow is unlocked; finite number only on tunnel, bridge, or sheer cliff rails */
  maxSafeLateral?: number;
  /** Optional world-space boundary push normal & penetration depth (deep lake/river shore or steep outer peak foot) */
  boundaryPushX?: number;
  boundaryPushZ?: number;
  boundaryPenetration?: number;
}

export interface AlpineLobbyPoses {
  spawn: { x: number; y: number; z: number; heading: number };
  showcase: { x: number; y: number; z: number; heading: number };
  showcaseLookAt: THREE.Vector3;
  overviewCenter: THREE.Vector3;
  hairpinStart: THREE.Vector3;
  hairpinLookAt: THREE.Vector3;
}

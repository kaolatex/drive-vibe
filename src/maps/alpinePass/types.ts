import type * as THREE from 'three';

export type AlpineBiome = 'valley' | 'gorge' | 'hairpin' | 'summit';

export const ALPINE_STREAM_CONFIG = {
  roadWidth: 11.4,
  chunkLengthMeters: 300,
  samplesPerChunk: 56,
  chunksAhead: 6,
  chunksBehind: 2,
  floatingOriginRadius: 2000,
  terrainHalfWidthLeft: 145,
  terrainHalfWidthRight: 145,
  terrainCrossSegments: 28,
  retainingWallDepth: 28,
  guardrailCurvatureThreshold: 0.0068,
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
} as const;

export const ALPINE_ASSETS = {
  hdriPath: '/hdri/alpine_day.hdr',
  alpineRockGlb: '/models/alpine/alpine_rock.glb',
} as const;

export interface RoadSample {
  /** Global arc length in meters from world start (used for seamless UV & noise continuity) */
  arcDistance: number;
  /** Current world-space position (rebased cleanly by Floating Origin) */
  x: number;
  y: number;
  z: number;
  /** Unit 3D forward tangent */
  tx: number;
  ty: number;
  tz: number;
  /** Unit horizontal right vector */
  rx: number;
  rz: number;
  /** Signed curvature in 1/m (+left, -right) */
  curvature: number;
  /** Drive Vibe heading (0 = -Z, +turns left) */
  heading: number;
  /** Longitudinal grade dy / dh */
  slope: number;
  /** Active biome at this sample */
  biome: AlpineBiome;
  /** Continuous blend weights (0..1) for smooth biome terrain transitions across seams */
  valleyWeight: number;
  gorgeWeight: number;
  hairpinWeight: number;
  summitWeight: number;
  /** Which side rises steeply in gorge sections (+1 right cliff, -1 left cliff) */
  cliffSide: -1 | 1;
}

export interface ChunkBoundaryState {
  chunkIndex: number;
  arcDistance: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  curvature: number;
  slope: number;
  biome: AlpineBiome;
  cliffSide: -1 | 1;
  biomeChunksRemaining: number;
  /** Absolute world origin shift accumulated so height/noise stay seamless across Floating Origin rebases */
  worldNoiseOffsetX: number;
  worldNoiseOffsetZ: number;
}

export interface GroundSample {
  height: number;
  nx: number;
  ny: number;
  nz: number;
  onRoad: boolean;
  distanceToRoad: number;
  biome: AlpineBiome;
}

export interface AlpineLobbyPoses {
  spawn: { x: number; y: number; z: number; heading: number };
  showcase: { x: number; y: number; z: number; heading: number };
  showcaseLookAt: THREE.Vector3;
  overviewCenter: THREE.Vector3;
  hairpinStart: THREE.Vector3;
  hairpinLookAt: THREE.Vector3;
}

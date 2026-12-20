import type * as THREE from 'three';

/**
 * Swiss Alpine Pass palette & technical constants matching the Drive Vibe v0.2 Spec.
 */
export const ALPINE_PALETTE = {
  valleyGrass: 0x3b5e3c,
  meadowWarm: 0x567744,
  graniteCliff: 0x5a5e63,
  graniteDark: 0x3d4249,
  alpineSnow: 0xeaf2f8,
  alpineFog: 0xb8d4ea,
  asphaltBase: 0x303338,
  stoneWall: 0x7c7b77,
  guardrailSteel: 0xb2b9c2,
  pineDark: 0x26422c,
  pineMid: 0x325236,
  chaletWood: 0x5e3e28,
  chaletRoof: 0x353230,
} as const;

export const ALPINE_ASSETS = {
  hdriPath: '/hdri/alpine_day.hdr',
  pineTreeGlb: '/models/alpine/pine_tree.glb',
  alpineRockGlb: '/models/alpine/alpine_rock.glb',
  swissChaletGlb: '/models/alpine/swiss_chalet.glb',
} as const;

export const ALPINE_ROAD_CONFIG = {
  roadWidth: 11.2,
  shoulderMargin: 2.2,
  samples: 920,
  retainingWallDepth: 26,
  guardrailCurvatureThreshold: 0.0085,
} as const;

export interface RoadSample {
  /** Index in the closed-loop polyline */
  index: number;
  /** Arc length in meters from sample 0 */
  distance: number;
  x: number;
  y: number;
  z: number;
  /** Unit forward tangent (XZ+Y normalized) */
  tx: number;
  ty: number;
  tz: number;
  /** Unit horizontal right vector (pointing outward right of travel) */
  rx: number;
  rz: number;
  /** Signed curvature in 1/m (+left, -right) */
  curvature: number;
  /** Heading in Drive Vibe convention (0 faces -Z, positive turns left) */
  heading: number;
  /** Longitudinal grade sin/tan approximation */
  slope: number;
}

export interface GroundSample {
  height: number;
  /** Unit surface normal pointing upward */
  nx: number;
  ny: number;
  nz: number;
  onRoad: boolean;
  distanceToRoad: number;
}

export interface AlpineLobbyPoses {
  spawn: { x: number; y: number; z: number; heading: number };
  showcase: { x: number; y: number; z: number; heading: number };
  showcaseLookAt: THREE.Vector3;
  overviewCenter: THREE.Vector3;
  hairpinStart: THREE.Vector3;
  hairpinLookAt: THREE.Vector3;
}

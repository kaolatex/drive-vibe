import type * as THREE from 'three';

/**
 * Swiss Alpine Valley (Lauterbrunnen / Oeschinensee / Lake Brienz) configuration.
 * 4,500m x 4,500m 360-degree enclosed alpine basin with 1,800m x 1,800m high-detail inner zone.
 */
export const ALPINE_VALLEY_CONFIG = {
  worldSize: 4500,
  innerHighResSize: 1800,
  gridSegments: 328,
  waterLevel: 18.0,
  roadWidth: 11.2,
  shoulderBlendWidth: 34.0,
  roadSamples: 1200,
  guardrailCurvatureThreshold: 0.0075,
  pineCountTarget: 3800,
  grassTuftCountTarget: 14500,
  wildflowerCountTarget: 3200,
  chaletCountTarget: 26,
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

export const ALPINE_ASSETS = {
  hdriPath: '/hdri/alpine_day.hdr',
} as const;

export type AlpineZone = 'lakeshore' | 'village' | 'hairpins';

export interface RoadSample {
  index: number;
  arcDistance: number;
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
}

export interface GroundSample {
  height: number;
  nx: number;
  ny: number;
  nz: number;
  onRoad: boolean;
  distanceToRoad: number;
  /** Signed lateral distance from road centerline (+right, -left) */
  signedLateral: number;
  /** Road centerline X/Z/heading for invisible boundary collider clamping */
  roadX: number;
  roadY: number;
  roadZ: number;
  roadRx: number;
  roadRz: number;
  maxSafeLateral: number;
}

export interface AlpineLobbyPoses {
  spawn: { x: number; y: number; z: number; heading: number };
  showcase: { x: number; y: number; z: number; heading: number };
  showcaseLookAt: THREE.Vector3;
  overviewCenter: THREE.Vector3;
  hairpinStart: THREE.Vector3;
  hairpinLookAt: THREE.Vector3;
}
